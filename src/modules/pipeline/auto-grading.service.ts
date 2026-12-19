import { Inject, Injectable, Logger } from '@nestjs/common';
import { and, asc, eq, exists, inArray, isNull, ne } from 'drizzle-orm';
import {
  conflict,
  unavailable,
  unprocessable,
} from '../../common/http/errors.js';
import { AppConfig } from '../../config/app-config.service.js';
import {
  DATABASE,
  type Database,
  type DbExecutor,
} from '../../database/database.js';
import { isUniqueViolation } from '../../database/pg-errors.js';
import {
  assessments,
  pages,
  questionScores,
  type Submission,
  submissions,
} from '../../database/schema/index.js';
import { AccessService } from '../access/access.service.js';
import { AiProvider } from '../ai/ai-provider.js';
import { AiRunsService } from '../ai/ai-runs.service.js';
import { AssessmentsService } from '../assessments/assessments.service.js';
import { AuditService } from '../audit/audit.service.js';
import { GradingService } from '../grading/grading.service.js';
import { PagesService } from '../pages/pages.service.js';
import {
  copyReadingSchema,
  isUncertain,
  type ProposedScore,
  reviewReading,
} from './domain/review.js';
import { type Job, JobQueue, RUNNING, STALE_JOB_MS } from './job-queue.js';
import { PipelineError } from './pipeline-error.js';
import {
  GRADING_INSTRUCTIONS,
  GRADING_TASK,
  rubricContext,
} from './prompts.js';
import { currentMonth, QuotaService } from './quota.service.js';

type GradeJob = Extract<Job, { name: 'grade-submission' }>;
type LockedRubric = Awaited<ReturnType<AssessmentsService['lockedRubric']>>;

export type StartResult =
  | 'queued'
  | 'disabled'
  | 'in_progress'
  | 'quota_exceeded'
  | 'queue_unavailable';

interface Reading {
  scores: ProposedScore[];
  studentName: string | null;
}

/** Grading of the copies by the AI. It only proposes: the teacher validates. */
@Injectable()
export class AutoGradingService {
  private readonly logger = new Logger(AutoGradingService.name);

  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly config: AppConfig,
    private readonly access: AccessService,
    private readonly assessments: AssessmentsService,
    private readonly grading: GradingService,
    private readonly audit: AuditService,
    private readonly pages: PagesService,
    private readonly quota: QuotaService,
    private readonly ai: AiProvider,
    private readonly runs: AiRunsService,
    private readonly queue: JobQueue,
  ) {}

  /**
   * Grades one copy (again), with the latest locked marking scheme. A validated
   * copy is only accepted when the scheme changed since.
   */
  async request(teacherId: string, submissionId: string) {
    const { submission, assessment } = await this.access.submission(
      teacherId,
      submissionId,
    );
    this.assertCanGrade(assessment.status);
    const locked = await this.assessments.lockedRubric(this.db, assessment.id);
    if (isSettled(submission, locked)) {
      throw conflict('already_validated', 'Cette copie est déjà validée.');
    }
    if ((await this.pages.ofSubmission(submissionId)).length === 0) {
      throw unprocessable('no_pages', 'Cette copie n’a pas de photo.');
    }

    const result = await this.start(teacherId, submissionId);
    if (result === 'in_progress') {
      throw conflict(
        'grading_in_progress',
        'Cette copie est déjà en cours de correction.',
      );
    }
    if (result === 'quota_exceeded') {
      throw unprocessable(
        'quota_exceeded',
        'Votre quota de copies du mois est atteint.',
      );
    }
    if (result === 'queue_unavailable') {
      throw unavailable(
        'queue_unavailable',
        'La correction automatique ne répond pas. Réessayez dans un instant.',
      );
    }
    return this.grading.get(teacherId, submissionId);
  }

  /** Grades again every photographed copy still on an earlier marking scheme. */
  async requestOutdated(teacherId: string, assessmentId: string) {
    const assessment = await this.access.assessment(teacherId, assessmentId);
    this.assertCanGrade(assessment.status);
    const { rubric } = await this.assessments.lockedRubric(
      this.db,
      assessmentId,
    );
    const outdated = await this.db
      .select({ id: submissions.id })
      .from(submissions)
      .where(
        and(
          eq(submissions.assessmentId, assessmentId),
          ne(submissions.rubricVersionId, rubric.id),
          exists(
            this.db
              .select({ id: pages.id })
              .from(pages)
              .where(eq(pages.submissionId, submissions.id)),
          ),
        ),
      )
      .orderBy(asc(submissions.createdAt));

    let queued = 0;
    for (const { id } of outdated) {
      const result = await this.start(teacherId, id);
      if (result === 'queued') queued++;
      if (result === 'quota_exceeded' || result === 'queue_unavailable') break;
    }
    return { outdated: outdated.length, queued };
  }

  /** Queues a copy if possible. When it is not, the reason is kept on the copy. */
  async start(teacherId: string, submissionId: string): Promise<StartResult> {
    if (!this.ai.enabled) return 'disabled';
    const job: GradeJob = {
      name: 'grade-submission',
      submissionId,
      teacherId,
      month: currentMonth(),
    };

    const result = await this.db.transaction(async (tx) => {
      const submission = await this.grading.lock(tx, submissionId);
      if (!submission || isInProgress(submission)) {
        return 'in_progress' as const;
      }
      const granted = await this.quota.take(tx, teacherId, job.month);
      await tx
        .update(submissions)
        .set(
          granted
            ? { aiStatus: 'queued', aiError: null }
            : { aiError: 'quota_exceeded' },
        )
        .where(eq(submissions.id, submissionId));
      return granted ? ('queued' as const) : ('quota_exceeded' as const);
    });
    if (result !== 'queued') return result;

    try {
      await this.queue.add(job);
      return 'queued';
    } catch (error) {
      this.logger.error({ error }, 'File de traitement injoignable');
      await this.fail(job, 'queue_unavailable');
      return 'queue_unavailable';
    }
  }

  /** Marks the copy as failed and gives it back to the teacher's quota, once. */
  fail(job: GradeJob, code: string): Promise<void> {
    return this.release(job, { aiStatus: 'failed', aiError: code });
  }

  /** The background job itself. Safe to run again after a crash. */
  async process(job: GradeJob): Promise<void> {
    const [row] = await this.db
      .select({ submission: submissions, assessment: assessments })
      .from(submissions)
      .innerJoin(assessments, eq(assessments.id, submissions.assessmentId))
      .where(eq(submissions.id, job.submissionId));
    if (!row) return this.abandon(job);
    const { submission, assessment } = row;
    // Delivered twice: the first run already finished.
    if (!RUNNING.includes(submission.aiStatus)) return;

    const locked = await this.assessments.lockedRubric(this.db, assessment.id);
    if (isSettled(submission, locked)) return this.abandon(job);

    await this.db
      .update(submissions)
      .set({ aiStatus: 'processing' })
      .where(eq(submissions.id, submission.id));
    const images = await this.pages.load(
      await this.pages.ofSubmission(submission.id),
    );

    const { scores, studentName } = await this.readCopy(
      job,
      locked,
      rubricContext(assessment, locked.rubric, locked.questions),
      assessment.id,
      images,
    );

    const applied = await this.db.transaction(async (tx) => {
      const current = await this.grading.lock(tx, submission.id);
      if (!current || isSettled(current, locked)) return false;
      await this.apply(tx, current, locked, scores);
      await this.grading.recompute(
        tx,
        current,
        assessment.maxScore,
        locked.rubric.finalRoundingStep,
      );
      await tx
        .update(submissions)
        .set({
          aiStatus: 'done',
          aiError: null,
          ...(studentName ? { detectedName: studentName } : {}),
        })
        .where(eq(submissions.id, submission.id));
      return true;
    });
    if (!applied) return this.abandon(job);

    if (studentName) {
      await this.assignStudent(
        submission.id,
        studentName,
        assessment.classroomId,
      );
    }
  }

  /** First reading by the cheap model; a second one by a stronger model when in doubt. */
  private async readCopy(
    job: GradeJob,
    { rubric, questions }: LockedRubric,
    context: string,
    assessmentId: string,
    images: Buffer[],
  ): Promise<Reading> {
    const read = async (model: string, purpose: 'grading' | 'escalation') => {
      const reply = await this.runs.read(
        {
          model,
          instructions: GRADING_INSTRUCTIONS,
          context,
          images,
          task: GRADING_TASK,
          schema: copyReadingSchema,
        },
        {
          teacherId: job.teacherId,
          assessmentId,
          submissionId: job.submissionId,
          purpose,
        },
      );
      if (reply.outcome !== 'ok') {
        return { reading: null, refused: reply.outcome === 'refused' };
      }
      const reading: Reading = {
        scores: reviewReading(reply.value, questions, rubric.pointStep),
        studentName: reply.value.studentName?.trim().slice(0, 200) || null,
      };
      return { reading, refused: false };
    };

    const first = (await read(this.config.get('AI_GRADING_MODEL'), 'grading'))
      .reading;
    if (first && !isUncertain(first.scores)) return first;

    try {
      const { reading, refused } = await read(
        this.config.get('AI_ESCALATION_MODEL'),
        'escalation',
      );
      if (reading) {
        return {
          ...reading,
          studentName: reading.studentName ?? first?.studentName ?? null,
        };
      }
      if (!first) {
        throw new PipelineError(refused ? 'ai_refused' : 'ai_unusable_answer');
      }
    } catch (error) {
      // A first reading with its doubts flagged is better than nothing.
      if (!first) throw error;
      this.logger.warn({ error }, 'Seconde lecture impossible');
    }
    return first;
  }

  private async apply(
    tx: DbExecutor,
    submission: Submission,
    { rubric, questions }: LockedRubric,
    proposals: readonly ProposedScore[],
  ) {
    const existing = await tx
      .select()
      .from(questionScores)
      .where(eq(questionScores.submissionId, submission.id));

    const rubricChanged = submission.rubricVersionId !== rubric.id;
    if (rubricChanged) {
      await tx
        .delete(questionScores)
        .where(eq(questionScores.submissionId, submission.id));
      await tx.insert(questionScores).values(
        questions.map((q) => ({
          submissionId: submission.id,
          questionId: q.id,
        })),
      );
      await tx
        .update(submissions)
        .set({ rubricVersionId: rubric.id })
        .where(eq(submissions.id, submission.id));
    }
    await this.audit.record(tx, {
      actorId: null,
      entityType: 'submission',
      entityId: submission.id,
      action: 'ai_grade',
      before: {
        rubricVersionId: submission.rubricVersionId,
        status: submission.status,
        totalScore: submission.totalScore,
        points: Object.fromEntries(
          existing.map((s) => [s.questionId, s.points]),
        ),
      },
      after: {
        rubricVersionId: rubric.id,
        proposed: Object.fromEntries(
          proposals.map((p) => [p.questionId, p.points]),
        ),
      },
    });

    const byTeacher = new Set(
      rubricChanged
        ? []
        : existing.filter((s) => s.setByTeacher).map((s) => s.questionId),
    );
    for (const p of proposals) {
      await tx
        .update(questionScores)
        .set({
          proposedPoints: p.points,
          transcription: p.transcription,
          confidence: p.confidence,
          // The teacher's own points and comment always win.
          ...(byTeacher.has(p.questionId)
            ? {}
            : {
                points: p.points,
                justification: p.justification,
                flagged: p.flagReason !== null,
                flagReason: p.flagReason,
              }),
        })
        .where(
          and(
            eq(questionScores.submissionId, submission.id),
            eq(questionScores.questionId, p.questionId),
          ),
        );
    }
  }

  /** Links the copy to the student named on it, if sure and if that student has no copy yet. */
  private async assignStudent(
    submissionId: string,
    name: string,
    classroomId: string,
  ) {
    const studentId = await this.grading.findStudent(name, classroomId);
    if (!studentId) return;
    try {
      await this.db
        .update(submissions)
        .set({ studentId })
        .where(
          and(eq(submissions.id, submissionId), isNull(submissions.studentId)),
        );
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
    }
  }

  /** The teacher validated or deleted the copy in the meantime: nothing to do. */
  private abandon(job: GradeJob): Promise<void> {
    return this.release(job, { aiStatus: 'none' });
  }

  /** Ends an unfinished job and refunds it. Does nothing if the job already ended. */
  private async release(
    job: GradeJob,
    state: { aiStatus: 'none' } | { aiStatus: 'failed'; aiError: string },
  ): Promise<void> {
    await this.db.transaction(async (tx) => {
      const submission = await this.grading.lock(tx, job.submissionId);
      if (submission) {
        if (!RUNNING.includes(submission.aiStatus)) return;
        await tx
          .update(submissions)
          .set(state)
          .where(
            and(
              eq(submissions.id, job.submissionId),
              inArray(submissions.aiStatus, RUNNING),
            ),
          );
      }
      await this.quota.giveBack(tx, job.teacherId, job.month);
    });
  }

  private assertCanGrade(status: string) {
    if (!this.ai.enabled) {
      throw unavailable(
        'ai_disabled',
        'La correction automatique n’est pas activée sur ce serveur.',
      );
    }
    if (status === 'closed') {
      throw conflict('assessment_closed', 'Ce devoir est clos.');
    }
  }
}

const isInProgress = (s: Submission) =>
  RUNNING.includes(s.aiStatus) &&
  s.updatedAt.getTime() > Date.now() - STALE_JOB_MS;

/** Validated on the current marking scheme: the AI must not touch it. */
const isSettled = (s: Submission, { rubric }: LockedRubric) =>
  s.status === 'validated' && s.rubricVersionId === rubric.id;
