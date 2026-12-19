import { Inject, Injectable, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { and, eq, isNull } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { AppConfig } from '../../config/app-config.service.js';
import {
  DATABASE,
  type Database,
  type DbExecutor,
} from '../../database/database.js';
import { sessions } from '../../database/schema/index.js';
import { generateRefreshToken, hashToken } from './crypto.js';

export interface TokenPair {
  accessToken: string;
  refreshToken: string;
  tokenType: 'Bearer';
  expiresIn: number;
}

export interface ClientInfo {
  userAgent?: string;
  ip?: string;
}

const invalidSession = () =>
  new UnauthorizedException({
    code: 'invalid_session',
    message: 'Session expirée, reconnectez-vous.',
  });

@Injectable()
export class TokenService {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly jwt: JwtService,
    private readonly config: AppConfig,
  ) {}

  /** Starts a new session family after a successful OTP check. */
  issue(
    db: DbExecutor,
    userId: string,
    client: ClientInfo,
  ): Promise<TokenPair> {
    return this.createSession(db, userId, randomUUID(), client);
  }

  /**
   * Rotates a refresh token. Replaying an already used token means it leaked:
   * the whole family is revoked and the caller must log in again.
   */
  async refresh(refreshToken: string, client: ClientInfo): Promise<TokenPair> {
    const outcome = await this.db.transaction(async (tx) => {
      const [session] = await tx
        .select()
        .from(sessions)
        .where(eq(sessions.tokenHash, hashToken(refreshToken)))
        .for('update');

      if (!session || session.revokedAt || session.expiresAt <= new Date()) {
        return { kind: 'invalid' as const };
      }
      if (session.usedAt) {
        return { kind: 'reused' as const, familyId: session.familyId };
      }

      await tx
        .update(sessions)
        .set({ usedAt: new Date() })
        .where(eq(sessions.id, session.id));
      const pair = await this.createSession(
        tx,
        session.userId,
        session.familyId,
        client,
      );
      return { kind: 'rotated' as const, pair };
    });

    if (outcome.kind === 'rotated') return outcome.pair;
    if (outcome.kind === 'reused') {
      // Committed on its own: throwing inside the transaction would roll it back.
      await this.revokeFamily(outcome.familyId);
    }
    throw invalidSession();
  }

  /** Revokes the family of the given token. Unknown tokens are ignored. */
  async revoke(refreshToken: string): Promise<void> {
    const [session] = await this.db
      .select({ familyId: sessions.familyId })
      .from(sessions)
      .where(eq(sessions.tokenHash, hashToken(refreshToken)));
    if (session) await this.revokeFamily(session.familyId);
  }

  private async revokeFamily(familyId: string): Promise<void> {
    await this.db
      .update(sessions)
      .set({ revokedAt: new Date() })
      .where(and(eq(sessions.familyId, familyId), isNull(sessions.revokedAt)));
  }

  /** Signs out every device of the user. */
  async revokeAll(userId: string): Promise<void> {
    await this.db
      .update(sessions)
      .set({ revokedAt: new Date() })
      .where(and(eq(sessions.userId, userId), isNull(sessions.revokedAt)));
  }

  private async createSession(
    db: DbExecutor,
    userId: string,
    familyId: string,
    client: ClientInfo,
  ): Promise<TokenPair> {
    const refreshToken = generateRefreshToken();
    const ttlDays = this.config.get('REFRESH_TOKEN_TTL_DAYS');
    await db.insert(sessions).values({
      userId,
      familyId,
      tokenHash: hashToken(refreshToken),
      expiresAt: new Date(Date.now() + ttlDays * 86_400_000),
      userAgent: client.userAgent?.slice(0, 300),
      ip: client.ip,
    });

    const expiresIn = this.config.get('JWT_ACCESS_TTL_SECONDS');
    const accessToken = await this.jwt.signAsync(
      { sub: userId },
      { expiresIn },
    );
    return { accessToken, refreshToken, tokenType: 'Bearer', expiresIn };
  }
}
