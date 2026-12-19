import {
  index,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import { id, timestamps } from './_columns.js';
import { users } from './users.js';

export const classrooms = pgTable(
  'classrooms',
  {
    id: id(),
    teacherId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** e.g. "4e B" */
    name: text().notNull(),
    /** e.g. "4e", "Tle" */
    level: text().notNull(),
    /** e.g. "2026-2027" */
    schoolYear: text().notNull(),
    archivedAt: timestamp({ withTimezone: true }),
    ...timestamps,
  },
  (t) => [unique().on(t.teacherId, t.name, t.schoolYear)],
);

export const students = pgTable(
  'students',
  {
    id: id(),
    classroomId: uuid()
      .notNull()
      .references(() => classrooms.id, { onDelete: 'cascade' }),
    lastName: text().notNull(),
    firstName: text().notNull(),
    ...timestamps,
  },
  (t) => [index().on(t.classroomId)],
);

export type Classroom = typeof classrooms.$inferSelect;
export type Student = typeof students.$inferSelect;
