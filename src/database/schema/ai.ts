import {
  index,
  integer,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';
import { id } from './_columns.js';
import { assessments } from './assessments.js';
import { submissions } from './submissions.js';
import { users } from './users.js';

/** One call to a model: what it cost and how it ended. */
export const aiRuns = pgTable(
  'ai_runs',
  {
    id: id(),
    teacherId: uuid().references(() => users.id, { onDelete: 'set null' }),
    assessmentId: uuid().references(() => assessments.id, {
      onDelete: 'set null',
    }),
    submissionId: uuid().references(() => submissions.id, {
      onDelete: 'set null',
    }),
    purpose: text({ enum: ['extraction', 'grading', 'escalation'] }).notNull(),
    model: text().notNull(),
    outcome: text({
      enum: ['ok', 'invalid', 'refused', 'truncated'],
    }).notNull(),
    inputTokens: integer().notNull(),
    outputTokens: integer().notNull(),
    cacheReadTokens: integer().notNull(),
    cacheWriteTokens: integer().notNull(),
    /** Millionths of a US dollar; null when the model's price is unknown. */
    costMicroUsd: integer(),
    durationMs: integer().notNull(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index().on(t.teacherId, t.createdAt), index().on(t.assessmentId)],
);

/** Copies graded by the AI, per teacher and calendar month (Dakar is UTC). */
export const usageCounters = pgTable(
  'usage_counters',
  {
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** e.g. "2026-12" */
    month: text().notNull(),
    copies: integer().notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.userId, t.month] })],
);
