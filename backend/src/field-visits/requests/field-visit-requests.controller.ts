import { Delete,
  Controller, Get, Post, Patch, Body, Param, Query, Req, UseGuards, ParseIntPipe,
} from '@nestjs/common';
import { AuthGuard } from '../../auth/auth.guard';
import { FieldVisitRequestsService } from './field-visit-requests.service';
// `import type` because emitDecoratorMetadata would otherwise try to emit a
// runtime reference to an interface that does not exist at runtime.
import type { FieldVisitApprovalEdits, FieldVisitRequestInput } from './field-visit-requests.service';

/**
 * Field Visit Requests (§1–§3): raised by the project manager, ruled on by an
 * administrator.
 *
 * Separate from FieldVisitsController, which owns the visit somebody starts
 * from their phone. One is a plan that has to be approved; the other is a trip
 * already happening.
 */
@UseGuards(AuthGuard)
@Controller('field-visit-requests')
export class FieldVisitRequestsController {
  constructor(private readonly requests: FieldVisitRequestsService) {}

  @Get()
  list(@Req() req, @Query('status') status?: string, @Query('projectId') projectId?: string) {
    return this.requests.list(
      req.user.companyId, req.user.role, req.user.employeeId ?? null,
      { status, projectId },
    );
  }

  /** Declared before `:id`, which would otherwise swallow it. */
  @Get('general-tasks')
  generalTasks(@Req() req, @Query('employeeIds') employeeIds?: string) {
    return this.requests.generalTasks(
      req.user.companyId,
      String(employeeIds ?? '').split(',').filter(Boolean).map(Number),
    );
  }

  /** What the signed-in person may do here. Declared before `:id`. */
  @Get('capabilities')
  capabilities(@Req() req) {
    return this.requests.capabilities(req.user.companyId, req.user.role, req.user.employeeId ?? null);
  }

  @Get('availability')
  availability(@Req() req, @Query('employeeIds') employeeIds?: string, @Query('startDate') startDate?: string, @Query('endDate') endDate?: string) {
    return this.requests.availability(req.user.companyId, String(employeeIds ?? '').split(',').filter(Boolean).map(Number), startDate, endDate);
  }

  /** Company-visible audit events for the Field Visits History tab. */
  @Get('history')
  history(@Req() req) {
    return this.requests.history(req.user.companyId, req.user.role, req.user.employeeId ?? null);
  }

  /** Change requests tab: prepone / postpone / date change / cancel, pending and history (16 Nov 2026). */
  @Get('change-requests')
  changeRequests(@Req() req) {
    return this.requests.changeRequests(req.user.companyId, req.user.role, req.user.employeeId ?? null);
  }

  @Get(':id')
  getOne(@Req() req, @Param('id', ParseIntPipe) id: number) {
    return this.requests.getOne(
      req.user.companyId, req.user.role, req.user.employeeId ?? null, id,
    );
  }

  @Get(':id/timeline')
  timeline(@Req() req, @Param('id', ParseIntPipe) id: number) {
    return this.requests.timeline(
      req.user.companyId, req.user.role, req.user.employeeId ?? null, id,
    );
  }

  @Post()
  create(@Req() req, @Body() body: FieldVisitRequestInput) {
    return this.requests.create(
      req.user.companyId, req.user.employeeId ?? null, req.user.role, body,
    );
  }

  @Post('bulk/status')
  bulkChangeStatus(
    @Req() req,
    @Body() body: { ids: number[]; status: string; reason?: string; overrideDayOff?: boolean },
  ) {
    return this.requests.bulkChangeStatus(
      req.user.companyId, req.user.employeeId ?? null, req.user.role, body?.ids ?? [], body?.status, body?.reason,
      { overrideDayOff: body?.overrideDayOff === true },
    );
  }

  @Patch(':id')
  update(
    @Req() req,
    @Param('id', ParseIntPipe) id: number,
    @Body() body: FieldVisitRequestInput,
  ) {
    return this.requests.update(
      req.user.companyId, req.user.employeeId ?? null, req.user.role, id, body,
    );
  }

  @Post(':id/submit')
  submit(@Req() req, @Param('id', ParseIntPipe) id: number) {
    return this.requests.submit(
      req.user.companyId, req.user.employeeId ?? null, req.user.role, id,
    );
  }

  @Post(':id/approve')
  approve(
    @Req() req,
    @Param('id', ParseIntPipe) id: number,
    @Body() body: { overrideDayOff?: boolean; edits?: FieldVisitApprovalEdits; editReason?: string } = {},
  ) {
    return this.requests.approve(
      req.user.companyId, req.user.employeeId ?? null, req.user.role, id,
      { overrideDayOff: body?.overrideDayOff === true },
      body?.edits, body?.editReason,
    );
  }

  @Post(':id/reject')
  reject(
    @Req() req,
    @Param('id', ParseIntPipe) id: number,
    @Body() body: { reason?: string },
  ) {
    return this.requests.reject(
      req.user.companyId, req.user.employeeId ?? null, req.user.role, id, body?.reason,
    );
  }

  /** §10: pull a submitted request back to a draft before anybody rules on it. */
  @Post(':id/withdraw')
  withdraw(@Req() req, @Param('id', ParseIntPipe) id: number) {
    return this.requests.withdraw(
      req.user.companyId, req.user.employeeId ?? null, req.user.role, id,
    );
  }

  /**
   * §10: propose a change to an approved trip.
   *
   * The body is a whole request, not a patch — the same shape the form
   * submits — because the approver rules on what the trip would become, not on
   * a list of edits.
   */
  @Post(':id/request-modification')
  requestModification(
    @Req() req,
    @Param('id', ParseIntPipe) id: number,
    @Body() body: FieldVisitRequestInput,
  ) {
    return this.requests.requestModification(
      req.user.companyId, req.user.employeeId ?? null, req.user.role, id, body,
    );
  }

  /** A Project Manager/Super Admin date move: applies immediately, never queues approval. */
  @Post(':id/reschedule')
  reschedule(
    @Req() req,
    @Param('id', ParseIntPipe) id: number,
    @Body() body: FieldVisitRequestInput & { action?: 'PREPONE' | 'POSTPONE' },
  ) {
    return this.requests.reschedule(
      req.user.companyId, req.user.employeeId ?? null, req.user.role, id, body,
      body?.action === 'PREPONE' ? 'PREPONE' : 'POSTPONE',
    );
  }

  /** Ask to move an approved trip to new dates: { startDate, endDate, reason }. */
  @Post(':id/request-postpone')
  requestPostpone(
    @Req() req,
    @Param('id', ParseIntPipe) id: number,
    @Body() body: { startDate?: string; endDate?: string; reason?: string },
  ) {
    return this.requests.requestPostpone(
      req.user.companyId, req.user.employeeId ?? null, req.user.role, id, body,
    );
  }

  /** Ask an admin to call off an approved trip: { reason }. */
  @Post(':id/request-cancel')
  requestCancel(
    @Req() req,
    @Param('id', ParseIntPipe) id: number,
    @Body() body: { reason?: string },
  ) {
    return this.requests.requestCancel(
      req.user.companyId, req.user.employeeId ?? null, req.user.role, id, body?.reason,
    );
  }

  @Post(':id/modification/approve')
  approveModification(@Req() req, @Param('id', ParseIntPipe) id: number) {
    return this.requests.approveModification(
      req.user.companyId, req.user.employeeId ?? null, req.user.role, id,
    );
  }

  @Post(':id/modification/reject')
  rejectModification(
    @Req() req,
    @Param('id', ParseIntPipe) id: number,
    @Body() body: { reason?: string },
  ) {
    return this.requests.rejectModification(
      req.user.companyId, req.user.employeeId ?? null, req.user.role, id, body?.reason,
    );
  }

  /** 3 Dec 2026 (#7): delete a request still waiting for approval (hidden, kept for audit). */
  @Delete(':id')
  remove(@Req() req, @Param('id', ParseIntPipe) id: number, @Body() body: { reason?: string }) {
    return this.requests.remove(req.user.companyId, req.user.employeeId ?? null, req.user.role, id, body?.reason);
  }

  @Post(':id/cancel')
  cancel(
    @Req() req,
    @Param('id', ParseIntPipe) id: number,
    @Body() body: { reason?: string },
  ) {
    return this.requests.cancel(
      req.user.companyId, req.user.employeeId ?? null, req.user.role, id, body?.reason,
    );
  }

  @Post(':id/complete')
  complete(@Req() req, @Param('id', ParseIntPipe) id: number) {
    return this.requests.complete(
      req.user.companyId, req.user.employeeId ?? null, req.user.role, id,
    );
  }

  @Post(':id/status')
  changeStatus(
    @Req() req,
    @Param('id', ParseIntPipe) id: number,
    @Body() body: { status: string; reason?: string; overrideDayOff?: boolean },
  ) {
    return this.requests.changeStatus(
      req.user.companyId, req.user.employeeId ?? null, req.user.role, id, body.status, body?.reason,
      { overrideDayOff: body?.overrideDayOff === true },
    );
  }
}
