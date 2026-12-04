import { Injectable, BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { isLeaveHalfOn } from '../common/leave-half';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';

const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

export interface RosterQuery {
  start: string; // YYYY-MM-DD
  end: string; // YYYY-MM-DD
  departmentId?: number;
  employeeId?: number;
}

export interface RosterAssignment {
  employeeId: number;
  date: string; // YYYY-MM-DD
  shiftId?: number | null;
  isDayOff?: boolean;
  note?: string;
  /** On-site shift details */
  projectId?: number | null;
  address?: string | null;
  /** True when the requester chose "No Project" — routes the row to Admin + HR. */
  needsApproval?: boolean;
  /** Clock window for this assignment, "HH:mm" IST. Null/absent = use the shift's. */
  startTime?: string | null;
  endTime?: string | null;
}

/**
 * Which shift actually governs one person on one day, once the roster has had
 * its say. `startTime`/`endTime` are already merged: a roster entry's own
 * window wins over the shift's, and the shift's is the fallback.
 */
/** An employee's standing shift, as much of it as the resolution rule reads. */
export interface StandingShift {
  id: number;
  name: string;
  startTime: string | null;
  endTime: string | null;
  bufferTimeMinutes: number;
  earlyClockInMinutes: number;
  workingDays: string | null;
  halfDayTime?: string | null;
  officeGeofence?: boolean;
  shortCode?: string | null;
}

/** One roster row, as much of it as the resolution rule reads. */
export interface RosterEntryForResolution {
  isDayOff: boolean;
  onsiteApprovalStatus?: string | null;
  projectId: number | null;
  address: string | null;
  startTime: string | null;
  endTime: string | null;
  shift: StandingShift | null;
}

export interface EffectiveShift {
  source: 'ROSTER' | 'STANDING' | 'NONE';
  shift: {
    id: number;
    name: string;
    bufferTimeMinutes: number;
    earlyClockInMinutes: number;
    halfDayTime?: string | null;
    /** Whether this shift is worked at the office and so geofenced (B3). */
    officeGeofence?: boolean;
    /** "WFC" (work from client) marks a clock-from-anywhere shift (11 Nov 2026). */
    shortCode?: string | null;
  } | null;
  startTime: string | null;
  endTime: string | null;
  isDayOff: boolean;
  /** Non-null only for an on-site day that is actually in force. */
  onsite: { projectId: number | null; address: string | null } | null;
}

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

/** Midnight UTC for a YYYY-MM-DD key — matches how @db.Date round-trips. */
function dateKey(s: string): Date {
  const d = new Date(`${s}T00:00:00Z`);
  if (isNaN(d.getTime())) throw new BadRequestException(`Invalid date: ${s}`);
  return d;
}

function toKey(d: Date): string {
  return d.toISOString().slice(0, 10);
}

import { isBranchWeeklyOff, personalDaysOff } from '../common/weekly-offs';
import { permanentWfhCovers, permanentWfhWhere } from '../common/permanent-wfh';
/** Leave types that are really Work From Home (same test as the dashboard). */
const WFH_PATTERN = /work\s*from\s*home|wfh|remote/i;

@Injectable()
export class ShiftRosterService {
  constructor(
    private prisma: PrismaService,
    private notifications: NotificationsService,
  ) {}

  /** True when `managerEmployeeId` is the direct manager of `employeeId` (17 Nov 2026). */
  async isManagerOf(companyId: number, managerEmployeeId: number, employeeId: number): Promise<boolean> {
    const e = await this.prisma.employee.findFirst({ where: { id: employeeId, companyId }, select: { managerId: true } });
    return !!e && e.managerId === managerEmployeeId;
  }

  /**
   * The roster grid: one row per employee, one cell per day in the range.
   *
   * A cell resolves in priority order — an approved leave hides whatever was
   * rostered, then an explicit roster entry, then the employee's standing shift
   * (shown as a faint default), and a day the shift doesn't operate is a day off.
   */
  async getGrid(companyId: number, q: RosterQuery) {
    const start = dateKey(q.start);
    const end = dateKey(q.end);
    if (end < start) throw new BadRequestException('end must not be before start');

    const days: string[] = [];
    for (let d = new Date(start); d <= end; d.setUTCDate(d.getUTCDate() + 1)) {
      days.push(toKey(d));
    }
    if (days.length > 62) throw new BadRequestException('Range is limited to 62 days');

    const employees = await this.prisma.employee.findMany({
      where: {
        companyId,
        ...(q.departmentId ? { departmentId: q.departmentId } : {}),
        ...(q.employeeId ? { id: q.employeeId } : {}),
      },
      select: {
        id: true, firstName: true, lastName: true, employeeCode: true, avatarUrl: true,
        department: { select: { id: true, name: true } },
        designation: { select: { name: true } },
        shift: true,
        branch: { select: { weeklyOffs: true, name: true } },
        user: { select: { status: true } },
        workLocation: true, usualWorkLocation: true, weeklyOffs: true,
      },
      orderBy: [{ firstName: 'asc' }, { lastName: 'asc' }],
    });
    // Deactivated staff stay visible — their history matters — but sink to the
    // bottom so the roster reads as the current team first.
    employees.sort((a, b) => {
      const ia = a.user?.status === 'SUSPENDED' ? 1 : 0;
      const ib = b.user?.status === 'SUSPENDED' ? 1 : 0;
      return ia - ib;
    });
    const empIds = employees.map(e => e.id);
    if (!empIds.length) return { days, shifts: [], rows: [] };

    const [entries, leaves, shifts, fieldVisitDays] = await Promise.all([
      this.prisma.shiftRosterEntry.findMany({
        where: { companyId, employeeId: { in: empIds }, date: { gte: start, lte: end } },
        include: { shift: true, project: { select: { id: true, name: true, address: true } } },
      }),
      this.prisma.leaveRequest.findMany({
        where: {
          employeeId: { in: empIds },
          status: 'APPROVED',
          // §Att10: a deleted request no longer excuses anything.
          deletedAt: null,
          startDate: { lte: end },
          endDate: { gte: start },
        },
        include: { leaveType: { select: { name: true } } },
      }),
      this.prisma.shift.findMany({ where: { companyId }, orderBy: { name: 'asc' } }),
      this.prisma.fieldVisitAttendance.findMany({
        where: {
          companyId,
          employeeId: { in: empIds },
          visitDate: { gte: start, lte: end },
          // Completed days are kept for reporting, but only open visit days
          // make somebody on-site for roster and clock-in purposes.
          status: { in: ['SCHEDULED', 'IN_PROGRESS'] },
          request: { status: { in: ['APPROVED', 'IN_PROGRESS', 'COMPLETED'] } },
        },
        include: {
          request: {
            select: {
              requestNumber: true, location: true, startTime: true, endTime: true,
              project: { select: { id: true, name: true } },
            },
          },
        },
      }),
    ]);

    // Approved WFH requests (19 Oct 2026).
    const wfhDays = new Set(
      (await this.prisma.wfhRequest.findMany({
        where: { employeeId: { in: empIds }, status: 'APPROVED', date: { gte: start, lte: end } },
        select: { employeeId: true, date: true },
      })).map((w) => `${w.employeeId}|${toKey(w.date)}`),
    );
    // Permanent WFH (22 Oct 2026), less the days someone was called to the office.
    const permanentRules = await this.prisma.wfhPermanent.findMany({ where: permanentWfhWhere(empIds, start, end) });
    const officeDays = new Set(
      (await this.prisma.wfhOfficeDay.findMany({
        where: { employeeId: { in: empIds }, date: { gte: start, lte: end } }, select: { employeeId: true, date: true },
      })).map((o) => `${o.employeeId}|${toKey(o.date)}`),
    );
    const permanentBy = new Map<number, typeof permanentRules>();
    for (const r of permanentRules) permanentBy.set(r.employeeId, [...(permanentBy.get(r.employeeId) ?? []), r]);
    const permanentWfh = (empId: number, day: string) =>
      !officeDays.has(`${empId}|${day}`)
      && (permanentBy.get(empId) ?? []).some((r) => permanentWfhCovers(r, new Date(`${day}T00:00:00Z`)));

    const entryBy = new Map<string, typeof entries[number]>();
    for (const e of entries) entryBy.set(`${e.employeeId}|${toKey(e.date)}`, e);

    // The field-visit schedule is authoritative even if an employee has no
    // standing shift. This makes an approved site assignment visible in the
    // roster instead of falling through to an unassigned cell.
    const fieldVisitBy = new Map<string, typeof fieldVisitDays[number]>();
    for (const visit of fieldVisitDays) {
      fieldVisitBy.set(`${visit.employeeId}|${toKey(visit.visitDate)}`, visit);
    }

    // A multi-day leave covers every day between its start and end.
    const leaveBy = new Map<string, { name: string; isHalfDay: boolean }>();
    for (const l of leaves) {
      for (let d = new Date(l.startDate); d <= l.endDate; d.setUTCDate(d.getUTCDate() + 1)) {
        leaveBy.set(`${l.employeeId}|${toKey(d)}`, {
          name: l.leaveType?.name || 'Leave',
          isHalfDay: isLeaveHalfOn(l as any, toKey(d)),
        });
      }
    }

    const rows = employees.map(emp => ({
      employee: {
        id: emp.id,
        name: [emp.firstName, emp.lastName].filter(Boolean).join(' '),
        employeeCode: emp.employeeCode,
        avatarUrl: emp.avatarUrl,
        department: emp.department?.name || null,
        designation: emp.designation?.name || null,
        isActive: emp.user?.status !== 'SUSPENDED',
      },
      defaultShift: emp.shift ? { id: emp.shift.id, name: emp.shift.name } : null,
      cells: days.map(day => {
        const key = `${emp.id}|${day}`;
        const leave = leaveBy.get(key);
        // Work From Home is a leave type but a working day (19 Oct 2026): the
        // cell shows the shift, with WFH as where it is worked.
        // Real leave on the same day wins over a WFH request.
        const wfhLeave = !!leave && WFH_PATTERN.test(leave.name);
        const permanent = !leave && permanentWfh(emp.id, day);
        const wfh = wfhLeave || (wfhDays.has(key) && !leave) || permanent;
        const cell: any = this.rosterCell(day, key, wfh ? undefined : leave, entryBy, fieldVisitBy, emp);
        if (cell.type === 'SHIFT') {
          if (wfh) cell.workLocation = 'WFH';
          else if (cell.isFieldVisit) cell.workLocation = 'FIELD_VISIT';
          else if (cell.onSite) cell.workLocation = 'ON_SITE';
          else Object.assign(cell, this.usualLocation(emp, day));
          if (wfh && leave?.isHalfDay) cell.wfhHalfDay = true;
          if (permanent) cell.wfhPermanent = true;
        }
        if (cell.type === 'SHIFT' && officeDays.has(key)) {
          cell.officeDay = true;
        }
        return cell;
      }),
    }));

    return { days, shifts: shifts.map(s => this.shiftBrief(s)), rows };
  }

  /**
   * Where the person usually works on this weekday, from their profile: the
   * day's own setting (Home, a branch, Other), else their Work Location
   * (Work from Home, On Site, an office). Office when nothing is set.
   */
  private usualLocation(emp: any, day: string): { workLocation: string; workLocationLabel?: string } {
    const weekday = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'][new Date(`${day}T00:00:00Z`).getUTCDay()];
    const usual = emp.usualWorkLocation && typeof emp.usualWorkLocation === 'object' ? String(emp.usualWorkLocation[weekday] ?? '') : '';
    if (usual && usual !== 'Unspecified') {
      if (/^home$/i.test(usual)) return { workLocation: 'WFH' };
      return { workLocation: 'OFFICE', workLocationLabel: usual };
    }
    const general = String(emp.workLocation ?? '');
    if (WFH_PATTERN.test(general)) return { workLocation: 'WFH' };
    if (/on\s*site/i.test(general)) return { workLocation: 'ON_SITE', workLocationLabel: 'On site' };
    return { workLocation: 'OFFICE', workLocationLabel: general || emp.branch?.name || undefined };
  }

  /** One roster cell, before its work location is added. */
  private rosterCell(
    day: string, key: string, leave: { name: string; isHalfDay: boolean } | undefined,
    entryBy: Map<string, any>, fieldVisitBy: Map<string, any>, emp: any,
  ): any {
        if (leave) {
          return { date: day, type: 'LEAVE', label: leave.name, isHalfDay: leave.isHalfDay };
        }
        const entry = entryBy.get(key);
        const fieldVisit = fieldVisitBy.get(key);
        if (fieldVisit) {
          const resolvedShift = entry?.shift || emp.shift;
          return {
            date: day,
            type: 'SHIFT',
            entryId: entry?.id,
            note: `Field visit ${fieldVisit.request.requestNumber}`,
            isFieldVisit: true,
            ...(resolvedShift ? {
              shift: {
                ...this.shiftBrief(resolvedShift),
                startTime: fieldVisit.request.startTime || resolvedShift.startTime,
                endTime: fieldVisit.request.endTime || resolvedShift.endTime,
              },
            } : {}),
            onSite: {
              projectId: fieldVisit.request.project?.id || null,
              projectName: fieldVisit.request.project?.name || null,
              address: fieldVisit.request.location,
              approvalStatus: 'APPROVED',
              startTime: fieldVisit.request.startTime,
              endTime: fieldVisit.request.endTime,
            },
          };
        }
        if (entry) {
          if (entry.isDayOff) return { date: day, type: 'DAY_OFF', entryId: entry.id, note: entry.note };
          const resolvedShift = entry.shift || emp.shift;
          if (resolvedShift) {
            const isFieldVisit = !!(entry.note && (entry.note.startsWith('Field visit') || entry.note.toLowerCase().includes('field visit')));
            const onSite =
              entry.projectId || entry.address || entry.onsiteApprovalStatus !== 'NONE' || isFieldVisit
                ? {
                    projectId: entry.projectId as number | null,
                    projectName: entry.project?.name || null,
                    address: entry.address || null,
                    approvalStatus: entry.onsiteApprovalStatus,
                    startTime: entry.startTime,
                    endTime: entry.endTime,
                  }
                : undefined;
            return {
              date: day,
              type: 'SHIFT',
              entryId: entry.id,
              note: entry.note,
              isFieldVisit,
              shift: {
                ...this.shiftBrief(resolvedShift),
                startTime: entry.startTime || resolvedShift.startTime,
                endTime: entry.endTime || resolvedShift.endTime,
              },
              onSite,
            };
          }
        }
        // Nothing rostered: fall back to the standing shift, unless it doesn't
        // run that weekday, in which case the day is off by definition.
        if (emp.shift) {
          const dayName = DAY_NAMES[new Date(`${day}T00:00:00Z`).getUTCDay()];
          // The person's own weekly off wins over the shift and branch (21 Oct 2026).
          const own = personalDaysOff(emp);
          const hasPermanentDays = !!own.shiftWorkingDays?.trim();
          const works = hasPermanentDays
            ? own.shiftWorkingDays!.split(',').map((value) => value.trim()).includes(dayName)
            : !isBranchWeeklyOff(new Date(`${day}T00:00:00Z`), own.weeklyOffs);
          // The branch's weekly offs too, e.g. 2nd and 4th Saturday. A shift
          // rostered on such a day (above) still wins — that is how someone
          // is put to work on an off Saturday.
          if (!works) return { date: day, type: 'DAY_OFF', isDefault: true };
          return { date: day, type: 'SHIFT', isDefault: true, shift: this.shiftBrief(emp.shift) };
        }
        return { date: day, type: 'UNASSIGNED' };
  }

  /**
   * Copy the previous month's roster into a month (21 Oct 2026), weekday for
   * weekday: each day takes the entry from four weeks earlier (five, for the
   * last days of the month), so Sundays stay Sundays. Only shift, timings and
   * day off are copied — not on-site projects, which belong to their dates.
   * Days that already have an entry are left alone.
   */
  async copyPreviousMonth(companyId: number, data: { year: number; month: number; employeeIds?: number[] }) {
    const y = Number(data?.year), m = Number(data?.month);
    if (!y || !m || m < 1 || m > 12) throw new BadRequestException('Choose the month');
    const first = new Date(Date.UTC(y, m - 1, 1));
    const next = new Date(Date.UTC(y, m, 1));
    const prevFirst = new Date(Date.UTC(y, m - 2, 1));
    const people = await this.prisma.employee.findMany({
      where: { companyId, user: { status: { not: 'SUSPENDED' } }, ...(data?.employeeIds?.length ? { id: { in: data.employeeIds.map(Number) } } : {}) },
      select: { id: true },
    });
    const ids = people.map((p) => p.id);
    const [source, existing] = await Promise.all([
      this.prisma.shiftRosterEntry.findMany({
        where: { employeeId: { in: ids }, date: { gte: prevFirst, lt: first } },
        select: { employeeId: true, date: true, shiftId: true, isDayOff: true, startTime: true, endTime: true, projectId: true, onsiteApprovalStatus: true },
      }),
      this.prisma.shiftRosterEntry.findMany({ where: { employeeId: { in: ids }, date: { gte: first, lt: next } }, select: { employeeId: true, date: true } }),
    ]);
    if (!source.length) throw new BadRequestException('The previous month has no roster to copy');
    const src = new Map(source.map((e) => [`${e.employeeId}|${e.date.toISOString().slice(0, 10)}`, e]));
    const taken = new Set(existing.map((e) => `${e.employeeId}|${e.date.toISOString().slice(0, 10)}`));
    const rows: any[] = [];
    for (const id of ids) {
      for (let d = new Date(first); d < next; d.setUTCDate(d.getUTCDate() + 1)) {
        const key = d.toISOString().slice(0, 10);
        if (taken.has(`${id}|${key}`)) continue;
        let back = new Date(d.getTime() - 28 * 86400000);
        if (back >= first) back = new Date(d.getTime() - 35 * 86400000);
        const e = src.get(`${id}|${back.toISOString().slice(0, 10)}`);
        if (!e) continue;
        // On-site project days belong to their own dates: copy as the plain shift.
        const onsite = !!e.projectId || (e.onsiteApprovalStatus && e.onsiteApprovalStatus !== 'NONE');
        rows.push({
          companyId, employeeId: id, date: new Date(d), shiftId: e.shiftId, isDayOff: e.isDayOff,
          startTime: onsite ? null : e.startTime, endTime: onsite ? null : e.endTime,
        });
      }
    }
    if (rows.length) await this.prisma.shiftRosterEntry.createMany({ data: rows, skipDuplicates: true });
    return { created: rows.length, people: new Set(rows.map((r) => r.employeeId)).size };
  }

  private shiftBrief(s: any) {
    return {
      id: s.id, name: s.name, shortCode: s.shortCode, colorCode: s.colorCode,
      shiftType: s.shiftType, startTime: s.startTime, endTime: s.endTime,
      totalHours: s.totalHours, workingDays: s.workingDays,
    };
  }

  /**
   * The single source of truth for "what shift is this person on, this day?".
   *
   * Attendance used to read Employee.shift directly, which meant the roster —
   * including every on-site assignment — had no effect on clocking at all.
   * clockIn, clockOut and the auto-clock-out cron all resolve through here now.
   *
   * Order: an explicit roster entry wins, the standing shift is the fallback.
   *
   * A PENDING on-site row deliberately does NOT take effect. It is a *request*,
   * and letting it govern would let anyone move their own clock window — and
   * skip the branch geofence — just by filing one and never being approved.
   */
  async getEffectiveShift(
    employeeId: number,
    date: Date,
    standingShift?: StandingShift | null,
    /** The employee's branch weekly offs; looked up when not passed. Null = no branch. */
    branchWeeklyOffs?: string | null,
  ): Promise<EffectiveShift> {
    let standing = standingShift;
    let weeklyOffs = branchWeeklyOffs;
    if (standing === undefined || weeklyOffs === undefined) {
      const emp = await this.prisma.employee.findUnique({
        where: { id: employeeId },
        select: { shift: true, weeklyOffs: true, branch: { select: { weeklyOffs: true } } },
      });
      const own = emp ? personalDaysOff(emp) : null;
      if (standing === undefined) standing = (own?.shift as any) ?? null;
      if (weeklyOffs === undefined) weeklyOffs = own ? own.weeklyOffs : null;
    }

    const entry = await this.prisma.shiftRosterEntry.findUnique({
      where: { employeeId_date: { employeeId, date } },
      include: { shift: true },
    });

    return ShiftRosterService.resolveEffectiveShift(entry, standing ?? null, date, weeklyOffs);
  }

  /**
   * The same answer for many people at once, in two queries instead of 2N.
   *
   * The reminder sweep runs every minute and has to know the window for every
   * employee in the company. Calling getEffectiveShift in a loop is two queries
   * per person per minute — for a five-hundred-person company that is a
   * thousand queries a minute for a job that usually sends nothing. This does
   * the two reads in bulk and hands both to the same resolution, so the batch
   * path cannot drift from the single path.
   */
  async getEffectiveShiftsForDate(
    employeeIds: number[],
    date: Date,
  ): Promise<Map<number, EffectiveShift>> {
    const out = new Map<number, EffectiveShift>();
    if (!employeeIds.length) return out;

    const [employees, entries] = await Promise.all([
      this.prisma.employee.findMany({
        where: { id: { in: employeeIds } },
        select: { id: true, shift: true, weeklyOffs: true, branch: { select: { weeklyOffs: true } } },
      }),
      this.prisma.shiftRosterEntry.findMany({
        where: { employeeId: { in: employeeIds }, date },
        include: { shift: true },
      }),
    ]);

    const standingByEmployee = new Map(employees.map(e => [e.id, (personalDaysOff(e).shift as any) ?? null]));
    const offsByEmployee = new Map(
      employees.map(e => [e.id, personalDaysOff(e).weeklyOffs] as const),
    );
    const entryByEmployee = new Map(entries.map(e => [e.employeeId, e]));

    for (const employeeId of employeeIds) {
      out.set(
        employeeId,
        ShiftRosterService.resolveEffectiveShift(
          entryByEmployee.get(employeeId) ?? null,
          standingByEmployee.get(employeeId) ?? null,
          date,
          offsByEmployee.get(employeeId) ?? null,
        ),
      );
    }
    return out;
  }

  /**
   * The decision itself, with the reads already done.
   *
   * Pure and static so the single-employee and batch paths share one rule
   * rather than two implementations that agree until someone edits one.
   */
  static resolveEffectiveShift(
    entry: RosterEntryForResolution | null,
    standing: StandingShift | null,
    date: Date,
    /** Branch weekly offs (e.g. "0,6:even"); null/undefined = no branch rule. */
    branchWeeklyOffs?: string | null,
  ): EffectiveShift {
    const fromStanding = (): EffectiveShift => {
      if (!standing) return { source: 'NONE', shift: null, startTime: null, endTime: null, isDayOff: false, onsite: null };
      const dayName = DAY_NAMES[date.getUTCDay()];
      const hasPermanentDays = !!standing.workingDays?.trim();
      const works = hasPermanentDays
        ? standing.workingDays!.split(',').map((value) => value.trim()).includes(dayName)
        : !(branchWeeklyOffs != null && isBranchWeeklyOff(date, branchWeeklyOffs));
      return {
        source: 'STANDING',
        shift: {
          id: standing.id,
          name: standing.name,
          bufferTimeMinutes: standing.bufferTimeMinutes,
          earlyClockInMinutes: standing.earlyClockInMinutes,
          halfDayTime: standing.halfDayTime ?? null,
          officeGeofence: standing.officeGeofence ?? false,
          shortCode: standing.shortCode ?? null,
        },
        startTime: standing.startTime,
        endTime: standing.endTime,
        isDayOff: !works,
        onsite: null,
      };
    };

    if (!entry) return fromStanding();

    if (entry.isDayOff) {
      return { source: 'ROSTER', shift: null, startTime: null, endTime: null, isDayOff: true, onsite: null };
    }

    // Unapproved on-site request — the row exists but must not govern.
    if (entry.onsiteApprovalStatus === 'PENDING') return fromStanding();

    const shift = entry.shift ?? standing;
    if (!shift) return { source: 'ROSTER', shift: null, startTime: null, endTime: null, isDayOff: false, onsite: null };

    const onsite =
      entry.projectId || entry.address
        ? { projectId: entry.projectId, address: entry.address }
        : null;

    return {
      source: 'ROSTER',
      shift: {
        id: shift.id,
        name: shift.name,
        bufferTimeMinutes: shift.bufferTimeMinutes,
          earlyClockInMinutes: shift.earlyClockInMinutes,
        halfDayTime: shift.halfDayTime ?? null,
        officeGeofence: shift.officeGeofence ?? false,
        shortCode: (shift as any).shortCode ?? null,
      },
      // The entry's own window wins; the shift's is the fallback.
      startTime: entry.startTime ?? shift.startTime,
      endTime: entry.endTime ?? shift.endTime,
      isDayOff: false,
      onsite,
    };
  }

  /**
   * A per-assignment clock window is only meaningful on an on-site shift, and
   * only as a pair — half a window would silently inherit the other half from
   * the shift and read as a bug. Crossing midnight is legitimate (night work),
   * so end-before-start is not an error.
   */
  private resolveWindow(
    isOnSite: boolean,
    data: { startTime?: string | null; endTime?: string | null },
  ): { startTime: string | null; endTime: string | null } {
    const start = data.startTime?.trim() || null;
    const end = data.endTime?.trim() || null;
    if (!start && !end) return { startTime: null, endTime: null };
    if (!isOnSite) {
      throw new BadRequestException('A custom clock window can only be set on an on-site shift');
    }
    if (!start || !end) {
      throw new BadRequestException('Enter both a start time and an end time, or leave both blank to use the shift timing');
    }
    if (!HHMM.test(start) || !HHMM.test(end)) {
      throw new BadRequestException('Times must be in 24-hour HH:mm format');
    }
    if (start === end) {
      throw new BadRequestException('Start and end time cannot be the same');
    }
    return { startTime: start, endTime: end };
  }

  /** Set (or clear) one employee's shift on one day. */
  async assign(companyId: number, a: RosterAssignment) {
    const date = dateKey(a.date);
    await this.assertEmployee(companyId, a.employeeId);
    const shift = a.shiftId ? await this.assertShift(companyId, a.shiftId) : null;

    // Clearing a cell removes the override so the standing shift shows again.
    if (!a.shiftId && !a.isDayOff) {
      await this.prisma.shiftRosterEntry.deleteMany({ where: { employeeId: a.employeeId, date } });
      return { cleared: true };
    }

    const onSite = await this.resolveOnSiteDetails(companyId, shift, a);
    const window = this.resolveWindow(onSite.isOnSite, a);

    // On-site "No Project" request — the row is held for Administrator + HR.
    if (onSite.needsApproval) {
      const entry = await this.prisma.shiftRosterEntry.upsert({
        where: { employeeId_date: { employeeId: a.employeeId, date } },
        update: {
          shiftId: a.shiftId,
          isDayOff: !!a.isDayOff,
          projectId: null,
          address: onSite.address,
          startTime: window.startTime,
          endTime: window.endTime,
          onsiteApprovalStatus: 'PENDING',
          approvedByUserId: null,
          note: a.note ?? 'On-site (No Project) — awaiting approval',
        },
        create: {
          employeeId: a.employeeId, date, companyId,
          shiftId: a.isDayOff ? null : a.shiftId,
          isDayOff: !!a.isDayOff,
          address: onSite.address,
          startTime: window.startTime,
          endTime: window.endTime,
          onsiteApprovalStatus: 'PENDING',
          note: 'On-site (No Project) — awaiting approval',
        },
      });
      await this.notifyOnsiteApprovers(companyId, a.employeeId, date);
      return entry;
    }

    return this.prisma.shiftRosterEntry.upsert({
      where: { employeeId_date: { employeeId: a.employeeId, date } },
      update: {
        shiftId: a.isDayOff ? null : a.shiftId,
        isDayOff: !!a.isDayOff,
        projectId: onSite.projectId,
        address: onSite.address,
        startTime: window.startTime,
        endTime: window.endTime,
        onsiteApprovalStatus: 'NONE',
        approvedByUserId: null,
        note: a.note ?? null,
      },
      create: {
        employeeId: a.employeeId, date, companyId,
        shiftId: a.isDayOff ? null : a.shiftId,
        isDayOff: !!a.isDayOff,
        projectId: onSite.projectId,
        address: onSite.address,
        startTime: window.startTime,
        endTime: window.endTime,
        onsiteApprovalStatus: 'NONE',
        note: a.note ?? null,
      },
    });
  }

  /** Update an employee's standing shift without overwriting dated roster entries. */
  async assignPermanent(
    companyId: number,
    data: { employeeId: number; shiftId: number },
    actorRole?: string,
  ) {
    if (!['SUPERADMIN', 'SUPER_ADMIN'].includes(actorRole ?? '')) {
      throw new ForbiddenException('Only a Super Admin can change a standing shift');
    }
    const employee = await this.assertEmployee(companyId, data.employeeId);
    const shift = await this.assertShift(companyId, data.shiftId);
    await this.prisma.employee.update({ where: { id: employee.id }, data: { shiftId: shift.id } });
    return { employeeId: employee.id, shiftId: shift.id, shiftName: shift.name };
  }

  /**
   * Roster a shift across a date range for many employees at once — the
   * equivalent of Workway's "Automate Shifts". Days the shift does not operate
   * become days off rather than being skipped, so the grid stays explicit.
   */
  async bulkAssign(companyId: number, data: {
    employeeIds: number[]; start: string; end: string;
    shiftId?: number | null; isDayOff?: boolean;
    skipNonWorkingDays?: boolean; overwriteExisting?: boolean;
    /** On-site shift details (used when the bulk shift is an on-site shift). */
    projectId?: number | null;
    address?: string | null;
    needsApproval?: boolean;
    /** Clock window applied to every day in the range, "HH:mm" IST. */
    startTime?: string | null;
    endTime?: string | null;
  }) {
    const { employeeIds = [], start, end } = data;
    if (!employeeIds.length) throw new BadRequestException('Select at least one employee');
    const from = dateKey(start);
    const to = dateKey(end);
    if (to < from) throw new BadRequestException('end must not be before start');

    const shift = data.shiftId ? await this.assertShift(companyId, data.shiftId) : null;
    const onSite = await this.resolveOnSiteDetails(companyId, shift, data);
    const window = this.resolveWindow(onSite.isOnSite, data);
    const valid = await this.prisma.employee.findMany({
      where: { companyId, id: { in: employeeIds } }, select: { id: true },
    });
    const validIds = new Set(valid.map(v => v.id));

    const working = shift?.workingDays ? shift.workingDays.split(',') : null;
    const rows: {
      employeeId: number; date: Date; shiftId: number | null; isDayOff: boolean; companyId: number;
      projectId: number | null; address: string | null; onsiteApprovalStatus: string;
      startTime: string | null; endTime: string | null;
    }[] = [];
    for (const employeeId of employeeIds) {
      if (!validIds.has(employeeId)) continue;
      for (let d = new Date(from); d <= to; d.setUTCDate(d.getUTCDate() + 1)) {
        const offDay = !!working && !working.includes(DAY_NAMES[d.getUTCDay()]);
        if (offDay && data.skipNonWorkingDays) continue;
        rows.push({
          employeeId, date: new Date(d), companyId,
          shiftId: data.isDayOff || offDay ? null : (data.shiftId ?? null),
          isDayOff: !!data.isDayOff || offDay,
          projectId: onSite.projectId,
          address: onSite.address,
          onsiteApprovalStatus: onSite.needsApproval && !data.isDayOff ? 'PENDING' : 'NONE',
          // A day the shift doesn't operate is an off day; a window on it would
          // be meaningless and would show up as a phantom time on the grid.
          startTime: data.isDayOff || offDay ? null : window.startTime,
          endTime: data.isDayOff || offDay ? null : window.endTime,
        });
      }
    }
    if (!rows.length) return { written: 0, skipped: 0 };

    if (data.overwriteExisting === false) {
      // Leave existing entries alone; only fill empty cells.
      const existing = await this.prisma.shiftRosterEntry.findMany({
        where: { companyId, employeeId: { in: [...validIds] }, date: { gte: from, lte: to } },
        select: { employeeId: true, date: true },
      });
      const taken = new Set(existing.map(e => `${e.employeeId}|${toKey(e.date)}`));
      const fresh = rows.filter(r => !taken.has(`${r.employeeId}|${toKey(r.date)}`));
      if (fresh.length) await this.prisma.shiftRosterEntry.createMany({ data: fresh });
      return { written: fresh.length, skipped: rows.length - fresh.length };
    }

    // Replace the range outright, then insert — far cheaper than N upserts.
    await this.prisma.shiftRosterEntry.deleteMany({
      where: { companyId, employeeId: { in: [...validIds] }, date: { gte: from, lte: to } },
    });
    for (let i = 0; i < rows.length; i += 1000) {
      await this.prisma.shiftRosterEntry.createMany({ data: rows.slice(i, i + 1000) });
    }

    // "No Project" bulk — alert the Administrator + HR once per affected person.
    if (onSite.needsApproval && !data.isDayOff) {
      for (const employeeId of validIds) {
        await this.notifyOnsiteApprovers(companyId, employeeId, from);
      }
    }

    return { written: rows.length, skipped: 0 };
  }

  /**
   * Set the standing shift (Employee.shiftId) for many people. With
   * clearFutureRoster, roster entries from today on are removed, days off
   * included, so the new shift alone decides working days and days off.
   */
  async setPermanentShift(companyId: number, data: { employeeIds: number[]; shiftId: number; clearFutureRoster?: boolean }) {
    const ids = data.employeeIds || [];
    if (!ids.length) throw new BadRequestException('Select at least one employee');
    if (!data.shiftId) throw new BadRequestException('Choose a shift');
    await this.assertShift(companyId, data.shiftId);
    const res = await this.prisma.employee.updateMany({
      where: { companyId, id: { in: ids } },
      data: { shiftId: data.shiftId },
    });
    let clearedRoster = 0;
    if (data.clearFutureRoster) {
      const today = dateKey(new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }));
      const del = await this.prisma.shiftRosterEntry.deleteMany({
        where: { companyId, employeeId: { in: ids }, date: { gte: today } },
      });
      clearedRoster = del.count;
    }
    return { updated: res.count, clearedRoster };
  }

  async clearRange(companyId: number, data: { employeeIds: number[]; start: string; end: string }) {
    const res = await this.prisma.shiftRosterEntry.deleteMany({
      where: {
        companyId,
        employeeId: { in: data.employeeIds || [] },
        date: { gte: dateKey(data.start), lte: dateKey(data.end) },
      },
    });
    return { cleared: res.count };
  }

  /** Pending on-site ("No Project") requests awaiting Administrator/HR. */
  async getPendingOnsiteApprovals(companyId: number) {
    return this.prisma.shiftRosterEntry.findMany({
      where: { companyId, onsiteApprovalStatus: 'PENDING' },
      include: {
        employee: {
          select: { id: true, firstName: true, lastName: true, avatarUrl: true, designation: true, department: { select: { name: true } } },
        },
        shift: { select: { id: true, name: true } },
        project: { select: { id: true, name: true } },
      },
      orderBy: [{ date: 'asc' }, { employee: { firstName: 'asc' } }],
    });
  }

  /** Approve or reject an on-site "No Project" request. Only Admins and HR. */
  async resolveOnsiteApproval(
    companyId: number,
    entryId: number,
    action: 'APPROVED' | 'REJECTED',
    actorUserId: number,
    actorRole: string,
  ) {
    if (!['ADMIN', 'HR', 'SUPERADMIN'].includes(actorRole)) {
      throw new ForbiddenException('Only Administrators and HR can approve on-site requests');
    }
    const entry = await this.prisma.shiftRosterEntry.findFirst({ where: { id: entryId, companyId } });
    if (!entry) throw new NotFoundException('On-site request not found');
    if (entry.onsiteApprovalStatus !== 'PENDING') {
      throw new BadRequestException('Request is no longer pending');
    }

    if (action === 'REJECTED') {
      // Falls back to the standing shift — the on-site assignment is voided.
      await this.prisma.shiftRosterEntry.delete({ where: { id: entryId } });
      await this.notifyRequester(entry, 'REJECTED');
      return { id: entryId, status: 'REJECTED', entryId };
    }

    const updated = await this.prisma.shiftRosterEntry.update({
      where: { id: entryId },
      data: { onsiteApprovalStatus: 'APPROVED', approvedByUserId: actorUserId },
    });
    await this.notifyRequester(entry, 'APPROVED');
    return updated;
  }

  /** Best-effort notification to Administrator + HR that an on-site request needs them. */
  private async notifyOnsiteApprovers(companyId: number, employeeId: number, date: Date) {
    try {
      const emp = await this.prisma.employee.findUnique({
        where: { id: employeeId },
        select: { userId: true, firstName: true, lastName: true },
      });
      const name = emp ? `${emp.firstName} ${emp.lastName}`.trim() : `Employee #${employeeId}`;
      await this.notifications.notifyApprovers({
        companyId,
        roles: ['ADMIN', 'HR', 'SUPERADMIN'],
        title: 'On-site request awaiting approval',
        message: `${name} requested On-site work (No Project) on ${toKey(date)}`,
        type: 'ACTION_REQUIRED',
        linkUrl: '/attendance/shift-roster',
        excludeUserId: emp?.userId ?? undefined,
      });
    } catch {
      // Notifications are best-effort — never fail an assignment because of one.
    }
  }

  /** Tell the requester their on-site request was decided. */
  private async notifyRequester(
    entry: { employeeId: number; date: Date },
    status: 'APPROVED' | 'REJECTED',
  ) {
    try {
      const emp = await this.prisma.employee.findUnique({
        where: { id: entry.employeeId },
        select: { userId: true, firstName: true, lastName: true },
      });
      if (!emp?.userId) return;
      await this.notifications.createNotification(
        emp.userId,
        status === 'APPROVED' ? 'On-site request approved' : 'On-site request rejected',
        `Your on-site (No Project) request for ${toKey(entry.date)} was ${status.toLowerCase()}.`,
        status === 'APPROVED' ? 'SUCCESS' : 'INFO',
        '/attendance/shift-roster',
      );
    } catch {
      // Best-effort.
    }
  }

  private async assertEmployee(companyId: number, employeeId: number) {
    const e = await this.prisma.employee.findFirst({ where: { id: employeeId, companyId }, select: { id: true } });
    if (!e) throw new BadRequestException('Employee not found');
    return e;
  }

  private async assertShift(companyId: number, shiftId: number) {
    const s = await this.prisma.shift.findFirst({ where: { id: shiftId, companyId } });
    if (!s) throw new BadRequestException('Shift not found');
    return s;
  }

  /**
   * Enforce the on-site workflow on the server as well as in the UI. This
   * prevents direct API calls from creating an on-site assignment without a
   * project (or the explicit No Project approval path) and a work address.
   */
  private async resolveOnSiteDetails(
    companyId: number,
    shift: { name: string } | null,
    data: { isDayOff?: boolean; projectId?: number | null; address?: string | null; needsApproval?: boolean },
  ) {
    const isOnSite = !!shift?.name && shift.name.toLowerCase().replace(/[^a-z]/g, '').includes('onsite');
    const requestedAddress = data.address?.trim() || null;

    if (!isOnSite || data.isDayOff) {
      if (data.needsApproval || data.projectId || requestedAddress) {
        throw new BadRequestException('Project and address details can only be used with an on-site shift');
      }
      return { projectId: null, address: null, needsApproval: false, isOnSite: false };
    }

    if (data.needsApproval) {
      if (data.projectId) throw new BadRequestException('Choose either a project or No Project, not both');
      if (!requestedAddress) throw new BadRequestException('Enter the on-site address');
      return { projectId: null, address: requestedAddress, needsApproval: false, isOnSite: true };
    }

    if (!data.projectId) {
      if (!requestedAddress) throw new BadRequestException('Enter an on-site address');
      return { projectId: null, address: requestedAddress, needsApproval: false, isOnSite: true };
    }
    const project = await this.prisma.project.findFirst({
      where: { id: data.projectId, companyId },
      select: { id: true, address: true },
    });
    if (!project) throw new BadRequestException('Selected project was not found');

    // The configured project address is the default, while a user-entered
    // address can be retained for a specific site visit.
    const address = requestedAddress || project.address?.trim() || null;
    if (!address) throw new BadRequestException('The selected project has no address; enter an on-site address');
    return { projectId: project.id, address, needsApproval: false, isOnSite: true };
  }
}
