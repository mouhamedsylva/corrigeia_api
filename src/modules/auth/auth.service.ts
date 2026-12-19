import {
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import { and, count, eq, gt, sql } from 'drizzle-orm';
import { unavailable } from '../../common/http/errors.js';
import { AppConfig } from '../../config/app-config.service.js';
import { DATABASE, type Database } from '../../database/database.js';
import { otpChallenges, users } from '../../database/schema/index.js';
import type { RequestOtpDto, VerifyOtpDto } from './auth.schemas.js';
import { generateOtpCode, hashOtp, safeEqual } from './crypto.js';
import { OtpSender } from './otp/otp-sender.js';
import {
  type ClientInfo,
  type TokenPair,
  TokenService,
} from './token.service.js';

/** At most this many codes per destination per window. */
const OTP_WINDOW_MINUTES = 15;
const OTP_MAX_PER_WINDOW = 5;

const invalidCode = () =>
  new UnauthorizedException({
    code: 'invalid_code',
    message: 'Code incorrect ou expiré.',
  });

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly config: AppConfig,
    private readonly tokens: TokenService,
    private readonly sender: OtpSender,
  ) {}

  async requestOtp(
    dto: RequestOtpDto,
  ): Promise<{ challengeId: string; expiresAt: Date }> {
    const since = new Date(Date.now() - OTP_WINDOW_MINUTES * 60_000);
    const [recent] = await this.db
      .select({ n: count() })
      .from(otpChallenges)
      .where(
        and(
          eq(otpChallenges.destination, dto.destination),
          gt(otpChallenges.createdAt, since),
        ),
      );
    if ((recent?.n ?? 0) >= OTP_MAX_PER_WINDOW) {
      throw new HttpException(
        {
          code: 'otp_rate_limited',
          message: 'Trop de codes demandés. Réessayez dans quelques minutes.',
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    const code = generateOtpCode();
    const expiresAt = new Date(
      Date.now() + this.config.get('OTP_TTL_SECONDS') * 1000,
    );
    const challengeId = crypto.randomUUID();
    await this.db.insert(otpChallenges).values({
      id: challengeId,
      channel: dto.channel,
      destination: dto.destination,
      codeHash: hashOtp(this.config.get('OTP_SECRET'), challengeId, code),
      expiresAt,
    });

    try {
      await this.sender.send(dto.channel, dto.destination, code);
    } catch (error) {
      // An undelivered code must not count against the user's allowance.
      await this.db
        .delete(otpChallenges)
        .where(eq(otpChallenges.id, challengeId));
      if (error instanceof HttpException) throw error;
      this.logger.error({ error, channel: dto.channel }, 'Code non envoyé');
      throw unavailable(
        'otp_send_failed',
        'Le code n’a pas pu être envoyé. Réessayez ou choisissez un autre mode d’envoi.',
      );
    }
    return { challengeId, expiresAt };
  }

  /** Checks the code, creates the account on first login, opens a session. */
  async verifyOtp(
    dto: VerifyOtpDto,
    client: ClientInfo,
  ): Promise<TokenPair & { userId: string }> {
    const maxAttempts = this.config.get('OTP_MAX_ATTEMPTS');

    // Count the attempt in its own statement, so a wrong code is never rolled back.
    const [challenge] = await this.db
      .update(otpChallenges)
      .set({ attempts: sql`${otpChallenges.attempts} + 1` })
      .where(eq(otpChallenges.id, dto.challengeId))
      .returning();

    if (
      !challenge ||
      challenge.consumedAt ||
      challenge.expiresAt <= new Date() ||
      challenge.attempts > maxAttempts
    ) {
      throw invalidCode();
    }
    const expected = hashOtp(
      this.config.get('OTP_SECRET'),
      challenge.id,
      dto.code,
    );
    if (!safeEqual(expected, challenge.codeHash)) throw invalidCode();

    return this.db.transaction(async (tx) => {
      const [consumed] = await tx
        .update(otpChallenges)
        .set({ consumedAt: new Date() })
        .where(
          and(
            eq(otpChallenges.id, challenge.id),
            sql`${otpChallenges.consumedAt} is null`,
          ),
        )
        .returning({ id: otpChallenges.id });
      if (!consumed) throw invalidCode();

      // SMS and WhatsApp prove the same thing: the phone number.
      const byEmail = challenge.channel === 'email';
      const key = byEmail ? users.email : users.phone;
      const values = byEmail
        ? { email: challenge.destination }
        : { phone: challenge.destination };

      await tx
        .insert(users)
        .values(values)
        .onConflictDoNothing({ target: key });
      const [user] = await tx
        .select({ id: users.id })
        .from(users)
        .where(eq(key, challenge.destination));
      if (!user) throw invalidCode();

      const pair = await this.tokens.issue(tx, user.id, client);
      return { ...pair, userId: user.id };
    });
  }
}
