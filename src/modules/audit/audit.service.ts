import { Injectable } from '@nestjs/common';
import type { DbExecutor } from '../../database/database.js';
import { auditEvents } from '../../database/schema/index.js';

export interface AuditEntry {
  actorId: string | null;
  entityType: 'submission' | 'question_score' | 'rubric_version' | 'assessment';
  entityId: string;
  action: string;
  before?: unknown;
  after?: unknown;
}

@Injectable()
export class AuditService {
  /** Written inside the caller's transaction, so the trail never drifts. */
  async record(db: DbExecutor, entry: AuditEntry): Promise<void> {
    await db.insert(auditEvents).values({
      actorId: entry.actorId,
      entityType: entry.entityType,
      entityId: entry.entityId,
      action: entry.action,
      before: entry.before ?? null,
      after: entry.after ?? null,
    });
  }
}
