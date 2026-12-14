import { BadRequestException, ForbiddenException, Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import * as ExcelJS from 'exceljs';
import { PrismaService } from '../prisma/prisma.service';
import { MailService } from '../mail/mail.service';
import { isSuperAdmin } from '../common/company-roles';
import { istDateKey, istHour } from '../common/timezone.util';
import { isRestDay } from '../common/rest-day';
import { personalDaysOff } from '../common/weekly-offs';

/**
 * Nightly work report (asked 14 Dec 2026).
 *
 * Every working day (Mon–Sat) at 11 PM IST, one Excel per company: for each
 * active person — attendance, hours logged on tasks and tickets against a 9-hour
 * day, what they worked on and under which PM, the evidence they added, and the
 * problems worth a look (no clock-in, no time logged, timers left running).
 *
 * Recipients: every active Super Admin except the Developer Account, plus the
 * fixed addresses below for CES Tech. Read-only: it never changes any record.
 */
const SEND_HOUR = 23;
const EXPECTED_HOURS = 9;
const LONG_TIMER_MIN = 12 * 60;
const MAX_RANGE_DAYS = 62;
const r2 = (n: number) => Math.round((n || 0) * 100) / 100;
const EXTRA_RECIPIENTS: Record<number, string[]> = {
  1: ['info@ces-pl.com', 'surajs@ces-pl.com', 'mohits@ces-pl.com'],
};
const EXCLUDED = ['developer@ces-pl.com'];
const APP_URL = (process.env.FRONTEND_URL || 'https://mira.ces-pl.com').replace(/\/$/, '');

type WorkItem = {
  kind: 'Task' | 'Ticket'; ref: string; title: string; status: string; project: string; pm: string;
  assignee: string; minutes: number; running: boolean; evidence: number; comments: number;
};
type Person = {
  id: number; code: string; name: string; avatar: string | null; designation: string; department: string; manager: string;
  clockIn: Date | null; clockOut: Date | null; attendance: string; onLeave: string;
  /** 'Week off' or 'Holiday: …' when the day is not a working day for them. */
  dayOff: string;
  taskMin: number; ticketMin: number; items: Map<string, WorkItem>;
  evidence: { ref: string; title: string; project: string; file: string; url: string; at: Date }[];
  comments: number; overdue: number; problems: string[];
};

@Injectable()
export class WorkReportService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(WorkReportService.name);
  private timer: NodeJS.Timeout;
  private lastRunKey: string | null = null;
  private running = false;

  constructor(private prisma: PrismaService, private mail: MailService) {}

  onModuleInit() {
    // setInterval rather than @nestjs/schedule, which is not installed (same as the attendance crons).
    // Production only, so a developer's local backend never emails the company.
    if (process.env.NODE_ENV !== 'production') return;
    this.timer = setInterval(() => this.tick(), 60 * 1000);
  }
  onModuleDestroy() { if (this.timer) clearInterval(this.timer); }

  private tick() {
    const now = new Date();
    if (istHour(now) < SEND_HOUR) return;
    const day = istDateKey(now);
    if (day.getUTCDay() === 0) return; // Sunday: no report
    const key = day.toISOString();
    if (this.lastRunKey === key || this.running) return;
    this.lastRunKey = key;
    this.running = true;
    this.sendAll(day)
      .catch((e) => { this.lastRunKey = null; this.logger.error(`Nightly work report failed: ${e?.message}`); })
      .finally(() => { this.running = false; });
  }

  /** Builds and emails the report for every company that has someone to send it to. */
  async sendAll(day: Date) {
    const companies = await this.prisma.company.findMany({ select: { id: true, name: true } });
    for (const c of companies) {
      const to = await this.recipients(c.id);
      if (!to.length) continue;
      const { buffer, people, stats } = await this.build(c.id, day);
      if (!people) continue;
      const label = this.dayLabel(day);
      await this.mail.sendNightlyWorkReportEmail({
        to, subject: `Daily work report — ${label} — ${c.name}`,
        html: this.emailHtml(c.name, label, stats), xlsx: buffer, fileName: `Work-report-${day.toISOString().slice(0, 10)}.xlsx`,
      });
      this.logger.log(`Nightly work report ${label} sent to ${to.length} for company ${c.id}`);
    }
  }

  private async recipients(companyId: number) {
    const admins = await this.prisma.user.findMany({ where: { companyId, role: 'SUPERADMIN', status: 'ACTIVE' }, select: { email: true } });
    const all = [...admins.map((a) => a.email), ...(EXTRA_RECIPIENTS[companyId] || [])]
      .map((e) => (e || '').trim().toLowerCase())
      .filter((e) => e && !EXCLUDED.includes(e));
    return [...new Set(all)];
  }

  // ── Work Report page (Super Admin): any date range ──

  private range(user: any, fromStr?: string, toStr?: string) {
    if (!isSuperAdmin(user?.role)) throw new ForbiddenException('Only a Super Admin can see the work report');
    const ok = (v?: string) => !!v && /^\d{4}-\d{2}-\d{2}$/.test(v);
    const today = istDateKey(new Date());
    let from = ok(fromStr) ? new Date(`${fromStr}T00:00:00.000Z`) : today;
    let to = ok(toStr) ? new Date(`${toStr}T00:00:00.000Z`) : from;
    if (to > today) to = today;
    if (from > to) [from, to] = [to, from];
    const days: Date[] = [];
    for (let d = new Date(from); d <= to; d = new Date(d.getTime() + 86400000)) days.push(d);
    if (days.length > MAX_RANGE_DAYS) throw new BadRequestException(`Pick at most ${MAX_RANGE_DAYS} days at a time`);
    return days;
  }

  private async collectRange(companyId: number, days: Date[]) {
    const out: { day: Date; list: Person[] }[] = [];
    for (let i = 0; i < days.length; i += 4) {
      const chunk = days.slice(i, i + 4);
      const lists = await Promise.all(chunk.map((d) => this.collect(companyId, d)));
      chunk.forEach((day, k) => out.push({ day, list: lists[k] }));
    }
    return out;
  }

  /** Project Managers, and for each the people on their projects (including themselves). */
  private async pmTeams(companyId: number) {
    const rows = await this.prisma.projectMember.findMany({
      where: { project: { companyId, status: 'ACTIVE', isSystem: false } },
      select: { projectId: true, employeeId: true, role: true, employee: { select: { firstName: true, lastName: true, avatarUrl: true } } },
    });
    const pmsOf = new Map<number, Set<number>>(); // projectId -> PM ids
    const names = new Map<number, string>();
    const avatars = new Map<number, string | null>();
    for (const r of rows) if (r.role === 'PROJECT_MANAGER') {
      if (!pmsOf.has(r.projectId)) pmsOf.set(r.projectId, new Set());
      pmsOf.get(r.projectId)!.add(r.employeeId);
      names.set(r.employeeId, `${r.employee.firstName || ''} ${r.employee.lastName || ''}`.trim());
      avatars.set(r.employeeId, r.employee.avatarUrl || null);
    }
    const pmIdsOf = new Map<number, Set<number>>(); // employeeId -> their PMs
    for (const r of rows) for (const pm of pmsOf.get(r.projectId) || []) {
      if (!pmIdsOf.has(r.employeeId)) pmIdsOf.set(r.employeeId, new Set());
      pmIdsOf.get(r.employeeId)!.add(pm);
    }
    const pms = [...names.entries()].map(([id, name]) => ({ id, name, avatarUrl: avatars.get(id) || null })).sort((a, b) => a.name.localeCompare(b.name));
    return { pms, pmIdsOf };
  }

  /** Keeps only one person, or one PM's team, when the page asks for it. */
  private filterData(data: { day: Date; list: Person[] }[], keep: ((id: number) => boolean) | null) {
    return keep ? data.map((d) => ({ day: d.day, list: d.list.filter((p) => keep(p.id)) })) : data;
  }
  private async keeper(companyId: number, employeeId?: string, pmId?: string) {
    const emp = Number(employeeId) || 0, pm = Number(pmId) || 0;
    if (!emp && !pm) return null;
    const team = pm ? (await this.pmTeams(companyId)).pmIdsOf : null;
    return (id: number) => (!emp || id === emp) && (!pm || !!team!.get(id)?.has(pm));
  }

  /** Per-person totals over the range, plus one row per person per day, for the page. */
  async rangeData(user: any, fromStr?: string, toStr?: string) {
    const days = this.range(user, fromStr, toStr);
    const data = await this.collectRange(user.companyId, days);
    const { pms, pmIdsOf } = await this.pmTeams(user.companyId);
    const rows = this.totals(data).map((t) => ({
      ...t, hours: r2(t.hours), taskHours: r2(t.taskHours), ticketHours: r2(t.ticketHours), shortHours: r2(t.shortHours), avgHours: r2(t.avgHours),
      pmIds: [...(pmIdsOf.get(t.id) || [])],
    }));
    const time = (d: Date | null) => (d ? d.toLocaleTimeString('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit' }) : '');
    const daily = data.flatMap(({ day, list }) => list.map((p) => {
      const min = p.taskMin + p.ticketMin;
      const items = [...p.items.values()].filter((i) => i.minutes > 0);
      const off = p.onLeave === 'On leave' || (!!p.dayOff && !p.clockIn);
      return {
        date: day.toISOString().slice(0, 10), id: p.id,
        attendance: p.onLeave || p.attendance, clockIn: time(p.clockIn), clockOut: time(p.clockOut),
        taskHours: r2(p.taskMin / 60), ticketHours: r2(p.ticketMin / 60), hours: r2(min / 60),
        shortHours: off ? 0 : r2(Math.max(0, EXPECTED_HOURS - min / 60)),
        tasks: items.filter((i) => i.kind === 'Task').length, tickets: items.filter((i) => i.kind === 'Ticket').length,
        work: items.sort((a, b) => b.minutes - a.minutes).map((i) => `${i.ref} (${r2(i.minutes / 60)}h)`).join(', '),
        evidence: p.evidence.length, comments: p.comments, problems: p.problems.join(' · '),
      };
    }));
    return {
      from: days[0].toISOString().slice(0, 10), to: days[days.length - 1].toISOString().slice(0, 10), days: days.length,
      pms, rows, daily,
    };
  }

  async rangeDownload(user: any, fromStr?: string, toStr?: string, employeeId?: string, pmId?: string) {
    const days = this.range(user, fromStr, toStr);
    const data = this.filterData(await this.collectRange(user.companyId, days), await this.keeper(user.companyId, employeeId, pmId));
    const buffer = await this.workbook(data);
    const a = days[0].toISOString().slice(0, 10), b = days[days.length - 1].toISOString().slice(0, 10);
    return { buffer, fileName: a === b ? `Work-report-${a}.xlsx` : `Work-report-${a}-to-${b}.xlsx` };
  }

  private totals(data: { day: Date; list: Person[] }[]) {
    const by = new Map<number, any>();
    for (const { list } of data) {
      for (const p of list) {
        const t = by.get(p.id) || {
          id: p.id, code: p.code, name: p.name, avatarUrl: p.avatar, designation: p.designation, department: p.department, manager: p.manager,
          present: 0, leave: 0, weekOff: 0, noClockIn: 0, noTime: 0, taskMin: 0, ticketMin: 0, tasks: new Set<string>(), tickets: new Set<string>(),
          evidence: 0, comments: 0, longTimers: 0, problems: 0, overdue: 0,
        };
        const tot = p.taskMin + p.ticketMin;
        if (p.clockIn) t.present++;
        if (p.onLeave) t.leave += p.onLeave === 'On leave' ? 1 : 0.5;
        if (p.dayOff) t.weekOff++;
        if (p.problems.includes('No clock-in')) t.noClockIn++;
        if (p.clockIn && tot === 0) t.noTime++;
        t.taskMin += p.taskMin; t.ticketMin += p.ticketMin;
        for (const i of p.items.values()) if (i.minutes > 0) (i.kind === 'Task' ? t.tasks : t.tickets).add(i.ref);
        t.evidence += p.evidence.length; t.comments += p.comments;
        t.longTimers += p.problems.filter((x) => x.startsWith('Timer')).length;
        t.problems += p.problems.length;
        t.overdue = p.overdue; // as of the last day
        by.set(p.id, t);
      }
    }
    return [...by.values()].map((t) => {
      const min = t.taskMin + t.ticketMin;
      return {
        id: t.id, code: t.code, name: t.name, avatarUrl: t.avatarUrl, designation: t.designation, department: t.department, manager: t.manager,
        present: t.present, leave: t.leave, weekOff: t.weekOff, noClockIn: t.noClockIn, noTime: t.noTime,
        taskHours: t.taskMin / 60, ticketHours: t.ticketMin / 60, hours: min / 60,
        avgHours: t.present ? min / 60 / t.present : 0,
        shortHours: Math.max(0, t.present * EXPECTED_HOURS - min / 60),
        tasks: t.tasks.size, tickets: t.tickets.size, evidence: t.evidence, comments: t.comments,
        longTimers: t.longTimers, problems: t.problems, overdue: t.overdue,
      };
    }).sort((a, b) => a.name.localeCompare(b.name));
  }

  private dayLabel(day: Date) {
    return day.toLocaleDateString('en-GB', { timeZone: 'UTC', weekday: 'short', day: '2-digit', month: 'short', year: 'numeric' });
  }

  /** One day's report: Excel + the numbers for the email. `day` is an IST date key. */
  async build(companyId: number, day: Date) {
    const list = await this.collect(companyId, day);
    if (!list.length) return { buffer: Buffer.alloc(0), people: 0, stats: null as any };
    const buffer = await this.workbook([{ day, list }]);
    const stats = {
      people: list.length,
      present: list.filter((p) => p.clockIn).length,
      onLeave: list.filter((p) => p.onLeave).length,
      weekOff: list.filter((p) => p.dayOff && !p.clockIn).length,
      noClockIn: list.filter((p) => p.problems.includes('No clock-in')).length,
      noTime: list.filter((p) => p.clockIn && p.taskMin + p.ticketMin === 0).length,
      hours: list.reduce((a, p) => a + p.taskMin + p.ticketMin, 0) / 60,
      fullDay: list.filter((p) => p.taskMin + p.ticketMin >= EXPECTED_HOURS * 60).length,
      evidence: list.reduce((a, p) => a + p.evidence.length, 0),
      longTimers: list.reduce((a, p) => a + p.problems.filter((x) => x.startsWith('Timer')).length, 0),
      flagged: list.filter((p) => p.problems.length).slice(0, 25).map((p) => ({ name: p.name, avatarUrl: p.avatar, problems: p.problems.join(' · ') })),
    };
    return { buffer, people: list.length, stats };
  }

  /** Everyone's day. `day` is an IST date key (midnight UTC of the IST calendar day). */
  private async collect(companyId: number, day: Date): Promise<Person[]> {
    const from = new Date(day.getTime() - 330 * 60 * 1000); // IST midnight as an instant
    const to = new Date(from.getTime() + 24 * 3600 * 1000);
    const now = new Date();
    const end = now < to ? now : to;
    const nm = (e: any) => (e ? `${e.firstName || ''} ${e.lastName || ''}`.trim() : '');

    const emps = await this.prisma.employee.findMany({
      where: { companyId, user: { status: 'ACTIVE', email: { notIn: EXCLUDED } } },
      select: {
        id: true, firstName: true, lastName: true, employeeCode: true, avatarUrl: true,
        designation: { select: { name: true } }, department: { select: { name: true } },
        manager: { select: { firstName: true, lastName: true } },
        weeklyOffs: true, shift: { select: { workingDays: true } }, branch: { select: { weeklyOffs: true } },
      },
    });
    const people = new Map<number, Person>();
    for (const e of emps) {
      people.set(e.id, {
        id: e.id, code: e.employeeCode || '', name: nm(e), avatar: e.avatarUrl || null, designation: e.designation?.name || '', department: e.department?.name || '',
        manager: nm(e.manager), clockIn: null, clockOut: null, attendance: 'Not clocked in', onLeave: '', dayOff: '',
        taskMin: 0, ticketMin: 0, items: new Map(), evidence: [], comments: 0, overdue: 0, problems: [],
      });
    }
    const ids = [...people.keys()];
    if (!ids.length) return [];

    // Attendance & leave
    const att = await this.prisma.attendance.findMany({ where: { employeeId: { in: ids }, date: day }, select: { employeeId: true, clockIn: true, clockOut: true, status: true, missedClockOut: true } });
    for (const a of att) {
      const p = people.get(a.employeeId)!;
      p.clockIn = a.clockIn; p.clockOut = a.clockOut;
      p.attendance = a.status === 'HALF_DAY' ? 'Half day' : a.status === 'ABSENT' ? 'Absent' : a.clockIn ? 'Present' : 'Not clocked in';
      if (a.clockIn && !a.clockOut) p.problems.push('No clock-out');
    }
    const leaves = await this.prisma.leaveRequest.findMany({
      where: { employeeId: { in: ids }, status: 'APPROVED', deletedAt: null, startDate: { lte: day }, endDate: { gte: day } },
      select: { employeeId: true, isHalfDay: true },
    });
    for (const l of leaves) people.get(l.employeeId)!.onLeave = l.isHalfDay ? 'Half-day leave' : 'On leave';

    // Week offs and holidays — same rule as payroll: the day's roster row, else the
    // shift's working days, else the branch weekly offs (Sunday when unset).
    const [roster, holiday] = await Promise.all([
      this.prisma.shiftRosterEntry.findMany({ where: { employeeId: { in: ids }, date: day }, select: { employeeId: true, isDayOff: true, onsiteApprovalStatus: true } }),
      this.prisma.holiday.findFirst({ where: { companyId, date: { gte: day, lt: new Date(day.getTime() + 86400000) } }, select: { name: true } }),
    ]);
    const rosterBy = new Map(roster.map((r) => [r.employeeId, r]));
    for (const e of emps) {
      const p = people.get(e.id)!;
      if (holiday) { p.dayOff = `Holiday: ${holiday.name}`; continue; }
      const rule = personalDaysOff(e as any);
      if (isRestDay(day, rosterBy.get(e.id) || null, rule.shiftWorkingDays, rule.weeklyOffs)) p.dayOff = 'Week off';
    }

    // PMs by project
    const pmRows = await this.prisma.projectMember.findMany({ where: { role: 'PROJECT_MANAGER', project: { companyId } }, select: { projectId: true, employee: { select: { firstName: true, lastName: true } } } });
    const pms = new Map<number, string[]>();
    for (const r of pmRows) pms.set(r.projectId, [...(pms.get(r.projectId) || []), nm(r.employee)]);
    const pmOf = (projectId?: number | null) => (projectId ? (pms.get(projectId) || []).join(', ') : '');

    const itemFor = (p: Person, key: string, make: () => WorkItem) => {
      if (!p.items.has(key)) p.items.set(key, make());
      return p.items.get(key)!;
    };
    const statusLabel = (s: string) => (s || '').replace(/_/g, ' ').toLowerCase().replace(/^\w/, (c) => c.toUpperCase());
    const issueSel = { id: true, key: true, title: true, status: true, projectId: true, project: { select: { name: true } }, assignee: { select: { firstName: true, lastName: true } } } as const;
    const ticketSel = { id: true, ticketNumber: true, title: true, status: true, assignee: { select: { firstName: true, lastName: true } } } as const;
    const taskItem = (i: any): WorkItem => ({ kind: 'Task', ref: i.key, title: i.title, status: statusLabel(i.status), project: i.project?.name || '', pm: pmOf(i.projectId), assignee: nm(i.assignee), minutes: 0, running: false, evidence: 0, comments: 0 });
    const ticketItem = (t: any): WorkItem => ({ kind: 'Ticket', ref: t.ticketNumber, title: t.title, status: statusLabel(t.status), project: '', pm: '', assignee: nm(t.assignee), minutes: 0, running: false, evidence: 0, comments: 0 });

    // Task time: the part of each entry that falls inside the day
    const logs = await this.prisma.issueTimeLog.findMany({
      where: { employeeId: { in: ids }, startedAt: { lt: to }, OR: [{ endedAt: null }, { endedAt: { gt: from } }] },
      select: { employeeId: true, startedAt: true, endedAt: true, durationMin: true, issue: { select: issueSel } },
    });
    for (const l of logs) {
      const p = people.get(l.employeeId)!;
      const s = l.startedAt < from ? from : l.startedAt;
      const stop = l.endedAt ? (l.endedAt > to ? to : l.endedAt) : end;
      const min = l.endedAt && l.startedAt >= from && l.endedAt <= to && l.durationMin != null ? l.durationMin : Math.max(0, Math.round((stop.getTime() - s.getTime()) / 60000));
      const it = itemFor(p, `T${l.issue.id}`, () => taskItem(l.issue));
      it.minutes += min; p.taskMin += min;
      if (!l.endedAt) it.running = true;
      const whole = ((l.endedAt || end).getTime() - l.startedAt.getTime()) / 60000;
      if (whole > LONG_TIMER_MIN) p.problems.push(`Timer ${l.endedAt ? 'ran' : 'running'} ${Math.round(whole / 60)}h on ${l.issue.key}`);
    }
    // Ticket time
    const tlogs = await this.prisma.ticketTimeEntry.findMany({
      where: { userId: { in: ids }, startTime: { lt: to }, OR: [{ endTime: null }, { endTime: { gt: from } }] },
      select: { userId: true, startTime: true, endTime: true, ticket: { select: ticketSel } },
    });
    for (const l of tlogs) {
      const p = people.get(l.userId)!;
      const s = l.startTime < from ? from : l.startTime;
      const stop = l.endTime ? (l.endTime > to ? to : l.endTime) : end;
      const min = Math.max(0, Math.round((stop.getTime() - s.getTime()) / 60000));
      const it = itemFor(p, `K${l.ticket.id}`, () => ticketItem(l.ticket));
      it.minutes += min; p.ticketMin += min;
      if (!l.endTime) it.running = true;
      const whole = ((l.endTime || end).getTime() - l.startTime.getTime()) / 60000;
      if (whole > LONG_TIMER_MIN) p.problems.push(`Timer ${l.endTime ? 'ran' : 'running'} ${Math.round(whole / 60)}h on ${l.ticket.ticketNumber}`);
    }

    // Evidence & comments added today
    const files = await this.prisma.issueAttachment.findMany({
      where: { uploadedBy: { in: ids }, createdAt: { gte: from, lt: to } },
      select: { uploadedBy: true, fileName: true, fileUrl: true, createdAt: true, issue: { select: issueSel } },
    });
    for (const f of files) {
      const p = people.get(f.uploadedBy)!;
      const it = itemFor(p, `T${f.issue.id}`, () => taskItem(f.issue));
      it.evidence++;
      p.evidence.push({ ref: f.issue.key, title: f.issue.title, project: f.issue.project?.name || '', file: f.fileName, url: f.fileUrl, at: f.createdAt });
    }
    const tfiles = await this.prisma.ticketAttachment.findMany({
      where: { uploadedById: { in: ids }, createdAt: { gte: from, lt: to } },
      select: { uploadedById: true, fileName: true, fileUrl: true, createdAt: true, ticket: { select: ticketSel } },
    });
    for (const f of tfiles) {
      const p = people.get(f.uploadedById)!;
      const it = itemFor(p, `K${f.ticket.id}`, () => ticketItem(f.ticket));
      it.evidence++;
      p.evidence.push({ ref: f.ticket.ticketNumber, title: f.ticket.title, project: '', file: f.fileName, url: f.fileUrl, at: f.createdAt });
    }
    // Proof given when a project ticket was moved to Done (14 Dec 2026).
    const done = await this.prisma.projectTicket.findMany({
      where: { companyId, completedById: { in: ids }, completedAt: { gte: from, lt: to } },
      select: { completedById: true, completedAt: true, completionFiles: true, ticketNumber: true, title: true, project: { select: { name: true } } },
    });
    for (const t of done) {
      const p = people.get(t.completedById!)!;
      for (const f of (Array.isArray(t.completionFiles) ? t.completionFiles : []) as any[]) {
        if (!f?.url) continue;
        p.evidence.push({ ref: t.ticketNumber, title: t.title, project: t.project?.name || '', file: f.name || 'Proof', url: f.url, at: t.completedAt! });
      }
    }
    const comments = await this.prisma.issueComment.findMany({ where: { authorId: { in: ids }, createdAt: { gte: from, lt: to } }, select: { authorId: true, issue: { select: issueSel } } });
    for (const c of comments) { const p = people.get(c.authorId)!; p.comments++; itemFor(p, `T${c.issue.id}`, () => taskItem(c.issue)).comments++; }
    const tcomments = await this.prisma.ticketComment.findMany({ where: { authorId: { in: ids }, createdAt: { gte: from, lt: to } }, select: { authorId: true, ticket: { select: ticketSel } } });
    for (const c of tcomments) { const p = people.get(c.authorId)!; p.comments++; itemFor(p, `K${c.ticket.id}`, () => ticketItem(c.ticket)).comments++; }

    // Overdue open tasks
    const overdue = await this.prisma.issue.groupBy({
      by: ['assigneeId'], _count: { _all: true },
      where: { assigneeId: { in: ids }, status: { notIn: ['DONE', 'CANCELLED'] }, dueDate: { lt: day } },
    });
    for (const o of overdue) if (o.assigneeId) people.get(o.assigneeId)!.overdue = o._count._all;

    // Problems that depend on the totals
    for (const p of people.values()) {
      const total = p.taskMin + p.ticketMin;
      if (p.dayOff) p.attendance = p.clockIn ? `Worked on ${p.dayOff === 'Week off' ? 'week off' : 'holiday'}` : p.dayOff;
      else if (!p.clockIn && !p.onLeave) p.problems.unshift('No clock-in');
      if (p.clockIn && total === 0) p.problems.push('Clocked in, no time logged');
      if (p.overdue) p.problems.push(`${p.overdue} overdue task${p.overdue === 1 ? '' : 's'}`);
      p.problems = [...new Set(p.problems)];
    }

    return [...people.values()].sort((a, b) => a.name.localeCompare(b.name));
  }

  private async workbook(data: { day: Date; list: Person[] }[]): Promise<Buffer> {
    const wb = new ExcelJS.Workbook();
    wb.creator = 'MIRA';
    const multi = data.length > 1;
    const head = (ws: ExcelJS.Worksheet, cols: Partial<ExcelJS.Column>[]) => {
      ws.columns = multi ? [{ header: 'Date', key: 'date', width: 12 }, ...cols] : cols;
      const r = ws.getRow(1);
      r.font = { bold: true, color: { argb: 'FFFFFFFF' } };
      r.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F4BA3' } };
      r.alignment = { vertical: 'middle', wrapText: true };
      r.height = 30;
      ws.views = [{ state: 'frozen', ySplit: 1 }];
      ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: ws.columns.length } };
    };
    const t = (d: Date | null) => (d ? d.toLocaleTimeString('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit' }) : '');
    const h = (min: number) => Math.round((min / 60) * 100) / 100;
    const amber = { argb: 'FFB45309' };
    const dl = (d: Date) => d.toLocaleDateString('en-GB', { timeZone: 'UTC', day: '2-digit', month: 'short', year: 'numeric' });
    const first = data[0].day, last = data[data.length - 1].day;
    const title = multi ? `${dl(first)} to ${dl(last)}` : this.dayLabel(first);

    // 0. Totals for the range
    if (multi) {
      const s0 = wb.addWorksheet('Totals');
      s0.columns = [
        { header: 'Emp ID', key: 'code', width: 9 }, { header: 'Name', key: 'name', width: 24 }, { header: 'Designation', key: 'designation', width: 22 },
        { header: 'Department', key: 'department', width: 16 }, { header: 'Reporting manager', key: 'manager', width: 20 },
        { header: 'Days clocked in', key: 'present', width: 9 }, { header: 'Leave days', key: 'leave', width: 8 }, { header: 'Week offs & holidays', key: 'weekOff', width: 10 }, { header: 'Days with no clock-in', key: 'noClockIn', width: 10 },
        { header: 'Days clocked in, no time logged', key: 'noTime', width: 11 },
        { header: 'Task hours', key: 'taskHours', width: 9 }, { header: 'Ticket hours', key: 'ticketHours', width: 9 }, { header: 'Total hours', key: 'hours', width: 9 },
        { header: 'Avg hours / day clocked in', key: 'avgHours', width: 10 }, { header: `Short of ${EXPECTED_HOURS}h × days clocked in`, key: 'shortHours', width: 11 },
        { header: 'Tasks worked', key: 'tasks', width: 9 }, { header: 'Tickets worked', key: 'tickets', width: 9 },
        { header: 'Evidence files', key: 'evidence', width: 9 }, { header: 'Comments', key: 'comments', width: 9 },
        { header: 'Timers over 12h', key: 'longTimers', width: 9 }, { header: 'Problems', key: 'problems', width: 9 }, { header: 'Overdue tasks (now)', key: 'overdue', width: 9 },
      ];
      const r = s0.getRow(1);
      r.font = { bold: true, color: { argb: 'FFFFFFFF' } };
      r.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F4BA3' } };
      r.alignment = { vertical: 'middle', wrapText: true };
      r.height = 42;
      s0.views = [{ state: 'frozen', ySplit: 1 }];
      s0.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: s0.columns.length } };
      for (const x of this.totals(data)) {
        const row = s0.addRow({ ...x, taskHours: r2(x.taskHours), ticketHours: r2(x.ticketHours), hours: r2(x.hours), avgHours: r2(x.avgHours), shortHours: r2(x.shortHours) });
        if (x.shortHours > 0) row.getCell('shortHours').font = { color: amber, bold: true };
        if (x.noClockIn || x.noTime) { row.getCell('noClockIn').font = { color: amber }; row.getCell('noTime').font = { color: amber }; }
      }
    }

    // 1. People (one row per person per day)
    const s1 = wb.addWorksheet(multi ? 'People by day' : 'People');
    head(s1, [
      { header: 'Emp ID', key: 'code', width: 9 }, { header: 'Name', key: 'name', width: 24 }, { header: 'Designation', key: 'desig', width: 22 },
      { header: 'Department', key: 'dept', width: 16 }, { header: 'Reporting manager', key: 'mgr', width: 20 },
      { header: 'Attendance', key: 'att', width: 14 }, { header: 'Clock in', key: 'in', width: 9 }, { header: 'Clock out', key: 'out', width: 9 },
      { header: 'Task hours', key: 'th', width: 9 }, { header: 'Ticket hours', key: 'kh', width: 9 }, { header: 'Total hours', key: 'tot', width: 9 },
      { header: `Short of ${EXPECTED_HOURS}h`, key: 'short', width: 9 }, { header: 'Tasks worked', key: 'tasks', width: 9 }, { header: 'Tickets worked', key: 'tickets', width: 9 },
      { header: 'Evidence files', key: 'ev', width: 9 }, { header: 'Comments', key: 'cm', width: 9 }, { header: 'Overdue tasks', key: 'od', width: 9 },
      { header: 'Problems', key: 'prob', width: 60 },
    ]);
    for (const { day, list } of data) {
      for (const p of list) {
        const tot = p.taskMin + p.ticketMin;
        const items = [...p.items.values()];
        const off = p.onLeave === 'On leave' || (!!p.dayOff && !p.clockIn);
        const row = s1.addRow({
          date: dl(day), code: p.code, name: p.name, desig: p.designation, dept: p.department, mgr: p.manager,
          att: p.onLeave || p.attendance, in: t(p.clockIn), out: t(p.clockOut),
          th: h(p.taskMin), kh: h(p.ticketMin), tot: h(tot), short: off ? '' : tot >= EXPECTED_HOURS * 60 ? 0 : h(EXPECTED_HOURS * 60 - tot),
          tasks: items.filter((i) => i.kind === 'Task' && i.minutes > 0).length, tickets: items.filter((i) => i.kind === 'Ticket' && i.minutes > 0).length,
          ev: p.evidence.length, cm: p.comments, od: p.overdue, prob: p.problems.join(' · '),
        });
        if (p.problems.length) row.getCell('prob').font = { color: amber };
        if (!off && tot < EXPECTED_HOURS * 60) row.getCell('short').font = { color: amber, bold: true };
      }
    }

    // 2. Work done
    const s2 = wb.addWorksheet('Work done');
    head(s2, [
      { header: 'Name', key: 'name', width: 22 }, { header: 'Type', key: 'kind', width: 8 }, { header: 'Task / ticket', key: 'ref', width: 18 },
      { header: 'Title', key: 'title', width: 44 }, { header: 'Project', key: 'project', width: 30 }, { header: 'Project Manager', key: 'pm', width: 22 },
      { header: 'Assigned to', key: 'assignee', width: 20 }, { header: 'Status', key: 'status', width: 12 },
      { header: 'Hours', key: 'h', width: 9 }, { header: 'Timer still running', key: 'run', width: 9 },
      { header: 'Evidence files', key: 'ev', width: 9 }, { header: 'Comments', key: 'cm', width: 9 },
    ]);
    for (const { day, list } of data) {
      for (const p of list) {
        for (const i of [...p.items.values()].sort((a, b) => b.minutes - a.minutes)) {
          s2.addRow({ date: dl(day), name: p.name, kind: i.kind, ref: i.ref, title: i.title, project: i.project, pm: i.pm, assignee: i.assignee, status: i.status, h: h(i.minutes), run: i.running ? 'Yes' : '', ev: i.evidence, cm: i.comments });
        }
      }
    }

    // 3. Evidence
    const s3 = wb.addWorksheet('Evidence');
    head(s3, [
      { header: 'Name', key: 'name', width: 22 }, { header: 'Task / ticket', key: 'ref', width: 18 }, { header: 'Title', key: 'title', width: 40 },
      { header: 'Project', key: 'project', width: 28 }, { header: 'File', key: 'file', width: 34 }, { header: 'Added at', key: 'at', width: 9 },
    ]);
    for (const { day, list } of data) {
      for (const p of list) {
        for (const e of p.evidence) {
          const url = /^https?:/i.test(e.url) ? e.url : `${APP_URL}${e.url.startsWith('/') ? '' : '/'}${e.url}`;
          const row = s3.addRow({ date: dl(day), name: p.name, ref: e.ref, title: e.title, project: e.project, file: e.file, at: t(e.at) });
          row.getCell('file').value = { text: e.file, hyperlink: url };
          row.getCell('file').font = { color: { argb: 'FF0F4BA3' }, underline: true };
        }
      }
    }

    // 4. Problems
    const s4 = wb.addWorksheet('Problems');
    head(s4, [{ header: 'Name', key: 'name', width: 24 }, { header: 'Reporting manager', key: 'mgr', width: 22 }, { header: 'Problem', key: 'p', width: 70 }]);
    for (const { day, list } of data) for (const p of list) for (const x of p.problems) s4.addRow({ date: dl(day), name: p.name, mgr: p.manager, p: x });

    // 5. How to read
    const s5 = wb.addWorksheet('How to read');
    s5.columns = [{ width: 120 }];
    [
      `Work report — ${title}`,
      `Generated by MIRA at ${new Date().toLocaleString('en-GB', { timeZone: 'Asia/Kolkata' })} IST.`,
      '',
      ...(multi ? ['• Totals = each person over the whole range; the other sheets have one row per day (Date column).'] : []),
      '• Everyone with an active MIRA login is listed, including people with no clock-in or no time logged.',
      `• Hours = time logged on tasks and tickets that day (timers and manual entries). Short of ${EXPECTED_HOURS}h = how far below a ${EXPECTED_HOURS}-hour day.`,
      '• A timer still running is counted up to the time this report was made.',
      '• Evidence = files and links added to tasks and tickets; click the file name to open it (MIRA login needed).',
      '• Problems: no clock-in (not flagged on approved leave, their week off (roster, shift or branch) or a company holiday), no clock-out, clocked in but no time logged, a timer over 12 hours, overdue open tasks.',
    ].forEach((x, i) => { const r = s5.addRow([x]); if (i === 0) r.font = { bold: true, size: 13 }; });

    return Buffer.from(await wb.xlsx.writeBuffer());
  }

  private emailHtml(company: string, label: string, s: any) {
    const esc = (v: unknown) =>
      String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
    const font = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";
    const logoUrl = `${APP_URL}/mira-small-logo.png`;
    const dashboardUrl = `${APP_URL}/dashboard`;

    const totalPeople = Math.max(1, Number(s.people) || 0);
    const presentPct = s.people ? Math.round((s.present / totalPeople) * 100) : 0;
    const leavePct = s.people ? Math.round((s.onLeave / totalPeople) * 100) : 0;
    const missingPct = Math.max(0, 100 - presentPct - leavePct);
    const avgHours = s.present > 0 ? (s.hours / s.present).toFixed(1) : '0.0';

    type Tone = 'neutral' | 'blue' | 'emerald' | 'amber' | 'rose';
    const tones: Record<Tone, { bg: string; border: string; num: string; lbl: string }> = {
      neutral: { bg: '#f8fafc', border: '#e2e8f0', num: '#0f1e3d', lbl: '#64748b' },
      blue:    { bg: '#f5f9ff', border: '#dbeafe', num: '#0f4ba3', lbl: '#475569' },
      emerald: { bg: '#f0fdf4', border: '#bbf7d0', num: '#047857', lbl: '#065f46' },
      amber:   { bg: '#fffbeb', border: '#fde68a', num: '#b45309', lbl: '#92400e' },
      rose:    { bg: '#fff1f2', border: '#fecdd3', num: '#be123c', lbl: '#9f1239' },
    };

    const tile = (val: any, title: string, tone: Tone = 'neutral', sub = '') => {
      const t = tones[tone];
      return `
        <td width="25%" valign="top" style="width:25%;padding:5px;">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${t.bg};border:1px solid ${t.border};border-radius:10px;">
            <tr>
              <td style="padding:13px 10px 12px 10px;text-align:center;">
                <div style="font-family:${font};font-size:22px;line-height:26px;font-weight:800;color:${t.num};letter-spacing:-0.02em;">${val}</div>
                <div style="margin-top:3px;font-family:${font};font-size:12px;line-height:16px;font-weight:600;color:${t.lbl};">${title}</div>
                <div style="margin-top:2px;font-family:${font};font-size:10.5px;line-height:14px;color:#94a3b8;min-height:14px;">${sub || '&nbsp;'}</div>
              </td>
            </tr>
          </table>
        </td>`;
    };

    const initialsOf = (name: string) => {
      const parts = String(name || '')
        .replace(/[^a-zA-Z\s]/g, ' ')
        .trim()
        .split(/\s+/)
        .filter(Boolean);
      if (!parts.length) return 'U';
      return (parts[0][0] + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase();
    };

    const problemPill = (raw: string) => {
      const txt = raw.trim();
      let bg = '#fffbeb', fg = '#b45309', bd = '#fde68a';
      if (/^no clock-(in|out)/i.test(txt)) {
        bg = '#fef2f2'; fg = '#b91c1c'; bd = '#fecaca';
      } else if (/^timer/i.test(txt)) {
        bg = '#eef2ff'; fg = '#4338ca'; bd = '#c7d2fe';
      } else if (/overdue task/i.test(txt)) {
        bg = '#fff7ed'; fg = '#c2410c'; bd = '#fed7aa';
      }
      return `<span style="display:inline-block;margin:2px 5px 2px 0;padding:3px 9px;border-radius:999px;background:${bg};border:1px solid ${bd};color:${fg};font-family:${font};font-size:11.5px;line-height:16px;font-weight:600;white-space:nowrap;">${esc(txt)}</span>`;
    };

    // ImageKit can resize on the fly: a 56px square keeps the email light (2× for sharp screens).
    const avatarSrc = (url: string) => (/ik\.imagekit\.io/i.test(url) ? `${url}${url.includes('?') ? '&' : '?'}tr=w-56,h-56,fo-face` : url);
    const flaggedList: { name: string; avatarUrl?: string | null; problems: string }[] = Array.isArray(s.flagged) ? s.flagged : [];
    const rows = flaggedList
      .map((f, idx) => {
        const zebra = idx % 2 === 1 ? '#fafcff' : '#ffffff';
        const isLast = idx === flaggedList.length - 1;
        const borderBtm = isLast ? '' : 'border-bottom:1px solid #eef2f7;';
        const pills = String(f.problems || '')
          .split(' · ')
          .map((x) => x.trim())
          .filter(Boolean)
          .map(problemPill)
          .join('');
        return `
          <tr style="background:${zebra};">
            <td style="padding:10px 12px 10px 16px;${borderBtm}vertical-align:middle;width:38%;">
              <table role="presentation" cellpadding="0" cellspacing="0">
                <tr>
                  <td width="28" height="28" align="center" valign="middle" style="width:28px;height:28px;border-radius:14px;background:#e8f0fe;color:#1d4ed8;font-family:${font};font-size:11px;font-weight:700;line-height:28px;text-align:center;">
                    ${f.avatarUrl && /^https:\/\//i.test(f.avatarUrl)
                      ? `<img src="${esc(avatarSrc(f.avatarUrl))}" width="28" height="28" alt="${esc(initialsOf(f.name))}" style="display:block;width:28px;height:28px;border-radius:14px;object-fit:cover;font-family:${font};font-size:11px;font-weight:700;color:#1d4ed8;">`
                      : esc(initialsOf(f.name))}
                  </td>
                  <td style="padding-left:10px;font-family:${font};font-size:13.5px;line-height:18px;font-weight:600;color:#0f172a;">
                    ${esc(f.name)}
                  </td>
                </tr>
              </table>
            </td>
            <td style="padding:8px 16px 8px 8px;${borderBtm}vertical-align:middle;">
              ${pills}
            </td>
          </tr>`;
      })
      .join('');

    const preheader = `${esc(company)} (${esc(label)}): ${s.present}/${s.people} clocked in, ${s.hours.toFixed(1)}h logged, ${s.evidence} evidence file${s.evidence === 1 ? '' : 's'}.`;

    const progressSegments = [
      presentPct > 0 ? `<td width="${presentPct}%" style="width:${presentPct}%;height:7px;background:#10b981;font-size:0;line-height:0;">&nbsp;</td>` : '',
      leavePct > 0 ? `<td width="${leavePct}%" style="width:${leavePct}%;height:7px;background:#3b82f6;font-size:0;line-height:0;">&nbsp;</td>` : '',
      missingPct > 0 ? `<td width="${missingPct}%" style="width:${missingPct}%;height:7px;background:#f59e0b;font-size:0;line-height:0;">&nbsp;</td>` : '',
    ].filter(Boolean).join('');

    const flaggedSection = rows
      ? `
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:22px;border:1px solid #e2e8f0;border-radius:12px;border-collapse:separate;overflow:hidden;background:#ffffff;">
          <tr>
            <td colspan="2" style="padding:13px 16px;background:#f8fafc;border-bottom:1px solid #e2e8f0;">
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
                <tr>
                  <td style="font-family:${font};font-size:14.5px;font-weight:700;color:#0f172a;">
                    Needs a look
                  </td>
                  <td align="right">
                    <span style="display:inline-block;padding:2px 10px;border-radius:999px;background:#fffbeb;border:1px solid #fde68a;color:#b45309;font-family:${font};font-size:11.5px;font-weight:700;">
                      ${flaggedList.length} ${flaggedList.length === 1 ? 'person' : 'people'} flagged
                    </span>
                  </td>
                </tr>
              </table>
            </td>
          </tr>
          ${rows}
        </table>`
      : `
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:22px;background:#f0fdf4;border:1px solid #bbf7d0;border-radius:12px;">
          <tr>
            <td style="padding:14px 18px;font-family:${font};font-size:13.5px;font-weight:600;color:#065f46;">
              All clear today — everyone expected clocked in and logged their time without issues.
            </td>
          </tr>
        </table>`;

    return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="color-scheme" content="light">
  <meta name="supported-color-schemes" content="light">
  <title>Daily work report — ${esc(label)}</title>
  <style>
    body { margin:0; padding:0; width:100% !important; background:#eef2f8; -webkit-text-size-adjust:100%; }
    table { border-collapse:collapse; }
    img { border:0; outline:none; text-decoration:none; }
    @media only screen and (max-width:640px) {
      .wr-shell { width:100% !important; }
      .wr-px { padding-left:18px !important; padding-right:18px !important; }
      .wr-title { font-size:23px !important; line-height:29px !important; }
    }
  </style>
</head>
<body style="margin:0;padding:0;background:#eef2f8;">
  <div style="display:none;max-height:0;overflow:hidden;opacity:0;color:#eef2f8;font-size:1px;line-height:1px;mso-hide:all;">
    ${preheader}
  </div>

  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#eef2f8;">
    <tr>
      <td align="center" style="padding:28px 12px;">
        <table role="presentation" class="wr-shell" width="680" cellpadding="0" cellspacing="0" style="width:680px;max-width:680px;">

          <!-- 1. Branded MIRA Executive Header -->
          <tr>
            <td class="wr-px" style="background:#0f1e3d;background-image:linear-gradient(135deg,#0f1e3d 0%,#162d59 100%);border-radius:16px 16px 0 0;padding:26px 32px 44px 32px;">
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
                <tr>
                  <td valign="middle">
                    <table role="presentation" cellpadding="0" cellspacing="0">
                      <tr>
                        <td width="38" height="38" align="center" valign="middle" style="width:38px;height:38px;background:#ffffff;border-radius:10px;text-align:center;">
                          <img src="${logoUrl}" width="26" height="22" alt="M" style="display:inline-block;width:26px;height:22px;font-family:${font};font-size:18px;font-weight:800;color:#2563eb;">
                        </td>
                        <td style="padding-left:11px;">
                          <div style="font-family:${font};font-size:17px;font-weight:800;color:#ffffff;letter-spacing:0.4px;line-height:20px;">MIRA</div>
                          <div style="font-family:${font};font-size:11.5px;color:#9fb0d3;line-height:15px;">Work Intelligence</div>
                        </td>
                      </tr>
                    </table>
                  </td>
                  <td align="right" valign="middle">
                    <span style="display:inline-block;padding:5px 12px;border-radius:999px;background:rgba(255,255,255,0.12);border:1px solid rgba(255,255,255,0.18);font-family:${font};font-size:12px;font-weight:600;color:#e2e8f0;">
                      ${esc(label)}
                    </span>
                  </td>
                </tr>
              </table>

              <h1 class="wr-title" style="margin:22px 0 6px 0;font-family:${font};font-size:27px;line-height:34px;font-weight:800;color:#ffffff;letter-spacing:-0.02em;">
                Daily work report
              </h1>
              <p style="margin:0;font-family:${font};font-size:14.5px;line-height:21px;color:#c4d0ea;">
                <strong style="color:#ffffff;">${esc(company)}</strong> &middot; End-of-day attendance, logged task hours &amp; hygiene summary
              </p>
            </td>
          </tr>

          <!-- 2. Main White Report Body -->
          <tr>
            <td class="wr-px" style="background:#ffffff;padding:0 32px 28px 32px;border-left:1px solid #dfe5f0;border-right:1px solid #dfe5f0;">

              <!-- Overlapping KPI Summary Card -->
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:-24px;background:#ffffff;border:1px solid #dfe5f0;border-radius:14px;border-collapse:separate;box-shadow:0 8px 24px rgba(15,30,61,0.07);">
                <tr>
                  <td style="padding:16px 16px 14px 16px;">
                    <!-- Attendance Distribution Strip -->
                    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-bottom:12px;">
                      <tr>
                        <td style="padding:0 5px 7px 5px;font-family:${font};font-size:11.5px;font-weight:700;text-transform:uppercase;letter-spacing:0.05em;color:#64748b;">
                          Today at a glance
                        </td>
                        <td align="right" style="padding:0 5px 7px 5px;font-family:${font};font-size:12px;font-weight:600;color:#475569;">
                          ${presentPct}% clocked in
                        </td>
                      </tr>
                      <tr>
                        <td colspan="2" style="padding:0 5px;">
                          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-radius:999px;overflow:hidden;background:#f1f5f9;">
                            <tr>${progressSegments || '<td style="height:7px;background:#e2e8f0;font-size:0;">&nbsp;</td>'}</tr>
                          </table>
                        </td>
                      </tr>
                    </table>

                    <!-- 8 KPI Tiles (2 rows x 4 fixed-width columns) -->
                    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="width:100%;table-layout:fixed;border-collapse:separate;">
                      <tr>
                        ${tile(s.people, 'People', 'neutral', 'Active logins')}
                        ${tile(s.present, 'Clocked in', s.present > 0 ? 'emerald' : 'neutral', `${presentPct}% of team`)}
                        ${tile(s.onLeave, 'On leave', s.onLeave > 0 ? 'blue' : 'neutral', s.weekOff ? `+ ${s.weekOff} on week off` : 'Approved leave')}
                        ${tile(s.noClockIn, 'No clock-in', s.noClockIn > 0 ? 'amber' : 'neutral', s.noClockIn > 0 ? 'Needs check' : 'All accounted')}
                      </tr>
                      <tr>
                        ${tile(`${s.hours.toFixed(1)}h`, 'Hours logged', 'blue', `${avgHours}h avg / present`)}
                        ${tile(s.fullDay, `Logged ${EXPECTED_HOURS}h+`, s.fullDay > 0 ? 'emerald' : 'neutral', `Met ${EXPECTED_HOURS}h target`)}
                        ${tile(s.noTime, 'Clocked in, no time', s.noTime > 0 ? 'amber' : 'neutral', s.noTime > 0 ? '0h on tasks/tickets' : 'Everyone logged')}
                        ${tile(s.longTimers, 'Timers over 12h', s.longTimers > 0 ? 'rose' : 'neutral', s.longTimers > 0 ? 'Left running' : 'No stuck timers')}
                      </tr>
                    </table>
                  </td>
                </tr>
              </table>

              <!-- 3. Flagged Employees ("Needs a look") -->
              ${flaggedSection}

              <!-- 4. Attached Excel Workbook Callout + Dashboard Link -->
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:22px;background:#f8fafc;border:1px solid #e2e8f0;border-radius:12px;border-collapse:separate;">
                <tr>
                  <td style="padding:16px 18px;">
                    <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
                      <tr>
                        <td width="42" valign="top" style="width:42px;padding-right:13px;">
                          <div style="width:40px;height:40px;border-radius:10px;background:#dcfce7;border:1px solid #bbf7d0;color:#15803d;font-family:${font};font-size:11px;font-weight:800;line-height:40px;text-align:center;letter-spacing:0.03em;">
                            XLSX
                          </div>
                        </td>
                        <td valign="middle" style="font-family:${font};">
                          <div style="font-size:14px;font-weight:700;color:#0f172a;line-height:19px;">
                            Full Excel workbook attached &middot; ${s.evidence} evidence file${s.evidence === 1 ? '' : 's'} added today
                          </div>
                          <div style="margin-top:3px;font-size:12.5px;line-height:18px;color:#64748b;">
                            The attached spreadsheet includes every person, the tasks and tickets they worked on with the Project Manager, and clickable links to all evidence uploaded today.
                          </div>
                        </td>
                        <td align="right" valign="middle" style="padding-left:14px;white-space:nowrap;">
                          <a href="${dashboardUrl}" style="display:inline-block;padding:9px 16px;border-radius:8px;background:#2563eb;color:#ffffff;font-family:${font};font-size:12.5px;font-weight:700;text-decoration:none;">
                            Open MIRA &rarr;
                          </a>
                        </td>
                      </tr>
                    </table>
                  </td>
                </tr>
              </table>

            </td>
          </tr>

          <!-- 5. Grounded Branded Footer -->
          <tr>
            <td class="wr-px" style="background:#f7f9fc;border:1px solid #dfe5f0;border-top:1px solid #e3e8f1;border-radius:0 0 16px 16px;padding:18px 32px;font-family:${font};font-size:12px;line-height:18px;color:#7a869e;">
              Automated nightly work report generated by <strong style="color:#475569;">MIRA</strong> on behalf of <strong style="color:#475569;">${esc(company)}</strong>.<br>
              Read-only summary &mdash; open the attached <code style="font-family:Menlo,Consolas,monospace;font-size:11px;background:#eef2f7;padding:1px 5px;border-radius:4px;color:#334155;">.xlsx</code> workbook for the complete 5-sheet breakdown.
            </td>
          </tr>

        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
  }
}
