import { Inject, Injectable } from '@nestjs/common';
import { and, asc, count, eq, isNull } from 'drizzle-orm';
import { conflict } from '../../common/http/errors.js';
import { DATABASE, type Database } from '../../database/database.js';
import { isUniqueViolation } from '../../database/pg-errors.js';
import {
  classrooms,
  students,
  submissions,
} from '../../database/schema/index.js';
import { AccessService } from '../access/access.service.js';
import type {
  BulkStudentsDto,
  CreateClassroomDto,
  StudentDto,
  UpdateClassroomDto,
  UpdateStudentDto,
} from './classrooms.schemas.js';
import { PagesService } from '../pages/pages.service.js';
import { matchName } from './domain/name-matching.js';

const duplicateClassroom = () =>
  conflict(
    'classroom_exists',
    'Une classe porte déjà ce nom pour cette année scolaire.',
  );

@Injectable()
export class ClassroomsService {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly access: AccessService,
    private readonly pages: PagesService,
  ) {}

  list(teacherId: string, includeArchived: boolean) {
    return this.db
      .select({
        id: classrooms.id,
        name: classrooms.name,
        level: classrooms.level,
        schoolYear: classrooms.schoolYear,
        archivedAt: classrooms.archivedAt,
        studentCount: count(students.id),
      })
      .from(classrooms)
      .leftJoin(students, eq(students.classroomId, classrooms.id))
      .where(
        and(
          eq(classrooms.teacherId, teacherId),
          includeArchived ? undefined : isNull(classrooms.archivedAt),
        ),
      )
      .groupBy(classrooms.id)
      .orderBy(asc(classrooms.schoolYear), asc(classrooms.name));
  }

  async create(teacherId: string, dto: CreateClassroomDto) {
    try {
      const [row] = await this.db
        .insert(classrooms)
        .values({ ...dto, teacherId })
        .returning();
      return row!;
    } catch (error) {
      if (isUniqueViolation(error)) throw duplicateClassroom();
      throw error;
    }
  }

  get(teacherId: string, id: string) {
    return this.access.classroom(teacherId, id);
  }

  async update(teacherId: string, id: string, dto: UpdateClassroomDto) {
    await this.access.classroom(teacherId, id);
    const { archived, ...fields } = dto;
    try {
      const [row] = await this.db
        .update(classrooms)
        .set({
          ...fields,
          ...(archived === undefined
            ? {}
            : { archivedAt: archived ? new Date() : null }),
        })
        .where(eq(classrooms.id, id))
        .returning();
      return row!;
    } catch (error) {
      if (isUniqueViolation(error)) throw duplicateClassroom();
      throw error;
    }
  }

  /** Deletes a class and its assessments. Refused once a copy was graded: archive it instead. */
  async remove(teacherId: string, id: string) {
    await this.access.classroom(teacherId, id);
    const [used] = await this.db
      .select({ n: count() })
      .from(submissions)
      .innerJoin(students, eq(students.id, submissions.studentId))
      .where(eq(students.classroomId, id));
    if ((used?.n ?? 0) > 0) {
      throw conflict(
        'classroom_has_grades',
        'Cette classe a des copies notées : archivez-la plutôt.',
      );
    }
    const photos = await this.pages.keysOfClassroom(id);
    await this.db.delete(classrooms).where(eq(classrooms.id, id));
    await this.pages.discard(photos);
  }

  async listStudents(teacherId: string, classroomId: string) {
    await this.access.classroom(teacherId, classroomId);
    return this.db
      .select()
      .from(students)
      .where(eq(students.classroomId, classroomId))
      .orderBy(asc(students.lastName), asc(students.firstName));
  }

  async addStudents(
    teacherId: string,
    classroomId: string,
    dto: BulkStudentsDto | StudentDto,
  ) {
    await this.access.classroom(teacherId, classroomId);
    const list = 'students' in dto ? dto.students : [dto];
    return this.db
      .insert(students)
      .values(list.map((s) => ({ ...s, classroomId })))
      .returning();
  }

  async updateStudent(teacherId: string, id: string, dto: UpdateStudentDto) {
    await this.access.student(teacherId, id);
    const [row] = await this.db
      .update(students)
      .set(dto)
      .where(eq(students.id, id))
      .returning();
    return row!;
  }

  async removeStudent(teacherId: string, id: string) {
    await this.access.student(teacherId, id);
    const [used] = await this.db
      .select({ n: count() })
      .from(submissions)
      .where(eq(submissions.studentId, id));
    if ((used?.n ?? 0) > 0) {
      throw conflict(
        'student_has_grades',
        'Cet élève a des copies : il ne peut pas être supprimé.',
      );
    }
    await this.db.delete(students).where(eq(students.id, id));
  }

  /** Suggests the students of the class whose name matches the one read on a copy. */
  async match(teacherId: string, classroomId: string, name: string) {
    const roster = await this.listStudents(teacherId, classroomId);
    const result = matchName(name, roster);
    const byId = new Map(roster.map((s) => [s.id, s]));
    return {
      kind: result.kind,
      studentId: result.kind === 'sure' ? result.studentId : null,
      candidates: result.candidates.map((c) => ({
        ...c,
        student: byId.get(c.studentId),
      })),
    };
  }
}
