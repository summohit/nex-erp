import { cleanRichHtml, hasRichText, richTextToPlain } from '../common/rich-text';
import { Injectable, NotFoundException, ForbiddenException, BadRequestException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { MailService } from '../mail/mail.service';
import { NotificationsService } from '../notifications/notifications.service';

/**
 * Department-name fragments that identify the software development team,
 * most specific first — "Software Development" wins over a generic "Engineering".
 */
const DEV_DEPT_KEYWORDS = [
  'software development',
  'software',
  'development',
  'engineering',
  'information technology',
  'it support',
  'tech',
];

/**
 * The departments that work tickets and so see all of them. Exact names, not
 * keywords: "contains" let IT Support and Training & Development in too.
 * Routing a new ticket to a team (DEV_DEPT_KEYWORDS) is a separate question.
 */
const TICKET_TEAM_DEPARTMENTS = ['software development', 'engineering'];

const EMPLOYEE_SELECT = {
  id: true,
  firstName: true,
  lastName: true,
  avatarUrl: true,
  designation: { select: { name: true } },
  department: { select: { id: true, name: true } },
};

@Injectable()
export class TicketsService {
  constructor(
    private prisma: PrismaService,
    private mailService: MailService,
    private notificationsService: NotificationsService,
  ) {}

  private async nextTicketNumber(companyId: number): Promise<string> {
    const count = await this.prisma.ticket.count({ where: { companyId } });
    return `TKT-${String(count + 1).padStart(3, '0')}`;
  }

  /**
   * Attendance issues are HR's, not engineering's.
   *
   * Everything else in this module is hardwired to the development team — the
   * owning department is resolved by keyword and the assignee comes from one
   * company-wide setting. An attendance complaint routed there would put a
   * personnel matter in the dev queue, so it gets its own handler.
   */
  static readonly ATTENDANCE_TYPE = 'ATTENDANCE_ISSUE';
  private static readonly HR_DEPT_KEYWORDS = ['human resource', 'hr', 'people'];

  private isAttendanceIssue(type: unknown): boolean {
    return String(type ?? '') === TicketsService.ATTENDANCE_TYPE;
  }

  /** The configured handler, else any active HR user, else nobody. */
  private async attendanceAssigneeId(companyId: number): Promise<number | null> {
    const setting = await this.prisma.systemSetting.findUnique({
      where: { companyId },
      select: { attendanceTicketAssigneeId: true },
    });
    if (setting?.attendanceTicketAssigneeId) {
      // Guard against a stale setting pointing at someone who has left.
      const configured = await this.prisma.employee.findFirst({
        // 30 Nov 2026: must still be active — a switched-off HR person kept
        // receiving every attendance ticket.
        where: { id: setting.attendanceTicketAssigneeId, companyId, user: { status: 'ACTIVE' } },
        select: { id: true },
      });
      if (configured) return configured.id;
    }

    const hr = await this.prisma.employee.findFirst({
      where: { companyId, user: { role: 'HR', status: 'ACTIVE' } },
      orderBy: { id: 'asc' },
      select: { id: true },
    });
    return hr?.id ?? null;
  }

  /** The HR department, so the ticket is owned even when nobody is assigned. */
  private async hrDepartmentId(companyId: number, assigneeId: number | null): Promise<number | null> {
    if (assigneeId) {
      const assignee = await this.prisma.employee.findFirst({
        where: { id: assigneeId, companyId },
        select: { departmentId: true },
      });
      if (assignee?.departmentId) return assignee.departmentId;
    }

    const departments = await this.prisma.department.findMany({
      where: { companyId },
      select: { id: true, name: true },
    });
    for (const keyword of TicketsService.HR_DEPT_KEYWORDS) {
      const match = departments.find((d) => d.name.toLowerCase().includes(keyword));
      if (match) return match.id;
    }
    return null;
  }

  private async defaultAssigneeId(companyId: number): Promise<number | null> {
    const setting = await this.prisma.systemSetting.findUnique({
      where: { companyId },
      select: { defaultTicketAssigneeId: true },
    });
    if (!setting?.defaultTicketAssigneeId) return null;
    // 30 Nov 2026: skip a default assignee who is no longer active.
    const active = await this.prisma.employee.findFirst({
      where: { id: setting.defaultTicketAssigneeId, companyId, user: { status: 'ACTIVE' } },
      select: { id: true },
    });
    return active?.id ?? null;
  }

  /**
   * Every ticket routes to the software development team, so the reporter never
   * picks a department. Resolved from the configured default assignee's own
   * department first; falls back to matching the department by name.
   */
  private async devDepartmentId(companyId: number, assigneeId: number | null): Promise<number> {
    if (assigneeId) {
      const assignee = await this.prisma.employee.findFirst({
        where: { id: assigneeId, companyId },
        select: { departmentId: true },
      });
      if (assignee?.departmentId) return assignee.departmentId;
    }

    const departments = await this.prisma.department.findMany({
      where: { companyId },
      select: { id: true, name: true },
    });

    // Walk the keywords in priority order so the most specific name wins.
    for (const keyword of DEV_DEPT_KEYWORDS) {
      const match = departments.find((d) => d.name.toLowerCase().includes(keyword));
      if (match) return match.id;
    }

    if (!departments.length) {
      throw new BadRequestException('No departments configured for this company');
    }
    return departments[0].id;
  }

  /**
   * The department a ticket is raised on behalf of. A supplied value is honoured
   * only if it is a real department in this company; otherwise we fall back to
   * the reporter's own, so the field can never be forged into a bogus id.
   */
  private async resolveRaisedByDept(
    companyId: number,
    reporterId: number,
    supplied?: number | string | null,
  ): Promise<number | null> {
    if (supplied) {
      const dept = await this.prisma.department.findFirst({
        where: { id: Number(supplied), companyId },
        select: { id: true },
      });
      if (dept) return dept.id;
    }

    const reporter = await this.prisma.employee.findFirst({
      where: { id: reporterId, companyId },
      select: { departmentId: true },
    });
    return reporter?.departmentId ?? null;
  }

  // ─── CREATE ────────────────────────────────────────────────────────────────

  async create(companyId: number, reporterId: number, data: any) {
    const attendanceIssue = this.isAttendanceIssue(data.type);
    const attachmentsIn: any[] = Array.isArray(data.attachments) ? data.attachments : [];

    let attendanceDate: Date | null = null;
    if (attendanceIssue) {
      // Evidence is the whole point: HR is being asked to overrule a clock
      // record, and "I was there" with nothing attached is not actionable.
      if (!attachmentsIn.some((a) => a?.fileUrl)) {
        throw new BadRequestException(
          'Attach evidence — a screenshot, photo or document — before raising an attendance issue.',
        );
      }
      const parsed = data.attendanceDate ? new Date(data.attendanceDate) : null;
      if (!parsed || Number.isNaN(parsed.getTime())) {
        throw new BadRequestException('Select the date the attendance issue happened on.');
      }
      if (parsed.getTime() > Date.now()) {
        throw new BadRequestException('The attendance date cannot be in the future.');
      }
      attendanceDate = parsed;
    }

    const ticketNumber = await this.nextTicketNumber(companyId);
    const assigneeId = attendanceIssue
      ? await this.attendanceAssigneeId(companyId)
      : await this.defaultAssigneeId(companyId);

    // The owning team is software development for everything except attendance,
    // which belongs to HR. Falls back to the usual resolution when this company
    // has no HR department configured, so the ticket is never orphaned.
    // 3 Dec 2026 (DPDP Part C): data-privacy requests also belong to HR.
    const departmentId = (attendanceIssue || data.routeToHr === true)
      ? (await this.hrDepartmentId(companyId, assigneeId)) ?? (await this.devDepartmentId(companyId, assigneeId))
      : await this.devDepartmentId(companyId, assigneeId);

    // Which department the issue is raised on behalf of. Selectable (IT may log a
    // bug for Finance), defaulting to the reporter's own department.
    const raisedByDepartmentId = await this.resolveRaisedByDept(
      companyId,
      reporterId,
      data.raisedByDepartmentId,
    );

    const attachments: { fileName: string; fileUrl: string; fileSize?: number | null }[] = attachmentsIn;

    const ticket = await this.prisma.ticket.create({
      data: {
        ticketNumber,
        title: data.title,
        description: data.description ?? null,
        type: data.type ?? 'BUG',
        priority: data.priority ?? 'MEDIUM',
        platform: data.platform ?? 'WEB',
        dueDate: data.dueDate ? new Date(data.dueDate) : null,
        attendanceDate,
        companyId,
        departmentId,
        raisedByDepartmentId,
        reporterId,
        assigneeId: assigneeId ? Number(assigneeId) : null,
        attachments: attachments.length
          ? {
              create: attachments.map((a) => ({
                fileName: a.fileName,
                fileUrl: a.fileUrl,
                fileSize: a.fileSize ?? null,
                uploadedById: reporterId,
              })),
            }
          : undefined,
      },
      include: {
        reporter: { select: EMPLOYEE_SELECT },
        assignee: { select: EMPLOYEE_SELECT },
        department: true,
        raisedByDepartment: { select: { id: true, name: true } },
        attachments: true,
        _count: { select: { comments: true } },
      },
    });

    if (assigneeId) {
      await this.prisma.ticketActivity.create({
        data: {
          ticketId: ticket.id,
          actorId: reporterId,
          action: 'ASSIGNED',
          field: 'assigneeId',
          newValue: String(assigneeId),
        },
      });
      
      const newAssignee = await this.prisma.employee.findFirst({
        where: { id: Number(assigneeId) },
        select: { user: { select: { email: true } } }
      });
      if (newAssignee?.user?.email) {
        this.mailService.sendTicketAssignedEmail(newAssignee.user.email, ticket.ticketNumber, ticket.title, {
          ticketId: ticket.id,
          priority: (ticket as any).priority,
          reporterName: TicketsService.ticketActorName((ticket as any).reporter),
        }).catch(console.error);
      }

      await this.notifyTicketParticipants([Number(assigneeId)], reporterId, companyId, {
        title: 'New Ticket Assigned',
        message: `${ticket.ticketNumber}: ${ticket.title}`,
        type: 'ASSIGNMENT',
      });
    }

    return ticket;
  }

  // ─── ASSIGNABLE MEMBERS ────────────────────────────────────────────────────

  /** Employees in the ticket's own department — the only valid reassignment targets. */
  /** Teams a ticket can be moved to, with how many active people are in each. */
  async teams(companyId: number) {
    const depts = await this.prisma.department.findMany({
      where: { companyId, isActive: true },
      select: { id: true, name: true, _count: { select: { employees: { where: { offboardingStatus: { not: 'SEPARATED' }, user: { status: 'ACTIVE' } } } } } },
      orderBy: { name: 'asc' },
    });
    return depts.map((d) => ({ id: d.id, name: d.name, members: d._count.employees }));
  }

  async assignableMembers(companyId: number, ticketId: number) {
    const ticket = await this.prisma.ticket.findFirst({
      where: { id: ticketId, companyId },
      select: { departmentId: true },
    });
    if (!ticket) throw new NotFoundException('Ticket not found');

    const members = await this.prisma.employee.findMany({
      where: { companyId, departmentId: ticket.departmentId, offboardingStatus: { not: 'SEPARATED' }, user: { status: 'ACTIVE' } },
      select: EMPLOYEE_SELECT,
      orderBy: { firstName: 'asc' },
    });
    if (members.length) return members;

    // The ticket's department is empty (e.g. it was routed to a placeholder
    // department before one existed). Fall back to the real dev team so the
    // ticket can still be assigned to someone.
    const devDeptId = await this.devDepartmentId(companyId, null);
    if (devDeptId === ticket.departmentId) return members;

    return this.prisma.employee.findMany({
      where: { companyId, departmentId: devDeptId, offboardingStatus: { not: 'SEPARATED' }, user: { status: 'ACTIVE' } },
      select: EMPLOYEE_SELECT,
      orderBy: { firstName: 'asc' },
    });
  }

  // ─── LIST ──────────────────────────────────────────────────────────────────

  private canSeeAllTickets(role?: string): boolean {
    return ['SUPERADMIN', 'ADMIN'].includes(role ?? '');
  }

  /**
   * Who may read any attendance issue. Not the ticket team, and not MANAGER:
   * a manager reading complaints raised against their own team is the
   * situation this is meant to avoid.
   */
  private canHandleAttendanceIssues(role?: string): boolean {
    return ['SUPERADMIN', 'ADMIN', 'HR'].includes(role ?? '');
  }

  private async isEngineeringDept(employeeId: number | null | undefined): Promise<boolean> {
    if (!employeeId) return false;
    const emp = await this.prisma.employee.findUnique({
      where: { id: employeeId },
      select: { department: { select: { name: true } } },
    });
    const name = emp?.department?.name?.trim().toLowerCase() ?? '';
    return TICKET_TEAM_DEPARTMENTS.includes(name);
  }

  /**
   * What the current user is allowed to do with tickets. The JWT carries no
   * department, so this is resolved server-side and handed to the UI, which
   * uses it to decide whether to render triage controls at all.
   */
  /** The department an employee belongs to, or null. */
  private async departmentOf(employeeId: number | null | undefined): Promise<number | null> {
    if (!employeeId) return null;
    const e = await this.prisma.employee.findUnique({ where: { id: employeeId }, select: { departmentId: true } });
    return e?.departmentId ?? null;
  }

  /**
   * Who may work a particular ticket: the ticket team and management as
   * before, plus the members of the team that now owns it — a ticket moved to
   * HR has to be workable by HR — and HR roles for attendance issues.
   */
  async canManageTicket(
    companyId: number,
    ticket: { departmentId: number | null; type?: string | null },
    user: { role?: string; employeeId?: number | null },
  ): Promise<boolean> {
    const { canManage } = await this.myPermissions(companyId, user);
    if (canManage) return true;
    if (ticket.type === TicketsService.ATTENDANCE_TYPE && this.canHandleAttendanceIssues(user.role)) return true;
    const mine = await this.departmentOf(user.employeeId);
    return mine != null && mine === ticket.departmentId;
  }

  async myPermissions(companyId: number, user: { role?: string; employeeId?: number | null }) {
    const isManagement = this.canSeeAllTickets(user.role);
    const isDevTeam = await this.isEngineeringDept(user.employeeId);

    const employee = user.employeeId
      ? await this.prisma.employee.findFirst({
          where: { id: user.employeeId, companyId },
          select: { departmentId: true, department: { select: { name: true } } },
        })
      : null;

    return {
      // Triage rights: change status, reassign within the team.
      canManage: isManagement || isDevTeam,
      isDevTeam,
      isManagement,
      employeeId: user.employeeId ?? null,
      departmentId: employee?.departmentId ?? null,
      departmentName: employee?.department?.name ?? null,
    };
  }

  async findAll(companyId: number, user: { role?: string; employeeId?: number | null; departmentId?: number | null }, filters: any) {
    const where: any = { companyId };

    const privileged = this.canSeeAllTickets(user.role) || (await this.isEngineeringDept(user.employeeId));
    // Everyone else sees what they raised and what is assigned to them.
    const myDept = await this.departmentOf(user.employeeId);
    const ownOnly = !privileged && user.employeeId
      ? { OR: [
          { reporterId: user.employeeId },
          { assigneeId: user.employeeId },
          // The team a ticket has been moved to works it, so it sees it.
          ...(myDept != null ? [{ departmentId: myDept }] : []),
        ] }
      : null;

    // Attendance issues are personnel matters. The blanket visibility that the
    // engineering department enjoys over every other ticket must not extend to
    // them — a developer has no business reading a complaint about a colleague's
    // attendance. Only HR, admins, the person who raised it and whoever it is
    // assigned to can see one.
    if (!this.canHandleAttendanceIssues(user.role)) {
      const mine: any[] = [];
      if (user.employeeId) {
        mine.push({ reporterId: user.employeeId }, { assigneeId: user.employeeId });
      }
      if (myDept != null) mine.push({ departmentId: myDept });
      where.OR = [
        { type: { not: TicketsService.ATTENDANCE_TYPE as any } },
        ...(mine.length ? [{ AND: [{ type: TicketsService.ATTENDANCE_TYPE as any }, { OR: mine }] }] : []),
      ];
    }
    if (ownOnly) where.AND = [ownOnly];

    // "Department" means the one the ticket was raised BY — the owning team is
    // always software development, so filtering on it would be meaningless.
    if (filters.departmentId) {
      where.raisedByDepartmentId = Number(filters.departmentId);
    }
    if (filters.status) where.status = filters.status;
    if (filters.priority) where.priority = filters.priority;
    if (filters.platform) where.platform = filters.platform;
    if (filters.type) where.type = filters.type;
    // 'none' = not assigned to anyone yet (8 Dec 2026).
    if (filters.assigneeId === 'none') where.assigneeId = null;
    else if (filters.assigneeId) where.assigneeId = Number(filters.assigneeId);
    if (filters.reporterId) where.reporterId = Number(filters.reporterId);
    if (filters.employeeId) {
      const empId = Number(filters.employeeId);
      if (!isNaN(empId)) {
        if (!where.AND) {
          where.AND = [];
        } else if (!Array.isArray(where.AND)) {
          where.AND = [where.AND];
        }
        where.AND.push({
          OR: [
            { assigneeId: empId },
            { reporterId: empId },
          ],
        });
      }
    }

    if (filters.fromDate || filters.toDate) {
      const dateRange: any = {};
      if (filters.fromDate) dateRange.gte = new Date(filters.fromDate);
      if (filters.toDate) dateRange.lte = new Date(filters.toDate);

      const target = filters.dateField || (filters.status === 'RESOLVED' ? 'resolvedAt' : (filters.status === 'CLOSED' ? 'closedAt' : 'createdAt'));

      if (target === 'resolvedAt') {
        if (!where.AND) where.AND = [];
        else if (!Array.isArray(where.AND)) where.AND = [where.AND];
        where.AND.push({
          OR: [
            { resolvedAt: dateRange },
            { AND: [{ resolvedAt: null }, { status: 'RESOLVED' }, { updatedAt: dateRange }] }
          ]
        });
      } else if (target === 'closedAt') {
        if (!where.AND) where.AND = [];
        else if (!Array.isArray(where.AND)) where.AND = [where.AND];
        where.AND.push({
          OR: [
            { closedAt: dateRange },
            { AND: [{ closedAt: null }, { status: { in: ['CLOSED', 'REJECTED'] } }, { updatedAt: dateRange }] }
          ]
        });
      } else {
        where.createdAt = dateRange;
      }
    }

    if (filters.dueDateFrom || filters.dueDateTo) {
      where.dueDate = {};
      if (filters.dueDateFrom) where.dueDate.gte = new Date(filters.dueDateFrom);
      if (filters.dueDateTo) where.dueDate.lte = new Date(filters.dueDateTo);
    }
    
    if (filters.deadline === 'overdue') {
      where.dueDate = { lt: new Date() };
      where.status = { notIn: ['RESOLVED', 'CLOSED'] };
    }

    const orderBy: any = (filters.status === 'RESOLVED' || filters.dateField === 'resolvedAt')
      ? [{ resolvedAt: 'desc' }, { createdAt: 'desc' }]
      : (filters.status === 'CLOSED' || filters.dateField === 'closedAt')
      ? [{ closedAt: 'desc' }, { createdAt: 'desc' }]
      : [{ createdAt: 'desc' }];

    return this.prisma.ticket.findMany({
      where,
      include: {
        reporter: { select: EMPLOYEE_SELECT },
        assignee: { select: EMPLOYEE_SELECT },
        department: { select: { id: true, name: true } },
        _count: { select: { comments: true } },
      },
      orderBy,
    });
  }

  // ─── STATS ─────────────────────────────────────────────────────────────────

  async getStats(companyId: number, user: { role?: string; employeeId?: number | null; departmentId?: number | null }) {
    const where: any = { companyId };
    const privileged = this.canSeeAllTickets(user.role) || (await this.isEngineeringDept(user.employeeId));
    if (!privileged && user.employeeId) {
      where.OR = [{ reporterId: user.employeeId }, { assigneeId: user.employeeId }];
    }

    const [total, open, inProgress, resolved, closed, rejected] = await Promise.all([
      this.prisma.ticket.count({ where }),
      this.prisma.ticket.count({ where: { ...where, status: 'OPEN' } }),
      this.prisma.ticket.count({ where: { ...where, status: 'IN_PROGRESS' } }),
      this.prisma.ticket.count({ where: { ...where, status: 'RESOLVED' } }),
      this.prisma.ticket.count({ where: { ...where, status: 'CLOSED' } }),
      this.prisma.ticket.count({ where: { ...where, status: 'REJECTED' } }),
    ]);

    const byDepartment = await this.prisma.ticket.groupBy({
      by: ['departmentId'],
      where,
      _count: { id: true },
    });

    const departmentIds = byDepartment.map((r) => r.departmentId);
    const departments = await this.prisma.department.findMany({
      where: { id: { in: departmentIds } },
      select: { id: true, name: true },
    });
    const deptMap = Object.fromEntries(departments.map((d) => [d.id, d.name]));

    return {
      total,
      open,
      inProgress,
      resolved,
      closed,
      rejected,
      byDepartment: byDepartment.map((r) => ({
        departmentId: r.departmentId,
        departmentName: deptMap[r.departmentId] ?? 'Unknown',
        count: r._count.id,
      })),
    };
  }

  // ─── FIND ONE ──────────────────────────────────────────────────────────────

  async findOne(
    companyId: number,
    id: number,
    user?: { role?: string; employeeId?: number | null },
  ) {
    const ticket = await this.prisma.ticket.findFirst({
      where: { id, companyId },
      include: {
        reporter: { select: EMPLOYEE_SELECT },
        assignee: { select: EMPLOYEE_SELECT },
        department: true,
        raisedByDepartment: { select: { id: true, name: true } },
        comments: {
          include: { author: { select: EMPLOYEE_SELECT } },
          orderBy: { createdAt: 'asc' },
        },
        attachments: {
          include: { uploadedBy: { select: EMPLOYEE_SELECT } },
          orderBy: { createdAt: 'desc' },
        },
        activities: {
          include: { actor: { select: EMPLOYEE_SELECT } },
          orderBy: { createdAt: 'desc' },
        },
        // Without this the detail panel's timer widget has nothing to read:
        // it looks for a running entry in ticket.timeEntries, found none, and
        // so never left the "Start Timer" state even while the server was
        // happily opening a new entry on every click.
        // EMPLOYEE_SELECT, not `user: true` — the raw relation carries the
        // password hash.
        timeEntries: {
          include: { user: { select: EMPLOYEE_SELECT } },
          orderBy: { startTime: 'desc' },
        },
      },
    });
    if (!ticket) throw new NotFoundException('Ticket not found');

    // Access. findAll scopes the list — non-privileged callers see only what
    // they reported or are assigned — but this method took no caller at all, so the id alone
    // was enough to read any ticket in the company: its description, comments,
    // attachments and time entries. That made the list scoping decorative.
    //
    // Not found rather than forbidden, throughout: whether a given ticket
    // exists is itself something the caller should not learn.
    if (user) {
      const myDept = await this.departmentOf(user.employeeId);
      const involved =
        !!user.employeeId &&
        (ticket.reporterId === user.employeeId || ticket.assigneeId === user.employeeId ||
          (myDept != null && myDept === ticket.departmentId));

      if (ticket.type === TicketsService.ATTENDANCE_TYPE) {
        // Personnel matter: the engineering bypass does not apply.
        if (!this.canHandleAttendanceIssues(user.role) && !involved) {
          throw new NotFoundException('Ticket not found');
        }
      } else {
        // Everything else follows findAll, plus the assignee — someone a ticket
        // is assigned to has to be able to open it, whatever their department.
        const privileged =
          this.canSeeAllTickets(user.role) || (await this.isEngineeringDept(user.employeeId));
        if (!privileged && !involved) {
          throw new NotFoundException('Ticket not found');
        }
      }
    }

    // Resolve Assignee IDs to names for activities to make the UI friendly
    const assigneeIdsToFetch = new Set<number>();
    for (const act of ticket.activities) {
      if (act.action === 'ASSIGNEEID_CHANGED') {
        if (act.oldValue) assigneeIdsToFetch.add(Number(act.oldValue));
        if (act.newValue) assigneeIdsToFetch.add(Number(act.newValue));
      }
    }
    
    if (assigneeIdsToFetch.size > 0) {
      const emps = await this.prisma.employee.findMany({
        where: { id: { in: Array.from(assigneeIdsToFetch) }, companyId },
        select: { id: true, firstName: true, lastName: true }
      });
      const empMap = new Map(emps.map(e => [e.id, `${e.firstName} ${e.lastName}`]));
      
      for (const act of ticket.activities) {
        if (act.action === 'ASSIGNEEID_CHANGED') {
          // Format the action beautifully for the UI
          act.action = 'ASSIGNEE_CHANGED';
          
          if (act.oldValue && empMap.has(Number(act.oldValue))) {
            act.oldValue = empMap.get(Number(act.oldValue))!;
          } else if (act.oldValue && act.oldValue !== 'null') {
            act.oldValue = `User ${act.oldValue}`;
          } else {
            act.oldValue = 'Unassigned';
          }
          
          if (act.newValue && empMap.has(Number(act.newValue))) {
            act.newValue = empMap.get(Number(act.newValue))!;
          } else if (act.newValue && act.newValue !== 'null') {
            act.newValue = `User ${act.newValue}`;
          } else {
            act.newValue = 'Unassigned';
          }
        }
      }
    }

    // Per-ticket rights for the screen: the owning team may work its tickets.
    if (user) {
      (ticket as any).viewerCanManage = await this.canManageTicket(companyId, ticket, user);
    }
    return ticket;
  }

  // ─── UPDATE ────────────────────────────────────────────────────────────────

  async update(
    companyId: number,
    id: number,
    actorId: number,
    data: any,
    user: { role?: string; employeeId?: number | null },
  ) {
    const ticket = await this.prisma.ticket.findFirst({ where: { id, companyId } });
    if (!ticket) throw new NotFoundException('Ticket not found');

    // Triage (status, priority, assignment) belongs to the dev team and management.
    // The one exception: once the team marks a ticket RESOLVED, the person who
    // raised it may close it off themselves — and nothing else.
    const canManage = await this.canManageTicket(companyId, ticket, user);
    if (!canManage) {
      const isReporter = !!user.employeeId && ticket.reporterId === user.employeeId;
      const closingOnly =
        Object.keys(data).length === 1 && (data.status === 'CLOSED' || data.status === 'IN_PROGRESS');

      const closeFields = ['status', 'statusReason', 'statusAttachment'];
      const mayClose =
        isReporter && ticket.status === 'RESOLVED' && data.status === 'CLOSED' &&
        Object.keys(data).every((field) => closeFields.includes(field));

      if (!mayClose) {
        throw new ForbiddenException(
          closingOnly && isReporter
            ? 'You can only close this ticket once the team marks it Resolved'
            : 'Only the software development team can update tickets',
        );
      }
    }

    // Resolving or rejecting needs a reason — and, optionally, evidence.
    //
    // Both end the conversation for whoever raised the ticket, and a status
    // change with no explanation leaves them asking "how?" or "why?" with
    // nobody to answer. Required here, not only in the form, so no screen and
    // no API caller can close a ticket out silently.
    const closing = ['RESOLVED', 'REJECTED', 'CLOSED'].includes(data.status) && data.status !== ticket.status;
    const statusReason = String(data.statusReason ?? '').trim();
    const statusAttachment =
      data.statusAttachment?.fileUrl ? data.statusAttachment as { fileName?: string; fileUrl: string; fileSize?: number } : null;
    if (closing && !statusReason) {
      throw new BadRequestException(
        data.status === 'RESOLVED'
          ? 'Describe how this ticket was resolved.'
          : data.status === 'REJECTED'
            ? 'Say why this ticket is being rejected.'
            : 'Add a remark before closing this ticket.',
      );
    }
    if (closing && data.status === 'CLOSED' && !statusAttachment) {
      throw new BadRequestException('Attach evidence before closing this ticket.');
    }
    // Not ticket columns — strip them before anything treats them as such.
    delete data.statusReason;
    delete data.statusAttachment;

    const movingTeam = data.departmentId !== undefined && Number(data.departmentId) !== ticket.departmentId;
    const moveReason = String(data.moveReason ?? '').trim();
    const moveAttachments = Array.isArray(data.attachments)
      ? data.attachments.filter((a: any) => a?.fileUrl).map((a: any) => ({
          fileName: String(a.fileName || 'evidence'),
          fileUrl: String(a.fileUrl),
          fileSize: Number.isFinite(Number(a.fileSize)) ? Number(a.fileSize) : null,
        }))
      : [];
    if (movingTeam && !moveReason) {
      throw new BadRequestException('Describe why this ticket is moving before selecting a new team.');
    }
    delete data.moveReason;
    delete data.attachments;

    const updateData: any = {};

    // Reassignment stays within the ticket's own department — except when that
    // department has no members, in which case the ticket follows the assignee
    // to the real dev team (see assignableMembers).
    if (data.assigneeId) {
      const candidate = await this.prisma.employee.findFirst({
        where: { id: Number(data.assigneeId), companyId },
        select: { departmentId: true },
      });
      if (!candidate) throw new NotFoundException('Assignee not found');

      if (candidate.departmentId !== ticket.departmentId) {
        const currentDeptHasMembers = await this.prisma.employee.count({
          where: { companyId, departmentId: ticket.departmentId, offboardingStatus: { not: 'SEPARATED' }, user: { status: 'ACTIVE' } },
        });
        const devDeptId = await this.devDepartmentId(companyId, null);

        if (currentDeptHasMembers > 0 || candidate.departmentId !== devDeptId) {
          throw new ForbiddenException('Tickets can only be reassigned within the same department');
        }
        updateData.departmentId = candidate.departmentId;
      }
    }

    const activities: any[] = [];
    let movedFromTeam = '';
    let movedToTeam = '';

    const trackChange = (field: string, raw: any, cast?: (v: any) => any) => {
      if (raw === undefined) return;
      const newVal = cast ? cast(raw) : raw;
      if (String(ticket[field]) !== String(newVal)) {
        activities.push({ ticketId: id, actorId, action: `${field.toUpperCase()}_CHANGED`, field, oldValue: String(ticket[field] ?? ''), newValue: String(newVal ?? '') });
      }
      updateData[field] = newVal;
    };

    trackChange('status', data.status);
    trackChange('priority', data.priority);
    trackChange('type', data.type);
    trackChange('platform', data.platform);
    trackChange('assigneeId', data.assigneeId, (v) => (v ? Number(v) : null));
    if (data.title !== undefined) updateData.title = data.title;
    if (data.description !== undefined) updateData.description = data.description;
    if (data.dueDate !== undefined) updateData.dueDate = data.dueDate ? new Date(data.dueDate) : null;
    // Moving the ticket to another team (IT → HR and so on). The old assignee
    // belongs to the old team, so the ticket arrives unassigned for the new
    // team to pick up — unless the assignee chosen in the same edit is theirs.
    if (data.departmentId !== undefined && Number(data.departmentId) !== ticket.departmentId) {
      const target = await this.prisma.department.findFirst({
        where: { id: Number(data.departmentId), companyId },
        select: { id: true, name: true },
      });
      if (!target) throw new NotFoundException('Team not found');
      const staff = await this.prisma.employee.count({
        where: { companyId, departmentId: target.id, offboardingStatus: { not: 'SEPARATED' }, user: { status: 'ACTIVE' } },
      });
      if (!staff) throw new BadRequestException(`${target.name} has no members, so nobody could pick this ticket up. Choose another team.`);
      const from = ticket.departmentId
        ? await this.prisma.department.findUnique({ where: { id: ticket.departmentId }, select: { name: true } })
        : null;
      movedFromTeam = from?.name ?? 'Unassigned';
      movedToTeam = target.name;
      updateData.departmentId = target.id;
      const keepAssignee = updateData.assigneeId
        ? (await this.prisma.employee.findFirst({ where: { id: updateData.assigneeId }, select: { departmentId: true } }))?.departmentId === target.id
        : false;
      if (!keepAssignee) {
        if (ticket.assigneeId) {
          activities.push({ ticketId: id, actorId, action: 'ASSIGNEEID_CHANGED', field: 'assigneeId', oldValue: String(ticket.assigneeId), newValue: '' });
        }
        updateData.assigneeId = null;
      }
      activities.push({ ticketId: id, actorId, action: 'MOVED_TO_TEAM', field: 'departmentId', oldValue: movedFromTeam, newValue: target.name });
    }

    if (data.status === 'RESOLVED' && ticket.status !== 'RESOLVED') updateData.resolvedAt = new Date();
    if (data.status && data.status !== 'RESOLVED' && ticket.status === 'RESOLVED') updateData.resolvedAt = null;
    if ((data.status === 'CLOSED' || data.status === 'REJECTED') && !['CLOSED', 'REJECTED'].includes(ticket.status)) updateData.closedAt = new Date();
    if (data.status && !['CLOSED', 'REJECTED'].includes(data.status) && ['CLOSED', 'REJECTED'].includes(ticket.status)) updateData.closedAt = null;

    const moveActor = movingTeam
      ? await this.prisma.employee.findFirst({ where: { id: actorId, companyId }, select: { firstName: true, lastName: true } })
      : null;
    const moveActorName = TicketsService.ticketActorName(moveActor);
    const statusLabel = data.status === 'RESOLVED' ? 'Resolved' : data.status === 'REJECTED' ? 'Rejected' : 'Closed';
    const statusEvidenceLine = statusAttachment
      ? `\nEvidence attached: <a href="${statusAttachment.fileUrl}" target="_blank" rel="noopener noreferrer">${statusAttachment.fileName || 'attachment'}</a>`
      : '';
    const moveEvidenceLines = moveAttachments
      .map((a) => `\nEvidence: ${a.fileName} — ${a.fileUrl}`)
      .join('');

    const [updated] = await this.prisma.$transaction([
      this.prisma.ticket.update({
        where: { id },
        data: updateData,
        include: { reporter: { select: EMPLOYEE_SELECT }, assignee: { select: EMPLOYEE_SELECT }, department: true },
      }),
      ...activities.map((a) => this.prisma.ticketActivity.create({ data: a })),
      // The reason lands in the ticket's discussion, where the reporter reads
      // it, and the evidence among its attachments — in the same write as the
      // status, so a ticket is never resolved without its explanation.
      ...(closing
        ? [
            this.prisma.ticketComment.create({
              data: {
                ticketId: id,
                authorId: actorId,
                body: `${statusLabel}. Remark: "${statusReason}"${statusEvidenceLine}`,
              },
            }),
          ]
        : []),
      ...(closing && statusAttachment
        ? [
            this.prisma.ticketAttachment.create({
              data: {
                ticketId: id,
                fileName: statusAttachment.fileName || 'attachment',
                fileUrl: statusAttachment.fileUrl,
                fileSize: statusAttachment.fileSize ?? null,
                uploadedById: actorId,
              },
            }),
            this.prisma.ticketActivity.create({
              data: { ticketId: id, actorId, action: 'ATTACHMENT_ADDED', newValue: statusAttachment.fileName || 'attachment' },
            }),
          ]
        : []),
      ...(movingTeam
        ? [
            this.prisma.ticketComment.create({
              data: {
                ticketId: id,
                authorId: actorId,
                body: `Moved from ${movedFromTeam} to ${movedToTeam} by ${moveActorName}: ${moveReason}${moveEvidenceLines}`,
              },
            }),
            ...moveAttachments.map((attachment) => this.prisma.ticketAttachment.create({
              data: { ticketId: id, uploadedById: actorId, ...attachment },
            })),
            ...moveAttachments.map((attachment) => this.prisma.ticketActivity.create({
              data: { ticketId: id, actorId, action: 'ATTACHMENT_ADDED', newValue: attachment.fileName },
            })),
          ]
        : []),
    ]);

    if (data.assigneeId && String(ticket.assigneeId) !== String(data.assigneeId)) {
      const newAssignee = await this.prisma.employee.findFirst({
        where: { id: Number(data.assigneeId) },
        select: { user: { select: { email: true } } }
      });
      if (newAssignee?.user?.email) {
        const assigner = await this.prisma.employee.findFirst({
          where: { id: actorId }, select: { firstName: true, lastName: true },
        });
        this.mailService.sendTicketAssignedEmail(newAssignee.user.email, updated.ticketNumber, updated.title, {
          ticketId: updated.id,
          priority: updated.priority,
          reporterName: TicketsService.ticketActorName(updated.reporter),
          assignedBy: TicketsService.ticketActorName(assigner),
        }).catch(console.error);
      }

      await this.notifyTicketParticipants([Number(data.assigneeId)], actorId, companyId, {
        title: 'Ticket Assigned to You',
        message: `${updated.ticketNumber}: ${updated.title}`,
        type: 'ASSIGNMENT',
      });
    }

    // The timer follows the status: picking a ticket up starts the mover's
    // timer, and finishing it stops everybody's. Never fatal — the status
    // change has already been saved.
    let timer: { started?: boolean; stoppedOnOtherTickets?: string[]; stopped?: number } | undefined;
    if (data.status !== undefined && data.status !== ticket.status) {
      try {
        timer = await this.timerFollowsStatus(companyId, id, actorId, data.status);
      } catch (err) {
        console.error(`Ticket ${updated.ticketNumber}: timer did not follow the status`, err);
      }
    }

    if (data.status !== undefined && data.status !== ticket.status) {
      // Not awaited: a mail server having a bad afternoon must not fail the
      // status change that has already been saved.
      this.emailStatusChange(ticket, updated, actorId, data.status, statusReason).catch((err) =>
        console.error(`Ticket ${updated.ticketNumber}: status email failed`, err),
      );
    }

    // Status moves are what the reporter is actually waiting on. RESOLVED is
    // special: only the reporter can close it from there, so the notification
    // has to say so or the ticket sits resolved-but-open indefinitely.
    if (data.status !== undefined && data.status !== ticket.status) {
      const resolvedForReporter = data.status === 'RESOLVED';
      const label = String(data.status).replace('_', ' ').toLowerCase();

      await this.notifyTicketParticipants([ticket.reporterId], actorId, companyId, {
        title: resolvedForReporter ? 'Your Ticket Is Resolved' : `Ticket ${label}`,
        message: resolvedForReporter
          ? `${updated.ticketNumber}: ${updated.title} — please confirm and close it if you are happy with the fix.`
          : `${updated.ticketNumber}: ${updated.title} is now ${label}.`,
        type: resolvedForReporter ? 'ACTION_REQUIRED' : 'INFO',
      });

      // The assignee also needs to know when someone else moves their ticket —
      // most often the reporter closing it after a fix.
      if (updated.assigneeId && updated.assigneeId !== ticket.reporterId) {
        await this.notifyTicketParticipants([updated.assigneeId], actorId, companyId, {
          title: `Ticket ${label}`,
          message: `${updated.ticketNumber}: ${updated.title} is now ${label}.`,
          type: 'INFO',
        });
      }
    }

    if (movingTeam) {
      const newTeam = await this.prisma.employee.findMany({
        where: { companyId, departmentId: updateData.departmentId, offboardingStatus: { not: 'SEPARATED' }, user: { status: 'ACTIVE' } },
        select: { id: true },
      });
      await this.notifyTicketParticipants(
        [ticket.reporterId, ...newTeam.map((person) => person.id)],
        actorId,
        companyId,
        {
          title: `Ticket moved to ${movedToTeam}`,
          message: `${updated.ticketNumber}: ${updated.title} — ${moveReason}`,
          type: 'INFO',
        },
      );
      this.emailCommentToReporter(
        { ...updated, reporterId: ticket.reporterId },
        actorId,
        moveActorName,
        `Moved from ${movedFromTeam} to ${movedToTeam}: ${moveReason}`,
      ).catch((err) => console.warn(`Ticket move email failed: ${err?.message ?? err}`));
    }

    return timer ? { ...updated, timer } : updated;
  }

  // ─── DELETE ────────────────────────────────────────────────────────────────

  async remove(companyId: number, id: number, user: { role?: string; employeeId?: number | null }) {
    const ticket = await this.prisma.ticket.findFirst({ where: { id, companyId } });
    if (!ticket) throw new NotFoundException('Ticket not found');

    const isAdmin = user.role === 'SUPERADMIN' || user.role === 'ADMIN';
    if (!isAdmin && ticket.reporterId !== user.employeeId) {
      throw new ForbiddenException('Only admins or the reporter can delete a ticket');
    }

    await this.prisma.ticket.delete({ where: { id } });
    return { success: true };
  }

  // ─── COMMENTS ──────────────────────────────────────────────────────────────

  /** A comment is editor HTML; cleaned, and refused if it says nothing. */
  private cleanComment(body: string): string {
    const clean = cleanRichHtml(body || '');
    if (!hasRichText(clean)) throw new BadRequestException('A comment needs some text');
    return clean;
  }

  async addComment(companyId: number, ticketId: number, authorId: number, rawBody: string) {
    const body = this.cleanComment(rawBody);
    // Needs the participants, not just existence — a reply is pointless if the
    // other side is never told about it.
    const ticket = await this.prisma.ticket.findFirst({
      where: { id: ticketId, companyId },
      select: { ticketNumber: true, title: true, reporterId: true, assigneeId: true },
    });
    if (!ticket) throw new NotFoundException('Ticket not found');

    const [comment] = await this.prisma.$transaction([
      this.prisma.ticketComment.create({
        data: { ticketId, authorId, body },
        include: { author: { select: EMPLOYEE_SELECT } },
      }),
      this.prisma.ticketActivity.create({
        data: { ticketId, actorId: authorId, action: 'COMMENT_ADDED' },
      }),
    ]);

    const author = TicketsService.ticketActorName(comment.author);
    const plain = richTextToPlain(body);
    const excerpt = plain.length > 80 ? `${plain.slice(0, 80).trimEnd()}…` : plain;
    await this.notifyTicketParticipants(
      [ticket.reporterId, ticket.assigneeId],
      authorId,
      companyId,
      {
        title: `New reply on ${ticket.ticketNumber}`,
        message: `${author}: ${excerpt}`,
        type: 'INFO',
      },
    );
    // And an email to whoever raised the ticket, so a reply from the team
    // reaches them even if they never open MIRA. Not when they wrote it.
    await this.emailCommentToReporter({ ...ticket, id: ticketId }, authorId, author, plain).catch((err) =>
      console.warn(`Ticket comment email failed: ${err?.message ?? err}`));

    return comment;
  }

  async updateComment(companyId: number, ticketId: number, commentId: number, authorId: number, body: string) {
    await this.ensureTicketExists(companyId, ticketId);
    const comment = await this.prisma.ticketComment.findFirst({ where: { id: commentId, ticketId } });
    if (!comment) throw new NotFoundException('Comment not found');
    if (comment.authorId !== authorId) throw new ForbiddenException('Cannot edit another user\'s comment');
    return this.prisma.ticketComment.update({
      where: { id: commentId },
      data: { body: this.cleanComment(body) },
      include: { author: { select: EMPLOYEE_SELECT } },
    });
  }

  async deleteComment(companyId: number, ticketId: number, commentId: number, actorId: number, role?: string) {
    await this.ensureTicketExists(companyId, ticketId);
    const comment = await this.prisma.ticketComment.findFirst({ where: { id: commentId, ticketId } });
    if (!comment) throw new NotFoundException('Comment not found');
    const isAdmin = role === 'SUPERADMIN' || role === 'ADMIN';
    if (!isAdmin && comment.authorId !== actorId) throw new ForbiddenException('Cannot delete another user\'s comment');
    await this.prisma.ticketComment.delete({ where: { id: commentId } });
    return { success: true };
  }

  private async ensureTicketExists(companyId: number, ticketId: number) {
    const ticket = await this.prisma.ticket.findFirst({ where: { id: ticketId, companyId } });
    if (!ticket) throw new NotFoundException('Ticket not found');
  }

  // ─── NOTIFICATIONS ─────────────────────────────────────────────────────────

  /** Thin wrapper over the shared helper, defaulting the link to the helpdesk. */
  private async notifyTicketParticipants(
    employeeIds: (number | null | undefined)[],
    actorEmployeeId: number | null | undefined,
    companyId: number,
    payload: { title: string; message: string; type?: string; linkUrl?: string },
  ) {
    await this.notificationsService.notifyEmployees(employeeIds, {
      companyId,
      excludeEmployeeId: actorEmployeeId,
      title: payload.title,
      message: payload.message,
      type: payload.type,
      linkUrl: payload.linkUrl ?? '/crm/tickets',
    });
  }

  /**
   * Email whoever a status change is for.
   *
   * Resolved and Rejected go to the person who raised the ticket — Resolved
   * asks them to verify the fix and close it. Closed goes to both sides, and a
   * reopen to whoever is working it. Never to the person who made the change.
   */
  private async emailStatusChange(
    before: { status: string; reporterId: number | null; assigneeId: number | null },
    updated: any,
    actorId: number,
    status: string,
    reason: string,
  ) {
    const reopened = status === 'OPEN' && ['RESOLVED', 'CLOSED', 'REJECTED'].includes(before.status);
    const kind =
      status === 'RESOLVED' ? 'RESOLVED'
      : status === 'REJECTED' ? 'REJECTED'
      : status === 'CLOSED' ? 'CLOSED'
      : reopened ? 'REOPENED'
      : null;
    if (!kind) return;

    const to =
      kind === 'RESOLVED' || kind === 'REJECTED' ? [updated.reporterId]
      : kind === 'CLOSED' ? [updated.reporterId, updated.assigneeId]
      : [updated.assigneeId];
    const ids = [...new Set(to.filter((x): x is number => !!x && x !== actorId))];
    if (!ids.length) return;

    const [people, actor] = await Promise.all([
      this.prisma.employee.findMany({
        where: { id: { in: ids } },
        select: { id: true, firstName: true, user: { select: { email: true } } },
      }),
      this.prisma.employee.findFirst({ where: { id: actorId }, select: { firstName: true, lastName: true } }),
    ]);

    for (const p of people) {
      if (!p.user?.email) continue;
      await this.mailService.sendTicketEmail(p.user.email, {
        kind,
        ticketId: updated.id,
        ticketNumber: updated.ticketNumber,
        ticketTitle: updated.title,
        priority: updated.priority,
        reporterName: TicketsService.ticketActorName(updated.reporter),
        actorName: TicketsService.ticketActorName(actor),
        note: kind === 'RESOLVED' || kind === 'REJECTED' ? richTextToPlain(reason) || null : null,
        recipientName: p.firstName,
      });
    }
  }

  private async emailCommentToReporter(ticket: any, authorId: number, authorName: string, text: string) {
    if (!ticket.reporterId || ticket.reporterId === authorId) return;
    const [reporter, full] = await Promise.all([
      this.prisma.employee.findFirst({
        where: { id: ticket.reporterId },
        select: { firstName: true, user: { select: { email: true } } },
      }),
      this.prisma.ticket.findFirst({ where: { id: ticket.id }, select: { title: true, priority: true } }),
    ]);
    if (!reporter?.user?.email) return;
    await this.mailService.sendTicketEmail(reporter.user.email, {
      kind: 'COMMENT',
      ticketId: ticket.id,
      ticketNumber: ticket.ticketNumber,
      ticketTitle: full?.title ?? ticket.title ?? '',
      priority: full?.priority ?? null,
      actorName: authorName,
      note: text.length > 2000 ? `${text.slice(0, 2000)}…` : text,
      recipientName: reporter.firstName,
    });
  }

  private static ticketActorName(actor?: { firstName?: string | null; lastName?: string | null } | null): string {
    const name = `${actor?.firstName ?? ''} ${actor?.lastName ?? ''}`.trim();
    return name || 'Someone';
  }

  // ─── ATTACHMENTS ───────────────────────────────────────────────────────────

  async addAttachment(companyId: number, ticketId: number, actorId: number, data: { fileName: string; fileUrl: string; fileSize?: number }) {
    await this.ensureTicketExists(companyId, ticketId);
    
    const [attachment] = await this.prisma.$transaction([
      this.prisma.ticketAttachment.create({
        data: {
          ticketId,
          fileName: data.fileName,
          fileUrl: data.fileUrl,
          fileSize: data.fileSize ?? null,
          uploadedById: actorId,
        }
      }),
      this.prisma.ticketActivity.create({
        data: { ticketId, actorId, action: 'ATTACHMENT_ADDED', newValue: data.fileName },
      }),
    ]);
    return attachment;
  }

  // ─── TIME TRACKING ─────────────────────────────────────────────────────────

  async startTimer(companyId: number, ticketId: number, userId: number) {
    await this.ensureTicketExists(companyId, ticketId);

    // Already running on THIS ticket is a double-start, not a move. Say so —
    // the panel shows Stop in that state, so it means something went wrong.
    const alreadyHere = await this.prisma.ticketTimeEntry.findFirst({
      where: { ticketId, userId, endTime: null },
    });
    if (alreadyHere) {
      throw new BadRequestException('Timer is already running for this ticket');
    }

    // Running on a DIFFERENT ticket is the common case, and used to go
    // unnoticed: the check above was scoped to one ticket, so one person could
    // accumulate a timer per ticket and leave them all going. Nobody works on
    // two tickets at once, so starting here closes the other one properly —
    // with its real duration, exactly as pressing Stop would have.
    const elsewhere = await this.prisma.ticketTimeEntry.findMany({
      where: { userId, endTime: null, ticket: { companyId } },
      include: { ticket: { select: { ticketNumber: true } } },
    });

    const now = new Date();
    const stopped: string[] = [];
    for (const open of elsewhere) {
      await this.prisma.ticketTimeEntry.update({
        where: { id: open.id },
        data: {
          endTime: now,
          duration: Math.max(0, Math.floor((now.getTime() - open.startTime.getTime()) / 1000)),
          notes: open.notes ?? 'Stopped automatically when a timer was started on another ticket',
        },
      });
      if (open.ticket?.ticketNumber) stopped.push(open.ticket.ticketNumber);
    }

    const entry = await this.prisma.ticketTimeEntry.create({
      data: { ticketId, userId, startTime: now },
    });

    // Returned so the client can say which ticket it took the timer off,
    // rather than silently moving it.
    return { ...entry, stoppedOnOtherTickets: stopped };
  }

  /**
   * In Progress starts the mover's timer here (which, as with Start, stops
   * their timer on any other ticket). Resolved, Rejected or Closed stops every
   * timer still running on this ticket, with its real duration.
   */
  async timerFollowsStatus(companyId: number, ticketId: number, actorId: number | null, status: string) {
    if (status === 'IN_PROGRESS' && actorId) {
      const running = await this.prisma.ticketTimeEntry.findFirst({
        where: { ticketId, userId: actorId, endTime: null }, select: { id: true },
      });
      if (running) return { started: false };
      const res = await this.startTimer(companyId, ticketId, actorId);
      return { started: true, stoppedOnOtherTickets: res.stoppedOnOtherTickets };
    }

    if (['RESOLVED', 'REJECTED', 'CLOSED'].includes(status)) {
      const open = await this.prisma.ticketTimeEntry.findMany({
        where: { ticketId, endTime: null }, select: { id: true, startTime: true, notes: true },
      });
      const now = new Date();
      const note = `Stopped automatically when the ticket was marked ${status.toLowerCase()}`;
      for (const e of open) {
        await this.prisma.ticketTimeEntry.update({
          where: { id: e.id },
          data: {
            endTime: now,
            duration: Math.max(0, Math.floor((now.getTime() - e.startTime.getTime()) / 1000)),
            notes: e.notes ?? note,
          },
        });
      }
      return { stopped: open.length };
    }
    return undefined;
  }

  async stopTimer(companyId: number, ticketId: number, userId: number, notes?: string) {
    await this.ensureTicketExists(companyId, ticketId);
    
    const runningTimer = await this.prisma.ticketTimeEntry.findFirst({
      where: { ticketId, userId, endTime: null }
    });
    
    if (!runningTimer) {
      throw new BadRequestException('No running timer found for this ticket');
    }

    const endTime = new Date();
    const duration = Math.floor((endTime.getTime() - runningTimer.startTime.getTime()) / 1000);

    return this.prisma.ticketTimeEntry.update({
      where: { id: runningTimer.id },
      data: { endTime, duration, notes }
    });
  }

  async getTimeEntries(companyId: number, ticketId: number) {
    await this.ensureTicketExists(companyId, ticketId);
    return this.prisma.ticketTimeEntry.findMany({
      where: { ticketId },
      include: { user: { select: EMPLOYEE_SELECT } },
      orderBy: { startTime: 'desc' }
    });
  }

  // ─── ANALYTICS ─────────────────────────────────────────────────────────────

  async getAnalytics(companyId: number, days = 30) {
    const windowDays = Math.min(Math.max(Number(days) || 30, 7), 365);
    const since = new Date();
    since.setHours(0, 0, 0, 0);
    since.setDate(since.getDate() - (windowDays - 1));

    const tickets = await this.prisma.ticket.findMany({
      where: { companyId },
      include: {
        department: { select: { name: true } },
        raisedByDepartment: { select: { id: true, name: true } },
        reporter: { select: { firstName: true, lastName: true, department: { select: { name: true } } } },
        assignee: { select: { id: true, firstName: true, lastName: true } },
      },
    });

    const HOUR = 1000 * 60 * 60;
    const tally = (map: Record<string, number>, key: string) => { map[key] = (map[key] || 0) + 1; };

    const byStatus: Record<string, number> = {};
    const byPriority: Record<string, number> = {};
    const byType: Record<string, number> = {};
    const byPlatform: Record<string, number> = {};
    const byDepartment: Record<string, number> = {};
    const assigneeLoad: Record<string, number> = {};
    const resolutionByPriority: Record<string, number[]> = {};
    const resolutionHours: number[] = [];

    // Open-ticket ageing, in days since it was raised.
    const ageing = { '< 1 day': 0, '1-3 days': 0, '3-7 days': 0, '7-14 days': 0, '> 14 days': 0 };
    const OPEN_STATES = ['OPEN', 'IN_PROGRESS'];

    // Daily created/resolved series across the window.
    const dayKey = (d: Date) => d.toISOString().slice(0, 10);
    const created: Record<string, number> = {};
    const resolved: Record<string, number> = {};
    for (let i = 0; i < windowDays; i++) {
      const d = new Date(since);
      d.setDate(since.getDate() + i);
      created[dayKey(d)] = 0;
      resolved[dayKey(d)] = 0;
    }

    const now = Date.now();
    let unassigned = 0;
    let backlog = 0;

    for (const t of tickets) {
      tally(byStatus, t.status);
      tally(byPriority, t.priority);
      tally(byType, t.type);
      tally(byPlatform, t.platform);

      // Prefer the stored raising department; fall back to the reporter's own.
      const dept = t.raisedByDepartment?.name ?? t.reporter?.department?.name ?? 'Unassigned';
      tally(byDepartment, dept);

      if (t.assignee) {
        tally(assigneeLoad, `${t.assignee.firstName} ${t.assignee.lastName}`);
      } else {
        unassigned++;
      }

      const createdKey = dayKey(new Date(t.createdAt));
      if (createdKey in created) created[createdKey]++;

      if (t.resolvedAt) {
        const resolvedKey = dayKey(new Date(t.resolvedAt));
        if (resolvedKey in resolved) resolved[resolvedKey]++;

        const hrs = (new Date(t.resolvedAt).getTime() - new Date(t.createdAt).getTime()) / HOUR;
        resolutionHours.push(hrs);
        (resolutionByPriority[t.priority] ||= []).push(hrs);
      }

      if (OPEN_STATES.includes(t.status)) {
        backlog++;
        const ageDays = (now - new Date(t.createdAt).getTime()) / (HOUR * 24);
        if (ageDays < 1) ageing['< 1 day']++;
        else if (ageDays < 3) ageing['1-3 days']++;
        else if (ageDays < 7) ageing['3-7 days']++;
        else if (ageDays < 14) ageing['7-14 days']++;
        else ageing['> 14 days']++;
      }
    }

    const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
    const median = (xs: number[]) => {
      if (!xs.length) return 0;
      const s = [...xs].sort((a, b) => a - b);
      const m = Math.floor(s.length / 2);
      return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
    };
    const round = (n: number) => Number(n.toFixed(1));

    // Sorted, capped leaderboards — the client renders these as-is.
    const topN = (map: Record<string, number>, n: number) =>
      Object.entries(map).sort((a, b) => b[1] - a[1]).slice(0, n)
        .map(([label, value]) => ({ label, value }));

    const totalTickets = tickets.length;
    const closedCount = (byStatus['CLOSED'] ?? 0) + (byStatus['RESOLVED'] ?? 0);

    return {
      windowDays,
      kpis: {
        totalTickets,
        open: byStatus['OPEN'] ?? 0,
        inProgress: byStatus['IN_PROGRESS'] ?? 0,
        resolved: byStatus['RESOLVED'] ?? 0,
        closed: byStatus['CLOSED'] ?? 0,
        rejected: byStatus['REJECTED'] ?? 0,
        backlog,
        unassigned,
        resolvedCount: resolutionHours.length,
        avgResolutionHours: round(mean(resolutionHours)),
        medianResolutionHours: round(median(resolutionHours)),
        resolutionRate: totalTickets ? round((closedCount / totalTickets) * 100) : 0,
      },
      trend: Object.keys(created).map((d) => ({
        date: d,
        created: created[d],
        resolved: resolved[d],
      })),
      byStatus: topN(byStatus, 8),
      byPriority: topN(byPriority, 8),
      byType: topN(byType, 8),
      byPlatform: topN(byPlatform, 8),
      byDepartment: topN(byDepartment, 8),
      topAssignees: topN(assigneeLoad, 8),
      ageing: Object.entries(ageing).map(([label, value]) => ({ label, value })),
      resolutionByPriority: Object.entries(resolutionByPriority)
        .map(([label, xs]) => ({ label, value: round(mean(xs)), count: xs.length })),
    };
  }
}
