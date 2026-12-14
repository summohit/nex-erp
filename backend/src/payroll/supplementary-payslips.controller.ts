import { Body, Controller, Delete, Get, Param, ParseIntPipe, Post, Put, Query, Request, Res, UseGuards } from '@nestjs/common';
import { AuthGuard } from '../auth/auth.guard';
import { SupplementaryPayslipsService } from './supplementary-payslips.service';

/** 14 Dec 2026: supplementary payslips — Super Admin manages; employees read their own paid ones. */
@Controller('payroll/supplementary')
@UseGuards(AuthGuard)
export class SupplementaryPayslipsController {
  constructor(private readonly svc: SupplementaryPayslipsService) {}

  @Get('me')
  mine(@Request() req) {
    return this.svc.mine(req.user.companyId, req.user.employeeId ?? null);
  }

  @Get('export')
  async export(@Request() req, @Res() res, @Query('month') month?: string, @Query('year') year?: string) {
    const { buffer, filename } = await this.svc.exportXlsx(req.user.companyId, req.user.role, month ? Number(month) : undefined, year ? Number(year) : undefined);
    res.set({ 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'Content-Disposition': `attachment; filename="${filename}"`, 'Access-Control-Expose-Headers': 'Content-Disposition', 'Content-Length': buffer.length });
    res.end(buffer);
  }

  @Get()
  list(@Request() req, @Query('month') month?: string, @Query('year') year?: string) {
    return this.svc.list(req.user.companyId, req.user.role, month ? Number(month) : undefined, year ? Number(year) : undefined);
  }

  @Post()
  create(@Request() req, @Body() body: any) {
    return this.svc.create(req.user.companyId, req.user.role, req.user.employeeId ?? null, body || {});
  }

  @Put(':id')
  update(@Request() req, @Param('id', ParseIntPipe) id: number, @Body() body: any) {
    return this.svc.update(req.user.companyId, req.user.role, id, body || {});
  }

  @Delete(':id')
  remove(@Request() req, @Param('id', ParseIntPipe) id: number) {
    return this.svc.remove(req.user.companyId, req.user.role, id);
  }

  @Post(':id/mark-paid')
  markPaid(@Request() req, @Param('id', ParseIntPipe) id: number, @Body() body: { paidOn?: string }) {
    return this.svc.markPaid(req.user.companyId, req.user.role, id, body?.paidOn);
  }

  @Post(':id/send-email')
  sendEmail(@Request() req, @Param('id', ParseIntPipe) id: number) {
    return this.svc.sendEmail(req.user.companyId, id, req.user.role);
  }

  /** Super Admin any slip; anyone else only their own paid one. */
  @Get(':id/pdf')
  async pdf(@Request() req, @Res() res, @Param('id', ParseIntPipe) id: number) {
    const scope = req.user.role === 'SUPERADMIN' ? null : (req.user.employeeId ?? -1);
    const { buffer, isPdf, filename } = await this.svc.getPdf(req.user.companyId, id, scope);
    res.set({ 'Content-Type': isPdf ? 'application/pdf' : 'text/html', 'Content-Disposition': `attachment; filename="${filename}"`, 'Access-Control-Expose-Headers': 'Content-Disposition', 'Content-Length': buffer.length });
    res.end(buffer);
  }
}
