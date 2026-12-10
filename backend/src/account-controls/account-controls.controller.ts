import { Body, Controller, Get, Param, ParseIntPipe, Patch, Post, Query, Request, UseGuards } from '@nestjs/common';
import { AuthGuard } from '../auth/auth.guard';
import { AccountFreezeService } from './account-freeze.service';
import { BankChangeService } from './bank-change.service';

/** 10 Dec 2026: account freeze (Super Admin) and bank / name change requests. */
@Controller('account-controls')
@UseGuards(AuthGuard)
export class AccountControlsController {
  constructor(private freeze: AccountFreezeService, private bank: BankChangeService) {}

  // ── Account freeze (Super Admin) ──
  @Get('freezes')
  freezes(@Request() req, @Query('employeeId') employeeId?: string) {
    return this.freeze.list(req.user.companyId, req.user.role, employeeId ? Number(employeeId) : undefined);
  }

  @Post('freezes')
  createFreeze(@Request() req, @Body() body: { employeeId: number; startDate: string; endDate: string; reason: string }) {
    return this.freeze.freeze(req.user.companyId, req.user.role, req.user.sub, body);
  }

  @Patch('freezes/:id/end')
  endFreeze(@Request() req, @Param('id', ParseIntPipe) id: number) {
    return this.freeze.endEarly(req.user.companyId, req.user.role, req.user.sub, id);
  }

  // ── Bank / name change requests ──
  @Post('bank-changes')
  requestBankChange(@Request() req, @Body() body: any) {
    return this.bank.create(req.user.companyId, req.user.sub, req.user.role, body);
  }

  @Get('bank-changes/mine')
  myBankChanges(@Request() req, @Query('employeeId') employeeId?: string) {
    return this.bank.forEmployee(req.user.companyId, req.user.sub, req.user.role, employeeId ? Number(employeeId) : undefined);
  }

  @Get('bank-changes')
  bankChanges(@Request() req, @Query('status') status?: string) {
    return this.bank.list(req.user.companyId, req.user.role, status || undefined);
  }

  @Patch('bank-changes/:id/approve')
  approve(@Request() req, @Param('id', ParseIntPipe) id: number) {
    return this.bank.approve(req.user.companyId, req.user.role, req.user.sub, id);
  }

  @Patch('bank-changes/:id/reject')
  reject(@Request() req, @Param('id', ParseIntPipe) id: number, @Body() body: { reason: string }) {
    return this.bank.reject(req.user.companyId, req.user.role, req.user.sub, id, body?.reason);
  }

  @Patch('bank-changes/:id/cancel')
  cancel(@Request() req, @Param('id', ParseIntPipe) id: number) {
    return this.bank.cancel(req.user.companyId, req.user.sub, req.user.role, id);
  }
}
