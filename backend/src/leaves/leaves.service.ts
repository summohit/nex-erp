import { countWorkingDays } from '../common/working-days';
import { isLeaveHalfOn, leaveDayParts } from '../common/leave-half';
import { compOffUsedDays } from '../common/comp-off-used';
import { Injectable, BadRequestException, ForbiddenException, NotFoundException, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { FieldVisitActivationService } from '../field-visits/requests/field-visit-activation.service';
import { ApprovalsService } from '../approvals/approvals.service';
import { APPROVAL_WORKFLOW } from '../approvals/approval-workflows';
import { isHrAdmin, isSuperAdmin } from '../common/company-roles';
import { istDateKey, istTimeInstant } from '../common/timezone.util';

/** One employee's figures for a single leave type in the quota report. */
export interface QuotaCell {
  allocated: number;
  used: number;
  remaining: number;
  /** Of the remaining days, how many were paid out when the year closed. */
  encashed: number;
}

export interface QuotaRow {
  employee: {
    id: number;
    name: string;
    employeeCode: string | null;
    avatarUrl: string | null;
    designation: string | null;
    department: string | null;
    isActive: boolean;
  };
  byType: Record<number, QuotaCell>;
  totals: QuotaCell;
  /** No balance row exists at all — distinct from a zero balance, and fixable. */
  hasNoBalances: boolean;
}

export interface QuotaReport {
  year: number;
  leaveTypes: {
    id: number; name: string; isPaid: boolean;
    encashable: boolean; encashmentLimit: number;
  }[];
  rows: QuotaRow[];
  /** 'SELF' when the caller may only see their own figures. */
  scope: 'ALL' | 'SELF';
  /**
   * True once the year's closing payslip has bought back its unused days.
   * Until then the remaining figures are days still there to take; afterwards
   * they are days already paid for, which is a different thing to read.
   */
  encashmentSettled: boolean;
}

import { isNoPaidLeaveWorker, NO_PAID_LEAVE_MESSAGE } from './no-paid-leave';
@Injectable()
export class LeavesService {
  private readonly logger = new Logger(LeavesService.name);

  constructor(
    private prisma: PrismaService,
    private notificationsService: NotificationsService,
    private fieldVisits: FieldVisitActivationService,
    private approvals: ApprovalsService
  ) {}

  static readonly BALANCE_EDITORS = ['SUPERADMIN', 'ADMIN', 'HR'];

  /**
   * Set one person's allocation for one leave type (19 Nov 2026: role check
   * added; "Cannot edit" lock respected). `bulk` = part of an All Employees
   * run: locked balances are skipped silently instead of refused.
   */
  async assignLeaveBalance(
    data: { employeeId: number, leaveTypeId: number, allocated: number, year: number, locked?: boolean, bulk?: boolean },
    actor?: { role?: string; companyId?: number },
  ) {
    const role = actor?.role ?? '';
    if (!LeavesService.BALANCE_EDITORS.includes(role)) throw new ForbiddenException('Only HR or the Super Admin can assign leave balances.');
    const allocated = Number(data.allocated);
    if (!Number.isFinite(allocated) || allocated < 0 || allocated > 365) throw new BadRequestException('Days must be between 0 and 365.');
    if (actor?.companyId) {
      const emp = await this.prisma.employee.findFirst({ where: { id: Number(data.employeeId), companyId: actor.companyId }, select: { id: true } });
      if (!emp) throw new ForbiddenException('Employee not found in your company');
    }
    // #27: no paid leave days for trainees / interns (a 0 is still allowed, to clear one).
    if (allocated > 0) {
      const [who, lt] = await Promise.all([
        this.prisma.employee.findUnique({ where: { id: Number(data.employeeId) }, select: { employmentCategory: true, employeeCode: true } }),
        this.prisma.leaveType.findUnique({ where: { id: Number(data.leaveTypeId) }, select: { isPaid: true, isCompOff: true } }),
      ]);
      if (lt?.isPaid && !lt.isCompOff && isNoPaidLeaveWorker(who)) {
        if (data.bulk) return { skipped: true, reason: 'trainee' };
        throw new BadRequestException(NO_PAID_LEAVE_MESSAGE);
      }
    }
    const key = { employeeId_leaveTypeId_year: { employeeId: Number(data.employeeId), leaveTypeId: Number(data.leaveTypeId), year: Number(data.year) } };
    const existing = await this.prisma.leaveBalance.findUnique({ where: key, select: { id: true, locked: true, allocated: true } });
    const isSuper = role === 'SUPERADMIN';
    if (existing?.locked && !isSuper) {
      if (data.bulk) return { skipped: true, reason: 'locked' };
      throw new ForbiddenException('This balance is locked ("Cannot edit"). Only the Super Admin can change it.');
    }
    // Only the Super Admin sets or clears the lock.
    const lockChange = isSuper && typeof data.locked === 'boolean' ? { locked: data.locked } : {};
    return this.prisma.leaveBalance.upsert({
      where: key,
      update: { allocated, ...lockChange },
      create: { employeeId: Number(data.employeeId), leaveTypeId: Number(data.leaveTypeId), allocated, year: Number(data.year), ...lockChange },
    });
  }

  /** Every leave type with this person's balance for the year — for the Individual assign table. */
  async getEmployeeQuotaGrid(companyId: number, role: string, employeeId: number, year: number) {
    if (!LeavesService.BALANCE_EDITORS.includes(role)) throw new ForbiddenException('Only HR or the Super Admin can see this.');
    const emp = await this.prisma.employee.findFirst({ where: { id: employeeId, companyId }, select: { id: true } });
    if (!emp) throw new ForbiddenException('Employee not found');
    const [types, balances] = await Promise.all([
      this.prisma.leaveType.findMany({ where: { companyId }, orderBy: { name: 'asc' }, select: { id: true, name: true, isPaid: true, defaultDays: true } }),
      this.prisma.leaveBalance.findMany({ where: { employeeId, year }, select: { leaveTypeId: true, allocated: true, used: true, locked: true } }),
    ]);
    const by = new Map(balances.map((b) => [b.leaveTypeId, b]));
    return types.map((t) => ({
      leaveTypeId: t.id, name: t.name, isPaid: t.isPaid, defaultDays: t.defaultDays,
      allocated: by.get(t.id)?.allocated ?? 0, used: by.get(t.id)?.used ?? 0, locked: by.get(t.id)?.locked ?? false, exists: by.has(t.id),
    }));
  }

  /**
   * Replace the stored comp-off `used` with the days the approved, non-deleted
   * requests actually took. Other leave types keep their counter: only
   * comp-off has the request-per-day history the screens reconcile against.
   */
  private async withCompOffUsed<T extends { employeeId: number; leaveTypeId: number; used: number }>(
    companyId: number, year: number, balances: T[],
  ): Promise<T[]> {
    if (!balances.length) return balances;
    const used = await compOffUsedDays(this.prisma as any, companyId, year, balances);
    if (!used.size) return balances;
    return balances.map((b) => {
      const days = used.get(`${b.employeeId}:${b.leaveTypeId}`);
      return days == null ? b : { ...b, used: days };
    });
  }

  async getMyBalances(userId: number, year: number) {
    const employee = await this.prisma.employee.findUnique({ where: { userId } });
    if (!employee) throw new BadRequestException('Employee not found');
    
    const balances = await this.prisma.leaveBalance.findMany({
      where: { employeeId: employee.id, year },
      include: { leaveType: true }
    });
    let out: any[] = await this.withCompOffUsed(employee.companyId, year, balances);
    // 12 Dec 2026: pending requests count against the balance, so the form shows them.
    const pend = await this.prisma.leaveRequest.findMany({ where: { employeeId: employee.id, status: 'PENDING', deletedAt: null,
      startDate: { gte: new Date(Date.UTC(year, 0, 1)), lt: new Date(Date.UTC(year + 1, 0, 1)) } } });
    if (pend.length) {
      const emp = await this.prisma.employee.findUnique({ where: { id: employee.id }, include: { branch: true, shift: { select: { workingDays: true } } } });
      const byType = new Map<number, number>();
      for (const r of pend) {
        const a = new Date(r.startDate), b = new Date(r.endDate);
        const d = await this.calculateWorkingDays(a, b, emp as any, r.isHalfDay, await this.getHolidayDates(employee.companyId, a, b), r as any);
        byType.set(r.leaveTypeId, (byType.get(r.leaveTypeId) || 0) + d);
      }
      out = out.map((b: any) => ({ ...b, pending: byType.get(b.leaveTypeId) || 0 }));
    }
    // 10 Dec 2026: resignation accepted: paid leave shows 0 left (allocated = used).
    const accepted = await this.prisma.resignation.findFirst({ where: { employeeId: employee.id, status: 'APPROVED' }, select: { id: true } });
    if (!accepted) return out;
    return out.map((b: any) => (b.leaveType?.isPaid && !b.leaveType?.isCompOff ? { ...b, allocated: Math.min(b.allocated, b.used), resignationAccepted: true } : b));
  }

  /** Active people only (#37): not suspended, not separated, not the company account. */
  static ACTIVE_PERSON = {
    isCompanyAccount: false,
    offboardingStatus: { not: 'SEPARATED' },
    user: { status: { not: 'SUSPENDED' } },
  } as const;

  async getAllBalances(companyId: number, year: number, employeeId?: number, limit = 200) {
    const balances = await this.prisma.leaveBalance.findMany({
      where: {
        // #37 (20 Nov 2026): the company-wide list shows active people only —
        // no suspended / separated accounts and no company account (info@).
        employee: employeeId ? { companyId } : { companyId, ...LeavesService.ACTIVE_PERSON },
        year,
        ...(employeeId ? { employeeId } : {})
      },
      include: { 
        employee: { 
          select: { 
            id: true, 
            firstName: true, 
            lastName: true,
            avatarUrl: true,
            employeeCode: true,
            department: { select: { id: true, name: true } },
            designation: { select: { id: true, name: true } },
          } 
        },
        // Only what the balances screen reads: the full LeaveType repeated on
        // every row is the bulk of this payload.
        leaveType: { select: { id: true, name: true, isPaid: true, allowHalfDay: true } }
      },
      orderBy: { employeeId: 'asc' },
      // `limit` counted balance ROWS, so 200 rows at 8 leave types each showed
      // only the first 25 employees. The company-wide list is one row per
      // employee per type for a single year — return all of it.
      ...(employeeId ? { take: limit } : {}),
    });
    return this.withCompOffUsed(companyId, year, balances);
  }

  /**
   * The leave quota report: one row per employee, per leave type, for a year.
   *
   * Deliberately not built on getAllBalances, which returns the whole LeaveType
   * on every row — 91 employees x 13 types is 1,183 copies of the same handful
   * of type records, and this company has already been throttled once for
   * egress. The types are sent once, and each row carries ids.
   *
   * Employees with no balance row still appear, as zeros. A quota report that
   * silently omits people is worse than one that shows a gap, because the gap
   * is the thing worth acting on.
   */
  private emptyQuotaReport(year: number): QuotaReport {
    return { year, leaveTypes: [], rows: [], scope: 'SELF', encashmentSettled: false };
  }

  async getQuotaReport(
    companyId: number,
    actor: { sub: number; role?: string },
    year: number,
    employeeId?: number,
  ): Promise<QuotaReport> {
    const isAdminOrHr = ['SUPERADMIN', 'ADMIN', 'HR'].includes(actor.role ?? '');

    // Everyone else sees only themselves, whatever they ask for — the filter is
    // a convenience for admins, never the thing that enforces privacy.
    let scopeEmployeeId = employeeId;
    if (!isAdminOrHr) {
      const me = await this.prisma.employee.findUnique({
        where: { userId: actor.sub },
        select: { id: true },
      });
      if (!me) return this.emptyQuotaReport(year);
      // 17 Nov 2026: a manager may read a direct report's quota (profile Leaves Quota tab).
      const reportee = employeeId && employeeId !== me.id
        ? await this.prisma.employee.findFirst({ where: { id: employeeId, companyId, managerId: me.id }, select: { id: true } })
        : null;
      scopeEmployeeId = reportee ? reportee.id : me.id;
    }

    const [leaveTypes, employees, balances, encashments] = await Promise.all([
      this.prisma.leaveType.findMany({
        where: { companyId },
        select: { id: true, name: true, isPaid: true, encashable: true, encashmentLimit: true },
        orderBy: { name: 'asc' },
      }),
      this.prisma.employee.findMany({
        where: { companyId, ...(scopeEmployeeId ? { id: scopeEmployeeId } : LeavesService.ACTIVE_PERSON) },
        select: {
          id: true, firstName: true, lastName: true, employeeCode: true, avatarUrl: true,
          designation: { select: { name: true } },
          department: { select: { name: true } },
          user: { select: { status: true } },
        },
        orderBy: [{ firstName: 'asc' }, { lastName: 'asc' }],
      }),
      this.prisma.leaveBalance.findMany({
        where: {
          year,
          employee: { companyId, ...(scopeEmployeeId ? { id: scopeEmployeeId } : {}) },
        },
        select: {
          employeeId: true, leaveTypeId: true,
          allocated: true, used: true,
        },
      }),
      // What the year's closing payslip actually paid out. Fetched separately
      // rather than through the balance rows, which are left untouched by
      // encashment on purpose — `used` has to keep meaning days taken.
      this.prisma.leaveEncashment.findMany({
        where: {
          year,
          employee: { companyId, ...(scopeEmployeeId ? { id: scopeEmployeeId } : {}) },
        },
        select: { employeeId: true, leaveTypeId: true, days: true },
      }),
    ]);

    const byEmployee = new Map<number, typeof balances>();
    for (const b of balances) {
      const list = byEmployee.get(b.employeeId) ?? [];
      list.push(b);
      byEmployee.set(b.employeeId, list);
    }

    // Comp-off is counted from its approved, non-deleted requests, the same
    // way the history and the balance screens count it.
    const compOffUsed = await compOffUsedDays(this.prisma as any, companyId, year, balances);

    const encashedDays = new Map<string, number>();
    for (const e of encashments) {
      encashedDays.set(`${e.employeeId}:${e.leaveTypeId}`, e.days);
    }

    const rows = employees.map((emp) => {
      const mine = byEmployee.get(emp.id) ?? [];
      const byType: Record<number, QuotaCell> = {};

      let allocated = 0, used = 0, encashed = 0;
      for (const type of leaveTypes) {
        const b = mine.find((x) => x.leaveTypeId === type.id);
        const a = b?.allocated ?? 0;
        const u = compOffUsed.get(`${emp.id}:${type.id}`) ?? b?.used ?? 0;
        const e = encashedDays.get(`${emp.id}:${type.id}`) ?? 0;
        byType[type.id] = { allocated: a, used: u, remaining: a - u, encashed: e };
        // Unpaid leave (LOP) is shown per type but never counts toward the
        // paid balance: a day taken without pay must not reduce paid days.
        if (!type.isPaid) continue;
        allocated += a; used += u; encashed += e;
      }

      return {
        employee: {
          id: emp.id,
          name: `${emp.firstName} ${emp.lastName}`.trim(),
          employeeCode: emp.employeeCode,
          avatarUrl: emp.avatarUrl,
          designation: emp.designation?.name ?? null,
          department: emp.department?.name ?? null,
          isActive: emp.user?.status !== 'SUSPENDED',
        },
        byType,
        totals: { allocated, used, remaining: allocated - used, encashed },
        // No balance row at all is a different problem from a zero balance, and
        // it is the one somebody has to fix.
        hasNoBalances: mine.length === 0,
      };
    });

    // Deactivated staff stay visible — their history matters — but sink to the
    // bottom, matching the shift roster.
    rows.sort((a, b) => Number(a.employee.isActive === false) - Number(b.employee.isActive === false));

    return {
      year,
      leaveTypes,
      rows,
      scope: isAdminOrHr ? ('ALL' as const) : ('SELF' as const),
      encashmentSettled: encashments.length > 0,
    };
  }

  async requestLeave(userId: number, data: { leaveTypeId: number, startDate: string, endDate: string, reason?: string, attachmentUrl?: string, isHalfDay?: boolean, halfDayPeriod?: string, startHalf?: string | null, endHalf?: string | null, dayParts?: Record<string, string> | null, overBalanceReason?: string }) {
    const employee = await this.prisma.employee.findUnique({ 
      where: { userId },
      include: { user: true, branch: true, shift: { select: { workingDays: true } }, manager: { include: { user: true } } }
    });
    if (!employee) throw new BadRequestException('Employee not found');
    return this.createLeaveRequestFor(employee, data);
  }

  /**
   * The body of a leave request, once we know whose it is (§Att9).
   *
   * Split out of `requestLeave` rather than copied, because everything here —
   * the half-day rules, the overlap check, the working-day count, the field
   * visit conflicts — has to apply identically whether somebody applied for
   * themselves or an administrator did it for them. A second implementation
   * would be a second set of rules the day either one is edited.
   *
   * `onBehalf` relaxes exactly two things, and only those two. See where each
   * is used for why.
   */
  private async createLeaveRequestFor(
    employee: any,
    data: { leaveTypeId: number, startDate: string, endDate: string, reason?: string, attachmentUrl?: string, isHalfDay?: boolean, halfDayPeriod?: string, startHalf?: string | null, endHalf?: string | null, dayParts?: Record<string, string> | null, overBalanceReason?: string },
    onBehalf?: { raisedByUserId: number },
  ) {
    const startDate = new Date(data.startDate);
    const endDate = new Date(data.endDate);

    // Work From Home is asked for as a WFH request now (19 Oct 2026), with its
    // own approvals and monthly limit; the old leave type is history only.
    const chosenType = await this.prisma.leaveType?.findFirst?.({
      where: { id: data.leaveTypeId, companyId: employee.companyId }, select: { name: true, isPaid: true, isCompOff: true },
    });
    if (chosenType && /work\s*from\s*home|wfh|remote/i.test(chosenType.name)) {
      throw new BadRequestException('Work From Home is now a separate request: use "Request WFH" instead of leave.');
    }
    // #27 (2 Dec 2026): trainees and interns take Loss of Pay only (comp-off still allowed).
    if (chosenType?.isPaid && !chosenType.isCompOff && isNoPaidLeaveWorker(employee)) {
      throw new BadRequestException(NO_PAID_LEAVE_MESSAGE);
    }
    // 10 Dec 2026: once a resignation is accepted the leave balance is 0, so
    // leave is Loss of Pay only (comp-off still allowed, as for trainees).
    if (chosenType?.isPaid && !chosenType.isCompOff) {
      const accepted = await this.prisma.resignation.findFirst({ where: { employeeId: employee.id, status: 'APPROVED' }, select: { id: true } });
      if (accepted) throw new BadRequestException('Your resignation is accepted, so your leave balance is 0. Apply for Loss of Pay instead.');
    }
    // No paid leave on probation (policy, 4 Nov 2026): absences are loss of pay.
    if (chosenType?.isPaid && employee.probationEndDate && !employee.probationConfirmedAt
        && startDate <= new Date(employee.probationEndDate)) {
      const until = new Date(employee.probationEndDate).toISOString().slice(0, 10);
      throw new BadRequestException(`On probation until ${until}: paid leave isn't available yet. Apply for Loss of Pay instead.`);
    }

    const isHalfDay = !!data.isHalfDay;
    if (isHalfDay) {
      const sameDay = startDate.toISOString().split('T')[0] === endDate.toISOString().split('T')[0];
      if (!sameDay) {
        throw new BadRequestException('Half-day leave is only allowed for a single day.');
      }
      const leaveType = await this.prisma.leaveType.findFirst({
        where: { id: data.leaveTypeId, companyId: employee.companyId }
      });
      if (!leaveType) throw new BadRequestException('Leave type not found');
      if (!leaveType.allowHalfDay) {
        throw new BadRequestException(`Half-day leave is not allowed for "${leaveType.name}".`);
      }
    }
    // Multi-day halves (4 Dec 2026): first day from the afternoon, last day till lunch.
    const multiDay = startDate.toISOString().split('T')[0] !== endDate.toISOString().split('T')[0];
    const startHalf = !isHalfDay && multiDay && data.startHalf === 'PM' ? 'PM' : null;
    const endHalf = !isHalfDay && multiDay && data.endHalf === 'AM' ? 'AM' : null;
    // Each day of a multi-day leave may be a half (4 Dec 2026): { date: 'AM' | 'PM' }.
    const dayParts = !isHalfDay && multiDay ? this.cleanDayParts(data.dayParts, startDate, endDate) : null;
    if (startHalf || endHalf || dayParts) {
      const lt = await this.prisma.leaveType.findFirst({ where: { id: data.leaveTypeId, companyId: employee.companyId } });
      if (lt && !lt.allowHalfDay) throw new BadRequestException(`Half-day leave is not allowed for "${lt.name}".`);
    }

    const today = new Date();
    today.setHours(0, 0, 0, 0);
    // An employee cannot backdate their own leave. An administrator entering it
    // for somebody else routinely must: the common case for this feature is
    // recording the week a person was off sick and unable to file anything.
    if (startDate < today && !onBehalf) {
      throw new BadRequestException('Cannot apply for leave in the past');
    }

    // Raised on behalf, the blackout has already been considered: an
    // administrator choosing this employee and these dates is making the
    // decision the blackout exists to force. Blocking them here would only
    // mean deleting the blackout to get the entry in.
    if (!onBehalf && employee.user.role !== 'SUPERADMIN' && employee.user.role !== 'ADMIN' && employee.user.role !== 'HR') {
      const blackouts = await this.prisma.blackoutDate.findMany({
        where: {
          companyId: employee.companyId,
          date: {
            gte: startDate,
            lte: endDate
          },
          OR: [
            { departmentId: null },
            { departmentId: employee.departmentId }
          ]
        }
      });
      if (blackouts.length > 0) {
        throw new BadRequestException(`Leave request overlaps with a blackout date: ${blackouts[0].date.toDateString()} - ${blackouts[0].reason}`);
      }
    }

    const potentialOverlaps = await this.prisma.leaveRequest.findMany({
      where: {
        employeeId: employee.id,
        deletedAt: null,
        status: { in: ['PENDING', 'APPROVED'] },
        startDate: { lte: endDate },
        endDate: { gte: startDate }
      }
    });

    const overlapping = potentialOverlaps.find(overlap => {
      // If either is a full day, it's a conflict
      if (!isHalfDay || !overlap.isHalfDay) return true;
      // If both are half days, they conflict only if they are the same period
      return data.halfDayPeriod === overlap.halfDayPeriod;
    });

    if (overlapping) {
      const from = new Date(overlapping.startDate).toISOString().split('T')[0];
      const to = new Date(overlapping.endDate).toISOString().split('T')[0];
      throw new BadRequestException(`Leave already applied for ${from} to ${to}`);
    }

    const workingDays = await this.calculateWorkingDays(startDate, endDate, employee, data.isHalfDay || false, await this.getHolidayDates(employee.companyId, startDate, endDate), { startHalf, endHalf, dayParts });
    if (workingDays === 0) {
      throw new BadRequestException('Leave duration evaluates to 0 working days.');
    }

    // 12 Dec 2026: no leave on a day the person clocked in (worked), for anyone.
    await this.assertNoClockIn(employee.id, startDate, endDate);

    // 12 Dec 2026: paid leave can't go past the balance; pending requests count against it.
    // Only the Super Admin may go over, with a reason (logged).
    const actorUser = onBehalf
      ? await (this.prisma as any).user?.findUnique?.({ where: { id: onBehalf.raisedByUserId }, select: { id: true, role: true } })
      : { id: employee.userId, role: employee.user?.role };
    // (prisma.user may be absent in older unit-test mocks)
    const bal = await this.balanceLeft(employee, data.leaveTypeId, startDate.getUTCFullYear(), { includePending: true });
    if (bal.limited && workingDays > bal.left) {
      await this.allowOverBalance(employee, bal, workingDays, actorUser, data.overBalanceReason, 'apply');
    }

    // §9: somebody on an approved field visit does not simply take the day.
    // The request is still allowed — refusing it outright would leave a sick
    // employee with nowhere to go — but it is flagged for the approver, who is
    // the one who can weigh a day at a client site against the reason for it.
    const fieldVisitConflicts = await this.fieldVisits.conflictsFor(
      this.prisma, employee.id, employee.companyId, startDate, endDate,
    );

    return this.prisma.leaveRequest.create({
      data: {
        employeeId: employee.id,
        leaveTypeId: data.leaveTypeId,
        startDate,
        endDate,
        reason: data.reason,
        attachmentUrl: data.attachmentUrl,
        isHalfDay: data.isHalfDay || false,
        halfDayPeriod: data.halfDayPeriod || null,
        startHalf,
        endHalf,
        dayParts: dayParts ?? undefined,
        raisedById: onBehalf?.raisedByUserId ?? null
      }
    }).then(async (request) => {
      // Raised on behalf, the manager is told when it is approved a moment
      // later, by the same notification every approval sends. Telling them
      // twice about one decision they were not asked to make is noise.
      if (!onBehalf) await this.notifyManager(employee, request, fieldVisitConflicts);
      return { ...request, fieldVisitConflicts };
    });
  }

  private async notifyManager(
    employee: any, request: any,
    fieldVisitConflicts: { requestNumber: string; location: string; days: number }[] = [],
  ) {
    const name = employee.firstName && employee.lastName
      ? `${employee.firstName} ${employee.lastName}`
      : employee.user?.email || 'An employee';

    const start = new Date(request.startDate).toISOString().split('T')[0];
    const end = new Date(request.endDate).toISOString().split('T')[0];
    const dates = start === end ? start : `${start} to ${end}`;
    // The clash goes in the message itself rather than a notification of its
    // own: the approver is deciding one thing, and "they are on a field visit
    // those days" is part of that decision.
    const clash = fieldVisitConflicts.length
      ? ` They are on approved field visit${fieldVisitConflicts.length > 1 ? 's' : ''} `
        + fieldVisitConflicts
          .map((c) => `${c.requestNumber} at ${c.location} (${c.days} day${c.days === 1 ? '' : 's'})`)
          .join(', ')
        + ' — approving this takes those days off the trip.'
      : '';
    const message = `${name} has requested leave from ${dates}.${clash}`;

    // Track notified user IDs to avoid duplicates
    const notifiedUserIds = new Set<number>();

    // 1. Notify the Reporting Manager (if assigned)
    const manager = employee.manager;
    if (manager?.user && manager.user.id !== employee.userId) {
      notifiedUserIds.add(manager.user.id);
      await this.notificationsService.createNotification(
        manager.user.id,
        'New Leave Request',
        message,
        'LEAVE',
        '/attendance/leave-approvals',
        employee.companyId,
        { action: { kind: 'LEAVE', id: request.id }, avatarUrl: employee.avatarUrl },
      );
    }

    // 2. Notify all SUPERADMIN and HR users in the same company (excluding the requester)
    const adminHrUsers = await this.prisma.user.findMany({
      where: {
        companyId: employee.companyId,
        role: { in: ['SUPERADMIN', 'HR'] },
        id: { not: employee.userId },
        status: 'ACTIVE'
      },
      select: { id: true }
    });

    for (const adminUser of adminHrUsers) {
      if (!notifiedUserIds.has(adminUser.id)) {
        notifiedUserIds.add(adminUser.id);
        await this.notificationsService.createNotification(
          adminUser.id,
          'New Leave Request',
          message,
          'LEAVE',
          '/attendance/leave-approvals',
          employee.companyId,
          { action: { kind: 'LEAVE', id: request.id }, avatarUrl: employee.avatarUrl },
        );
      }
    }
  }

  async getRequests(companyId: number, filter: any, role?: string) {
    if (!isHrAdmin(role)) {
      throw new ForbiddenException('You are not authorized to view company leave requests');
    }

    return this.prisma.leaveRequest.findMany({
      // §Att10: a deleted request is gone for every reader. Soft deletion that
      // leaks into one list is worse than none — it tells the Super Admin the
      // record is gone while everybody else keeps seeing it.
      where: { employee: { companyId }, deletedAt: null },
      include: {
        employee: { 
          select: { 
            id: true, 
            firstName: true, 
            lastName: true, 
            avatarUrl: true,
            employeeCode: true,
            department: { select: { name: true } },
            designation: { select: { name: true } },
            user: { select: { email: true, role: true } }
          } 
        },
        leaveType: true,
        approvedBy: { select: { email: true, employee: { select: { firstName: true, lastName: true } } } }
      },
      // Most recent leave date first, so today's leaves head the list.
      orderBy: [{ startDate: 'desc' }, { createdAt: 'desc' }]
    });
  }

  async getPendingApprovalsForCompany(companyId: number, take: number = 8) {
    return this.prisma.leaveRequest.findMany({
      where: { employee: { companyId }, status: 'PENDING', deletedAt: null },
      include: {
        employee: { 
          select: { 
            id: true, 
            firstName: true, 
            lastName: true, 
            avatarUrl: true,
            employeeCode: true,
            department: { select: { name: true } },
            designation: { select: { name: true } },
            user: { select: { email: true, role: true } }
          } 
        },
        leaveType: true,
        approvedBy: { select: { email: true, employee: { select: { firstName: true, lastName: true } } } }
      },
      orderBy: [{ startDate: 'desc' }, { createdAt: 'desc' }],
      take
    });
  }

  async getManagerRequests(userId: number) {
    const employee = await this.prisma.employee.findUnique({
      where: { userId },
      select: { id: true }
    });
    if (!employee) throw new BadRequestException('Employee not found');

    const descendantIds = await this.getDescendantEmployeeIds(employee.id);
    if (descendantIds.length === 0) return [];

    return this.prisma.leaveRequest.findMany({
      where: { employeeId: { in: descendantIds }, deletedAt: null },
      include: {
        employee: { 
          select: { 
            id: true, 
            firstName: true, 
            lastName: true, 
            avatarUrl: true,
            employeeCode: true,
            department: { select: { name: true } },
            designation: { select: { name: true } },
            user: { select: { email: true, role: true } }
          } 
        },
        leaveType: true,
        approvedBy: { select: { email: true, employee: { select: { firstName: true, lastName: true } } } }
      },
      orderBy: [{ startDate: 'desc' }, { createdAt: 'desc' }]
    });
  }

  private async isEmployeeInHierarchy(managerEmployeeId: number, targetEmployeeId: number): Promise<boolean> {
    let currentId: number | null = targetEmployeeId;
    while (currentId !== null) {
      if (currentId === managerEmployeeId) return true;
      const emp = await this.prisma.employee.findUnique({
        where: { id: currentId },
        select: { managerId: true }
      });
      currentId = emp?.managerId ?? null;
    }
    return false;
  }

  private async getDescendantEmployeeIds(employeeId: number): Promise<number[]> {
    const result: number[] = [];
    const queue = [employeeId];
    while (queue.length > 0) {
      const parentId = queue.shift()!;
      const children = await this.prisma.employee.findMany({
        where: { managerId: parentId },
        select: { id: true }
      });
      for (const child of children) {
        result.push(child.id);
        queue.push(child.id);
      }
    }
    return result;
  }

  /** Editing a leave request changes its dates and therefore its approval
   * context. It is intentionally reserved for the company owner. */
  async updateRequest(userId: number, role: string, requestId: number, data: { startDate?: string, endDate?: string, reason?: string, attachmentUrl?: string, isHalfDay?: boolean, halfDayPeriod?: string, startHalf?: string | null, endHalf?: string | null, dayParts?: Record<string, string> | null }) {
    if (!isSuperAdmin(role)) {
      throw new ForbiddenException('Only a Super Admin can edit leave requests');
    }
    const employee = await this.prisma.employee.findUnique({ where: { userId } });
    if (!employee) throw new BadRequestException('Employee not found');

    const request = await this.prisma.leaveRequest.findFirst({
      where: { id: requestId, employee: { companyId: employee.companyId }, deletedAt: null }
    });

    if (!request) throw new BadRequestException('Request not found or not authorized');
    // A Super Admin may correct a rejected application from the Actions menu,
    // but approved/cancelled leave must keep its accounting and audit history.
    if (!['PENDING', 'REJECTED'].includes(request.status)) {
      throw new BadRequestException('Only pending or rejected requests can be edited');
    }

    const updateData: any = {};
    if (data.startDate) updateData.startDate = new Date(data.startDate);
    if (data.endDate) updateData.endDate = new Date(data.endDate);
    if (data.reason !== undefined) updateData.reason = data.reason;
    if (data.attachmentUrl !== undefined) updateData.attachmentUrl = data.attachmentUrl;
    if (data.isHalfDay !== undefined) updateData.isHalfDay = data.isHalfDay;
    if (data.halfDayPeriod !== undefined) updateData.halfDayPeriod = data.halfDayPeriod;

    const newIsHalfDay = data.isHalfDay !== undefined ? data.isHalfDay : request.isHalfDay;
    const newStart = updateData.startDate || request.startDate;
    const newEnd = updateData.endDate || request.endDate;
    {
      const multi = new Date(newStart).toISOString().split('T')[0] !== new Date(newEnd).toISOString().split('T')[0];
      const sh = data.startHalf !== undefined ? data.startHalf : request.startHalf;
      const eh = data.endHalf !== undefined ? data.endHalf : request.endHalf;
      updateData.startHalf = !newIsHalfDay && multi && sh === 'PM' ? 'PM' : null;
      updateData.endHalf = !newIsHalfDay && multi && eh === 'AM' ? 'AM' : null;
      const dp = data.dayParts !== undefined ? data.dayParts : (request as any).dayParts;
      const cleaned = !newIsHalfDay && multi ? this.cleanDayParts(dp, new Date(newStart), new Date(newEnd)) : null;
      updateData.dayParts = cleaned ?? Prisma.DbNull;
    }
    if (newIsHalfDay) {
      const sameDay = new Date(newStart).toISOString().split('T')[0] === new Date(newEnd).toISOString().split('T')[0];
      if (!sameDay) {
        throw new BadRequestException('Half-day leave is only allowed for a single day.');
      }
      const leaveType = await this.prisma.leaveType.findFirst({
        where: { id: request.leaveTypeId, companyId: employee.companyId }
      });
      if (leaveType && !leaveType.allowHalfDay) {
        throw new BadRequestException(`Half-day leave is not allowed for "${leaveType.name}".`);
      }
    }

    const potentialOverlaps = await this.prisma.leaveRequest.findMany({
      where: {
        id: { not: requestId },
        employeeId: employee.id,
        deletedAt: null,
        status: { in: ['PENDING', 'APPROVED'] },
        startDate: { lte: newEnd },
        endDate: { gte: newStart }
      }
    });

    const overlapping = potentialOverlaps.find(overlap => {
      if (!newIsHalfDay || !overlap.isHalfDay) return true;
      const newPeriod = updateData.halfDayPeriod !== undefined ? updateData.halfDayPeriod : request.halfDayPeriod;
      return newPeriod === overlap.halfDayPeriod;
    });

    if (overlapping) {
      const from = new Date(overlapping.startDate).toISOString().split('T')[0];
      const to = new Date(overlapping.endDate).toISOString().split('T')[0];
      throw new BadRequestException(`Leave already applied for ${from} to ${to}`);
    }

    return this.prisma.leaveRequest.update({
      where: { id: requestId },
      data: updateData
    });
  }

  async cancelRequest(userId: number, requestId: number) {
    const actor = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { role: true, employee: { select: { id: true, companyId: true } } },
    });
    if (!actor?.employee) throw new BadRequestException('Employee not found');

    const mayCancelForAnyone = isSuperAdmin(actor.role);

    const request = await this.prisma.leaveRequest.findFirst({
      where: {
        id: requestId,
        deletedAt: null,
        ...(mayCancelForAnyone
          ? { employee: { companyId: actor.employee.companyId } }
          : { employeeId: actor.employee.id }),
      },
      include: { employee: { include: { branch: true, shift: { select: { workingDays: true } } } } },
    });

    if (!request) throw new BadRequestException('Request not found or not authorized');
    if (request.status === 'REJECTED' || request.status === 'CANCELLED') {
      throw new BadRequestException('Request is already ' + request.status.toLowerCase());
    }
    // A self-service cancellation is allowed only before the leave begins.
    // This uses the IST calendar day, not the server's clock timezone.
    if (request.startDate <= istDateKey(new Date())) {
      throw new BadRequestException('A leave request can only be cancelled before its start date');
    }

    return this.prisma.$transaction(async (tx) => {
      const updatedRequest = await tx.leaveRequest.update({
        where: { id: requestId },
        data: { status: 'CANCELLED' }
      });

      if (request.status === 'APPROVED') {
        const start = new Date(request.startDate);
        const end = new Date(request.endDate);
        const diffDays = await this.calculateWorkingDays(start, end, request.employee, request.isHalfDay, await this.getHolidayDates(request.employee.companyId, start, end), request as any);
        
        await tx.leaveBalance.updateMany({
          where: {
            employeeId: request.employeeId,
            leaveTypeId: request.leaveTypeId,
            year: start.getFullYear()
          },
          data: {
            used: { decrement: diffDays }
          }
        });

        // §Att10: the days are theirs to work again, so the roster has to stop
        // describing them as somebody else's. This gives back the standing
        // shift; it deliberately does not put them back on a client visit the
        // leave took them off — see restoreStandingShiftAfterLeave.
        await this.fieldVisits.restoreStandingShiftAfterLeave(tx, {
          employeeId: request.employeeId,
          companyId: request.employee.companyId,
          from: start,
          to: end,
        });
      }

      return updatedRequest;
    });
  }

  /**
   * Team Timeline override (Super Admin): set one day to Present, Absent or
   * Half Day. If an approved leave covers the day it is cancelled for that day
   * only, past days included (the approval is overridden), and the day's
   * balance is given back. Present = the shift's office start to end time.
   */
  async overrideDay(
    actorUserId: number,
    body: { employeeId: number; date: string; status: string; note?: string },
  ) {
    const actor = await this.prisma.user.findUnique({ where: { id: actorUserId }, select: { role: true, companyId: true, employee: { select: { id: true } } } });
    if (!actor || !isSuperAdmin(actor.role)) throw new ForbiddenException('Only a Super Admin can override attendance.');
    const status = body.status === 'HALFDAY' ? 'HALF_DAY' : String(body.status || '').toUpperCase();
    // DAY_OFF (13 Nov 2026): a rostered day off for this date; no loss of pay.
    if (!['PRESENT', 'ABSENT', 'HALF_DAY', 'DAY_OFF'].includes(status)) throw new BadRequestException('Pick Present, Absent, Half Day or Day off.');
    const note = String(body.note || '').trim().slice(0, 500);
    if (!note) throw new BadRequestException('Give a reason for the override.');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(body.date))) throw new BadRequestException('Pick a valid date.');
    const day = new Date(`${body.date}T00:00:00.000Z`);
    if (day > new Date(`${istDateKey(new Date())}T00:00:00.000Z`)) throw new BadRequestException("A day in the future can't be marked yet.");

    const employee = await this.prisma.employee.findFirst({
      where: { id: Number(body.employeeId), companyId: actor.companyId },
      include: { shift: { select: { id: true, startTime: true, endTime: true } } },
    });
    if (!employee) throw new BadRequestException('Employee not found');

    const DAY = 86400000;
    const prev = new Date(day.getTime() - DAY);
    const next = new Date(day.getTime() + DAY);
    const start = employee.shift?.startTime || '09:30';
    const end = employee.shift?.endTime || '18:30';
    const inAt = istTimeInstant(day, start);
    let outAt = istTimeInstant(day, end);
    if (outAt <= inAt) outAt = new Date(outAt.getTime() + DAY); // night shift
    const halfOut = new Date(inAt.getTime() + (outAt.getTime() - inAt.getTime()) / 2);

    const result = await this.prisma.$transaction(async (tx) => {
      const leaves = await tx.leaveRequest.findMany({
        where: { employeeId: employee.id, status: 'APPROVED', deletedAt: null, startDate: { lte: day }, endDate: { gte: day } },
      });
      for (const l of leaves) {
        const single = l.startDate.getTime() === l.endDate.getTime();
        if (single) {
          await tx.leaveRequest.update({ where: { id: l.id }, data: { status: 'CANCELLED', rejectionReason: `Overridden by Super Admin: ${note}` } });
        } else if (l.startDate.getTime() === day.getTime()) {
          await tx.leaveRequest.update({ where: { id: l.id }, data: { startDate: next, startHalf: null } });
        } else if (l.endDate.getTime() === day.getTime()) {
          await tx.leaveRequest.update({ where: { id: l.id }, data: { endDate: prev, endHalf: null } });
        } else {
          // The day is in the middle: keep both sides as approved leave.
          await tx.leaveRequest.update({ where: { id: l.id }, data: { endDate: prev, endHalf: null } });
          const { id, createdAt, updatedAt, ...rest } = l as any;
          await tx.leaveRequest.create({ data: { ...rest, startDate: next, startHalf: null } });
        }
        await tx.leaveBalance.updateMany({
          where: { employeeId: employee.id, leaveTypeId: l.leaveTypeId, year: day.getUTCFullYear() },
          data: { used: { decrement: isLeaveHalfOn(l, day) ? 0.5 : 1 } },
        });
      }
      if (leaves.length) {
        await this.fieldVisits.restoreStandingShiftAfterLeave(tx, { employeeId: employee.id, companyId: employee.companyId, from: day, to: day });
      }

      // The roster decides days off (payroll follows it), so a Day off is written there first.
      if (status === 'DAY_OFF') {
        await tx.shiftRosterEntry.upsert({
          where: { employeeId_date: { employeeId: employee.id, date: day } },
          update: { shiftId: null, isDayOff: true, projectId: null, address: null, startTime: null, endTime: null, onsiteApprovalStatus: 'NONE', approvedByUserId: null, note: `Override by Super Admin: ${note}` },
          create: { employeeId: employee.id, companyId: employee.companyId, date: day, shiftId: null, isDayOff: true, note: `Override by Super Admin: ${note}` },
        });
      }
      const noTime = status === 'ABSENT' || status === 'DAY_OFF';
      const record = {
        status: status === 'DAY_OFF' ? 'WEEKLY_OFF' : status,
        clockIn: noTime ? null : inAt,
        clockOut: noTime ? null : status === 'HALF_DAY' ? halfOut : outAt,
        isLate: false,
        isEarlyLeave: false,
        missedClockOut: false,
        autoClockedOut: false,
        clockOutApproval: 'APPROVED',
        clockOutApprovedById: (actor as any)?.employee?.id ?? null, // employee id, not user id (20 Nov 2026)
        clockOutApprovedAt: new Date(),
        clockOutReason: `Override by Super Admin: ${note}`,
        shiftId: employee.shift?.id ?? null,
      };
      const attendance = await tx.attendance.upsert({
        where: { employeeId_date: { employeeId: employee.id, date: day } },
        update: record,
        create: { employeeId: employee.id, date: day, ...record },
      });
      return { attendance, leavesChanged: leaves.length };
    });

    if (employee.userId) {
      const label = status === 'HALF_DAY' ? 'Half Day' : status === 'PRESENT' ? 'Present' : status === 'DAY_OFF' ? 'Day off' : 'Absent';
      await this.notificationsService.createNotification(
        employee.userId,
        'Attendance updated',
        `${body.date} was set to ${label} by a Super Admin${result.leavesChanged ? ' (your leave for that day was cancelled)' : ''}. Reason: ${note}`,
        'ATTENDANCE',
        '/attendance',
        employee.companyId,
      ).catch(() => undefined);
    }
    return result;
  }

  /**
   * May this person raise or remove leave for somebody else (§Att9/§Att10)?
   *
   * Super Admin and HR always may — that is the company's own structure, not
   * the Super Admin's to revoke — plus anyone put on the LEAVE_ON_BEHALF
   * queue. The same shape as the clock-out rule, and for the same reason: the
   * answer is partly a role and partly a list, so it cannot live in a
   * decorator.
   */
  async mayActOnBehalf(
    companyId: number, role?: string | null, employeeId?: number | null,
  ): Promise<boolean> {
    if (isHrAdmin(role)) return true;
    return this.approvals.mayApprove(
      companyId, APPROVAL_WORKFLOW.LEAVE_ON_BEHALF, role, employeeId,
    );
  }

  /**
   * Apply leave for somebody else (§Att9).
   *
   * Approved on creation rather than raised as pending. The people who may do
   * this are already the people who approve leave, so routing it back for them
   * to approve their own entry decides nothing — it only leaves a request
   * sitting in a queue looking like it needs attention.
   *
   * The approval itself goes through `updateRequestStatus`, unchanged: that is
   * where the balance is deducted, field visit days are released and the
   * employee is notified. Re-implementing any of it here would be a second
   * definition of what approving leave means.
   */
  async requestLeaveOnBehalf(
    actorUserId: number,
    data: {
      employeeId: number, leaveTypeId: number, startDate: string, endDate: string,
      reason?: string, attachmentUrl?: string, isHalfDay?: boolean, halfDayPeriod?: string, startHalf?: string | null, endHalf?: string | null, dayParts?: Record<string, string> | null,
      overBalanceReason?: string,
    },
  ) {
    const actor = await this.prisma.user.findUnique({
      where: { id: actorUserId },
      select: { id: true, role: true, employee: { select: { id: true, companyId: true } } },
    });
    if (!actor) throw new BadRequestException('User not found');

    const companyId = actor.employee?.companyId;
    if (companyId == null) throw new BadRequestException('Your account is not linked to an employee record');

    if (!(await this.mayActOnBehalf(companyId, actor.role, actor.employee?.id ?? null))) {
      throw new ForbiddenException(
        'You are not allowed to apply leave for other people. A Super Admin can add you to this list.',
      );
    }

    const employee = await this.prisma.employee.findFirst({
      where: { id: data.employeeId, companyId },
      include: { user: true, branch: true, shift: { select: { workingDays: true } }, manager: { include: { user: true } } },
    });
    if (!employee) throw new BadRequestException('Employee not found');

    const created = await this.createLeaveRequestFor(employee, data, {
      raisedByUserId: actorUserId,
    });

    // Approved through the ordinary path, so the balance, the field visits and
    // the employee's notification all happen exactly as they always do.
    const approved = await this.updateRequestStatus(actorUserId, created.id, 'APPROVED', undefined, data.overBalanceReason);
    return { ...approved, fieldVisitConflicts: created.fieldVisitConflicts };
  }

  /**
   * Remove a leave request (§Att10).
   *
   * A soft delete. It is gone for every reader — every query in this service
   * filters `deletedAt: null` — but the row survives, because leave history is
   * the evidence behind somebody's pay and a mis-click should not be able to
   * destroy a year-old approved absence.
   *
   * An approved request gives its days back on the way out, in the same write.
   * Removing the record while leaving the balance spent would take leave from
   * somebody twice, and the second time invisibly.
   */
  async deleteRequest(actorUserId: number, requestId: number) {
    const actor = await this.prisma.user.findUnique({
      where: { id: actorUserId },
      select: { id: true, role: true, employee: { select: { id: true, companyId: true } } },
    });
    if (!actor) throw new BadRequestException('User not found');
    if (!isSuperAdmin(actor.role)) {
      throw new ForbiddenException('Only a Super Admin can delete a leave request.');
    }

    const request = await this.prisma.leaveRequest.findFirst({
      where: { id: requestId, deletedAt: null, employee: { companyId: actor.employee?.companyId } },
      include: { employee: { include: { branch: true, shift: { select: { workingDays: true } } } } },
    });
    if (!request) throw new BadRequestException('Request not found');

    return this.prisma.$transaction(async (tx) => {
      const deleted = await tx.leaveRequest.update({
        where: { id: requestId },
        data: { deletedAt: new Date(), deletedById: actorUserId },
      });

      if (request.status === 'APPROVED') {
        const start = new Date(request.startDate);
        const end = new Date(request.endDate);
        const days = await this.calculateWorkingDays(start, end, request.employee, request.isHalfDay,
          await this.getHolidayDates(request.employee.companyId, start, end), request as any,
        );
        await tx.leaveBalance.updateMany({
          where: {
            employeeId: request.employeeId,
            leaveTypeId: request.leaveTypeId,
            year: start.getFullYear(),
          },
          data: { used: { decrement: days } },
        });

        // §Att10: same as cancelling. A deleted leave has to leave the roster
        // in the same state a cancelled one does, or the two ways of undoing
        // leave would disagree about where somebody is expected to be.
        await this.fieldVisits.restoreStandingShiftAfterLeave(tx, {
          employeeId: request.employeeId,
          companyId: request.employee.companyId,
          from: start,
          to: end,
        });
      }

      return { deleted: true, id: deleted.id };
    });
  }

  /**
   * 17 Nov 2026: one person's leave requests (every status), for the Attendance
   * and Leaves tabs on their profile. The person, their direct manager, HR and Super Admin.
   */
  async getEmployeeRequests(companyId: number, viewer: { role?: string; employeeId?: number | null }, employeeId: number) {
    const target = await this.prisma.employee.findFirst({ where: { id: employeeId, companyId }, select: { id: true, managerId: true } });
    if (!target) throw new BadRequestException('Employee not found');
    const allowed = isHrAdmin(viewer.role) || viewer.employeeId === employeeId || (!!viewer.employeeId && target.managerId === viewer.employeeId);
    if (!allowed) throw new ForbiddenException("You can't view this person's leave.");
    return this.prisma.leaveRequest.findMany({
      // All statuses, same shape as the company list, so the Leaves tab can reuse its grid.
      where: { employeeId, deletedAt: null },
      include: {
        employee: {
          select: {
            id: true, firstName: true, lastName: true, avatarUrl: true, employeeCode: true,
            department: { select: { name: true } },
            designation: { select: { name: true } },
            user: { select: { email: true, role: true } },
          },
        },
        leaveType: true,
        approvedBy: { select: { email: true, employee: { select: { firstName: true, lastName: true } } } },
      },
      orderBy: [{ startDate: 'desc' }, { createdAt: 'desc' }],
    });
  }

  async getMyRequests(userId: number) {
    const employee = await this.prisma.employee.findUnique({ where: { userId } });
    if (!employee) throw new BadRequestException('Employee not found');

    return this.prisma.leaveRequest.findMany({
      where: { employeeId: employee.id, deletedAt: null },
      include: {
        leaveType: true,
        // The detail view identifies whose leave it is. Without this it fell
        // back to "You" and a placeholder initial — accurate, but useless on a
        // printed or forwarded record.
        //
        // An explicit select, not `employee: true`: that relation carries bank
        // details, salary-adjacent fields and identification numbers, none of
        // which belong in a leave list.
        employee: {
          select: {
            id: true, firstName: true, lastName: true, avatarUrl: true, employeeCode: true,
            designation: { select: { name: true } },
            department: { select: { name: true } },
          },
        },
        approvedBy: { select: { email: true, employee: { select: { firstName: true, lastName: true } } } }
      },
      orderBy: [{ startDate: 'desc' }, { createdAt: 'desc' }]
    });
  }

  async updateRequestStatus(userId: number, requestId: number, status: string, rejectionReason?: string, overBalanceReason?: string) {
    const actor = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, role: true, employee: { select: { id: true } } }
    });
    if (!actor) throw new BadRequestException('User not found');

    // findFirst rather than findUnique: a deleted request must not be
    // approvable, and findUnique cannot filter on anything but the key.
    const request = await this.prisma.leaveRequest.findFirst({
      where: { id: requestId, deletedAt: null },
      include: { employee: { include: { branch: true, shift: { select: { workingDays: true } } } } }
    });

    if (!request) throw new BadRequestException('Request not found');
    if (status === 'REJECTED' && !rejectionReason) throw new BadRequestException('Rejection reason is required');

    // A Super Admin may decide any leave, their own included. Everyone else
    // decides only other people's: the hierarchy walk starts at the requester,
    // so without the own-leave check a manager would pass it for themselves.
    const isSuperAdmin = actor.role === 'SUPERADMIN';
    const isOwn = !!actor.employee?.id && actor.employee.id === request.employeeId;
    if (isOwn && !isSuperAdmin) {
      throw new BadRequestException('You cannot approve or reject your own leave — it goes to your manager or HR');
    }
    const isAdminOrHr = ['SUPERADMIN', 'ADMIN', 'HR'].includes(actor.role);
    const isInHierarchy = actor.employee?.id
      ? await this.isEmployeeInHierarchy(actor.employee.id, request.employeeId)
      : false;
    if (!isAdminOrHr && !isInHierarchy) {
      throw new BadRequestException('Not authorized to update this leave request');
    }

    // 12 Dec 2026: approving can't push paid leave past the balance (Super Admin may, with a reason),
    // and never covers a day the person clocked in.
    if (status === 'APPROVED' && request.status !== 'APPROVED') {
      const s0 = new Date(request.startDate), e0 = new Date(request.endDate);
      await this.assertNoClockIn(request.employeeId, s0, e0);
      const days = await this.calculateWorkingDays(s0, e0, request.employee, request.isHalfDay, await this.getHolidayDates(request.employee.companyId, s0, e0), request as any);
      const bal = await this.balanceLeft(request.employee, request.leaveTypeId, s0.getUTCFullYear(), { includePending: false });
      if (bal.limited && days > bal.left) await this.allowOverBalance(request.employee, bal, days, actor, overBalanceReason, 'approve', request.id);
    }

    // Filled inside the transaction, acted on once it commits.
    let released: {
      requestId: number; requestNumber: string; raisedById: number;
      days: number; archivedTasks: number;
    }[] = [];

    const updated = await this.prisma.$transaction(async (tx) => {
      const updatedRequest = await tx.leaveRequest.update({
        where: { id: requestId },
        data: {
          status,
          rejectionReason: status === 'REJECTED' ? rejectionReason : null,
          approvedById: userId
        }
      });

      if (status === 'APPROVED' && request.status !== 'APPROVED' && isNoPaidLeaveWorker(request.employee)) {
        // #27: a paid leave already waiting for a trainee / intern cannot be approved.
        const lt = await this.prisma.leaveType.findUnique({ where: { id: request.leaveTypeId }, select: { isPaid: true, isCompOff: true } });
        if (lt?.isPaid && !lt.isCompOff) throw new BadRequestException(NO_PAID_LEAVE_MESSAGE + ' Reject this request, or ask them to apply for Loss of Pay.');
      }
      if (status === 'APPROVED' && request.status !== 'APPROVED') {
        const start = new Date(request.startDate);
        const end = new Date(request.endDate);
        const diffDays = await this.calculateWorkingDays(start, end, request.employee, request.isHalfDay, await this.getHolidayDates(request.employee.companyId, start, end), request as any);
        
        await tx.leaveBalance.updateMany({
          where: {
            employeeId: request.employeeId,
            leaveTypeId: request.leaveTypeId,
            year: start.getFullYear()
          },
          data: {
            used: { increment: diffDays }
          }
        });

        // §9: the trip gives back the days this leave covers, in the same
        // write that grants it. Leave approved while the person is still
        // rostered at a client site is the state where the two systems
        // disagree about where somebody is supposed to be.
        released = await this.fieldVisits.releaseDaysForLeave(tx, {
          employeeId: request.employeeId,
          companyId: request.employee.companyId,
          from: start,
          to: end,
          isHalfDay: request.isHalfDay,
          actorId: actor.employee?.id ?? null,
        });
      } else if (status === 'REJECTED' && request.status === 'APPROVED') {
        const start = new Date(request.startDate);
        const end = new Date(request.endDate);
        const diffDays = await this.calculateWorkingDays(start, end, request.employee, request.isHalfDay, await this.getHolidayDates(request.employee.companyId, start, end), request as any);
        
        await tx.leaveBalance.updateMany({
          where: {
            employeeId: request.employeeId,
            leaveTypeId: request.leaveTypeId,
            year: start.getFullYear()
          },
          data: {
            used: { decrement: diffDays }
          }
        });
      }

      const requester = await tx.employee.findUnique({
        where: { id: request.employeeId },
        include: { user: true }
      });
      if (requester?.user) {
        const start = new Date(request.startDate).toISOString().split('T')[0];
        const end = new Date(request.endDate).toISOString().split('T')[0];
        const dates = start === end ? start : `${start} to ${end}`;
        const statusLabel = status === 'APPROVED' ? 'approved' : 'rejected';
        await this.notificationsService.createNotification(
          requester.user.id,
          `Leave Request ${status}`,
          `Your leave request (${dates}) has been ${statusLabel}.`,
          'LEAVE',
          '/attendance-leave',
          requester.companyId
        );
      }

      return updatedRequest;
    });

    // The project manager finds out that somebody they are counting on is not
    // coming. After the commit, never inside it: a notification for days that
    // were then rolled back would point at a trip nobody had left.
    for (const trip of released.filter((t) => t.days > 0)) {
      const who = `${request.employee.firstName ?? ''} ${request.employee.lastName ?? ''}`.trim()
        || 'An employee';
      await this.notificationsService.notifyEmployees([trip.raisedById], {
        companyId: request.employee.companyId,
        title: 'Field visit: someone is on leave',
        message: `${who} has approved leave covering ${trip.days} day(s) of ${trip.requestNumber}.`
          + `${trip.archivedTasks ? ` Their ${trip.archivedTasks} task(s) on it were archived.` : ''}`,
        type: 'WARNING',
        linkUrl: '/field-visits/requests',
      });
    }

    return updated;
  }

  /**
   * Working days between two dates, inclusive, for this branch.
   *
   * Weekly offs go through the same rule attendance and the roster use, so
   * "6:even" means only the 2nd and 4th Saturdays — not every Saturday, which
   * is how a leave on a working 1st Saturday came out as zero days. Days are
   * walked by calendar date in UTC, the way leave dates and holidays are
   * stored, so the server's own timezone cannot shift a day.
   */
  /**
   * 12 Dec 2026: what is left of a paid leave type for the year. Loss of Pay (unpaid) has no limit.
   * Comp-off "used" comes from approved comp-off leave, the way the balance screens count it.
   * includePending: other pending requests of the same type also count against it.
   */
  private async balanceLeft(employee: any, leaveTypeId: number, year: number, opts: { includePending: boolean; excludeRequestId?: number }) {
    const type = await (this.prisma as any).leaveType?.findFirst?.({ where: { id: leaveTypeId, companyId: employee.companyId }, select: { id: true, name: true, isPaid: true, isCompOff: true } });
    if (!type || !type.isPaid) return { limited: false, left: Infinity, allocated: 0, used: 0, pending: 0, typeName: type?.name || 'Leave' };
    const row = await (this.prisma as any).leaveBalance?.findFirst?.({ where: { employeeId: employee.id, leaveTypeId, year } });
    const allocated = Number(row?.allocated) || 0;
    let used = Number(row?.used) || 0;
    if (type.isCompOff) {
      const m = await compOffUsedDays(this.prisma as any, employee.companyId, year, [{ employeeId: employee.id, leaveTypeId }]);
      used = m.get(`${employee.id}:${leaveTypeId}`) ?? used;
    }
    let pending = 0;
    if (opts.includePending) {
      const reqs: any[] = await (this.prisma as any).leaveRequest?.findMany?.({ where: {
        employeeId: employee.id, leaveTypeId, status: 'PENDING', deletedAt: null,
        startDate: { gte: new Date(Date.UTC(year, 0, 1)), lt: new Date(Date.UTC(year + 1, 0, 1)) },
        ...(opts.excludeRequestId ? { id: { not: opts.excludeRequestId } } : {}),
      } }) ?? [];
      for (const r of reqs) {
        const a = new Date(r.startDate), b = new Date(r.endDate);
        pending += await this.calculateWorkingDays(a, b, employee, r.isHalfDay, await this.getHolidayDates(employee.companyId, a, b), r as any);
      }
    }
    const left = Math.max(0, Math.round((allocated - used - pending) * 100) / 100);
    return { limited: true, left, allocated, used, pending, typeName: type.name };
  }

  /** Over the balance: the Super Admin may go ahead with a reason (logged); everyone else is told to use Loss of Pay. */
  private async allowOverBalance(employee: any, bal: { left: number; pending: number; typeName: string; allocated: number; used: number }, days: number, actor: { id: number; role?: string | null } | null, reason: string | undefined, when: 'apply' | 'approve', requestId?: number) {
    const fmt = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1));
    if (actor?.role === 'SUPERADMIN') {
      const why = String(reason || '').trim();
      if (!why) throw new BadRequestException({ code: 'OVER_BALANCE', canOverride: true, left: bal.left, pending: bal.pending, days, typeName: bal.typeName,
        message: `Only ${fmt(bal.left)} day(s) of ${bal.typeName} left${bal.pending ? ` (${fmt(bal.pending)} pending)` : ''}, this is ${fmt(days)}. Give a reason to go over the balance.` });
      await this.prisma.auditLog.create({ data: { companyId: employee.companyId, actorId: null, action: 'LEAVE_OVER_BALANCE', entityType: 'LeaveRequest', entityId: String(requestId ?? 'new'),
        newValue: { employeeId: employee.id, typeName: bal.typeName, days, left: bal.left, pending: bal.pending, when, reason: why, byUserId: actor.id } as any } }).catch(() => undefined);
      return;
    }
    const msg = bal.left > 0
      ? `Only ${fmt(bal.left)} day(s) of ${bal.typeName} left${bal.pending ? ` after ${fmt(bal.pending)} pending` : ''}, and this is ${fmt(days)}. Apply ${fmt(bal.left)} day(s) as ${bal.typeName} and the rest as Loss of Pay.`
      : `No ${bal.typeName} left${bal.pending ? ` (${fmt(bal.pending)} day(s) already pending)` : ''}. Apply for Loss of Pay instead.`;
    throw new BadRequestException({ code: 'OVER_BALANCE', canOverride: false, left: bal.left, pending: bal.pending, days, typeName: bal.typeName,
      message: when === 'approve' ? msg.replace('Apply for Loss of Pay instead.', 'Reject this request, or ask them to apply for Loss of Pay.').replace(/Apply (.*) as/, 'They can apply $1 as') : msg });
  }

  /** 12 Dec 2026: a day with a clock-in was worked, so it can't also be leave. */
  private async assertNoClockIn(employeeId: number, start: Date, end: Date) {
    const from = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), start.getUTCDate()));
    const to = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth(), end.getUTCDate()));
    const worked = await (this.prisma as any).attendance?.findFirst?.({ where: { employeeId, date: { gte: from, lte: to }, clockIn: { not: null } }, select: { date: true }, orderBy: { date: 'asc' } });
    if (worked) {
      const d = new Date(worked.date).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
      throw new BadRequestException(`Clocked in on ${d}, so that day can't be leave. Leave out the days you worked.`);
    }
  }

  /** Keeps only dates inside the leave with 'AM' / 'PM'; null when nothing is half. */
  private cleanDayParts(raw: unknown, start: Date, end: Date): Record<string, 'AM' | 'PM'> | null {
    const s = start.toISOString().slice(0, 10), e = end.toISOString().slice(0, 10);
    const out: Record<string, 'AM' | 'PM'> = {};
    for (const [k, v] of Object.entries(leaveDayParts({ dayParts: raw }))) if (k >= s && k <= e) out[k] = v;
    return Object.keys(out).length ? out : null;
  }

  private async calculateWorkingDays(
    start: Date, end: Date,
    employee: { id: number; weeklyOffs?: string | null; shift?: { workingDays?: string | null } | null; branch?: { weeklyOffs?: string | null } | null },
    isHalfDay: boolean, holidayDates?: Set<string>,
    halves?: { startHalf?: string | null; endHalf?: string | null; dayParts?: unknown },
  ): Promise<number> {
    const dayOf = (d: Date) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
    const current = dayOf(start);
    const last = dayOf(end);

    // Rest days follow the roster, then the shift, then the branch, as payroll
    // does (15 Oct 2026): leave on a rostered Monday off costs nothing, and
    // leave on a rostered working Sunday costs a day.
    // Tests that stub prisma without a roster still get the shift/branch rule.
    const rows = this.prisma.shiftRosterEntry?.findMany
      ? await this.prisma.shiftRosterEntry.findMany({
        where: { employeeId: employee.id, date: { gte: current, lte: last } },
        select: { date: true, isDayOff: true, onsiteApprovalStatus: true },
      })
      : [];
    const roster = new Map(rows.map((r) => [r.date.toISOString().slice(0, 10), r]));

    return countWorkingDays(start, end, employee, isHalfDay, roster, holidayDates, halves);
  }

  /**
   * Off days (roster day off, weekly off, holiday) between two dates for the
   * person the leave is for (4 Dec 2026). The leave form hides these, since a
   * day off is never leave. Self, or someone allowed to apply on their behalf.
   */
  async offDaysFor(companyId: number, role: string, actorEmployeeId: number | null, employeeId: number | null, startStr: string, endStr: string) {
    const targetId = employeeId ?? actorEmployeeId;
    if (!targetId) throw new BadRequestException('Employee not found');
    if (targetId !== actorEmployeeId && !(await this.mayActOnBehalf(companyId, role, actorEmployeeId))) {
      throw new ForbiddenException('You cannot view this person\'s days off.');
    }
    const start = new Date(String(startStr).slice(0, 10) + 'T00:00:00Z');
    const end = new Date(String(endStr).slice(0, 10) + 'T00:00:00Z');
    if (!Number.isFinite(start.getTime()) || !Number.isFinite(end.getTime()) || end < start) return { offDays: [] };
    if (end.getTime() - start.getTime() > 370 * 86400000) throw new BadRequestException('Range too long');
    const employee = await this.prisma.employee.findFirst({
      where: { id: targetId, companyId },
      include: { shift: { select: { workingDays: true } }, branch: { select: { weeklyOffs: true } } },
    });
    if (!employee) throw new BadRequestException('Employee not found');
    const holidays = await this.getHolidayDates(companyId, start, end);
    const rows = await this.prisma.shiftRosterEntry.findMany({
      where: { employeeId: employee.id, date: { gte: start, lte: end } },
      select: { date: true, isDayOff: true, onsiteApprovalStatus: true },
    });
    const roster = new Map(rows.map((r) => [r.date.toISOString().slice(0, 10), r]));
    const offDays: string[] = [];
    for (let d = new Date(start); d <= end; d.setUTCDate(d.getUTCDate() + 1)) {
      if (countWorkingDays(d, d, employee as any, false, roster as any, holidays) === 0) offDays.push(d.toISOString().slice(0, 10));
    }
    return { offDays };
  }

  private async getHolidayDates(companyId: number, start: Date, end: Date): Promise<Set<string>> {
    const holidays = await this.prisma.holiday.findMany({
      where: {
        companyId,
        date: { gte: start, lte: end }
      },
      select: { date: true }
    });
    const set = new Set<string>();
    holidays.forEach(h => set.add(h.date.toISOString().split('T')[0]));
    return set;
  }

  /**
   * Leave details window context (#24b, 19 Nov 2026): balance before/after for
   * that type, colleagues in the same department off on overlapping dates,
   * who raised it, and the status history from the audit log. Read-only.
   */
  async getRequestContext(companyId: number, actor: { role: string; employeeId: number | null }, id: number) {
    const r = await this.prisma.leaveRequest.findFirst({
      where: { id, employee: { companyId } },
      select: { id: true, employeeId: true, leaveTypeId: true, startDate: true, endDate: true, isHalfDay: true, status: true, createdAt: true, updatedAt: true,
        rejectionReason: true,
        employee: { select: { departmentId: true, managerId: true } },
        leaveType: { select: { name: true, isPaid: true } },
        raisedBy: { select: { email: true, employee: { select: { firstName: true, lastName: true } } } },
        approvedBy: { select: { email: true, employee: { select: { firstName: true, lastName: true } } } } },
    });
    if (!r) throw new NotFoundException('Leave request not found');
    const isAdmin = ['SUPERADMIN', 'ADMIN', 'HR'].includes(actor.role);
    if (!isAdmin && actor.employeeId !== r.employeeId && r.employee?.managerId !== actor.employeeId) {
      throw new ForbiddenException('You cannot view this leave request.');
    }
    const days = r.isHalfDay ? 0.5 : Math.max(1, Math.round((r.endDate.getTime() - r.startDate.getTime()) / 86400000) + 1);
    const year = r.startDate.getUTCFullYear();
    const bal = await this.prisma.leaveBalance.findFirst({ where: { employeeId: r.employeeId, leaveTypeId: r.leaveTypeId, year }, select: { allocated: true, used: true } });
    let balance: any = null;
    if (bal && r.leaveType?.isPaid !== false) {
      const remaining = Number(bal.allocated) - Number(bal.used);
      // An approved leave is already inside `used`; a pending one is not yet.
      const before = r.status === 'APPROVED' ? remaining + days : remaining;
      const after = r.status === 'APPROVED' ? remaining : remaining - days;
      balance = { type: r.leaveType?.name, allocated: Number(bal.allocated), before, after, days, counted: r.status === 'APPROVED' };
    }
    const teamOff = r.employee?.departmentId ? await this.prisma.leaveRequest.findMany({
      where: { id: { not: r.id }, employeeId: { not: r.employeeId }, status: { in: ['APPROVED', 'PENDING'] }, deletedAt: null,
        startDate: { lte: r.endDate }, endDate: { gte: r.startDate },
        employee: { companyId, departmentId: r.employee.departmentId } },
      select: { id: true, startDate: true, endDate: true, isHalfDay: true, status: true, leaveType: { select: { name: true } },
        employee: { select: { id: true, firstName: true, lastName: true, avatarUrl: true, designation: { select: { name: true } } } } },
      orderBy: { startDate: 'asc' }, take: 12,
    }) : [];
    const name = (u: any) => u?.employee ? `${u.employee.firstName} ${u.employee.lastName ?? ''}`.trim() : u?.email ?? null;
    const timeline: { label: string; at: Date | null; by: string | null; note?: string | null }[] = [
      { label: r.raisedBy ? 'Applied on behalf' : 'Applied', at: r.createdAt, by: name(r.raisedBy) },
    ];
    if (r.status !== 'PENDING') {
      timeline.push({ label: r.status === 'APPROVED' ? 'Approved' : r.status === 'REJECTED' ? 'Rejected' : 'Cancelled',
        at: r.updatedAt, by: r.status === 'CANCELLED' ? null : name(r.approvedBy), note: r.status === 'REJECTED' ? r.rejectionReason : null });
    }
    return { days, balance, teamOff, raisedBy: name(r.raisedBy), timeline };
  }
}
