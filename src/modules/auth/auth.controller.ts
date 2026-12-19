import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Post,
  Req,
} from '@nestjs/common';
import { ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Request } from 'express';
import {
  type AuthUser,
  CurrentUser,
} from '../../common/auth/current-user.decorator.js';
import { Public } from '../../common/auth/public.decorator.js';
import {
  type RefreshDto,
  refreshSchema,
  type RequestOtpDto,
  requestOtpSchema,
  tokenPairSchema,
  type VerifyOtpDto,
  verifyOtpSchema,
} from './auth.schemas.js';
import { AuthService } from './auth.service.js';
import { TokenService } from './token.service.js';

const clientOf = (req: Request) => ({
  userAgent: req.headers['user-agent'],
  ip: req.ip,
});

@ApiTags('Authentification')
@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly tokens: TokenService,
  ) {}

  /** Sends a 6-digit login code by SMS or e-mail. */
  @Public()
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Post('otp/request')
  @HttpCode(HttpStatus.ACCEPTED)
  requestOtp(@Body({ schema: requestOtpSchema }) dto: RequestOtpDto) {
    return this.auth.requestOtp(dto);
  }

  /** Exchanges the code for an access token and a refresh token. Creates the account on first login. */
  @Public()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('otp/verify')
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({ standardSchema: tokenPairSchema })
  async verifyOtp(
    @Body({ schema: verifyOtpSchema }) dto: VerifyOtpDto,
    @Req() req: Request,
  ) {
    const { userId: _userId, ...pair } = await this.auth.verifyOtp(
      dto,
      clientOf(req),
    );
    return pair;
  }

  /** Rotates the refresh token. A reused token revokes the whole session. */
  @Public()
  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({ standardSchema: tokenPairSchema })
  refresh(
    @Body({ schema: refreshSchema }) dto: RefreshDto,
    @Req() req: Request,
  ) {
    return this.tokens.refresh(dto.refreshToken, clientOf(req));
  }

  /** Ends this session. */
  @Public()
  @Post('logout')
  @HttpCode(HttpStatus.NO_CONTENT)
  async logout(@Body({ schema: refreshSchema }) dto: RefreshDto) {
    await this.tokens.revoke(dto.refreshToken);
  }

  /** Ends every session of the teacher, on all devices. */
  @Post('logout-all')
  @HttpCode(HttpStatus.NO_CONTENT)
  async logoutAll(@CurrentUser() user: AuthUser) {
    await this.tokens.revokeAll(user.id);
  }
}
