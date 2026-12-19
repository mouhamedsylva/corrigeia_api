import { Inject, Injectable } from '@nestjs/common';
import { and, eq, lt, sql } from 'drizzle-orm';
import { notFound } from '../../common/http/errors.js';
import {
  DATABASE,
  type Database,
  type DbExecutor,
} from '../../database/database.js';
import {
  usageCounters,
  type User,
  users,
} from '../../database/schema/index.js';

/** Copies graded by the AI per calendar month. */
export const MONTHLY_COPIES: Record<User['plan'], number> = {
  discovery: 30,
  pass: 150,
  teacher: 400,
  teacher_plus: 800,
};

/** Dakar is on UTC all year round. */
export const currentMonth = (now = new Date()): string =>
  now.toISOString().slice(0, 7);

@Injectable()
export class QuotaService {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  async usage(userId: string) {
    const month = currentMonth();
    const [[user], [counter]] = await Promise.all([
      this.db
        .select({ plan: users.plan })
        .from(users)
        .where(eq(users.id, userId)),
      this.db
        .select({ copies: usageCounters.copies })
        .from(usageCounters)
        .where(
          and(eq(usageCounters.userId, userId), eq(usageCounters.month, month)),
        ),
    ]);
    if (!user) throw notFound('Compte');
    const limit = MONTHLY_COPIES[user.plan];
    const used = counter?.copies ?? 0;
    return {
      month,
      plan: user.plan,
      used,
      limit,
      remaining: Math.max(limit - used, 0),
    };
  }

  /** Takes one copy from the month's quota; false when none is left. Safe under concurrency. */
  async take(db: DbExecutor, userId: string, month: string): Promise<boolean> {
    const [user] = await db
      .select({ plan: users.plan })
      .from(users)
      .where(eq(users.id, userId));
    if (!user) throw notFound('Compte');
    const rows = await db
      .insert(usageCounters)
      .values({ userId, month, copies: 1 })
      .onConflictDoUpdate({
        target: [usageCounters.userId, usageCounters.month],
        set: { copies: sql`${usageCounters.copies} + 1` },
        setWhere: lt(usageCounters.copies, MONTHLY_COPIES[user.plan]),
      })
      .returning({ copies: usageCounters.copies });
    return rows.length > 0;
  }

  /** Gives the copy back when it could not be graded. */
  async giveBack(db: DbExecutor, userId: string, month: string): Promise<void> {
    await db
      .update(usageCounters)
      .set({ copies: sql`greatest(${usageCounters.copies} - 1, 0)` })
      .where(
        and(eq(usageCounters.userId, userId), eq(usageCounters.month, month)),
      );
  }
}
