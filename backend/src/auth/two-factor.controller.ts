import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseIntPipe,
  Post,
  Req,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import { Throttle, ThrottlerGuard, seconds } from '@nestjs/throttler';

import { AuthGuard } from './auth.guard';
import { AuthService } from './auth.service';
import { TwoFactorService } from './two-factor.service';

/**
 * Two-factor endpoints, in two groups.
 *
 * `challenge/*` is UNAUTHENTICATED — it is reached with a challenge token
 * during sign-in, and a wrong code there is a failed login, so it answers 401.
 *
 * Everything else requires a real session, and answers 403 for a wrong code or
 * password. That distinction is deliberate: both clients treat a 401 as an
 * expired session and log the user out, so a mistyped code on the Security page
 * must not be a 401.
 */
@Controller('auth/2fa')
export class TwoFactorController {
  constructor(
    private readonly twoFactor: TwoFactorService,
    private readonly authService: AuthService,
  ) {}

  // ── Sign-in challenge (unauthenticated) ────────────────────────────────────

  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { ttl: seconds(60), limit: 10 } })
  @HttpCode(HttpStatus.OK)
  @Post('challenge/verify')
  async verifyChallenge(
    @Body() body: { challengeToken?: string; code?: string },
    @Req() req: any,
  ) {
    const { user } = await this.twoFactor.decodeChallenge(
      body?.challengeToken,
      'VERIFY',
    );
    const result = await this.twoFactor.verifyCodeForUser(user.id, body?.code);
    await this.authService.recordLogin(user, true, {
      ip: String(req?.headers?.['x-forwarded-for'] || req?.ip || '').split(',')[0].trim(),
      userAgent: req?.headers?.['user-agent'],
    });
    const tokens = await this.authService.issueTokens(user);
    return { ...tokens, ...result };
  }

  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { ttl: seconds(300), limit: 10 } })
  @HttpCode(HttpStatus.OK)
  @Post('challenge/enrol/start')
  async startForcedEnrolment(@Body() body: { challengeToken?: string }) {
    const { user } = await this.twoFactor.decodeChallenge(
      body?.challengeToken,
      'ENROL',
    );
    return this.twoFactor.startEnrolment(user);
  }

  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { ttl: seconds(60), limit: 10 } })
  @HttpCode(HttpStatus.OK)
  @Post('challenge/enrol/confirm')
  async confirmForcedEnrolment(
    @Body() body: { challengeToken?: string; code?: string },
    @Req() req: any,
  ) {
    const { user } = await this.twoFactor.decodeChallenge(
      body?.challengeToken,
      'ENROL',
    );
    const { backupCodes } = await this.twoFactor.confirmEnrolment(
      user.id,
      body?.code,
    );
    await this.authService.recordLogin(user, true, {
      ip: String(req?.headers?.['x-forwarded-for'] || req?.ip || '').split(',')[0].trim(),
      userAgent: req?.headers?.['user-agent'],
    });
    const tokens = await this.authService.issueTokens(user);
    return { ...tokens, backupCodes };
  }

  // ── Self-service management (authenticated) ────────────────────────────────

  @UseGuards(AuthGuard)
  @Get('status')
  status(@Req() req: any) {
    return this.twoFactor.status(req.user.sub, req.user.companyId);
  }

  @UseGuards(AuthGuard, ThrottlerGuard)
  @Throttle({ default: { ttl: seconds(300), limit: 5 } })
  @HttpCode(HttpStatus.OK)
  @Post('setup')
  setup(@Req() req: any, @Body() body: { password?: string }) {
    return this.asForbidden(
      this.twoFactor.startEnrolmentWithPassword(
        { id: req.user.sub, email: req.user.email },
        body?.password,
      ),
    );
  }

  @UseGuards(AuthGuard, ThrottlerGuard)
  @Throttle({ default: { ttl: seconds(60), limit: 10 } })
  @HttpCode(HttpStatus.OK)
  @Post('enable')
  async enable(@Req() req: any, @Body() body: { code?: string }) {
    const { backupCodes } = await this.asForbidden(
      this.twoFactor.confirmEnrolment(req.user.sub, body?.code),
    );
    return { enabled: true, backupCodes };
  }

  @UseGuards(AuthGuard, ThrottlerGuard)
  @Throttle({ default: { ttl: seconds(300), limit: 5 } })
  @HttpCode(HttpStatus.OK)
  @Post('disable')
  disable(@Req() req: any, @Body() body: { password?: string; code?: string }) {
    return this.asForbidden(
      this.twoFactor.disable(
        req.user.sub,
        req.user.companyId,
        body?.password,
        body?.code,
      ),
    );
  }

  // ── Moving to a new device ────────────────────────────────────────────────
  // Throttled like /setup and /disable: both steps re-authenticate, and the
  // start step can spend up to ten bcrypt compares on the backup-code path.

  @UseGuards(AuthGuard, ThrottlerGuard)
  @Throttle({ default: { ttl: seconds(300), limit: 5 } })
  @HttpCode(HttpStatus.OK)
  @Post('rotate/start')
  startRotation(
    @Req() req: any,
    @Body() body: { password?: string; code?: string },
  ) {
    return this.asForbidden(
      this.twoFactor.startRotation(
        { id: req.user.sub, email: req.user.email },
        body?.password,
        body?.code,
      ),
    );
  }

  @UseGuards(AuthGuard, ThrottlerGuard)
  @Throttle({ default: { ttl: seconds(60), limit: 10 } })
  @HttpCode(HttpStatus.OK)
  @Post('rotate/confirm')
  confirmRotation(@Req() req: any, @Body() body: { code?: string }) {
    return this.asForbidden(
      this.twoFactor.confirmRotation(req.user.sub, body?.code),
    );
  }

  @UseGuards(AuthGuard)
  @HttpCode(HttpStatus.OK)
  @Post('rotate/cancel')
  cancelRotation(@Req() req: any) {
    return this.twoFactor.cancelRotation(req.user.sub);
  }

  @UseGuards(AuthGuard, ThrottlerGuard)
  @Throttle({ default: { ttl: seconds(300), limit: 5 } })
  @HttpCode(HttpStatus.OK)
  @Post('backup-codes/regenerate')
  regenerate(
    @Req() req: any,
    @Body() body: { password?: string; code?: string },
  ) {
    return this.asForbidden(
      this.twoFactor.regenerateBackupCodes(
        req.user.sub,
        body?.password,
        body?.code,
      ),
    );
  }

  // ── Administration (SUPERADMIN, own company only) ──────────────────────────

  @UseGuards(AuthGuard)
  @Get('admin/users')
  listUsers(@Req() req: any) {
    this.assertSuperAdmin(req);
    return this.twoFactor.listForCompany(req.user.companyId);
  }

  @UseGuards(AuthGuard)
  @HttpCode(HttpStatus.OK)
  @Post('admin/reset/:userId')
  resetForUser(@Req() req: any, @Param('userId', ParseIntPipe) userId: number) {
    this.assertSuperAdmin(req);
    return this.twoFactor.adminReset(req.user, userId);
  }

  /**
   * Turn the shared verifier's 401 into a 403 on the AUTHENTICATED routes.
   *
   * UnauthorizedException is right for the sign-in challenge — a wrong code
   * there really is a failed login. On these routes the user already has a
   * valid session, and both clients read a 401 as an expired one: the web pops
   * its session-expired modal, mobile refreshes and then logs out. So a
   * mistyped code was logging people out instead of saying "wrong code" —
   * worst of all part-way through moving to a new phone.
   *
   * Both clients' comments already documented this behaviour; nothing actually
   * implemented it. This is the boundary where the distinction exists, so it
   * belongs here rather than in the service, which serves both groups.
   */
  private async asForbidden<T>(work: Promise<T>): Promise<T> {
    try {
      return await work;
    } catch (err) {
      if (err instanceof UnauthorizedException) {
        const body = err.getResponse() as any;
        throw new ForbiddenException(body?.message ?? err.message);
      }
      throw err;
    }
  }

  /** Matches the inline role check SystemSettingsController already uses. */
  private assertSuperAdmin(req: any) {
    if (req.user?.role !== 'SUPERADMIN') {
      throw new ForbiddenException(
        'Only a SuperAdmin can manage two-factor authentication for others.',
      );
    }
  }
}
