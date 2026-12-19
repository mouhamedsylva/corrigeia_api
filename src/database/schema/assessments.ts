import {
  boolean,
  date,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import { id, jobStatusEnum, points, timestamps } from './_columns.js';
import { classrooms } from './classrooms.js';
import { users } from './users.js';

export const assessmentKindEnum = pgEnum('assessment_kind', [
  'devoir',
  'composition',
  'interrogation',
]);

export const assessmentStatusEnum = pgEnum('assessment_status', [
  'draft',
  'grading',
  'closed',
]);

export const rubricStatusEnum = pgEnum('rubric_status', ['draft', 'locked']);

/** A "devoir": one test given to one class. */
export const assessments = pgTable(
  'assessments',
  {
    id: id(),
    classroomId: uuid()
      .notNull()
      .references(() => classrooms.id, { onDelete: 'cascade' }),
    teacherId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    title: text().notNull(),
    subject: text().notNull(),
    kind: assessmentKindEnum().notNull().default('devoir'),
    maxScore: points().notNull().default(20),
    heldOn: date({ mode: 'string' }),
    status: assessmentStatusEnum().notNull().default('draft'),
    /** Reading of the exam sheet by the AI. */
    extractionStatus: jobStatusEnum().notNull().default('none'),
    extractionError: text(),
    /** Remarks for the teacher, e.g. points missing on the sheet. */
    extractionNotes: jsonb().$type<string[]>(),
    ...timestamps,
  },
  (t) => [index().on(t.classroomId), index().on(t.teacherId)],
);

/**
 * The "référentiel" (marking scheme + answer key). Locked versions are
 * immutable; a correction creates a new version.
 */
export const rubricVersions = pgTable(
  'rubric_versions',
  {
    id: id(),
    assessmentId: uuid()
      .notNull()
      .references(() => assessments.id, { onDelete: 'cascade' }),
    version: integer().notNull(),
    status: rubricStatusEnum().notNull().default('draft'),
    /** Smallest fraction of a point a question can receive: 0.25, 0.5 or 1. */
    pointStep: points().notNull().default(0.25),
    /** The final mark is rounded to this step. */
    finalRoundingStep: points().notNull().default(0.25),
    lockedAt: timestamp({ withTimezone: true }),
    ...timestamps,
  },
  (t) => [unique().on(t.assessmentId, t.version)],
);

export interface RubricStep {
  label: string;
  points: number;
}

export const rubricQuestions = pgTable(
  'rubric_questions',
  {
    id: id(),
    rubricVersionId: uuid()
      .notNull()
      .references(() => rubricVersions.id, { onDelete: 'cascade' }),
    position: integer().notNull(),
    /** e.g. "Exercice 2" */
    exercise: text(),
    /** e.g. "2.b" */
    label: text().notNull(),
    prompt: text(),
    expectedAnswer: text(),
    maxPoints: points().notNull(),
    /** Graded steps for maths and physics (formula, computation, result…). */
    steps: jsonb().$type<RubricStep[]>(),
    /** Bonus points never push the mark above the assessment's maximum. */
    isBonus: boolean().notNull().default(false),
    /** Wrong answers may cost points (e.g. some multiple-choice questions). */
    allowNegative: boolean().notNull().default(false),
  },
  (t) => [unique().on(t.rubricVersionId, t.position)],
);

export type Assessment = typeof assessments.$inferSelect;
export type RubricVersion = typeof rubricVersions.$inferSelect;
export type RubricQuestion = typeof rubricQuestions.$inferSelect;
