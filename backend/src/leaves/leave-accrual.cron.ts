import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';

import { PrismaService } from '../prisma/prisma.service';
import { istDateKey } from '../common/timezone.util';
import { CL_SL_POLICY, clSlKind, monthlyClSlActive } from './cl-sl-policy';

/**
 * Leave accrual and the new year's opening allocation.
 *
 * Replaces a `setInterval(…, 24h)` in LeavesService that measured 24 hours from
 * process start and then returned early unless that tick happened to land on
 * the 1st of a month. Every deploy and every pm2 restart reset the clock, so it
 * almost never fired — and nothing recorded that a period had been credited, so
 * two runs would have credited twice.
 *
 * Now: a one-minute tick, IST calendar dates (the rest of the app is IST-fixed
 * for exactly this reason — the server's own timezone is not to be trusted),
 * and idempotency held in the database rather than in memory, so a restart
 * mid-run cannot double-credit.
 *
 * Nothing rolls over. Leave belongs to the year it was granted in; what is left
 * at the end of it is bought back on that year's last payslip (see
 * PayrollService.settleLeaveEncashment) and the new year opens with a fresh
 * allocation rather than an inherited one.
 */
import { EXCLUDE_NO_PAID_LEAVE } from './no-paid-leave';
@Injectable()
export class LeaveAccrualCron implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(LeaveAccrualCron.name);
  private timer: NodeJS.Timeout;
  private isProcessing = false;

  constructor(private prisma: PrismaService) {}

  onModuleInit() {
    // setInterval rather than @nestjs/schedule, which is not installed —
    // matching MissedClockOutCron and TicketTimerSweepCron.
    this.timer = setInterval(() => this.tick(), 60 * 1000);
    // Sweep on boot too. Unlike the attendance sweep this is safe to repeat:
    // every write is guarded by a period stamp, so a boot on the 1st credits
    // at most once no matter how many times the process restarts.
    this.tick();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  private tick() {
    if (this.isProcessing) return;
    this.isProcessing = true;
    this.run()
      .catch((err) => this.logger.error(`Leave accrual run failed: ${err.message}`))
      .finally(() => { this.isProcessing = false; });
  }

  /** IST calendar fields for an instant, via the UTC-midnight key. */
  private istParts(now: Date) {
    const key = istDateKey(now);
    return {
      year: key.getUTCFullYear(),
      month: key.getUTCMonth() + 1, // 1-12
      day: key.getUTCDate(),
    };
  }

  async run(now: Date = new Date()) {
    const { year, month, day } = this.istParts(now);
    if (day !== 1) return { accrued: 0, opened: 0 };

    // Open the year before accruing: a YEARLY type credits on 1 January too,
    // and it has to credit onto the row this just created, not miss it and
    // leave the employee a year short.
    const opened = month === 1 ? await this.openYear(year) : 0;
    const accrued = await this.processAccruals(year, month);
    const clSl = await this.processClSlAccrual(year, month);
    return { accrued: accrued + clSl, opened };
  }

  /**
   * Credit MONTHLY types on the 1st of every month, YEARLY types on 1 January.
   *
   * Note for whoever reads the logs and sees nothing: every live LeaveType
   * currently has accrualAmount 0, so nothing is credited until somebody sets
   * an amount. Days are allocated up front via defaultDays instead.
   */
  async processAccruals(year: number, month: number): Promise<number> {
    const types = await this.prisma.leaveType.findMany({
      where: { accrualAmount: { gt: 0 }, accrualFrequency: { in: ['MONTHLY', 'YEARLY'] } },
      select: { id: true, name: true, accrualFrequency: true, accrualAmount: true, companyId: true },
    });

    let credited = 0;
    for (const type of types) {
      // #23: CL/SL under the monthly policy are handled by processClSlAccrual.
      if (clSlKind(type.name) && monthlyClSlActive(year, type.companyId)) continue;
      if (type.accrualFrequency === 'YEARLY' && month !== 1) continue;

      const period = type.accrualFrequency === 'MONTHLY'
        ? `${year}-${String(month).padStart(2, '0')}`
        : `${year}`;

      // One statement does the credit AND the stamp, so concurrent or repeated
      // runs match zero rows the second time. The explicit null branch matters:
      // `{ not: period }` compiles to NOT (col = 'x'), which is NULL — and so
      // excludes every row that has never accrued.
      const res = await this.prisma.leaveBalance.updateMany({
        where: {
          leaveTypeId: type.id,
          year,
          locked: false, // "Cannot edit" balances are fixed by hand (19 Nov 2026)
          employee: { isCompanyAccount: false }, // shared company logins accrue nothing
          OR: [{ lastAccruedPeriod: null }, { lastAccruedPeriod: { not: period } }],
        },
        data: {
          allocated: { increment: type.accrualAmount },
          lastAccruedPeriod: period,
        },
      });

      if (res.count) {
        credited += res.count;
        this.logger.log(`Accrued ${type.accrualAmount} to ${res.count} balance(s) of "${type.name}" for ${period}`);
      }
    }
    return credited;
  }

  /**
   * #23 (23 Nov 2026): +1.5 CL and +1.5 SL on the 1st of each month, up to the
   * year's cap (10 / 8), from 2027 for the policy companies. Idempotent per
   * month via lastAccruedPeriod, like processAccruals. Rows are created for
   * eligible people who have none yet (joined or confirmed mid-year).
   */
  async processClSlAccrual(year: number, month: number): Promise<number> {
    const period = `${year}-${String(month).padStart(2, '0')}`;
    const monthStart = new Date(Date.UTC(year, month - 1, 1));
    let credited = 0;
    for (const companyId of CL_SL_POLICY.companyIds) {
      if (!monthlyClSlActive(year, companyId)) continue;
      const types = (await this.prisma.leaveType.findMany({ where: { companyId }, select: { id: true, name: true } }))
        .map((t) => ({ ...t, kind: clSlKind(t.name) }))
        .filter((t): t is { id: number; name: string; kind: 'CL' | 'SL' } => !!t.kind);
      if (!types.length) continue;

      // Eligible: real, active, not separated, not on an open probation, and
      // (if confirmed) confirmed before this month began.
      const people = await this.prisma.employee.findMany({
        where: {
          companyId, isCompanyAccount: false,
          user: { status: { notIn: ['SUSPENDED', 'INACTIVE', 'BLOCKED'] } },
          offboardingStatus: { not: 'SEPARATED' },
          NOT: { probationEndDate: { not: null }, probationConfirmedAt: null },
          OR: [{ probationConfirmedAt: null }, { probationConfirmedAt: { lt: monthStart } }],
          AND: [EXCLUDE_NO_PAID_LEAVE], // #27: no paid leave for trainees / interns
        },
        select: { id: true },
      });
      if (!people.length) continue;
      const ids = people.map((p) => p.id);

      for (const type of types) {
        const cap = CL_SL_POLICY.caps[type.kind];
        await this.prisma.leaveBalance.createMany({
          data: ids.map((employeeId) => ({ employeeId, leaveTypeId: type.id, year, allocated: 0, used: 0 })),
          skipDuplicates: true,
        });
        const rows = await this.prisma.leaveBalance.findMany({
          where: {
            leaveTypeId: type.id, year, employeeId: { in: ids }, locked: false,
            OR: [{ lastAccruedPeriod: null }, { lastAccruedPeriod: { not: period } }],
          },
          select: { id: true, allocated: true },
        });
        for (const b of rows) {
          const next = Math.min(cap, Math.round((Number(b.allocated) + CL_SL_POLICY.perMonth) * 100) / 100);
          // Stamp even when already at the cap, so the month is marked done.
          const res = await this.prisma.leaveBalance.updateMany({
            where: { id: b.id, OR: [{ lastAccruedPeriod: null }, { lastAccruedPeriod: { not: period } }] },
            data: { allocated: next, lastAccruedPeriod: period },
          });
          if (res.count && next > Number(b.allocated)) credited++;
        }
        if (rows.length) this.logger.log(`CL/SL policy: ${type.name} for ${period} — ${rows.length} balance(s) checked`);
      }
    }
    return credited;
  }

  /**
   * Give every active employee their fresh allocation for the new year.
   *
   * Replaces carry-forward, which rolled the previous year's unused days into
   * the new one. Leave now ends with its year — the leftovers are paid out on
   * the December payslip instead — so January starts from defaultDays and
   * nothing else. What the employee did or did not take last year has no
   * bearing on this number.
   *
   * Types with defaultDays 0 get no row: an unpaid LOP type has no entitlement
   * to allocate, and a row of zeros only makes the quota report noisier.
   */
  async openYear(year: number): Promise<number> {
    const types = await this.prisma.leaveType.findMany({
      where: { defaultDays: { gt: 0 } },
      select: { id: true, name: true, defaultDays: true, companyId: true },
    });
    if (!types.length) return 0;
    // #23: under the monthly policy CL/SL open at 0 and are earned month by month.
    const openingDays = (t: { name: string; defaultDays: number; companyId: number }) =>
      clSlKind(t.name) && monthlyClSlActive(year, t.companyId) ? 0 : t.defaultDays;

    // Suspended staff are off payroll and off the leave register — matching
    // payslip generation, which skips them too.
    const employees = await this.prisma.employee.findMany({
      // People still on probation get no leave; theirs is credited pro-rata
      // when probation is confirmed (LifecycleService.confirmProbation).
      where: { isCompanyAccount: false, user: { status: { not: 'SUSPENDED' } }, NOT: { probationEndDate: { not: null }, probationConfirmedAt: null }, AND: [EXCLUDE_NO_PAID_LEAVE] },
      select: { id: true, companyId: true },
    });
    if (!employees.length) return 0;

    const byCompany = new Map<number, number[]>();
    for (const emp of employees) {
      const list = byCompany.get(emp.companyId) ?? [];
      list.push(emp.id);
      byCompany.set(emp.companyId, list);
    }

    let opened = 0;
    for (const type of types) {
      const employeeIds = byCompany.get(type.companyId) ?? [];
      if (!employeeIds.length) continue;

      // Only the ones that have no row yet. An existing row is left exactly as
      // it is: HR may have already allocated by hand, or granted an exception,
      // and a job that runs on every boot must not overwrite either.
      const existing = await this.prisma.leaveBalance.findMany({
        where: { leaveTypeId: type.id, year, employeeId: { in: employeeIds } },
        select: { employeeId: true },
      });
      const has = new Set(existing.map((b) => b.employeeId));
      const missing = employeeIds.filter((id) => !has.has(id));
      if (!missing.length) continue;

      // skipDuplicates covers the race the read above cannot: two processes
      // both finding the row absent. The unique key is the real guard.
      const res = await this.prisma.leaveBalance.createMany({
        data: missing.map((employeeId) => ({
          employeeId,
          leaveTypeId: type.id,
          year,
          allocated: openingDays(type),
          used: 0,
        })),
        skipDuplicates: true,
      });

      if (res.count) {
        opened += res.count;
        this.logger.log(`Opened ${year} with ${type.defaultDays} day(s) of "${type.name}" for ${res.count} employee(s)`);
      }
    }

    if (opened) this.logger.log(`Opened ${opened} leave balance(s) for ${year}`);
    return opened;
  }
}
