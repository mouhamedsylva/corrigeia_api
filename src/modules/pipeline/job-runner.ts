import { HttpException, Injectable, Logger } from '@nestjs/common';
import { AiUnavailableError } from '../ai/ai-provider.js';
import { AutoGradingService } from './auto-grading.service.js';
import { ExtractionService } from './extraction.service.js';
import type { Job } from './job-queue.js';
import { PipelineError } from './pipeline-error.js';

/** Runs a job, whatever the queue technology behind it. */
@Injectable()
export class JobRunner {
  private readonly logger = new Logger(JobRunner.name);

  constructor(
    private readonly grading: AutoGradingService,
    private readonly extraction: ExtractionService,
  ) {}

  /** Throws only when the job is worth another attempt; otherwise records the failure. */
  async run(job: Job, isLastAttempt: boolean): Promise<void> {
    try {
      await (job.name === 'grade-submission'
        ? this.grading.process(job)
        : this.extraction.process(job));
    } catch (error) {
      const { code, retryable } = describe(error);
      if (retryable && !isLastAttempt) throw error;
      this.logger.error({ error, job }, `Tâche ${job.name} abandonnée`);
      await this.giveUp(job, code);
    }
  }

  giveUp(job: Job, code = 'internal_error'): Promise<void> {
    return job.name === 'grade-submission'
      ? this.grading.fail(job, code)
      : this.extraction.fail(job, code);
  }
}

function describe(error: unknown): { code: string; retryable: boolean } {
  if (error instanceof PipelineError) return error;
  if (error instanceof AiUnavailableError) {
    return { code: 'ai_unavailable', retryable: error.retryable };
  }
  // A business rule (rubric locked meanwhile…): trying again changes nothing.
  if (error instanceof HttpException) {
    const body = error.getResponse() as { code?: string };
    return { code: body.code ?? 'internal_error', retryable: false };
  }
  return { code: 'internal_error', retryable: true };
}
