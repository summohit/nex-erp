import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { forgetAccountStatus } from '../auth/auth.guard';

/**
 * Account freeze (10 Dec 2026, approved): the Super Admin blocks a person's
 * login between a start and an end date. The account stays Active, nothing is
 * logged out, and login works again after the end date or when the freeze is
 * ended early. Every freeze is kept as history.
 */
@Injectable()
export class AccountFreezeService {
  constructor(private prisma: PrismaService) {}

  private assertSuper(role: string) {
    if (role !== 'SUPERADMIN') throw new ForbiddenException('Only the Super Admin can freeze accounts.');
  }

  /** IST calendar day → the UTC instant it starts / ends. */
  private dayStart(iso: string) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(iso || '')) throw new BadRequestException('Dates must be YYYY-MM-DD.');
    return new Date(`${iso}T00:00:00+05:30`);
  }
  private dayEnd(iso: string) {
    return new Date(this.dayStart(iso).getTime() + 86400000 - 1);
  }

  private async actorName(userId: number) {
    const u = await this.prisma.user.findUnique({ where: { id: userId }, select: { email: true, employee: { select: { firstName: true, lastName: true } } } });
    return u?.employee ? [u.employee.firstName, u.employee.lastName].filter(Boolean).join(' ') : u?.email || null;
  }

  /** The freeze in force for a user right now, if any (used by login). */
  async activeFreeze(userId: number, at = new Date()) {
    return this.prisma.accountFreeze.findFirst({
      where: { userId, endedEarlyAt: null, startDate: { lte: at }, endDate: { gte: at } },
      orderBy: { endDate: 'desc' },
    });
  }

  async list(companyId: number, role: string, employeeId?: number) {
    this.assertSuper(role);
    const rows = await this.prisma.accountFreeze.findMany({
      where: { companyId, ...(employeeId ? { employeeId } : {}) },
      orderBy: { createdAt: 'desc' },
      take: 300,
    });
    const emps = await this.prisma.employee.findMany({
      where: { id: { in: [...new Set(rows.map((r) => r.employeeId))] } },
      select: { id: true, firstName: true, lastName: true, employeeCode: true, avatarUrl: true },
    });
    const by = new Map(emps.map((e) => [e.id, e]));
    const now = Date.now();
    return rows.map((r) => {
      const e = by.get(r.employeeId);
      const state = r.endedEarlyAt ? 'ENDED_EARLY' : now < r.startDate.getTime() ? 'SCHEDULED' : now > r.endDate.getTime() ? 'ENDED' : 'ACTIVE';
      return { ...r, state, employeeName: e ? [e.firstName, e.lastName].filter(Boolean).join(' ') : null, employeeCode: e?.employeeCode ?? null, avatarUrl: e?.avatarUrl ?? null };
    });
  }

  async freeze(companyId: number, role: string, actorUserId: number, body: { employeeId: number; startDate: string; endDate: string; reason: string }) {
    this.assertSuper(role);
    const reason = String(body.reason || '').trim();
    if (!reason) throw new BadRequestException('Give a reason for the freeze.');
    const start = this.dayStart(body.startDate);
    const end = this.dayEnd(body.endDate);
    if (end.getTime() < start.getTime()) throw new BadRequestException('The end date cannot be before the start date.');
    if (end.getTime() < Date.now()) throw new BadRequestException('The end date is already over.');
    const emp = await this.prisma.employee.findFirst({ where: { id: Number(body.employeeId), companyId }, select: { id: true, userId: true, firstName: true, user: { select: { role: true } } } });
    if (!emp?.userId) throw new NotFoundException('Employee not found, or they have no login.');
    if (emp.userId === actorUserId) throw new BadRequestException('You cannot freeze your own account.');
    if (emp.user?.role === 'SUPERADMIN') throw new BadRequestException('A Super Admin account cannot be frozen.');
    const overlap = await this.prisma.accountFreeze.findFirst({
      where: { userId: emp.userId, endedEarlyAt: null, startDate: { lte: end }, endDate: { gte: start } },
    });
    if (overlap) throw new BadRequestException('This person already has a freeze in these dates. End it first or choose other dates.');
    forgetAccountStatus(emp.userId);
    return this.prisma.accountFreeze.create({
      data: {
        companyId, employeeId: emp.id, userId: emp.userId, startDate: start, endDate: end, reason,
        frozenById: actorUserId, frozenByName: await this.actorName(actorUserId),
      },
    });
  }

  async endEarly(companyId: number, role: string, actorUserId: number, id: number) {
    this.assertSuper(role);
    const f = await this.prisma.accountFreeze.findFirst({ where: { id, companyId } });
    if (!f) throw new NotFoundException('Freeze not found');
    if (f.endedEarlyAt) throw new BadRequestException('This freeze has already been ended.');
    if (f.endDate.getTime() < Date.now()) throw new BadRequestException('This freeze is already over.');
    forgetAccountStatus(f.userId);
    return this.prisma.accountFreeze.update({
      where: { id },
      data: { endedEarlyAt: new Date(), endedEarlyById: actorUserId, endedEarlyByName: await this.actorName(actorUserId) },
    });
  }
}
