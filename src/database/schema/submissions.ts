import { sql } from 'drizzle-orm';
import {
  boolean,
  index,
  pgEnum,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { id, jobStatusEnum, points, timestamps } from './_columns.js';
import { assessments, rubricQuestions, rubricVersions } from './assessments.js';
import { students } from './classrooms.js';
import { users } from './users.js';

export const submissionStatusEnum = pgEnum('submission_status', [
  /** Captured, scores not complete yet. */
  'pending',
  /** Every question has a score; waiting for the teacher's validation. */
  'to_review',
  /** Explicitly validated by the teacher. */
  'validated',
]);

export const confidenceEnum = pgEnum('confidence', ['high', 'medium', 'low']);

/** A student's "copie" for one assessment. */
export const submissions = pgTable(
  'submissions',
  {
    id: id(),
    assessmentId: uuid()
      .notNull()
      .references(() => assessments.id, { onDelete: 'cascade' }),
    rubricVersionId: uuid()
      .notNull()
      .references(() => rubricVersions.id, { onDelete: 'restrict' }),
    /** Null until the copy is matched to a student of the class. */
    studentId: uuid().references(() => students.id, { onDelete: 'restrict' }),
    /** Name as read on the copy. */
    detectedName: text(),
    status: submissionStatusEnum().notNull().default('pending'),
    totalScore: points(),
    /** Chosen by the phone: resending the same capture never creates a second copy. */
    captureId: uuid(),
    aiStatus: jobStatusEnum().notNull().default('none'),
    aiError: text(),
    validatedAt: timestamp({ withTimezone: true }),
    validatedBy: uuid().references(() => users.id, { onDelete: 'set null' }),
    ...timestamps,
  },
  (t) => [
    index().on(t.assessmentId),
    unique().on(t.assessmentId, t.captureId),
    // One copy per student and assessment.
    uniqueIndex()
      .on(t.assessmentId, t.studentId)
      .where(sql`${t.studentId} is not null`),
  ],
);

export const questionScores = pgTable(
  'question_scores',
  {
    id: id(),
    submissionId: uuid()
      .notNull()
      .references(() => submissions.id, { onDelete: 'cascade' }),
    questionId: uuid()
      .notNull()
      .references(() => rubricQuestions.id, { onDelete: 'cascade' }),
    /** Points proposed by the AI (next iteration). */
    proposedPoints: points(),
    /** Points retained; null while the question is not graded. */
    points: points(),
    transcription: text(),
    justification: text(),
    confidence: confidenceEnum(),
    flagged: boolean().notNull().default(false),
    flagReason: text(),
    /** Points typed by the teacher are never overwritten by the AI. */
    setByTeacher: boolean().notNull().default(false),
    ...timestamps,
  },
  (t) => [unique().on(t.submissionId, t.questionId)],
);

export type Submission = typeof submissions.$inferSelect;
export type QuestionScore = typeof questionScores.$inferSelect;
