import { PGlite } from '@electric-sql/pglite';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { ThrottlerStorage } from '@nestjs/throttler';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { DATABASE, type Database } from '../src/database/database.js';
import * as schema from '../src/database/schema/index.js';
import {
  type OtpChannel,
  OtpSender,
} from '../src/modules/auth/otp/otp-sender.js';
import { AiProvider } from '../src/modules/ai/ai-provider.js';
import { BullWorker } from '../src/modules/pipeline/bullmq.js';
import { JobQueue } from '../src/modules/pipeline/job-queue.js';
import { JobRunner } from '../src/modules/pipeline/job-runner.js';
import { setupApp } from '../src/setup-app.js';
import { ObjectStorage } from '../src/storage/object-storage.js';
import { ManualQueue, MemoryStorage, ScriptedAi } from './fakes.js';

/** Keeps the last code sent to each destination instead of sending it. */
export class CapturingOtpSender extends OtpSender {
  readonly codes = new Map<string, string>();
  down = false;
  send(_channel: OtpChannel, destination: string, code: string) {
    if (this.down) return Promise.reject(new Error('gateway down'));
    this.codes.set(destination, code);
    return Promise.resolve();
  }
}

/** No rate limiting in tests (each test file reuses one client IP). */
const noThrottle = {
  increment: () =>
    Promise.resolve({
      totalHits: 1,
      timeToExpire: 60,
      isBlocked: false,
      timeToBlockExpire: 0,
    }),
};

export interface TestApp {
  app: INestApplication<App>;
  db: Database;
  otp: CapturingOtpSender;
  storage: MemoryStorage;
  queue: ManualQueue;
  ai: ScriptedAi;
  close: () => Promise<void>;
}

/** Boots the whole API on an in-memory PostgreSQL with the real migrations. */
export async function createTestApp(): Promise<TestApp> {
  const client = new PGlite();
  const db = drizzle({ client, schema, casing: 'snake_case' });
  await migrate(db, { migrationsFolder: './drizzle' });

  const otp = new CapturingOtpSender();
  const storage = new MemoryStorage();
  const queue = new ManualQueue();
  const ai = new ScriptedAi();
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(DATABASE)
    .useValue(db)
    .overrideProvider(OtpSender)
    .useValue(otp)
    .overrideProvider(ObjectStorage)
    .useValue(storage)
    .overrideProvider(JobQueue)
    .useValue(queue)
    .overrideProvider(BullWorker)
    .useValue({})
    .overrideProvider(AiProvider)
    .useValue(ai)
    .overrideProvider(ThrottlerStorage)
    .useValue(noThrottle)
    .compile();

  const app = moduleRef.createNestApplication<INestApplication<App>>({
    logger: false,
  });
  setupApp(app);
  await app.init();
  queue.runner = app.get(JobRunner);

  return {
    app,
    db: app.get<Database>(DATABASE),
    otp,
    storage,
    queue,
    ai,
    close: async () => {
      await app.close();
      await client.close();
    },
  };
}

/** Logs a teacher in through the OTP flow and returns an authorized agent. */
export async function login(t: TestApp, phone: string) {
  const server = t.app.getHttpServer();
  const { body: challenge } = await request(server)
    .post('/api/v1/auth/otp/request')
    .send({ channel: 'sms', destination: phone })
    .expect(202);
  const { body: tokens } = await request(server)
    .post('/api/v1/auth/otp/verify')
    .send({ challengeId: challenge.challengeId, code: t.otp.codes.get(phone) })
    .expect(200);

  const auth = { Authorization: `Bearer ${tokens.accessToken}` };
  return {
    tokens,
    get: (url: string) => request(server).get(`/api/v1${url}`).set(auth),
    post: (url: string, body?: object) =>
      request(server).post(`/api/v1${url}`).set(auth).send(body),
    put: (url: string, body?: object) =>
      request(server).put(`/api/v1${url}`).set(auth).send(body),
    patch: (url: string, body?: object) =>
      request(server).patch(`/api/v1${url}`).set(auth).send(body),
    /** Sends photos as the phone does. */
    upload: (
      method: 'post' | 'put',
      url: string,
      photos: Buffer[],
      fields: Record<string, string> = {},
    ) => {
      const req = request(server)[method](`/api/v1${url}`).set(auth);
      for (const [name, value] of Object.entries(fields)) {
        void req.field(name, value);
      }
      photos.forEach((photo, i) => {
        void req.attach('pages', photo, `page-${i + 1}.jpg`);
      });
      return req;
    },
    delete: (url: string) => request(server).delete(`/api/v1${url}`).set(auth),
  };
}
