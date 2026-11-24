import { Injectable, BadRequestException, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { AttendanceService } from '../../attendance/attendance.service';
import { NotificationsService } from '../../notifications/notifications.service';
import { haversineKm, distanceAllowingAccuracyM } from '../../common/geo.util';
import { istDateKey } from '../../common/timezone.util';
import { FIELD_VISIT_STATUS, FIELD_VISIT_DAY, OPEN_VISIT_DAYS } from '../field-visit-status';

/**
 * A clock refused because of where the person is standing (§6, §12).
 *
 * Its own type so the caller can tell a geofence refusal from every other
 * BadRequest and leave a note about it — the toast disappears, and "why is
 * there no attendance for that day" is asked later, by somebody else.
 */
export class GeofenceRefusal extends BadRequestException {
  constructor(message: string, readonly distanceM: number) {
    super(message);
  }
}

export interface ClockData {
  /** Which trip, when somebody is on more than one today. */
  requestId?: number;
  /** The task being clocked against (§5). */
  issueId?: number;
  lat?: number;
  lng?: number;
  /** The browser's own accuracy radius for lat/lng, in metres. */
  accuracy?: number;
  ipAddress?: string;
  /** Only read when closing a previous day's session. */
  reason?: string;
}

/**
 * Clocking a day of an approved field visit (§5, §6).
 *
 * The rule this exists for: a clock-in counts only from within 1 kilometre of
 * the site the request was approved for. The radius lives on the request, so
 * the distance a day was judged against stays readable afterwards, and the
 * measured distance is stored whether or not it passed — a marginal clock-in
 * should stay arguable rather than be reduced to a yes.
 *
 * Attendance itself is not re-implemented here. The ordinary clock-in already
 * owns open sessions, lateness, half days and the attendance log, and a second
 * implementation of those rules for field days would be a second set of
 * answers. This validates the site and the task, delegates the attendance, and
 * then records what the day looked like from the site.
 */
@Injectable()
export class FieldVisitClockService {
  constructor(
    private prisma: PrismaService,
    private attendance: AttendanceService,
    private notifications: NotificationsService,
  ) {}

  /** Where these notifications send somebody. */
  private readonly LINK = '/field-visits/my';

  private readonly DAY_SELECT = {
    id: true, visitDate: true, isHoliday: true, status: true,
    clockInTime: true, clockInDistanceKm: true,
    clockOutTime: true, clockOutDistanceKm: true,
    // Travel allowance (Delhi NCR visits): what the journey buttons show.
    journeyVehicle: true, journeyStartAt: true, journeyEndAt: true, journeyTrackedKm: true,
    issue: { select: { id: true, key: true, title: true } },
    request: {
      select: {
        id: true, requestNumber: true, status: true, travelZone: true,
        location: true, latitude: true, longitude: true, geofenceRadiusM: true,
        startTime: true, endTime: true,
        project: { select: { id: true, name: true, key: true } },
      },
    },
  } as const;

  private async employeeOf(userId: number) {
    const employee = await this.prisma.employee.findUnique({
      where: { userId }, select: { id: true, companyId: true },
    });
    if (!employee) throw new NotFoundException('Employee profile not found');
    return employee;
  }

  /**
   * Today's field visit, with the tasks this person may clock against.
   *
   * What the Field Visit screen opens onto: everything needed to show where to
   * be, how far away that is, and which task to pick — without a clock-in
   * having to be attempted to find out.
   */
  async today(userId: number) {
    const employee = await this.employeeOf(userId);
    const days = await this.prisma.fieldVisitAttendance.findMany({
      where: {
        employeeId: employee.id,
        visitDate: istDateKey(new Date()),
        status: { in: OPEN_VISIT_DAYS },
        request: { status: FIELD_VISIT_STATUS.APPROVED },
      },
      orderBy: [{ requestId: 'desc' }, { id: 'desc' }],
      select: this.DAY_SELECT,
    });
    // Overnight hours (24 Nov 2026): last night's visit is still "today" until clocked out.
    days.unshift(...await this.openOvernightFromYesterday(employee.id));

    return Promise.all(days.map(async (day) => ({
      ...day,
      tasks: await this.clockableIssues(day.request.id, employee.id),
    })));
  }

  /**
   * The tasks this person may clock against on this trip.
   *
   * Two kinds, and they have to be found two different ways. A task the trip
   * created belongs to the trip outright and names its person in `assigneeId`.
   * A task the trip adopted is the project's own — it may have had an assignee
   * and a history of its own long before anybody mentioned a site visit — and
   * the trip reaches it through the lines that point at it, with the person
   * identified as a member.
   *
   * Reading only the first kind would offer somebody who went on a visit to do
   * project work nothing at all, which is the whole point of adopting a task in
   * the first place. Reading only the second would hide the cards the trip
   * genuinely made for them.
   */
  private async clockableIssues(requestId: number, employeeId: number) {
    const links = await this.prisma.fieldVisitRequestTask.findMany({
      where: { requestId, issueId: { not: null } },
      select: { issueId: true },
    });
    const adopted = links.map((l) => l.issueId).filter((id): id is number => id != null);

    return this.prisma.issue.findMany({
      where: {
        isArchived: false,
        OR: [
          { fieldVisitRequestId: requestId, assigneeId: employeeId },
          // Only the visit's tasks that are this person's own — assignee or
          // member, as the board has it. Approval no longer adds everyone
          // going to every task, so a colleague's task on the same trip is
          // not offered; the PM adds someone to it on the board if they are
          // genuinely working it.
          ...(adopted.length
            ? [{
                id: { in: adopted },
                OR: [{ assigneeId: employeeId }, { members: { some: { employeeId } } }],
              }]
            : []),
        ],
      },
      select: { id: true, key: true, title: true, status: true },
      orderBy: [{ position: 'asc' }],
    });
  }

  // ─── The 1 kilometre ───────────────────────────────────────────────────────

  /**
   * How far off the site they are, refusing anything beyond the radius (§6).
   *
   * Rounded to the nearest metre before the comparison so that exactly 1 km
   * is inside, as the spec says it is, rather than turned away by the last
   * bits of a floating-point division.
   */
  private measureFromSite(request: any, lat?: number, lng?: number, accuracy?: number): number {
    if (lat == null || lng == null || !Number.isFinite(lat) || !Number.isFinite(lng)) {
      throw new BadRequestException('Your location is required to clock in or out of a field visit.');
    }

    const distanceKm = haversineKm(request.latitude, request.longitude, lat, lng);
    const distanceM = Math.round(distanceKm * 1000);
    const radiusM = request.geofenceRadiusM ?? 1000;

    if (Math.round(distanceAllowingAccuracyM(distanceKm, accuracy)) > radiusM) {
      throw new GeofenceRefusal(
        `You are outside the approved Field Visit location. Please move within ${radiusM} metres`
        + ` of the site to Clock In/Clock Out. You are ${this.spokenDistance(distanceM)} from ${request.location}.`,
        distanceM,
      );
    }
    return distanceKm;
  }

  private spokenDistance(metres: number): string {
    return metres >= 1000 ? `${(metres / 1000).toFixed(1)}km` : `${metres}m`;
  }

  // ─── Finding the day ───────────────────────────────────────────────────────

  /** True when the visit's hours run past midnight (e.g. 23:30–02:30). */
  static isOvernight(r: { startTime?: string | null; endTime?: string | null }): boolean {
    return !!r.startTime && !!r.endTime && r.endTime <= r.startTime;
  }

  /**
   * Overnight hours (24 Nov 2026): a visit day that started last night, is
   * clocked in and not yet out. Its clock-out happens after midnight, on the
   * next calendar day.
   */
  private async openOvernightFromYesterday(employeeId: number, requestId?: number) {
    const yesterday = new Date(istDateKey(new Date()).getTime() - 86_400_000);
    const rows = await this.prisma.fieldVisitAttendance.findMany({
      where: {
        employeeId, visitDate: yesterday,
        status: { in: OPEN_VISIT_DAYS },
        clockInTime: { not: null }, clockOutTime: null,
        request: { status: FIELD_VISIT_STATUS.APPROVED, ...(requestId ? { id: Number(requestId) } : {}) },
      },
      select: this.DAY_SELECT,
    });
    return rows.filter((d: any) => FieldVisitClockService.isOvernight(d.request));
  }

  private async dayForToday(employeeId: number, requestId?: number, forClockOut = false) {
    if (forClockOut) {
      const open = await this.openOvernightFromYesterday(employeeId, requestId);
      if (open.length === 1) return open[0];
    }
    const days = await this.prisma.fieldVisitAttendance.findMany({
      where: {
        employeeId,
        visitDate: istDateKey(new Date()),
        status: { in: OPEN_VISIT_DAYS },
        request: {
          status: FIELD_VISIT_STATUS.APPROVED,
          ...(requestId ? { id: Number(requestId) } : {}),
        },
      },
      select: this.DAY_SELECT,
    });

    if (!days.length) {
      throw new BadRequestException(
        'You are not scheduled on an approved field visit today.',
      );
    }
    // Two trips on one day is a mistake somebody has to resolve, but it must
    // not be resolved here by picking one: the clock-in would land on whichever
    // the database returned first.
    if (days.length > 1) {
      throw new BadRequestException(
        `You are scheduled on ${days.length} field visits today`
        + ` (${days.map((d) => d.request.requestNumber).join(', ')}) — say which one you are clocking into.`,
      );
    }
    return days[0];
  }

  /**
   * The task they said they were there to do (§5).
   *
   * Required when approval actually gave them one, which after §4 it always
   * does. Left optional otherwise rather than refusing the clock-in: a trip
   * whose tasks were archived is still a day somebody worked.
   */
  private async resolveTask(
    requestId: number, employeeId: number, issueId?: number,
  ): Promise<number | null> {
    const assigned = await this.clockableIssues(requestId, employeeId);
    if (!assigned.length) return null;

    if (issueId == null) {
      throw new BadRequestException('Pick the task you are clocking in for.');
    }
    if (!assigned.some((i) => i.id === Number(issueId))) {
      throw new BadRequestException('That task is not one of yours on this field visit.');
    }
    return Number(issueId);
  }

  // ─── Clocking ──────────────────────────────────────────────────────────────

  async clockIn(userId: number, data: ClockData) {
    const employee = await this.employeeOf(userId);
    const day = await this.dayForToday(employee.id, data?.requestId);

    if (day.status === FIELD_VISIT_DAY.ON_LEAVE) {
      throw new BadRequestException(
        `You are on approved leave for ${day.request.requestNumber} today, so this day is not yours to clock.`,
      );
    }
    if (day.clockInTime) {
      throw new BadRequestException(
        `You clocked into ${day.request.requestNumber} at ${this.spokenTime(day.clockInTime)} today.`,
      );
    }

    const issueId = await this.resolveTask(day.request.id, employee.id, data?.issueId);
    const distanceKm = await this.measureOrTell(
      employee.id, day, data?.lat, data?.lng, 'clock in', data?.accuracy,
    );

    // Attendance first, and deliberately not in a transaction with the day
    // below: it is the call that can still refuse — an abandoned session from
    // last week, an existing clock-in — and those refusals must leave the
    // field visit day untouched rather than half-clocked.
    await this.attendance.clockIn(
      userId,
      { lat: data?.lat, lng: data?.lng, ipAddress: data?.ipAddress },
      {
        fieldVisit: {
          requestId: day.request.id,
          requestNumber: day.request.requestNumber,
          projectId: day.request.project?.id ?? null,
        },
      },
    );

    return this.prisma.fieldVisitAttendance.update({
      where: { id: day.id },
      data: {
        clockInTime: new Date(),
        clockInLat: data.lat,
        clockInLng: data.lng,
        clockInDistanceKm: distanceKm,
        issueId,
        status: FIELD_VISIT_DAY.IN_PROGRESS,
      },
      select: this.DAY_SELECT,
    });
  }

  /**
   * Measure, and when it is refused, leave a note saying so (§12).
   *
   * The message on screen is gone the moment the page moves. A notification
   * survives, which matters when somebody asks a week later why a day has no
   * attendance against it — "blocked, 1.2km away, 09:04" is an answer.
   */
  private async measureOrTell(
    employeeId: number, day: any, lat: number | undefined, lng: number | undefined,
    what: string, accuracy?: number,
  ): Promise<number> {
    try {
      return this.measureFromSite(day.request, lat, lng, accuracy);
    } catch (error) {
      if (error instanceof GeofenceRefusal) {
        const employee = await this.prisma.employee.findUnique({
          where: { id: employeeId },
          select: { userId: true, companyId: true },
        });
        if (employee?.userId) {
          await this.notifications.createNotification(
            employee.userId,
            `Could not ${what} — too far from the site`,
            `${day.request.requestNumber} at ${day.request.location}:`
            + ` you were ${this.spokenDistance(error.distanceM)} away,`
            + ` outside the ${day.request.geofenceRadiusM ?? 1000} m radius.`,
            'WARNING',
            this.LINK,
            employee.companyId,
          );
        }
      }
      throw error;
    }
  }

  async clockOut(userId: number, data: ClockData) {
    const employee = await this.employeeOf(userId);
    const day = await this.dayForToday(employee.id, data?.requestId, true);

    if (!day.clockInTime) {
      throw new BadRequestException('You have not clocked into this field visit yet.');
    }
    if (day.clockOutTime) {
      throw new BadRequestException(
        `You clocked out of ${day.request.requestNumber} at ${this.spokenTime(day.clockOutTime)} today.`,
      );
    }

    // The same radius on the way out. Leaving the site and closing the day
    // from the road is exactly what the rule is there to catch.
    const distanceKm = await this.measureOrTell(
      employee.id, day, data?.lat, data?.lng, 'clock out', data?.accuracy,
    );

    await this.attendance.clockOut(
      userId,
      { lat: data?.lat, lng: data?.lng, reason: data?.reason },
      {
        fieldVisit: {
          requestId: day.request.id,
          requestNumber: day.request.requestNumber,
          projectId: day.request.project?.id ?? null,
        },
      },
    );

    const closed = await this.prisma.fieldVisitAttendance.update({
      where: { id: day.id },
      data: {
        clockOutTime: new Date(),
        clockOutLat: data.lat,
        clockOutLng: data.lng,
        clockOutDistanceKm: distanceKm,
        status: FIELD_VISIT_DAY.COMPLETED,
      },
      select: this.DAY_SELECT,
    });

    await this.completeIfNothingLeft(day.request.id);
    return closed;
  }

  /**
   * Close the trip once nobody is still expected on it (§3).
   *
   * COMPLETED existed as a status that nothing ever set, so every trip stayed
   * APPROVED for ever — including ones that finished months ago. The last
   * clock-out of the last person is the moment it is over, so that is where
   * this asks the question.
   *
   * Days somebody is on leave for do not hold a trip open; nobody is coming.
   * A day that was simply never clocked does, which the nightly sweep picks up
   * once the end date has passed.
   */
  async completeIfNothingLeft(requestId: number): Promise<void> {
    const open = await this.prisma.fieldVisitAttendance.count({
      where: { requestId, status: { in: OPEN_VISIT_DAYS } },
    });
    if (open > 0) return;

    const request = await this.prisma.fieldVisitRequest.findFirst({
      where: { id: requestId, status: FIELD_VISIT_STATUS.APPROVED },
      select: { id: true, raisedById: true, companyId: true, requestNumber: true, location: true },
    });
    if (!request) return;

    await this.prisma.$transaction(async (tx) => {
      await tx.fieldVisitRequest.update({
        where: { id: requestId },
        data: { status: FIELD_VISIT_STATUS.COMPLETED },
      });
      await tx.fieldVisitRequestActivity.create({
        data: {
          requestId,
          action: 'COMPLETED',
          detail: 'Every scheduled day has been clocked out',
          actorId: request.raisedById,
        },
      });
    });
  }

  private spokenTime(at: Date): string {
    return at.toLocaleTimeString('en-IN', {
      hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kolkata',
    });
  }
}
