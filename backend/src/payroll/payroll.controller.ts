import { Controller, Get, Post, Put, Delete, Body, Param, Query, UseGuards, Request, ParseIntPipe, Res, ForbiddenException, BadRequestException } from '@nestjs/common';
import { PayrollService } from './payroll.service';
import { AuthGuard } from '../auth/auth.guard';
import { assertSalaryEditor } from './pay-profiles/pay-profiles.controller';

@Controller('payroll')
@UseGuards(AuthGuard)
export class PayrollController {
  constructor(private readonly payrollService: PayrollService) {}

  /**
   * Who runs payroll.
   *
   * The same set the payroll screen calls an admin, checked here because the
   * screen hiding a button is not a rule — every one of these endpoints was
   * reachable by any signed-in employee, which meant anyone could rewrite the
   * amounts on a payslip, mark it paid, or re-send it by email.
   *
   * Not expressed through PermissionsGuard: that grants ADMIN and SUPERADMIN
   * outright and requires an explicit RolePermission row for everyone else,
   * and this company has VIEW rows only — HR and Finance would have lost the
   * payroll they run today.
   */
  

  /** 1 Dec 2026: payroll is run by the Super Admin only (expense claims keep their own approvers). */
  private isPayrollOperator(req: any): boolean {
    return req?.user?.role === 'SUPERADMIN';
  }

  private assertPayrollOperator(req: any, what = 'change a payslip'): void {
    if (!this.isPayrollOperator(req)) {
      throw new ForbiddenException(`Only the Super Admin can ${what}.`);
    }
  }

  /**
   * The employee a non-operator is allowed to read, or null for someone who
   * may read anybody's. Payslips carry salary: without this, an employee could
   * walk the ids and read every colleague's pay.
   */
  private readerScope(req: any): number | null {
    return this.isPayrollOperator(req) ? null : (req?.user?.employeeId ?? -1);
  }

  // ==================== 1. SALARY COMPONENTS ====================
  //
  // Components, structures and grades are salary. Every route below was open
  // to any signed-in user -- anyone could read the whole company's pay, or
  // rewrite their own. Reading your OWN structure stays open.

  @Get('components')
  getSalaryComponents(@Request() req) {
    return this.payrollService.getSalaryComponents(req.user.companyId);
  }

  @Post('components')
  createSalaryComponent(@Request() req, @Body() data: { name: string; type: string; description?: string }) {
    this.assertPayrollOperator(req, 'manage salary components');
    return this.payrollService.createSalaryComponent(req.user.companyId, data);
  }

  @Put('components/:id')
  updateSalaryComponent(@Request() req, @Param('id', ParseIntPipe) id: number, @Body() data: { name?: string; description?: string }) {
    this.assertPayrollOperator(req, 'manage salary components');
    return this.payrollService.updateSalaryComponent(req.user.companyId, id, data);
  }

  @Delete('components/:id')
  deleteSalaryComponent(@Request() req, @Param('id', ParseIntPipe) id: number) {
    this.assertPayrollOperator(req, 'manage salary components');
    return this.payrollService.deleteSalaryComponent(req.user.companyId, id);
  }

  // ==================== 2. SALARY STRUCTURE ====================

  @Get('structures')
  getAllSalaryStructures(@Request() req) {
    this.assertPayrollOperator(req, "see the company's salaries");
    return this.payrollService.getAllSalaryStructures(req.user.companyId);
  }

  @Put('structure/:employeeId/allow-payroll')
  setAllowPayrollGenerate(
    @Request() req,
    @Param('employeeId', ParseIntPipe) employeeId: number,
    @Body() body: { allow: boolean },
  ) {
    this.assertPayrollOperator(req, 'take people on or off payroll');
    return this.payrollService.setAllowPayrollGenerate(
      req.user.companyId, employeeId, !!body.allow,
    );
  }

  /** EMPLOYEE (graded, on the template) or CONSULTANT (contract pay, outside both). */
  @Put('structure/:employeeId/pay-type')
  setPayType(
    @Request() req,
    @Param('employeeId', ParseIntPipe) employeeId: number,
    @Body() body: { payType: string },
  ) {
    this.assertPayrollOperator(req, 'change pay type');
    return this.payrollService.setPayType(req.user.companyId, employeeId, body.payType);
  }

  /** What the template would set for this person, without saving anything. */
  @Get('structure/:employeeId/template-preview')
  previewTemplate(
    @Request() req,
    @Param('employeeId', ParseIntPipe) employeeId: number,
    @Query('gross') gross?: string,
  ) {
    this.assertPayrollOperator(req, 'apply the salary template');
    return this.payrollService.previewTemplate(req.user.companyId, employeeId, gross != null ? Number(gross) : undefined);
  }

  /** Replace this person's structure with the template's split of `gross`. */
  @Post('structure/:employeeId/apply-template')
  applyTemplate(
    @Request() req,
    @Param('employeeId', ParseIntPipe) employeeId: number,
    @Body() body: { gross: number },
  ) {
    assertSalaryEditor(req.user.role);
    return this.payrollService.applyTemplate(req.user.companyId, employeeId, Number(body.gross));
  }

  @Get('structure/:employeeId')
  getSalaryStructure(@Request() req, @Param('employeeId', ParseIntPipe) employeeId: number) {
    const own = this.readerScope(req);
    if (own !== null && own !== employeeId) {
      throw new ForbiddenException("You can only see your own salary structure.");
    }
    return this.payrollService.getSalaryStructure(req.user.companyId, employeeId);
  }

  @Post('structure/:employeeId')
  updateSalaryStructure(
    @Request() req,
    @Param('employeeId', ParseIntPipe) employeeId: number,
    @Body() items: { componentId: number; amount: number }[]
  ) {
    assertSalaryEditor(req.user.role);
    return this.payrollService.updateSalaryStructure(req.user.companyId, employeeId, items);
  }

  // ==================== 2b. GRADES & TEMPLATE ====================

  @Get('grades')
  getSalaryGrades(@Request() req) {
    this.assertPayrollOperator(req, 'see salary grades');
    return this.payrollService.getSalaryGrades(req.user.companyId);
  }

  /** Per-km travel rate for interns and consultants (outside grades). */
  @Get('grades/ungraded-km-rate')
  getUngradedKmRate(@Request() req) {
    this.assertPayrollOperator(req, 'see salary grades');
    return this.payrollService.getUngradedKmRate(req.user.companyId);
  }

  @Put('grades/ungraded-km-rate')
  setUngradedKmRate(@Request() req, @Body() body: { ungradedKmRate: number | null }) {
    this.assertPayrollOperator(req, 'change salary grades');
    return this.payrollService.setUngradedKmRate(req.user.companyId, body?.ungradedKmRate);
  }

  /** Hourly cost rate per grade + ungraded, with history (19 Nov 2026). Super Admin only. */
  @Get('grades/cost-rates')
  getGradeCostRates(@Request() req) {
    if (req.user?.role !== 'SUPERADMIN') throw new ForbiddenException('Only the Super Admin can see hourly cost rates.');
    return this.payrollService.getGradeCostRates(req.user.companyId);
  }

  @Post('grades/cost-rates')
  setGradeCostRate(@Request() req, @Body() body: { gradeName: string | null; rate: number; effectiveFrom: string }) {
    if (req.user?.role !== 'SUPERADMIN') throw new ForbiddenException('Only the Super Admin can change hourly cost rates.');
    return this.payrollService.setGradeCostRate(req.user.companyId, req.user.sub ?? null, body);
  }

  @Put('grades')
  saveSalaryGrades(
    @Request() req,
    @Body() grades: { name: string; label?: string | null; minGross: number; maxGross: number | null; kmRate?: number | null }[],
  ) {
    this.assertPayrollOperator(req, 'change salary grades');
    return this.payrollService.saveSalaryGrades(req.user.companyId, grades);
  }

  @Get('template')
  getSalaryTemplate(@Request() req) {
    this.assertPayrollOperator(req, 'see the salary template');
    return this.payrollService.getSalaryTemplate(req.user.companyId);
  }

  @Put('template')
  updateSalaryTemplate(@Request() req, @Body() rules: Record<string, number | null>) {
    this.assertPayrollOperator(req, 'change the salary template');
    return this.payrollService.updateSalaryTemplate(req.user.companyId, rules);
  }

  // ==================== 3. PAYSLIPS ====================

  @Get('payslips/preview')
  previewPayroll(@Request() req, @Query('month') month: string, @Query('year') year: string) {
    return this.payrollService.previewPayroll(req.user.companyId, Number(month), Number(year));
  }

  /** 10 Dec 2026: who is not in this month's payroll, and why. */
  @Get('payslips/left-out')
  leftOutOfPayroll(@Request() req, @Query('month') month: string, @Query('year') year: string) {
    return this.payrollService.leftOutOfPayroll(req.user.companyId, Number(month), Number(year));
  }

  @Post('payslips/generate')
  generatePayslips(
    @Request() req,
    @Body() body: { month: number; year: number; skipLossOfPay?: boolean; employeeIds?: number[]; overwriteIndividual?: boolean; note?: string },
  ) {
    this.assertPayrollOperator(req, 'generate payslips');
    // 1 Dec 2026 (list #1): payslips are generated for the previous month only.
    const ist = new Date(Date.now() + 330 * 60000);
    const pm = ist.getUTCMonth() === 0 ? 12 : ist.getUTCMonth();
    const py = ist.getUTCMonth() === 0 ? ist.getUTCFullYear() - 1 : ist.getUTCFullYear();
    // 8 Dec 2026: the Super Admin may generate an earlier month for chosen
    // people (missed slips). Everyone else, and full runs, stay on last month.
    const ids0 = Array.isArray(body.employeeIds) ? body.employeeIds.filter((n) => Number(n) > 0) : [];
    const earlier = Number(body.year) * 12 + Number(body.month) < py * 12 + pm;
    const pastAllowed = earlier && ids0.length > 0 && req.user?.role === 'SUPERADMIN';
    if (!pastAllowed && (Number(body.month) !== pm || Number(body.year) !== py)) {
      const name = new Date(Date.UTC(py, pm - 1, 1)).toLocaleString('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' });
      throw new BadRequestException(`Payslips can only be generated for the previous month (${name}).`);
    }
    const employeeIds = Array.isArray(body.employeeIds) ? body.employeeIds.map(Number).filter(n => n > 0) : undefined;
    // Point 13 (29 Nov 2026): full month without attendance for chosen people
    // is Super Admin only, with a reason kept on the slip.
    if (employeeIds?.length && body.skipLossOfPay) {
      if (req.user?.role !== 'SUPERADMIN') throw new ForbiddenException('Only the Super Admin can generate salary without attendance.');
      if (!String(body.note || '').trim()) throw new BadRequestException('Give a reason for generating without attendance.');
    }
    return this.payrollService.generatePayslips(
      req.user.companyId, Number(body.month), Number(body.year),
      { skipLossOfPay: !!body.skipLossOfPay, employeeIds, includeInactive: pastAllowed, overwriteIndividual: !!body.overwriteIndividual, note: body.note, actorUserId: req.user.sub },
    );
  }

  /** #17: the running (or last) generate / email run, for a page opened mid-way. */
  @Get('progress')
  getProgress(@Request() req) {
    this.assertPayrollOperator(req, 'see payroll progress');
    return this.payrollService.getProgress(req.user.companyId);
  }

  @Post('payslips/send-emails')
  batchSendEmails(@Request() req, @Body() body: { month: number; year: number }) {
    this.assertPayrollOperator(req, 'send payslips');
    return this.payrollService.batchSendPayslipEmails(req.user.companyId, Number(body.month), Number(body.year), req.user.sub);
  }

  @Get('payslips/me')
  getMyPayslips(@Request() req) {
    return this.payrollService.getMyPayslips(req.user.companyId, req.user.sub);
  }

  @Get('payslips')
  getPayslips(@Request() req, @Query('month') month?: number, @Query('year') year?: number) {
    this.assertPayrollOperator(req, 'browse every payslip in the company');
    return this.payrollService.getPayslips(req.user.companyId, month, year);
  }

  /** The month's payslips as an Excel sheet: one row per person, a column per earning and deduction. */
  @Get('payslips/export')
  async exportPayslips(@Request() req, @Res() res, @Query('month') month: string, @Query('year') year: string) {
    this.assertPayrollOperator(req, 'export payslips');
    const { buffer, filename } = await this.payrollService.exportPayslipsXlsx(req.user.companyId, Number(month), Number(year));
    res.set({
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename="${filename}"`,
      'Content-Length': buffer.length,
    });
    res.end(buffer);
  }

  /** 5 Dec 2026: bulk bar — freeze / unfreeze chosen payslips. */
  @Put('payslips/freeze')
  freezePayslips(@Request() req, @Body() body: { ids: number[]; frozen: boolean; note?: string }) {
    this.assertPayrollOperator(req, 'freeze payslips');
    const ids = (Array.isArray(body?.ids) ? body.ids : []).map(Number).filter((n) => n > 0);
    if (!ids.length) throw new BadRequestException('Pick at least one payslip.');
    return this.payrollService.setFrozen(req.user.companyId, req.user.sub, ids, !!body.frozen, body.note);
  }

  /** Bulk bar — finalize or mark paid only the chosen payslips. */
  @Put('payslips/bulk-status')
  bulkStatus(@Request() req, @Body() body: { ids: number[]; status: 'FINALIZED' | 'PAID'; paidOn?: string }) {
    this.assertPayrollOperator(req, 'change payslips');
    const ids = (Array.isArray(body?.ids) ? body.ids : []).map(Number).filter((n) => n > 0);
    if (!ids.length) throw new BadRequestException('Pick at least one payslip.');
    if (body.status !== 'FINALIZED' && body.status !== 'PAID') throw new BadRequestException('Unknown status.');
    return this.payrollService.bulkStatus(req.user.companyId, ids, body.status, body.paidOn);
  }

  @Put('payslips/finalize-all')
  batchFinalizePayslips(@Request() req, @Body() body: { month: number; year: number }) {
    this.assertPayrollOperator(req, 'finalise payslips');
    return this.payrollService.batchFinalizePayslips(req.user.companyId, Number(body.month), Number(body.year));
  }

  @Put('payslips/mark-paid')
  markPayslipsPaid(@Request() req, @Body() body: { month: number; year: number; paidOn?: string }) {
    this.assertPayrollOperator(req, 'mark payslips paid');
    return this.payrollService.markPayslipsPaid(req.user.companyId, Number(body.month), Number(body.year), body.paidOn);
  }

  @Get('payslips/absent-days')
  getAbsentDays(@Request() req, @Query('employeeId') employeeId: string, @Query('month') month: string, @Query('year') year: string) {
    this.assertPayrollOperator(req);
    return this.payrollService.absentDayBreakdown(req.user.companyId, Number(employeeId), Number(month), Number(year));
  }

  @Get('payslips/:id/detail')
  getPayslipDetail(@Request() req, @Param('id', ParseIntPipe) id: number) {
    return this.payrollService.getPayslipDetail(req.user.companyId, id, this.readerScope(req));
  }

  @Put('payslips/:id/items')
  updatePayslipItems(
    @Request() req,
    @Param('id', ParseIntPipe) id: number,
    @Body() body: {
      items: { componentName: string; type: string; amount: number }[];
      workingDays?: number;
      presentDays?: number;
    },
  ) {
    this.assertPayrollOperator(req);
    return this.payrollService.updatePayslipItems(req.user.companyId, id, body);
  }

  /** Bank bulk-payment Excel for a frozen month (Super Admin). */
  @Get('bank-file')
  async bankFile(@Request() req, @Query('month') month: string, @Query('year') year: string, @Res() res) {
    this.assertPayrollOperator(req, 'download the salary bank file');
    const { buffer, filename, paid, missing } = await this.payrollService.salaryBankFile(req.user.companyId, Number(month), Number(year));
    res.set({
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename="${filename}"`,
      'Access-Control-Expose-Headers': 'Content-Disposition, X-Paid-Count, X-Missing-Count',
      'X-Paid-Count': String(paid), 'X-Missing-Count': String(missing),
      'Content-Length': buffer.length,
    });
    res.end(buffer);
  }

  /** All frozen payslips of a month as one zip of PDFs (Super Admin). */
  @Get('payslips-bundle')
  async payslipsBundle(@Request() req, @Query('month') month: string, @Query('year') year: string, @Res() res) {
    this.assertPayrollOperator(req, 'download all payslips');
    const { buffer, filename } = await this.payrollService.payslipBundle(req.user.companyId, Number(month), Number(year));
    res.set({ 'Content-Type': 'application/zip', 'Content-Disposition': `attachment; filename="${filename}"`, 'Access-Control-Expose-Headers': 'Content-Disposition', 'Content-Length': buffer.length });
    res.end(buffer);
  }

  @Get('payslips/:id/pdf')
  async downloadPayslip(@Request() req, @Param('id', ParseIntPipe) id: number, @Res() res) {
    const { buffer, isPdf, filename } =
      await this.payrollService.getPayslipPdf(req.user.companyId, id, this.readerScope(req));
    res.set({
      'Content-Type': isPdf ? 'application/pdf' : 'text/html',
      'Content-Disposition': `attachment; filename="${filename}"`,
      'Content-Length': buffer.length,
    });
    res.end(buffer);
  }

  @Post('payslips/:id/send-email')
  sendOnePayslipEmail(@Request() req, @Param('id', ParseIntPipe) id: number) {
    this.assertPayrollOperator(req, 'send a payslip');
    return this.payrollService.sendOnePayslipEmail(req.user.companyId, id);
  }

  @Put('payslips/:id')
  updatePayslip(
    @Request() req,
    @Param('id', ParseIntPipe) id: number,
    @Body() data: { lossOfPay?: number; totalEarnings?: number; totalDeductions?: number; expenseAmount?: number; status?: string; paidOn?: string }
  ) {
    this.assertPayrollOperator(req);
    return this.payrollService.updatePayslip(req.user.companyId, id, data);
  }

  // ==================== 4. EXPENSE CLAIMS ====================

  @Post('expenses')
  createExpenseClaim(
    @Request() req,
    @Body() data: { title: string; description?: string; amount: number; category?: string; receiptUrl?: string; purchaseDate?: string; purchasedFrom?: string; projectCode?: string; projectName?: string; projectId?: number }
  ) {
    return this.payrollService.createExpenseClaim(req.user.companyId, req.user.sub, data);
  }

  @Get('expenses/me')
  getMyExpenseClaims(@Request() req) {
    return this.payrollService.getMyExpenseClaims(req.user.companyId, req.user.sub);
  }

  /** Whether to show the approval queue and its actions at all. */
  @Get('expenses/can-approve')
  async canApproveExpenseClaims(@Request() req) {
    return { canApprove: await this.payrollService.mayApproveExpenses(req.user.companyId, req.user.sub, req.user.role) };
  }

  @Get('expenses')
  getAllExpenseClaims(@Request() req) {
    return this.payrollService.getAllExpenseClaims(req.user.companyId, req.user.sub, req.user.role);
  }

  @Put('expenses/:id/status')
  updateExpenseClaimStatus(
    @Request() req,
    @Param('id', ParseIntPipe) id: number,
    @Body() data: { status: string; rejectionReason?: string }
  ) {
    return this.payrollService.updateExpenseClaimStatus(req.user.companyId, req.user.sub, id, data, req.user.role);
  }

  @Put('expenses/:id')
  updateExpenseClaim(
    @Request() req,
    @Param('id', ParseIntPipe) id: number,
    @Body() data: { title?: string; description?: string; amount?: number; category?: string; receiptUrl?: string | null; purchaseDate?: string; purchasedFrom?: string; projectCode?: string; projectName?: string; projectId?: number }
  ) {
    return this.payrollService.updateExpenseClaim(req.user.companyId, req.user.sub, id, data);
  }

  @Delete('expenses/:id')
  deleteExpenseClaim(@Request() req, @Param('id', ParseIntPipe) id: number) {
    return this.payrollService.deleteExpenseClaim(req.user.companyId, id, req.user.sub, req.user.role);
  }
}
