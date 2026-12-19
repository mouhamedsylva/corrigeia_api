import {
  index,
  integer,
  pgTable,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';
import { id } from './_columns.js';
import { assessments } from './assessments.js';
import { submissions } from './submissions.js';

/** A photographed page: of the exam sheet (no submission) or of a student's copy. */
export const pages = pgTable(
  'pages',
  {
    id: id(),
    assessmentId: uuid()
      .notNull()
      .references(() => assessments.id, { onDelete: 'cascade' }),
    submissionId: uuid().references(() => submissions.id, {
      onDelete: 'cascade',
    }),
    position: integer().notNull(),
    storageKey: text().notNull().unique(),
    bytes: integer().notNull(),
    width: integer().notNull(),
    height: integer().notNull(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index().on(t.assessmentId), index().on(t.submissionId)],
);

export type Page = typeof pages.$inferSelect;
