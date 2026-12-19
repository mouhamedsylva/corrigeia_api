import { numeric, pgEnum, timestamp, uuid } from 'drizzle-orm/pg-core';

export const id = () => uuid().primaryKey().defaultRandom();

export const timestamps = {
  createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp({ withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
};

/**
 * Points and marks: exact decimals (two digits), read as JS numbers.
 * Values are multiples of 0.25 at most, which binary floats represent exactly.
 */
export const points = () => numeric({ precision: 6, scale: 2, mode: 'number' });

/** Progress of a background AI job on a row. */
export const jobStatusEnum = pgEnum('job_status', [
  'none',
  'queued',
  'processing',
  'done',
  'failed',
]);
