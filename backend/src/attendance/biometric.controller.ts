import { Body, Controller, ForbiddenException, Get, Post, Request, UseGuards } from '@nestjs/common';
import { AuthGuard } from '../auth/auth.guard';
import { BiometricService } from './biometric.service';
import { isSuperAdmin, normaliseRole } from '../common/company-roles';

/** Biometric attendance (24 Nov 2026): HR and Super Admin only. */
@Controller('attendance/biometric')
@UseGuards(AuthGuard)
export class BiometricController {
  constructor(private readonly biometric: BiometricService) {}

  private guard(req: any) {
    const role = req.user?.role;
    if (!isSuperAdmin(role) && normaliseRole(role) !== 'HR') throw new ForbiddenException('Only HR and Super Admin can manage biometric attendance.');
    return Number(req.user.companyId);
  }

  @Get('status')
  status(@Request() req: any) { return this.biometric.status(this.guard(req)); }

  @Post('sync')
  sync(@Request() req: any, @Body() body: { from: string; to: string; dryRun?: boolean }) {
    const companyId = this.guard(req);
    return this.biometric.sync(companyId, body?.from, body?.to, { dryRun: !!body?.dryRun, source: 'manual', byUserId: req.user?.userId ?? req.user?.id });
  }

  @Get('mappings')
  mappings(@Request() req: any) { return this.biometric.mappings(this.guard(req)); }

  @Post('map')
  map(@Request() req: any, @Body() body: { employeeId: number; code?: string | null }) {
    return this.biometric.mapCode(this.guard(req), Number(body?.employeeId), body?.code);
  }
}
