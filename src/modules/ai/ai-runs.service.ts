import { Inject, Injectable } from '@nestjs/common';
import { and, count, eq, gt } from 'drizzle-orm';
import { DATABASE, type Database } from '../../database/database.js';
import { aiRuns } from '../../database/schema/index.js';
import { type AiReply, AiProvider, type AiRequest } from './ai-provider.js';

export interface AiRunOwner {
  teacherId: string;
  assessmentId: string;
  submissionId?: string;
  purpose: 'extraction' | 'grading' | 'escalation';
}

/** Calls the AI and keeps a record of every call, for cost monitoring. */
@Injectable()
export class AiRunsService {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly ai: AiProvider,
  ) {}

  async read<T>(request: AiRequest<T>, owner: AiRunOwner): Promise<AiReply<T>> {
    const reply = await this.ai.read(request);
    await this.db
      .insert(aiRuns)
      .values({ ...owner, ...reply.usage, outcome: reply.outcome });
    return reply;
  }

  async countSince(
    teacherId: string,
    purpose: AiRunOwner['purpose'],
    since: Date,
  ): Promise<number> {
    const [row] = await this.db
      .select({ n: count() })
      .from(aiRuns)
      .where(
        and(
          eq(aiRuns.teacherId, teacherId),
          eq(aiRuns.purpose, purpose),
          gt(aiRuns.createdAt, since),
        ),
      );
    return row?.n ?? 0;
  }
}
