import { Injectable, BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { MailService } from '../mail/mail.service';
import { PayrollService } from './payroll.service';
import { isPayrollRole } from '../common/company-roles';

/**
 * Point 12 (29 Nov 2026): draft payslip review + salary queries.
 *
 * HR (any payroll operator) opens a month's drafts for review until a
 * deadline; each employee then sees their own draft, with the days behind any
 * loss of pay, and can ask about a line or a day. HR answers. Finalizing only
 * warns about open queries. Once a slip is finalized or paid, no new queries.
 *
 * Super Admin has everything HR has and overrules it: changes the deadline,
 * reopens a closed review, edits an answer someone else gave, reopens a
 * closed query. HR cannot change what the Super Admin answered.
 */
type Actor = { companyId: number; employeeId: number; role: string };
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

@Injectable()
export class PayrollReviewService {
  constructor(
    private prisma: PrismaService,
    private notifications: NotificationsService,
    private mail: MailService,
    private payroll: PayrollService,
  ) {}

  private isSuper(a: Actor) { return a.role === 'SUPERADMIN'; }
  private assertOperator(a: Actor) {
    if (!isPayrollRole(a.role)) throw new ForbiddenException('Only HR and payroll administrators can do this.');
  }
  private period(month: number, year: number) {
    const m = Number(month), y = Number(year);
    if (!(m >= 1 && m <= 12) || !(y >= 2000 && y <= 2100)) throw new BadRequestException('Pick a valid month and year.');
    return { m, y, label: `${MONTHS[m - 1]} ${y}` };
  }
  isOpen(r: { deadline: Date; closedAt: Date | null } | null) {
    return !!r && !r.closedAt && new Date(r.deadline).getTime() > Date.now();
  }
  private async actorInfo(a: Actor) {
    const e = await this.prisma.employee.findFirst({ where: { id: a.employeeId, companyId: a.companyId }, select: { firstName: true, lastName: true } });
    return { at: new Date().toISOString(), byEmployeeId: a.employeeId, byName: e ? `${e.firstName} ${e.lastName || ''}`.trim() : 'Unknown', role: a.role };
  }
  /** "YYYY-MM-DD" (IST end of that day) or an ISO time → Date in the future. */
  private parseDeadline(v: any): Date {
    const s = String(v || '').trim();
    const d = /^\d{4}-\d{2}-\d{2}$/.test(s) ? new Date(`${s}T23:59:00+05:30`) : new Date(s);
    if (isNaN(d.getTime())) throw new BadRequestException('Pick a deadline date.');
    if (d.getTime() <= Date.now()) throw new BadRequestException('The deadline must be in the future.');
    return d;
  }

  async status(a: Actor, month: number, year: number) {
    const { m, y } = this.period(month, year);
    const review = await this.prisma.payrollReview.findUnique({ where: { companyId_month_year: { companyId: a.companyId, month: m, year: y } } });
    const base = { review, open: this.isOpen(review) };
    if (!isPayrollRole(a.role)) return base;
    const grouped = await this.prisma.payslipQuery.groupBy({ by: ['status'], where: { companyId: a.companyId, month: m, year: y }, _count: { _all: true } });
    const count = (s: string) => grouped.find(g => g.status === s)?._count._all ?? 0;
    return { ...base, queries: { open: count('OPEN'), answered: count('ANSWERED'), closed: count('CLOSED') } };
  }

  /** HR opens the review (or Super Admin reopens one). Notifies everyone with a draft. */
  async open(a: Actor, body: { month: number; year: number; deadline: string }) {
    this.assertOperator(a);
    const { m, y, label } = this.period(body.month, body.year);
    const deadline = this.parseDeadline(body.deadline);
    const existing = await this.prisma.payrollReview.findUnique({ where: { companyId_month_year: { companyId: a.companyId, month: m, year: y } } });
    if (existing && !this.isSuper(a)) {
      throw new ForbiddenException(this.isOpen(existing)
        ? 'The review for this month is already open. Only the Super Admin can change its deadline.'
        : 'The review for this month has already run. Only the Super Admin can reopen it.');
    }
    const drafts = await this.prisma.payslip.findMany({ where: { companyId: a.companyId, month: m, year: y, status: 'DRAFT' }, select: { employeeId: true } });
    if (!drafts.length) throw new BadRequestException(`There are no draft payslips for ${label}. Generate them first.`);
    const who = await this.actorInfo(a);
    const entry = { ...who, action: existing ? 'REOPENED' : 'OPENED', deadline: deadline.toISOString() };
    const review = existing
      ? await this.prisma.payrollReview.update({ where: { id: existing.id }, data: { deadline, closedAt: null, history: [...((existing.history as any[]) || []), entry] } })
      : await this.prisma.payrollReview.create({ data: { companyId: a.companyId, month: m, year: y, deadline, openedById: a.employeeId, history: [entry] } });

    const until = deadline.toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
    const ids = [...new Set(drafts.map(d => d.employeeId))];
    const title = `Your draft salary for ${label} is ready to check`;
    const message = `Please check your draft payslip for ${label} and raise a query on anything that looks wrong before ${until}. After that HR finalizes the payslips.`;
    await this.notifications.notifyEmployees(ids, { companyId: a.companyId, title, message, linkUrl: '/payroll/payslips' });
    // Email in the background so the button returns at once.
    void (async () => {
      const people = await this.prisma.employee.findMany({ where: { id: { in: ids } }, select: { firstName: true, user: { select: { email: true } } } });
      for (const p of people) {
        if (!p.user?.email) continue;
        await this.mail.sendActionEmail(p.user.email, title, title, `Hi ${p.firstName},\n\n${message}`, '/payroll/payslips', 'Check my draft salary');
      }
    })().catch(() => undefined);
    return { review, open: true, notified: ids.length };
  }

  /** Close early (HR or Super Admin) or change the deadline (Super Admin). */
  async update(a: Actor, body: { month: number; year: number; deadline?: string; close?: boolean }) {
    this.assertOperator(a);
    const { m, y } = this.period(body.month, body.year);
    const r = await this.prisma.payrollReview.findUnique({ where: { companyId_month_year: { companyId: a.companyId, month: m, year: y } } });
    if (!r) throw new NotFoundException('No review for this month.');
    const who = await this.actorInfo(a);
    if (body.close) {
      const review = await this.prisma.payrollReview.update({ where: { id: r.id }, data: { closedAt: new Date(), history: [...((r.history as any[]) || []), { ...who, action: 'CLOSED' }] } });
      return { review, open: false };
    }
    if (!this.isSuper(a)) throw new ForbiddenException('Only the Super Admin can change the review deadline.');
    const deadline = this.parseDeadline(body.deadline);
    const review = await this.prisma.payrollReview.update({
      where: { id: r.id },
      data: { deadline, closedAt: null, history: [...((r.history as any[]) || []), { ...who, action: 'DEADLINE_CHANGED', deadline: deadline.toISOString() }] },
    });
    return { review, open: true };
  }

  /** The employee's own drafts that are open for review right now. */
  async myDrafts(a: Actor) {
    const reviews = await this.prisma.payrollReview.findMany({ where: { companyId: a.companyId, closedAt: null, deadline: { gt: new Date() } } });
    const out: any[] = [];
    for (const r of reviews) {
      const slip = await this.prisma.payslip.findFirst({
        where: { companyId: a.companyId, employeeId: a.employeeId, month: r.month, year: r.year, status: 'DRAFT' },
        include: { items: true },
      });
      if (!slip) continue;
      const [days, queries] = await Promise.all([
        this.payroll.draftDayList(a.companyId, a.employeeId, r.month, r.year),
        this.prisma.payslipQuery.findMany({ where: { payslipId: slip.id }, orderBy: { createdAt: 'desc' } }),
      ]);
      out.push({ review: { month: r.month, year: r.year, deadline: r.deadline }, payslip: slip, days, queries });
    }
    return out;
  }

  async raise(a: Actor, body: { payslipId: number; lineRef: string; lineLabel: string; message: string }) {
    const msg = String(body.message || '').trim();
    if (!msg) throw new BadRequestException('Write your question.');
    if (msg.length > 1000) throw new BadRequestException('Keep the question under 1000 characters.');
    const slip = await this.prisma.payslip.findFirst({ where: { id: Number(body.payslipId), companyId: a.companyId, employeeId: a.employeeId } });
    if (!slip) throw new NotFoundException('Payslip not found.');
    if (slip.status !== 'DRAFT') throw new BadRequestException('This payslip is finalized. Queries are closed.');
    const r = await this.prisma.payrollReview.findUnique({ where: { companyId_month_year: { companyId: a.companyId, month: slip.month, year: slip.year } } });
    if (!this.isOpen(r)) throw new BadRequestException('The review for this month is closed.');
    const ref = String(body.lineRef || 'GENERAL').slice(0, 200);
    const who = await this.actorInfo(a);
    const q = await this.prisma.payslipQuery.create({
      data: {
        companyId: a.companyId, payslipId: slip.id, employeeId: a.employeeId, month: slip.month, year: slip.year,
        lineRef: /^(LINE:|DAY:|GENERAL$)/.test(ref) ? ref : 'GENERAL', lineLabel: String(body.lineLabel || 'General').slice(0, 200), message: msg,
        history: [{ ...who, action: 'RAISED' }],
      },
    });
    const ops = await this.prisma.employee.findMany({
      where: { companyId: a.companyId, user: { role: { in: ['HR', 'SUPERADMIN'] }, status: { not: 'SUSPENDED' } } }, select: { id: true },
    });
    await this.notifications.notifyEmployees(ops.map(o => o.id), {
      companyId: a.companyId, excludeEmployeeId: a.employeeId,
      title: `Salary query from ${who.byName}`, message: `${q.lineLabel}: ${msg.slice(0, 140)}`,
      linkUrl: "/payroll/processing",
    });
    return q;
  }

  async list(a: Actor, month: number, year: number) {
    this.assertOperator(a);
    const { m, y } = this.period(month, year);
    const rows = await this.prisma.payslipQuery.findMany({ where: { companyId: a.companyId, month: m, year: y }, orderBy: [{ status: 'desc' }, { createdAt: 'desc' }] });
    const emps = await this.prisma.employee.findMany({ where: { id: { in: [...new Set(rows.map(r => r.employeeId))] } }, select: { id: true, firstName: true, lastName: true, employeeCode: true } });
    const byId = new Map(emps.map(e => [e.id, e]));
    return rows.map(r => ({ ...r, employee: byId.get(r.employeeId) || null }));
  }

  async answer(a: Actor, id: number, body: { answer?: string; status?: string }) {
    this.assertOperator(a);
    const q = await this.prisma.payslipQuery.findFirst({ where: { id: Number(id), companyId: a.companyId } });
    if (!q) throw new NotFoundException('Query not found.');
    const sup = this.isSuper(a);
    if (!sup && q.answeredByRole === 'SUPERADMIN') throw new ForbiddenException('The Super Admin answered this query. Only the Super Admin can change it.');
    if (!sup && q.status === 'CLOSED') throw new ForbiddenException('This query is closed. Only the Super Admin can reopen it.');
    const status = body.status ? String(body.status).toUpperCase() : null;
    if (status && !['OPEN', 'ANSWERED', 'CLOSED'].includes(status)) throw new BadRequestException('Unknown status.');
    if (status === 'OPEN' && !sup) throw new ForbiddenException('Only the Super Admin can reopen a query.');
    const text = body.answer !== undefined ? String(body.answer).trim() : null;
    if (text !== null && !text) throw new BadRequestException('Write an answer.');
    if (text === null && !status) throw new BadRequestException('Nothing to change.');
    const who = await this.actorInfo(a);
    const changesOther = !!q.answer && q.answeredById !== a.employeeId && text !== null;
    const data: any = {
      status: status || (text !== null ? 'ANSWERED' : q.status),
      history: [...((q.history as any[]) || []), { ...who, action: changesOther ? 'ANSWER_OVERRIDDEN' : text !== null ? 'ANSWERED' : `STATUS_${status}`, ...(text !== null ? { answer: text } : {}), ...(status ? { status } : {}) }],
    };
    if (text !== null) Object.assign(data, { answer: text, answeredById: a.employeeId, answeredByName: who.byName, answeredByRole: a.role, answeredAt: new Date() });
    const saved = await this.prisma.payslipQuery.update({ where: { id: q.id }, data });
    if (text !== null || status === 'CLOSED') {
      await this.notifications.notifyEmployees([q.employeeId], {
        companyId: a.companyId, excludeEmployeeId: a.employeeId,
        title: changesOther ? 'Your salary query answer was updated' : 'Your salary query was answered',
        message: `${q.lineLabel}: ${(text || 'Closed').slice(0, 140)}`, linkUrl: '/payroll/payslips',
      });
    }
    return saved;
  }
}
