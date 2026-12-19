import {
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { Queue, Worker } from 'bullmq';
import { Redis } from 'ioredis';
import { AppConfig } from '../../config/app-config.service.js';
import { type Job, JobQueue } from './job-queue.js';
import { JobRunner } from './job-runner.js';

const QUEUE = 'ai';
const ATTEMPTS = 3;

/** Jobs kept in Redis, so a restart loses nothing. */
@Injectable()
export class BullJobQueue extends JobQueue implements OnApplicationShutdown {
  private readonly logger = new Logger(BullJobQueue.name);
  private readonly redis: Redis;
  private readonly queue: Queue<Job>;

  constructor(config: AppConfig) {
    super();
    // Fails fast when Redis is down, instead of keeping the phone waiting.
    this.redis = new Redis(config.get('REDIS_URL'), {
      maxRetriesPerRequest: 1,
      enableOfflineQueue: false,
      commandTimeout: 5000,
    });
    this.redis.on('error', (error) =>
      this.logger.error(`Redis : ${error.message}`),
    );
    this.queue = new Queue(QUEUE, {
      connection: this.redis,
      defaultJobOptions: {
        attempts: ATTEMPTS,
        backoff: { type: 'exponential', delay: 10_000 },
        removeOnComplete: true,
        removeOnFail: { age: 7 * 24 * 3600 },
      },
    });
    this.queue.on('error', () => {
      // Already logged by the connection.
    });
  }

  async add(job: Job): Promise<void> {
    // BullMQ would wait for the connection forever.
    if (this.redis.status !== 'ready') {
      throw new Error(`Redis is not ready (${this.redis.status})`);
    }
    await this.queue.add(job.name, job);
  }

  async onApplicationShutdown(): Promise<void> {
    if (this.redis.status === 'ready') await this.queue.close();
    this.redis.disconnect();
  }
}

/** Runs the jobs in the API process; several servers can share the queue. */
@Injectable()
export class BullWorker
  implements OnApplicationBootstrap, OnApplicationShutdown
{
  private readonly logger = new Logger(BullWorker.name);
  private redis?: Redis;
  private worker?: Worker<Job>;

  constructor(
    private readonly config: AppConfig,
    private readonly runner: JobRunner,
  ) {}

  onApplicationBootstrap(): void {
    if (this.config.get('AI_PROVIDER') === 'disabled') return;
    this.redis = new Redis(this.config.get('REDIS_URL'), {
      maxRetriesPerRequest: null,
    });
    this.redis.on('error', (error) =>
      this.logger.error(`Redis : ${error.message}`),
    );
    this.worker = new Worker<Job>(
      QUEUE,
      (job) => this.runner.run(job.data, job.attemptsMade + 1 >= ATTEMPTS),
      {
        connection: this.redis,
        concurrency: this.config.get('AI_CONCURRENCY'),
      },
    );
    this.worker.on('error', (error) => this.logger.error(error));
    // A job whose server crashed again and again: no copy stays "in progress".
    this.worker.on('failed', (job) => {
      if (!job?.finishedOn) return;
      this.runner
        .giveUp(job.data)
        .catch((error: unknown) => this.logger.error(error));
    });
  }

  /** Lets the running jobs finish. Without Redis, closing would never end. */
  async onApplicationShutdown(): Promise<void> {
    if (this.redis?.status === 'ready') await this.worker?.close();
    this.redis?.disconnect();
  }
}
