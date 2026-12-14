import { Injectable, BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { STANDARD_MONTH_HOURS } from '../projects.service';

/**
 * Points 16, 18, 21 (30 Nov 2026): planned hours per person on a project.
 *
 * - Plan = total hours per person, optionally split by month.
 * - Hours used = the person's logged time on the project's tasks (same rule as
 *   project cost: rejected timesheet days never count).
 * - ₹ (hours × hourly cost) is shown to the Super Admin only. Everyone else
 *   sees hours. The hourly rate itself never leaves the server for others.
 * - The project lead, project managers and admins change hours directly (no
 *   approval); every change is logged with who, old → new, when and why.
 * - Over-allocation across projects in a month is a warning, never a block.
 */
type Actor = { companyId: number; employeeId: number; role: string };
type MonthSplit = { month: string; hours: number }[];
type RowIn = { employeeId: number; plannedHours: number; months?: MonthSplit | null };

const r2 = (n: number) => Math.round(n * 100) / 100;
/** About 8 h on each Mon–Sat working day; a rough "available" for warnings. */
const HOURS_PER_DAY = 8;

@Injectable()
export class ProjectAllocationsService {
  constructor(private prisma: PrismaService) {}

  private showCost(a: Actor) { return a.role === 'SUPERADMIN'; }
  /**
   * 1 Dec 2026: ₹ cost also for the project's managers (their projects only).
   * The hourly rate itself stays Super Admin only.
   */
  private async canSeeCost(a: Actor, projectId: number | null, pmIds?: any[]): Promise<boolean> {
    if (this.showCost(a)) return true;
    if (a.role === 'FINANCE') return true; // #22 (2 Dec 2026): Finance sees project money too
    if (Array.isArray(pmIds) && pmIds.map(Number).includes(a.employeeId)) return true;
    if (!projectId) return false;
    const m = await this.prisma.projectMember.findFirst({ where: { projectId, employeeId: a.employeeId, role: 'PROJECT_MANAGER' }, select: { id: true } });
    return !!m;
  }

  private async project(companyId: number, id: number) {
    const p = await this.prisma.project.findFirst({
      where: { id, companyId },
      select: { id: true, name: true, leadId: true, startDate: true, endDate: true, budgetAmount: true, currency: true },
    } as any);
    if (!p) throw new NotFoundException('Project not found');
    return p as any;
  }

  private async canEdit(a: Actor, p: any) {
    if (a.role === 'SUPERADMIN' || a.role === 'ADMIN') return true;
    if (p.leadId === a.employeeId) return true;
    const m = await this.prisma.projectMember.findFirst({ where: { projectId: p.id, employeeId: a.employeeId }, select: { role: true } });
    return !!m && ['PROJECT_MANAGER', 'ADMIN'].includes(String(m.role));
  }

  /** "YYYY-MM" keys from start to end (inclusive), at most 36. */
  private monthKeys(start?: Date | string | null, end?: Date | string | null): string[] {
    if (!start || !end) return [];
    const s = new Date(start), e = new Date(end);
    if (isNaN(s.getTime()) || isNaN(e.getTime()) || e < s) return [];
    const out: string[] = [];
    let y = s.getUTCFullYear(), m = s.getUTCMonth();
    while ((y < e.getUTCFullYear() || (y === e.getUTCFullYear() && m <= e.getUTCMonth())) && out.length < 36) {
      out.push(`${y}-${String(m + 1).padStart(2, '0')}`);
      m++; if (m > 11) { m = 0; y++; }
    }
    return out;
  }

  /** Hours per month for one allocation: its split, else the total spread evenly over the project. */
  private spread(plannedHours: number, months: any, start: any, end: any): Map<string, number> {
    const out = new Map<string, number>();
    const split = Array.isArray(months) ? months.filter((x: any) => x && /^\d{4}-\d{2}$/.test(x.month) && Number(x.hours) > 0) : [];
    if (split.length) { for (const x of split) out.set(x.month, (out.get(x.month) || 0) + Number(x.hours)); return out; }
    const keys = this.monthKeys(start, end);
    if (keys.length && plannedHours > 0) for (const k of keys) out.set(k, plannedHours / keys.length);
    return out;
  }

  private availableHours(month: string): number {
    const [y, m] = month.split('-').map(Number);
    const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
    let work = 0;
    for (let d = 1; d <= days; d++) if (new Date(Date.UTC(y, m - 1, d)).getUTCDay() !== 0) work++;
    return work * HOURS_PER_DAY;
  }

  private cleanRows(rows: any): RowIn[] {
    if (!Array.isArray(rows)) throw new BadRequestException('rows must be a list');
    const seen = new Set<number>();
    const out: RowIn[] = [];
    for (const r of rows) {
      const employeeId = Number(r?.employeeId);
      if (!employeeId || seen.has(employeeId)) continue;
      seen.add(employeeId);
      let months: MonthSplit | null = Array.isArray(r?.months)
        ? r.months.filter((x: any) => /^\d{4}-\d{2}$/.test(String(x?.month)) && Number(x?.hours) > 0).map((x: any) => ({ month: String(x.month), hours: r2(Number(x.hours)) }))
        : null;
      if (months && !months.length) months = null;
      let planned = Number(r?.plannedHours) || 0;
      if (months) planned = r2(months.reduce((s, x) => s + x.hours, 0));
      if (planned < 0 || planned > 100000) throw new BadRequestException('Planned hours look wrong');
      out.push({ employeeId, plannedHours: r2(planned), months });
    }
    return out;
  }

  /** Current hourly cost per person: own rate, else grade rate in force today, else salary ÷ standard month. */
  private async rates(companyId: number, ids: number[]): Promise<Map<number, number | null>> {
    if (!ids.length) return new Map();
    const rows = await this.prisma.$queryRaw<{ id: number; r: number | null }[]>`
      WITH salary AS (
        SELECT ss."employeeId", SUM(ss.amount) AS monthly
          FROM "SalaryStructure" ss JOIN "SalaryComponent" sc ON sc.id = ss."componentId"
         WHERE sc.type = 'EARNING' GROUP BY ss."employeeId"
      ), person AS (
        SELECT e.id, e."companyId", e."hourlyCostRate" AS own,
               CASE WHEN s.monthly > 0 THEN s.monthly / ${Prisma.raw(String(STANDARD_MONTH_HOURS) + '.0')} END AS fromSalary,
               CASE WHEN e."payType" = 'EMPLOYEE' AND s.monthly > 0 THEN (
                 SELECT g.name FROM "SalaryGrade" g
                  WHERE g."companyId" = e."companyId" AND s.monthly >= g."minGross" AND (g."maxGross" IS NULL OR s.monthly <= g."maxGross")
                  ORDER BY g.position, g."minGross" LIMIT 1) END AS grade
          FROM "Employee" e LEFT JOIN salary s ON s."employeeId" = e.id
         WHERE e."companyId" = ${companyId} AND e.id IN (${Prisma.join(ids)})
      )
      SELECT pe.id, COALESCE(pe.own,
        (SELECT gr.rate FROM "GradeCostRate" gr WHERE gr."companyId" = pe."companyId" AND gr."gradeName" IS NOT DISTINCT FROM pe.grade
           AND gr."effectiveFrom" <= CURRENT_DATE ORDER BY gr."effectiveFrom" DESC, gr.id DESC LIMIT 1),
        pe.fromSalary) AS r
        FROM person pe`;
    return new Map(rows.map(x => [Number(x.id), x.r == null ? null : Number(x.r)]));
  }

  /** Logged hours and cost per person on this project (dated rates, rejected days excluded). */
  private async used(companyId: number, projectId: number) {
    const settings = await this.prisma.systemSetting.findUnique({ where: { companyId }, select: { timesheetApprovalRequired: true } });
    const strict = settings?.timesheetApprovalRequired ?? false;
    const rows = await this.prisma.$queryRaw<{ employeeId: number; minutes: bigint | null; cost: number | null }[]>`
      WITH salary AS (
        SELECT ss."employeeId", SUM(ss.amount) AS monthly
          FROM "SalaryStructure" ss JOIN "SalaryComponent" sc ON sc.id = ss."componentId"
         WHERE sc.type = 'EARNING' GROUP BY ss."employeeId"
      ), person AS (
        SELECT e.id, e."companyId", e."hourlyCostRate" AS own,
               CASE WHEN s.monthly > 0 THEN s.monthly / ${Prisma.raw(String(STANDARD_MONTH_HOURS) + '.0')} END AS fromSalary,
               CASE WHEN e."payType" = 'EMPLOYEE' AND s.monthly > 0 THEN (
                 SELECT g.name FROM "SalaryGrade" g
                  WHERE g."companyId" = e."companyId" AND s.monthly >= g."minGross" AND (g."maxGross" IS NULL OR s.monthly <= g."maxGross")
                  ORDER BY g.position, g."minGross" LIMIT 1) END AS grade
          FROM "Employee" e LEFT JOIN salary s ON s."employeeId" = e.id
      )
      SELECT t."employeeId" AS "employeeId",
             SUM(COALESCE(t."durationMin", 0)) AS minutes,
             SUM(COALESCE(t."durationMin", 0) / 60.0 * COALESCE(rt.r, 0)) AS cost
        FROM "IssueTimeLog" t
        JOIN "Issue" i ON i.id = t."issueId"
        JOIN person pe ON pe.id = t."employeeId"
        CROSS JOIN LATERAL (
          SELECT COALESCE(pe.own,
            (SELECT gr.rate FROM "GradeCostRate" gr WHERE gr."companyId" = pe."companyId" AND gr."gradeName" IS NOT DISTINCT FROM pe.grade
               AND gr."effectiveFrom" <= (t."startedAt")::date ORDER BY gr."effectiveFrom" DESC, gr.id DESC LIMIT 1),
            pe.fromSalary) AS r
        ) rt
        LEFT JOIN "TimesheetDay" d ON d."employeeId" = t."employeeId" AND d."date" = (t."startedAt")::date
       WHERE i."projectId" = ${projectId}
         AND ${strict ? Prisma.sql`d."status" = 'APPROVED'` : Prisma.sql`(d."status" IS NULL OR d."status" <> 'REJECTED')`}
       GROUP BY t."employeeId"`;
    return new Map(rows.map(x => [Number(x.employeeId), { hours: r2(Number(x.minutes ?? 0) / 60), cost: r2(Number(x.cost ?? 0)) }]));
  }

  /** People planned past their month's available hours, counting their other projects too. */
  private async overload(companyId: number, rows: RowIn[], projectId: number | null, start: any, end: any) {
    const ids = rows.map(r => r.employeeId);
    if (!ids.length) return [];
    const others = await this.prisma.projectAllocation.findMany({
      where: { companyId, employeeId: { in: ids }, ...(projectId ? { projectId: { not: projectId } } : {}) },
    });
    const projIds = [...new Set(others.map(o => o.projectId))];
    const projs = projIds.length ? await this.prisma.project.findMany({ where: { id: { in: projIds } }, select: { id: true, name: true, startDate: true, endDate: true, status: true } as any }) : [];
    const pmap = new Map((projs as any[]).map(p => [p.id, p]));
    const emps = await this.prisma.employee.findMany({ where: { id: { in: ids } }, select: { id: true, firstName: true, lastName: true } });
    const names = new Map(emps.map(e => [e.id, `${e.firstName} ${e.lastName || ''}`.trim()]));
    const warnings: { employeeId: number; name: string; month: string; planned: number; available: number; elsewhere: number }[] = [];
    for (const r of rows) {
      const mine = this.spread(r.plannedHours, r.months, start, end);
      const elsewhere = new Map<string, number>();
      for (const o of others.filter(o => o.employeeId === r.employeeId)) {
        const p: any = pmap.get(o.projectId);
        if (!p || ['ARCHIVED', 'CANCELLED', 'COMPLETED'].includes(String(p.status))) continue;
        for (const [k, h] of this.spread(o.plannedHours, o.months, p.startDate, p.endDate)) elsewhere.set(k, (elsewhere.get(k) || 0) + h);
      }
      for (const [month, h] of mine) {
        const other = elsewhere.get(month) || 0;
        const available = this.availableHours(month);
        if (h + other > available) warnings.push({ employeeId: r.employeeId, name: names.get(r.employeeId) || `#${r.employeeId}`, month, planned: r2(h + other), available, elsewhere: r2(other) });
      }
    }
    return warnings;
  }

  /** Live check for the wizard / edit form: totals, overload warnings, and (Super Admin) cost. */
  async check(a: Actor, body: { projectId?: number; startDate?: string; endDate?: string; budgetAmount?: number; rows: any[]; pmIds?: any[] }) {
    const rows = this.cleanRows(body.rows);
    let start: any = body.startDate || null, end: any = body.endDate || null, budget = Number(body.budgetAmount) || 0;
    const projectId = Number(body.projectId) || null;
    if (projectId) {
      const p = await this.project(a.companyId, projectId);
      start = start || p.startDate; end = end || p.endDate; budget = budget || Number(p.budgetAmount) || 0;
    }
    const warnings = await this.overload(a.companyId, rows, projectId, start, end);
    const monthTotals: Record<string, number> = {};
    for (const r of rows) for (const [k, h] of this.spread(r.plannedHours, r.months, start, end)) monthTotals[k] = r2((monthTotals[k] || 0) + h);
    const totalHours = r2(rows.reduce((s, r) => s + r.plannedHours, 0));
    const seeCost = await this.canSeeCost(a, projectId, body.pmIds);
    const rateToo = this.showCost(a);
    const out: any = { totalHours, monthTotals, warnings, showCost: seeCost, showRate: rateToo };
    if (seeCost) {
      const rates = await this.rates(a.companyId, rows.map(r => r.employeeId));
      const lines = rows.map(r => { const rate = rates.get(r.employeeId) ?? null; return { employeeId: r.employeeId, hourlyCost: rate == null ? null : (rateToo ? r2(rate) : -1), cost: rate == null ? null : r2(rate * r.plannedHours) }; });
      const totalCost = r2(lines.reduce((s, l) => s + (l.cost || 0), 0));
      const monthCost: Record<string, number> = {};
      for (const r of rows) { const rate = rates.get(r.employeeId) || 0; for (const [k, h] of this.spread(r.plannedHours, r.months, start, end)) monthCost[k] = r2((monthCost[k] || 0) + h * rate); }
      if (!rateToo) for (const l of lines as any[]) if (l.hourlyCost === -1) l.hourlyCost = undefined;
      Object.assign(out, { lines, totalCost, monthCost, budget, remaining: budget ? r2(budget - totalCost) : null, overBudget: budget > 0 && totalCost > budget, unrated: lines.filter(l => l.cost == null).map(l => l.employeeId) });
    }
    return out;
  }

  async get(a: Actor, projectId: number) {
    const p = await this.project(a.companyId, projectId);
    const [allocs, used, logs, canEdit] = await Promise.all([
      this.prisma.projectAllocation.findMany({ where: { projectId } }),
      this.used(a.companyId, projectId),
      this.prisma.projectAllocationLog.findMany({ where: { projectId }, orderBy: { createdAt: 'desc' }, take: 200 }),
      this.canEdit(a, p),
    ]);
    // 14 Dec 2026: hours already put in tasks per person, counted the way the
    // Create task check counts them (allocation-guard): every task on this
    // project that is not archived, where the person is assignee or a member,
    // estimate + extra hours. Planned − this = what a PM can still assign.
    const issues = await this.prisma.issue.findMany({
      where: { projectId, isArchived: false },
      select: { assigneeId: true, estimatedHours: true, additionalHours: true, members: { select: { employeeId: true } } },
    });
    const inTasks = new Map<number, { hours: number; count: number }>();
    for (const t of issues as any[]) {
      const h = (Number(t.estimatedHours) || 0) + (Number(t.additionalHours) || 0);
      const who = new Set<number>([...(t.assigneeId ? [t.assigneeId] : []), ...(t.members || []).map((m: any) => m.employeeId)]);
      for (const id of who) { const c = inTasks.get(id) || { hours: 0, count: 0 }; c.hours += h; c.count += 1; inTasks.set(id, c); }
    }
    const ids = [...new Set([...allocs.map(x => x.employeeId), ...used.keys(), ...inTasks.keys()])];
    const emps = ids.length ? await this.prisma.employee.findMany({ where: { id: { in: ids } }, select: { id: true, firstName: true, lastName: true, avatarUrl: true, designation: { select: { name: true } } } }) : [];
    const byId = new Map(emps.map(e => [e.id, e]));
    const showCost = await this.canSeeCost(a, projectId);
    const rateToo = this.showCost(a);
    const rates = showCost ? await this.rates(a.companyId, ids) : new Map<number, number | null>();
    const rows = ids.map(id => {
      const al = allocs.find(x => x.employeeId === id);
      const u = used.get(id) || { hours: 0, cost: 0 };
      const e: any = byId.get(id);
      const planned = al?.plannedHours ?? 0;
      const row: any = {
        employeeId: id, name: e ? `${e.firstName} ${e.lastName || ''}`.trim() : `#${id}`, avatarUrl: e?.avatarUrl || null, designation: e?.designation?.name || null,
        planned: !!al, plannedHours: planned, months: al?.months || null, usedHours: u.hours,
        remainingHours: r2(planned - u.hours), pctUsed: planned > 0 ? Math.round((u.hours / planned) * 100) : null,
        taskHours: r2(inTasks.get(id)?.hours || 0), taskCount: inTasks.get(id)?.count || 0,
        freeToAssign: r2(planned - (inTasks.get(id)?.hours || 0)),
      };
      if (showCost) { const rate = rates.get(id) ?? null; Object.assign(row, { hourlyCost: rate == null || !rateToo ? null : r2(rate), plannedCost: rate == null ? null : r2(rate * planned), usedCost: u.cost }); }
      return row;
    }).sort((x, y) => Number(y.planned) - Number(x.planned) || y.plannedHours - x.plannedHours || y.usedHours - x.usedHours);
    const totals: any = { plannedHours: r2(rows.reduce((s, r) => s + r.plannedHours, 0)), usedHours: r2(rows.reduce((s, r) => s + r.usedHours, 0)),
      taskHours: r2(rows.reduce((s, r) => s + r.taskHours, 0)), freeToAssign: r2(rows.reduce((s, r) => s + r.freeToAssign, 0)) };
    if (showCost) Object.assign(totals, { plannedCost: r2(rows.reduce((s, r) => s + (r.plannedCost || 0), 0)), usedCost: r2(rows.reduce((s, r) => s + (r.usedCost || 0), 0)), budget: Number(p.budgetAmount) || 0 });
    const warnings = await this.overload(a.companyId, allocs.map(x => ({ employeeId: x.employeeId, plannedHours: x.plannedHours, months: x.months as any })), projectId, p.startDate, p.endDate);
    const history = logs.map(l => ({ ...l, name: (byId.get(l.employeeId) as any) ? `${(byId.get(l.employeeId) as any).firstName} ${(byId.get(l.employeeId) as any).lastName || ''}`.trim() : `#${l.employeeId}` }));
    return { canEdit, showCost, showRate: rateToo, rows, totals, warnings, history, months: this.monthKeys(p.startDate, p.endDate) };
  }

  /** Replace the plan. People left out are removed. Each difference is logged. */
  async save(a: Actor, projectId: number, body: { rows: any[]; reason?: string; initial?: boolean }) {
    const p = await this.project(a.companyId, projectId);
    if (!(await this.canEdit(a, p))) throw new ForbiddenException('Only the project lead, a project manager or an admin can change planned hours.');
    const rows = this.cleanRows(body.rows);
    const existing = await this.prisma.projectAllocation.findMany({ where: { projectId } });
    const reason = String(body.reason || '').trim() || (body.initial || !existing.length ? 'Initial plan' : '');
    const same = (x: any, y: any) => JSON.stringify(x || null) === JSON.stringify(y || null);
    const changes = rows.filter(r => { const e = existing.find(x => x.employeeId === r.employeeId); return !e || e.plannedHours !== r.plannedHours || !same(e.months, r.months); });
    const removed = existing.filter(e => !rows.some(r => r.employeeId === e.employeeId));
    if (!changes.length && !removed.length) return this.get(a, projectId);
    if (!reason) throw new BadRequestException('Say why the hours are changing.');
    const me = await this.prisma.employee.findFirst({ where: { id: a.employeeId }, select: { firstName: true, lastName: true } });
    const by = { changedById: a.employeeId, changedByName: me ? `${me.firstName} ${me.lastName || ''}`.trim() : null };
    await this.prisma.$transaction(async tx => {
      for (const r of changes) {
        const e = existing.find(x => x.employeeId === r.employeeId);
        await tx.projectAllocation.upsert({
          where: { projectId_employeeId: { projectId, employeeId: r.employeeId } },
          update: { plannedHours: r.plannedHours, months: (r.months as any) ?? Prisma.DbNull },
          create: { companyId: a.companyId, projectId, employeeId: r.employeeId, plannedHours: r.plannedHours, months: (r.months as any) ?? Prisma.DbNull },
        });
        await tx.projectAllocationLog.create({ data: {
          companyId: a.companyId, projectId, employeeId: r.employeeId, action: e ? 'CHANGED' : 'ADDED',
          oldHours: e?.plannedHours ?? null, newHours: r.plannedHours, oldMonths: (e?.months as any) ?? Prisma.DbNull, newMonths: (r.months as any) ?? Prisma.DbNull, reason, ...by,
        } });
      }
      for (const e of removed) {
        await tx.projectAllocation.delete({ where: { id: e.id } });
        await tx.projectAllocationLog.create({ data: { companyId: a.companyId, projectId, employeeId: e.employeeId, action: 'REMOVED', oldHours: e.plannedHours, newHours: null, oldMonths: (e.months as any) ?? Prisma.DbNull, reason, ...by } });
      }
    });
    return this.get(a, projectId);
  }
}
