import { Inject, Injectable } from '@nestjs/common';
import { and, asc, eq } from 'drizzle-orm';
import { conflict, notFound, unprocessable } from '../../common/http/errors.js';
import {
  DATABASE,
  type Database,
  type DbExecutor,
} from '../../database/database.js';
import { isUniqueViolation } from '../../database/pg-errors.js';
import {
  questionScores,
  rubricQuestions,
  rubricVersions,
  students,
  type Submission,
  submissions,
} from '../../database/schema/index.js';
import { AccessService } from '../access/access.service.js';
import { AssessmentsService } from '../assessments/assessments.service.js';
import { AuditService } from '../audit/audit.service.js';
import { PagesService } from '../pages/pages.service.js';
import { matchName } from '../classrooms/domain/name-matching.js';
import type {
  AssignStudentDto,
  CreateSubmissionDto,
  SetScoreDto,
} from './grading.schemas.js';
import { checkPoints, computeTotal } from './domain/scoring.js';

const POINTS_ERRORS = {
  step: 'Ces points ne respectent pas la fraction minimale du barème.',
  above_max: 'Ces points dépassent le maximum de la question.',
  negative: 'Points négatifs non autorisés pour cette question.',
} as const;

const duplicate = () =>
  conflict(
    'duplicate_submission',
    'Cet élève a déjà une copie pour ce devoir.',
  );

@Injectable()
export class GradingService {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly access: AccessService,
    private readonly assessments: AssessmentsService,
    private readonly audit: AuditService,
    private readonly pages: PagesService,
  ) {}

  /**
   * Registers a copy against the locked rubric. When only the name read on the
   * copy is given, it is matched to the class list; an uncertain match leaves
   * the copy unassigned for the teacher to choose.
   */
  async create(
    teacherId: string,
    assessmentId: string,
    dto: CreateSubmissionDto,
  ) {
    const id = await this.register(teacherId, assessmentId, dto);
    return this.get(teacherId, id);
  }

  /** Same as `create`; `alsoInsert` runs in the same transaction. */
  async register(
    teacherId: string,
    assessmentId: string,
    dto: Partial<CreateSubmissionDto> & { captureId?: string },
    alsoInsert?: (tx: DbExecutor, submissionId: string) => Promise<void>,
  ): Promise<string> {
    const assessment = await this.access.assessment(teacherId, assessmentId);
    if (assessment.status === 'closed') {
      throw conflict('assessment_closed', 'Ce devoir est clos.');
    }
    const { rubric, questions } = await this.assessments.lockedRubric(
      this.db,
      assessmentId,
    );

    let studentId = dto.studentId ?? null;
    if (studentId) {
      await this.assertStudentInClass(studentId, assessment.classroomId);
    } else if (dto.detectedName) {
      studentId = await this.findStudent(
        dto.detectedName,
        assessment.classroomId,
      );
    }

    try {
      return await this.db.transaction(async (tx) => {
        const [submission] = await tx
          .insert(submissions)
          .values({
            assessmentId,
            rubricVersionId: rubric.id,
            studentId,
            detectedName: dto.detectedName,
            captureId: dto.captureId,
          })
          .returning({ id: submissions.id });
        await tx.insert(questionScores).values(
          questions.map((q) => ({
            submissionId: submission!.id,
            questionId: q.id,
          })),
        );
        await alsoInsert?.(tx, submission!.id);
        return submission!.id;
      });
    } catch (error) {
      if (isUniqueViolation(error)) throw duplicate();
      throw error;
    }
  }

  async list(teacherId: string, assessmentId: string) {
    await this.access.assessment(teacherId, assessmentId);
    return this.db
      .select({
        id: submissions.id,
        status: submissions.status,
        totalScore: submissions.totalScore,
        detectedName: submissions.detectedName,
        aiStatus: submissions.aiStatus,
        aiError: submissions.aiError,
        rubricVersionId: submissions.rubricVersionId,
        studentId: submissions.studentId,
        firstName: students.firstName,
        lastName: students.lastName,
        validatedAt: submissions.validatedAt,
        createdAt: submissions.createdAt,
      })
      .from(submissions)
      .leftJoin(students, eq(students.id, submissions.studentId))
      .where(eq(submissions.assessmentId, assessmentId))
      .orderBy(asc(students.lastName), asc(submissions.createdAt));
  }

  /** A copy with its question-by-question scores. */
  async get(teacherId: string, id: string, db: DbExecutor = this.db) {
    const { submission, assessment } = await this.access.submission(
      teacherId,
      id,
      db,
    );
    const scores = await db
      .select({
        questionId: rubricQuestions.id,
        label: rubricQuestions.label,
        exercise: rubricQuestions.exercise,
        maxPoints: rubricQuestions.maxPoints,
        isBonus: rubricQuestions.isBonus,
        points: questionScores.points,
        proposedPoints: questionScores.proposedPoints,
        transcription: questionScores.transcription,
        justification: questionScores.justification,
        confidence: questionScores.confidence,
        flagged: questionScores.flagged,
        flagReason: questionScores.flagReason,
        setByTeacher: questionScores.setByTeacher,
      })
      .from(questionScores)
      .innerJoin(
        rubricQuestions,
        eq(rubricQuestions.id, questionScores.questionId),
      )
      .where(eq(questionScores.submissionId, id))
      .orderBy(asc(rubricQuestions.position));
    const [rubric] = await db
      .select({ pointStep: rubricVersions.pointStep })
      .from(rubricVersions)
      .where(eq(rubricVersions.id, submission.rubricVersionId));
    return {
      ...submission,
      maxScore: assessment.maxScore,
      pointStep: rubric!.pointStep,
      scores,
    };
  }

  async assignStudent(
    teacherId: string,
    id: string,
    dto: AssignStudentDto,
    actorId: string,
  ) {
    const { submission, assessment } = await this.access.submission(
      teacherId,
      id,
    );
    if (dto.studentId)
      await this.assertStudentInClass(dto.studentId, assessment.classroomId);
    try {
      await this.db.transaction(async (tx) => {
        await tx
          .update(submissions)
          .set({ studentId: dto.studentId })
          .where(eq(submissions.id, id));
        await this.audit.record(tx, {
          actorId,
          entityType: 'submission',
          entityId: id,
          action: 'assign_student',
          before: { studentId: submission.studentId },
          after: { studentId: dto.studentId },
        });
      });
    } catch (error) {
      if (isUniqueViolation(error)) throw duplicate();
      throw error;
    }
    return this.get(teacherId, id);
  }

  /**
   * Sets the points of one question and recomputes the mark. Changing a
   * validated copy sends it back for validation.
   */
  async setScore(
    teacherId: string,
    id: string,
    questionId: string,
    dto: SetScoreDto,
    actorId: string,
  ) {
    return this.db.transaction(async (tx) => {
      await this.lock(tx, id);
      const { submission, assessment } = await this.access.submission(
        teacherId,
        id,
        tx,
      );
      this.assertOpen(assessment.status);

      const [row] = await tx
        .select({
          score: questionScores,
          question: rubricQuestions,
          rubric: rubricVersions,
        })
        .from(questionScores)
        .innerJoin(
          rubricQuestions,
          eq(rubricQuestions.id, questionScores.questionId),
        )
        .innerJoin(
          rubricVersions,
          eq(rubricVersions.id, rubricQuestions.rubricVersionId),
        )
        .where(
          and(
            eq(questionScores.submissionId, id),
            eq(questionScores.questionId, questionId),
          ),
        )
        .for('update', { of: questionScores });
      if (!row) throw notFound('Question');

      const check = checkPoints(row.question, dto.points, row.rubric.pointStep);
      if (!check.ok)
        throw unprocessable(
          `points_${check.reason}`,
          POINTS_ERRORS[check.reason],
        );

      await tx
        .update(questionScores)
        .set({
          points: dto.points,
          setByTeacher: true,
          flagged: false,
          flagReason: null,
          ...(dto.justification === undefined
            ? {}
            : { justification: dto.justification }),
        })
        .where(eq(questionScores.id, row.score.id));
      await this.audit.record(tx, {
        actorId,
        entityType: 'question_score',
        entityId: row.score.id,
        action: 'set_points',
        before: { points: row.score.points },
        after: { points: dto.points },
      });

      await this.recompute(
        tx,
        submission,
        assessment.maxScore,
        row.rubric.finalRoundingStep,
      );
      return this.get(teacherId, id, tx);
    });
  }

  /** Explicit teacher validation: the only way a mark reaches the gradebook. */
  async validate(teacherId: string, id: string, actorId: string) {
    return this.db.transaction(async (tx) => {
      await this.lock(tx, id);
      const { submission, assessment } = await this.access.submission(
        teacherId,
        id,
        tx,
      );
      this.assertOpen(assessment.status);
      if (submission.status === 'validated') {
        throw conflict('already_validated', 'Cette copie est déjà validée.');
      }
      if (!submission.studentId) {
        throw unprocessable(
          'student_missing',
          'Associez la copie à un élève avant de la valider.',
        );
      }
      if (submission.status !== 'to_review' || submission.totalScore === null) {
        throw unprocessable(
          'scores_incomplete',
          'Toutes les questions doivent être notées.',
        );
      }
      await tx
        .update(submissions)
        .set({
          status: 'validated',
          validatedAt: new Date(),
          validatedBy: actorId,
        })
        .where(eq(submissions.id, id));
      await this.audit.record(tx, {
        actorId,
        entityType: 'submission',
        entityId: id,
        action: 'validate',
        after: { totalScore: submission.totalScore },
      });
      return this.get(teacherId, id, tx);
    });
  }

  /** Removes a copy captured by mistake. Validated copies are kept. */
  async remove(teacherId: string, id: string) {
    const { submission } = await this.access.submission(teacherId, id);
    if (submission.status === 'validated') {
      throw conflict(
        'submission_validated',
        'Une copie validée ne peut pas être supprimée.',
      );
    }
    const photos = await this.pages.ofSubmission(id);
    await this.db.delete(submissions).where(eq(submissions.id, id));
    await this.pages.discard(photos.map((p) => p.storageKey));
  }

  /** The student of the class with this name, only when there is no doubt. */
  async findStudent(name: string, classroomId: string): Promise<string | null> {
    const roster = await this.db
      .select()
      .from(students)
      .where(eq(students.classroomId, classroomId));
    const match = matchName(name, roster);
    return match.kind === 'sure' ? match.studentId : null;
  }

  /**
   * One writer at a time per copy: two scores saved at the same moment (or the
   * teacher and the AI) would otherwise each compute a total without the other.
   */
  async lock(tx: DbExecutor, submissionId: string): Promise<Submission | null> {
    const [row] = await tx
      .select()
      .from(submissions)
      .where(eq(submissions.id, submissionId))
      .for('update');
    return row ?? null;
  }

  /** Recomputes the mark; the copy then waits for the teacher's validation. */
  async recompute(
    tx: DbExecutor,
    submission: Pick<Submission, 'id'>,
    maxScore: number,
    finalRoundingStep: number,
  ) {
    const rows = await tx
      .select({ question: rubricQuestions, points: questionScores.points })
      .from(questionScores)
      .innerJoin(
        rubricQuestions,
        eq(rubricQuestions.id, questionScores.questionId),
      )
      .where(eq(questionScores.submissionId, submission.id));
    const total = computeTotal(
      new Map(rows.map((r) => [r.question.id, r.points])),
      rows.map((r) => r.question),
      maxScore,
      finalRoundingStep,
    );
    await tx
      .update(submissions)
      .set({
        totalScore: total,
        status: total === null ? 'pending' : 'to_review',
        validatedAt: null,
        validatedBy: null,
      })
      .where(eq(submissions.id, submission.id));
  }

  private assertOpen(status: string) {
    if (status === 'closed')
      throw conflict('assessment_closed', 'Ce devoir est clos.');
  }

  private async assertStudentInClass(studentId: string, classroomId: string) {
    const [student] = await this.db
      .select({ id: students.id })
      .from(students)
      .where(
        and(eq(students.id, studentId), eq(students.classroomId, classroomId)),
      );
    if (!student) {
      throw unprocessable(
        'student_not_in_class',
        'Cet élève n’appartient pas à la classe du devoir.',
      );
    }
  }
}
