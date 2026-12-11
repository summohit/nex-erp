import { describeChanges, diffFields, recordApprovalEdit, requireEditReason } from '../../common/approval-edits';
import { Optional,
  Injectable, Logger, NotFoundException, ForbiddenException, BadRequestException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { NotificationsService } from '../../notifications/notifications.service';
import { TravelAllowanceService, TRAVEL_ZONE } from '../travel/travel-allowance.service';
import { FieldVisitActivationService } from './field-visit-activation.service';
import { FIELD_VISIT_STATUS, FIELD_VISIT_DAY } from '../field-visit-status';
import { CompanyRole, isCompanyAdmin, isSuperAdmin } from '../../common/company-roles';

/**
 * Who is notified about a trip awaiting a decision.
 *
 * A list rather than a predicate because it is also sent to the notification
 * service as a targeting filter, which queries by role rather than asking a
 * question about one. isCompanyAdmin() decides whether a given person may
 * rule on a trip; this says who to go and tell.
 */
const APPROVER_ROLES: CompanyRole[] = ['SUPERADMIN', 'ADMIN'];

// Re-exported so callers that already import it from here keep working.
export { FIELD_VISIT_STATUS, FIELD_VISIT_DAY };

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Statuses a general task may be in to be put on a visit. Narrower than the
 * project picker's "not closed": a general visit exists to get someone's
 * outstanding work done, so review and finished work are not on offer.
 */
const GENERAL_TASK_STATUSES = ['TODO', 'IN_PROGRESS'];

/** What an administrator may correct while approving a pending visit. */
export interface FieldVisitApprovalEdits {
  location?: string;
  startDate?: string;
  endDate?: string;
  startTime?: string;
  endTime?: string;
}

const FV_EDIT_LABELS = { location: 'site', startDate: 'from', endDate: 'to', startTime: 'clock-in', endTime: 'clock-out' };

export interface FieldVisitRequestInput {
  /**
   * PROJECT (the default) is raised against `projectId`. GENERAL belongs to no
   * project: it is filed under the company's hidden General project, and its
   * scope is the people's own open general tasks.
   */
  visitType?: 'PROJECT' | 'GENERAL';
  projectId?: number;
  location: string;
  /** The saved site this was picked from, when it was picked (§PB10). */
  visitLocationId?: number | null;
  latitude: number;
  longitude: number;
  startDate: string;
  endDate: string;
  /** Optional: checked against the dates rather than believed. */
  visitDays?: number;
  startTime: string;
  endTime: string;
  remarks?: string;
  /** DELHI_NCR or OUTSTATION; suggested from the site's distance when left out. */
  travelZone?: string | null;
  /** Why an approved trip is being changed; required on a change request. */
  changeReason?: string;
  employeeIds: number[];
  /**
   * What the trip is for. `issueId` names a task that already exists on the
   * project, which approval adopts rather than recreating; omitting it describes
   * new work and keeps approval's old behaviour of minting a card per person.
   */
  tasks: { name?: string; description?: string; issueId?: number }[];
  attachments?: { fileName: string; fileUrl: string; fileSize?: number }[];
  /** Raise and submit in one go, which is what the form's Submit button does. */
  submit?: boolean;
}

/**
 * Field Visit Requests: a project manager asks to take named people to a
 * client site for named days, and an administrator rules on it (§1–§3).
 *
 * Shaped like TaskHoursRequestsService — raise, review, and a record of both —
 * because the company already reads approvals that way. What differs is who
 * decides. A trip commits other people's working days and the attendance they
 * will then be held to, so it is an administrator's call and never the
 * manager's own, even when that manager is an administrator.
 *
 * Approval is where this stops being paperwork: the tasks and the per-day
 * attendance schedule are built from what was approved, which is why the
 * people named here are the source of truth for both (§14). This class owns
 * the lifecycle that fan-out hangs off.
 */
@Injectable()
export class FieldVisitRequestsService {
  private readonly logger = new Logger(FieldVisitRequestsService.name);

  constructor(
    private prisma: PrismaService,
    private notifications: NotificationsService,
    private activation: FieldVisitActivationService,
    /** Optional so specs that build the service without it still work. */
    @Optional() private travel?: TravelAllowanceService,
  ) {}



  /** Where a request is actioned, for the notification links. */
  private readonly LINK = '/field-visits/requests';

  private readonly PERSON = {
    select: {
      id: true,
      firstName: true,
      lastName: true,
      avatarUrl: true,
      employeeCode: true,
      department: { select: { id: true, name: true } },
      designation: { select: { id: true, name: true } },
      user: { select: { email: true } },
    },
  } as const;

  private readonly SELECT = {
    id: true, requestNumber: true, location: true,
    latitude: true, longitude: true, geofenceRadiusM: true,
    startDate: true, endDate: true, visitDays: true,
    startTime: true, endTime: true, remarks: true, travelZone: true,
    status: true, rejectionReason: true,
    pendingChange: true, pendingChangeAt: true,
    submittedAt: true, reviewedAt: true, createdAt: true, updatedAt: true,
    project: { select: { id: true, name: true, key: true, color: true, isSystem: true } },
    // The saved site it was planned against, when there is one — what lets a
    // project list its locations (one site can serve several projects).
    visitLocation: { select: { id: true, name: true, address: true, latitude: true, longitude: true } },
    raisedBy: this.PERSON,
    reviewedBy: { select: { id: true, firstName: true, lastName: true } },
    members: { select: { id: true, employee: this.PERSON } },
    tasks: {
      select: {
        id: true, name: true, description: true, position: true, issueId: true,
        // Enough to render the line as the task it points at, rather than as a
        // remembered title: key and status are what tell somebody the work
        // picked from the board is the same work the board still shows.
        issue: {
          select: {
            id: true, key: true, title: true, status: true, priority: true, approvalState: true,
            assignee: { select: { id: true, firstName: true, lastName: true, avatarUrl: true, employeeCode: true } },
          },
        },
      },
      orderBy: { position: 'asc' as const },
    },
    attachments: {
      select: { id: true, fileName: true, fileUrl: true, fileSize: true, createdAt: true },
    },
  };

  // ─── Reading the input ─────────────────────────────────────────────────────

  /**
   * A calendar day, pinned to UTC midnight.
   *
   * Visit days are days on a site, not instants: "22 September" has to be the
   * same row whether it is written by a phone in IST or a server in UTC. UTC
   * midnight is also what the rows already in the table hold, so this keeps
   * new requests comparable with the ones that predate this code.
   */
  private parseDay(value: unknown, field: string): Date {
    const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(value ?? '').trim());
    if (!match) throw new BadRequestException(`${field} must be a date (YYYY-MM-DD)`);

    const [, y, m, d] = match;
    const date = new Date(Date.UTC(Number(y), Number(m) - 1, Number(d)));
    // Date.UTC rolls 31 February forward into March rather than refusing it,
    // so the only way to catch an impossible date is to read it back.
    if (date.getUTCMonth() !== Number(m) - 1 || date.getUTCDate() !== Number(d)) {
      throw new BadRequestException(`${field} is not a real date`);
    }
    return date;
  }

  private day(date: Date): string {
    return date.toISOString().slice(0, 10);
  }

  /** "09:00" — a wall-clock time, like Shift, not an instant. */
  private parseTime(value: unknown, field: string): string {
    const text = String(value ?? '').trim();
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(text)) {
      throw new BadRequestException(`${field} must be a 24-hour time (HH:mm)`);
    }
    return text;
  }

  private parseCoordinate(value: unknown, field: string, limit: number): number {
    const n = Number(value);
    if (!Number.isFinite(n) || Math.abs(n) > limit) {
      throw new BadRequestException(`${field} must be between -${limit} and ${limit}`);
    }
    return n;
  }

  /** Days from the first to the last inclusive: 22nd–24th is three days. */
  private spanInDays(start: Date, end: Date): number {
    return Math.round((end.getTime() - start.getTime()) / DAY_MS) + 1;
  }

  private async loadProject(companyId: number, projectId: unknown, general = false) {
    const project = await this.prisma.project.findFirst({
      where: general ? { companyId, isSystem: true } : { id: Number(projectId), companyId, isSystem: false },
      select: {
        id: true, name: true, key: true, leadId: true, isSystem: true,
        members: { select: { employeeId: true, role: true } },
      },
    });
    if (!project) {
      // The General project is created with the first general task, so its
      // absence means there is nothing a general visit could pick.
      if (general) throw new BadRequestException('There are no general tasks yet — create one before raising a general visit');
      throw new NotFoundException('Project not found');
    }
    return { ...project, isGeneral: general };
  }

  /**
   * The trip's scope, with every linked task checked against the project.
   *
   * A line carrying `issueId` is a task the trip adopts rather than retypes, so
   * two things have to be settled here rather than trusted from the form. The
   * task must be one this project actually owns — otherwise a trip could adopt
   * work off another project's board and approval would quietly widen its
   * reach. And the line's `name` is taken from the task rather than from the
   * request, because a remembered title is how the board and the trip end up
   * saying different things about the same piece of work; the task is the
   * record of what it is called.
   *
   * Archived tasks are refused outright. The picker hides them, but the trip
   * is a live commitment about what people will be doing, and sending somebody
   * to a site to do work the board has already closed is not a thing to leave
   * for approval to discover.
   */
  private async normalizeTasks(
    companyId: number, projectId: number, raw: FieldVisitRequestInput['tasks'],
    general?: { employeeIds: number[] },
  ) {
    const wanted = (raw ?? [])
      .map((t) => ({ task: t, issueId: t?.issueId == null ? null : Number(t.issueId) }))
      .filter((r) => r.issueId != null || String(r.task?.name ?? '').trim().length > 0);

    const issueIds = [...new Set(
      wanted.map((r) => r.issueId).filter((id): id is number => Number.isInteger(id)),
    )];
    // A general visit's scope is only ever picked, never typed: there is no
    // project board for approval to mint a described task onto.
    if (general && wanted.some((r) => r.issueId == null)) {
      throw new BadRequestException('A general visit is made of the people\'s own general tasks — pick them from the list');
    }

    const linked = new Map<number, { key: string; title: string; isArchived: boolean }>();
    if (issueIds.length) {
      const found = await this.prisma.issue.findMany({
        where: { id: { in: issueIds }, companyId, projectId },
        select: {
          id: true, key: true, title: true, isArchived: true, status: true, assigneeId: true,
          members: { select: { employeeId: true } },
        },
      });
      if (found.length !== issueIds.length) {
        throw new BadRequestException(
          'One of the selected tasks is not on this project — pick the task from this project\'s own board',
        );
      }
      for (const issue of found) {
        if (issue.isArchived) {
          throw new BadRequestException(
            `${issue.key} ${issue.title} has been archived. Restore it before putting it on a visit.`,
          );
        }
        if (general) {
          if (!GENERAL_TASK_STATUSES.includes(issue.status)) {
            throw new BadRequestException(
              `${issue.key} ${issue.title} is not To Do or In Progress, so it cannot go on a general visit`,
            );
          }
          const owners = [issue.assigneeId, ...issue.members.map((m) => m.employeeId)];
          if (!owners.some((id) => id != null && general.employeeIds.includes(id))) {
            throw new BadRequestException(
              `${issue.key} ${issue.title} is not assigned to anyone going on this visit`,
            );
          }
        }
        linked.set(issue.id, issue);
      }
    }

    const seenIssues = new Set<number>();
    const seenNames = new Set<string>();
    const out: { name: string; description: string | null; position: number; issueId: number | null }[] = [];

    for (const { task, issueId } of wanted) {
      if (issueId != null) {
        // The same task twice is one piece of work, not two. Kept rather than
        // rejected: the form can legitimately offer a task the request already
        // carries, and collapsing it is kinder than an error over a duplicate.
        if (seenIssues.has(issueId)) continue;
        seenIssues.add(issueId);
        out.push({
          name: linked.get(issueId)!.title,
          description: String(task?.description ?? '').trim() || null,
          position: out.length,
          issueId,
        });
        continue;
      }

      const name = String(task?.name ?? '').trim();
      // Two free-text lines that read the same become two cards per person on
      // approval, so the second is folded into the first here instead.
      const fingerprint = name.toLowerCase();
      if (seenNames.has(fingerprint)) continue;
      seenNames.add(fingerprint);
      out.push({
        name,
        description: String(task?.description ?? '').trim() || null,
        position: out.length,
        issueId: null,
      });
    }

    return out;
  }

  /**
   * Everything the request needs, checked before anything is written.
   *
   * The checks that look fussy are the ones the rest of the feature rests on:
   * bad coordinates make a geofence that either blocks everybody or nobody,
   * and a day count that disagrees with the dates leaves "how long is this
   * visit" with two answers.
   */
  private async normalize(companyId: number, data: FieldVisitRequestInput) {
    const general = data?.visitType === 'GENERAL';
    const project = await this.loadProject(companyId, data?.projectId, general);

    const location = String(data?.location ?? '').trim();
    if (!location) {
      throw new BadRequestException('Name the site — it is what everyone reads on the schedule');
    }

    const latitude = this.parseCoordinate(data?.latitude, 'Latitude', 90);
    const longitude = this.parseCoordinate(data?.longitude, 'Longitude', 180);
    // 0°, 0° is in the Atlantic. It is what an unset map picker leaves behind,
    // and every clock-in on this trip is measured from here.
    if (latitude === 0 && longitude === 0) {
      throw new BadRequestException('Pick the site on the map — every clock-in is measured from these coordinates');
    }

    const startDate = this.parseDay(data?.startDate, 'Start date');
    const endDate = this.parseDay(data?.endDate, 'End date');
    if (endDate < startDate) {
      throw new BadRequestException('The visit cannot end before it starts');
    }

    // Derived, never taken on trust. If the form sent a number it has to be
    // this one, so a mismatch is a disagreement worth showing rather than
    // silently resolving.
    const visitDays = this.spanInDays(startDate, endDate);
    if (data?.visitDays != null && Number(data.visitDays) !== visitDays) {
      throw new BadRequestException(
        `${this.day(startDate)} to ${this.day(endDate)} is ${visitDays} day(s), not ${Number(data.visitDays)}`,
      );
    }

    const startTime = this.parseTime(data?.startTime, 'Expected clock-in');
    const endTime = this.parseTime(data?.endTime, 'Expected clock-out');
    // Overnight hours (24 Nov 2026): a clock-out earlier than the clock-in is
    // the next morning (e.g. 23:30–02:30). Only identical times are refused.
    if (endTime === startTime) {
      throw new BadRequestException('The expected clock-in and clock-out cannot be the same time');
    }

    const employeeIds = [
      ...new Set((data?.employeeIds ?? []).map(Number).filter(Number.isInteger)),
    ];
    if (employeeIds.length === 0) {
      throw new BadRequestException('Pick who is going — the tasks and the attendance are created for these people');
    }
    const found = await this.prisma.employee.findMany({
      where: { id: { in: employeeIds }, companyId },
      select: { id: true },
    });
    if (found.length !== employeeIds.length) {
      throw new BadRequestException('One of the selected people is not an employee of this company');
    }

    const tasks = await this.normalizeTasks(
      companyId, project.id, data?.tasks, general ? { employeeIds } : undefined,
    );
    if (tasks.length === 0) {
      throw new BadRequestException('Add at least one task — after approval these are what each person is assigned');
    }

    const attachments = (data?.attachments ?? [])
      .map((a) => ({
        fileName: String(a?.fileName ?? '').trim(),
        fileUrl: String(a?.fileUrl ?? '').trim(),
        fileSize: a?.fileSize == null ? null : Number(a.fileSize),
      }))
      .filter((a) => a.fileName && a.fileUrl);

    return {
      project,
      fields: {
        projectId: project.id,
        location, latitude, longitude,
        // Which saved site this came from, when it came from one. The location
        // text and pin above are copied onto the trip regardless — this only
        // records the provenance, so retiring a site later cannot rewrite
        // where somebody actually went.
        visitLocationId: data?.visitLocationId == null ? null : Number(data.visitLocationId),
        startDate, endDate, visitDays,
        startTime, endTime,
        remarks: String(data?.remarks ?? '').trim() || null,
        travelZone: await this.resolveTravelZone(companyId, data?.travelZone, latitude, longitude),
      },
      employeeIds,
      tasks,
      attachments,
    };
  }

  /**
   * Delhi NCR or Outstation (decided 15 Oct 2026). The PM's choice stands;
   * left out, it is suggested from the site's distance to the head office.
   */
  private async resolveTravelZone(companyId: number, raw: unknown, lat: number, lng: number): Promise<string | null> {
    const zone = String(raw ?? '').trim().toUpperCase();
    if (zone === TRAVEL_ZONE.NCR || zone === TRAVEL_ZONE.OUTSTATION) return zone;
    if (zone) throw new BadRequestException('Travel type must be Delhi NCR or Outstation');
    if (!this.travel) return null;
    return (await this.travel.suggestZone(companyId, lat, lng)).zone;
  }

  // ─── Who may do what ───────────────────────────────────────────────────────

  private isApprover(role: string): boolean {
    return isCompanyAdmin(role);
  }

  private managesProject(project: any, employeeId: number | null): boolean {
    if (employeeId == null) return false;
    if (project?.leadId === employeeId) return true;
    return (project?.members ?? []).some(
      (m: any) => m.employeeId === employeeId && m.role === 'PROJECT_MANAGER',
    );
  }

  /**
   * Whoever runs the project asks; an administrator may raise one anywhere.
   * A general visit has no project manager of its own, so it needs someone who
   * manages at least one project. Employees are sent on visits and clock in at
   * the site; raising and managing them is for project managers and
   * administrators (decided 15 Oct 2026, after an employee raised one).
   */
  private async mayRaise(
    companyId: number, project: any, role: string, employeeId: number | null,
  ): Promise<boolean> {
    if (this.isApprover(role)) return true;
    if (project?.isSystem) return this.managesAnyProject(companyId, employeeId);
    return this.managesProject(project, employeeId);
  }

  /** Lead of, or PROJECT_MANAGER on, at least one real project. */
  private async managesAnyProject(companyId: number, employeeId: number | null): Promise<boolean> {
    if (employeeId == null) return false;
    const count = await this.prisma.project.count({
      where: {
        companyId,
        isSystem: false,
        OR: [
          { leadId: employeeId },
          { members: { some: { employeeId, role: 'PROJECT_MANAGER' } } },
        ],
      },
    });
    return count > 0;
  }

  /**
   * What a non-administrator is entitled to see: their own trips, the ones on
   * projects they run or are technical architect on, and the ones they are
   * going on once approved. Someone only going on a trip doesn't see it while
   * it is a draft, pending or rejected, since nobody has confirmed it yet; a
   * cancelled one stays so they know it is off (decided 15 Oct 2026).
   */
  private visibilityWhere(companyId: number, role: string, employeeId: number | null) {
    // 3 Dec 2026 (#7): a deleted request is hidden everywhere (kept for audit).
    if (this.isApprover(role)) return { companyId, status: { not: 'DELETED' } };
    const me = employeeId ?? -1;
    return {
      companyId,
      status: { not: 'DELETED' },
      OR: [
        { raisedById: me },
        {
          members: { some: { employeeId: me } },
          status: { in: [FIELD_VISIT_STATUS.APPROVED, FIELD_VISIT_STATUS.COMPLETED, FIELD_VISIT_STATUS.CANCELLED] },
        },
        { project: { leadId: me } },
        { project: { members: { some: { employeeId: me, role: { in: ['PROJECT_MANAGER', 'TECHNICAL_ARCHITECT'] } } } } },
      ],
    };
  }

  // ─── Reading ───────────────────────────────────────────────────────────────

  async list(
    companyId: number, role: string, employeeId: number | null,
    filter: { status?: string; projectId?: string | number } = {},
  ) {
    const projectId = Number(filter?.projectId);
    const rows = await this.prisma.fieldVisitRequest.findMany({
      where: {
        ...this.visibilityWhere(companyId, role, employeeId),
        ...(filter?.status ? { status: filter.status } : {}),
        ...(Number.isInteger(projectId) ? { projectId } : {}),
      },
      orderBy: [{ createdAt: 'desc' }],
      select: this.SELECT,
    });
    // Same rule as getOne's canReview, per row, so the table can offer
    // Approve / Reject without opening each request.
    const approver = this.isApprover(role);
    // Postponed tab: an approved postpone leaves no status behind, only the
    // activity trail, so it is read from there.
    const trail = await this.prisma.fieldVisitRequestActivity.findMany({
      where: { requestId: { in: rows.map((r) => r.id) }, action: { in: ['MODIFICATION_REQUESTED', 'MODIFICATION_APPROVED'] } },
      orderBy: { id: 'asc' }, select: { requestId: true, action: true, detail: true },
    });
    const asked = new Map<number, string>();
    const postponed = new Map<number, string | null>();
    const postponeCount = new Map<number, number>();
    for (const a of trail) {
      if (a.action === 'MODIFICATION_REQUESTED') asked.set(a.requestId, a.detail ?? '');
      else {
        const detail = asked.get(a.requestId);
        if (detail?.startsWith('Asked to postpone')) {
          // Older entries did not record the original dates. The first postpone's are kept.
          postponeCount.set(a.requestId, (postponeCount.get(a.requestId) ?? 0) + 1);
          const from = detail.match(/^Asked to postpone from (\d{4}-\d{2}-\d{2})/)?.[1] ?? null;
          if (!postponed.has(a.requestId)) postponed.set(a.requestId, from);
        }
        asked.delete(a.requestId);
      }
    }
    // #24 (2 Dec 2026): on a project's tab, each person's days and whether they turned up.
    const dayRows = Number.isInteger(projectId) && rows.length
      ? await this.prisma.fieldVisitAttendance.findMany({
          where: { requestId: { in: rows.map((r) => r.id) } },
          select: { requestId: true, employeeId: true, visitDate: true, status: true, clockInTime: true },
          orderBy: { visitDate: 'asc' },
        })
      : [];
    // 3 Dec 2026 (#7): projects this person manages, so each pending row can offer edit / cancel / delete.
    const managed = new Set<number>(employeeId == null ? [] : (await this.prisma.project.findMany({
      where: { companyId, OR: [{ leadId: employeeId }, { members: { some: { employeeId, role: 'PROJECT_MANAGER' } } }] }, select: { id: true },
    })).map((p) => p.id));
    const pendingRights = (r: any) => r.status === FIELD_VISIT_STATUS.PENDING
      && (isSuperAdmin(role) || (!r.project?.isSystem && managed.has(r.project?.id)) || r.raisedBy?.id === employeeId);
    return rows.map((r: any) => ({
      ...r,
      canEdit: (r.status === FIELD_VISIT_STATUS.PENDING && (isSuperAdmin(role) || (!r.project?.isSystem && managed.has(r.project?.id)))) || undefined,
      canCancelPending: pendingRights(r),
      canDeletePending: pendingRights(r),
      ...(Number.isInteger(projectId) ? { days: dayRows.filter((d) => d.requestId === r.id).map(({ requestId, ...d }) => d) } : {}),
      canReview: approver && r.status === FIELD_VISIT_STATUS.PENDING,
      postponeState: r.pendingChange?.kind === 'POSTPONE' ? 'AWAITING' : postponed.has(r.id) ? 'POSTPONED' : null,
      postponedFrom: postponed.get(r.id) ?? null,
      postponeCount: postponeCount.get(r.id) ?? 0,
    }));
  }

  /**
   * One request, or nothing.
   *
   * Someone who may not see it gets the same NotFound as a request that does
   * not exist: a 403 here would confirm that trip FVR-0009 is real, which is
   * more than the caller is entitled to know.
   */
  async getOne(companyId: number, role: string, employeeId: number | null, id: number) {
    const request = await this.prisma.fieldVisitRequest.findFirst({
      where: { id, ...this.visibilityWhere(companyId, role, employeeId) },
      select: {
        ...this.SELECT,
        attendances: {
          select: {
            id: true, visitDate: true, isHoliday: true, status: true,
            // §11 asks Delivery for the coordinates, not only how far off they
            // were: "0.6km away" is a number, while a point on a map is where
            // somebody actually stood.
            clockInTime: true, clockInDistanceKm: true, clockInLat: true, clockInLng: true,
            clockOutTime: true, clockOutDistanceKm: true, clockOutLat: true, clockOutLng: true,
            // Which task the day was clocked against (§5).
            issue: { select: { id: true, key: true, title: true } },
            employee: this.PERSON,
          },
          orderBy: [{ visitDate: 'asc' }],
        },
      },
    });
    if (!request) throw new NotFoundException('Field visit request not found');

    const project = await this.loadProject(companyId, request.project.id, request.project.isSystem);
    // A general visit has no project manager, so the person who raised it
    // stands in for one.
    const mayRaise = await this.mayRaise(companyId, project, role, employeeId);
    // 1 Dec 2026 (#10): the task cards approval created from typed-in lines,
    // so each line on the page can link to its card.
    const visitIssues = await this.prisma.issue.findMany({
      where: { fieldVisitRequestId: request.id },
      select: { id: true, key: true, title: true, isArchived: true },
      orderBy: { id: 'asc' },
    });
    return {
      ...request,
      visitIssues,
      // The Super Admin can correct a request while reviewing it. Other
      // pending requests remain frozen so the decision matches what was filed.
      canEdit: (request.status === FIELD_VISIT_STATUS.DRAFT && mayRaise)
        || (request.status === FIELD_VISIT_STATUS.PENDING && (isSuperAdmin(role) || this.managesProject(project, employeeId))),
      // 3 Dec 2026 (#7): while pending, the project's PMs (and the raiser / Super Admin) may cancel or delete.
      canCancelPending: request.status === FIELD_VISIT_STATUS.PENDING
        && (isSuperAdmin(role) || this.managesProject(project, employeeId) || request.raisedBy?.id === employeeId),
      canDeletePending: request.status === FIELD_VISIT_STATUS.PENDING
        && (isSuperAdmin(role) || this.managesProject(project, employeeId) || request.raisedBy?.id === employeeId),
      canSubmit: request.status === FIELD_VISIT_STATUS.DRAFT
        && mayRaise,
      canReview: request.status === FIELD_VISIT_STATUS.PENDING
        && this.isApprover(role),
      canWithdraw: request.status === FIELD_VISIT_STATUS.PENDING
        && (request.raisedBy?.id === employeeId || this.isApprover(role)),
      // §10: an approved trip is changed by asking, not by editing.
      canRequestChange: request.status === FIELD_VISIT_STATUS.APPROVED
        && !request.pendingChange
        && mayRaise,
      canRequestPostpone: request.status === FIELD_VISIT_STATUS.APPROVED
        && !request.pendingChange
        && (mayRaise || (request.members ?? []).some((m: any) => (m.employee?.id ?? m.employeeId) === employeeId)),
      /** Postpones outright rather than asking. */
      postponesDirectly: mayRaise,
      // The project manager or anyone going may ask; an admin approves.
      canRequestCancel: request.status === FIELD_VISIT_STATUS.APPROVED
        && !request.pendingChange
        && (mayRaise || (request.members ?? []).some((m: any) => (m.employee?.id ?? m.employeeId) === employeeId)),
      /** CHANGE, POSTPONE or CANCEL, when something is waiting. */
      pendingChangeKind: request.pendingChange ? ((request.pendingChange as any).kind ?? 'CHANGE') : null,
      canReviewChange: !!request.pendingChange
        && (this.isApprover(role) || ((request.pendingChange as any).kind === 'POSTPONE' && mayRaise)),
      // Mirrors cancel() and complete(): administrators only, and only while
      // the trip can still be stopped or closed.
      canCancel: this.isApprover(role)
        && !([FIELD_VISIT_STATUS.CANCELLED, FIELD_VISIT_STATUS.REJECTED, FIELD_VISIT_STATUS.COMPLETED] as string[]).includes(request.status),
      canComplete: request.status === FIELD_VISIT_STATUS.APPROVED && this.isApprover(role),
    };
  }

  /**
   * What the signed-in person may do with field visits, so a client can show
   * only what the server would allow. Anyone may raise a General visit from
   * their own general tasks; a project visit needs the project's manager
   * (lead or PROJECT_MANAGER member) or an administrator.
   */
  async capabilities(companyId: number, role: string, employeeId: number | null) {
    const approver = this.isApprover(role);
    const managed = approver || employeeId == null ? [] : await this.prisma.project.findMany({
      where: {
        companyId,
        isSystem: false,
        OR: [
          { leadId: employeeId },
          { members: { some: { employeeId, role: 'PROJECT_MANAGER' } } },
        ],
      },
      select: { id: true },
    });
    return {
      isApprover: approver,
      isSuperAdmin: isSuperAdmin(role),
      /** Raises project visits on every project. */
      allProjects: approver,
      /** The projects this person manages, when not an administrator. */
      managedProjectIds: managed.map((p) => p.id),
      isProjectManager: approver || managed.length > 0,
      /** May raise field visits at all (project or general); employees only go on them. */
      canRaise: approver || managed.length > 0,
    };
  }

  /**
   * The general tasks a general visit can carry: those assigned to (or shared
   * with) any of the people going, still To Do or In Progress. Shaped like a
   * project's issue list so the form's task picker reads both the same way.
   */
  async generalTasks(companyId: number, employeeIds: number[]) {
    const ids = [...new Set(employeeIds.filter(Number.isInteger))];
    if (!ids.length) return [];
    return this.prisma.issue.findMany({
      where: {
        companyId,
        isArchived: false,
        project: { isSystem: true },
        status: { in: GENERAL_TASK_STATUSES },
        OR: [
          { assigneeId: { in: ids } },
          { members: { some: { employeeId: { in: ids } } } },
        ],
      },
      select: {
        id: true, key: true, title: true, status: true, priority: true, dueDate: true,
        assigneeId: true, approvalState: true,
        assignee: { select: { id: true, firstName: true, lastName: true, avatarUrl: true } },
        members: {
          select: {
            employeeId: true,
            employee: { select: { id: true, firstName: true, lastName: true } },
          },
        },
      },
      orderBy: [{ createdAt: 'desc' }],
      take: 500,
    });
  }

  /** Approved leave overlapping people and dates selected in the planning form. */
  async availability(companyId: number, employeeIds: number[], startDate?: string, endDate?: string) {
    const ids = [...new Set(employeeIds.filter(Number.isInteger))];
    const start = startDate ? new Date(`${startDate}T00:00:00.000Z`) : null;
    const end = endDate ? new Date(`${endDate}T00:00:00.000Z`) : null;
    if (!ids.length || !start || !end || Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end < start) return [];

    const leaves = await this.prisma.leaveRequest.findMany({
      where: {
        employeeId: { in: ids }, status: 'APPROVED', deletedAt: null,
        startDate: { lte: end }, endDate: { gte: start }, employee: { companyId },
      },
      select: { employeeId: true, startDate: true, endDate: true },
      orderBy: [{ startDate: 'asc' }],
    });
    // Return only the portion that makes the person unavailable for this trip.
    return leaves.map((leave) => ({
      ...leave,
      startDate: leave.startDate < start ? start : leave.startDate,
      endDate: leave.endDate > end ? end : leave.endDate,
    }));
  }

  /** The §11 audit trail: who created, approved, rejected or cancelled it. */
  async timeline(companyId: number, role: string, employeeId: number | null, id: number) {
    await this.getOne(companyId, role, employeeId, id);
    return this.prisma.fieldVisitRequestActivity.findMany({
      where: { requestId: id },
      orderBy: [{ createdAt: 'asc' }],
      select: {
        id: true, action: true, detail: true, oldValue: true, newValue: true,
        createdAt: true, actor: this.PERSON,
      },
    });
  }

  // ─── Raising ───────────────────────────────────────────────────────────────

  /**
   * FVR/MMYY/NN, resetting its sequence each calendar month just like project
   * codes. The prefix stays distinct from project keys while the familiar
   * monthly shape makes related records easier to scan.
   */
  private async nextRequestNumber(tx: any, companyId: number, offset = 0): Promise<string> {
    const now = new Date();
    const month = String(now.getMonth() + 1).padStart(2, '0');
    const year = String(now.getFullYear()).slice(-2);
    const base = `FVR/${month}${year}/`;
    const existing = await tx.fieldVisitRequest.findMany({
      where: { companyId, requestNumber: { startsWith: base } },
      select: { requestNumber: true },
    });
    const max = existing.reduce((largest: number, request: { requestNumber: string }) => {
      const parts = request.requestNumber.split('/');
      const number = parts.length === 3 ? Number(parts[2]) : 0;
      return Number.isFinite(number) ? Math.max(largest, number) : largest;
    }, 0);
    return `${base}${String(max + 1 + offset).padStart(2, '0')}`;
  }

  private isDuplicateNumber(error: any): boolean {
    return error?.code === 'P2002'
      && String(error?.meta?.target ?? '').includes('requestNumber');
  }

  async create(
    companyId: number, employeeId: number | null, role: string,
    data: FieldVisitRequestInput,
  ) {
    const { project, fields, employeeIds, tasks, attachments } =
      await this.normalize(companyId, data);

    if (!(await this.mayRaise(companyId, project, role, employeeId))) {
      throw new ForbiddenException(project.isGeneral
        ? 'Only a project manager or an administrator raises a field visit'
        : 'Only the project manager raises a field visit for this project');
    }
    if (employeeId == null) {
      throw new ForbiddenException('Your login is not linked to an employee record');
    }

    const submitting = data?.submit === true;
    const now = new Date();

    let created: any;
    for (let attempt = 0; ; attempt++) {
      try {
        created = await this.prisma.$transaction(async (tx) => {
          const request = await tx.fieldVisitRequest.create({
            data: {
              ...fields,
              companyId,
              raisedById: employeeId,
              requestNumber: await this.nextRequestNumber(tx, companyId, attempt),
              status: submitting ? FIELD_VISIT_STATUS.PENDING : FIELD_VISIT_STATUS.DRAFT,
              submittedAt: submitting ? now : null,
              members: { create: employeeIds.map((id) => ({ employeeId: id })) },
              tasks: { create: tasks },
              attachments: {
                create: attachments.map((a) => ({ ...a, uploadedById: employeeId })),
              },
            },
            select: this.SELECT,
          });

          await tx.fieldVisitRequestActivity.create({
            data: {
              requestId: request.id,
              action: 'CREATED',
              detail: `${fields.location}, ${this.day(fields.startDate)} to ${this.day(fields.endDate)}`
                + ` — ${employeeIds.length} person(s), ${tasks.length} task(s)`,
              actorId: employeeId,
            },
          });
          if (submitting) {
            await tx.fieldVisitRequestActivity.create({
              data: { requestId: request.id, action: 'SUBMITTED', actorId: employeeId },
            });
          }
          return request;
        });
        break;
      } catch (error) {
        if (this.isDuplicateNumber(error) && attempt < 4) continue;
        throw error;
      }
    }

    // After the commit, never inside it — a push round trip has no business
    // holding a transaction open, and a notification for a request that then
    // rolled back would point at nothing.
    if (submitting && this.isApprover(role)) {
      return this.autoApprove(companyId, employeeId, created.id);
    }
    if (submitting) {
      await this.notifyAwaitingApproval(companyId, created, employeeId);
      await this.notifyMembersNamed(companyId, created, employeeId);
    }
    return created;
  }

  /**
   * Edit a draft.
   *
   * Only a draft: once it is with an approver the request is what they are
   * ruling on, and once approved the members, dates, site and tasks are what
   * people have been assigned against (§10). Those changes go back through
   * approval instead.
   */
  async update(
    companyId: number, employeeId: number | null, role: string,
    id: number, data: FieldVisitRequestInput,
  ) {
    const existing = await this.prisma.fieldVisitRequest.findFirst({
      where: { id, companyId },
      select: {
        id: true, status: true, raisedById: true, projectId: true,
        location: true, startDate: true, endDate: true,
        latitude: true, longitude: true, startTime: true, endTime: true,
        members: { select: { employeeId: true } },
        tasks: { select: { name: true, issueId: true } },
      },
    });
    if (!existing) throw new NotFoundException('Field visit request not found');

    // 3 Dec 2026 (#7): the project's PMs may also correct a pending request.
    const pmOfProject = existing.status === FIELD_VISIT_STATUS.PENDING && !isSuperAdmin(role)
      ? this.managesProject(await this.loadProject(companyId, existing.projectId).catch(() => null), employeeId)
      : false;
    const superAdminEditingPending = existing.status === FIELD_VISIT_STATUS.PENDING
      && (isSuperAdmin(role) || pmOfProject);
    if (existing.status !== FIELD_VISIT_STATUS.DRAFT && !superAdminEditingPending) {
      throw new BadRequestException(
        existing.status === FIELD_VISIT_STATUS.PENDING
          ? 'This request is with an approver — withdraw it to a draft before editing'
          : `A ${existing.status.toLowerCase().replace('_', ' ')} request cannot be edited`,
      );
    }

    const { project, fields, employeeIds, tasks, attachments } =
      await this.normalize(companyId, data);
    if (!isSuperAdmin(role)
      && !(await this.mayRaise(companyId, project, role, employeeId))
      && existing.raisedById !== employeeId) {
      throw new ForbiddenException('You cannot edit this field visit request');
    }

    const changed = this.describeChanges(existing, fields, employeeIds, tasks);

    const saved = await this.prisma.$transaction(async (tx) => {
      // Members and tasks are replaced wholesale rather than diffed: the form
      // sends the whole list, and matching rows by name would rename a task
      // instead of replacing it whenever two happen to share one.
      await tx.fieldVisitRequestMember.deleteMany({ where: { requestId: id } });
      await tx.fieldVisitRequestTask.deleteMany({ where: { requestId: id } });

      const updated = await tx.fieldVisitRequest.update({
        where: { id },
        data: {
          ...fields,
          members: { create: employeeIds.map((e) => ({ employeeId: e })) },
          tasks: { create: tasks },
          ...(attachments.length
            ? { attachments: { create: attachments.map((a) => ({ ...a, uploadedById: employeeId as number })) } }
            : {}),
        },
        select: this.SELECT,
      });

      if (changed.length) {
        await tx.fieldVisitRequestActivity.create({
          data: {
            requestId: id, action: 'UPDATED',
            detail: changed.join(', '),
            actorId: employeeId as number,
          },
        });
      }
      return updated;
    });
    // 3 Dec 2026 (#7): a PM changed a request that is waiting for approval — tell the approvers.
    if (pmOfProject && changed.length) {
      const me = employeeId ? await this.prisma.employee.findUnique({ where: { id: employeeId }, select: { firstName: true, lastName: true } }) : null;
      await this.notifications.notifyApprovers({
        companyId, roles: APPROVER_ROLES, excludeUserId: null,
        title: 'Field visit request edited',
        message: `${(saved as any).requestNumber} was edited by ${me ? `${me.firstName} ${me.lastName || ''}`.trim() : 'the project manager'} while waiting for approval: ${changed.join(', ')}.`,
        type: 'INFO', linkUrl: this.LINK, extra: { action: { kind: 'FIELD_VISIT', id } },
      }).catch(() => undefined);
    }
    return saved;
  }

  /** Which of the things an approver cares about actually moved. */
  private describeChanges(
    existing: any, fields: any, employeeIds: number[],
    tasks: { name: string; issueId: number | null }[],
  ): string[] {
    const changed: string[] = [];
    if (existing.location !== fields.location) changed.push('site');
    if (existing.latitude !== fields.latitude || existing.longitude !== fields.longitude) {
      changed.push('coordinates');
    }
    if (this.day(existing.startDate) !== this.day(fields.startDate)
      || this.day(existing.endDate) !== this.day(fields.endDate)) {
      changed.push('dates');
    }
    if (existing.startTime !== fields.startTime || existing.endTime !== fields.endTime) {
      changed.push('hours');
    }
    if (fields.travelZone && (existing.travelZone ?? null) !== fields.travelZone) changed.push('travel type');
    const before = (existing.members ?? []).map((m: any) => m.employeeId).sort().join(',');
    if (before !== [...employeeIds].sort().join(',')) changed.push('people');
    // The link, not the wording. Two different tasks can share a title, and
    // swapping one for the other is exactly the change an approver needs told
    // about even though every line still reads the same.
    const taskFingerprint = (rows: any[]) =>
      rows.map((t: any) => `${t.issueId ?? ''}:${t.name}`).join('|');
    if (taskFingerprint(existing.tasks ?? []) !== taskFingerprint(tasks)) changed.push('tasks');
    return changed;
  }

  // ─── Deciding ──────────────────────────────────────────────────────────────

  private async loadForDecision(companyId: number, id: number) {
    const request = await this.prisma.fieldVisitRequest.findFirst({
      where: { id, companyId },
      select: {
        id: true, requestNumber: true, status: true, raisedById: true,
        companyId: true, projectId: true,
        location: true, latitude: true, longitude: true,
        startDate: true, endDate: true, visitDays: true,
        startTime: true, endTime: true, remarks: true, travelZone: true,
        pendingChange: true,
        project: { select: { id: true, name: true, isSystem: true } },
        members: { select: { employeeId: true } },
        tasks: {
          select: { id: true, name: true, description: true, position: true, issueId: true },
          orderBy: { position: 'asc' },
        },
      },
    });
    if (!request) throw new NotFoundException('Field visit request not found');
    return request;
  }

  async submit(companyId: number, employeeId: number | null, role: string, id: number) {
    const request = await this.loadForDecision(companyId, id);
    const project = await this.loadProject(companyId, request.project.id, request.project.isSystem);

    if (!(await this.mayRaise(companyId, project, role, employeeId)) && request.raisedById !== employeeId) {
      throw new ForbiddenException('You cannot submit this field visit request');
    }
    if (request.status !== FIELD_VISIT_STATUS.DRAFT) {
      throw new BadRequestException(`This request is already ${this.spoken(request.status)}`);
    }

    const submitted = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.fieldVisitRequest.update({
        where: { id },
        data: { status: FIELD_VISIT_STATUS.PENDING, submittedAt: new Date() },
        select: this.SELECT,
      });
      await tx.fieldVisitRequestActivity.create({
        data: { requestId: id, action: 'SUBMITTED', actorId: employeeId as number },
      });
      return updated;
    });

    if (this.isApprover(role)) {
      return this.autoApprove(companyId, employeeId, id);
    }
    await this.notifyAwaitingApproval(companyId, submitted, employeeId);
    await this.notifyMembersNamed(companyId, submitted, employeeId);
    return submitted;
  }

  /**
   * Tell the people named on a trip that they are on it (§12).
   *
   * At submission, not approval: being put down for three days at a client
   * site is worth knowing while there is still time to say "I cannot make
   * that", and the approver is often not the person who would hear it first.
   * INFO rather than ACTION_REQUIRED — nothing is being asked of them yet.
   */
  private async notifyMembersNamed(companyId: number, request: any, actorId: number | null) {
    const memberIds = (request.members ?? []).map((m: any) => m.employee?.id ?? m.employeeId);
    if (!memberIds.length) return;

    await this.notifications.notifyEmployees(memberIds, {
      companyId,
      excludeEmployeeId: actorId,
      title: 'You are on a field visit',
      message: `${this.who(request.raisedBy)} has put you on ${request.requestNumber} —`
        + ` ${request.visitDays} day(s) at ${request.location} from ${this.day(request.startDate)},`
        + ' pending approval.',
      type: 'INFO',
      linkUrl: this.LINK,
    });
  }

  /**
   * An administrator approves the trip.
   *
   * Not the person who raised it, even when they are an administrator: a field
   * visit commits other people's days, and approving your own is not an
   * approval. The same rule the additional-hours flow applies to its own
   * requester.
   */
  async approve(
    companyId: number, reviewerId: number | null, role: string, id: number,
    opts: { overrideDayOff?: boolean } = {},
    edits?: FieldVisitApprovalEdits,
    editReason?: string,
  ) {
    let request = await this.requireDecidable(companyId, reviewerId, role, id);
    if (edits && Object.keys(edits).length) {
      const applied = await this.applyApprovalEdits(companyId, reviewerId, request, edits, editReason);
      // Approve what was just saved: the schedule and tasks are built from it.
      if (applied) request = await this.loadForDecision(companyId, id);
    }
    return this.commitApproval(companyId, request, reviewerId, '', opts);
  }

  /**
   * Edit & approve: the administrator corrects the site, dates or hours of a
   * pending visit as part of approving it. Members and tasks are not edited
   * here — changing who goes is a different request, not a correction.
   * Returns false when nothing actually changed.
   */
  private async applyApprovalEdits(
    companyId: number, reviewerId: number | null, request: any,
    edits: FieldVisitApprovalEdits, editReason?: string,
  ): Promise<boolean> {
    const next: Record<string, any> = {};
    if (edits.location !== undefined) {
      next.location = String(edits.location ?? '').trim();
      if (!next.location) throw new BadRequestException('Name the site — it is what everyone reads on the schedule');
    }
    if (edits.startDate !== undefined) next.startDate = this.parseDay(edits.startDate, 'Start date');
    if (edits.endDate !== undefined) next.endDate = this.parseDay(edits.endDate, 'End date');
    if (edits.startTime !== undefined) next.startTime = this.parseTime(edits.startTime, 'Expected clock-in');
    if (edits.endTime !== undefined) next.endTime = this.parseTime(edits.endTime, 'Expected clock-out');

    const startDate = next.startDate ?? request.startDate;
    const endDate = next.endDate ?? request.endDate;
    if (endDate < startDate) throw new BadRequestException('The visit cannot end before it starts');
    const startTime = next.startTime ?? request.startTime;
    const endTime = next.endTime ?? request.endTime;
    if (endTime === startTime) {
      throw new BadRequestException('The expected clock-in and clock-out cannot be the same time');
    }

    const changes = diffFields(request, next);
    if (!Object.keys(changes).length) return false;
    requireEditReason(changes, editReason);

    const data: Record<string, any> = Object.fromEntries(Object.keys(changes).map((k) => [k, next[k]]));
    if (changes.startDate || changes.endDate) data.visitDays = this.spanInDays(startDate, endDate);

    await this.prisma.$transaction(async (tx) => {
      await tx.fieldVisitRequest.update({ where: { id: request.id }, data });
      await tx.fieldVisitRequestActivity.create({
        data: {
          requestId: request.id, action: 'UPDATED',
          detail: `Changed on approval (${describeChanges(changes, FV_EDIT_LABELS)}): ${editReason!.trim()}`,
          actorId: reviewerId as number,
        },
      });
      await recordApprovalEdit(tx, {
        companyId, actorEmployeeId: reviewerId,
        entityType: 'FieldVisitRequest', entityId: request.id,
        changes, reason: editReason,
      });
    });
    if (request.raisedById && request.raisedById !== reviewerId) {
      await this.notifications.notifyEmployees([request.raisedById], {
        companyId,
        title: 'Field visit changed on approval',
        message: `${request.requestNumber ?? 'Your field visit'} was approved with changes (${describeChanges(changes, FV_EDIT_LABELS)}): ${editReason!.trim()}`,
        type: 'PROJECT',
        linkUrl: '/field-visits',
      });
    }
    return true;
  }

  /**
   * A request an administrator submits is approved on the spot.
   *
   * Their submission is already the decision — sending it to another admin
   * only added a wait. A project manager's request still goes to an
   * administrator; that is the approval that matters. The activity log says it
   * was automatic, so nobody reads it as a second person having checked it.
   */
  private async autoApprove(companyId: number, adminId: number | null, id: number) {
    const request = await this.loadForDecision(companyId, id);
    return this.commitApproval(companyId, request, adminId, 'Auto-approved — raised by an administrator. ');
  }

  private async commitApproval(
    companyId: number, request: any, reviewerId: number | null, note = '',
    opts: { overrideDayOff?: boolean } = {},
  ) {
    const id = request.id;

    // The decision and what it commits people to are one write. A trip that
    // was approved but whose tasks and schedule failed to appear is worse than
    // one that was never approved: the manager has already been told it is on.
    const { approved, fanOut } = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.fieldVisitRequest.update({
        where: { id },
        data: {
          status: FIELD_VISIT_STATUS.APPROVED,
          reviewedById: reviewerId,
          reviewedAt: new Date(),
          rejectionReason: null,
        },
        select: this.SELECT,
      });

      const result = await this.activation.activate(tx, request as any, reviewerId, {
        overrideDayOff: opts.overrideDayOff === true,
      });

      await tx.fieldVisitRequestActivity.create({
        data: {
          requestId: id, action: 'APPROVED',
          detail: `${note}${request.visitDays} day(s) at ${request.location}`
            + ` — ${result.issues} task(s) assigned, ${result.attendanceDays} attendance day(s) scheduled`,
          actorId: reviewerId as number,
        },
      });
      return { approved: updated, fanOut: result };
    });

    await this.notifyDecided(companyId, request, approved, 'APPROVED', reviewerId, undefined, fanOut);
    return approved;
  }

  async reject(
    companyId: number, reviewerId: number | null, role: string,
    id: number, reason?: string,
  ) {
    const request = await this.requireDecidable(companyId, reviewerId, role, id);

    const text = String(reason ?? '').trim();
    if (!text) {
      throw new BadRequestException('A reason is required when rejecting — it is what the manager acts on');
    }

    const rejected = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.fieldVisitRequest.update({
        where: { id },
        data: {
          status: FIELD_VISIT_STATUS.REJECTED,
          reviewedById: reviewerId,
          reviewedAt: new Date(),
          rejectionReason: text,
        },
        select: this.SELECT,
      });
      await tx.fieldVisitRequestActivity.create({
        data: { requestId: id, action: 'REJECTED', detail: text, actorId: reviewerId as number },
      });
      return updated;
    });

    await this.notifyDecided(companyId, request, rejected, 'REJECTED', reviewerId, text);
    return rejected;
  }

  private async requireDecidable(
    companyId: number, reviewerId: number | null, role: string, id: number,
  ) {
    const request = await this.loadForDecision(companyId, id);
    if (!this.isApprover(role)) {
      throw new ForbiddenException('Only an administrator approves a field visit request');
    }
    // No "not your own" rule: only administrators decide, and an
    // administrator's own submission is approved automatically anyway
    // (autoApprove). The rule only stranded requests admins raised before
    // that existed, with nobody but another admin able to clear them.
    if (request.status !== FIELD_VISIT_STATUS.PENDING) {
      throw new BadRequestException(`This request is ${this.spoken(request.status)}, so there is nothing to decide`);
    }
    return request;
  }

  /**
   * Called off, by whoever raised it or an administrator.
   *
   * Allowed after approval too — a trip that is no longer happening should not
   * have to be lived with — but anyone already told about it has to be told
   * again, which is why the members are notified from here.
   */
  async cancel(
    companyId: number, employeeId: number | null, role: string,
    id: number, reason?: string,
  ) {
    const request = await this.loadForDecision(companyId, id);

    const isRaiser = employeeId !== null && request.raisedById === employeeId;
    // 3 Dec 2026 (#7): the project's PMs may cancel while it is still pending.
    const pmPending = request.status === FIELD_VISIT_STATUS.PENDING && !request.project?.isSystem
      && this.managesProject(await this.loadProject(companyId, request.projectId).catch(() => null), employeeId);
    if (!this.isApprover(role) && !isRaiser && !pmPending) {
      throw new ForbiddenException('Only the requester, the project manager (while pending) or an administrator can cancel a field visit request');
    }
    const finished: string[] = [
      FIELD_VISIT_STATUS.CANCELLED, FIELD_VISIT_STATUS.REJECTED, FIELD_VISIT_STATUS.COMPLETED,
    ];
    if (finished.includes(request.status)) {
      throw new BadRequestException(`This request is already ${this.spoken(request.status)}`);
    }

    const wasApproved = request.status === FIELD_VISIT_STATUS.APPROVED;
    const text = String(reason ?? '').trim() || null;

    const cancelled = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.fieldVisitRequest.update({
        where: { id },
        data: { status: FIELD_VISIT_STATUS.CANCELLED },
        select: this.SELECT,
      });

      // Only an approved trip claimed anything to give back.
      const undone = wasApproved
        ? await this.activation.deactivate(tx, request as any, employeeId)
        : null;

      await tx.fieldVisitRequestActivity.create({
        data: {
          requestId: id, action: 'CANCELLED',
          detail: [
            text,
            undone && `${undone.issues} task(s) archived, ${undone.attendanceDays} unclocked day(s) released`,
          ].filter(Boolean).join(' — ') || null,
          oldValue: request.status, newValue: FIELD_VISIT_STATUS.CANCELLED,
          actorId: employeeId as number,
        },
      });
      return updated;
    });

    if (!wasApproved && request.status === FIELD_VISIT_STATUS.PENDING) {
      await this.notifyPendingGone(companyId, request, employeeId, 'cancelled', text);
    }
    if (wasApproved) {
      await this.notifications.notifyEmployees(
        [request.raisedById, ...request.members.map((m) => m.employeeId)],
        {
          companyId,
          excludeEmployeeId: employeeId,
          title: 'Field visit cancelled',
          message: `${request.requestNumber} — ${request.location} is off${text ? `: ${text}` : '.'}`,
          type: 'WARNING',
          linkUrl: this.LINK,
        },
      );
    }
    return cancelled;
  }

  async complete(
    companyId: number, employeeId: number | null, role: string, id: number,
  ) {
    const request = await this.loadForDecision(companyId, id);
    if (!this.isApprover(role)) {
      throw new ForbiddenException('Only an administrator can mark a field visit as completed');
    }
    if (request.status !== FIELD_VISIT_STATUS.APPROVED) {
      throw new BadRequestException(`Only an approved trip can be completed; this request is ${this.spoken(request.status)}`);
    }

    const completed = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.fieldVisitRequest.update({
        where: { id },
        data: { status: FIELD_VISIT_STATUS.COMPLETED },
        select: this.SELECT,
      });

      // Update remaining unclocked scheduled days to completed
      await tx.fieldVisitAttendance.updateMany({
        where: { requestId: id, status: FIELD_VISIT_DAY.SCHEDULED },
        data: { status: FIELD_VISIT_DAY.COMPLETED },
      });

      await tx.fieldVisitRequestActivity.create({
        data: {
          requestId: id,
          action: 'COMPLETED',
          detail: 'Marked as completed',
          oldValue: request.status,
          newValue: FIELD_VISIT_STATUS.COMPLETED,
          actorId: employeeId as number,
        },
      });

      return updated;
    });

    return completed;
  }

  async changeStatus(
    companyId: number, employeeId: number | null, role: string,
    id: number, targetStatus: string, reason?: string,
    opts: { overrideDayOff?: boolean } = {},
  ) {
    const request = await this.loadForDecision(companyId, id);
    if (request.status === targetStatus) {
      return request;
    }

    if (targetStatus === FIELD_VISIT_STATUS.APPROVED) {
      if (request.status === FIELD_VISIT_STATUS.PENDING) {
        return this.approve(companyId, employeeId, role, id, opts);
      }
      if (request.status === FIELD_VISIT_STATUS.DRAFT) {
        await this.submit(companyId, employeeId, role, id);
        return this.approve(companyId, employeeId, role, id, opts);
      }
      if (this.isApprover(role)) {
        return this.commitApproval(companyId, request, employeeId, 'Approved by administrator. ', opts);
      }
    }

    if (targetStatus === FIELD_VISIT_STATUS.REJECTED) {
      if (request.status === FIELD_VISIT_STATUS.PENDING) {
        return this.reject(companyId, employeeId, role, id, reason || 'Rejected');
      }
      if (this.isApprover(role)) {
        return this.prisma.$transaction(async (tx) => {
          if (request.status === FIELD_VISIT_STATUS.APPROVED) {
            await this.activation.deactivate(tx, request as any, employeeId);
          }
          const updated = await tx.fieldVisitRequest.update({
            where: { id },
            data: { status: FIELD_VISIT_STATUS.REJECTED, rejectionReason: reason || 'Rejected' },
            select: this.SELECT,
          });
          await tx.fieldVisitRequestActivity.create({
            data: {
              requestId: id, action: 'REJECTED', detail: reason || 'Rejected',
              oldValue: request.status, newValue: FIELD_VISIT_STATUS.REJECTED,
              actorId: employeeId as number,
            },
          });
          return updated;
        });
      }
    }

    if (targetStatus === FIELD_VISIT_STATUS.CANCELLED) {
      return this.cancel(companyId, employeeId, role, id, reason);
    }

    if (targetStatus === FIELD_VISIT_STATUS.COMPLETED) {
      if (request.status === FIELD_VISIT_STATUS.APPROVED) {
        return this.complete(companyId, employeeId, role, id);
      }
      if (this.isApprover(role)) {
        if (request.status !== FIELD_VISIT_STATUS.APPROVED) {
          await this.commitApproval(companyId, request, employeeId, 'Approved and marked completed. ');
        }
        return this.complete(companyId, employeeId, role, id);
      }
    }

    if (targetStatus === FIELD_VISIT_STATUS.PENDING) {
      if (request.status === FIELD_VISIT_STATUS.DRAFT) {
        return this.submit(companyId, employeeId, role, id);
      }
      if (this.isApprover(role)) {
        return this.prisma.$transaction(async (tx) => {
          if (request.status === FIELD_VISIT_STATUS.APPROVED) {
            await this.activation.deactivate(tx, request as any, employeeId);
          }
          const updated = await tx.fieldVisitRequest.update({
            where: { id },
            data: { status: FIELD_VISIT_STATUS.PENDING, rejectionReason: null },
            select: this.SELECT,
          });
          await tx.fieldVisitRequestActivity.create({
            data: {
              requestId: id, action: 'STATUS_CHANGED', detail: 'Reopened to Pending Approval',
              oldValue: request.status, newValue: FIELD_VISIT_STATUS.PENDING,
              actorId: employeeId as number,
            },
          });
          return updated;
        });
      }
    }

    if (targetStatus === FIELD_VISIT_STATUS.DRAFT) {
      return this.withdraw(companyId, employeeId, role, id);
    }

    throw new BadRequestException(`Cannot change status from ${request.status} to ${targetStatus}`);
  }

  async bulkChangeStatus(
    companyId: number, employeeId: number | null, role: string,
    ids: number[], targetStatus: string, reason?: string,
    opts: { overrideDayOff?: boolean } = {},
  ) {
    const results: Array<{ id: number; success: boolean; error?: string; code?: string }> = [];
    for (const id of ids) {
      try {
        await this.changeStatus(companyId, employeeId, role, id, targetStatus, reason, opts);
        results.push({ id, success: true });
      } catch (err: any) {
        // The code travels with the message so the list can offer the same
        // "approve over the days off" choice the detail page does.
        const body = typeof err?.getResponse === 'function' ? err.getResponse() : null;
        results.push({
          id, success: false,
          error: (typeof body === 'object' && body?.message) || err?.message || 'Failed',
          code: typeof body === 'object' ? body?.code : undefined,
        });
      }
    }
    return results;
  }

  private spoken(status: string): string {
    return status.toLowerCase().replace(/_/g, ' ');
  }

  // ─── Telling people ────────────────────────────────────────────────────────

  private who(person: any): string {
    return `${person?.firstName ?? ''} ${person?.lastName ?? ''}`.trim() || 'Someone';
  }

  /**
   * ACTION_REQUIRED, because the trip cannot happen until somebody rules on
   * it — precisely the notification a mute must not swallow.
   */
  private async notifyAwaitingApproval(companyId: number, request: any, raiserId: number | null) {
    const reached = await this.notifications.notifyApprovers({
      companyId,
      roles: APPROVER_ROLES,
      title: 'Field visit awaiting approval',
      message: `${this.who(request.raisedBy)} raised ${request.requestNumber} — `
        + `${request.visitDays} day(s) at ${request.location} for ${request.project?.name ?? 'a project'}.`,
      type: 'ACTION_REQUIRED',
      linkUrl: this.LINK,
      extra: { action: { kind: 'FIELD_VISIT', id: request.id }, avatarUrl: request.raisedBy?.avatarUrl },
    });

    // A company with no administrator other than the requester leaves the trip
    // in a queue nobody is watching. It still has to be approved, so say so
    // here rather than let it age silently.
    if (reached === 0) {
      this.logger.warn(
        `Field visit ${request.requestNumber} reached no approver — `
        + `company ${companyId} has no administrator other than employee ${raiserId}.`,
      );
    }
  }

  /** Tell the manager and everyone named on the trip what was decided (§12). */
  private async notifyDecided(
    companyId: number, request: any, updated: any,
    decision: 'APPROVED' | 'REJECTED', reviewerId: number | null, reason?: string,
    fanOut?: { issues: number },
  ) {
    const approved = decision === 'APPROVED';
    const audience = approved
      ? [request.raisedById, ...request.members.map((m: any) => m.employeeId)]
      : [request.raisedById];

    await this.notifications.notifyEmployees(audience, {
      companyId,
      excludeEmployeeId: reviewerId,
      title: approved ? 'Field visit approved' : 'Field visit rejected',
      // The task count rides on this message rather than arriving as its own
      // notification per task: a three-person trip with four tasks would
      // otherwise send twelve, which is noise, not news.
      message: approved
        ? `${updated.requestNumber} — ${request.visitDays} day(s) at ${request.location} from ${this.day(request.startDate)}.`
          + `${fanOut?.issues ? ` ${fanOut.issues} task(s) are on your board.` : ''}`
        : `${updated.requestNumber} — ${request.location} was declined: ${reason}`,
      type: approved ? 'SUCCESS' : 'WARNING',
      linkUrl: this.LINK,
    });
  }

  // ─── Changing a trip that is already approved (§10) ────────────────────────

  /**
   * Pull a submitted request back to a draft.
   *
   * `update` tells people to do this, so it has to exist. Only before anybody
   * has ruled on it: once approved, changes go through `requestModification`
   * below.
   */
  /** 3 Dec 2026 (#7): tell the team and the approvers a pending request was cancelled or deleted. */
  private async notifyPendingGone(companyId: number, request: any, employeeId: number | null, what: 'cancelled' | 'deleted', reason?: string | null) {
    const me = employeeId ? await this.prisma.employee.findUnique({ where: { id: employeeId }, select: { firstName: true, lastName: true } }) : null;
    const by = me ? `${me.firstName} ${me.lastName || ''}`.trim() : 'an administrator';
    const message = `${request.requestNumber} — ${request.location} was ${what} by ${by} before approval${reason ? `: ${reason}` : '.'}`;
    await this.notifications.notifyEmployees([request.raisedById, ...request.members.map((m: any) => m.employeeId)], {
      companyId, excludeEmployeeId: employeeId, title: `Field visit ${what}`, message, type: 'WARNING', linkUrl: this.LINK,
    }).catch(() => undefined);
    await this.notifications.notifyApprovers({ companyId, roles: APPROVER_ROLES, title: `Field visit ${what}`, message, type: 'INFO', linkUrl: this.LINK }).catch(() => undefined);
  }

  /**
   * 3 Dec 2026 (#7): remove a request that is still waiting for approval.
   * It is hidden everywhere (status DELETED) but kept, with its history, for audit.
   */
  async remove(companyId: number, employeeId: number | null, role: string, id: number, reason?: string) {
    const request = await this.loadForDecision(companyId, id);
    if (request.status !== FIELD_VISIT_STATUS.PENDING) {
      throw new BadRequestException(`Only a request waiting for approval can be deleted — this one is ${this.spoken(request.status)}`);
    }
    const isRaiser = employeeId !== null && request.raisedById === employeeId;
    const pm = !request.project?.isSystem && this.managesProject(await this.loadProject(companyId, request.projectId).catch(() => null), employeeId);
    if (!isSuperAdmin(role) && !isRaiser && !pm) {
      throw new ForbiddenException('Only the project manager, the requester or the Super Admin can delete this request');
    }
    const text = String(reason ?? '').trim() || null;
    await this.prisma.$transaction(async (tx) => {
      await tx.fieldVisitRequest.update({ where: { id }, data: { status: 'DELETED' } });
      await tx.fieldVisitRequestActivity.create({ data: { requestId: id, action: 'DELETED', detail: text, oldValue: request.status, newValue: 'DELETED', actorId: employeeId as number } });
    });
    await this.notifyPendingGone(companyId, request, employeeId, 'deleted', text);
    return { deleted: true };
  }

  async withdraw(companyId: number, employeeId: number | null, role: string, id: number) {
    const request = await this.loadForDecision(companyId, id);
    if (request.raisedById !== employeeId && !this.isApprover(role)) {
      throw new ForbiddenException('Only the person who raised this, or an administrator, can withdraw it');
    }
    if (request.status !== FIELD_VISIT_STATUS.PENDING) {
      throw new BadRequestException(`This request is ${this.spoken(request.status)}, so there is nothing to withdraw`);
    }

    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.fieldVisitRequest.update({
        where: { id },
        data: { status: FIELD_VISIT_STATUS.DRAFT, submittedAt: null },
        select: this.SELECT,
      });
      await tx.fieldVisitRequestActivity.create({
        data: {
          requestId: id, action: 'WITHDRAWN',
          oldValue: FIELD_VISIT_STATUS.PENDING, newValue: FIELD_VISIT_STATUS.DRAFT,
          actorId: employeeId as number,
        },
      });
      return updated;
    });
  }

  /**
   * Propose a change to an approved trip (§10).
   *
   * The proposal is stored, not applied. The trip goes on running on the terms
   * it was approved with — people are at the site today, clocking against
   * those coordinates — and an administrator decides whether the new terms
   * replace them. That is the whole point of §10: nobody is added to or
   * removed from a trip without the authorisation that put them there.
   */
  async requestModification(
    companyId: number, employeeId: number | null, role: string,
    id: number, data: FieldVisitRequestInput,
  ) {
    const request = await this.loadForDecision(companyId, id);
    if (request.status !== FIELD_VISIT_STATUS.APPROVED) {
      throw new BadRequestException(
        `Only an approved field visit is changed this way — this one is ${this.spoken(request.status)}`,
      );
    }
    if (request.pendingChange) {
      throw new BadRequestException('There is already a change waiting for a decision on this trip');
    }

    // The web and app 2.5.3+ require a reason. App 2.5.2 has no reason box,
    // so a change from it is accepted and marked; drop this once 2.5.2 is
    // retired (added 15 Oct 2026).
    const reason = String(data?.changeReason ?? '').trim() || 'No reason given (older app)';

    // Validated now rather than at approval, so an impossible change is
    // refused while the person proposing it is still looking at it.
    const { project, fields, employeeIds, tasks } = await this.normalize(companyId, data);
    // The project manager asks (decided 15 Oct 2026); an admin may too.
    if (!(await this.mayRaise(companyId, project, role, employeeId))) {
      throw new ForbiddenException('Only the project manager can ask to change this field visit');
    }
    if (project.id !== request.projectId) {
      throw new BadRequestException(
        'A trip cannot be moved to another project — raise it against that project instead',
      );
    }

    const changed = this.describeChanges(request, fields, employeeIds, tasks);
    if (!changed.length) {
      throw new BadRequestException('Nothing in this request would change');
    }

    return this.proposeChange(companyId, employeeId, request, {
      ...fields,
      startDate: fields.startDate.toISOString(),
      endDate: fields.endDate.toISOString(),
      employeeIds,
      tasks,
      kind: 'CHANGE',
      reason,
    }, `change ${changed.join(', ')}`);
  }

  /**
   * Ask to move an approved trip to new dates. Hours, people and tasks stay
   * as approved. The project manager asks, with a reason; an admin approves
   * like any change (decided 15 Oct 2026).
   */
  async requestPostpone(
    companyId: number, employeeId: number | null, role: string,
    id: number, body: { startDate?: string; endDate?: string; reason?: string },
  ) {
    const request = await this.loadForDecision(companyId, id);
    this.assertOpenForRequest(request);
    const reason = String(body?.reason ?? '').trim();
    if (!reason) throw new BadRequestException('Give a reason for postponing');

    const current: FieldVisitRequestInput = {
      visitType: request.project.isSystem ? 'GENERAL' : 'PROJECT',
      projectId: request.projectId,
      location: request.location,
      latitude: request.latitude as number,
      longitude: request.longitude as number,
      startDate: String(body?.startDate ?? ''),
      endDate: String(body?.endDate ?? ''),
      startTime: request.startTime,
      endTime: request.endTime,
      remarks: request.remarks ?? undefined,
      travelZone: request.travelZone,
      employeeIds: request.members.map((m) => m.employeeId),
      tasks: request.tasks.map((t) => ({ name: t.name, description: t.description ?? undefined, issueId: t.issueId })) as any,
    };
    const { project, fields, employeeIds, tasks } = await this.normalize(companyId, current);
    // A project manager or admin postpones outright; someone going asks, and
    // either a project manager or an admin decides.
    const manager = await this.mayRaise(companyId, project, role, employeeId);
    const going = employeeId != null && request.members.some((m) => m.employeeId === employeeId);
    if (!manager && !going) {
      throw new ForbiddenException('Only the project manager or someone going can postpone this field visit');
    }
    if (this.day(fields.startDate) === this.day(request.startDate) && this.day(fields.endDate) === this.day(request.endDate)) {
      throw new BadRequestException('Pick new dates — these are the dates already approved');
    }
    if (fields.startDate < request.startDate) {
      throw new BadRequestException('Postponing moves a trip later; to bring it forward, request a change');
    }

    const proposed = await this.proposeChange(companyId, employeeId, request, {
      ...fields,
      startDate: fields.startDate.toISOString(),
      endDate: fields.endDate.toISOString(),
      employeeIds,
      tasks,
      kind: 'POSTPONE',
      reason,
    }, `postpone from ${this.day(request.startDate)} to ${this.day(fields.startDate)}–${this.day(fields.endDate)}`,
    { notify: !manager, managerIds: this.projectManagerIds(project) });
    return manager ? this.approveModification(companyId, employeeId, role, id) : proposed;
  }

  /**
   * Prepone or postpone straight away (5 Nov 2026): the project manager or a
   * Super Admin moves the dates and it applies immediately, never queued for
   * approval. Recorded in the trail like an approved change.
   */
  async reschedule(
    companyId: number, employeeId: number | null, role: string,
    id: number, body: FieldVisitRequestInput & { reason?: string; changeReason?: string }, action: 'PREPONE' | 'POSTPONE',
  ) {
    const request = await this.loadForDecision(companyId, id);
    this.assertOpenForRequest(request);
    const reason = String(body?.reason ?? body?.changeReason ?? body?.remarks ?? '').trim();
    if (!reason) throw new BadRequestException(`Give a reason to ${action === 'PREPONE' ? 'prepone' : 'postpone'} this field visit`);

    const current: FieldVisitRequestInput = {
      visitType: request.project.isSystem ? 'GENERAL' : 'PROJECT',
      projectId: request.projectId,
      location: request.location,
      latitude: request.latitude as number,
      longitude: request.longitude as number,
      startDate: String(body?.startDate ?? ''),
      endDate: String(body?.endDate ?? ''),
      startTime: body?.startTime ?? request.startTime,
      endTime: body?.endTime ?? request.endTime,
      remarks: request.remarks ?? undefined,
      travelZone: request.travelZone,
      employeeIds: request.members.map((m) => m.employeeId),
      tasks: request.tasks.map((t) => ({ name: t.name, description: t.description ?? undefined, issueId: t.issueId })) as any,
    };
    const { project, fields, employeeIds, tasks } = await this.normalize(companyId, current);
    const manager = await this.mayRaise(companyId, project, role, employeeId);
    if (!manager) throw new ForbiddenException('Only the project manager or a Super Admin can reschedule this field visit');
    if (this.day(fields.startDate) === this.day(request.startDate) && this.day(fields.endDate) === this.day(request.endDate)) {
      throw new BadRequestException('Pick new dates — these are the dates already set');
    }
    if (action === 'POSTPONE' && fields.startDate < request.startDate) {
      throw new BadRequestException('Postponing moves a trip later; use Prepone to bring it forward');
    }
    if (action === 'PREPONE' && fields.startDate > request.startDate) {
      throw new BadRequestException('Preponing brings a trip forward; use Postpone to move it later');
    }

    await this.proposeChange(companyId, employeeId, request, {
      ...fields,
      startDate: fields.startDate.toISOString(),
      endDate: fields.endDate.toISOString(),
      employeeIds,
      tasks,
      kind: action === 'POSTPONE' ? 'POSTPONE' : 'CHANGE',
      reason,
    }, `${action === 'PREPONE' ? 'prepone' : 'postpone'} from ${this.day(request.startDate)} to ${this.day(fields.startDate)}–${this.day(fields.endDate)}`,
    { notify: false, managerIds: this.projectManagerIds(project) });
    return this.approveModification(companyId, employeeId, role, id);
  }

  /**
   * Field Visits History tab (5 Nov 2026): the activity trail across every
   * request the viewer may see, newest first, with the request it belongs to.
   */
  async history(companyId: number, role: string, employeeId: number | null) {
    const visible = await this.prisma.fieldVisitRequest.findMany({
      where: this.visibilityWhere(companyId, role, employeeId),
      select: { id: true },
    });
    if (!visible.length) return [];
    return this.prisma.fieldVisitRequestActivity.findMany({
      where: { requestId: { in: visible.map((r) => r.id) } },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: 500,
      select: {
        id: true, action: true, detail: true, oldValue: true, newValue: true,
        createdAt: true, actor: this.PERSON,
        request: { select: { id: true, requestNumber: true, location: true, project: { select: { id: true, name: true, key: true } } } },
      },
    });
  }

  /**
   * Change requests tab (16 Nov 2026): every prepone, postpone, date change and
   * cancellation asked for on a visible trip, each paired with its decision.
   * Pending first, newest on top, then history.
   */
  async changeRequests(companyId: number, role: string, employeeId: number | null) {
    const visible = await this.prisma.fieldVisitRequest.findMany({
      where: this.visibilityWhere(companyId, role, employeeId),
      select: { id: true, requestNumber: true, location: true, status: true, startDate: true, endDate: true,
        pendingChange: true, project: { select: { id: true, name: true, key: true } },
        members: { select: { employee: { select: { id: true, firstName: true, lastName: true, avatarUrl: true } } } } },
    });
    if (!visible.length) return [];
    const byId = new Map(visible.map((r) => [r.id, r]));
    const acts = await this.prisma.fieldVisitRequestActivity.findMany({
      where: { requestId: { in: visible.map((r) => r.id) }, action: { in: ['MODIFICATION_REQUESTED', 'MODIFICATION_APPROVED', 'MODIFICATION_REJECTED'] } },
      orderBy: [{ requestId: 'asc' }, { id: 'asc' }],
      select: { id: true, requestId: true, action: true, detail: true, oldValue: true, newValue: true, createdAt: true, actor: this.PERSON },
    });
    const parse = (v: string | null) => { try { const o = v ? JSON.parse(v) : null; return o?.startDate ? { startDate: o.startDate, endDate: o.endDate ?? o.startDate } : null; } catch { return null; } };
    const typeOf = (detail: string | null, kind?: string) => {
      const d = String(detail ?? '').toLowerCase();
      if (d.includes('prepone')) return 'Prepone';
      if (d.includes('postpone') || kind === 'POSTPONE') return 'Postpone';
      if (d.includes('cancel') || kind === 'CANCEL') return 'Cancel';
      return 'Date change';
    };
    const rows: any[] = [];
    const perRequest = new Map<number, typeof acts>();
    for (const a of acts) { const list = perRequest.get(a.requestId) ?? []; list.push(a); perRequest.set(a.requestId, list); }
    for (const [rid, list] of perRequest) {
      const req = byId.get(rid)!;
      const asks = list.filter((a) => a.action === 'MODIFICATION_REQUESTED');
      asks.forEach((ask, i) => {
        const nextAskId = asks[i + 1]?.id ?? Infinity;
        const decision = list.find((a) => a.id > ask.id && a.id < nextAskId && a.action !== 'MODIFICATION_REQUESTED');
        const isLatest = i === asks.length - 1;
        const status = decision ? (decision.action === 'MODIFICATION_APPROVED' ? 'Approved' : 'Rejected')
          : (isLatest && req.pendingChange ? 'Pending' : 'Withdrawn');
        const d = String(ask.detail ?? '');
        rows.push({
          id: ask.id, requestId: rid, requestNumber: req.requestNumber, location: req.location, project: req.project,
          team: (req as any).members?.map((m: any) => m.employee) ?? [],
          type: typeOf(ask.detail, (status === 'Pending' ? (req.pendingChange as any)?.kind : undefined)),
          status,
          // Older requests did not record dates on the activity; for the open one
          // fall back to the trip's current dates and the proposal's.
          previous: parse(ask.oldValue) ?? (status === 'Pending' ? { startDate: this.day(req.startDate), endDate: this.day(req.endDate) } : null),
          requested: parse(ask.newValue) ?? (status === 'Pending' && (req.pendingChange as any)?.startDate
            ? { startDate: String((req.pendingChange as any).startDate).slice(0, 10), endDate: String((req.pendingChange as any).endDate ?? (req.pendingChange as any).startDate).slice(0, 10) } : null),
          reason: d.includes(': ') ? d.slice(d.indexOf(': ') + 2) : d,
          requestedBy: ask.actor, requestedAt: ask.createdAt,
          decidedBy: decision?.actor ?? null, decidedAt: decision?.createdAt ?? null,
          decisionNote: decision?.action === 'MODIFICATION_REJECTED' ? decision.detail : null,
          canReview: status === 'Pending' && this.isApprover(role),
        });
      });
    }
    // Newest first (asked 16 Nov 2026); pending before decided.
    return rows.sort((a, b) => (a.status === 'Pending' ? 0 : 1) - (b.status === 'Pending' ? 0 : 1)
      || +new Date(b.requestedAt) - +new Date(a.requestedAt));
  }

  private projectManagerIds(project: any): number[] {
    return [...new Set<number>([
      ...(project?.leadId ? [project.leadId] : []),
      ...(project?.members ?? []).filter((m: any) => m.role === 'PROJECT_MANAGER').map((m: any) => m.employeeId),
    ])];
  }

  /**
   * Ask for an approved trip to be called off. The project manager or anyone
   * going may ask, with a reason; an admin's approval cancels it (decided
   * 15 Oct 2026). Admins can still cancel straight away with cancel().
   */
  async requestCancel(
    companyId: number, employeeId: number | null, role: string, id: number, reasonText?: string,
  ) {
    const request = await this.loadForDecision(companyId, id);
    this.assertOpenForRequest(request);
    const reason = String(reasonText ?? '').trim();
    if (!reason) throw new BadRequestException('Give a reason for cancelling');

    const project = await this.loadProject(companyId, request.project.id, request.project.isSystem);
    const going = employeeId != null && request.members.some((m) => m.employeeId === employeeId);
    if (!going && !(await this.mayRaise(companyId, project, role, employeeId))) {
      throw new ForbiddenException('Only the project manager or someone going can ask to cancel this field visit');
    }
    return this.proposeChange(companyId, employeeId, request, { kind: 'CANCEL', reason }, 'cancel the trip');
  }

  private assertOpenForRequest(request: { status: string; pendingChange: unknown }) {
    if (request.status !== FIELD_VISIT_STATUS.APPROVED) {
      throw new BadRequestException(
        `Only an approved field visit can be changed this way — this one is ${this.spoken(request.status)}`,
      );
    }
    if (request.pendingChange) {
      throw new BadRequestException('There is already a request waiting for a decision on this trip');
    }
  }

  /** Park a change, postpone or cancel request for an admin to rule on. */
  private async proposeChange(
    companyId: number, employeeId: number | null,
    request: { id: number; requestNumber: string; location: string },
    proposal: Record<string, any>, what: string,
    opts: { notify?: boolean; managerIds?: number[] } = {},
  ) {
    const updated = await this.prisma.$transaction(async (tx) => {
      const saved = await tx.fieldVisitRequest.update({
        where: { id: request.id },
        data: { pendingChange: proposal, pendingChangeAt: new Date() },
        select: this.SELECT,
      });
      await tx.fieldVisitRequestActivity.create({
        data: {
          requestId: request.id, action: 'MODIFICATION_REQUESTED',
          detail: `Asked to ${what}: ${proposal.reason}`,
          // Dates before and after, for the Reschedule approvals table.
          oldValue: (request as any).startDate
            ? JSON.stringify({ startDate: this.day((request as any).startDate), endDate: this.day((request as any).endDate) }) : null,
          newValue: proposal.startDate
            ? JSON.stringify({ startDate: String(proposal.startDate).slice(0, 10), endDate: String(proposal.endDate ?? proposal.startDate).slice(0, 10) }) : null,
          actorId: employeeId as number,
        },
      });
      return saved;
    });
    if (opts.notify === false) return updated;

    const asker = employeeId != null
      ? await this.prisma.employee.findUnique({ where: { id: employeeId }, select: { firstName: true, lastName: true } })
      : null;
    const titles: Record<string, string> = {
      CHANGE: 'Field visit change awaiting approval',
      POSTPONE: 'Field visit postpone awaiting approval',
      CANCEL: 'Field visit cancellation awaiting approval',
    };
    await this.notifications.notifyApprovers({
      companyId,
      roles: APPROVER_ROLES,
      title: titles[proposal.kind] ?? titles.CHANGE,
      message: `${asker ? this.who(asker) : 'Someone'} asked to ${what} for ${request.requestNumber}`
        + ` at ${request.location}: ${proposal.reason}`,
      type: 'ACTION_REQUIRED',
      linkUrl: this.LINK,
    });
    if (opts.managerIds?.length) {
      await this.notifications.notifyEmployees(opts.managerIds, {
        companyId, excludeEmployeeId: employeeId,
        title: titles[proposal.kind] ?? titles.CHANGE,
        message: `${asker ? this.who(asker) : 'Someone'} asked to ${what} for ${request.requestNumber}`
          + ` at ${request.location}: ${proposal.reason}`,
        type: 'ACTION_REQUIRED', linkUrl: this.LINK,
      });
    }
    return updated;
  }

  /**
   * Approve the change, and make the work match it.
   *
   * The fan-out is reconciled rather than rebuilt: somebody dropped from the
   * trip loses their days and has their tasks archived, somebody added gets
   * both, and a day already clocked survives whatever the change did to the
   * range around it.
   */
  async approveModification(
    companyId: number, reviewerId: number | null, role: string, id: number,
  ) {
    const request = await this.requirePendingChange(companyId, reviewerId, role, id);
    const proposal: any = request.pendingChange;

    // An approved cancel request cancels the trip the usual way, which gives
    // back the days and archives the tasks.
    if (proposal?.kind === 'CANCEL') {
      await this.prisma.fieldVisitRequest.update({
        where: { id }, data: { pendingChange: Prisma.DbNull, pendingChangeAt: null },
      });
      return this.cancel(companyId, reviewerId, role, id, `Cancel request approved: ${proposal.reason}`);
    }

    const { result, applied } = await this.prisma.$transaction(async (tx) => {
      await tx.fieldVisitRequestMember.deleteMany({ where: { requestId: id } });
      await tx.fieldVisitRequestTask.deleteMany({ where: { requestId: id } });

      const saved = await tx.fieldVisitRequest.update({
        where: { id },
        data: {
          location: proposal.location,
          ...(proposal.travelZone !== undefined ? { travelZone: proposal.travelZone } : {}),
          latitude: proposal.latitude,
          longitude: proposal.longitude,
          startDate: new Date(proposal.startDate),
          endDate: new Date(proposal.endDate),
          visitDays: proposal.visitDays,
          startTime: proposal.startTime,
          endTime: proposal.endTime,
          remarks: proposal.remarks ?? null,
          members: { create: (proposal.employeeIds ?? []).map((e: number) => ({ employeeId: e })) },
          tasks: { create: proposal.tasks ?? [] },
          // DbNull, not null: to Prisma a plain null on a Json column means
          // the JSON value `null`, which is a proposal that exists and says
          // nothing. DbNull is the empty column.
          pendingChange: Prisma.DbNull,
          pendingChangeAt: null,
          reviewedById: reviewerId,
          reviewedAt: new Date(),
        },
        select: this.SELECT,
      });

      const reconciled = await this.activation.reconcile(
        tx,
        {
          id: saved.id,
          requestNumber: saved.requestNumber,
          companyId,
          projectId: request.projectId,
          raisedById: request.raisedById,
          location: saved.location,
          startDate: saved.startDate,
          endDate: saved.endDate,
          startTime: saved.startTime,
          endTime: saved.endTime,
          members: saved.members.map((m: any) => ({ employeeId: m.employee.id })),
          tasks: saved.tasks.map((t: any) => ({
            id: t.id, name: t.name, description: t.description, position: t.position,
            issueId: t.issueId,
          })),
        },
        reviewerId,
      );

      await tx.fieldVisitRequestActivity.create({
        data: {
          requestId: id, action: 'MODIFICATION_APPROVED',
          detail: `${reconciled.issues} task(s) assigned, ${reconciled.attendanceDays} day(s) scheduled`
            + `, ${reconciled.archivedTasks} task(s) archived, ${reconciled.releasedDays} day(s) released`,
          actorId: reviewerId as number,
        },
      });
      return { result: saved, applied: reconciled };
    });

    await this.notifications.notifyEmployees(
      [request.raisedById, ...result.members.map((m: any) => m.employee.id)],
      {
        companyId,
        excludeEmployeeId: reviewerId,
        title: proposal?.kind === 'POSTPONE' ? 'Field visit postponed' : 'Field visit changed',
        message: `${result.requestNumber} — ${result.visitDays} day(s) at ${result.location}`
          + ` from ${this.day(result.startDate)}.`
          + `${applied.archivedTasks ? ` ${applied.archivedTasks} task(s) no longer apply.` : ''}`
          + `${proposal?.reason ? ` Reason: ${proposal.reason}` : ''}`,
        type: 'INFO',
        linkUrl: this.LINK,
      },
    );
    return result;
  }

  /** Turn the change down. The trip carries on exactly as approved. */
  async rejectModification(
    companyId: number, reviewerId: number | null, role: string,
    id: number, reason?: string,
  ) {
    const request = await this.requirePendingChange(companyId, reviewerId, role, id);

    const text = String(reason ?? '').trim();
    if (!text) {
      throw new BadRequestException('A reason is required when turning down a change');
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      const saved = await tx.fieldVisitRequest.update({
        where: { id },
        data: { pendingChange: Prisma.DbNull, pendingChangeAt: null },
        select: this.SELECT,
      });
      await tx.fieldVisitRequestActivity.create({
        data: {
          requestId: id, action: 'MODIFICATION_REJECTED', detail: text,
          actorId: reviewerId as number,
        },
      });
      return saved;
    });

    await this.notifications.notifyEmployees([request.raisedById], {
      companyId,
      excludeEmployeeId: reviewerId,
      title: ({ POSTPONE: 'Field visit postpone declined', CANCEL: 'Field visit cancellation declined' } as Record<string, string>)[
        (request.pendingChange as any)?.kind] ?? 'Field visit change declined',
      message: `${request.requestNumber} stays as approved: ${text}`,
      type: 'WARNING',
      linkUrl: this.LINK,
    });
    return updated;
  }

  private async requirePendingChange(
    companyId: number, reviewerId: number | null, role: string, id: number,
  ) {
    const request = await this.loadForDecision(companyId, id);
    if (!request.pendingChange) {
      throw new BadRequestException('There is no change waiting on this trip');
    }
    // A postpone can be decided by the project manager as well as an admin.
    const postpone = (request.pendingChange as any).kind === 'POSTPONE';
    if (!this.isApprover(role) && !(postpone && await this.mayRaise(
      companyId, await this.loadProject(companyId, request.project.id, request.project.isSystem), role, reviewerId,
    ))) {
      throw new ForbiddenException('Only an administrator rules on a change to an approved field visit');
    }
    return request;
  }
}
