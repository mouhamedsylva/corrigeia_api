import { sql } from 'drizzle-orm';
import { check, pgEnum, pgTable, text } from 'drizzle-orm/pg-core';
import { id, timestamps } from './_columns.js';

export const planEnum = pgEnum('plan', [
  'discovery',
  'pass',
  'teacher',
  'teacher_plus',
]);

export const users = pgTable(
  'users',
  {
    id: id(),
    /** E.164, e.g. +221771234567 */
    phone: text().unique(),
    /** Stored lower-cased. */
    email: text().unique(),
    fullName: text(),
    plan: planEnum().notNull().default('discovery'),
    ...timestamps,
  },
  (t) => [
    check(
      'users_phone_or_email',
      sql`${t.phone} is not null or ${t.email} is not null`,
    ),
  ],
);

export type User = typeof users.$inferSelect;
