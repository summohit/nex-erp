import { Injectable, UnauthorizedException, ConflictException, BadRequestException, HttpException, HttpStatus, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcrypt';
import { MailService } from '../mail/mail.service';
import { CompanySeederService } from '../company-seeder/company-seeder.service';
import { TwoFactorService } from './two-factor.service';
import { MOBILE_PLATFORM, mobileTwoFactorBypassEnabled } from './two-factor.constants';
import * as crypto from 'crypto';

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);
  constructor(
    private prisma: PrismaService,
    private jwtService: JwtService,
    private mailService: MailService,
    private companySeederService: CompanySeederService,
    private twoFactorService: TwoFactorService
  ) {}

  async signupCompany(
    companyName: string, 
    domain: string, 
    adminEmail: string, 
    adminPassword: string,
    firstName: string,
    lastName: string,
    phone?: string
  ) {
    // 1. Check if domain or email already exists
    const existingCompany = await this.prisma.company.findUnique({ where: { domain } });
    if (existingCompany) throw new ConflictException('Company domain already in use.');

    const existingUser = await this.prisma.user.findUnique({ where: { email: adminEmail } });
    if (existingUser) throw new ConflictException('Admin email already in use.');

    // 2. Hash password
    const hashedPassword = await bcrypt.hash(adminPassword, 10);

    // 3. Create Company and Admin User in a transaction
    const result = await this.prisma.$transaction(async (tx) => {
      const company = await tx.company.create({
        data: { name: companyName, domain, onboardingCompleted: true },
      });

      const user = await tx.user.create({
        data: {
          email: adminEmail,
          password: hashedPassword,
          role: 'SUPERADMIN',
          companyId: company.id,
          status: 'ACTIVE',
          emailVerifiedAt: new Date(),
        },
      });

      const employee = await tx.employee.create({
        data: {
          firstName,
          lastName,
          phone,
          userId: user.id,
          companyId: company.id,
        },
      });

      // 4. Seed Default Departments and Designations
      const departmentsData = [
        { name: 'Engineering', roles: ['Software Engineer', 'QA Engineer', 'Engineering Manager'] },
        { name: 'Sales', roles: ['Sales Representative', 'Account Executive', 'Sales Director'] },
        { name: 'Marketing', roles: ['Marketing Specialist', 'Content Writer', 'Marketing Manager'] },
        { name: 'Human Resources', roles: ['HR Generalist', 'Recruiter', 'HR Manager'] },
        { name: 'Finance', roles: ['Financial Analyst', 'Accountant', 'Finance Director'] },
        { name: 'Operations', roles: ['Operations Coordinator', 'Operations Manager'] },
        { name: 'Product', roles: ['Product Manager', 'UX Designer'] },
        { name: 'Executive', roles: ['CEO', 'CTO', 'COO'] }
      ];

      for (const dept of departmentsData) {
        const createdDept = await tx.department.create({
          data: { name: dept.name, companyId: company.id }
        });
        
        await tx.designation.createMany({
          data: dept.roles.map(role => ({
            name: role,
            departmentId: createdDept.id,
            companyId: company.id
          }))
        });
      }

      // 5. Seed Default Role Permissions
      const rolePermissions: Record<string, string[]> = {
        'ADMIN': [
          'employees', 'employees/directory', 'employees/org-chart', 'employees/onboarding', 'employees/documents',
          'recruitment', 'recruitment/jobs', 'recruitment/candidates', 'recruitment/interviews', 'recruitment/careers-page',
          'attendance', 'attendance/timesheets', 'attendance/leaves', 'attendance/shifts', 'attendance/holidays',
          'payroll', 'payroll/processing', 'payroll/payslips', 'payroll/expenses', 'payroll/taxes',
          'assets', 'assets/inventory', 'assets/assignments', 'assets/requests',
          'settings', 'settings/company', 'settings/master-data', 'settings/permissions', 'settings/integrations',
          'projects'
        ],
        'HR': [
          'employees', 'employees/directory', 'employees/org-chart', 'employees/onboarding', 'employees/documents',
          'recruitment', 'recruitment/jobs', 'recruitment/candidates', 'recruitment/interviews', 'recruitment/careers-page',
          'attendance', 'attendance/timesheets', 'attendance/leaves', 'attendance/shifts', 'attendance/holidays',
          'payroll', 'payroll/processing', 'payroll/payslips',
          'projects'
        ],
        'FINANCE': [
          'employees', 'employees/directory', 'employees/org-chart',
          'recruitment', 'recruitment/careers-page',
          'attendance', 'attendance/timesheets',
          'payroll', 'payroll/processing', 'payroll/payslips', 'payroll/expenses', 'payroll/taxes',
          'assets', 'assets/inventory', 'assets/assignments',
          'projects'
        ],
        'SALES': [
          'employees', 'employees/org-chart',
          'recruitment', 'recruitment/careers-page',
          'attendance', 'attendance/timesheets', 'attendance/leaves', 'attendance/holidays',
          'payroll', 'payroll/payslips', 'payroll/expenses',
          'projects'
        ],
        'EMPLOYEE': [
          'employees', 'employees/org-chart',
          'recruitment', 'recruitment/interviews', 'recruitment/careers-page',
          'attendance', 'attendance/timesheets', 'attendance/leaves', 'attendance/holidays',
          'payroll', 'payroll/payslips', 'payroll/expenses', 'payroll/taxes',
          'assets', 'assets/requests',
          'projects'
        ]
      };

      const permissionData: any[] = [];
      for (const [role, modules] of Object.entries(rolePermissions)) {
        for (const module of modules) {
          permissionData.push({
            role,
            module,
            action: 'VIEW',
            companyId: company.id
          });
        }
      }
      
      await tx.rolePermission.createMany({
        data: permissionData
      });

      // 6. Generate Verification Token
      const token = crypto.randomBytes(32).toString('hex');
      await tx.verificationToken.create({
        data: {
          identifier: adminEmail,
          token,
          expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000), // 24 hours
        }
      });

      // 7. Send Verification Email
      this.mailService.sendVerificationEmail(adminEmail, token).catch(e => console.error(e));

      // 8. Seed default master data asynchronously
      this.companySeederService.seedCompanyDefaults(company.id).catch(e => console.error(e));

      return { user, employee };
    });

    const tokens = await this.issueTokens({
      ...result.user,
      employee: result.employee,
    });

    return {
      ...tokens,
      message: 'Signup successful. Welcome to your dashboard.',
    };
  }

  /**
   * `clientPlatform` comes from a request header the mobile app sets. It is
   * client-supplied and therefore forgeable — see CLIENT_PLATFORM_HEADER. It is
   * used for nothing except the temporary bypass below.
   */
  async login(email: string, pass: string, clientPlatform?: string, meta?: { ip?: string; userAgent?: string }) {
    const user = await this.prisma.user.findFirst({
      where: {
        email: { equals: email, mode: 'insensitive' }
      },
      // Only `confirmedAt` — never the whole relation, which would pull the
      // encrypted TOTP secret into a value that gets returned to callers.
      include: { employee: true, twoFactor: { select: { confirmedAt: true } } }
    });
    if (!user) throw new UnauthorizedException('Invalid credentials');

    const isMatch = await bcrypt.compare(pass, user.password);
    if (!isMatch) {
      await this.recordLogin(user, false, meta);
      throw new UnauthorizedException('Invalid credentials');
    }

    if (user.status === 'PENDING_VERIFICATION') {
      throw new UnauthorizedException('Please verify your email address before logging in.');
    }
    
    if (user.status === 'SUSPENDED' || user.status === 'INACTIVE' || user.status === 'BLOCKED') {
      throw new UnauthorizedException('Your account has been deactivated. Please contact your administrator.');
    }

    // Account freeze (10 Dec 2026): the Super Admin can block login between two
    // dates while the account stays Active.
    const now = new Date();
    // A missing table (before the schema is pushed) must never block login.
    const frozen = await this.prisma.accountFreeze.findFirst({
      where: { userId: user.id, endedEarlyAt: null, startDate: { lte: now }, endDate: { gte: now } },
      orderBy: { endDate: 'desc' }, select: { endDate: true },
    }).catch(() => null);
    if (frozen) {
      const until = new Date(frozen.endDate.getTime() + 330 * 60000).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
      throw new UnauthorizedException({ code: 'ACCOUNT_FROZEN', until: frozen.endDate.toISOString(), message: `Your account is frozen until ${until}. Please contact your administrator.` });
    }

    // Two-factor gate. Note this tests `confirmedAt`, not the existence of a
    // UserTwoFactor row — a row is created the moment enrolment starts, and a
    // half-finished enrolment must not count as protection.
    const twoFactorActive = !!user.twoFactor?.confirmedAt;
    let companyRequires = await this.twoFactorService.companyRequires(user.companyId);
    if (companyRequires && !twoFactorActive && (user as any).twoFactorExempt) {
      this.logger.warn(`Two-factor skipped for ${user.email}: flagged as a test account (twoFactorExempt).`);
      companyRequires = false;
    }

    // TEMPORARY mobile bypass. Off unless ALLOW_MOBILE_2FA_BYPASS=true, so it
    // cannot leak into an environment by accident and can be closed instantly
    // by unsetting the variable and restarting.
    //
    // SECURITY: the header this trusts is client-supplied. Anyone can send it,
    // so while this is enabled two-factor authentication is ADVISORY, not
    // enforced — a stolen password plus one header is a full session. It exists
    // only while app builds without the challenge screen are still in use.
    // Remove it, and the header plumbing, once those builds are gone.
    if (
      (twoFactorActive || companyRequires) &&
      mobileTwoFactorBypassEnabled() &&
      String(clientPlatform || '').toLowerCase() === MOBILE_PLATFORM
    ) {
      this.logger.warn(
        `Two-factor bypassed for ${user.email}: the request claimed to be the mobile app. ` +
        'This is unverifiable. Unset ALLOW_MOBILE_2FA_BYPASS to enforce 2FA again.',
      );
      await this.recordLogin(user, true, meta);
      return this.issueTokens(user);
    }

    if (twoFactorActive || companyRequires) {
      const mode = twoFactorActive ? 'VERIFY' : 'ENROL';
      // A 200 carrying no tokens, deliberately, rather than an exception: both
      // clients already guard their token storage on `access_token` being
      // present, so nothing is persisted and neither treats the user as signed
      // in until they finish the challenge.
      return {
        twoFactorRequired: true as const,
        mode,
        challengeToken: await this.twoFactorService.issueChallenge(user, mode),
      };
    }

    await this.recordLogin(user, true, meta);
    return this.issueTokens(user);
  }

  /**
   * 7 Dec 2026: login history for the mobile Security page. Stored in the
   * audit log (action LOGIN_SUCCESS / LOGIN_FAILED) so no new table is needed.
   * Never blocks a login if writing the row fails.
   */
  async recordLogin(user: { id: number; companyId: number }, ok: boolean, meta?: { ip?: string; userAgent?: string }) {
    try {
      await this.prisma.auditLog.create({
        data: {
          companyId: user.companyId,
          actorId: user.id,
          action: ok ? 'LOGIN_SUCCESS' : 'LOGIN_FAILED',
          entityType: 'User',
          entityId: String(user.id),
          ipAddress: meta?.ip?.slice(0, 100) || null,
          userAgent: meta?.userAgent?.slice(0, 300) || null,
        },
      });
    } catch (e: any) {
      this.logger.warn(`Could not record login for user ${user.id}: ${e?.message}`);
    }
  }

  /** Last 10 sign-ins (successful and failed) for the signed-in user. */
  async myLoginHistory(userId: number) {
    const rows = await this.prisma.auditLog.findMany({
      where: { actorId: userId, entityType: 'User', entityId: String(userId), action: { in: ['LOGIN_SUCCESS', 'LOGIN_FAILED'] } },
      orderBy: { createdAt: 'desc' },
      take: 10,
      select: { id: true, action: true, ipAddress: true, userAgent: true, createdAt: true },
    });
    return rows.map((r) => ({ id: r.id, success: r.action === 'LOGIN_SUCCESS', ip: r.ipAddress, userAgent: r.userAgent, at: r.createdAt }));
  }

  /**
   * The one place a real session is minted. Extracted so the plain login path
   * and the post-two-factor path cannot drift apart.
   */
  async issueTokens(user: { id: number; email: string; role: string; companyId: number; employee?: { id: number } | null }, impersonatedBy?: number | null) {
    const payload: any = {
      sub: user.id,
      email: user.email,
      role: user.role,
      companyId: user.companyId,
      employeeId: user.employee?.id ?? null
    };
    // 5 Dec 2026: a Super Admin "log in as" session carries who started it.
    if (impersonatedBy) payload.impersonatedBy = impersonatedBy;

    // Eight hours covers a working day, so the ordinary case is one renewal
    // rather than eight. The refresh token below still bounds the session at a
    // week, and a suspended account is caught on the next refresh -- so the
    // window in which a revoked user keeps working is the access token's life,
    // which is the tradeoff being made here.
    const access_token = await this.jwtService.signAsync(payload, { expiresIn: '8h' });
    const refresh_token = await this.jwtService.signAsync(payload, {
      expiresIn: '7d',
      secret: (process.env.JWT_SECRET || 'super-secret') + '_refresh'
    });

    return { access_token, refresh_token };
  }

  async refreshToken(refreshToken: string) {
    let payload: any;

    // Only the signature check belongs in the try. Wrapping the compliance
    // checks below in it too would swallow their specific messages and report
    // every one of them as an expired token, which is both misleading and
    // indistinguishable to the clients.
    try {
      payload = await this.jwtService.verifyAsync(refreshToken, {
        secret: (process.env.JWT_SECRET || 'super-secret') + '_refresh'
      });
    } catch {
      throw new UnauthorizedException('Invalid or expired refresh token');
    }

    // Re-read the user rather than trusting a payload that may be a week old.
    // Without this, a suspended account keeps a live session until its refresh
    // token expires, and neither company-wide 2FA enforcement nor an admin
    // reset reaches anyone already signed in.
    const user = await this.prisma.user.findUnique({
      where: { id: payload.sub },
      include: { employee: true, twoFactor: { select: { confirmedAt: true } } },
    });

    // A Super Admin "log in as" session keeps going whatever the person's own
    // status or 2FA, as long as the Super Admin who started it still is one.
    if (payload.impersonatedBy) {
      const actor = await this.prisma.user.findUnique({ where: { id: payload.impersonatedBy }, select: { role: true, status: true } });
      if (!user || actor?.role !== 'SUPERADMIN' || actor.status !== 'ACTIVE') {
        throw new UnauthorizedException('Session is no longer valid. Please sign in again.');
      }
      return this.issueTokens(user, payload.impersonatedBy);
    }

    if (!user || user.status !== 'ACTIVE') {
      throw new UnauthorizedException('Session is no longer valid. Please sign in again.');
    }

    if (!user.twoFactor?.confirmedAt && !(user as any).twoFactorExempt && await this.twoFactorService.companyRequires(user.companyId)) {
      throw new UnauthorizedException('Two-factor authentication setup is required. Please sign in again.');
    }

    return this.issueTokens(user);
  }

  /** 5 Dec 2026: Super Admin opens a session as another user. Logged. */
  async impersonate(actor: { sub: number; role: string; companyId: number; impersonatedBy?: number }, targetUserId: number, meta: { ip?: string; ua?: string }) {
    if (actor.role !== 'SUPERADMIN' || actor.impersonatedBy) throw new UnauthorizedException('Only the Super Admin can log in as another user.');
    const user = await this.prisma.user.findFirst({ where: { id: targetUserId, companyId: actor.companyId }, include: { employee: true } });
    if (!user) throw new UnauthorizedException('User not found.');
    if (user.id === actor.sub) throw new UnauthorizedException('That is your own account.');
    const log = await this.prisma.auditLog.create({ data: {
      companyId: actor.companyId, actorId: actor.sub, action: 'LOGIN_AS_STARTED', entityType: 'User', entityId: String(user.id),
      newValue: { email: user.email, role: user.role, name: user.employee ? `${user.employee.firstName} ${user.employee.lastName ?? ''}`.trim() : user.email } as any,
      ipAddress: meta.ip ?? null, userAgent: meta.ua ?? null,
    } });
    const tokens = await this.issueTokens(user, actor.sub);
    return { ...tokens, logId: log.id, name: user.employee ? `${user.employee.firstName} ${user.employee.lastName ?? ''}`.trim() : user.email, email: user.email };
  }

  /** Closing the "log in as" window records how long it lasted. */
  async endImpersonation(session: { sub: number; companyId: number; impersonatedBy?: number }, logId?: number) {
    if (!session.impersonatedBy) return { ok: true };
    const start = logId ? await this.prisma.auditLog.findFirst({ where: { id: Number(logId), companyId: session.companyId, action: 'LOGIN_AS_STARTED', actorId: session.impersonatedBy } }) : null;
    const minutes = start ? Math.round((Date.now() - start.createdAt.getTime()) / 60000) : null;
    await this.prisma.auditLog.create({ data: {
      companyId: session.companyId, actorId: session.impersonatedBy, action: 'LOGIN_AS_ENDED', entityType: 'User', entityId: String(session.sub),
      newValue: { startedLogId: start?.id ?? null, minutes } as any,
    } });
    return { ok: true, minutes };
  }

  async verifyEmail(token: string) {
    const verificationToken = await this.prisma.verificationToken.findUnique({
      where: { token }
    });

    if (!verificationToken) {
      throw new UnauthorizedException('Invalid verification token.');
    }

    if (new Date() > verificationToken.expiresAt) {
      await this.prisma.verificationToken.delete({ where: { id: verificationToken.id } });
      throw new UnauthorizedException('Verification token has expired.');
    }

    // Verification links may be requested with different email casing from
    // the originally imported account. Email addresses are case-insensitive
    // for this product, so never let that difference strand an account in
    // PENDING_VERIFICATION.
    const identifier = verificationToken.identifier.trim().toLowerCase();
    const user = await this.prisma.user.findFirst({
      where: { email: { equals: identifier, mode: 'insensitive' } },
    });
    if (!user) {
      throw new UnauthorizedException('User not found.');
    }

    await this.prisma.user.update({
      where: { id: user.id },
      data: {
        emailVerifiedAt: new Date(),
        status: 'ACTIVE'
      }
    });

    await this.prisma.verificationToken.delete({ where: { id: verificationToken.id } });

    // Send Welcome Email
    this.mailService.sendWelcomeEmail(user.email).catch(e => console.error(e));

    return { message: 'Email verified successfully.' };
  }

  async forgotPassword(email: string) {
    const normalizedEmail = email.trim().toLowerCase();

    const user = await this.prisma.user.findFirst({
      where: {
        email: { equals: normalizedEmail, mode: 'insensitive' }
      }
    });

    if (user) {
      const otp = await this.createPasswordResetToken(normalizedEmail);

      try {
        await this.mailService.sendPasswordResetOtpEmail(normalizedEmail, otp);
      } catch (error: any) {
        this.logger.error(`Password reset email failed to send for ${normalizedEmail}: ${error?.message}`);
        throw new HttpException(
          `Could not send the password reset email. ${error?.message || 'Please try again later.'}`,
          HttpStatus.INTERNAL_SERVER_ERROR
        );
      }
    }

    // Only reach here when the email does not exist (or was sent successfully)
    return { message: 'If an account exists for this email, a password reset code has been sent.' };
  }

  /**
   * Self-service password change for an already-authenticated user. Deliberately
   * touches nothing but the user row: the header's dialog used to do this through
   * PUT /employees/:id/profile, whose full-row overwrite then NULLed every profile
   * field the narrow `{ password }` payload had not mentioned.
   */
  async changeOwnPassword(userId: number, newPassword: string, currentPassword?: string) {
    if (!newPassword || newPassword.length < 8) {
      throw new BadRequestException('New password must be at least 8 characters.');
    }

    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) {
      throw new UnauthorizedException('User not found.');
    }
    // Checked when the client sends it (mobile Security page). The forced
    // first-login change on web does not send it, so it stays optional.
    if (currentPassword !== undefined && !(await bcrypt.compare(currentPassword, user.password))) {
      throw new BadRequestException('Current password is incorrect.');
    }

    const hashedPassword = await bcrypt.hash(newPassword, 10);
    await this.prisma.user.update({
      where: { id: user.id },
      data: { password: hashedPassword, mustChangePassword: false }
    });

    return { message: 'Password updated successfully.' };
  }

  async resetPassword(email: string, otp: string, newPassword: string) {
    if (!otp) {
      throw new BadRequestException('Verification code is required.');
    }

    if (!newPassword || newPassword.length < 8) {
      throw new BadRequestException('New password must be at least 8 characters.');
    }

    const verificationToken = await this.prisma.verificationToken.findFirst({
      where: {
        identifier: email.trim().toLowerCase(),
        token: otp
      }
    });

    if (!verificationToken) {
      throw new BadRequestException('Invalid or expired verification code.');
    }

    if (new Date() > verificationToken.expiresAt) {
      await this.prisma.verificationToken.delete({ where: { id: verificationToken.id } });
      throw new BadRequestException('Verification code has expired. Please request a new one.');
    }

    const user = await this.prisma.user.findUnique({
      where: { email: email.trim().toLowerCase() }
    });

    if (!user) {
      throw new UnauthorizedException('User not found.');
    }

    const hashedPassword = await bcrypt.hash(newPassword, 10);
    await this.prisma.user.update({
      where: { id: user.id },
      data: { password: hashedPassword }
    });

    // Consume the code so it cannot be reused
    await this.prisma.verificationToken.deleteMany({
      where: { identifier: email.trim().toLowerCase() }
    });

    return { message: 'Password reset successfully. Please log in with your new password.' };
  }

  private async createPasswordResetToken(identifier: string): Promise<string> {
    const maxAttempts = 5;

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      const otp = crypto.randomInt(100000, 999999).toString();

      await this.prisma.verificationToken.deleteMany({
        where: { identifier }
      });

      try {
        await this.prisma.verificationToken.create({
          data: {
            identifier,
            token: otp,
            expiresAt: new Date(Date.now() + 10 * 60 * 1000), // 10 minutes
          }
        });
        return otp;
      } catch (error: any) {
        if (error?.code === 'P2002' && attempt < maxAttempts) {
          continue;
        }
        throw error;
      }
    }

    throw new Error('Could not generate a unique password reset code. Please try again.');
  }

  async sendResetCodeToUser(userId: number) {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) {
      throw new UnauthorizedException('User not found.');
    }

    const otp = await this.createPasswordResetToken(user.email);

    try {
      await this.mailService.sendPasswordResetOtpEmail(user.email, otp);
    } catch (error: any) {
      this.logger.error(`Password reset email failed to send for ${user.email}: ${error?.message}`);
      throw new HttpException(
        `Could not send the password reset email. ${error?.message || 'Please try again later.'}`,
        HttpStatus.INTERNAL_SERVER_ERROR
      );
    }

    return { message: 'Password reset code sent to your email. It is valid for 10 minutes.' };
  }

  async resendVerificationEmail(email: string) {
    const normalizedEmail = email.trim().toLowerCase();
    const user = await this.prisma.user.findFirst({
      where: {
        email: { equals: normalizedEmail, mode: 'insensitive' }
      }
    });
    if (!user) {
      throw new UnauthorizedException('User not found.');
    }

    if (user.status !== 'PENDING_VERIFICATION') {
      throw new UnauthorizedException('Email is already verified.');
    }

    // Delete any existing tokens for this user
    await this.prisma.verificationToken.deleteMany({
      where: { identifier: { equals: normalizedEmail, mode: 'insensitive' } }
    });

    const token = crypto.randomBytes(32).toString('hex');
    await this.prisma.verificationToken.create({
      data: {
        identifier: normalizedEmail,
        token: token,
        expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000), // 24 hours
      }
    });

    this.mailService.sendVerificationEmail(user.email, token).catch(e => console.error(e));

    return { message: 'Verification email resent successfully.' };
  }
}
