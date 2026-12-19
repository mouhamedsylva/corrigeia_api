/** Work done in the background, with everything needed to run it again. */
export type Job =
  | { name: 'extract-rubric'; assessmentId: string; replace: boolean }
  | {
      name: 'grade-submission';
      submissionId: string;
      teacherId: string;
      /** Month whose quota paid for this job, e.g. "2026-12". */
      month: string;
    };

export abstract class JobQueue {
  abstract add(job: Job): Promise<void>;
}

/** Statuses of a job that has not ended. */
export const RUNNING: ('none' | 'queued' | 'processing' | 'done' | 'failed')[] =
  ['queued', 'processing'];

/** A job silent for this long was lost: the teacher may start it again. */
export const STALE_JOB_MS = 60 * 60_000;
