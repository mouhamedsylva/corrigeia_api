import {
  type AiReply,
  AiProvider,
  type AiRequest,
} from '../src/modules/ai/ai-provider.js';
import { type Job, JobQueue } from '../src/modules/pipeline/job-queue.js';
import type { JobRunner } from '../src/modules/pipeline/job-runner.js';
import { ObjectStorage } from '../src/storage/object-storage.js';

export class MemoryStorage extends ObjectStorage {
  readonly files = new Map<string, Buffer>();

  put(key: string, body: Buffer) {
    this.files.set(key, body);
    return Promise.resolve();
  }
  get(key: string) {
    const file = this.files.get(key);
    return file ? Promise.resolve(file) : Promise.reject(new Error('missing'));
  }
  delete(keys: readonly string[]) {
    for (const key of keys) this.files.delete(key);
    return Promise.resolve();
  }
  temporaryUrl(key: string) {
    return Promise.resolve(`https://storage.test/${key}?signature=x`);
  }
}

/** Keeps the jobs until the test runs them, with the retry rules of the real queue. */
export class ManualQueue extends JobQueue {
  readonly jobs: Job[] = [];
  down = false;
  runner!: JobRunner;

  add(job: Job) {
    if (this.down) return Promise.reject(new Error('Redis is down'));
    this.jobs.push(job);
    return Promise.resolve();
  }

  async runAll() {
    for (let job = this.jobs.shift(); job; job = this.jobs.shift()) {
      for (let attempt = 1; attempt <= 3; attempt++) {
        try {
          await this.runner.run(job, attempt === 3);
          break;
        } catch {
          // Next attempt.
        }
      }
    }
  }
}

type Answer =
  | { value: unknown }
  | { outcome: 'invalid' | 'refused' | 'truncated' }
  | { error: Error };

/** Answers what the test prepared, in order, and remembers the questions. */
export class ScriptedAi extends AiProvider {
  enabled = true;
  readonly answers: Answer[] = [];
  readonly requests: AiRequest<unknown>[] = [];
  /** Runs during the call: what the teacher does while the AI works. */
  meanwhile?: () => Promise<unknown>;

  async read<T>(request: AiRequest<T>): Promise<AiReply<T>> {
    this.requests.push(request);
    await this.meanwhile?.();
    this.meanwhile = undefined;
    const answer = this.answers.shift();
    if (!answer) throw new Error('Unexpected AI call');
    if ('error' in answer) throw answer.error;
    const usage = {
      model: request.model,
      inputTokens: 100,
      outputTokens: 50,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      costMicroUsd: 35,
      durationMs: 1,
    };
    if ('outcome' in answer) return { outcome: answer.outcome, usage };
    return { outcome: 'ok', value: request.schema.parse(answer.value), usage };
  }
}
