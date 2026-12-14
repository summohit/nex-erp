import {
  Injectable, NotFoundException, ForbiddenException, BadRequestException,
} from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { isCompanyAdmin } from '../../common/company-roles';

/**
 * Project tickets (§29, §30).
 *
 * A ticket is a PROPOSED TASK. A project manager raises one — usually a new
 * requirement from the client — naming who would do it, how urgent it is, when
 * it should run and how long it should take. An administrator approves, and
 * only then does it become a real task.
 *
 * ── Why a ticket at all, when a PM can already create tasks ──────────────
 * Because these are the ones that need somebody else's yes first. A PM adding
 * a task inside the agreed scope is just delivery; a client asking for
 * something new changes what the project is, and that is an administrator's
 * decision. The approval IS the feature — everything else here is bookkeeping
 * around it.
 *
 * ── The link is not decoration ───────────────────────────────────────────
 * §30 asks that the ticket's history stay attached to the task it becomes.
 * `convertedIssueId` is that link, and it is what stops a ticket and its task
 * becoming two accounts of the same work: the ticket stops being a thing you
 * separately update, and starts being a record of why the task exists.
 */

export type TicketStatus =
  | 'REQUESTED' | 'APPROVED' | 'REJECTED' | 'CONVERTED' | 'COMPLETED' | 'CANCELLED';

const PRIORITIES = ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW'];

@Injectable()
export class ProjectTicketsService {
  constructor(private prisma: PrismaService) {}


  private readonly LIST_SELECT = {
    id: true, ticketNumber: true, title: true, description: true,
    priority: true, startDate: true, dueDate: true, estimatedHours: true,
    status: true, reviewedAt: true, rejectionReason: true, convertedAt: true,
    createdAt: true,
    raisedBy: { select: { id: true, firstName: true, lastName: true, avatarUrl: true } },
    proposedAssignee: { select: { id: true, firstName: true, lastName: true, avatarUrl: true } },
    reviewedBy: { select: { id: true, firstName: true, lastName: true } },
    convertedIssue: { select: { id: true, key: true, title: true, status: true } },
    completionRemark: true, completionFiles: true, completedAt: true, completedById: true,
    workStartedAt: true, runningSince: true, workedSeconds: true,
  } as const;

  /**
   * Whether this person manages the project — the PM test used throughout the
   * Delivery module. The project lead counts, as they do everywhere else.
   */
  private async managesProject(projectId: number, employeeId: number | null): Promise<boolean> {
    if (employeeId == null) return false;
    const project = await this.prisma.project.findUnique({
      where: { id: projectId },
      select: { leadId: true },
    });
    if (project?.leadId === employeeId) return true;

    const member = await this.prisma.projectMember.findFirst({
      where: { projectId, employeeId, role: 'PROJECT_MANAGER' },
      select: { id: true },
    });
    return !!member;
  }

  /** Per company, so two companies both starting at 1 is correct. */
  private async nextTicketNumber(companyId: number): Promise<string> {
    const count = await this.prisma.projectTicket.count({ where: { companyId } });
    return `TKT-${String(count + 1).padStart(4, '0')}`;
  }

  async list(companyId: number, projectId: number, status?: string) {
    const where: any = { companyId, projectId };
    if (status && status !== 'ALL') where.status = status;

    return this.prisma.projectTicket.findMany({
      where,
      select: this.LIST_SELECT,
      orderBy: { createdAt: 'desc' },
    });
  }

  /**
   * Delivery → Tickets (14 Dec 2026): every ticket this person may see, across
   * projects. Same reach as the Tasks page: an administrator sees them all; a
   * project manager (or lead) sees every ticket on their projects; anybody else
   * sees the tickets they raised or are proposed for.
   */
  async listAll(companyId: number, employeeId: number | null, role: string) {
    const where: any = { companyId, project: { isSystem: false } };
    let managed: number[] = [];
    if (!isCompanyAdmin(role)) {
      if (employeeId == null) return { tickets: [], managedProjectIds: [], isAdmin: false };
      const [pm, led] = await Promise.all([
        this.prisma.projectMember.findMany({ where: { employeeId, role: 'PROJECT_MANAGER', project: { companyId } }, select: { projectId: true } }),
        this.prisma.project.findMany({ where: { companyId, leadId: employeeId }, select: { id: true } }),
      ]);
      managed = [...new Set([...pm.map((x) => x.projectId), ...led.map((x) => x.id)])];
      where.OR = [
        ...(managed.length ? [{ projectId: { in: managed } }] : []),
        { raisedById: employeeId },
        { proposedAssigneeId: employeeId },
      ];
    }
    const tickets = await this.prisma.projectTicket.findMany({
      where,
      select: { ...this.LIST_SELECT, project: { select: { id: true, name: true, key: true } } },
      orderBy: { createdAt: 'desc' },
    });
    return { tickets, managedProjectIds: managed, isAdmin: isCompanyAdmin(role) };
  }

  /** Everything waiting on an administrator, across projects (§30). */
  async pending(companyId: number, role: string) {
    if (!isCompanyAdmin(role)) {
      throw new ForbiddenException('Only an administrator reviews project tickets');
    }
    return this.prisma.projectTicket.findMany({
      where: { companyId, status: 'REQUESTED' },
      select: { ...this.LIST_SELECT, project: { select: { id: true, name: true, key: true } } },
      orderBy: { createdAt: 'desc' },
    });
  }

  async create(
    companyId: number,
    actorEmployeeId: number | null,
    role: string,
    projectId: number,
    data: {
      title?: string; description?: string; proposedAssigneeId?: number;
      priority?: string; startDate?: string; dueDate?: string; estimatedHours?: number;
    },
  ) {
    const project = await this.prisma.project.findFirst({
      where: { id: projectId, companyId },
      select: { id: true },
    });
    if (!project) throw new NotFoundException('Project not found');

    if (!isCompanyAdmin(role) && !(await this.managesProject(projectId, actorEmployeeId))) {
      throw new ForbiddenException('Only a project manager raises tickets on this project');
    }

    const title = (data.title || '').trim();
    if (!title) throw new BadRequestException('A ticket needs a title');

    const priority = (data.priority || 'MEDIUM').toUpperCase();
    if (!PRIORITIES.includes(priority)) {
      throw new BadRequestException(`Priority must be one of ${PRIORITIES.join(', ')}`);
    }

    const startDate = data.startDate ? new Date(data.startDate) : null;
    const dueDate = data.dueDate ? new Date(data.dueDate) : null;
    if (startDate && dueDate && dueDate < startDate) {
      throw new BadRequestException('The due date cannot be before the start date');
    }

    // A proposed assignee has to be on the project. The whole point of the
    // field is "who on this team would do it", and a name from outside it is
    // a promise the PM cannot keep.
    if (data.proposedAssigneeId) {
      const member = await this.prisma.projectMember.findFirst({
        where: { projectId, employeeId: Number(data.proposedAssigneeId) },
        select: { id: true },
      });
      if (!member) {
        throw new BadRequestException('That person is not a member of this project');
      }
    }

    /**
     * An administrator's ticket becomes a task immediately (§6).
     *
     * The approval step exists so somebody senior rules on whether the work
     * should happen. An administrator IS that person, so routing their own
     * ticket into a queue for their own approval is a round trip that answers
     * nothing -- and leaves real work sitting as a request nobody thinks to
     * look at. A project manager's ticket still waits, which is the whole
     * point of the distinction.
     *
     * The ticket row is still written, and still says CONVERTED with the
     * admin as its reviewer: the paper trail is the same, only the waiting is
     * skipped.
     */
    if (isCompanyAdmin(role)) {
      return this.prisma.$transaction(async (tx) => {
        const ticket = await tx.projectTicket.create({
          data: {
            ticketNumber: await this.nextTicketNumber(companyId),
            title,
            description: data.description?.trim() || null,
            projectId,
            companyId,
            raisedById: actorEmployeeId as number,
            proposedAssigneeId: data.proposedAssigneeId ? Number(data.proposedAssigneeId) : null,
            priority,
            startDate,
            dueDate,
            // Same coercion as the ordinary create path below, deliberately.
            estimatedHours:
              data.estimatedHours != null && Number.isFinite(Number(data.estimatedHours))
                ? Number(data.estimatedHours)
                : null,
          },
          include: { project: { select: { id: true, key: true } } },
        });

        // Point 3 (9 Dec 2026): tickets stay tickets — no task is made.
        return this.approveTicket(tx, ticket.id, actorEmployeeId);
      });
    }

    return this.prisma.projectTicket.create({
      data: {
        ticketNumber: await this.nextTicketNumber(companyId),
        title,
        description: data.description?.trim() || null,
        projectId,
        companyId,
        raisedById: actorEmployeeId as number,
        proposedAssigneeId: data.proposedAssigneeId ? Number(data.proposedAssigneeId) : null,
        priority,
        startDate,
        dueDate,
        estimatedHours:
          data.estimatedHours != null && Number.isFinite(Number(data.estimatedHours))
            ? Number(data.estimatedHours)
            : null,
      },
      select: this.LIST_SELECT,
    });
  }

  /**
   * The PM's estimate step (§30), and any correction before review.
   *
   * Only while REQUESTED. Editing a ticket after somebody approved it would
   * change what they agreed to without their knowing — the approval would
   * still be there, attached to different work.
   */
  async update(
    companyId: number,
    actorEmployeeId: number | null,
    role: string,
    ticketId: number,
    data: any,
  ) {
    const ticket = await this.prisma.projectTicket.findFirst({
      where: { id: ticketId, companyId },
      select: { id: true, projectId: true, status: true },
    });
    if (!ticket) throw new NotFoundException('Ticket not found');

    if (ticket.status !== 'REQUESTED') {
      throw new BadRequestException(
        'This ticket has already been reviewed, so it can no longer be edited.',
      );
    }
    if (!isCompanyAdmin(role) && !(await this.managesProject(ticket.projectId, actorEmployeeId))) {
      throw new ForbiddenException('Only a project manager edits tickets on this project');
    }

    const patch: any = {};
    if (data.title !== undefined) {
      const t = String(data.title).trim();
      if (!t) throw new BadRequestException('A ticket needs a title');
      patch.title = t;
    }
    if (data.description !== undefined) patch.description = String(data.description).trim() || null;
    if (data.priority !== undefined) {
      const p = String(data.priority).toUpperCase();
      if (!PRIORITIES.includes(p)) throw new BadRequestException('Unknown priority');
      patch.priority = p;
    }
    if (data.startDate !== undefined) patch.startDate = data.startDate ? new Date(data.startDate) : null;
    if (data.dueDate !== undefined) patch.dueDate = data.dueDate ? new Date(data.dueDate) : null;
    if (data.estimatedHours !== undefined) {
      patch.estimatedHours =
        data.estimatedHours == null || data.estimatedHours === ''
          ? null
          : Number(data.estimatedHours);
    }
    if (data.proposedAssigneeId !== undefined) {
      patch.proposedAssigneeId = data.proposedAssigneeId ? Number(data.proposedAssigneeId) : null;
    }

    return this.prisma.projectTicket.update({
      where: { id: ticketId },
      data: patch,
      select: this.LIST_SELECT,
    });
  }

  /**
   * Approve or reject (§30).
   *
   * Approving converts in the same breath rather than leaving an APPROVED
   * ticket that somebody still has to remember to turn into a task. A ticket
   * approved and never converted is the failure mode this flow exists to
   * prevent — the requirement agreed to and then quietly lost.
   */
  async review(
    companyId: number,
    reviewerEmployeeId: number | null,
    role: string,
    ticketId: number,
    decision: 'APPROVED' | 'REJECTED',
    reason?: string,
  ) {
    if (!isCompanyAdmin(role)) {
      throw new ForbiddenException('Only an administrator approves project tickets');
    }
    if (decision === 'REJECTED' && !reason?.trim()) {
      throw new BadRequestException('A reason is required when rejecting a ticket');
    }

    const ticket = await this.prisma.projectTicket.findFirst({
      where: { id: ticketId, companyId },
      include: { project: { select: { id: true, key: true } } },
    });
    if (!ticket) throw new NotFoundException('Ticket not found');
    if (ticket.status !== 'REQUESTED') {
      throw new BadRequestException(`This ticket is already ${ticket.status.toLowerCase()}`);
    }

    if (decision === 'REJECTED') {
      return this.prisma.projectTicket.update({
        where: { id: ticketId },
        data: {
          status: 'REJECTED',
          reviewedById: reviewerEmployeeId,
          reviewedAt: new Date(),
          rejectionReason: reason!.trim(),
        },
        select: this.LIST_SELECT,
      });
    }

    // Approved: create the task and link it, in one transaction. Half of this
    // is worse than none -- an approved ticket with no task, or a task no
    // ticket admits to.
    // Point 3 (9 Dec 2026): approval no longer turns the ticket into a task.
    // It stays a ticket and is worked from the project's Tickets tab.
    return this.approveTicket(this.prisma, ticket.id, reviewerEmployeeId);
  }

  private approveTicket(tx: any, ticketId: number, reviewerEmployeeId: number | null) {
    return tx.projectTicket.update({
      where: { id: ticketId },
      data: { status: 'APPROVED', reviewedById: reviewerEmployeeId, reviewedAt: new Date(), rejectionReason: null },
      select: this.LIST_SELECT,
    });
  }

  /**
   * Point 3 (9 Dec 2026): work an approved ticket on its own.
   * APPROVED (to do) → IN_PROGRESS → COMPLETED, and back. The assignee, the
   * project's managers and administrators may move it, and managers or
   * administrators may change who it is assigned to.
   */
  async setWorkStatus(
    companyId: number,
    actorEmployeeId: number | null,
    role: string,
    ticketId: number,
    body: { status?: string; assigneeId?: number | null; priority?: string; remark?: string; files?: { url: string; name?: string }[] },
  ) {
    const ticket = await this.prisma.projectTicket.findFirst({
      where: { id: ticketId, companyId },
      select: { id: true, projectId: true, status: true, proposedAssigneeId: true, convertedIssueId: true, runningSince: true, workStartedAt: true, workedSeconds: true },
    });
    if (!ticket) throw new NotFoundException('Ticket not found');
    if (ticket.convertedIssueId) {
      throw new BadRequestException('This ticket was turned into a task earlier; update the task instead');
    }
    if (!['APPROVED', 'IN_PROGRESS', 'COMPLETED'].includes(ticket.status)) {
      throw new BadRequestException('Only an approved ticket can be worked on');
    }
    const manager = isCompanyAdmin(role) || (await this.managesProject(ticket.projectId, actorEmployeeId));
    const isAssignee = !!actorEmployeeId && ticket.proposedAssigneeId === actorEmployeeId;
    if (!manager && !isAssignee) {
      throw new ForbiddenException('Only the assignee or a project manager updates this ticket');
    }
    const data: any = {};
    if (body.status !== undefined) {
      if (!['APPROVED', 'IN_PROGRESS', 'COMPLETED'].includes(String(body.status))) {
        throw new BadRequestException('Status must be To do, In progress or Done');
      }
      data.status = body.status;
      // 14 Dec 2026: Done needs proof, like a task — a remark and 1–5 files.
      if (body.status === 'COMPLETED' && ticket.status !== 'COMPLETED') {
        const remark = String(body.remark || '').trim();
        const files = (Array.isArray(body.files) ? body.files : [])
          .filter((f) => f && typeof f.url === 'string' && /^https?:\/\//i.test(f.url))
          .map((f) => ({ url: f.url, name: String(f.name || '').slice(0, 200) || f.url.split('/').pop() }));
        if (!remark) throw new BadRequestException('Add a completion remark before moving this ticket to Done');
        if (!files.length) throw new BadRequestException('Attach at least one proof file before moving this ticket to Done');
        if (files.length > 5) throw new BadRequestException('Attach at most 5 files');
        data.completionRemark = remark.slice(0, 5000);
        data.completionFiles = files;
        data.completedAt = new Date();
        data.completedById = actorEmployeeId;
      } else if (body.status !== 'COMPLETED' && ticket.status === 'COMPLETED') {
        data.completedAt = null; // reopened; the old proof stays as history
      }
      // Clock: runs only while In progress; pauses on leaving, resumes on return.
      const now = new Date();
      if (body.status === 'IN_PROGRESS' && !ticket.runningSince) {
        data.runningSince = now;
        if (!ticket.workStartedAt) data.workStartedAt = now;
      } else if (body.status !== 'IN_PROGRESS' && ticket.runningSince) {
        data.workedSeconds = (ticket.workedSeconds || 0) + Math.max(0, Math.round((now.getTime() - ticket.runningSince.getTime()) / 1000));
        data.runningSince = null;
      }
    }
    // 14 Dec 2026: priority can still change while the ticket is being worked.
    if (body.priority !== undefined) {
      if (!manager) throw new ForbiddenException('Only a project manager changes the priority');
      const p = String(body.priority).toUpperCase();
      if (!PRIORITIES.includes(p)) throw new BadRequestException('Unknown priority');
      if (ticket.status === 'COMPLETED') throw new BadRequestException('This ticket is done; reopen it to change the priority');
      data.priority = p;
    }
    if (body.assigneeId !== undefined) {
      if (!manager) throw new ForbiddenException('Only a project manager changes the assignee');
      if (body.assigneeId) {
        const member = await this.prisma.projectMember.findFirst({
          where: { projectId: ticket.projectId, employeeId: Number(body.assigneeId) },
          select: { id: true },
        });
        if (!member) throw new BadRequestException('That person is not a member of this project');
      }
      data.proposedAssigneeId = body.assigneeId ? Number(body.assigneeId) : null;
    }
    return this.prisma.projectTicket.update({ where: { id: ticketId }, data, select: this.LIST_SELECT });
  }

  /**
   * Turn an approved ticket into a real task, and mark the ticket converted.
   *
   * Shared by the approval path and the administrator fast-path below, so the
   * two cannot drift: a task raised by an admin and one approved by an admin
   * should be the same task, made the same way.
   */
  private async convertTicketToTask(
    tx: any,
    ticket: any,
    reviewerEmployeeId: number | null,
    companyId: number,
  ) {
    // The task's number comes from the project counter, the same allocation
    // every other writer uses. A `count + 1` here would reuse a number after
    // a deletion or collide with the board the moment the two raced — both on
    // @@unique([key, companyId]). We are already inside a transaction, so the
    // increment commits or rolls back with the task it allocates.
    const { issueSeq } = await tx.project.update({
      where: { id: ticket.projectId },
      data: { issueSeq: { increment: 1 } },
      select: { issueSeq: true },
    });

    /**
     * The board column, without which the task exists but renders nowhere.
     *
     * A task with a null columnId is invisible on the board while showing up
     * in the list -- which is exactly what an approved ticket looked like
     * before this: converted, linked, and apparently lost.
     */
    const board = await tx.board.findFirst({
      where: { projectId: ticket.projectId },
      include: { columns: { orderBy: { position: 'asc' } } },
    });
    const columnId = board?.columns?.[0]?.id ?? null;

    // Top of the column, as a freshly created task is everywhere else.
    const firstIssue = columnId
      ? await tx.issue.findFirst({ where: { columnId }, orderBy: { position: 'asc' } })
      : null;
    const position = firstIssue ? firstIssue.position - 1 : 0;

    const issue = await tx.issue.create({
      data: {
        key: `${ticket.project?.key || 'TASK'}-${issueSeq}`,
        title: ticket.title,
        description: ticket.description,
        projectId: ticket.projectId,
        companyId,
        priority: ticket.priority,
        assigneeId: ticket.proposedAssigneeId,
        reporterId: ticket.raisedById,
        startDate: ticket.startDate,
        dueDate: ticket.dueDate,
        estimatedHours: ticket.estimatedHours,
        status: 'TODO',
        columnId,
        position,
      },
      select: { id: true, key: true, title: true, status: true },
    });

    // The assignee is a member of the task too, as everywhere else a task is
    // made — the task's Members list and the card's faces read member rows,
    // so an assignee who is not one shows nobody on the task at all.
    if (ticket.proposedAssigneeId) {
      await tx.issueMember.createMany({
        data: [{ issueId: issue.id, employeeId: ticket.proposedAssigneeId }],
        skipDuplicates: true,
      });
    }

    return tx.projectTicket.update({
      where: { id: ticket.id },
      data: {
        status: 'CONVERTED',
        reviewedById: reviewerEmployeeId,
        reviewedAt: new Date(),
        rejectionReason: null,
        convertedIssueId: issue.id,
        convertedAt: new Date(),
      },
      select: this.LIST_SELECT,
    });
  }

  /** A PM withdrawing their own request before anybody has ruled on it. */
  async cancel(
    companyId: number,
    actorEmployeeId: number | null,
    role: string,
    ticketId: number,
  ) {
    const ticket = await this.prisma.projectTicket.findFirst({
      where: { id: ticketId, companyId },
      select: { id: true, projectId: true, status: true },
    });
    if (!ticket) throw new NotFoundException('Ticket not found');
    if (ticket.status !== 'REQUESTED') {
      throw new BadRequestException('Only a ticket still awaiting review can be cancelled');
    }
    if (!isCompanyAdmin(role) && !(await this.managesProject(ticket.projectId, actorEmployeeId))) {
      throw new ForbiddenException('Only a project manager cancels tickets on this project');
    }

    return this.prisma.projectTicket.update({
      where: { id: ticketId },
      data: { status: 'CANCELLED' },
      select: this.LIST_SELECT,
    });
  }

  /**
   * "Task Completed → Ticket Automatically Updated" (§30).
   *
   * Called by IssuesService when a task's status changes. Nothing here throws:
   * a ticket bookkeeping step must never be able to fail somebody's attempt to
   * close a task, and a missing ticket is the ordinary case — most tasks were
   * never tickets.
   */
  async onIssueStatusChanged(issueId: number, status: string): Promise<void> {
    try {
      const ticket = await this.prisma.projectTicket.findUnique({
        where: { convertedIssueId: issueId },
        select: { id: true, status: true },
      });
      if (!ticket) return;

      // Only ever between these two, so a reopened task pulls its ticket back
      // rather than leaving it claiming work that is no longer finished.
      const next =
        status === 'DONE' ? 'COMPLETED' : ticket.status === 'COMPLETED' ? 'CONVERTED' : null;
      if (!next || next === ticket.status) return;

      await this.prisma.projectTicket.update({ where: { id: ticket.id }, data: { status: next } });
    } catch {
      // Deliberately swallowed — see the note above.
    }
  }
}
