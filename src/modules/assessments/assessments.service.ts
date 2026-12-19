import { Inject, Injectable } from '@nestjs/common';
import { and, asc, count, desc, eq, isNull, ne, sql } from 'drizzle-orm';
import { conflict, notFound, unprocessable } from '../../common/http/errors.js';
import {
  DATABASE,
  type Database,
  type DbExecutor,
} from '../../database/database.js';
import {
  type Assessment,
  assessments,
  classrooms,
  rubricQuestions,
  type RubricVersion,
  rubricVersions,
  students,
  submissions,
} from '../../database/schema/index.js';
import { AccessService } from '../access/access.service.js';
import { AuditService } from '../audit/audit.service.js';
import { PagesService } from '../pages/pages.service.js';
import { rubricTotal } from '../grading/domain/scoring.js';
import type {
  CreateAssessmentDto,
  SaveRubricDto,
  UpdateAssessmentDto,
} from './assessments.schemas.js';

@Injectable()
export class AssessmentsService {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly access: AccessService,
    private readonly audit: AuditService,
    private readonly pages: PagesService,
  ) {}

  /** Assessments of the active classes, with how far the grading went. */
  overview(teacherId: string) {
    const copies = this.db
      .select({
        assessmentId: submissions.assessmentId,
        total: count().as('copies_total'),
        validated:
          sql<number>`count(*) filter (where ${submissions.status} = 'validated')`
            .mapWith(Number)
            .as('copies_validated'),
        toReview:
          sql<number>`count(*) filter (where ${submissions.status} = 'to_review')`
            .mapWith(Number)
            .as('copies_to_review'),
      })
      .from(submissions)
      .groupBy(submissions.assessmentId)
      .as('copies');
    const roster = this.db
      .select({
        classroomId: students.classroomId,
        total: count().as('students_total'),
      })
      .from(students)
      .groupBy(students.classroomId)
      .as('roster');

    return this.db
      .select({
        id: assessments.id,
        title: assessments.title,
        subject: assessments.subject,
        kind: assessments.kind,
        status: assessments.status,
        maxScore: assessments.maxScore,
        heldOn: assessments.heldOn,
        createdAt: assessments.createdAt,
        classroomId: classrooms.id,
        classroomName: classrooms.name,
        students: sql<number>`coalesce(${roster.total}, 0)`.mapWith(Number),
        copies: sql<number>`coalesce(${copies.total}, 0)`.mapWith(Number),
        validated: sql<number>`coalesce(${copies.validated}, 0)`.mapWith(
          Number,
        ),
        toReview: sql<number>`coalesce(${copies.toReview}, 0)`.mapWith(Number),
      })
      .from(assessments)
      .innerJoin(classrooms, eq(classrooms.id, assessments.classroomId))
      .leftJoin(copies, eq(copies.assessmentId, assessments.id))
      .leftJoin(roster, eq(roster.classroomId, classrooms.id))
      .where(
        and(
          eq(assessments.teacherId, teacherId),
          isNull(classrooms.archivedAt),
        ),
      )
      .orderBy(desc(assessments.createdAt));
  }

  async list(teacherId: string, classroomId: string) {
    await this.access.classroom(teacherId, classroomId);
    return this.db
      .select()
      .from(assessments)
      .where(eq(assessments.classroomId, classroomId))
      .orderBy(desc(assessments.heldOn), desc(assessments.createdAt));
  }

  /** Creates the assessment with an empty draft rubric (version 1). */
  async create(
    teacherId: string,
    classroomId: string,
    dto: CreateAssessmentDto,
  ) {
    await this.access.classroom(teacherId, classroomId);
    return this.db.transaction(async (tx) => {
      const [assessment] = await tx
        .insert(assessments)
        .values({ ...dto, classroomId, teacherId })
        .returning();
      await tx
        .insert(rubricVersions)
        .values({ assessmentId: assessment!.id, version: 1 });
      return assessment!;
    });
  }

  get(teacherId: string, id: string) {
    return this.access.assessment(teacherId, id);
  }

  async update(teacherId: string, id: string, dto: UpdateAssessmentDto) {
    const assessment = await this.access.assessment(teacherId, id);
    if (dto.maxScore !== undefined && dto.maxScore !== assessment.maxScore) {
      const rubric = await this.latestRubric(this.db, id);
      if (rubric.status === 'locked') {
        throw conflict(
          'rubric_locked',
          'Le barème est verrouillé : créez une nouvelle version pour changer la note maximale.',
        );
      }
    }
    if (dto.status === 'grading' && assessment.status === 'draft') {
      throw unprocessable(
        'rubric_not_locked',
        'Verrouillez le barème avant de corriger.',
      );
    }
    const [row] = await this.db
      .update(assessments)
      .set(dto)
      .where(eq(assessments.id, id))
      .returning();
    return row!;
  }

  async remove(teacherId: string, id: string) {
    await this.access.assessment(teacherId, id);
    const [used] = await this.db
      .select({ n: count() })
      .from(submissions)
      .where(eq(submissions.assessmentId, id));
    if ((used?.n ?? 0) > 0) {
      throw conflict(
        'assessment_has_submissions',
        'Ce devoir a déjà des copies : il ne peut pas être supprimé.',
      );
    }
    const exam = await this.pages.ofExam(id);
    await this.db.delete(assessments).where(eq(assessments.id, id));
    await this.pages.discard(exam.map((p) => p.storageKey));
  }

  /** The latest rubric version, with its questions in order. */
  async getRubric(
    teacherId: string,
    assessmentId: string,
    db: DbExecutor = this.db,
  ) {
    const assessment = await this.access.assessment(
      teacherId,
      assessmentId,
      db,
    );
    const rubric = await this.latestRubric(db, assessmentId);
    return this.withQuestions(db, assessment, rubric);
  }

  /**
   * Replaces the questions and rules of the draft version. With `onlyIfEmpty`,
   * questions already entered by the teacher are never replaced.
   */
  async saveRubric(
    teacherId: string,
    assessmentId: string,
    dto: SaveRubricDto,
    { onlyIfEmpty = false, db = this.db as DbExecutor } = {},
  ) {
    await this.access.assessment(teacherId, assessmentId, db);
    return db.transaction(async (tx) => {
      const rubric = await this.latestRubric(tx, assessmentId, true);
      if (rubric.status === 'locked') {
        throw conflict(
          'rubric_locked',
          'Ce barème est verrouillé : créez une nouvelle version.',
        );
      }
      if (onlyIfEmpty) await this.assertNoQuestion(tx, rubric.id);
      await tx
        .update(rubricVersions)
        .set({
          pointStep: dto.pointStep,
          finalRoundingStep: dto.finalRoundingStep,
        })
        .where(eq(rubricVersions.id, rubric.id));
      await tx
        .delete(rubricQuestions)
        .where(eq(rubricQuestions.rubricVersionId, rubric.id));
      if (dto.questions.length > 0) {
        await tx.insert(rubricQuestions).values(
          dto.questions.map((q, position) => ({
            ...q,
            steps: q.steps?.length ? q.steps : null,
            rubricVersionId: rubric.id,
            position,
          })),
        );
      }
      return this.getRubric(teacherId, assessmentId, tx);
    });
  }

  /**
   * Locks the draft: from now on copies are graded against it. The total of
   * the non-bonus questions must equal the assessment's maximum.
   */
  async lockRubric(teacherId: string, assessmentId: string, actorId: string) {
    return this.db.transaction(async (tx) => {
      const assessment = await this.access.assessment(
        teacherId,
        assessmentId,
        tx,
      );
      const rubric = await this.latestRubric(tx, assessmentId, true);
      if (rubric.status === 'locked') {
        throw conflict('rubric_locked', 'Ce barème est déjà verrouillé.');
      }
      const questions = await tx
        .select()
        .from(rubricQuestions)
        .where(eq(rubricQuestions.rubricVersionId, rubric.id));
      if (questions.length === 0) {
        throw unprocessable(
          'rubric_empty',
          'Ajoutez au moins une question avant de verrouiller.',
        );
      }
      const total = rubricTotal(questions);
      if (total !== assessment.maxScore) {
        throw unprocessable(
          'rubric_total_mismatch',
          `Le total du barème (${total}) ne correspond pas à la note maximale (${assessment.maxScore}).`,
        );
      }

      const [locked] = await tx
        .update(rubricVersions)
        .set({ status: 'locked', lockedAt: new Date() })
        .where(eq(rubricVersions.id, rubric.id))
        .returning();
      if (assessment.status === 'draft') {
        await tx
          .update(assessments)
          .set({ status: 'grading' })
          .where(eq(assessments.id, assessmentId));
      }
      await this.audit.record(tx, {
        actorId,
        entityType: 'rubric_version',
        entityId: rubric.id,
        action: 'lock',
        after: { version: rubric.version, total },
      });

      // Copies graded with an earlier version, to re-grade or keep (§4.6).
      const [previous] = await tx
        .select({ n: count() })
        .from(submissions)
        .where(
          and(
            eq(submissions.assessmentId, assessmentId),
            ne(submissions.rubricVersionId, rubric.id),
          ),
        );

      const result = await this.withQuestions(
        tx,
        { ...assessment, status: 'grading' },
        locked!,
      );
      return { ...result, submissionsOnPreviousVersions: previous?.n ?? 0 };
    });
  }

  /** Opens a new draft version, copied from the locked one. */
  async newRubricVersion(teacherId: string, assessmentId: string) {
    await this.access.assessment(teacherId, assessmentId);
    return this.db.transaction(async (tx) => {
      const current = await this.latestRubric(tx, assessmentId, true);
      if (current.status === 'draft') {
        throw conflict(
          'rubric_draft_exists',
          'Une version brouillon est déjà ouverte.',
        );
      }
      const [draft] = await tx
        .insert(rubricVersions)
        .values({
          assessmentId,
          version: current.version + 1,
          pointStep: current.pointStep,
          finalRoundingStep: current.finalRoundingStep,
        })
        .returning();
      const questions = await tx
        .select()
        .from(rubricQuestions)
        .where(eq(rubricQuestions.rubricVersionId, current.id));
      if (questions.length > 0) {
        await tx.insert(rubricQuestions).values(
          questions.map(({ id: _id, ...q }) => ({
            ...q,
            rubricVersionId: draft!.id,
          })),
        );
      }
      return this.getRubric(teacherId, assessmentId, tx);
    });
  }

  /** The version copies are graded against: the latest locked one. */
  async lockedRubric(db: DbExecutor, assessmentId: string) {
    const [rubric] = await db
      .select()
      .from(rubricVersions)
      .where(
        and(
          eq(rubricVersions.assessmentId, assessmentId),
          eq(rubricVersions.status, 'locked'),
        ),
      )
      .orderBy(desc(rubricVersions.version))
      .limit(1);
    if (!rubric) {
      throw unprocessable(
        'rubric_not_locked',
        'Verrouillez le barème avant de corriger des copies.',
      );
    }
    const questions = await db
      .select()
      .from(rubricQuestions)
      .where(eq(rubricQuestions.rubricVersionId, rubric.id))
      .orderBy(asc(rubricQuestions.position));
    return { rubric, questions };
  }

  /** The draft can be filled by the AI: not locked, and empty unless `replace`. */
  async assertFillable(assessmentId: string, replace: boolean) {
    const rubric = await this.latestRubric(this.db, assessmentId);
    if (rubric.status === 'locked') {
      throw conflict(
        'rubric_locked',
        'Ce barème est verrouillé : créez une nouvelle version.',
      );
    }
    if (!replace) await this.assertNoQuestion(this.db, rubric.id);
  }

  private async assertNoQuestion(db: DbExecutor, rubricVersionId: string) {
    const [existing] = await db
      .select({ n: count() })
      .from(rubricQuestions)
      .where(eq(rubricQuestions.rubricVersionId, rubricVersionId));
    if ((existing?.n ?? 0) > 0) {
      throw conflict(
        'rubric_not_empty',
        'Le barème contient déjà des questions : confirmez leur remplacement.',
      );
    }
  }

  private async latestRubric(
    db: DbExecutor,
    assessmentId: string,
    forUpdate = false,
  ): Promise<RubricVersion> {
    const query = db
      .select()
      .from(rubricVersions)
      .where(eq(rubricVersions.assessmentId, assessmentId))
      .orderBy(desc(rubricVersions.version))
      .limit(1);
    const [rubric] = forUpdate ? await query.for('update') : await query;
    if (!rubric) throw notFound('Barème');
    return rubric;
  }

  private async withQuestions(
    db: DbExecutor,
    assessment: Assessment,
    rubric: RubricVersion,
  ) {
    const questions = await db
      .select()
      .from(rubricQuestions)
      .where(eq(rubricQuestions.rubricVersionId, rubric.id))
      .orderBy(asc(rubricQuestions.position));
    return {
      ...rubric,
      maxScore: assessment.maxScore,
      total: rubricTotal(questions),
      questions,
    };
  }
}
