import { Injectable, BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { STANDARD_MONTH_HOURS } from '../projects.service';

/**
 * Point 22 (1 Dec 2026): delivery report — internal, Super Admin only.
 * One project in detail, or a one-page summary of all projects, for a period.
 * Cost = logged hours × the person's hourly cost on that day (same rule as
 * project cost: rejected timesheet days never count).
 */
type Actor = { companyId: number; employeeId: number; role: string };
const DAY = 86400000;
const IST = 330 * 60000;
const r2 = (n: number) => Math.round(n * 100) / 100;

@Injectable()
export class ProjectReportService {
  constructor(private prisma: PrismaService) {}

  private assert(a: Actor) { if (a.role !== 'SUPERADMIN') throw new ForbiddenException('Only the Super Admin can open delivery reports.'); }
  private today() { return new Date(Date.now() + IST).toISOString().slice(0, 10); }
  private d(ymd: string) { return new Date(`${ymd}T00:00:00.000Z`); }
  private period(from?: string, to?: string) {
    const ok = (v?: string) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);
    const t = ok(to) ? to! : this.today();
    const f = ok(from) ? from! : t;
    if (f > t) throw new BadRequestException('"From" is after "To".');
    const days = Math.round((this.d(t).getTime() - this.d(f).getTime()) / DAY) + 1;
    if (days > 400) throw new BadRequestException('Pick a period of at most about a year.');
    // Timestamps: IST day boundaries.
    const start = new Date(this.d(f).getTime() - IST), end = new Date(this.d(t).getTime() + DAY - IST - 1);
    const nextFrom = new Date(this.d(t).getTime() + DAY).toISOString().slice(0, 10);
    const nextTo = new Date(this.d(t).getTime() + days * DAY).toISOString().slice(0, 10);
    return { from: f, to: t, days, start, end, nextFrom, nextTo };
  }

  /** Minutes and cost per project and person; optional time window. */
  private async cost(projectIds: number[], start?: Date, end?: Date) {
    if (!projectIds.length) return [] as { projectId: number; employeeId: number; minutes: number; cost: number; unratedMin: number }[];
    const win = start && end ? Prisma.sql`AND t."startedAt" >= ${start} AND t."startedAt" <= ${end}` : Prisma.empty;
    const rows = await this.prisma.$queryRaw<{ projectId: number; employeeId: number; minutes: bigint | null; cost: number | null; unrated: number | null }[]>`
      WITH salary AS (
        SELECT ss."employeeId", SUM(ss.amount) AS monthly FROM "SalaryStructure" ss JOIN "SalaryComponent" sc ON sc.id = ss."componentId"
         WHERE sc.type = 'EARNING' GROUP BY ss."employeeId"
      ), person AS (
        SELECT e.id, e."companyId", e."hourlyCostRate" AS own,
               CASE WHEN s.monthly > 0 THEN s.monthly / ${Prisma.raw(String(STANDARD_MONTH_HOURS) + '.0')} END AS fromSalary,
               CASE WHEN e."payType" = 'EMPLOYEE' AND s.monthly > 0 THEN (
                 SELECT g.name FROM "SalaryGrade" g WHERE g."companyId" = e."companyId" AND s.monthly >= g."minGross" AND (g."maxGross" IS NULL OR s.monthly <= g."maxGross")
                  ORDER BY g.position, g."minGross" LIMIT 1) END AS grade
          FROM "Employee" e LEFT JOIN salary s ON s."employeeId" = e.id
      )
      SELECT i."projectId" AS "projectId", t."employeeId" AS "employeeId", SUM(COALESCE(t."durationMin",0)) AS minutes,
             SUM(COALESCE(t."durationMin",0) / 60.0 * COALESCE(rt.r, 0)) AS cost,
             SUM(CASE WHEN rt.r IS NULL OR rt.r = 0 THEN COALESCE(t."durationMin",0) ELSE 0 END) AS unrated
        FROM "IssueTimeLog" t JOIN "Issue" i ON i.id = t."issueId" JOIN person pe ON pe.id = t."employeeId"
        CROSS JOIN LATERAL (SELECT COALESCE(pe.own,
          (SELECT gr.rate FROM "GradeCostRate" gr WHERE gr."companyId" = pe."companyId" AND gr."gradeName" IS NOT DISTINCT FROM pe.grade
             AND gr."effectiveFrom" <= (t."startedAt")::date ORDER BY gr."effectiveFrom" DESC, gr.id DESC LIMIT 1), pe.fromSalary) AS r) rt
        LEFT JOIN "TimesheetDay" d ON d."employeeId" = t."employeeId" AND d."date" = (t."startedAt")::date
       WHERE i."projectId" IN (${Prisma.join(projectIds)}) AND (d."status" IS NULL OR d."status" <> 'REJECTED') ${win}
       GROUP BY i."projectId", t."employeeId"`;
    return rows.map((r) => ({ projectId: Number(r.projectId), employeeId: Number(r.employeeId), minutes: Number(r.minutes ?? 0), cost: Number(r.cost ?? 0), unratedMin: Number(r.unrated ?? 0) }));
  }

  private health(p: any, spent: number, done: number, total: number): string {
    if (p.workStatus === 'FINISHED' || p.status === 'ARCHIVED') return 'closed';
    const budget = Number(p.budgetAmount) || 0;
    if (budget > 0 && spent > budget) return 'over-budget';
    const todayMs = this.d(this.today()).getTime();
    if (p.endDate && p.endDate.getTime() < todayMs) return 'overdue';
    if (budget > 0 && spent / budget >= 0.8) return 'near-budget';
    if (p.startDate && p.endDate && p.endDate > p.startDate && Date.now() > p.startDate.getTime()) {
      const timePct = Math.min(100, ((Date.now() - p.startDate.getTime()) / (p.endDate.getTime() - p.startDate.getTime())) * 100);
      if (timePct > (total ? (done / total) * 100 : 0) + 10) return 'at-risk';
    }
    return 'on-track';
  }
  private slipDays(p: any): number {
    if (!p.endDate || p.workStatus === 'FINISHED') return 0;
    return Math.max(0, Math.floor((this.d(this.today()).getTime() - p.endDate.getTime()) / DAY));
  }
  private nm(e: any) { return e ? `${e.firstName ?? ''} ${e.lastName ?? ''}`.trim() : '—'; }

  /** All projects, one row each. */
  async summary(a: Actor, q: { from?: string; to?: string; includeClosed?: string }) {
    this.assert(a);
    const per = this.period(q.from, q.to);
    const projects = await this.prisma.project.findMany({
      where: { companyId: a.companyId, ...(q.includeClosed === 'true' ? {} : { NOT: [{ status: 'ARCHIVED' }, { workStatus: 'FINISHED' }] }) },
      select: { id: true, name: true, key: true, status: true, workStatus: true, startDate: true, endDate: true, budgetAmount: true, currency: true, lead: { select: { firstName: true, lastName: true, avatarUrl: true } } },
      orderBy: { name: 'asc' }, take: 500,
    });
    const ids = projects.map((p) => p.id);
    const today = this.d(this.today());
    const [all, inPeriod, issues, doneInPeriod, overdue] = await Promise.all([
      this.cost(ids), this.cost(ids, per.start, per.end),
      ids.length ? this.prisma.issue.groupBy({ by: ['projectId', 'status'], where: { projectId: { in: ids }, isArchived: false }, _count: { _all: true } }) : [],
      ids.length ? this.prisma.issue.groupBy({ by: ['projectId'], where: { projectId: { in: ids }, isArchived: false, OR: [{ completedAt: { gte: per.start, lte: per.end } }, { completedAt: null, workCompletedAt: { gte: per.start, lte: per.end } }] }, _count: { _all: true } }) : [],
      ids.length ? this.prisma.issue.groupBy({ by: ['projectId'], where: { projectId: { in: ids }, isArchived: false, status: { notIn: ['DONE', 'CANCELLED'] }, dueDate: { lt: today } }, _count: { _all: true } }) : [],
    ]);
    const rows = projects.map((p) => {
      const sum = (l: any[]) => l.filter((x) => x.projectId === p.id).reduce((s, x) => ({ m: s.m + x.minutes, c: s.c + x.cost }), { m: 0, c: 0 });
      const A = sum(all), P = sum(inPeriod);
      const iss = (issues as any[]).filter((x) => x.projectId === p.id);
      const total = iss.reduce((s, x) => s + x._count._all, 0), done = iss.filter((x) => x.status === 'DONE').reduce((s, x) => s + x._count._all, 0);
      const health = this.health(p, A.c, done, total);
      return {
        id: p.id, name: p.name, key: p.key, lead: this.nm(p.lead), leadAvatar: p.lead?.avatarUrl || null, health, deadline: p.endDate, slipDays: this.slipDays(p),
        budget: Number(p.budgetAmount) || 0, spent: r2(A.c), spentInPeriod: r2(P.c), hoursInPeriod: r2(P.m / 60), unratedHoursInPeriod: r2(inPeriod.filter((x) => x.projectId === p.id).reduce((s, x) => s + x.unratedMin, 0) / 60),
        tasksDone: done, tasksTotal: total, doneInPeriod: (doneInPeriod as any[]).find((x) => x.projectId === p.id)?._count._all ?? 0,
        overdue: (overdue as any[]).find((x) => x.projectId === p.id)?._count._all ?? 0,
      };
    });
    const rank: Record<string, number> = { 'over-budget': 0, overdue: 1, 'at-risk': 2, 'near-budget': 3, 'on-track': 4, closed: 5 };
    rows.sort((x, y) => rank[x.health] - rank[y.health] || y.overdue - x.overdue || y.slipDays - x.slipDays);
    const totals = {
      projects: rows.length, hoursInPeriod: r2(rows.reduce((s, r) => s + r.hoursInPeriod, 0)), spentInPeriod: r2(rows.reduce((s, r) => s + r.spentInPeriod, 0)), unratedHoursInPeriod: r2(rows.reduce((s, r) => s + r.unratedHoursInPeriod, 0)),
      doneInPeriod: rows.reduce((s, r) => s + r.doneInPeriod, 0), overdue: rows.reduce((s, r) => s + r.overdue, 0),
      byHealth: rows.reduce((m: Record<string, number>, r) => ((m[r.health] = (m[r.health] || 0) + 1), m), {}),
    };
    return { period: { from: per.from, to: per.to }, totals, rows };
  }

  /** One project in detail. */
  async project(a: Actor, projectId: number, q: { from?: string; to?: string }) {
    this.assert(a);
    const per = this.period(q.from, q.to);
    const p = await this.prisma.project.findFirst({
      where: { id: projectId, companyId: a.companyId },
      select: { id: true, name: true, key: true, status: true, workStatus: true, startDate: true, endDate: true, budgetAmount: true, currency: true, lead: { select: { firstName: true, lastName: true, avatarUrl: true } }, client: { select: { name: true } } } as any,
    }) as any;
    if (!p) throw new NotFoundException('Project not found');
    const today = this.d(this.today());
    const issueSel = { id: true, key: true, title: true, status: true, dueDate: true, completedAt: true, workCompletedAt: true, estimatedHours: true, phase: { select: { name: true } }, milestone: { select: { name: true } }, assignee: { select: { id: true, firstName: true, lastName: true, avatarUrl: true } } };
    const [all, inPeriod, statusCounts, done, next, overdue, blocked, allocs, milestones, tickets, visits, topTasks] = await Promise.all([
      this.cost([projectId]), this.cost([projectId], per.start, per.end),
      this.prisma.issue.groupBy({ by: ['status'], where: { projectId, isArchived: false }, _count: { _all: true } }),
      this.prisma.issue.findMany({ where: { projectId, isArchived: false, OR: [{ completedAt: { gte: per.start, lte: per.end } }, { completedAt: null, workCompletedAt: { gte: per.start, lte: per.end } }] }, select: issueSel, orderBy: { completedAt: 'asc' }, take: 300 }),
      this.prisma.issue.findMany({ where: { projectId, isArchived: false, status: { notIn: ['DONE', 'CANCELLED'] }, dueDate: { gte: this.d(per.nextFrom), lte: new Date(this.d(per.nextTo).getTime() + DAY - 1) } }, select: issueSel, orderBy: { dueDate: 'asc' }, take: 300 }),
      this.prisma.issue.findMany({ where: { projectId, isArchived: false, status: { notIn: ['DONE', 'CANCELLED'] }, dueDate: { lt: today } }, select: issueSel, orderBy: { dueDate: 'asc' }, take: 300 }),
      this.prisma.issue.findMany({ where: { projectId, isArchived: false, status: { notIn: ['DONE', 'CANCELLED'] }, blockedBy: { some: { dependsOnIssue: { status: { notIn: ['DONE', 'CANCELLED'] } } } } }, select: { ...issueSel, blockedBy: { select: { dependsOnIssue: { select: { key: true, title: true } } } } }, take: 100 }),
      this.prisma.projectAllocation.findMany({ where: { projectId } }),
      this.prisma.projectMilestone.findMany({ where: { projectId }, select: { name: true, dueDate: true, status: true, completedAt: true, percentage: true }, orderBy: { position: 'asc' } }),
      this.prisma.projectTicket.findMany({ where: { projectId, OR: [{ createdAt: { gte: per.start, lte: per.end } }, { reviewedAt: { gte: per.start, lte: per.end } }] }, select: { ticketNumber: true, title: true, status: true, priority: true, createdAt: true, raisedBy: { select: { firstName: true, lastName: true } } }, orderBy: { createdAt: 'desc' }, take: 100 }),
      this.prisma.fieldVisitAttendance.findMany({ where: { request: { projectId }, visitDate: { gte: this.d(per.from), lte: this.d(per.to) } }, select: { visitDate: true, status: true, clockInTime: true, clockOutTime: true, employee: { select: { firstName: true, lastName: true, avatarUrl: true } }, request: { select: { requestNumber: true, location: true } }, journeyFareReceiptUrl: true }, orderBy: { visitDate: 'asc' }, take: 200 }),
      this.prisma.$queryRaw<{ id: number; key: string; title: string; minutes: bigint }[]>`
        SELECT i.id, i.key, i.title, SUM(COALESCE(t."durationMin",0)) AS minutes FROM "IssueTimeLog" t JOIN "Issue" i ON i.id = t."issueId"
         WHERE i."projectId" = ${projectId} AND t."startedAt" >= ${per.start} AND t."startedAt" <= ${per.end}
         GROUP BY i.id, i.key, i.title ORDER BY minutes DESC LIMIT 10`,
    ]);
    const total = statusCounts.reduce((s, x) => s + x._count._all, 0);
    const doneAll = statusCounts.filter((x) => x.status === 'DONE').reduce((s, x) => s + x._count._all, 0);
    const spent = all.reduce((s, x) => s + x.cost, 0);
    const people = new Set<number>([...allocs.map((x) => x.employeeId), ...all.map((x) => x.employeeId)]);
    const emps = people.size ? await this.prisma.employee.findMany({ where: { id: { in: [...people] } }, select: { id: true, firstName: true, lastName: true, avatarUrl: true } }) : [];
    const hours = [...people].map((id) => {
      const emp = emps.find((e) => e.id === id);
      const plan = allocs.find((x) => x.employeeId === id)?.plannedHours ?? 0;
      const A = all.filter((x) => x.employeeId === id), P = inPeriod.filter((x) => x.employeeId === id);
      const usedAll = A.reduce((s, x) => s + x.minutes, 0) / 60, usedP = P.reduce((s, x) => s + x.minutes, 0) / 60;
      return { employeeId: id, name: this.nm(emp), avatarUrl: emp?.avatarUrl || null, planned: plan, loggedAll: r2(usedAll), loggedInPeriod: r2(usedP),
        pctUsed: plan ? Math.round((usedAll / plan) * 100) : null, costAll: r2(A.reduce((s, x) => s + x.cost, 0)), costInPeriod: r2(P.reduce((s, x) => s + x.cost, 0)),
        unratedAll: r2(A.reduce((s, x) => s + x.unratedMin, 0) / 60), unratedInPeriod: r2(P.reduce((s, x) => s + x.unratedMin, 0) / 60) };
    }).filter((h) => h.planned || h.loggedAll).sort((x, y) => y.loggedInPeriod - x.loggedInPeriod || y.loggedAll - x.loggedAll);
    const task = (i: any) => ({ key: i.key, title: i.title, status: i.status, due: i.dueDate, completed: i.completedAt || i.workCompletedAt, phase: i.phase?.name || null, milestone: i.milestone?.name || null, assignee: i.assignee ? this.nm(i.assignee) : null, assigneeAvatar: i.assignee?.avatarUrl || null, estimate: i.estimatedHours });
    const health = this.health(p, spent, doneAll, total);
    return {
      period: { from: per.from, to: per.to, nextFrom: per.nextFrom, nextTo: per.nextTo },
      project: { id: p.id, name: p.name, key: p.key, lead: this.nm(p.lead), leadAvatar: p.lead?.avatarUrl || null, client: p.client?.name || null, start: p.startDate, deadline: p.endDate, currency: p.currency },
      summary: {
        health, slipDays: this.slipDays(p), budget: Number(p.budgetAmount) || 0, spent: r2(spent), remaining: p.budgetAmount ? r2(p.budgetAmount - spent) : null,
        spentInPeriod: r2(inPeriod.reduce((s, x) => s + x.cost, 0)), hoursInPeriod: r2(inPeriod.reduce((s, x) => s + x.minutes, 0) / 60),
        unratedHoursAll: r2(all.reduce((s, x) => s + x.unratedMin, 0) / 60), unratedHoursInPeriod: r2(inPeriod.reduce((s, x) => s + x.unratedMin, 0) / 60),
        plannedHours: r2(allocs.reduce((s, x) => s + x.plannedHours, 0)), loggedHours: r2(all.reduce((s, x) => s + x.minutes, 0) / 60),
        tasksDone: doneAll, tasksTotal: total, doneInPeriod: done.length, overdue: overdue.length, blocked: blocked.length,
      },
      done: done.map(task), next: next.map(task), overdue: overdue.map(task),
      blocked: blocked.map((i: any) => ({ ...task(i), waitingOn: (i.blockedBy || []).map((b: any) => `${b.dependsOnIssue.key} ${b.dependsOnIssue.title}`) })),
      milestones, hours, topTasks: topTasks.map((t) => ({ key: t.key, title: t.title, hours: r2(Number(t.minutes) / 60) })),
      tickets: tickets.map((t) => ({ number: t.ticketNumber, title: t.title, status: t.status, priority: t.priority, raised: t.createdAt, by: this.nm(t.raisedBy) })),
      fieldVisits: visits.map((v) => ({ date: v.visitDate, person: this.nm(v.employee), personAvatar: v.employee?.avatarUrl || null, request: v.request?.requestNumber, location: v.request?.location, status: v.status, in: v.clockInTime, out: v.clockOutTime, receipt: v.journeyFareReceiptUrl })),
    };
  }
}
