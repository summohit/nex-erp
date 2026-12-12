import { Controller, Get, Post, Put, Delete, Body, Param, UseGuards, Request, Query, ParseIntPipe } from '@nestjs/common';
import { LeavesService } from './leaves.service';
import { AuthGuard } from '../auth/auth.guard';
import { ClPayoutService } from './cl-payout.service';

@Controller('leaves')
@UseGuards(AuthGuard)
export class LeavesController {
  constructor(private readonly leavesService: LeavesService, private readonly clPayout: ClPayoutService) {}

  // ── #23 (23 Nov 2026): December CL payout requests ──
  private viewer(req: any) {
    return { companyId: req.user.companyId, role: req.user.role, userId: req.user.sub ?? req.user.userId, employeeId: req.user.employeeId ?? null };
  }

  @Get('cl-payout/me')
  clPayoutMine(@Request() req) { return this.clPayout.mine(this.viewer(req)); }

  @Post('cl-payout')
  clPayoutRequest(@Request() req, @Body() body: { days?: number; note?: string }) { return this.clPayout.request(this.viewer(req), body ?? {}); }

  @Post('cl-payout/:id/cancel')
  clPayoutCancel(@Request() req, @Param('id', ParseIntPipe) id: number) { return this.clPayout.cancel(this.viewer(req), id); }

  @Get('cl-payout')
  clPayoutList(@Request() req, @Query('status') status?: string, @Query('year') year?: string) {
    return this.clPayout.list(this.viewer(req), { status: status || undefined, year: year ? parseInt(year) : undefined });
  }

  @Post('cl-payout/:id/decide')
  clPayoutDecide(@Request() req, @Param('id', ParseIntPipe) id: number, @Body() body: { action?: 'APPROVE' | 'REJECT'; note?: string }) {
    return this.clPayout.decide(this.viewer(req), id, body ?? {});
  }

  @Post('assign-balance')
  assignBalance(@Request() req, @Body() data: { employeeId: number, leaveTypeId: number, allocated: number, year: number, locked?: boolean, bulk?: boolean }) {
    return this.leavesService.assignLeaveBalance(data, { role: req.user.role, companyId: req.user.companyId });
  }

  /** All leave types with one person's balance (Individual assign table, 19 Nov 2026). */
  @Get('balances/employee/:employeeId/grid')
  employeeQuotaGrid(@Request() req, @Param('employeeId', ParseIntPipe) employeeId: number, @Query('year') year: string) {
    return this.leavesService.getEmployeeQuotaGrid(req.user.companyId, req.user.role, employeeId, year ? parseInt(year) : new Date().getFullYear());
  }

  @Get('balances/me')
  getMyBalances(@Request() req, @Query('year') year: string) {
    const y = year ? parseInt(year) : new Date().getFullYear();
    return this.leavesService.getMyBalances(req.user.sub, y);
  }

  @Get('balances')
  getAllBalances(
    @Request() req,
    @Query('year') year?: string,
    @Query('employeeId') employeeId?: string,
    @Query('limit') limit?: string,
  ) {
    const y = year ? parseInt(year) : new Date().getFullYear();
    const empId = employeeId ? parseInt(employeeId) : undefined;
    const requestedLimit = limit ? parseInt(limit, 10) : 200;
    const safeLimit = Number.isFinite(requestedLimit) ? Math.min(Math.max(requestedLimit, 1), 500) : 200;
    return this.leavesService.getAllBalances(req.user.companyId, y, empId, safeLimit);
  }

  /** Leave quota report. Non-admins are scoped to themselves by the service. */
  @Get('reports/quota')
  getQuotaReport(
    @Request() req,
    @Query('year') year?: string,
    @Query('employeeId') employeeId?: string,
  ) {
    const y = year ? parseInt(year, 10) : new Date().getFullYear();
    const emp = employeeId ? parseInt(employeeId, 10) : undefined;
    return this.leavesService.getQuotaReport(
      req.user.companyId,
      { sub: req.user.sub, role: req.user.role },
      Number.isFinite(y) ? y : new Date().getFullYear(),
      emp && Number.isFinite(emp) ? emp : undefined,
    );
  }

  @Post('request')
  requestLeave(@Request() req, @Body() data: { leaveTypeId: number, startDate: string, endDate: string, reason?: string, attachmentUrl?: string, isHalfDay?: boolean, halfDayPeriod?: string, startHalf?: string | null, endHalf?: string | null, dayParts?: Record<string, string> | null, overBalanceReason?: string }) {
    return this.leavesService.requestLeave(req.user.sub, data);
  }

  // §Att9: apply leave for somebody else. Its own route rather than an
  // optional employeeId on `request`, so an ordinary employee cannot reach the
  // on-behalf path by adding a field to a payload.
  @Post('request/on-behalf')
  requestLeaveOnBehalf(
    @Request() req,
    @Body() data: { employeeId: number, leaveTypeId: number, startDate: string, endDate: string, reason?: string, attachmentUrl?: string, isHalfDay?: boolean, halfDayPeriod?: string, startHalf?: string | null, endHalf?: string | null, dayParts?: Record<string, string> | null, overBalanceReason?: string },
  ) {
    return this.leavesService.requestLeaveOnBehalf(req.user.sub, data);
  }

  /** Whether to offer the on-behalf option at all — partly a delegate list. */
  @Get('request/can-act-on-behalf')
  async canActOnBehalf(@Request() req) {
    return {
      canActOnBehalf: await this.leavesService.mayActOnBehalf(
        req.user.companyId, req.user.role, req.user.employeeId ?? null,
      ),
    };
  }

  @Get('off-days')
  offDays(@Request() req, @Query('start') start: string, @Query('end') end: string, @Query('employeeId') employeeId?: string) {
    return this.leavesService.offDaysFor(req.user.companyId, req.user.role, req.user.employeeId ?? null, employeeId ? Number(employeeId) : null, start, end);
  }

  @Get('requests/me')
  getMyRequests(@Request() req) {
    return this.leavesService.getMyRequests(req.user.sub);
  }

  /** One person's approved/pending leave — profile Attendance tab (17 Nov 2026). */
  @Get('requests/employee/:employeeId')
  getEmployeeRequests(@Request() req, @Param('employeeId', ParseIntPipe) employeeId: number) {
    return this.leavesService.getEmployeeRequests(req.user.companyId, { role: req.user.role, employeeId: req.user.employeeId ?? null }, employeeId);
  }

  /** Extra context for the leave details window (#24b, 19 Nov 2026). Read-only. */
  @Get('requests/:id/context')
  getRequestContext(@Request() req, @Param('id', ParseIntPipe) id: number) {
    return this.leavesService.getRequestContext(req.user.companyId, { role: req.user.role, employeeId: req.user.employeeId ?? null }, id);
  }

  @Get('requests/managers')
  getManagerRequests(@Request() req) {
    return this.leavesService.getManagerRequests(req.user.sub);
  }

  @Get('requests')
  getRequests(@Request() req, @Query() filter: any) {
    return this.leavesService.getRequests(req.user.companyId, filter, req.user.role);
  }

  @Put('requests/:id')
  updateRequest(@Request() req, @Param('id', ParseIntPipe) id: number, @Body() data: { startDate?: string, endDate?: string, reason?: string, attachmentUrl?: string, isHalfDay?: boolean, halfDayPeriod?: string, startHalf?: string | null, endHalf?: string | null, dayParts?: Record<string, string> | null }) {
    return this.leavesService.updateRequest(req.user.sub, req.user.role, id, data);
  }

  /** Team Timeline override, Super Admin only (checked in the service). */
  @Post('timeline-override')
  overrideDay(@Request() req, @Body() body: { employeeId: number; date: string; status: string; note?: string }) {
    return this.leavesService.overrideDay(req.user.sub, body);
  }

  @Put('requests/:id/cancel')
  cancelRequest(@Request() req, @Param('id', ParseIntPipe) id: number) {
    return this.leavesService.cancelRequest(req.user.sub, id);
  }

  // §Att10: Super Admin only, enforced in the service. A soft delete — the row
  // survives, every reader stops seeing it, and an approved request gives its
  // days back on the way out.
  @Delete('requests/:id')
  deleteRequest(@Request() req, @Param('id', ParseIntPipe) id: number) {
    return this.leavesService.deleteRequest(req.user.sub, id);
  }

  @Put('requests/:id/status')
  updateRequestStatus(@Request() req, @Param('id', ParseIntPipe) id: number, @Body() data: { status: string, rejectionReason?: string, overBalanceReason?: string }) {
    return this.leavesService.updateRequestStatus(req.user.sub, id, data.status, data.rejectionReason, data.overBalanceReason);
  }
}
