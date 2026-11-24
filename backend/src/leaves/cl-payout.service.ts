import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { istDateKey } from '../common/timezone.util';
import { clPayoutByRequest, clSlKind } from './cl-sl-policy';

type Viewer = { companyId: number; role: string; userId: number; employeeId?: number | null };

/**
 * #23 (23 Nov 2026): year-end Casual Leave payout, by request.
 *
 * - In December an employee asks to be paid for their unused CL of that year.
 * - Only HR decides (Super Admin may too).
 * - Payroll pays it on the next month's payslip: monthly gross ÷ working days
 *   × days, never more than the CL still unused at that time.
 */
@Injectable()
export class ClPayoutService {
  constructor(private prisma: PrismaService, private notifications: NotificationsService) {}

  private isDecider(role?: string | null) {
    const r = String(role || '').toUpperCase();
    return r === 'HR' || r === 'SUPERADMIN' || r === 'SUPER_ADMIN';
  }

  private nowIst() {
    const k = istDateKey(new Date());
    return { year: k.getUTCFullYear(), month: k.getUTCMonth() + 1 };
  }

  private async clType(companyId: number) {
    const types = await this.prisma.leaveType.findMany({ where: { companyId }, select: { id: true, name: true } });
    return types.find((t) => clSlKind(t.name) === 'CL') || null;
  }

  /** Last payslip's gross ÷ that month's weekdays — an estimate only. */
  private async estimateRate(employeeId: number) {
    const slip = await this.prisma.payslip.findFirst({ where: { employeeId }, orderBy: [{ year: 'desc' }, { month: 'desc' }], select: { totalEarnings: true, month: true, year: true } });
    if (!slip || !slip.totalEarnings) return 0;
    const days = new Date(Date.UTC(slip.year, slip.month, 0)).getUTCDate();
    let working = 0;
    for (let d = 1; d <= days; d++) { const wd = new Date(Date.UTC(slip.year, slip.month - 1, d)).getUTCDay(); if (wd !== 0) working++; }
    return working ? Math.round((slip.totalEarnings / working) * 100) / 100 : 0;
  }

  /** The signed-in employee: CL left this year, whether they can ask, their requests. */
  async mine(v: Viewer) {
    if (!v.employeeId || !clPayoutByRequest(v.companyId)) return { enabled: false, window: false, year: null, clLeft: 0, requests: [] };
    const { year, month } = this.nowIst();
    const type = await this.clType(v.companyId);
    const bal = type ? await this.prisma.leaveBalance.findFirst({ where: { employeeId: v.employeeId, leaveTypeId: type.id, year } }) : null;
    const clLeft = bal ? Math.max(0, Number(bal.allocated) - Number(bal.used)) : 0;
    const requests = await this.prisma.leaveEncashmentRequest.findMany({ where: { employeeId: v.employeeId }, orderBy: { createdAt: 'desc' }, take: 10 });
    const open = requests.some((r) => r.year === year && ['PENDING', 'APPROVED', 'PAID'].includes(r.status));
    const rate = await this.estimateRate(v.employeeId);
    return { enabled: true, window: month === 12, year, clLeft, canRequest: month === 12 && clLeft > 0 && !open, estRatePerDay: rate, leaveType: type?.name ?? 'Casual Leave', requests };
  }

  async request(v: Viewer, body: { days?: number; note?: string }) {
    if (!v.employeeId) throw new ForbiddenException('Only employees can request a leave payout');
    if (!clPayoutByRequest(v.companyId)) throw new BadRequestException('Leave payout requests are not used in this company');
    const { year, month } = this.nowIst();
    if (month !== 12) throw new BadRequestException('CL payout can be requested in December only.');
    const type = await this.clType(v.companyId);
    if (!type) throw new BadRequestException('No Casual Leave type is set up.');
    const bal = await this.prisma.leaveBalance.findFirst({ where: { employeeId: v.employeeId, leaveTypeId: type.id, year } });
    const left = bal ? Math.max(0, Number(bal.allocated) - Number(bal.used)) : 0;
    if (left <= 0) throw new BadRequestException('You have no Casual Leave left to be paid for.');
    const days = body?.days == null ? left : Number(body.days);
    if (!(days > 0) || Math.round(days * 2) !== days * 2) throw new BadRequestException('Days must be in steps of 0.5.');
    if (days > left) throw new BadRequestException(`You have only ${left} CL left.`);
    const open = await this.prisma.leaveEncashmentRequest.findFirst({ where: { employeeId: v.employeeId, year, status: { in: ['PENDING', 'APPROVED', 'PAID'] } } });
    if (open) throw new BadRequestException('You already have a CL payout request for this year.');
    const rate = await this.estimateRate(v.employeeId);
    const row = await this.prisma.leaveEncashmentRequest.create({
      data: {
        companyId: v.companyId, employeeId: v.employeeId, leaveTypeId: type.id, year, days,
        estRatePerDay: rate, estAmount: Math.round(rate * days * 100) / 100,
        payMonth: 1, payYear: year + 1, note: String(body?.note || '').trim().slice(0, 500) || null,
      },
    });
    // Tell HR.
    try {
      const emp = await this.prisma.employee.findUnique({ where: { id: v.employeeId }, select: { firstName: true, lastName: true } });
      const hr = await this.prisma.user.findMany({ where: { companyId: v.companyId, role: 'HR', status: { notIn: ['SUSPENDED', 'INACTIVE', 'BLOCKED'] } }, select: { id: true } });
      for (const u of hr) {
        await this.notifications.createNotification(u.id, 'CL payout request',
          `${emp?.firstName ?? ''} ${emp?.lastName ?? ''}`.trim() + ` asked to be paid for ${days} day(s) of unused CL (${year}).`, 'GENERAL', '/attendance/leaves?tab=cl-payout', v.companyId);
      }
    } catch { /* request stands */ }
    return row;
  }

  async cancel(v: Viewer, id: number) {
    const r = await this.prisma.leaveEncashmentRequest.findFirst({ where: { id, companyId: v.companyId } });
    if (!r) throw new NotFoundException('Request not found');
    if (r.employeeId !== v.employeeId) throw new ForbiddenException('You can cancel only your own request');
    if (r.status !== 'PENDING') throw new BadRequestException('Only a pending request can be cancelled');
    return this.prisma.leaveEncashmentRequest.update({ where: { id }, data: { status: 'CANCELLED' } });
  }

  /** HR list with employee names. */
  async list(v: Viewer, filters: { status?: string; year?: number }) {
    if (!this.isDecider(v.role)) throw new ForbiddenException('Only HR can see CL payout requests');
    const rows = await this.prisma.leaveEncashmentRequest.findMany({
      where: { companyId: v.companyId, ...(filters.status ? { status: filters.status } : {}), ...(filters.year ? { year: filters.year } : {}) },
      orderBy: { createdAt: 'desc' },
    });
    const emps = await this.prisma.employee.findMany({
      where: { id: { in: [...new Set(rows.map((r) => r.employeeId))] } },
      select: { id: true, firstName: true, lastName: true, employeeCode: true, avatarUrl: true, department: { select: { name: true } } },
    });
    const deciders = await this.prisma.user.findMany({
      where: { id: { in: [...new Set(rows.map((r) => r.decidedById).filter((x): x is number => x != null))] } },
      select: { id: true, email: true, employee: { select: { firstName: true, lastName: true } } },
    });
    const empById = new Map(emps.map((e) => [e.id, e]));
    const decName = new Map(deciders.map((d: any) => [d.id, d.employee ? `${d.employee.firstName} ${d.employee.lastName ?? ''}`.trim() : d.email]));
    return rows.map((r) => ({ ...r, employee: empById.get(r.employeeId) ?? null, decidedByName: r.decidedById ? decName.get(r.decidedById) ?? null : null }));
  }

  async decide(v: Viewer, id: number, body: { action?: 'APPROVE' | 'REJECT'; note?: string }) {
    if (!this.isDecider(v.role)) throw new ForbiddenException('Only HR approves CL payouts');
    const r = await this.prisma.leaveEncashmentRequest.findFirst({ where: { id, companyId: v.companyId } });
    if (!r) throw new NotFoundException('Request not found');
    if (r.status !== 'PENDING') throw new BadRequestException('This request is already decided');
    const action = body?.action;
    if (action !== 'APPROVE' && action !== 'REJECT') throw new BadRequestException('Choose approve or reject');
    const note = String(body?.note || '').trim().slice(0, 500) || null;
    if (action === 'REJECT' && !note) throw new BadRequestException('Give a reason for rejecting.');
    const upd = await this.prisma.leaveEncashmentRequest.update({
      where: { id },
      data: { status: action === 'APPROVE' ? 'APPROVED' : 'REJECTED', decidedById: v.userId, decidedAt: new Date(), decisionNote: note },
    });
    try {
      const emp = await this.prisma.employee.findUnique({ where: { id: r.employeeId }, select: { userId: true } });
      if (emp?.userId) {
        const monthName = new Date(Date.UTC(r.payYear, r.payMonth - 1, 1)).toLocaleString('en-IN', { month: 'long', timeZone: 'UTC' });
        await this.notifications.createNotification(emp.userId,
          action === 'APPROVE' ? 'CL payout approved' : 'CL payout rejected',
          action === 'APPROVE'
            ? `Your payout for ${r.days} day(s) of CL (${r.year}) is approved and will be paid with your ${monthName} ${r.payYear} salary.`
            : `Your CL payout request was rejected. ${note}`,
          'GENERAL', '/attendance/leaves', v.companyId);
      }
    } catch { /* decision stands */ }
    return upd;
  }
}
