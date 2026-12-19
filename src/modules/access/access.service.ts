import { Inject, Injectable } from '@nestjs/common';
import { and, eq } from 'drizzle-orm';
import { notFound } from '../../common/http/errors.js';
import {
  DATABASE,
  type Database,
  type DbExecutor,
} from '../../database/database.js';
import {
  type Assessment,
  assessments,
  type Classroom,
  classrooms,
  type Student,
  students,
  type Submission,
  submissions,
} from '../../database/schema/index.js';

/**
 * Loads a resource only if it belongs to the teacher. A resource of another
 * teacher answers 404, never 403: its existence is not disclosed.
 */
@Injectable()
export class AccessService {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  async classroom(
    teacherId: string,
    id: string,
    db: DbExecutor = this.db,
  ): Promise<Classroom> {
    const [row] = await db
      .select()
      .from(classrooms)
      .where(and(eq(classrooms.id, id), eq(classrooms.teacherId, teacherId)));
    if (!row) throw notFound('Classe');
    return row;
  }

  async student(
    teacherId: string,
    id: string,
    db: DbExecutor = this.db,
  ): Promise<Student> {
    const [row] = await db
      .select({ student: students })
      .from(students)
      .innerJoin(classrooms, eq(classrooms.id, students.classroomId))
      .where(and(eq(students.id, id), eq(classrooms.teacherId, teacherId)));
    if (!row) throw notFound('Élève');
    return row.student;
  }

  async assessment(
    teacherId: string,
    id: string,
    db: DbExecutor = this.db,
  ): Promise<Assessment> {
    const [row] = await db
      .select()
      .from(assessments)
      .where(and(eq(assessments.id, id), eq(assessments.teacherId, teacherId)));
    if (!row) throw notFound('Devoir');
    return row;
  }

  async submission(
    teacherId: string,
    id: string,
    db: DbExecutor = this.db,
  ): Promise<{ submission: Submission; assessment: Assessment }> {
    const [row] = await db
      .select({ submission: submissions, assessment: assessments })
      .from(submissions)
      .innerJoin(assessments, eq(assessments.id, submissions.assessmentId))
      .where(and(eq(submissions.id, id), eq(assessments.teacherId, teacherId)));
    if (!row) throw notFound('Copie');
    return row;
  }
}
