import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { PdfService } from './pdf.service';
import { EmailService } from './email.service';
import { NotificationsService } from '../notifications/notifications.service';
import { PayrollService } from './payroll.service';

/**
 * Supplementary payslips (14 Dec 2026).
 *
 * Money paid later against a month that is already paid — the usual case is a
 * loss-of-pay or late deduction refunded after the person explained. The paid
 * payslip is a record of what was paid and is never touched; this sits beside
 * it with its own lines, its own PDF and its own payment date.
 *
 * Super Admin only (payroll rule, 1 Dec 2026). The employee sees it once it is
 * PAID: in My Payslips, by email with the PDF, and in the app.
 *
 * Deductions: in MIRA loss of pay is its own line and PF / ESI were worked out
 * on the full salary, so refunding LOP normally adds no PF / ESI. Where a case
 * does need one, the Super Admin adds a deduction line. TDS is not recomputed.
 */
export const SUPPLEMENTARY_KINDS: Record<string, string> = {
  LOP_REFUND: 'Loss of pay / deduction refund',
  ARREARS: 'Arrears',
  OTHER: 'Other',
};

type Line = { componentName: string; type: 'EARNING' | 'DEDUCTION'; amount: number };
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const r2 = (n: number) => Math.round(n * 100) / 100;

@Injectable()
export class SupplementaryPayslipsService {
  constructor(
    private prisma: PrismaService,
    private pdf: PdfService,
    private email: EmailService,
    private notifications: NotificationsService,
    private payroll: PayrollService,
  ) {}

  private assertSuperAdmin(role: string) {
    if (role !== 'SUPERADMIN') throw new ForbiddenException('Only the Super Admin can manage supplementary payslips.');
  }

  /** Clean lines and work out the totals. At least one earning; nothing negative. */
  private clean(body: { amount?: number; lines?: any[]; kind?: string }): { lines: Line[]; totalEarnings: number; totalDeductions: number; netPay: number } {
    const kind = SUPPLEMENTARY_KINDS[body.kind || ''] ? body.kind! : 'LOP_REFUND';
    let lines: Line[] = (Array.isArray(body.lines) ? body.lines : [])
      .map((l: any) => ({
        componentName: String(l?.componentName || '').trim().slice(0, 120),
        type: (l?.type === 'DEDUCTION' ? 'DEDUCTION' : 'EARNING') as Line['type'],
        amount: r2(Number(l?.amount)),
      }))
      .filter((l) => l.componentName && Number.isFinite(l.amount) && l.amount > 0);
    // The simple form sends one amount: that becomes the earning line.
    if (!lines.some((l) => l.type === 'EARNING') && Number(body.amount) > 0) {
      lines = [{ componentName: 'Basic Salary', type: 'EARNING', amount: r2(Number(body.amount)) }, ...lines];
    }
    const totalEarnings = r2(lines.filter((l) => l.type === 'EARNING').reduce((t, l) => t + l.amount, 0));
    const totalDeductions = r2(lines.filter((l) => l.type === 'DEDUCTION').reduce((t, l) => t + l.amount, 0));
    if (totalEarnings <= 0) throw new BadRequestException('Enter the amount to pay.');
    if (totalDeductions > totalEarnings) throw new BadRequestException('Deductions cannot be more than the amount paid.');
    return { lines, totalEarnings, totalDeductions, netPay: r2(totalEarnings - totalDeductions) };
  }

  private async actorName(employeeId: number | null) {
    if (!employeeId) return null;
    const e = await this.prisma.employee.findUnique({ where: { id: employeeId }, select: { firstName: true, lastName: true } });
    return e ? `${e.firstName} ${e.lastName || ''}`.trim() : null;
  }

  private async withPeople(rows: any[]) {
    const ids = [...new Set(rows.map((r) => r.employeeId))];
    const emps = ids.length ? await this.prisma.employee.findMany({
      where: { id: { in: ids } },
      select: { id: true, firstName: true, lastName: true, employeeCode: true, avatarUrl: true, department: { select: { name: true } }, designation: { select: { name: true } } },
    }) : [];
    const byId = new Map(emps.map((e) => [e.id, e]));
    return rows.map((r) => ({ ...r, kindLabel: SUPPLEMENTARY_KINDS[r.kind] || r.kind, employee: byId.get(r.employeeId) || null }));
  }

  /** Super Admin: every supplementary slip for a month (by the month it relates to), or all of them. */
  async list(companyId: number, role: string, month?: number, year?: number) {
    this.assertSuperAdmin(role);
    const rows = await this.prisma.supplementaryPayslip.findMany({
      where: { companyId, ...(month ? { month } : {}), ...(year ? { year } : {}) },
      orderBy: { createdAt: 'desc' },
    });
    return this.withPeople(rows);
  }

  async create(companyId: number, role: string, actorEmployeeId: number | null, body: { payslipId: number; kind?: string; reason?: string; amount?: number; lines?: any[] }) {
    this.assertSuperAdmin(role);
    const payslip = await this.prisma.payslip.findFirst({ where: { id: Number(body.payslipId), companyId }, select: { id: true, employeeId: true, month: true, year: true, status: true } });
    if (!payslip) throw new NotFoundException('Payslip not found');
    if (payslip.status !== 'PAID') throw new BadRequestException('A supplementary slip can only be made for a paid payslip. For a draft or finalised slip, edit the slip itself.');
    const reason = String(body.reason || '').trim();
    if (!reason) throw new BadRequestException('Give the reason — the employee sees it on the slip.');
    const t = this.clean(body);
    const created = await this.prisma.supplementaryPayslip.create({
      data: {
        companyId, employeeId: payslip.employeeId, payslipId: payslip.id, month: payslip.month, year: payslip.year,
        kind: SUPPLEMENTARY_KINDS[body.kind || ''] ? body.kind! : 'LOP_REFUND', reason: reason.slice(0, 2000),
        lines: t.lines as any, totalEarnings: t.totalEarnings, totalDeductions: t.totalDeductions, netPay: t.netPay,
        createdById: actorEmployeeId, createdByName: await this.actorName(actorEmployeeId),
      },
    });
    return (await this.withPeople([created]))[0];
  }

  private async find(companyId: number, id: number) {
    const s = await this.prisma.supplementaryPayslip.findFirst({ where: { id, companyId } });
    if (!s) throw new NotFoundException('Supplementary payslip not found');
    return s;
  }

  async update(companyId: number, role: string, id: number, body: { kind?: string; reason?: string; amount?: number; lines?: any[] }) {
    this.assertSuperAdmin(role);
    const s = await this.find(companyId, id);
    if (s.status === 'PAID') throw new BadRequestException('This supplementary slip is already paid and cannot be changed.');
    const reason = body.reason !== undefined ? String(body.reason).trim() : s.reason;
    if (!reason) throw new BadRequestException('Give the reason — the employee sees it on the slip.');
    const t = this.clean({ ...body, kind: body.kind ?? s.kind, lines: body.lines ?? (body.amount !== undefined ? [] : (s.lines as any[])) });
    const updated = await this.prisma.supplementaryPayslip.update({
      where: { id },
      data: {
        kind: SUPPLEMENTARY_KINDS[body.kind || ''] ? body.kind! : s.kind, reason: reason.slice(0, 2000),
        lines: t.lines as any, totalEarnings: t.totalEarnings, totalDeductions: t.totalDeductions, netPay: t.netPay,
      },
    });
    return (await this.withPeople([updated]))[0];
  }

  async remove(companyId: number, role: string, id: number) {
    this.assertSuperAdmin(role);
    const s = await this.find(companyId, id);
    if (s.status === 'PAID') throw new BadRequestException('A paid supplementary slip is a record of a payment and cannot be deleted.');
    await this.prisma.supplementaryPayslip.delete({ where: { id } });
    return { deleted: true };
  }

  /** Mark paid, then email the PDF and notify the employee. A failed email does not undo the payment. */
  async markPaid(companyId: number, role: string, id: number, paidOn?: string) {
    this.assertSuperAdmin(role);
    const s = await this.find(companyId, id);
    if (s.status === 'PAID') throw new BadRequestException('Already paid.');
    const when = paidOn ? new Date(paidOn) : new Date();
    if (isNaN(when.getTime())) throw new BadRequestException('Paid on is not a valid date.');
    await this.prisma.supplementaryPayslip.update({ where: { id }, data: { status: 'PAID', paidOn: when } });
    const emailed = await this.sendEmail(companyId, id).then(() => true).catch(() => false);
    try {
      await this.notifications.notifyEmployees([s.employeeId], {
        companyId,
        title: 'Supplementary payslip',
        message: `₹${s.netPay.toLocaleString('en-IN')} paid against your ${MONTHS[s.month - 1]} ${s.year} salary: ${s.reason}`,
        type: 'SUCCESS',
        linkUrl: '/payroll/payslips',
      });
    } catch { /* the payment stands */ }
    const row = (await this.withPeople([await this.find(companyId, id)]))[0];
    return { ...row, emailed };
  }

  /** The data the payslip PDF renderer needs, built from the original slip's person and this slip's lines. */
  private async pdfData(companyId: number, id: number, onlyEmployeeId: number | null) {
    const s = await this.find(companyId, id);
    if (onlyEmployeeId != null && (s.employeeId !== onlyEmployeeId || s.status !== 'PAID')) throw new NotFoundException('Supplementary payslip not found');
    // 14 Dec 2026 (user's call): the slip is the ORIGINAL payslip, unchanged,
    // with this slip's amount added onto the component it was given under
    // (e.g. Basic Salary 10,000 + 800 = 10,800) and the totals and net raised
    // by the same. Paid days, unpaid-days line and everything else stay as they
    // were. Only the slip number differs: -1, -2… per supplementary slip.
    const original: any = await this.payroll.getPayslipDetail(companyId, s.payslipId, null);
    const employee = original.employee;
    const items: any[] = ((original.items || []) as any[]).map((i) => ({ ...i, amount: Number(i.amount) || 0 }));
    for (const l of ((s.lines as any[]) || [])) {
      const hit = items.find((i) => i.type === l.type && String(i.componentName).trim().toLowerCase() === String(l.componentName).trim().toLowerCase());
      if (hit) hit.amount = r2(hit.amount + Number(l.amount));
      else items.push({ componentName: l.componentName, type: l.type, amount: Number(l.amount) });
    }
    const nth = await this.prisma.supplementaryPayslip.count({ where: { payslipId: s.payslipId, id: { lte: s.id } } });
    const data = {
      ...original,
      items,
      totalEarnings: r2((Number(original.totalEarnings) || 0) + s.totalEarnings),
      totalDeductions: r2((Number(original.totalDeductions) || 0) + s.totalDeductions),
      netPay: r2((Number(original.netPay) || 0) + s.netPay),
      supplementary: { slipNo: `${s.year}/${String(s.month).padStart(2, '0')}/${s.employeeId}-${nth}` },
    };
    return { s, employee, data };
  }

  async getPdf(companyId: number, id: number, onlyEmployeeId: number | null) {
    const { employee, data } = await this.pdfData(companyId, id, onlyEmployeeId);
    const { buffer, isPdf } = await this.pdf.generatePayslipPdf(data);
    const name = `${employee?.firstName || 'employee'}-${data.month}-${data.year}`.replace(/[^A-Za-z0-9-]/g, '');
    return { buffer, isPdf, filename: `supplementary-payslip-${name}-${id}.${isPdf ? 'pdf' : 'html'}` };
  }

  async sendEmail(companyId: number, id: number, role?: string) {
    if (role !== undefined) this.assertSuperAdmin(role);
    const { s, employee, data } = await this.pdfData(companyId, id, null);
    if (s.status !== 'PAID') throw new BadRequestException('Mark it paid before emailing it.');
    const to = employee?.user?.email;
    if (!to) throw new BadRequestException('That employee has no email address on file');
    const { buffer } = await this.pdf.generatePayslipPdf(data);
    const name = `${employee!.firstName} ${employee!.lastName || ''}`.trim();
    const sent = await this.email.sendPayslipEmail(to, name, MONTHS[s.month - 1], s.year, buffer, { supplementary: true, reason: s.reason });
    if (!sent) throw new BadRequestException(`Could not send to ${to}`);
    await this.prisma.supplementaryPayslip.update({ where: { id }, data: { emailSentAt: new Date() } });
    return { sent: true, email: to };
  }

  /** The signed-in employee's paid supplementary slips. */
  async mine(companyId: number, employeeId: number | null) {
    if (!employeeId) return [];
    const rows = await this.prisma.supplementaryPayslip.findMany({
      where: { companyId, employeeId, status: 'PAID' },
      orderBy: [{ year: 'desc' }, { month: 'desc' }, { paidOn: 'desc' }],
      select: { id: true, payslipId: true, month: true, year: true, kind: true, reason: true, lines: true, totalEarnings: true, totalDeductions: true, netPay: true, paidOn: true },
    });
    return rows.map((r) => ({ ...r, kindLabel: SUPPLEMENTARY_KINDS[r.kind] || r.kind }));
  }

  /** Super Admin: a month's supplementary slips as an Excel sheet. */
  async exportXlsx(companyId: number, role: string, month?: number, year?: number) {
    this.assertSuperAdmin(role);
    const rows = await this.list(companyId, role, month, year);
    const ExcelJS = require('exceljs');
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Supplementary payslips');
    ws.columns = [
      { header: 'Employee ID', key: 'code', width: 14 }, { header: 'Name', key: 'name', width: 26 },
      { header: 'Department', key: 'dept', width: 20 }, { header: 'For month', key: 'month', width: 14 },
      { header: 'Type', key: 'kind', width: 26 }, { header: 'Reason', key: 'reason', width: 50 },
      { header: 'Earnings', key: 'earn', width: 12 }, { header: 'Deductions', key: 'ded', width: 12 },
      { header: 'Net paid', key: 'net', width: 12 }, { header: 'Status', key: 'status', width: 10 },
      { header: 'Paid on', key: 'paidOn', width: 14 }, { header: 'Created by', key: 'by', width: 20 },
    ];
    ws.getRow(1).font = { bold: true };
    for (const r of rows as any[]) {
      ws.addRow({
        code: r.employee?.employeeCode || '', name: r.employee ? `${r.employee.firstName} ${r.employee.lastName || ''}`.trim() : `#${r.employeeId}`,
        dept: r.employee?.department?.name || '', month: `${MONTHS[r.month - 1].slice(0, 3)} ${r.year}`, kind: r.kindLabel, reason: r.reason,
        earn: r.totalEarnings, ded: r.totalDeductions, net: r.netPay, status: r.status,
        paidOn: r.paidOn ? new Date(r.paidOn).toISOString().slice(0, 10) : '', by: r.createdByName || '',
      });
    }
    const buffer = Buffer.from(await wb.xlsx.writeBuffer());
    const tag = month && year ? `${year}-${String(month).padStart(2, '0')}` : 'all';
    return { buffer, filename: `supplementary-payslips-${tag}.xlsx` };
  }
}
