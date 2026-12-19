import { Inject, Injectable, Logger } from '@nestjs/common';
import { and, eq, inArray, lt, notInArray, or } from 'drizzle-orm';
import {
  conflict,
  unavailable,
  unprocessable,
} from '../../common/http/errors.js';
import { AppConfig } from '../../config/app-config.service.js';
import { DATABASE, type Database } from '../../database/database.js';
import { assessments, classrooms, pages } from '../../database/schema/index.js';
import { AccessService } from '../access/access.service.js';
import { AiProvider } from '../ai/ai-provider.js';
import { AiRunsService } from '../ai/ai-runs.service.js';
import { AssessmentsService } from '../assessments/assessments.service.js';
import { PagesService } from '../pages/pages.service.js';
import { examReadingSchema, toDraftRubric } from './domain/extraction.js';
import { type Job, JobQueue, RUNNING, STALE_JOB_MS } from './job-queue.js';
import { PipelineError } from './pipeline-error.js';
import {
  EXTRACTION_INSTRUCTIONS,
  EXTRACTION_TASK,
  extractionContext,
} from './prompts.js';

type ExtractJob = Extract<Job, { name: 'extract-rubric' }>;

/** Reading an exam sheet costs far more than a copy: a cap against runaway spending. */
const MAX_PER_DAY = 10;
const DAY_MS = 24 * 60 * 60_000;

/** Drafts the marking scheme from photos of the exam sheet. The teacher checks and locks it. */
@Injectable()
export class ExtractionService {
  private readonly logger = new Logger(ExtractionService.name);

  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly config: AppConfig,
    private readonly access: AccessService,
    private readonly assessments: AssessmentsService,
    private readonly pages: PagesService,
    private readonly ai: AiProvider,
    private readonly runs: AiRunsService,
    private readonly queue: JobQueue,
  ) {}

  async examPages(teacherId: string, assessmentId: string) {
    await this.access.assessment(teacherId, assessmentId);
    return this.pages.withLinks(await this.pages.ofExam(assessmentId));
  }

  /** Replaces the photos of the exam sheet. */
  async saveExamPages(
    teacherId: string,
    assessmentId: string,
    files: readonly Buffer[],
  ) {
    await this.access.assessment(teacherId, assessmentId);
    const old = await this.pages.store(
      `assessments/${assessmentId}/exam`,
      files,
      (photos) =>
        this.db.transaction(async (tx) => {
          // One replacement at a time, or the photos of two uploads would mix.
          await tx
            .select({ id: assessments.id })
            .from(assessments)
            .where(eq(assessments.id, assessmentId))
            .for('update');
          const previous = await this.pages.ofExam(assessmentId, tx);
          if (previous.length > 0) {
            await tx.delete(pages).where(
              inArray(
                pages.id,
                previous.map((p) => p.id),
              ),
            );
          }
          await tx
            .insert(pages)
            .values(photos.map((p) => ({ ...p, assessmentId })));
          return previous;
        }),
    );
    await this.pages.discard(old.map((p) => p.storageKey));
    return this.examPages(teacherId, assessmentId);
  }

  async request(teacherId: string, assessmentId: string, replace: boolean) {
    await this.access.assessment(teacherId, assessmentId);
    if (!this.ai.enabled) {
      throw unavailable(
        'ai_disabled',
        'La lecture automatique n’est pas activée sur ce serveur.',
      );
    }
    if ((await this.pages.ofExam(assessmentId)).length === 0) {
      throw unprocessable('no_pages', 'Photographiez d’abord l’épreuve.');
    }
    await this.assessments.assertFillable(assessmentId, replace);
    const today = await this.runs.countSince(
      teacherId,
      'extraction',
      new Date(Date.now() - DAY_MS),
    );
    if (today >= MAX_PER_DAY) {
      throw unprocessable(
        'extraction_limit',
        'Trop d’épreuves lues aujourd’hui. Réessayez demain ou saisissez le barème.',
      );
    }

    const [started] = await this.db
      .update(assessments)
      .set({
        extractionStatus: 'queued',
        extractionError: null,
        extractionNotes: null,
      })
      .where(
        and(
          eq(assessments.id, assessmentId),
          or(
            notInArray(assessments.extractionStatus, RUNNING),
            lt(assessments.updatedAt, new Date(Date.now() - STALE_JOB_MS)),
          ),
        ),
      )
      .returning();
    if (!started) {
      throw conflict(
        'extraction_in_progress',
        'Cette épreuve est déjà en cours de lecture.',
      );
    }

    const job: ExtractJob = { name: 'extract-rubric', assessmentId, replace };
    try {
      await this.queue.add(job);
    } catch (error) {
      this.logger.error({ error }, 'File de traitement injoignable');
      await this.fail(job, 'queue_unavailable');
      throw unavailable(
        'queue_unavailable',
        'La lecture automatique ne répond pas. Réessayez dans un instant.',
      );
    }
    return started;
  }

  async fail(job: ExtractJob, code: string): Promise<void> {
    await this.db
      .update(assessments)
      .set({ extractionStatus: 'failed', extractionError: code })
      .where(
        and(
          eq(assessments.id, job.assessmentId),
          inArray(assessments.extractionStatus, RUNNING),
        ),
      );
  }

  /** The background job itself. Safe to run again after a crash. */
  async process(job: ExtractJob): Promise<void> {
    const [row] = await this.db
      .select({ assessment: assessments, level: classrooms.level })
      .from(assessments)
      .innerJoin(classrooms, eq(classrooms.id, assessments.classroomId))
      .where(eq(assessments.id, job.assessmentId));
    // Deleted, or delivered twice and already finished.
    if (!row || !RUNNING.includes(row.assessment.extractionStatus)) return;
    const { assessment, level } = row;

    await this.db
      .update(assessments)
      .set({ extractionStatus: 'processing' })
      .where(eq(assessments.id, assessment.id));
    const images = await this.pages.load(
      await this.pages.ofExam(assessment.id),
    );

    const reply = await this.runs.read(
      {
        model: this.config.get('AI_EXTRACTION_MODEL'),
        instructions: EXTRACTION_INSTRUCTIONS,
        context: extractionContext(assessment, level),
        images,
        task: EXTRACTION_TASK,
        schema: examReadingSchema,
      },
      {
        teacherId: assessment.teacherId,
        assessmentId: assessment.id,
        purpose: 'extraction',
      },
    );
    if (reply.outcome === 'refused') throw new PipelineError('ai_refused');
    if (reply.outcome !== 'ok') {
      throw new PipelineError(
        'ai_unusable_answer',
        reply.outcome === 'invalid',
      );
    }
    if (reply.value.questions.length === 0) {
      throw new PipelineError('no_question_found');
    }

    const { rubric, notes } = toDraftRubric(reply.value, assessment.maxScore);
    await this.db.transaction(async (tx) => {
      // Checked again here: the teacher may have typed questions meanwhile.
      await this.assessments.saveRubric(
        assessment.teacherId,
        assessment.id,
        rubric,
        { onlyIfEmpty: !job.replace, db: tx },
      );
      await tx
        .update(assessments)
        .set({ extractionStatus: 'done', extractionNotes: notes })
        .where(eq(assessments.id, assessment.id));
    });
  }
}
