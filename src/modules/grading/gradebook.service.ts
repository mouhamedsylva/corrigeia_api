import { Inject, Injectable } from '@nestjs/common';
import { and, asc, eq } from 'drizzle-orm';
import { DATABASE, type Database } from '../../database/database.js';
import {
  questionScores,
  students,
  submissions,
} from '../../database/schema/index.js';
import { AccessService } from '../access/access.service.js';
import { AssessmentsService } from '../assessments/assessments.service.js';
import { successRate, summarize } from './domain/statistics.js';

/**
 * The class "relevé de notes": every student of the class, with the mark of
 * their validated copy. Statistics only use validated marks.
 */
@Injectable()
export class GradebookService {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly access: AccessService,
    private readonly assessments: AssessmentsService,
  ) {}

  async get(teacherId: string, assessmentId: string) {
    const assessment = await this.access.assessment(teacherId, assessmentId);
    const classroom = await this.access.classroom(
      teacherId,
      assessment.classroomId,
    );

    const roster = await this.db
      .select({
        studentId: students.id,
        lastName: students.lastName,
        firstName: students.firstName,
        submissionId: submissions.id,
        status: submissions.status,
        totalScore: submissions.totalScore,
      })
      .from(students)
      .leftJoin(
        submissions,
        and(
          eq(submissions.studentId, students.id),
          eq(submissions.assessmentId, assessmentId),
        ),
      )
      .where(eq(students.classroomId, assessment.classroomId))
      .orderBy(asc(students.lastName), asc(students.firstName));

    const rows = roster.map((r) => ({
      studentId: r.studentId,
      lastName: r.lastName,
      firstName: r.firstName,
      submissionId: r.submissionId,
      status: r.status ?? ('absent' as const),
      score: r.status === 'validated' ? r.totalScore : null,
    }));

    const validated = rows.filter((r) => r.score !== null).map((r) => r.score!);
    const passMark = assessment.maxScore / 2;

    return {
      assessment: {
        id: assessment.id,
        title: assessment.title,
        classroom: classroom.name,
        subject: assessment.subject,
        maxScore: assessment.maxScore,
        heldOn: assessment.heldOn,
      },
      rows,
      stats: {
        ...summarize(validated),
        students: rows.length,
        absent: rows.filter((r) => r.status === 'absent').length,
        toValidate: rows.filter(
          (r) => r.status === 'to_review' || r.status === 'pending',
        ).length,
        passRate: validated.length
          ? Math.round(
              (validated.filter((s) => s >= passMark).length /
                validated.length) *
                100,
            ) / 100
          : null,
      },
      questions: await this.questionStats(assessmentId),
    };
  }

  /** Success rate per question, on the validated copies of the locked rubric. */
  private async questionStats(assessmentId: string) {
    let locked;
    try {
      locked = await this.assessments.lockedRubric(this.db, assessmentId);
    } catch {
      return [];
    }
    const scores = await this.db
      .select({
        questionId: questionScores.questionId,
        points: questionScores.points,
      })
      .from(questionScores)
      .innerJoin(submissions, eq(submissions.id, questionScores.submissionId))
      .where(
        and(
          eq(submissions.assessmentId, assessmentId),
          eq(submissions.status, 'validated'),
          eq(submissions.rubricVersionId, locked.rubric.id),
        ),
      );
    return locked.questions.map((q) => {
      const points = scores
        .filter((s) => s.questionId === q.id && s.points !== null)
        .map((s) => s.points!);
      return {
        questionId: q.id,
        label: q.label,
        maxPoints: q.maxPoints,
        graded: points.length,
        successRate: successRate(points, q.maxPoints),
      };
    });
  }
}
