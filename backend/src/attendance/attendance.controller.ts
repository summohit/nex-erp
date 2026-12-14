import { Controller, Get, Post, Body, UseGuards, Request, Param, Query, ParseIntPipe, ForbiddenException } from '@nestjs/common';
import { AttendanceService } from './attendance.service';
import { AuthGuard } from '../auth/auth.guard';
import { PermissionsGuard } from '../common/guards/permissions.guard';
import { Permissions } from '../common/decorators/permissions.decorator';
import { isHrAdmin, isSuperAdmin, normaliseRole } from '../common/company-roles';

/**
 * Everybody's attendance is for the company owner and HR only, the same rule
 * the web's Attendance screen follows. The permission guard alone let Admin
 * through, so the API answered where the screen refused.
 */
function requireCompanyAttendance(req: any) {
  if (!['SUPERADMIN', 'HR'].includes(req.user?.role)) {
    throw new ForbiddenException("Only Super Admin and HR can see everyone's attendance.");
  }
}

@Controller('attendance')
@UseGuards(AuthGuard, PermissionsGuard)
export class AttendanceController {
  constructor(private readonly attendanceService: AttendanceService) {}

  /** Company-wide attendance is HR and Super Admin only, even when a role has
   * a broad attendance permission or calls an endpoint directly. */
  private mayViewAllAttendance(role?: string | null): boolean {
    return isSuperAdmin(role) || normaliseRole(role) === 'HR';
  }

  /** Holiday / weekly off / day off today, so the app can hide Clock In. */
  @Get('off-today')
  getMyOffToday(@Request() req) {
    return this.attendanceService.getMyOffToday(req.user.sub);
  }

  @Get('me')
  getTodayAttendance(@Request() req) {
    return this.attendanceService.getTodayAttendance(req.user.sub);
  }

  // `from`/`to` are ISO dates. Callers that render one month should pass that
  // month; omitting them falls back to a bounded recent window rather than the
  // employee's entire history.
  @Get('history/me')
  getMyHistory(@Request() req, @Query('from') from?: string, @Query('to') to?: string) {
    return this.attendanceService.getMyHistory(req.user.sub, from, to);
  }

  @Get('employee/:employeeId')
  async getEmployeeHistory(
    @Request() req,
    @Param('employeeId') employeeId: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    const targetEmployeeId = +employeeId;
    // 17 Nov 2026: a manager may also see a direct report's attendance (profile Attendance tab).
    if (!this.mayViewAllAttendance(req.user.role) && req.user.employeeId !== targetEmployeeId
        && !(req.user.employeeId && await this.attendanceService.isManagerOf(req.user.employeeId, targetEmployeeId))) {
      throw new ForbiddenException('You can only view your own attendance history.');
    }
    return this.attendanceService.getEmployeeHistory(targetEmployeeId, from, to);
  }

  @Post('clock-in')
  clockIn(@Request() req, @Body() data: { lat?: number, lng?: number, accuracy?: number, outsideReason?: string, outsideProofUrl?: string, photoCapable?: boolean }) {
    const ipAddress = req.headers['x-forwarded-for'] || req.connection?.remoteAddress || req.ip;
    return this.attendanceService.clockIn(req.user.sub, { ...data, ipAddress });
  }

  @Post('clock-out')
  clockOut(@Request() req, @Body() data: {
    lat?: number, lng?: number, accuracy?: number, reason?: string, proofUrl?: string,
    outsideReason?: string, outsideProofUrl?: string, photoCapable?: boolean,
  }) {
    return this.attendanceService.clockOut(req.user.sub, data);
  }

  // §Att5: the late clock-out queue. Guarded in the service rather than with a
  // roles decorator, because who may approve is partly a database question —
  // the delegates a Super Admin has named — and not only a role.
  // B3: clock-ins / clock-outs made outside the office radius.
  @Get('geofence/pending')
  getPendingGeofence(@Request() req) {
    return this.attendanceService.getPendingGeofence(req.user.companyId, req.user.role);
  }

  @Get('geofence/can-approve')
  canApproveGeofence(@Request() req) {
    return { canApprove: this.attendanceService.mayApproveGeofence(req.user.role) };
  }

  @Post('geofence/:id/review')
  reviewGeofence(
    @Request() req,
    @Param('id', ParseIntPipe) id: number,
    @Body() data: { action: 'APPROVE' | 'REJECT'; note?: string },
  ) {
    return this.attendanceService.reviewGeofence(
      req.user.companyId, id, data, req.user.role, req.user.employeeId ?? null,
    );
  }

  @Get('approval-history')
  getApprovalHistory(@Request() req) {
    return this.attendanceService.getApprovalHistory(req.user.companyId, req.user.role, req.user.employeeId ?? null);
  }

  @Get('clock-out/pending')
  getPendingClockOuts(@Request() req) {
    return this.attendanceService.getPendingClockOuts(
      req.user.companyId, req.user.role, req.user.employeeId ?? null,
    );
  }

  /** Habitual late-comers (5+ late days in 30 by default), for the queue's KPI. */
  @Get('late-offenders')
  getLateOffenders(@Request() req, @Query('days') days?: string, @Query('minLate') minLate?: string) {
    return this.attendanceService.getLateOffenders(
      req.user.companyId, req.user.role, req.user.employeeId ?? null,
      days ? Number(days) : 30, minLate ? Number(minLate) : 5,
    );
  }

  /** Whether to show the queue at all, so the client need not guess. */
  @Get('clock-out/can-approve')
  async canApproveClockOut(@Request() req) {
    return {
      canApprove: await this.attendanceService.mayApproveClockOut(
        req.user.companyId, req.user.role, req.user.employeeId ?? null,
      ),
    };
  }

  @Get('clock-out/mine')
  getMyClockOutApprovals(@Request() req) {
    return this.attendanceService.getMyClockOutApprovals(req.user.sub);
  }

  @Post('clock-out/:id/review')
  reviewClockOut(
    @Request() req,
    @Param('id', ParseIntPipe) id: number,
    @Body() data: { action: 'APPROVE' | 'REJECT'; note?: string },
  ) {
    return this.attendanceService.reviewClockOut(
      req.user.companyId, id, data, req.user.role, req.user.employeeId ?? null,
    );
  }

  @Get('regularization/me')
  getMyRegularizations(@Request() req) {
    return this.attendanceService.getMyRegularizations(req.user.sub);
  }

  @Get('regularization/pending')
  getPendingRegularizations(@Request() req, @Query('status') status?: string) {
    return this.attendanceService.getPendingRegularizations(req.user.companyId, req.user.role, req.user.employeeId ?? null, status);
  }

  @Post('regularization')
  requestRegularization(@Request() req, @Body() data: {
    date?: string, proposedClockIn?: string, proposedClockOut?: string, reason: string, proofUrl?: string,
    entries?: Array<{ date: string, proposedClockIn?: string, proposedClockOut?: string }>,
  }) {
    return this.attendanceService.requestRegularization(req.user.sub, data);
  }

  @Post('regularization/:id/resolve')
  resolveRegularization(@Request() req, @Param('id') id: string, @Body() data: { status: string, rejectionReason?: string }) {
    return this.attendanceService.resolveRegularization(+id, req.user.sub, data.status, data.rejectionReason, {
      companyId: req.user.companyId, role: req.user.role, employeeId: req.user.employeeId ?? null,
    });
  }

  @Get('team/timeline')
  getTeamTimeline(@Request() req, @Query('start') start: string, @Query('end') end: string) {
    return this.attendanceService.getTeamTimeline(req.user.companyId, start, end);
  }

  @Post('team/timeline/override')
  overrideTeamTimelineAttendance(
    @Request() req,
    @Body() body: { employeeId: number; date: string; status: string; note?: string },
  ) {
    // Match the Team Timeline UI: HR may correct attendance alongside
    // company administrators.
    if (!isHrAdmin(req.user.role)) {
      throw new ForbiddenException('Only an administrator can change an employee attendance status.');
    }
    return this.attendanceService.overrideAttendanceStatus(req.user.companyId, body, req.user.sub, req.user.role, req.user.employeeId ?? null);
  }

  /** §Att7: attendance grouped by shift, for a week or a month. */
  @Get('shift-summary')
  @Permissions('attendance/all')
  getShiftPeriodSummary(
    @Request() req,
    @Query('period') period?: string,
    @Query('date') date?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('employee') employee?: string,
  ) {
    return this.attendanceService.getShiftPeriodSummary(
      req.user.companyId, period === 'week' ? 'week' : 'month', date, from, to, employee,
    );
  }

  /** Comp-off history: own for everyone; any employee or all for HR/admin. */
  @Get('comp-off/history')
  getCompOffHistory(
    @Request() req,
    @Query('employeeId') employeeId?: string,
    @Query('year') year?: string,
    @Query('mine') mine?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    const target = mine === '1' ? (req.user.employeeId ?? -1) : employeeId ? Number(employeeId) : null;
    return this.attendanceService.getCompOffHistory(
      req.user.companyId, { role: req.user.role, employeeId: req.user.employeeId ?? null },
      target, year ? Number(year) : undefined, { from, to },
    );
  }

  /** Today at a glance (IST) for the All People Attendance page. */
  @Get('today-summary')
  @Permissions('attendance/all')
  getTodaySummary(@Request() req, @Query('date') date?: string, @Query('departmentId') departmentId?: string) {
    requireCompanyAttendance(req);
    return this.attendanceService.getTodaySummary(req.user.companyId, {
      date: date && /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : undefined,
      departmentId: departmentId ? Number(departmentId) || undefined : undefined,
    });
  }

  /**
   * Roster rows for everyone in a date range, so the attendance grid decides
   * rest days the way payroll does (common/rest-day.ts): working as well as
   * day-off rows, since a rostered Sunday shift is a working day.
   */
  /** Your own roster rows, for My Attendance. Anyone signed in. */
  @Get('roster-days/me')
  getMyRosterDays(@Request() req, @Query('from') from: string, @Query('to') to: string) {
    return this.attendanceService.getRosterDays(req.user.companyId, from, to, req.user.employeeId ?? -1);
  }

  /** One person's roster rows — profile Attendance tab (17 Nov 2026). Self, manager, HR, Super Admin. */
  @Get('roster-days/employee/:employeeId')
  async getEmployeeRosterDays(@Request() req, @Param('employeeId') employeeId: string, @Query('from') from: string, @Query('to') to: string) {
    const target = +employeeId;
    if (!this.mayViewAllAttendance(req.user.role) && req.user.employeeId !== target
        && !(req.user.employeeId && await this.attendanceService.isManagerOf(req.user.employeeId, target))) {
      throw new ForbiddenException("You can't view this person's roster.");
    }
    return this.attendanceService.getRosterDays(req.user.companyId, from, to, target);
  }

  @Get('roster-days')
  @Permissions('attendance/all')
  getRosterDays(@Request() req, @Query('from') from: string, @Query('to') to: string) {
    requireCompanyAttendance(req);
    return this.attendanceService.getRosterDays(req.user.companyId, from, to);
  }

  @Get('all')
  @Permissions('attendance/all')
  getAllEmployeesAttendance(
    @Request() req,
    @Query('month') month?: string,
    @Query('year') year?: string,
    @Query('employeeId') employeeId?: string,
    @Query('departmentId') departmentId?: string,
    @Query('status') status?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('all') all?: string,
  ) {
    requireCompanyAttendance(req);
    if (!this.mayViewAllAttendance(req.user.role)) {
      throw new ForbiddenException('Only Super Admin and HR can view all employees attendance.');
    }
    return this.attendanceService.getAllEmployeesAttendance(req.user.companyId, {
      month: month ? +month : undefined,
      year: year ? +year : undefined,
      employeeId: employeeId ? +employeeId : undefined,
      departmentId: departmentId ? +departmentId : undefined,
      status,
      from,
      to,
      all: all === 'true',
    });
  }

  @Post('import')
  @Permissions('attendance/all')
  importAttendance(@Request() req, @Body() body: { rows: Array<{ employeeId: number; date: string; status?: string; clockIn?: string; clockOut?: string }> }) {
    if (!this.mayViewAllAttendance(req.user.role)) throw new ForbiddenException('Only Super Admin and HR can import attendance.');
    return this.attendanceService.importAttendance(req.user.companyId, body?.rows || []);
  }
}
