import { Injectable, NotFoundException, HttpException, HttpStatus, ForbiddenException, BadRequestException, Optional } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { assertWithinAllocation } from '../allocations/allocation-guard';
import { ProjectTicketsService } from '../tickets/project-tickets.service';
import axios from 'axios';
import * as path from 'path';
import * as crypto from 'crypto';
import * as fs from 'fs';
import FormData from 'form-data';
import { TasksGateway } from '../../events/tasks/tasks.gateway';
import { NotificationsService } from '../../notifications/notifications.service';
import { canCreateTask, canManageTask } from '../../tasks/task-permissions';
import { renameKeepingExtension } from '../document-naming';

/**
 * Whether a submitted value actually differs from what is stored.
 *
 * Every edit posts the whole form back, so equality has to mean "unchanged" or
 * an employee moving their own card would be refused for the dates they never
 * touched. Dates arrive as ISO strings against Date objects, and numeric ids
 * as strings, so both are normalised before comparing.
 */
/**
 * The stored name for an attachment: what the user typed, or the file's own
 * name when they typed nothing. An unusable name falls back rather than
 * failing the upload -- the file is already in ImageKit by this point, and
 * refusing the row over a name would strand it there.
 */
function resolveAttachmentName(originalName: string, requestedName?: string): string {
  if (!requestedName?.trim()) return originalName;
  try {
    return renameKeepingExtension(originalName, requestedName);
  } catch {
    return originalName;
  }
}

function sameValue(next: unknown, current: unknown): boolean {
  if (next == null && current == null) return true;
  if (next == null || current == null) return false;

  if (current instanceof Date) {
    const t = new Date(next as any).getTime();
    return !Number.isNaN(t) && t === current.getTime();
  }
  if (typeof current === 'number') return Number(next) === current;
  if (typeof current === 'boolean') return Boolean(next) === current;
  return String(next) === String(current);
}
import { assertWithinAllowedHours, remainingHours, HoursExceeded } from '../../tasks/task-hours';
import { locationProgress, isOwnLocation, LOCATION_TRACKING_ENABLED } from '../task-locations/location-rules';
import { TaskLocationsService } from '../task-locations/task-locations.service';
import { resolveProjectViewer, taskVisibilityFilter, mayChangeAnyTask, seesEveryTask, PROJECT_ROLE } from '../project-roles';
import { isSuperAdmin, isCompanyAdmin } from '../../common/company-roles';
import { describeChanges, diffFields, recordApprovalEdit, requireEditReason } from '../../common/approval-edits';
import {
  APPROVAL_STATE, decideApproval, isAwaitingApproval, needsApprovalOnCreate,
} from '../../approvals/two-step-approval';

const ISSUE_EDIT_LABELS = { title: 'title', priority: 'priority', startDate: 'start', dueDate: 'due', estimatedHours: 'estimate (h)' };

@Injectable()
export class IssuesService {
  /** Serializes start/stop requests for one task within this API process. */
  private readonly taskTimerLocks = new Map<number, Promise<void>>();

  constructor(
    private prisma: PrismaService,
    private tasksGateway: TasksGateway,
    private notificationsService: NotificationsService,
    private projectTickets: ProjectTicketsService,
    // Optional so the unit tests that build this service by hand need not
    // know about locations; Nest always provides it.
    @Optional() private taskLocations?: TaskLocationsService,
  ) {}

  async createIssue(companyId: number, reporterId: number, projectId: number, data: any, role?: string) {
    const project = await this.prisma.project.findUnique({ where: { id: projectId, companyId } });
    if (!project) throw new NotFoundException('Project not found');

    // Admins, the project owner, and any department flagged as able to raise
    // tasks. Shared with TasksService so the rule has one definition — see
    // tasks/task-permissions.ts for why it is a flag and not a name match.
    if (!(await canCreateTask(this.prisma as any, companyId, reporterId, role, project))) {
      throw new ForbiddenException(
        'You do not have permission to create tasks in this project.',
      );
    }

    // §PB8: a task a project manager raises waits for the technical architect
    // and then an administrator. Decided here, before anything is written, so
    // the task is created in its final state rather than created and amended.
    const creator = await resolveProjectViewer(
      this.prisma as any, companyId, projectId, reporterId, role,
    );
    const approvalNeeded = needsApprovalOnCreate(creator);

    let columnId = data.columnId;
    if (!columnId) {
      const board = await this.prisma.board.findFirst({ 
        where: { projectId }, 
        include: { columns: { orderBy: { position: 'asc' } } } 
      });
      if (board && board.columns.length > 0) {
        columnId = board.columns[0].id;
      }
    }

    if (columnId) {
      const targetCol = await this.prisma.boardColumn.findUnique({ where: { id: Number(columnId) } });
      if (targetCol && this.isRestrictedColumn(targetCol)) {
        await this.assertCanCompleteOrArchive(
          companyId, reporterId, { projectId, assigneeId: data.assigneeId ? Number(data.assigneeId) : null }, role,
        );
      }
    }

    /**
     * A new task must belong to a phase (§8).
     *
     * Only when the company actually has phases to choose from. A company
     * that has retired all of them, or never had any, would otherwise lose
     * task creation entirely -- a rule about which phase work belongs to is
     * meaningless where there are no phases, and enforcing it there breaks
     * the board rather than organising it.
     *
     * New tasks only. Editing a task raised before phases existed does not
     * demand one: 1,400 of them have none, and refusing to save a title
     * change until somebody classifies the backlog is not a business rule,
     * it is a blockade.
     */
    if (!data.phaseId) {
      const phasesExist = await this.prisma.projectPhase.count({
        where: { companyId, isActive: true },
      });
      if (phasesExist > 0) {
        throw new BadRequestException('Choose the project phase this task belongs to.');
      }
    }

    // Breaking a task into sub-tasks is planning it, not doing it, so raising
    // a child under someone else's task is a management act.
    if (data.parentId) {
      const mayManage = await canManageTask(
        this.prisma as any, companyId, projectId, reporterId, role,
      );
      if (!mayManage) {
        throw new ForbiddenException(
          'Only the project manager can add a child task under an existing task.',
        );
      }
    }

    /**
     * A new task goes to the TOP of its column, not the bottom.
     *
     * The thing somebody just created is the thing they are looking for, and
     * on a column with forty cards the bottom is off screen. Done by taking
     * one BELOW the current minimum rather than renumbering every sibling:
     * position is only ever read as an ordering, so a negative is fine, and
     * shifting the whole column would be forty writes to place one card.
     */
    const firstIssue = await this.prisma.issue.findFirst({
      where: { columnId },
      orderBy: { position: 'asc' }
    });
    const position = firstIssue ? firstIssue.position - 1 : 0;

    /**
     * A task's number comes from the project's counter, not from counting its
     * rows, and the allocation and the write share one transaction.
     *
     * `${count + 1}` looked right until two creations happened in the same
     * second, or a task was deleted: concurrent callers collided on
     * @@unique([key, companyId]) and the second became a 500, and a deletion
     * shrank the count so the next task silently reused the deleted one's
     * number. issueSeq is a column, so incrementing it row-locks the project
     * and hands each creator a number that no other writer can also receive —
     * this method, the task form, a ticket conversion, a template and a
     * project copy all draw from the same counter, so none of them can collide.
     */
    // 12 Dec 2026 (point 3): the assignee's task hours can't pass their allocated hours.
    await assertWithinAllocation(this.prisma, {
      companyId, projectId, employeeIds: [data.assigneeId, ...((data.assigneeIds as any[]) || [])],
      hours: data.estimatedHours, actorRole: role, actorEmployeeId: reporterId, reason: data.overAllocationReason,
    });
    let locationAssignments: { employeeId: number; locationName: string }[] = [];
    const { issue, activity } = await this.prisma.$transaction(async (tx) => {
      const { issueSeq } = await tx.project.update({
        where: { id: projectId },
        data: { issueSeq: { increment: 1 } },
        select: { issueSeq: true },
      });
      const key = `${project.key}-${issueSeq}`;

      const created = await tx.issue.create({
        data: {
          key,
          title: data.title,
          description: data.description,
          type: data.type || 'TASK',
          priority: data.priority || 'MEDIUM',
          projectId,
          companyId,
          columnId,
          reporterId,
          assigneeId: data.assigneeId,
          position,
          dueDate: data.dueDate ? new Date(data.dueDate) : null,
          startDate: data.startDate ? new Date(data.startDate) : null,
          parentId: data.parentId ? Number(data.parentId) : null,
          // §15: optional at creation — a task often exists before anyone
          // decides which milestone it belongs to.
          milestoneId: await this.resolveMilestoneId(companyId, projectId, data.milestoneId),
          // §8: the delivery phase. Optional at creation for the same reason as
          // the milestone above, and because every task predating phases has
          // none -- requiring one here would refuse the board's quick-add.
          phaseId: await this.resolvePhaseId(companyId, data.phaseId),
          /// The hours the task is assigned (§3).
          ///
          /// Accepted here as well as on update: the board's create form has
          /// collected Estimated Hours all along and this method silently
          /// dropped it, so a task created with "4h" typed into it came out
          /// unestimated -- and an unestimated task is unbounded, meaning the
          /// hours ceiling never applied to anything created from the board.
          estimatedHours: data.estimatedHours != null && data.estimatedHours !== ''
            ? Number(data.estimatedHours)
            : null,
          prerequisites: data.prerequisites ? String(data.prerequisites).trim() : null,
          smeId: data.smeId ? Number(data.smeId) : null,
          // §PB8. Null when nobody needs to approve it, which is most tasks and
          // every task that predates this — null is what the rest of the code
          // reads as "act on it freely".
          approvalState: approvalNeeded ? APPROVAL_STATE.PENDING_TECHNICAL : null,
          approvalRequestedById: approvalNeeded ? reporterId : null,
        },
      });

      const createdActivity = await tx.issueActivity.create({
        data: { action: 'CREATED', issueId: created.id, actorId: reporterId },
        include: {
          actor: { select: { id: true, firstName: true, lastName: true, avatarUrl: true } }
        }
      });

      // Where the task is carried out, when the board's create form chose any.
      // Optional here: quick-add, subtasks and imports raise tasks without.
      // `locations` carries each location's own status, dates and people from
      // the create form; plain `locationIds` takes the defaults.
      if (this.taskLocations && Array.isArray(data.locations) && data.locations.length) {
        const { locationIds, details } = await this.taskLocations.parseDrafts(tx, companyId, data.locations);
        const made = await this.taskLocations.attachLocations(tx, {
          companyId, issueId: created.id, actorId: reporterId, locationIds, details,
        });
        locationAssignments = made.assigned;
      } else if (this.taskLocations && Array.isArray(data.locationIds) && data.locationIds.length) {
        await this.taskLocations.attachLocations(tx, {
          companyId, issueId: created.id, actorId: reporterId, locationIds: data.locationIds,
        });
      }

      return { issue: created, activity: createdActivity };
    });

    this.tasksGateway.emitIssueUpdated(issue.id, projectId, issue);
    this.tasksGateway.emitActivityAdded(issue.id, activity);
    if (locationAssignments.length && this.taskLocations) {
      await this.taskLocations.notifyAssignedFor(issue, locationAssignments, reporterId);
      await this.taskLocations.syncParent(issue.id, reporterId);
    }

    return issue;
  }

  /**
   * Delete a task outright (§PB4). Super Admin only.
   *
   * The board archives rather than deletes, deliberately — work that happened
   * is a record of what happened. This is the one way to actually remove a
   * task, so it is the company owner's alone.
   *
   * Refused once time has been logged against it. IssueTimeLog cascades on
   * delete and the timesheet service reads those rows directly, so deleting
   * such a task does not merely lose the task: it silently rewrites weeks that
   * people have already submitted, and were possibly paid or billed against.
   * Archiving takes the task off the board and leaves the record intact, which
   * is what somebody reaching for delete almost always actually wants.
   *
   * Sub-tasks are not deleted with it — Issue.parentId is SetNull, so they
   * survive as top-level tasks rather than disappearing with their parent.
   */
  async deleteIssue(
    companyId: number, projectId: number, issueId: number, role?: string,
  ) {
    if (!isSuperAdmin(role)) {
      throw new ForbiddenException('Only a Super Admin can delete a task.');
    }

    const issue = await this.prisma.issue.findFirst({
      where: { id: issueId, projectId, companyId },
      select: { id: true, key: true, title: true, _count: { select: { timeLogs: true } } },
    });
    if (!issue) throw new NotFoundException('Task not found');

    if (issue._count.timeLogs > 0) {
      throw new BadRequestException(
        `${issue.key} has ${issue._count.timeLogs} time log(s) against it. `
        + 'Deleting it would remove those hours from timesheets that have already '
        + 'been submitted. Archive the task instead.',
      );
    }

    await this.prisma.issue.delete({ where: { id: issue.id } });
    this.tasksGateway.emitIssueUpdated(issue.id, projectId, { id: issue.id, deleted: true });

    return { deleted: true, key: issue.key, title: issue.title };
  }

  /**
   * Working on a task -- timer, time logs, checklists, attachments, members,
   * moving or editing it -- is for the people on it. Owner, project manager
   * and admins may work on any task. Everyone else, a technical architect
   * included, only on tasks they are assigned to or a member of. Comments
   * stay open to anyone who can see the task (decided 26 Nov 2026).
   */
  async assertWorksOnTask(
    companyId: number, projectId: number, issueId: number,
    employeeId: number | null, userId: number, role?: string,
  ): Promise<void> {
    const actor = employeeId ?? (await this.resolveEmployeeId(companyId, userId).catch(() => null));
    const viewer = await resolveProjectViewer(this.prisma as any, companyId, projectId, actor, role);
    if (mayChangeAnyTask(viewer)) return;
    const issue = await this.prisma.issue.findFirst({
      where: { id: issueId, companyId, projectId },
      select: { assigneeId: true },
    });
    if (!issue) throw new NotFoundException('Issue not found');
    if (actor != null && issue.assigneeId === actor) return;
    const member = actor != null && await this.prisma.issueMember.findUnique({
      where: { issueId_employeeId: { issueId, employeeId: actor } },
      select: { issueId: true },
    });
    if (member) return;
    throw new ForbiddenException('This task is not assigned to you, so you can only view it.');
  }

  /**
   * Anyone assigned to a card (including a task member) may move it through
   * the ordinary workflow stages. Project leadership may move any card;
   * final Done/Cancelled states are separately guarded below.
   */
  private async assertDeliveryLeadMayMove(
    companyId: number, projectId: number, employeeId: number, issue: any, data: any, role?: string,
  ): Promise<void> {
    if (data.columnId === undefined && data.status === undefined && data.position === undefined) return;
    const viewer = await resolveProjectViewer(this.prisma as any, companyId, projectId, employeeId, role);
    if (mayChangeAnyTask(viewer)) return;
    if (issue.assigneeId === employeeId) return;
    const isTaskMember = !!(await this.prisma.issueMember.findUnique({
      where: { issueId_employeeId: { issueId: issue.id, employeeId } },
      select: { issueId: true },
    }));
    if (isTaskMember) return;
    throw new ForbiddenException('You can move only tasks assigned to you.');
  }

  async getIssues(
    companyId: number, projectId: number,
    employeeId: number | null = null, companyRole?: string,
  ) {
    const viewer = await resolveProjectViewer(
      this.prisma as any, companyId, projectId, employeeId, companyRole,
    );
    const visible = taskVisibilityFilter(viewer);

    const issues = await this.prisma.issue.findMany({
      where: {
        projectId,
        companyId,
        // AND, not a spread: several callers of this shape carry an OR of
        // their own, and spreading would silently replace it.
        ...(visible ? { AND: [visible] } : {}),
      },
      include: {
        assignee: { select: { id: true, firstName: true, lastName: true, avatarUrl: true } },
        reporter: { select: { id: true, firstName: true, lastName: true, avatarUrl: true } },
        sme: { select: { id: true, firstName: true, lastName: true, avatarUrl: true } },
        labels: { include: { label: true } },
        members: { include: { employee: { select: { id: true, firstName: true, lastName: true, avatarUrl: true, user: { select: { email: true } }, designation: { select: { name: true } } } } } },
        attachments: { include: { uploader: { select: { id: true, firstName: true, lastName: true } } }, orderBy: { createdAt: 'desc' } },
        parent: { select: { id: true, key: true, title: true, type: true, status: true } },
        children: { select: { id: true, key: true, title: true, type: true, status: true, priority: true, assignee: { select: { avatarUrl: true } } }, orderBy: { position: 'asc' } },
        timeLogs: { select: { id: true, durationMin: true, startedAt: true, endedAt: true } },
        // §15: so the card and the task modal can show and change it.
        milestone: { select: { id: true, name: true, status: true } },
        // §8: so the card, the modal and the phase filter can all read it.
        phase: { select: { id: true, name: true, isActive: true } },
        // §6: where the task came from. A task converted from a ticket should
        // be identifiable without opening it -- the relation has existed since
        // tickets shipped, it was simply never selected.
        projectTicket: {
          select: {
            id: true, ticketNumber: true, title: true, status: true,
            raisedBy: { select: { id: true, firstName: true, lastName: true } },
          },
        },
        // Location-wise execution: enough for the card's "8/17" pill and the
        // board's location filter. The detail comes from the locations route.
        locations: {
          where: { removedAt: null },
          select: {
            status: true, dueDate: true, locationId: true,
            location: { select: { name: true, parentId: true, parent: { select: { name: true } } } },
            assignees: { select: { employeeId: true } },
          },
        },
        // attachments: the proof files, so cards can show evidence was given.
        _count: { select: { comments: true, attachments: true } }
      },
      orderBy: { position: 'asc' }
    });

    const employees = await this.prisma.employee.findMany({
      where: { companyId },
      select: { id: true, managerId: true }
    });
    const managerById = new Map<number, number | null>(employees.map(e => [e.id, e.managerId]));

    const chainFor = (empId: number | null): number[] => {
      if (!empId) return [];
      const chain: number[] = [];
      const visited = new Set<number>();
      let current: number | null = empId;
      while (current != null && !visited.has(current)) {
        visited.add(current);
        current = managerById.get(current) ?? null;
        if (current != null) chain.push(current);
      }
      return chain;
    };

    return issues.map(issue => ({
      ...issue,
      locationProgress: (() => {
        // Employees count only their own locations, as the panel shows them.
        const seesAll = !LOCATION_TRACKING_ENABLED || seesEveryTask(viewer) || (employeeId != null && issue.reporterId === employeeId);
        const locs = issue.locations ?? [];
        const mine = seesAll ? locs : locs.filter((l: any) => isOwnLocation(l, {
          assigneeId: issue.assigneeId, members: issue.members as any,
        }, employeeId));
        return mine.length ? locationProgress(mine) : null;
      })(),
      assigneeApproverIds: chainFor(issue.assigneeId)
    }));
  }

  private async getAssigneeUpperHierarchy(companyId: number, assigneeId: number): Promise<number[]> {
    const chain: number[] = [];
    const visited = new Set<number>();
    let current: number | null = assigneeId;
    while (current != null && !visited.has(current)) {
      visited.add(current);
      const emp = await this.prisma.employee.findUnique({
        where: { id: current },
        select: { id: true, managerId: true },
      });
      if (!emp || emp.managerId == null) break;
      chain.push(emp.managerId);
      current = emp.managerId;
    }
    return chain;
  }

  private async getDescendantAndAncestorUserIds(companyId: number, employeeId: number): Promise<number[]> {
    const userIds: number[] = [];
    const visited = new Set<number>();

    // Walk UP the manager chain (ancestors)
    let current: number | null = employeeId;
    while (current != null && !visited.has(current)) {
      visited.add(current);
      const emp = await this.prisma.employee.findUnique({
        where: { id: current },
        select: { managerId: true, userId: true },
      });
      if (!emp) break;
      if (emp.userId) userIds.push(emp.userId);
      current = emp.managerId;
    }

    return userIds;
  }

  /**
   * The column a completed task belongs in.
   *
   * Two seeded columns carry type DONE -- "Done" at position 3 and "Archived"
   * at position 4 -- so `columns.find(c => c.type === 'DONE')` returns whichever
   * the array happens to yield first. That is how 1,046 finished tasks came to
   * be filed as Archived. Lowest position wins, and a column named Archived is
   * never chosen: finishing a task is not archiving it.
   */
  private doneColumn(columns: any[]): any | undefined {
    return (columns || [])
      .filter((c) => c.type === 'DONE' && !/archiv/i.test(c.name || ''))
      .sort((a, b) => (a.position ?? 0) - (b.position ?? 0))[0];
  }

  private isRestrictedColumn(col: any): boolean {
    if (col.type === 'DONE') return true;
    const n = col.name.toLowerCase();
    return n.includes('done') || n.includes('complete') || n.includes('archive');
  }

  /**
   * A task carried out at several locations is done when they all are. Moving
   * it to Done by hand while some are open is refused, unless an administrator
   * says so explicitly — and that override is written to the task's history.
   * Tasks without locations are untouched.
   */
  private async assertLocationsAllowDone(
    companyId: number, actorEmployeeId: number, issue: any, targetStatus: string | undefined, data: any, role?: string,
  ) {
    if (!LOCATION_TRACKING_ENABLED) return;
    if (targetStatus !== 'DONE' || issue.status === 'DONE') return;
    const rows = await this.prisma.issueLocation.findMany({
      where: { issueId: issue.id, companyId, removedAt: null },
      select: { status: true },
    });
    const open = rows.filter((r) => r.status !== 'COMPLETED').length;
    if (!open) return;
    if (isCompanyAdmin(role) && data.overrideOpenLocations === true) {
      await this.prisma.issueActivity.create({
        data: {
          action: 'LOCATION_OVERRIDE', issueId: issue.id, actorId: actorEmployeeId,
          field: 'locations', newValue: `${rows.length - open}/${rows.length} completed`,
        },
      });
      return;
    }
    throw new BadRequestException({
      statusCode: 400,
      code: 'OPEN_LOCATIONS',
      open,
      total: rows.length,
      canOverride: isCompanyAdmin(role),
      message: `${open} of ${rows.length} locations are still open. `
        + (isCompanyAdmin(role)
          ? 'Confirm to mark the task done anyway.'
          : 'The task moves to Done by itself once every location is completed.'),
    });
  }

  private async assertCanCompleteOrArchive(
    companyId: number,
    actorEmployeeId: number,
    issue: any,
    role?: string,
  ) {
    // Administrators, as everywhere else in this service. Without this an admin
    // could not close a task unless they happened to own the project, be a PM
    // on it, or sit above the assignee — and for a task in the General project,
    // which has no owner and no project managers by construction, the only gate
    // left was the assignee's manager chain. An administrator with nobody
    // reporting to them could not close a general task at all.
    if (role === 'SUPERADMIN') return;
    // 4 Dec 2026: a task assigned to a Project Manager is closed only by the
    // project Owner (or a Super Admin, above) — never by another PM.
    if (issue.projectId && issue.assigneeId) {
      const assigneeIsPm = await this.prisma.projectMember.findFirst({
        where: { projectId: issue.projectId, employeeId: issue.assigneeId, role: 'PROJECT_MANAGER' },
        select: { id: true },
      });
      if (assigneeIsPm) {
        const proj = await this.prisma.project.findUnique({ where: { id: issue.projectId }, select: { leadId: true } });
        if (proj?.leadId === actorEmployeeId) return;
        throw new ForbiddenException('This task is assigned to a Project Manager, so only the project owner or a Super Admin can complete or cancel it.');
      }
    }
    const projectManager = issue.projectId
      ? await this.prisma.projectMember.findFirst({
          where: { projectId: issue.projectId, employeeId: actorEmployeeId, role: 'PROJECT_MANAGER' },
          select: { id: true },
        })
      : null;
    if (projectManager) return;
    throw new ForbiddenException('Only a Project Manager or Super Admin can move a task to Completed or Cancelled.');

    const project = issue.projectId
      ? await this.prisma.project.findUnique({ where: { id: issue.projectId }, select: { leadId: true, isSystem: true, name: true } })
      : null;

    // The project Owner can always move a task to Done/Archive.
    // A project owner still follows the assignee's reporting hierarchy.

    // A task assigned to a Project Manager can only be advanced by the Owner — blocks
    // other PMs and the assignee's manager-hierarchy too.
    if (false && issue.assigneeId && issue.projectId) {
      const assigneeIsPM = await this.prisma.projectMember.findFirst({
        where: { projectId: issue.projectId, employeeId: issue.assigneeId, role: 'PROJECT_MANAGER' }
      });
      if (assigneeIsPM) {
        throw new ForbiddenException(
          'This task is assigned to a Project Manager, so only the project owner (or an administrator) can move it to Done or Archived.',
        );
      }
    }

    if (issue.projectId) {
      const pm = await this.prisma.projectMember.findFirst({
        where: { projectId: issue.projectId, employeeId: actorEmployeeId, role: 'PROJECT_MANAGER' }
      });
      if (false && pm) return;
    }

    if (!issue.assigneeId) {
      throw new ForbiddenException('Assign this task before moving it to Done or Completed.');
      const subordinateCount = await this.prisma.employee.count({
        where: { companyId, managerId: actorEmployeeId }
      });
      if (subordinateCount === 0) {
        throw new ForbiddenException(
          'This task is unassigned, and only someone who manages people — or the project owner, a project manager, or an administrator — can move it to Done or archive it. Assign it to someone first.',
        );
      }
      return;
    }

    if (actorEmployeeId === issue.assigneeId) {
      throw new ForbiddenException(
        'You cannot sign off your own task. Ask your manager, the project owner or an administrator to move it to Done.',
      );
    }

    const hierarchy = await this.getAssigneeUpperHierarchy(companyId, issue.assigneeId);
    if (!hierarchy.includes(actorEmployeeId)) {
      // Name the person. "The assignee's manager" sends someone hunting through
      // the org chart for who that is; the task says who it belongs to.
      const assignee = await this.prisma.employee.findUnique({
        where: { id: issue.assigneeId },
        select: { firstName: true, lastName: true },
      });
      const who = `${assignee?.firstName ?? ''} ${assignee?.lastName ?? ''}`.trim();
      throw new ForbiddenException(
        `This task belongs to ${who || 'someone else'}. Only their manager, the project owner${project?.isSystem ? '' : ' or a project manager on this board'}, or an administrator can move it to Done or archive it.`,
      );
    }
  }

  /**
   * Rule on a task waiting for approval (§PB8).
   *
   * The technical architect passes it to an administrator; an administrator
   * settles it outright from either step. Who may do what, and what their
   * approval means in the state the task is in, is two-step-approval.ts — this
   * method only records the answer.
   */
  /**
   * Edit & approve for a task waiting on approval. Administrators only — a
   * technical reviewer's approval passes the task on, so their edit would be
   * approving their own change. Edits only land when the approval is final.
   */
  private approvalEdits(
    issue: { title: string; priority: string; startDate: Date | null; dueDate: Date | null; estimatedHours: number | null },
    edits: { title?: string; priority?: string; startDate?: string | null; dueDate?: string | null; estimatedHours?: number | null } | undefined,
    role?: string,
  ) {
    if (!edits || !Object.keys(edits).length) return { data: {}, changes: {} };
    if (!isCompanyAdmin(role)) {
      throw new ForbiddenException('Only an administrator can change a task while approving it.');
    }
    const next: Record<string, any> = {};
    if (edits.title !== undefined) {
      next.title = String(edits.title).trim();
      if (!next.title) throw new BadRequestException('The task title cannot be empty.');
    }
    if (edits.priority !== undefined) {
      if (!['CRITICAL', 'HIGH', 'MEDIUM', 'LOW'].includes(String(edits.priority))) {
        throw new BadRequestException('Priority must be CRITICAL, HIGH, MEDIUM or LOW.');
      }
      next.priority = edits.priority;
    }
    for (const k of ['startDate', 'dueDate'] as const) {
      if (edits[k] === undefined) continue;
      if (!edits[k]) { next[k] = null; continue; }
      const d = new Date(edits[k] as string);
      if (isNaN(d.getTime())) throw new BadRequestException(`${k} is not a valid date.`);
      next[k] = d;
    }
    const start = next.startDate !== undefined ? next.startDate : issue.startDate;
    const due = next.dueDate !== undefined ? next.dueDate : issue.dueDate;
    if (start && due && due < start) throw new BadRequestException('The due date cannot be before the start date.');
    if (edits.estimatedHours !== undefined) {
      const h = edits.estimatedHours == null ? null : Number(edits.estimatedHours);
      if (h != null && (!Number.isFinite(h) || h <= 0)) {
        throw new BadRequestException('The estimate must be a positive number of hours.');
      }
      next.estimatedHours = h;
    }
    const changes = diffFields(issue, next);
    return {
      data: Object.fromEntries(Object.keys(changes).map((k) => [k, next[k]])),
      changes,
    };
  }

  async reviewIssueApproval(
    companyId: number, projectId: number, issueId: number,
    data: {
      action: 'APPROVE' | 'REJECT'; reason?: string;
      /** Edit & approve (administrators only): the task as it should be approved. */
      edits?: { title?: string; priority?: string; startDate?: string | null; dueDate?: string | null; estimatedHours?: number | null };
      editReason?: string;
    },
    actorEmployeeId: number | null, role?: string,
  ) {
    const issue = await this.prisma.issue.findFirst({
      where: { id: issueId, companyId, projectId },
      select: {
        id: true, key: true, title: true, approvalState: true,
        approvalRequestedById: true,
        priority: true, startDate: true, dueDate: true, estimatedHours: true,
      },
    });
    if (!issue) throw new NotFoundException('Task not found');

    const viewer = await resolveProjectViewer(
      this.prisma as any, companyId, projectId, actorEmployeeId, role,
    );
    const decision = decideApproval(issue.approvalState, viewer);
    if (!decision.allowed) throw new ForbiddenException(decision.reason);

    const rejecting = data.action === 'REJECT';
    const reason = data.reason?.trim() || '';
    // A refusal has to say why. An approval need not: "yes, build it" adds
    // nothing, whereas a refusal the manager cannot read is a decision they
    // have no way to answer.
    if (rejecting && !reason) {
      throw new BadRequestException('Say why this task is being rejected.');
    }

    const edits = this.approvalEdits(issue, rejecting ? undefined : data.edits, role);
    requireEditReason(edits.changes, data.editReason);
    if (Object.keys(edits.changes).length && decision.step !== 'ADMIN') {
      throw new BadRequestException('Changes can only be made with the final, administrator approval.');
    }

    const now = new Date();
    const updated = await this.prisma.issue.update({
      where: { id: issueId },
      data: rejecting
        ? {
            approvalState: APPROVAL_STATE.REJECTED,
            approvalRejectionReason: reason,
            // Deliberately NOT archived. A rejection is "fix this and come
            // back", so the task stays on the board where the manager can read
            // the reason, change it and resubmit. Archiving turned every
            // refusal into a dead end and made the reason something nobody
            // would ever go and find. Archiving is now its own action, for the
            // tasks that genuinely should not come back.
            ...(decision.step === 'ADMIN'
              ? { adminApprovedById: actorEmployeeId, adminApprovedAt: now }
              : { technicalApprovedById: actorEmployeeId, technicalApprovedAt: now }),
          }
        : decision.step === 'TECHNICAL'
          ? {
              approvalState: decision.next,
              technicalApprovedById: actorEmployeeId,
              technicalApprovedAt: now,
            }
          : {
              ...edits.data,
              approvalState: APPROVAL_STATE.APPROVED,
              adminApprovedById: actorEmployeeId,
              adminApprovedAt: now,
              // The bypass settles the technical step as well; recording who
              // did it keeps the trail honest about which step was skipped.
              ...(issue.approvalState === APPROVAL_STATE.PENDING_TECHNICAL
                ? { technicalApprovedById: null, technicalApprovedAt: null }
                : {}),
            },
    });

    await this.prisma.issueActivity.create({
      data: {
        action: rejecting ? 'APPROVAL_REJECTED' : 'APPROVAL_GRANTED',
        issueId,
        actorId: actorEmployeeId as number,
      },
    });
    const editNote = Object.keys(edits.changes).length
      ? ` Approved with changes (${describeChanges(edits.changes, ISSUE_EDIT_LABELS)}): ${data.editReason!.trim()}.`
      : '';
    if (editNote) {
      for (const [field, c] of Object.entries(edits.changes)) {
        await this.prisma.issueActivity.create({
          data: {
            action: 'APPROVAL_EDITED', issueId, field,
            oldValue: c.from == null ? null : String(c.from instanceof Date ? c.from.toISOString() : c.from),
            newValue: c.to == null ? null : String(c.to instanceof Date ? c.to.toISOString() : c.to),
            actorId: actorEmployeeId as number,
          },
        });
      }
      await recordApprovalEdit(this.prisma, {
        companyId, actorEmployeeId, entityType: 'Issue', entityId: issueId,
        changes: edits.changes, reason: data.editReason,
      });
    }

    if (issue.approvalRequestedById && issue.approvalRequestedById !== actorEmployeeId) {
      await this.notificationsService.notifyEmployees([issue.approvalRequestedById], {
        companyId,
        title: rejecting ? 'Task rejected' : 'Task approved',
        message: rejecting
          ? `${issue.key} "${issue.title}" needs changes: ${reason}. Edit it and send it back for approval.`
          : updated.approvalState === APPROVAL_STATE.APPROVED
            ? `${issue.key} "${issue.title}" is approved and ready to work on.${editNote}`
            : `${issue.key} "${issue.title}" passed technical review and is with an administrator.`,
        type: 'TASK',
        linkUrl: `/projects/${projectId}`,
      });
    }

    return updated;
  }

  /**
   * Send a rejected task back for approval, once it has been improved (§PB8).
   *
   * The manager who raised it, or anyone who may manage the project. Only from
   * REJECTED: a task that was never refused has nothing to resubmit, and one
   * already in a queue would jump its own place.
   *
   * It goes back to the start — the technical step — rather than to whoever
   * refused it. The thing being approved has changed, so the earlier technical
   * sign-off no longer describes it, and carrying it forward would let a task
   * reach an administrator on the strength of a review of something else.
   */
  async resubmitForApproval(
    companyId: number, projectId: number, issueId: number,
    actorEmployeeId: number | null, role?: string,
  ) {
    const issue = await this.prisma.issue.findFirst({
      where: { id: issueId, companyId, projectId },
      select: { id: true, key: true, title: true, approvalState: true, approvalRequestedById: true },
    });
    if (!issue) throw new NotFoundException('Task not found');
    if (issue.approvalState !== APPROVAL_STATE.REJECTED) {
      throw new BadRequestException('Only a rejected task can be sent back for approval.');
    }

    const viewer = await resolveProjectViewer(
      this.prisma as any, companyId, projectId, actorEmployeeId, role,
    );
    const isRaiser = issue.approvalRequestedById != null
      && issue.approvalRequestedById === actorEmployeeId;
    if (!isRaiser && !mayChangeAnyTask(viewer)) {
      throw new ForbiddenException('Only the person who raised this task, or a project manager, can send it back for approval.');
    }

    // The previous round's signatures are cleared with it. Leaving them would
    // show an approval of a task that no longer exists in that form.
    return this.prisma.issue.update({
      where: { id: issueId },
      data: {
        approvalState: APPROVAL_STATE.PENDING_TECHNICAL,
        approvalRejectionReason: null,
        technicalApprovedById: null,
        technicalApprovedAt: null,
        adminApprovedById: null,
        adminApprovedAt: null,
        isArchived: false,
      },
    });
  }

  /**
   * Archive a task outright instead of sending it back (§PB8).
   *
   * The third button. Rejecting says "fix this"; this says "this is not
   * happening". Kept separate so the destructive one has to be chosen
   * deliberately rather than being what rejection quietly did.
   */
  async archiveFromApproval(
    companyId: number, projectId: number, issueId: number,
    data: { reason?: string },
    actorEmployeeId: number | null, role?: string,
  ) {
    const issue = await this.prisma.issue.findFirst({
      where: { id: issueId, companyId, projectId },
      select: { id: true, key: true, title: true, approvalState: true, approvalRequestedById: true },
    });
    if (!issue) throw new NotFoundException('Task not found');

    const viewer = await resolveProjectViewer(
      this.prisma as any, companyId, projectId, actorEmployeeId, role,
    );
    // Whoever could have ruled on it can also close it down. A task already
    // settled is archived through the ordinary board action, not this one.
    if (!decideApproval(issue.approvalState, viewer).allowed) {
      throw new ForbiddenException('You are not able to rule on this task.');
    }

    const reason = data.reason?.trim() || '';
    if (!reason) throw new BadRequestException('Say why this task is being archived.');

    const updated = await this.prisma.issue.update({
      where: { id: issueId },
      data: {
        approvalState: APPROVAL_STATE.REJECTED,
        approvalRejectionReason: reason,
        isArchived: true,
        adminApprovedById: actorEmployeeId,
        adminApprovedAt: new Date(),
      },
    });

    if (issue.approvalRequestedById && issue.approvalRequestedById !== actorEmployeeId) {
      await this.notificationsService.notifyEmployees([issue.approvalRequestedById], {
        companyId,
        title: 'Task archived',
        message: `${issue.key} "${issue.title}" was archived rather than approved: ${reason}`,
        type: 'TASK',
        linkUrl: `/projects/${projectId}`,
      });
    }

    return updated;
  }

  /**
   * Copy a task, with a few things changed (§Tasks2).
   *
   * What comes across is the shape of the work — description, type, phase,
   * milestone, labels, and the checklist structure with nothing ticked. What
   * does not is anything that belonged to the original rather than to the
   * idea: comments, activity, logged time, attachments.
   *
   * And crucially, not the approval either. A copy raised by a project manager
   * goes through approval as a new task, because otherwise "duplicate" is the
   * documented way around it — copy an approved task, edit it into something
   * else, and it is live without anybody looking.
   */
  async duplicateIssue(
    companyId: number, projectId: number, issueId: number,
    overrides: {
      title?: string; assigneeIds?: number[]; startDate?: string | null;
      dueDate?: string | null; priority?: string; estimatedHours?: number | null;
      includeChecklists?: boolean;
    },
    reporterId: number, role?: string,
  ) {
    const source = await this.prisma.issue.findFirst({
      where: { id: issueId, companyId, projectId },
      include: {
        labels: { select: { labelId: true } },
        // Neither Checklist nor ChecklistItem carries a position column, so
        // creation order is the order — which is what the detail view shows.
        checklists: { include: { items: { orderBy: { id: 'asc' } } }, orderBy: { id: 'asc' } },
      },
    });
    if (!source) throw new NotFoundException('Task not found');

    const project = await this.prisma.project.findUnique({
      where: { id: projectId, companyId },
    });
    if (!project) throw new NotFoundException('Project not found');

    // The same gate as creating one from scratch — a copy is a new task.
    if (!(await canCreateTask(this.prisma as any, companyId, reporterId, role, project))) {
      throw new ForbiddenException('You do not have permission to create tasks in this project.');
    }

    const creator = await resolveProjectViewer(
      this.prisma as any, companyId, projectId, reporterId, role,
    );
    const approvalNeeded = needsApprovalOnCreate(creator);

    const title = overrides.title?.trim() || `Copy of ${source.title}`;

    return this.prisma.$transaction(async (tx) => {
      const { issueSeq } = await tx.project.update({
        where: { id: projectId },
        data: { issueSeq: { increment: 1 } },
        select: { issueSeq: true },
      });

      // Placed at the end of the source's column rather than beside it: a copy
      // appearing on top of the original is the easiest way to act on the
      // wrong one.
      const last = await tx.issue.findFirst({
        where: { projectId, columnId: source.columnId },
        orderBy: { position: 'desc' },
        select: { position: true },
      });

      const created = await tx.issue.create({
        data: {
          key: `${project.key}-${issueSeq}`,
          title,
          description: source.description,
          type: source.type,
          priority: overrides.priority ?? source.priority,
          status: 'TODO',
          projectId,
          companyId,
          columnId: source.columnId,
          reporterId,
          position: last ? last.position + 1 : 0,
          phaseId: source.phaseId,
          milestoneId: source.milestoneId,
          taskTypeId: source.taskTypeId,
          startDate: overrides.startDate ? new Date(overrides.startDate) : null,
          dueDate: overrides.dueDate ? new Date(overrides.dueDate) : null,
          estimatedHours: overrides.estimatedHours != null
            ? Number(overrides.estimatedHours)
            : source.estimatedHours,
          approvalState: approvalNeeded ? APPROVAL_STATE.PENDING_TECHNICAL : null,
          approvalRequestedById: approvalNeeded ? reporterId : null,
        },
      });

      if (source.labels.length) {
        await tx.issueLabel.createMany({
          data: source.labels.map((l) => ({ issueId: created.id, labelId: l.labelId })),
          skipDuplicates: true,
        });
      }

      const members = overrides.assigneeIds ?? [];
      if (members.length) {
        await tx.issueMember.createMany({
          data: members.map((employeeId) => ({ issueId: created.id, employeeId })),
          skipDuplicates: true,
        });
      }

      // Structure, not state: the list of things to do comes across, none of
      // them ticked. A copy that arrives half complete is a copy of somebody
      // else's progress.
      if (overrides.includeChecklists !== false && source.checklists.length) {
        for (const list of source.checklists) {
          const copy = await tx.checklist.create({
            data: { issueId: created.id, title: list.title },
          });
          if (list.items.length) {
            await tx.checklistItem.createMany({
              data: list.items.map((item) => ({
                checklistId: copy.id,
                title: item.title,
                // Structure, not state — see above.
                isCompleted: false,
              })),
            });
          }
        }
      }

      await tx.issueActivity.create({
        data: { action: 'CREATED', issueId: created.id, actorId: reporterId },
      });

      return created;
    });
  }

  /** What is waiting on this person, across the company. */
  async getPendingApprovals(companyId: number, actorEmployeeId: number | null, role?: string) {
    const issues = await this.prisma.issue.findMany({
      where: {
        companyId,
        approvalState: {
          in: [APPROVAL_STATE.PENDING_TECHNICAL, APPROVAL_STATE.PENDING_ADMIN],
        },
      },
      include: {
        project: { select: { id: true, name: true, key: true } },
        approvalRequestedBy: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            avatarUrl: true,
            user: { select: { email: true } },
            designation: { select: { name: true } },
            department: { select: { name: true } },
          },
        },
        assignee: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            avatarUrl: true,
            user: { select: { email: true } },
            designation: { select: { name: true } },
            department: { select: { name: true } },
          },
        },
        members: {
          include: {
            employee: {
              select: {
                id: true,
                firstName: true,
                lastName: true,
                avatarUrl: true,
                user: { select: { email: true } },
                designation: { select: { name: true } },
              },
            },
          },
        },
        attachments: true,
        checklists: {
          include: { items: true },
        },
        phase: { select: { id: true, name: true } },
        milestone: { select: { id: true, name: true } },
        column: { select: { id: true, name: true } },
        sme: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            avatarUrl: true,
            designation: { select: { name: true } },
          },
        },
        children: { select: { id: true, key: true, title: true, status: true } },
      },
      // Newest first: what has just come in is what an approver is looking for.
      orderBy: { createdAt: 'desc' },
    });

    // Filtered in code rather than SQL: whether somebody may rule on a task
    // depends on their role ON THAT PROJECT, which is a per-project lookup.
    // One viewer lookup per PROJECT, all at once (13 Nov 2026). It used to run
    // one after another per task: 27 tasks = 27+ sequential round-trips.
    const projectIds = Array.from(new Set(issues.map(i => i.projectId)));
    const viewers = new Map(await Promise.all(projectIds.map(async pid => [
      pid,
      await resolveProjectViewer(this.prisma as any, companyId, pid, actorEmployeeId, role),
    ] as const)));
    return issues.filter(issue => decideApproval(issue.approvalState, viewers.get(issue.projectId) as any).allowed);
  }

  /**
   * A task still going through approval is inert (§PB8).
   *
   * The board shows it so the manager can see their own request, but it is not
   * work yet: nobody moves it, assigns it, logs time against it or archives
   * it. Enforced here rather than only in the UI, because a locked card that
   * unlocks by calling the endpoint directly is decoration, and because time
   * logged against a task that is later rejected is time nobody can account
   * for.
   *
   * Approving and rejecting go through their own path and deliberately do not
   * call this.
   */
  private async assertNotAwaitingApproval(
    issueId: number,
    what: string,
    /** Super Admin and the project's PMs may still edit a pending task (decided 5 Dec 2026); it stays pending. */
    manager?: { companyId: number; projectId: number; employeeId?: number; role?: string },
  ) {
    const issue = await this.prisma.issue.findUnique({
      where: { id: issueId },
      select: { approvalState: true },
    });
    if (issue && isAwaitingApproval(issue.approvalState)) {
      if (manager && (manager.role === 'SUPERADMIN'
          || (manager.employeeId !== undefined
            && await this.mayManageTask(manager.companyId, manager.projectId, manager.employeeId, manager.role)))) {
        return;
      }
      throw new ForbiddenException(
        `This task is waiting for approval, so it cannot be ${what} yet.`,
      );
    }
  }

  async updateIssue(companyId: number, employeeId: number, projectId: number, issueId: number, data: any, role?: string) {
    const oldIssue = await this.prisma.issue.findUnique({ where: { id: issueId, companyId, projectId } });
    if (!oldIssue) throw new NotFoundException('Issue not found');

    await this.assertNotAwaitingApproval(issueId, 'changed', { companyId, projectId, employeeId, role });
    await this.assertWorksOnTask(companyId, projectId, issueId, employeeId, employeeId, role);
    await this.assertDeliveryLeadMayMove(companyId, projectId, employeeId, oldIssue, data, role);


    /**
     * Fields only management may change.
     *
     * Deliberately a list of what is CLOSED rather than what is open: a field
     * added later should need a decision to become editable by everyone, not
     * become editable by everyone through being forgotten.
     *
     * status, columnId and position stay open -- moving your own card across
     * the board is the work, not a decision about it.
     */
    const MANAGED_FIELDS: { key: string; label: string }[] = [
      { key: 'title', label: 'the title' },
      { key: 'description', label: 'the description' },
      { key: 'priority', label: 'the priority' },
      { key: 'dueDate', label: 'the due date' },
      { key: 'startDate', label: 'the start date' },
      { key: 'dueReminder', label: 'the reminder' },
      { key: 'recurring', label: 'the recurrence' },
      { key: 'milestoneId', label: 'the milestone' },
      { key: 'phaseId', label: 'the phase' },
      { key: 'assigneeId', label: 'who the task is assigned to' },
      { key: 'parentId', label: 'the parent task' },
      { key: 'isArchived', label: 'whether the task is archived' },
    ];

    const attempted = MANAGED_FIELDS.filter(
      (f) => data[f.key] !== undefined && !sameValue(data[f.key], (oldIssue as any)[f.key]),
    );

    if (attempted.length) {
      if (!(await this.mayManageTask(companyId, projectId, employeeId, role))) {
        throw new ForbiddenException(
          `Only the project manager can change ${attempted[0].label} on a task.`,
        );
      }
    }

    /**
     * Changing the assigned hours is a management act, not an edit (§3).
     *
     * The ceiling only means anything if the person it constrains cannot lift
     * it. An employee who can retype ESTIMATED from 2 to 40 never needs to
     * request additional task hours at all, and the whole approval flow becomes
     * decoration -- so this is refused for anyone but the people who assign
     * the work and rule on those requests.
     *
     * Checked here rather than only in the UI because hiding the input stops
     * the form, not the endpoint.
     */
    if (data.estimatedHours !== undefined
        && Number(data.estimatedHours ?? 0) !== Number(oldIssue.estimatedHours ?? 0)) {
      if (!(await this.mayManageTask(companyId, projectId, employeeId, role))) {
        throw new ForbiddenException(
          'Only the project manager can change the hours assigned to a task. ' +
          'Raise an additional task hours request instead.',
        );
      }
    }

    const prevStatus = oldIssue.status;

    const updateData: any = {};
    if (data.title !== undefined) updateData.title = data.title;
    if (data.description !== undefined) updateData.description = data.description;
    if (data.type !== undefined) updateData.type = data.type;
    if (data.status !== undefined) updateData.status = data.status;
    if (data.priority !== undefined) updateData.priority = data.priority;
    // §15: the milestone this task delivers. Validated against the project so
    // a task cannot be attached to another project's milestone.
    if (data.milestoneId !== undefined) {
      updateData.milestoneId = await this.resolveMilestoneId(companyId, projectId, data.milestoneId);
    }
    // §8: the delivery phase, validated against the company's own list.
    if (data.phaseId !== undefined) {
      updateData.phaseId = await this.resolvePhaseId(companyId, data.phaseId);
    }
    let isRestrictedTarget = data.status === 'DONE';
    // Cancelling skips the one-column rule (a task in progress must be
    // cancellable without first being marked done), but only people who
    // could close the task may do it.
    let isCancelTarget = data.status === 'CANCELLED';

    if (data.columnId !== undefined) {
      updateData.columnId = Number(data.columnId);
      const targetCol = await this.prisma.boardColumn.findUnique({ where: { id: updateData.columnId } });
      if (targetCol) {
        if (this.isRestrictedColumn(targetCol)) {
          isRestrictedTarget = true;
        }
        if (targetCol.type === 'CANCELLED' || targetCol.name.toLowerCase().includes('cancel')) {
          isCancelTarget = true;
        }
        // The task modal is an explicit workflow chooser. An assignee may
        // select any ordinary stage (To Do, In Progress or In Review), rather
        // than being blocked because a board was visually rearranged. The
        // permission checks above and the Done/Cancelled checks below still
        // protect every move.
        // A board column is the workflow state. Always derive the stored
        // status from it on a card move, rather than trusting a stale status
        // sent by a client or relying only on a column's display name.
        const columnStatuses: Record<string, string> = {
          TODO: 'TODO', IN_PROGRESS: 'IN_PROGRESS', REVIEW: 'IN_REVIEW',
          DONE: 'DONE', CANCELLED: 'CANCELLED',
        };
        const typedStatus = columnStatuses[String(targetCol.type ?? '').toUpperCase()];
        const colName = targetCol.name.toLowerCase();
        const namedStatus = colName.includes('done') || colName.includes('complete') ? 'DONE'
          : targetCol.type === 'CANCELLED' || colName.includes('cancel') ? 'CANCELLED'
          : colName.includes('progress') || colName.includes('doing') ? 'IN_PROGRESS'
          : colName.includes('review') ? 'IN_REVIEW'
          : colName.includes('to do') || colName.includes('todo') ? 'TODO'
          : undefined;
        updateData.status = typedStatus ?? namedStatus ?? updateData.status;
      }
    }

    // The Tasks register can change a status directly. Find the matching board
    // column as part of that same write so a status picked in the register and
    // a card's board placement can never drift apart.
    if (data.status !== undefined && data.columnId === undefined) {
      const status = String(data.status).toUpperCase();
      const columns = (await this.prisma.boardColumn.findMany({
        where: { board: { projectId }, isArchived: false },
        orderBy: { position: 'asc' },
        select: { id: true, type: true, name: true },
      })) ?? [];
      const target = columns.find((column) => {
        const type = String(column.type ?? '').toUpperCase();
        const name = String(column.name ?? '').toLowerCase();
        return (status === 'TODO' && (type === 'TODO' || name.includes('todo') || name.includes('to do')))
          || (status === 'IN_PROGRESS' && (type === 'IN_PROGRESS' || name.includes('progress') || name.includes('doing')))
          || (status === 'IN_REVIEW' && (type === 'REVIEW' || name.includes('review')))
          || (status === 'DONE' && (type === 'DONE' || name.includes('done') || name.includes('complete')))
          || (status === 'CANCELLED' && (type === 'CANCELLED' || name.includes('cancel')));
      });
      if (target) updateData.columnId = target.id;
    }

    // 4 Dec 2026: proof is required to send a task to In Review or Completed,
    // on the server too (the board's proof pop-up uploads it just before the
    // move). A file attached to this task in the last 2 hours counts.
    {
      const nextStatus = String(updateData.status ?? data.status ?? '').toUpperCase();
      if ((nextStatus === 'IN_REVIEW' || nextStatus === 'DONE') && oldIssue.status !== nextStatus) {
        const since = new Date(Date.now() - 2 * 60 * 60 * 1000);
        const proof = await this.prisma.issueAttachment.findFirst({
          where: { issueId, createdAt: { gte: since } },
          select: { id: true },
        });
        if (!proof) {
          throw new BadRequestException('Upload proof (at least one file) before moving this task to In Review or Completed.');
        }
      }
    }

    if (isCancelTarget && !isRestrictedTarget && oldIssue.status !== 'CANCELLED') {
      await this.assertCanCompleteOrArchive(companyId, employeeId, oldIssue, role);
    }

    if (isRestrictedTarget) {
      await this.assertCanCompleteOrArchive(companyId, employeeId, oldIssue, role);
      await this.assertLocationsAllowDone(companyId, employeeId, oldIssue, updateData.status ?? data.status, data, role);
      const isManager = await this.mayManageTask(companyId, projectId, employeeId, role);
      const isAssigned = oldIssue.assigneeId === employeeId
        || !!(await this.prisma.issueMember.findUnique({
          where: { issueId_employeeId: { issueId, employeeId } },
          select: { issueId: true },
        }));
      const completionRemark = String(data.completionRemark ?? '').trim();

      // The person doing the assigned work records what they completed. Project
      // owners, PMs and everyone else moving a card on the assignee's behalf
      // are intentionally not forced to invent that update.
      if (isAssigned && !isManager && !completionRemark) {
        throw new BadRequestException(
          'Add a completion remark before moving an assigned task to review or done.',
        );
      }
      // The one place a dependency is enforced rather than advised.
      //
      // Everywhere else an open blocker is a chip and a note, because a stale
      // blocker nobody closed must not be able to stop real work. Moving into
      // Review or Done is different: it is a claim that the task is finished,
      // and it demonstrably is not while something it waits on is still open.
      const openBlockers = await this.prisma.issueDependency.findMany({
        where: {
          issueId,
          companyId,
          type: 'BLOCKS',
          dependsOnIssue: { status: { notIn: ['DONE', 'CANCELLED'] } },
        },
        select: { dependsOnIssue: { select: { key: true, title: true } } },
      });
      if (openBlockers.length) {
        const list = openBlockers.map((b) => b.dependsOnIssue.key).join(', ');
        throw new BadRequestException(
          openBlockers.length === 1
            ? `This task is waiting on ${list}, which is not finished yet.`
            : `This task is waiting on ${list}, which are not finished yet.`,
        );
      }
    }
    if (data.assigneeId !== undefined) updateData.assigneeId = data.assigneeId ? Number(data.assigneeId) : null;
    if (data.parentId !== undefined) updateData.parentId = data.parentId ? Number(data.parentId) : null;
    if (data.position !== undefined) updateData.position = Number(data.position);
    if (data.startDate !== undefined) updateData.startDate = data.startDate ? new Date(data.startDate) : null;
    if (data.dueDate !== undefined) updateData.dueDate = data.dueDate ? new Date(data.dueDate) : null;
    if (data.recurring !== undefined) updateData.recurring = data.recurring;
    if (data.dueReminder !== undefined) updateData.dueReminder = data.dueReminder;
    if (data.estimatedHours !== undefined) updateData.estimatedHours = data.estimatedHours ? Number(data.estimatedHours) : null;
    // What must be in hand before starting (hardware, cable, access).
    if (data.prerequisites !== undefined) updateData.prerequisites = String(data.prerequisites ?? '').trim() || null;
    // SME / Govern: only the project's PM, technical architect or owner.
    if (data.smeId !== undefined) {
      const smeId = data.smeId ? Number(data.smeId) : null;
      if (smeId) {
        const proj = await this.prisma.project.findFirst({ where: { id: projectId, companyId }, select: { leadId: true } });
        const lead = proj?.leadId === smeId || !!(await this.prisma.projectMember.findFirst({
          where: { projectId, employeeId: smeId, role: { in: ['PROJECT_MANAGER', 'TECHNICAL_ARCHITECT'] } },
        }));
        if (!lead) throw new BadRequestException("The SME must be this project's PM or Technical Architect.");
      }
      updateData.smeId = smeId;
    }

    // When the task actually finished. Set here rather than at each of the
    // places that can move a task — a status typed in, a card dragged onto a
    // Done column — because they all converge on updateData.status, and a rule
    // applied at three call sites is a rule that will be applied at two.
    //
    // Cleared on reopen: "has a completedAt" and "is done" have to stay the
    // same statement, or a reopened task keeps counting as delivered.
    if (updateData.status !== undefined && updateData.status !== oldIssue.status) {
      updateData.completedAt = updateData.status === 'DONE' ? new Date() : null;
    }

    // 12 Dec 2026 (point 3): reassigning or raising the hours is checked against the allocation.
    const nextAssignee = updateData.assigneeId !== undefined ? updateData.assigneeId : oldIssue.assigneeId;
    const nextHours = updateData.estimatedHours !== undefined ? updateData.estimatedHours : oldIssue.estimatedHours;
    const hoursUp = (Number(nextHours) || 0) > (Number(oldIssue.estimatedHours) || 0);
    if ((nextAssignee && nextAssignee !== oldIssue.assigneeId) || (nextAssignee && hoursUp)) {
      await assertWithinAllocation(this.prisma, {
        companyId, projectId, employeeIds: [nextAssignee], hours: (Number(nextHours) || 0) + (Number(oldIssue.additionalHours) || 0),
        excludeIssueId: issueId, actorRole: role, actorEmployeeId: employeeId, reason: data.overAllocationReason,
      });
    }

    let issue = await this.prisma.issue.update({
      where: { id: issueId },
      data: updateData
    });

    // 5 Dec 2026: a task with exactly one location keeps that location's dates
    // in step with its own. Several locations each keep their own dates.
    if ('startDate' in updateData || 'dueDate' in updateData) {
      const locs = await this.prisma.issueLocation.findMany({
        where: { issueId, removedAt: null },
        select: { id: true },
      });
      if (locs.length === 1) {
        const locData: any = {};
        if ('startDate' in updateData) locData.startDate = updateData.startDate;
        if ('dueDate' in updateData) locData.dueDate = updateData.dueDate;
        await this.prisma.issueLocation.update({ where: { id: locs[0].id }, data: locData });
      }
    }

    // §30: a task that came from a ticket updates that ticket when it is
    // finished — and pulls it back if the task is reopened. Fire-and-forget by
    // design: bookkeeping on a ticket must never fail somebody's attempt to
    // close a task, and most tasks were never tickets.
    if (updateData.status && updateData.status !== prevStatus) {
      await this.projectTickets.onIssueStatusChanged(issueId, updateData.status);
    }

    // Auto time tracking: start timer when card moves to IN_PROGRESS,
    // stop timer when card moves to IN_REVIEW.
    const targetStatus = updateData.status;
    let timerSideEffectApplied = false;
    if (targetStatus === 'IN_PROGRESS' && prevStatus !== 'IN_PROGRESS') {
      if (!oldIssue.workStartedAt || oldIssue.workCompletedAt) {
        await this.startTimerForEmployee(companyId, employeeId, projectId, issueId);
        timerSideEffectApplied = true;
      }
    } else if (targetStatus && targetStatus !== 'IN_PROGRESS' && targetStatus !== prevStatus) {
      // Any move out of work — back to To Do, on to Review, or cancelled
      // straight from In Progress — stops a running timer. Only Review did,
      // so a card dragged back to To Do kept accruing time nobody was spending.
      if (oldIssue.workStartedAt && !oldIssue.workCompletedAt) {
        await this.stopTimerForEmployee(companyId, employeeId, projectId, issueId);
        timerSideEffectApplied = true;
      }
    }

    // startTimeTracking/stopTimeTracking update workStartedAt/workCompletedAt
    // on their own separate write — reflect that in the response we return below,
    // otherwise callers get a stale snapshot from before the side effect ran.
    if (timerSideEffectApplied) {
      issue = await this.prisma.issue.findUniqueOrThrow({ where: { id: issueId } });
    }

    // Simple activity logging for column change
    if (data.columnId && Number(data.columnId) !== oldIssue.columnId) {
      const activity = await this.prisma.issueActivity.create({
        data: {
          action: 'STATUS_CHANGED',
          field: 'columnId',
          oldValue: oldIssue.columnId?.toString(),
          newValue: data.columnId.toString(),
          issueId,
          actorId: employeeId
        },
        include: {
          actor: {
            select: { id: true, firstName: true, lastName: true, avatarUrl: true }
          }
        }
      });
      this.tasksGateway.emitActivityAdded(issueId, activity);
    }

    const completionRemark = String(data.completionRemark ?? '').trim();
    if (completionRemark && data.columnId && Number(data.columnId) !== oldIssue.columnId) {
      const safeRemark = completionRemark
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');
      const requestedAttachmentIds: number[] = Array.isArray(data.completionAttachmentIds)
        ? [...new Set<number>((data.completionAttachmentIds as unknown[])
            .map((value) => Number(value))
            .filter((id) => Number.isInteger(id) && id > 0))]
        : [];
      const completionAttachments = requestedAttachmentIds.length
        ? await this.prisma.issueAttachment.findMany({
            where: { id: { in: requestedAttachmentIds }, issueId, uploadedBy: employeeId },
            select: { fileName: true, fileUrl: true },
          })
        : [];
      const proofLinks = completionAttachments.length
        ? `<div data-completion-proofs="true">${completionAttachments.map((attachment) => {
            const name = attachment.fileName.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
            const url = attachment.fileUrl.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
            return `<a data-completion-proof="true" href="${url}" target="_blank" rel="noopener noreferrer">${name}</a>`;
          }).join('')}</div>`
        : '';
      const comment = await this.prisma.issueComment.create({
        data: { body: `<p><strong>Completion remark:</strong> ${safeRemark}</p>${proofLinks}`, issueId, authorId: employeeId },
        include: { author: { select: { id: true, firstName: true, lastName: true, avatarUrl: true } } },
      });
      const activity = await this.prisma.issueActivity.create({
        data: { action: 'COMMENT_ADDED', issueId, actorId: employeeId },
        include: { actor: { select: { id: true, firstName: true, lastName: true, avatarUrl: true } } },
      });
      this.tasksGateway.emitCommentAdded(issueId, comment);
      this.tasksGateway.emitActivityAdded(issueId, activity);
    }

    // Notify project lead + all upper hierarchy when task moves to DONE
    const newStatus = updateData.status;
    if (newStatus === 'DONE' && prevStatus !== 'DONE') {
      const project = await this.prisma.project.findUnique({
        where: { id: projectId },
        select: { leadId: true, name: true }
      });

      const actor = await this.prisma.employee.findUnique({
        where: { id: employeeId },
        select: { firstName: true, lastName: true }
      });
      const actorName = actor ? `${actor.firstName} ${actor.lastName}` : 'Someone';

      const assignee = oldIssue.assigneeId
        ? await this.prisma.employee.findUnique({
            where: { id: oldIssue.assigneeId },
            select: { firstName: true, lastName: true }
          })
        : null;
      const assigneeName = assignee ? `${assignee.firstName} ${assignee.lastName}` : 'Unassigned';

      const notifyUserIds = new Set<number>();

      // 1. Notify project lead (if different from actor)
      if (project?.leadId && project.leadId !== employeeId) {
        const lead = await this.prisma.employee.findUnique({
          where: { id: project.leadId },
          select: { userId: true }
        });
        if (lead) notifyUserIds.add(lead.userId);
      }

      // 2. Walk up the actor's manager chain and notify every upper hierarchy person
      const hierarchy = await this.getDescendantAndAncestorUserIds(companyId, employeeId);
      for (const uid of hierarchy) {
        if (uid !== employeeId) notifyUserIds.add(uid);
      }

      const message = `${actorName} marked "${oldIssue.title}" (${oldIssue.key}) assigned to ${assigneeName} as Done in ${project?.name || 'the project'}. Kindly review.`;

      for (const uid of notifyUserIds) {
        await this.notificationsService.createNotification(
          uid,
          'Task Completed – Review Requested',
          message,
          'SUCCESS',
          `/projects/${projectId}`,
          companyId
        );
      }
    }

    this.tasksGateway.emitIssueUpdated(issueId, projectId, issue);

    return issue;
  }

  async toggleArchive(companyId: number, employeeId: number, projectId: number, issueId: number, role?: string) {
    await this.assertNotAwaitingApproval(issueId, 'archived', { companyId, projectId, employeeId, role });
    const oldIssue = await this.prisma.issue.findUnique({ where: { id: issueId, companyId, projectId } });
    if (!oldIssue) throw new NotFoundException('Issue not found');

    if (!oldIssue.isArchived) {
      await this.assertCanCompleteOrArchive(companyId, employeeId, oldIssue, role);
    }

    const issue = await this.prisma.issue.update({
      where: { id: issueId },
      data: { isArchived: !oldIssue.isArchived }
    });

    await this.prisma.issueActivity.create({
      data: {
        action: issue.isArchived ? 'ARCHIVED' : 'UNARCHIVED',
        issueId,
        actorId: employeeId
      }
    });

    return issue;
  }

  /**
   * Time-tracking endpoints receive the JWT `sub` (a User id). Every read path
   * queries IssueTimeLog by Employee id. Those currently coincide only because
   * users and employees were created in lockstep — resolve properly so the two
   * cannot drift apart.
   */
  private async resolveEmployeeId(companyId: number, userId: number): Promise<number> {
    const employee = await this.prisma.employee.findFirst({
      where: { userId, companyId },
      select: { id: true },
    });
    if (!employee) throw new NotFoundException('No employee profile for this user');
    return employee.id;
  }

  /**
   * Validate a milestone belongs to this project before attaching a task.
   *
   * Milestone ids are unique company-wide, so without this check a task could
   * be pointed at another project's milestone — which would then count it in
   * that milestone's progress and, once invoicing lands, against its value.
   */
  /**
   * Refuse a management act to somebody who only works on the task.
   *
   * `what` completes the sentence, so the refusal names the thing that was
   * refused rather than saying no in the abstract.
   */
  private async assertMayManageTask(
    companyId: number,
    projectId: number,
    actorEmployeeId: number | undefined,
    role: string | undefined,
    what: string,
  ) {
    if (actorEmployeeId === undefined) return;
    if (await this.mayManageTask(companyId, projectId, actorEmployeeId, role)) return;
    throw new ForbiddenException(`Only the project manager can change ${what} on a task.`);
  }

  /**
   * Who may manage a task rather than merely work on it: an administrator, the
   * project lead, or a member carrying the PROJECT_MANAGER role.
   *
   * This is the line between doing the work and deciding what the work is.
   * An employee moves their own card, logs time against it, comments on it and
   * attaches evidence to it. Changing what it is worth, when it is due, who is
   * on it, what it is called or whether it exists at all is somebody else's
   * call -- otherwise every constraint placed on the task can be lifted by the
   * person it constrains.
   *
   * Deliberately the same set that approves additional task hours requests. If the
   * two differed, somebody could grant themselves hours through whichever door
   * was left open.
   */
  private mayManageTask(
    companyId: number,
    projectId: number,
    employeeId: number,
    role?: string,
  ): Promise<boolean> {
    return canManageTask(this.prisma as any, companyId, projectId, employeeId, role);
  }


  /**
   * The phase id to store, from whatever the form sent (§8).
   *
   * Checked against the company's own phases so a task cannot be pinned to
   * another company's phase by id. An inactive phase is still accepted on an
   * existing task: retiring a phase hides it from new work, it does not make
   * the tasks already in it unsaveable.
   */
  private async resolvePhaseId(companyId: number, phaseId: any): Promise<number | null> {
    if (phaseId === null || phaseId === '' || phaseId === undefined) return null;
    const id = Number(phaseId);
    if (!Number.isFinite(id)) return null;

    const phase = await this.prisma.projectPhase.findFirst({
      where: { id, companyId },
      select: { id: true },
    });
    if (!phase) throw new BadRequestException('That phase does not belong to this company');
    return phase.id;
  }

  private async resolveMilestoneId(
    companyId: number,
    projectId: number,
    milestoneId: any,
  ): Promise<number | null> {
    if (milestoneId === null || milestoneId === '' || milestoneId === undefined) return null;

    const id = Number(milestoneId);
    const milestone = await this.prisma.projectMilestone.findFirst({
      where: { id, projectId, companyId },
      select: { id: true },
    });
    if (!milestone) throw new BadRequestException('That milestone does not belong to this project');
    return milestone.id;
  }

  /**
   * Move a task out of a To Do column the moment work is logged against it.
   *
   * A task with hours on it is demonstrably not "to do". Only ever promotes
   * out of TODO: a retrospective log against something already in review or
   * done must not drag it backwards, which is why this is not a blanket
   * "set IN_PROGRESS".
   */
  private async promoteFromTodoOnWork(projectId: number, issue: { id: number; columnId: number | null; status: string }) {
    const currentCol = issue.columnId
      ? await this.prisma.boardColumn.findUnique({ where: { id: issue.columnId } })
      : null;

    const isTodo = currentCol ? currentCol.type === 'TODO' : issue.status === 'TODO';
    if (!isTodo) return;

    const inProgress = await this.prisma.boardColumn.findFirst({
      where: { board: { projectId }, type: 'IN_PROGRESS', isArchived: false },
      orderBy: { position: 'asc' },
    });

    await this.prisma.issue.update({
      where: { id: issue.id },
      data: {
        status: 'IN_PROGRESS',
        ...(inProgress ? { columnId: inProgress.id } : {}),
      },
    });
  }

  /**
   * §9: refuse hand-entered time on a project that requires the timer.
   *
   * The switch has existed since the Delivery module's first phase and was
   * written by the project form, read by nothing — so a project set to
   * "timer only" still accepted typed hours. Checked here rather than in the
   * controller because both the Log Work button and the weekly grid write
   * manual rows, and a rule enforced in one path is not a rule.
   *
   * The timer is never blocked: it records observed work, which is the thing
   * the setting exists to prefer.
   */
  /**
   * The state of a task's hours budget: what it was assigned, what approved
   * requests have added, and everything logged against it so far (§3).
   */
  private async loadTaskHoursState(issueId: number) {
    const [issue, agg] = await Promise.all([
      this.prisma.issue.findUnique({
        where: { id: issueId },
        select: { estimatedHours: true, additionalHours: true },
      }),
      this.prisma.issueTimeLog.aggregate({
        where: { issueId },
        _sum: { durationMin: true },
      }),
    ]);
    if (!issue) throw new NotFoundException('Issue not found');
    return {
      estimatedHours: issue.estimatedHours,
      additionalHours: issue.additionalHours ?? 0,
      loggedMinutes: agg._sum.durationMin ?? 0,
    };
  }

  /**
   * Refuse a write that would take a task past its allowed hours (§3).
   *
   * Enforced here, in the service, rather than only in the UI: the rule has to
   * hold for anything that reaches the API, and the form is the one caller
   * that can be bypassed.
   */
  private async assertTaskHoursAvailable(
    issueId: number,
    additionalMinutes: number,
    excludeMinutes = 0,
  ) {
    const state = await this.loadTaskHoursState(issueId);
    try {
      assertWithinAllowedHours(state, additionalMinutes, excludeMinutes);
    } catch (e) {
      if (e instanceof HoursExceeded) throw new BadRequestException(e.message);
      throw e;
    }
  }

  private async assertManualLoggingAllowed(projectId: number) {
    const project = await this.prisma.project.findUnique({
      where: { id: projectId },
      select: { allowManualTimeLogging: true, name: true },
    });
    if (project && !project.allowManualTimeLogging) {
      throw new BadRequestException(
        `${project.name} does not allow manual time entry. Use the timer to record work on this project.`,
      );
    }
  }

  /**
   * Entry point for the HTTP endpoint, which carries the JWT `sub` (a User id).
   *
   * Callers that already hold an EMPLOYEE id must use startTimerForEmployee
   * instead. updateIssue used to call this one with an employee id when a card
   * moved to In Progress, so the lookup below searched for an employee whose
   * userId was really an employee id -- a 404 for everybody whose two ids had
   * drifted apart, and silent success for everybody else.
   */
  async startTimeTracking(companyId: number, userId: number, projectId: number, issueId: number) {
    await this.assertNotAwaitingApproval(issueId, 'worked on');
    return this.startTimerForEmployee(
      companyId, await this.resolveEmployeeId(companyId, userId), projectId, issueId,
    );
  }

  /** The timer itself, for callers that already know the employee. */
  async startTimerForEmployee(companyId: number, employeeId: number, projectId: number, issueId: number) {
    return this.withTaskTimerLock(issueId, () =>
      this.startTimerForEmployeeLocked(companyId, employeeId, projectId, issueId),
    );
  }

  private async withTaskTimerLock<T>(issueId: number, work: () => Promise<T>): Promise<T> {
    const previous = this.taskTimerLocks.get(issueId) ?? Promise.resolve();
    let release!: () => void;
    const ownLock = new Promise<void>((resolve) => { release = resolve; });
    const queueTail = previous.catch(() => undefined).then(() => ownLock);
    this.taskTimerLocks.set(issueId, queueTail);

    await previous.catch(() => undefined);
    try {
      return await work();
    } finally {
      release();
      if (this.taskTimerLocks.get(issueId) === queueTail) this.taskTimerLocks.delete(issueId);
    }
  }

  private async startTimerForEmployeeLocked(companyId: number, employeeId: number, projectId: number, issueId: number) {
    const issue = await this.prisma.issue.findUnique({ where: { id: issueId, companyId, projectId } });
    if (!issue) throw new NotFoundException('Issue not found');

    // A repeated HTTP request (double click, retry, or status transition
    // racing the button) must be idempotent. The previous implementation
    // created a second row here, then each Stop closed a different row.
    const activeLog = await this.prisma.issueTimeLog.findFirst({
      where: { issueId, endedAt: null },
      orderBy: { startedAt: 'desc' },
    });
    if (activeLog) {
      return { success: true, alreadyRunning: true, startedAt: activeLog.startedAt };
    }

    // The timer is gated on START, never on stop.
    //
    // Stopping is the moment work that has already happened gets written down.
    // Refusing it would discard real time and leave the timer running with no
    // way to close it, so the check belongs at the point where there is still
    // a decision to make: whether to begin at all.
    const hoursState = await this.loadTaskHoursState(issueId);
    const left = remainingHours(hoursState);
    if (left != null && left <= 0) {
      const allowed = (hoursState.estimatedHours ?? 0) + hoursState.additionalHours;
      throw new BadRequestException(
        `All ${allowed}h assigned to this task have been logged. ` +
        `Request additional task hours before starting the timer again.`,
      );
    }

    const now = new Date();
    await this.prisma.issue.update({
      where: { id: issueId },
      data: { workStartedAt: now, workCompletedAt: null }
    });

    try {
      await this.prisma.issueTimeLog.create({
        data: { issueId, employeeId, startedAt: now }
      });
    } catch (error: any) {
      // The partial unique index is the cross-instance guard. Another API
      // worker may have won this race after our read; treat that as the same
      // idempotent Start rather than surfacing an error or creating a twin.
      if (error?.code === 'P2002') {
        const running = await this.prisma.issueTimeLog.findFirst({
          where: { issueId, endedAt: null },
          orderBy: { startedAt: 'desc' },
        });
        return { success: true, alreadyRunning: true, startedAt: running?.startedAt ?? now };
      }
      throw error;
    }

    await this.prisma.issueActivity.create({
      data: { action: 'WORK_STARTED', issueId, actorId: employeeId }
    });

    await this.promoteFromTodoOnWork(projectId, issue);

    return { success: true, startedAt: now };
  }

  /** Entry point for the HTTP endpoint; takes a User id. See startTimeTracking. */
  async stopTimeTracking(companyId: number, userId: number, projectId: number, issueId: number) {
    return this.stopTimerForEmployee(
      companyId, await this.resolveEmployeeId(companyId, userId), projectId, issueId,
    );
  }

  /** The timer itself, for callers that already know the employee. */
  async stopTimerForEmployee(companyId: number, employeeId: number, projectId: number, issueId: number) {
    return this.withTaskTimerLock(issueId, () =>
      this.stopTimerForEmployeeLocked(companyId, employeeId, projectId, issueId),
    );
  }

  private async stopTimerForEmployeeLocked(companyId: number, employeeId: number, projectId: number, issueId: number) {
    const issue = await this.prisma.issue.findUnique({ where: { id: issueId, companyId, projectId } });
    if (!issue) throw new NotFoundException('Issue not found');

    const now = new Date();
    
    // Close the latest open time log for the issue (timer is issue-level, not per-user)
    const openLog = await this.prisma.issueTimeLog.findFirst({
      where: { issueId, endedAt: null },
      orderBy: { startedAt: 'desc' }
    });

    // A duplicate Stop used to add another activity row even after the timer
    // was closed. Do nothing when there is no running session to close.
    if (!openLog) return { success: true, alreadyStopped: true, completedAt: issue.workCompletedAt };

    const durationMin = Math.round((now.getTime() - openLog.startedAt.getTime()) / 60000);
    await this.prisma.issueTimeLog.update({
      where: { id: openLog.id },
      data: { endedAt: now, durationMin }
    });

    await this.prisma.issue.update({
      where: { id: issueId },
      data: { workCompletedAt: now }
    });

    await this.prisma.issueActivity.create({
      data: { action: 'WORK_STOPPED', issueId, actorId: employeeId }
    });

    return { success: true, completedAt: now };
  }

  async addManualTimeLog(companyId: number, userId: number, projectId: number, issueId: number,
    data: { durationMin?: number; date?: string; from?: string; to?: string; note?: string; evidenceFiles?: { url: string; name?: string }[] }) {
    await this.assertNotAwaitingApproval(issueId, 'logged against');
    const issue = await this.prisma.issue.findUnique({ where: { id: issueId, companyId, projectId } });
    if (!issue) throw new NotFoundException('Issue not found');

    // Point 20 (29 Nov 2026): a log can say when the work was done (date + from–to),
    // what was done, and carry evidence. Without a date it behaves as before
    // (N minutes ending now), so older apps keep working.
    const now = new Date();
    let startedAt: Date;
    let endedAt: Date;
    if (data?.date || data?.from || data?.to) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(String(data.date)) || !/^\d{2}:\d{2}$/.test(String(data.from)) || !/^\d{2}:\d{2}$/.test(String(data.to))) {
        throw new BadRequestException('Give the date and the from and to times');
      }
      startedAt = new Date(`${data.date}T${data.from}:00+05:30`);
      endedAt = new Date(`${data.date}T${data.to}:00+05:30`);
      if (isNaN(startedAt.getTime()) || isNaN(endedAt.getTime())) throw new BadRequestException('Invalid date or time');
      if (endedAt <= startedAt) throw new BadRequestException('"To" must be after "From"');
      if (endedAt.getTime() > now.getTime() + 60000) throw new BadRequestException('You cannot log time in the future');
      const todayIst = new Date(now.getTime() + 330 * 60000).toISOString().slice(0, 10);
      const oldest = new Date(new Date(`${todayIst}T00:00:00+05:30`).getTime() - 7 * 86400000);
      if (startedAt < oldest) throw new BadRequestException('You can log work for today or the past 7 days only');
      if (!String(data.note || '').trim()) throw new BadRequestException('Describe the work done');
    } else {
      if (!data?.durationMin || data.durationMin <= 0) {
        throw new BadRequestException('durationMin must be a positive number of minutes');
      }
      endedAt = now;
      startedAt = new Date(now.getTime() - data.durationMin * 60000);
    }
    const durationMin = Math.round((endedAt.getTime() - startedAt.getTime()) / 60000);
    const evidence = (Array.isArray(data?.evidenceFiles) ? data!.evidenceFiles : [])
      .filter(f => f && typeof f.url === 'string' && /^https?:\/\//.test(f.url))
      .slice(0, 5)
      .map(f => ({ url: f.url, name: String(f.name || '').slice(0, 200) || undefined }));
    if (Array.isArray(data?.evidenceFiles) && data!.evidenceFiles.length > 5) throw new BadRequestException('Attach at most 5 files');

    await this.assertManualLoggingAllowed(projectId);
    await this.assertTaskHoursAvailable(issueId, durationMin);
    const employeeId = await this.resolveEmployeeId(companyId, userId);

    // No overlap with this person's other logs or a running timer (any task).
    if (data?.date) {
      const clash = await this.prisma.issueTimeLog.findFirst({
        where: { employeeId, startedAt: { lt: endedAt }, OR: [{ endedAt: null }, { endedAt: { gt: startedAt } }] },
        include: { issue: { select: { title: true } } },
      });
      if (clash) {
        const t = (d: Date) => d.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'Asia/Kolkata' });
        throw new BadRequestException(`This overlaps your time on "${clash.issue?.title || 'another task'}" (${t(clash.startedAt)}–${clash.endedAt ? t(clash.endedAt) : 'running'})`);
      }
    }

    const log = await this.prisma.issueTimeLog.create({
      data: {
        issueId,
        employeeId,
        startedAt,
        endedAt,
        durationMin,
        note: String(data?.note || '').trim() || null,
        ...(evidence.length ? { evidenceFiles: evidence as any } : {}),
        // Log Work is manual by definition. It defaulted to TIMER, which made
        // the weekly timesheet treat hand-entered time as timer evidence and
        // refuse to correct it downwards ("you have 0.50h tracked by timer")
        // for time no timer ever ran.
        source: 'MANUAL',
      }
    });

    await this.prisma.issueActivity.create({
      data: { action: 'TIME_LOGGED', issueId, actorId: employeeId }
    });

    await this.promoteFromTodoOnWork(projectId, issue);

    return { success: true, log };
  }

  /**
   * Sets the caller's TOTAL logged minutes for one issue on one calendar day —
   * the contract the weekly timesheet grid needs.
   *
   * Timer rows are evidence of tracked work and are never rewritten; the manual
   * row absorbs the difference. A target below the tracked total is refused
   * rather than silently discarding timer records.
   */
  async setDayTimeTotal(
    companyId: number,
    userId: number,
    projectId: number,
    issueId: number,
    data: { date: string; durationMin: number },
  ) {
    await this.assertNotAwaitingApproval(issueId, 'logged against');
    const issue = await this.prisma.issue.findUnique({ where: { id: issueId, companyId, projectId } });
    if (!issue) throw new NotFoundException('Issue not found');

    const target = Math.round(Number(data?.durationMin));
    if (!Number.isFinite(target) || target < 0) {
      throw new BadRequestException('durationMin must be zero or a positive number of minutes');
    }

    const dayStart = new Date(`${data?.date}T00:00:00`);
    if (isNaN(dayStart.getTime())) {
      throw new BadRequestException('A valid date (YYYY-MM-DD) is required');
    }
    const dayEnd = new Date(dayStart);
    dayEnd.setHours(23, 59, 59, 999);

    await this.assertManualLoggingAllowed(projectId);
    const employeeId = await this.resolveEmployeeId(companyId, userId);

    const sameDay = { employeeId, issueId, startedAt: { gte: dayStart, lte: dayEnd } };

    const [timerLogs, manualLog] = await Promise.all([
      this.prisma.issueTimeLog.findMany({ where: { ...sameDay, source: 'TIMER' } }),
      this.prisma.issueTimeLog.findFirst({ where: { ...sameDay, source: 'MANUAL' } }),
    ]);

    const trackedMin = timerLogs.reduce((sum, l) => sum + (l.durationMin ?? 0), 0);
    if (target < trackedMin) {
      throw new BadRequestException(
        `You have ${(trackedMin / 60).toFixed(2)}h tracked by timer on this day; the total cannot be lower.`,
      );
    }

    const manualMin = target - trackedMin;

    // Checked as a delta: this row is upserted, so raising a 2h entry to 3h
    // adds one hour, not three. Passing the new total as a fresh log would
    // refuse edits that actually fit.
    if (manualMin > 0) {
      await this.assertTaskHoursAvailable(issueId, manualMin, manualLog?.durationMin ?? 0);
    }

    if (manualMin <= 0) {
      if (manualLog) await this.prisma.issueTimeLog.delete({ where: { id: manualLog.id } });
    } else if (manualLog) {
      await this.prisma.issueTimeLog.update({
        where: { id: manualLog.id },
        // Anchor the row inside the target day so the grid reads it back there.
        data: { durationMin: manualMin, startedAt: dayStart, endedAt: new Date(dayStart.getTime() + manualMin * 60000) },
      });
    } else {
      await this.prisma.issueTimeLog.create({
        data: {
          issueId,
          employeeId,
          source: 'MANUAL',
          startedAt: dayStart,
          endedAt: new Date(dayStart.getTime() + manualMin * 60000),
          durationMin: manualMin,
        },
      });
    }

    await this.prisma.issueActivity.create({
      data: { action: 'TIME_LOGGED', issueId, actorId: employeeId },
    });

    return { success: true, date: data.date, totalMin: target, trackedMin, manualMin: Math.max(manualMin, 0) };
  }

  /**
   * The board's visibility rule for one task, so a task the board hides
   * (pending or rejected, or not theirs) cannot be read through its comments,
   * activity or checklists from a saved link. NotFound rather than Forbidden,
   * so the link does not confirm the task exists.
   */
  private async assertMaySeeTask(
    companyId: number, projectId: number, issueId: number, employeeId: number | null, role?: string,
  ) {
    const viewer = await resolveProjectViewer(this.prisma as any, companyId, projectId, employeeId, role);
    const visible = taskVisibilityFilter(viewer);
    const issue = await this.prisma.issue.findFirst({
      where: { id: issueId, companyId, projectId, ...(visible ? { AND: [visible] } : {}) },
      select: { id: true },
    });
    if (!issue) throw new NotFoundException('Issue not found');
  }

  async getComments(
    companyId: number, projectId: number, issueId: number,
    employeeId: number | null = null, role?: string,
  ) {
    await this.assertMaySeeTask(companyId, projectId, issueId, employeeId, role);

    return this.prisma.issueComment.findMany({
      where: { issueId },
      include: {
        author: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            avatarUrl: true
          }
        }
      },
      orderBy: { createdAt: 'asc' }
    });
  }

  async getActivities(
    companyId: number, projectId: number, issueId: number,
    employeeId: number | null = null, role?: string,
  ) {
    await this.assertMaySeeTask(companyId, projectId, issueId, employeeId, role);

    return this.prisma.issueActivity.findMany({
      where: { issueId },
      include: {
        actor: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            avatarUrl: true
          }
        }
      },
      orderBy: { createdAt: 'asc' }
    });
  }

  async addComment(companyId: number, userId: number, projectId: number, issueId: number, body: string) {
    const issue = await this.prisma.issue.findUnique({ where: { id: issueId, companyId, projectId } });
    if (!issue) throw new NotFoundException('Issue not found');

    const employee = await this.prisma.employee.findUnique({ where: { userId } });
    const authorId = employee ? employee.id : userId;

    const comment = await this.prisma.issueComment.create({
      data: {
        body,
        issueId,
        authorId
      },
      include: {
        author: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            avatarUrl: true
          }
        }
      }
    });

    const activity = await this.prisma.issueActivity.create({
      data: {
        action: 'COMMENT_ADDED',
        issueId,
        actorId: authorId
      },
      include: {
        actor: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            avatarUrl: true
          }
        }
      }
    });

    this.tasksGateway.emitCommentAdded(issueId, comment);
    this.tasksGateway.emitActivityAdded(issueId, activity);

    // Notify assignee or reporter
    const notifyUserId = issue.assigneeId && issue.assigneeId !== authorId ? issue.assigneeId : 
                         issue.reporterId && issue.reporterId !== authorId ? issue.reporterId : null;
    
    if (notifyUserId) {
      const u = await this.prisma.employee.findUnique({ where: { id: notifyUserId }, select: { userId: true } });
      if (u) {
        await this.notificationsService.createNotification(
          u.userId,
          `New Comment on ${issue.key}`,
          `${comment.author?.firstName || 'Someone'} commented: ${body.substring(0, 50)}...`,
          'INFO',
          `/projects/${projectId}?issue=${issue.key}`,
          companyId
        );
      }
    }

    return comment;
  }

  async deleteComment(companyId: number, projectId: number, issueId: number, commentId: number) {
    const comment = await this.prisma.issueComment.findUnique({ where: { id: commentId, issueId } });
    if (!comment) throw new NotFoundException('Comment not found');

    return this.prisma.issueComment.delete({
      where: { id: commentId }
    });
  }

  async getChecklists(
    companyId: number, projectId: number, issueId: number,
    employeeId: number | null = null, role?: string,
  ) {
    await this.assertMaySeeTask(companyId, projectId, issueId, employeeId, role);

    return this.prisma.checklist.findMany({
      where: { issueId },
      include: {
        items: {
          orderBy: { createdAt: 'asc' }
        }
      },
      orderBy: { createdAt: 'asc' }
    });
  }

  async createChecklist(companyId: number, projectId: number, issueId: number, title: string, actorEmployeeId?: number, role?: string) {
    await this.assertMayManageTask(companyId, projectId, actorEmployeeId, role, 'the checklist');
    const issue = await this.prisma.issue.findUnique({ where: { id: issueId, companyId, projectId } });
    if (!issue) throw new NotFoundException('Issue not found');

    return this.prisma.checklist.create({
      data: {
        title: title || 'Checklist',
        issueId
      },
      include: {
        items: true
      }
    });
  }

  async updateChecklist(companyId: number, projectId: number, issueId: number, checklistId: number, title: string, actorEmployeeId?: number, role?: string) {
    await this.assertMayManageTask(companyId, projectId, actorEmployeeId, role, 'the checklist');
    const checklist = await this.prisma.checklist.findUnique({ where: { id: checklistId, issueId } });
    if (!checklist) throw new NotFoundException('Checklist not found');

    return this.prisma.checklist.update({
      where: { id: checklistId },
      data: { title: title || 'Checklist' }
    });
  }

  async deleteChecklist(companyId: number, projectId: number, issueId: number, checklistId: number, actorEmployeeId?: number, role?: string) {
    await this.assertMayManageTask(companyId, projectId, actorEmployeeId, role, 'the checklist');
    const checklist = await this.prisma.checklist.findUnique({ where: { id: checklistId, issueId } });
    if (!checklist) throw new NotFoundException('Checklist not found');

    return this.prisma.checklist.delete({
      where: { id: checklistId }
    });
  }

  async addChecklistItem(companyId: number, projectId: number, issueId: number, checklistId: number, title: string, actorEmployeeId?: number, role?: string) {
    await this.assertMayManageTask(companyId, projectId, actorEmployeeId, role, 'the checklist');
    const checklist = await this.prisma.checklist.findUnique({ where: { id: checklistId, issueId } });
    if (!checklist) throw new NotFoundException('Checklist not found');

    return this.prisma.checklistItem.create({
      data: {
        title,
        checklistId
      }
    });
  }

  async updateChecklistItem(companyId: number, projectId: number, issueId: number, checklistId: number, itemId: number, data: any, actorEmployeeId?: number, role?: string) {
    const item = await this.prisma.checklistItem.findFirst({ where: { id: itemId, checklistId } });
    if (!item) throw new NotFoundException('Checklist item not found');

    const updateData: any = {};
    // Ticking an item off is doing the work, so anyone on the task may do it.
    // Renaming one is editing the checklist, which is not.
    if (data.isCompleted !== undefined) updateData.isCompleted = Boolean(data.isCompleted);
    if (data.title !== undefined && data.title !== item.title) {
      await this.assertMayManageTask(companyId, projectId, actorEmployeeId, role, 'the checklist');
      updateData.title = data.title;
    }

    return this.prisma.checklistItem.update({
      where: { id: itemId },
      data: updateData
    });
  }

  async deleteChecklistItem(companyId: number, projectId: number, issueId: number, checklistId: number, itemId: number, actorEmployeeId?: number, role?: string) {
    await this.assertMayManageTask(companyId, projectId, actorEmployeeId, role, 'the checklist');
    const item = await this.prisma.checklistItem.findFirst({ where: { id: itemId, checklistId } });
    if (!item) throw new NotFoundException('Checklist item not found');

    return this.prisma.checklistItem.delete({
      where: { id: itemId }
    });
  }

  async generateChecklist(companyId: number, projectId: number, issueId: number) {
    const issue = await this.prisma.issue.findUnique({ where: { id: issueId, companyId, projectId } });
    if (!issue) throw new NotFoundException('Issue not found');

    const description = issue.description || issue.title;
    
    // First create an empty checklist
    const checklist = await this.prisma.checklist.create({
      data: { title: 'Checklist', issueId }
    });

    try {
      const response = await axios.post(
        'https://api.groq.com/openai/v1/chat/completions',
        {
          model: 'openai/gpt-oss-20b',
          messages: [
            {
              role: 'system',
              content: 'You are a project management assistant. Break down the given task into a checklist. Return ONLY a valid JSON object with an "items" array containing strings. Example: {"items": ["task 1", "task 2"]}'
            },
            {
              role: 'user',
              content: `Generate a checklist for the following task:\n\nTitle: ${issue.title}\nDescription: ${description}`
            }
          ],
          response_format: { type: 'json_object' }
        },
        {
          headers: {
            'Authorization': `Bearer ${process.env.GROQ_API_KEY}`,
            'Content-Type': 'application/json'
          }
        }
      );

      const content = response.data.choices[0]?.message?.content;
      if (!content) throw new Error('No content from Groq');

      const parsed = JSON.parse(content);
      const items = Array.isArray(parsed.items) ? parsed.items : [];

      if (items.length === 0) {
        items.push('Review requirements', 'Execute task', 'Verify completion');
      }

      // Save to database inside the newly created checklist
      await Promise.all(
        items.slice(0, 10).map((title: string) => 
          this.prisma.checklistItem.create({
            data: { title: String(title).substring(0, 255), checklistId: checklist.id }
          })
        )
      );

      return this.prisma.checklist.findUnique({
        where: { id: checklist.id },
        include: { items: { orderBy: { createdAt: 'asc' } } }
      });
    } catch (error: any) {
      console.error('Groq generation error:', error?.response?.data || error.message);
      
      // Fallback if API fails
      await Promise.all(
        ['Review task details', 'Draft implementation plan', 'Execute implementation', 'Test changes'].map(title => 
          this.prisma.checklistItem.create({
            data: { title, checklistId: checklist.id }
          })
        )
      );
      
      return this.prisma.checklist.findUnique({
        where: { id: checklist.id },
        include: { items: { orderBy: { createdAt: 'asc' } } }
      });
    }
  }

  /**
   * The people who can be put on a board.
   *
   * Only those who can actually sign in: a suspended account cannot open the
   * project, and an employee with no login never could. Both were being
   * offered in the invite list, which on this company meant 43 of 97 names
   * were people nobody could usefully add.
   */
  async getCompanyMembers(companyId: number) {
    return this.prisma.employee.findMany({
      where: {
        companyId,
        user: { is: { status: { not: 'SUSPENDED' } } },
      },
      select: {
        id: true,
        userId: true,
        firstName: true,
        lastName: true,
        avatarUrl: true,
        user: { select: { email: true } },
        designation: { select: { name: true } }
      },
      orderBy: { firstName: 'asc' }
    });
  }

  async toggleIssueMember(companyId: number, projectId: number, issueId: number, employeeId: number, actorEmployeeId?: number, actorRole?: string) {
    await this.assertNotAwaitingApproval(issueId, 'assigned', { companyId, projectId, employeeId: actorEmployeeId, role: actorRole });
    const issue = await this.prisma.issue.findUnique({ where: { id: issueId, companyId, projectId } });
    if (!issue) throw new NotFoundException('Issue not found');

    if (actorEmployeeId !== undefined && !(actorRole === 'SUPERADMIN' || actorRole === 'ADMIN')) {
      const project = await this.prisma.project.findFirst({ where: { id: projectId, companyId }, select: { leadId: true } });
      // Whoever raised the task can staff it. Without this a Sales user could
      // create a task and then be unable to assign anyone to it: the General
      // project has no leadId, so the owner check below can never pass there.
      const isReporter = issue.reporterId === actorEmployeeId;
      const allowed =
        isReporter ||
        (await canCreateTask(this.prisma as any, companyId, actorEmployeeId, actorRole, project));
      if (!allowed) {
        throw new ForbiddenException('You do not have permission to assign members to this task');
      }
    }

    const existing = await this.prisma.issueMember.findUnique({
      where: {
        issueId_employeeId: { issueId, employeeId }
      }
    });

    if (existing) {
      await this.prisma.issueMember.delete({
        where: { issueId_employeeId: { issueId, employeeId } }
      });
      return { attached: false, employeeId };
    } else {
      const created = await this.prisma.issueMember.create({
        data: { issueId, employeeId },
        include: {
          employee: { select: { id: true, firstName: true, lastName: true, avatarUrl: true, user: { select: { email: true } }, designation: { select: { name: true } } } }
        }
      });
      
      // Auto-add to project members if not already a member
      const isProjectMember = await this.prisma.projectMember.findUnique({
        where: { projectId_employeeId: { projectId, employeeId } }
      });
      if (!isProjectMember) {
        await this.prisma.projectMember.create({
          data: { projectId, employeeId, role: 'MEMBER' }
        });
      }

      return { attached: true, member: created };
    }
  }

  async uploadAttachmentToImageKit(companyId: number, employeeId: number, projectId: number, issueId: number, file: Express.Multer.File, requestedName?: string) {
    const issue = await this.prisma.issue.findUnique({ where: { id: issueId, companyId, projectId } });
    if (!issue) throw new NotFoundException('Issue not found');
    if (!file) throw new HttpException('No file provided', HttpStatus.BAD_REQUEST);

    let fileUrl: string;
    const privateKey = process.env.IMAGEKIT_PRIVATE_KEY;
    if (!privateKey) {
      // Local development must remain usable without a cloud-storage secret.
      // `main.ts` exposes this folder through /uploads.
      fileUrl = this.saveLocalAttachment(file);
    } else {
      try {
        const ext = path.extname(file.originalname);
        const filename = `${crypto.randomBytes(12).toString('hex')}${ext}`;

        const form = new FormData();
        form.append('file', file.buffer.toString('base64'));
        form.append('fileName', filename);
        form.append('folder', '/card_attachments');

        const authHeader = 'Basic ' + Buffer.from(privateKey + ':').toString('base64');
        const response = await axios.post('https://upload.imagekit.io/api/v1/files/upload', form, {
          headers: { ...form.getHeaders(), Authorization: authHeader }
        });
        fileUrl = response.data.url;
      } catch (error: any) {
        console.error('Attachment ImageKit upload error:', error.response?.data || error.message);
        throw new HttpException('Failed to upload file to ImageKit', HttpStatus.INTERNAL_SERVER_ERROR);
      }
    }

    // Outside the try on purpose. This used to sit inside it, so a failed row
    // insert was logged and reported as an ImageKit failure -- which sent
    // everyone looking at the storage provider while the real fault was a bad
    // uploadedBy id going into a foreign key.
    try {
      return await this.prisma.issueAttachment.create({
        data: {
          // §2: the name the user gave it, when they renamed it before
          // saving. The extension is carried over from the real file either
          // way -- see renameKeepingExtension.
          fileName: resolveAttachmentName(file.originalname, requestedName),
          fileUrl,
          fileSize: file.size,
          fileType: 'FILE',
          issueId,
          uploadedBy: employeeId
        },
        include: { uploader: { select: { id: true, firstName: true, lastName: true } } }
      });
    } catch (error: any) {
      // The file is already in ImageKit at this point; only the record failed.
      console.error('Attachment record create failed:', error.message);
      throw new HttpException('Failed to save the attachment record', HttpStatus.INTERNAL_SERVER_ERROR);
    }
  }

  private saveLocalAttachment(file: Express.Multer.File): string {
    const directory = path.join(process.cwd(), 'uploads', 'card_attachments');
    fs.mkdirSync(directory, { recursive: true });
    const filename = `${crypto.randomBytes(16).toString('hex')}${path.extname(file.originalname)}`;
    fs.writeFileSync(path.join(directory, filename), file.buffer);
    const baseUrl = (process.env.PUBLIC_BASE_URL || 'http://localhost:3000').replace(/\/$/, '');
    return `${baseUrl}/uploads/card_attachments/${filename}`;
  }

  async addLinkAttachment(companyId: number, employeeId: number, projectId: number, issueId: number, linkUrl: string, linkName?: string) {
    const issue = await this.prisma.issue.findUnique({ where: { id: issueId, companyId, projectId } });
    if (!issue) throw new NotFoundException('Issue not found');
    if (!linkUrl) throw new HttpException('Link URL is required', HttpStatus.BAD_REQUEST);

    let formattedUrl = linkUrl.trim();
    if (!/^https?:\/\//i.test(formattedUrl)) {
      formattedUrl = 'https://' + formattedUrl;
    }

    return await this.prisma.issueAttachment.create({
      data: {
        fileName: (linkName && linkName.trim()) ? linkName.trim() : formattedUrl,
        fileUrl: formattedUrl,
        fileType: 'LINK',
        issueId,
        uploadedBy: employeeId
      },
      include: { uploader: { select: { id: true, firstName: true, lastName: true } } }
    });
  }

  /**
   * Rename a task attachment (§2).
   *
   * The stored file is untouched -- this is the name people read, not the
   * object in ImageKit. The extension is carried over from the real file, as
   * it is for project documents, so a rename cannot turn a PDF into something
   * the browser refuses to open.
   *
   * Anyone who may see the task may rename its evidence: naming a file you
   * uploaded so somebody can find it later is part of doing the work, not a
   * decision about it.
   */
  async renameAttachment(
    companyId: number,
    projectId: number,
    issueId: number,
    attachmentId: number,
    requestedName: string,
  ) {
    const issue = await this.prisma.issue.findFirst({
      where: { id: issueId, companyId, projectId },
      select: { id: true },
    });
    if (!issue) throw new NotFoundException('Issue not found');

    const attachment = await this.prisma.issueAttachment.findFirst({
      where: { id: attachmentId, issueId },
    });
    if (!attachment) throw new NotFoundException('Attachment not found');

    if (!requestedName?.trim()) throw new BadRequestException('A file name is required');

    let fileName: string;
    try {
      fileName = renameKeepingExtension(attachment.fileName, requestedName);
    } catch (e) {
      throw new BadRequestException((e as Error).message);
    }

    return this.prisma.issueAttachment.update({
      where: { id: attachmentId },
      data: { fileName },
      include: { uploader: { select: { id: true, firstName: true, lastName: true } } },
    });
  }

  async deleteAttachment(companyId: number, projectId: number, issueId: number, attachmentId: number) {
    const attachment = await this.prisma.issueAttachment.findFirst({
      where: { id: attachmentId, issueId }
    });
    if (!attachment) throw new NotFoundException('Attachment not found');

    if (attachment.isCover) {
      await this.prisma.issue.update({
        where: { id: issueId },
        data: { coverUrl: null }
      });
    }

    // We can't delete from ImageKit because we don't have the fileId stored reliably.
    // However, since it is important to delete it, we could try to parse the fileId from the URL or query ImageKit
    // But for now, we'll just delete it from the DB to prevent crashes.

    await this.prisma.issueAttachment.delete({ where: { id: attachmentId } });
    return { success: true, attachmentId };
  }

  async toggleCoverAttachment(companyId: number, projectId: number, issueId: number, attachmentId: number) {
    const attachment = await this.prisma.issueAttachment.findFirst({
      where: { id: attachmentId, issueId }
    });
    if (!attachment) throw new NotFoundException('Attachment not found');

    const newCoverState = !attachment.isCover;

    if (newCoverState) {
      await this.prisma.issueAttachment.updateMany({
        where: { issueId },
        data: { isCover: false }
      });
    }

    await this.prisma.issueAttachment.update({
      where: { id: attachmentId },
      data: { isCover: newCoverState }
    });

    const updatedIssue = await this.prisma.issue.update({
      where: { id: issueId },
      data: { coverUrl: newCoverState ? attachment.fileUrl : null }
    });

    return { isCover: newCoverState, coverUrl: updatedIssue.coverUrl, attachmentId };
  }

  async reviewIssue(companyId: number, actorEmployeeId: number, projectId: number, issueId: number, data: { action: 'APPROVE' | 'REJECT', reason?: string }) {
    const issue = await this.prisma.issue.findUnique({ where: { id: issueId, companyId, projectId } });
    if (!issue) throw new NotFoundException('Issue not found');

    const pm = await this.prisma.projectMember.findFirst({
      where: { projectId, employeeId: actorEmployeeId, role: 'PROJECT_MANAGER' }
    });
    if (!pm) {
      throw new ForbiddenException('Only Project Managers can review tasks.');
    }

    const board = await this.prisma.board.findFirst({
      where: { projectId },
      include: { columns: true }
    });
    if (!board) throw new BadRequestException('Project board not found');

    let targetColumn;
    let newStatus = '';
    
    if (data.action === 'APPROVE') {
      await this.assertLocationsAllowDone(companyId, actorEmployeeId, issue, 'DONE', {});
      targetColumn = this.doneColumn(board.columns);
      newStatus = 'DONE';
    } else {
      targetColumn = board.columns.find((c: any) => c.type === 'IN_PROGRESS');
      if (!targetColumn) targetColumn = board.columns.find((c: any) => c.type === 'TODO');
      newStatus = 'IN_PROGRESS';
    }

    if (!targetColumn) {
      throw new BadRequestException(`Could not find a target column for ${data.action} action`);
    }

    const updatedIssue = await this.prisma.issue.update({
      where: { id: issueId },
      data: {
        columnId: targetColumn.id,
        status: newStatus,
        // Approving a review is the other way a task reaches DONE; rejecting
        // sends it back, so the completion is undone with it.
        completedAt: newStatus === 'DONE' ? new Date() : null,
        rejectionReason: data.action === 'REJECT' ? data.reason : null
      }
    });

    const activity = await this.prisma.issueActivity.create({
      data: {
        action: data.action === 'APPROVE' ? 'APPROVED' : 'REJECTED',
        issueId,
        actorId: actorEmployeeId
      },
      include: {
        actor: { select: { id: true, firstName: true, lastName: true, avatarUrl: true } }
      }
    });

    this.tasksGateway.emitIssueUpdated(issueId, projectId, updatedIssue);
    this.tasksGateway.emitActivityAdded(issueId, activity);

    return updatedIssue;
  }
}
