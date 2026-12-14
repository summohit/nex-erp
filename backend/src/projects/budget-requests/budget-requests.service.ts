import { diffFields, recordApprovalEdit, requireEditReason } from '../../common/approval-edits';
import {
  Injectable, NotFoundException, ForbiddenException, BadRequestException, Optional,
} from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { NotificationsService } from '../../notifications/notifications.service';
import { canViewProjectFinancials } from '../project-visibility';

/**
 * Project budget and hours increase requests (§25).
 *
 * A project manager asks for more hours, more money, or both, with a reason
 * and a supporting document. An administrator approves, and the project itself
 * changes.
 *
 * ── Why this is not just editing the project ─────────────────────────────
 * A PM can see the budget; they cannot move it. Scope growing is the moment a
 * project stops being the one that was agreed to, and somebody other than the
 * person delivering it has to say yes. The approval is the feature; the row is
 * the evidence.
 *
 * ── Visibility ───────────────────────────────────────────────────────────
 * A budget request contains the budget. Rule 1 says a normal employee never
 * sees what a project costs, so every read here goes through the same test as
 * the project's own money fields. Nothing is stripped field by field: if you
 * may not see the money you may not see the request, because the request is
 * nothing but money.
 */
@Injectable()
export class BudgetRequestsService {
  constructor(
    private prisma: PrismaService,
    @Optional() private notifications?: NotificationsService,
  ) {}

  /**
   * 14 Dec 2026: a raised request used to wait, unseen, on the project's own
   * Budget requests tab. Now the approvers are told, and it is listed on the
   * Approvals page; the requester hears the decision.
   */
  private async notifyRaised(companyId: number, projectId: number, requesterId: number | null, r: any) {
    if (!this.notifications) return;
    try {
      const [project, admins] = await Promise.all([
        this.prisma.project.findUnique({ where: { id: projectId }, select: { name: true, key: true } }),
        this.prisma.employee.findMany({
          where: { companyId, user: { role: { in: this.ADMIN_ROLES }, status: { not: 'SUSPENDED' } } },
          select: { id: true },
        }),
      ]);
      const who = `${r.requestedBy?.firstName ?? ''} ${r.requestedBy?.lastName ?? ''}`.trim() || 'A project manager';
      await this.notifications.notifyEmployees(admins.map((a) => a.id), {
        companyId,
        excludeEmployeeId: requesterId,
        title: r.additionalHours ? 'Extra hours requested' : 'Budget increase requested',
        message: `${who} asked for ${this.askText(r)} on ${project?.key ?? ''} ${project?.name ?? ''}`.trim() + `: ${r.reason}`,
        type: 'ACTION_REQUIRED',
        linkUrl: '/approvals',
      });
    } catch { /* the request stands even if a notification fails */ }
  }

  private async notifyDecided(companyId: number, projectId: number, requesterId: number | null, reviewerId: number | null, r: any, decision: 'APPROVED' | 'REJECTED', reason?: string) {
    if (!this.notifications || !requesterId) return;
    try {
      const project = await this.prisma.project.findUnique({ where: { id: projectId }, select: { name: true, key: true } });
      const where = `${project?.key ?? ''} ${project?.name ?? ''}`.trim();
      await this.notifications.notifyEmployees([requesterId], {
        companyId,
        excludeEmployeeId: reviewerId,
        title: decision === 'APPROVED' ? 'Extra hours / budget approved' : 'Extra hours / budget rejected',
        message: decision === 'APPROVED'
          ? `Your request for ${this.askText(r)} on ${where} was approved.`
          : `Your request for ${this.askText(r)} on ${where} was rejected: ${reason ?? ''}`,
        type: decision === 'APPROVED' ? 'SUCCESS' : 'WARNING',
        linkUrl: `/projects/${projectId}`,
      });
    } catch { /* the decision stands even if a notification fails */ }
  }

  private askText(r: any): string {
    const parts: string[] = [];
    const people = Array.isArray(r.memberHours) ? r.memberHours : [];
    if (people.length) parts.push(people.map((m: any) => `${m.hours}h for ${m.name}${m.taskTitle ? ` (task "${m.taskTitle}")` : ''}`).join(', '));
    else if (r.additionalHours) parts.push(`${r.additionalHours}h`);
    if (r.additionalBudget) parts.push(`₹${Number(r.additionalBudget).toLocaleString('en-IN')} budget`);
    return parts.join(' + ') || 'more';
  }

  private readonly ADMIN_ROLES = ['SUPERADMIN', 'ADMIN'];

  private readonly SELECT = {
    id: true, additionalHours: true, additionalBudget: true,
    reason: true, attachmentUrl: true, attachmentName: true,
    status: true, reviewedAt: true, rejectionReason: true,
    hoursBefore: true, hoursAfter: true, budgetBefore: true, budgetAfter: true,
    memberHours: true,
    createdAt: true,
    requestedBy: { select: { id: true, firstName: true, lastName: true, avatarUrl: true } },
    reviewedBy: { select: { id: true, firstName: true, lastName: true } },
  } as const;

  /** The project, with what the financial-visibility test needs. */
  private async loadProject(companyId: number, projectId: number) {
    const project = await this.prisma.project.findFirst({
      where: { id: projectId, companyId },
      select: {
        id: true, leadId: true, estimatedHours: true, budgetAmount: true, currency: true,
        members: { select: { employeeId: true, role: true } },
      },
    });
    if (!project) throw new NotFoundException('Project not found');
    return project;
  }

  private assertMaySeeMoney(project: any, role: string, employeeId: number | null) {
    if (!canViewProjectFinancials({ role, employeeId }, project)) {
      throw new ForbiddenException('You do not have access to this project’s budget');
    }
  }

  /**
   * Raising is narrower than reading. Finance may read a project's money
   * without having any business asking for more of it — that is the delivery
   * manager's request to make.
   */
  private managesProject(project: any, employeeId: number | null): boolean {
    if (employeeId == null) return false;
    if (project.leadId === employeeId) return true;
    return (project.members || []).some(
      (m: any) => m.employeeId === employeeId && m.role === 'PROJECT_MANAGER',
    );
  }

  async list(companyId: number, projectId: number, role: string, employeeId: number | null) {
    const project = await this.loadProject(companyId, projectId);
    this.assertMaySeeMoney(project, role, employeeId);

    const requests = await this.prisma.projectBudgetRequest.findMany({
      where: { companyId, projectId },
      select: this.SELECT,
      orderBy: { createdAt: 'desc' },
    });

    return {
      currency: project.currency,
      /// What a new request would be measured against, so the form can show
      /// "Current = 2,000 hrs" without a second call.
      current: { estimatedHours: project.estimatedHours, budgetAmount: project.budgetAmount },
      canRequest: this.managesProject(project, employeeId) || this.ADMIN_ROLES.includes(role),
      canApprove: this.ADMIN_ROLES.includes(role),
      requests,
    };
  }

  /** Everything waiting on an administrator, across projects. */
  async pending(companyId: number, role: string) {
    if (!this.ADMIN_ROLES.includes(role)) {
      throw new ForbiddenException('Only an administrator reviews budget requests');
    }
    const rows = await this.prisma.projectBudgetRequest.findMany({
      where: { companyId, status: 'REQUESTED' },
      select: {
        ...this.SELECT,
        project: {
          select: {
            id: true, name: true, key: true, currency: true,
            estimatedHours: true, budgetAmount: true,
          },
        },
        requestedBy: { select: { id: true, firstName: true, lastName: true, avatarUrl: true, designation: { select: { name: true } } } },
      },
      orderBy: { createdAt: 'desc' },
    });

    // 14 Dec 2026: each person's planned hours today, so the View can show
    // "160h now → 663h after approval" instead of the ask alone.
    const pairs = rows.flatMap((r: any) => (Array.isArray(r.memberHours) ? r.memberHours : [])
      .map((m: any) => ({ projectId: r.project?.id, employeeId: Number(m.employeeId) })))
      .filter((x) => x.projectId && x.employeeId);
    if (!pairs.length) return rows;
    const allocs = await this.prisma.projectAllocation.findMany({
      where: { OR: pairs.map((x) => ({ projectId: x.projectId, employeeId: x.employeeId })) },
      select: { projectId: true, employeeId: true, plannedHours: true },
    });
    const planned = new Map(allocs.map((a) => [`${a.projectId}:${a.employeeId}`, a.plannedHours]));
    // And who they are: photo, code and designation for the View.
    const people = await this.prisma.employee.findMany({
      where: { id: { in: [...new Set(pairs.map((x) => x.employeeId))] } },
      select: { id: true, avatarUrl: true, employeeCode: true, designation: { select: { name: true } } },
    });
    const byId = new Map(people.map((p) => [p.id, p]));
    return rows.map((r: any) => ({
      ...r,
      memberHours: Array.isArray(r.memberHours)
        ? r.memberHours.map((m: any) => {
          const p: any = byId.get(Number(m.employeeId));
          return {
            ...m,
            currentHours: planned.get(`${r.project?.id}:${Number(m.employeeId)}`) ?? 0,
            avatarUrl: p?.avatarUrl ?? null,
            employeeCode: p?.employeeCode ?? null,
            designation: p?.designation?.name ?? null,
          };
        })
        : r.memberHours,
    }));
  }

  async create(
    companyId: number,
    employeeId: number | null,
    role: string,
    projectId: number,
    data: {
      additionalHours?: number | null; additionalBudget?: number | null;
      reason?: string; attachmentUrl?: string; attachmentName?: string;
      /** #23: extra hours per board member. */
      members?: { employeeId: number; hours: number }[];
      /** 12 Dec 2026: the Super Admin's own request is approved straight away. */
      autoApprove?: boolean;
      /** 14 Dec 2026: the task the hours are for (raised from Create task). Kept on each person's entry. */
      taskTitle?: string | null;
    },
  ) {
    const project = await this.loadProject(companyId, projectId);
    // #23 (2 Dec 2026): who needs the extra hours. Board members only; the total follows.
    let memberHours: { employeeId: number; name: string; hours: number }[] | null = null;
    if (Array.isArray(data.members) && data.members.length) {
      const onBoard = new Set((project.members || []).map((m: any) => m.employeeId));
      const clean = new Map<number, number>();
      for (const m of data.members) {
        const id = Number(m?.employeeId), h = Number(m?.hours);
        if (!id || !Number.isFinite(h) || h <= 0) continue;
        if (!onBoard.has(id) && !(data.autoApprove && role === 'SUPERADMIN')) throw new BadRequestException('Extra hours can only be asked for people on this board.');
        clean.set(id, Math.round(((clean.get(id) || 0) + h) * 100) / 100);
      }
      if (clean.size) {
        const emps = await this.prisma.employee.findMany({ where: { id: { in: [...clean.keys()] } }, select: { id: true, firstName: true, lastName: true } });
        const taskTitle = String(data.taskTitle ?? '').trim().slice(0, 200) || undefined;
        memberHours = [...clean.entries()].map(([employeeId, hours]) => { const e = emps.find((x) => x.id === employeeId); return { employeeId, name: e ? `${e.firstName} ${e.lastName || ''}`.trim() : `#${employeeId}`, hours, ...(taskTitle ? { taskTitle } : {}) } as any; });
        data.additionalHours = memberHours.reduce((s, m) => s + m.hours, 0);
      }
    }

    if (!this.managesProject(project, employeeId) && !this.ADMIN_ROLES.includes(role)) {
      throw new ForbiddenException('Only a project manager can request more budget or hours');
    }

    const hours = this.positiveOrNull(data.additionalHours);
    const budget = this.positiveOrNull(data.additionalBudget);
    if (hours == null && budget == null) {
      throw new BadRequestException('Ask for additional hours, additional budget, or both');
    }

    const reason = (data.reason || '').trim();
    if (!reason) {
      throw new BadRequestException('A reason is required — it is what the approver rules on');
    }

    const created = await this.prisma.projectBudgetRequest.create({
      data: {
        projectId, companyId,
        requestedById: employeeId as number,
        additionalHours: hours,
        additionalBudget: budget,
        reason,
        attachmentUrl: data.attachmentUrl?.trim() || null,
        attachmentName: data.attachmentName?.trim() || null,
        ...(memberHours ? { memberHours: memberHours as any } : {}),
      },
      select: this.SELECT,
    });
    if (data.autoApprove && role === 'SUPERADMIN') {
      await this.review(companyId, employeeId, role, (created as any).id, 'APPROVED');
    } else {
      await this.notifyRaised(companyId, projectId, employeeId, created);
    }
    return created;
  }

  /**
   * Null means "not asked for"; zero collapses to null and a negative is
   * refused, because a request to add nothing is not a request and a request
   * to subtract is not this form.
   */
  private positiveOrNull(value: unknown): number | null {
    if (value == null || value === '') return null;
    const n = Number(value);
    if (!Number.isFinite(n)) throw new BadRequestException('Amounts must be numbers');
    if (n < 0) throw new BadRequestException('Ask for an increase, not a reduction');
    return n > 0 ? n : null;
  }

  /**
   * Approve or reject (§25).
   *
   * Approving applies the increase to the project and records both sides of
   * the move in one transaction. Applying without recording would leave a
   * budget that grew for reasons nobody can reconstruct; recording without
   * applying would leave an approval nobody honoured.
   */
  async review(
    companyId: number,
    reviewerEmployeeId: number | null,
    role: string,
    requestId: number,
    decision: 'APPROVED' | 'REJECTED',
    reason?: string,
    edits?: { additionalHours?: number | null; additionalBudget?: number | null; memberHours?: { employeeId: number; hours: number }[] },
    editReason?: string,
  ) {
    // An administrator alone. The technical architect's step belongs to task
    // creation and nowhere else: a budget increase asks whether the company
    // will spend more, which is not a technical question and not theirs to
    // weigh in on.
    if (!this.ADMIN_ROLES.includes(role)) {
      throw new ForbiddenException('Only an administrator approves budget requests');
    }
    if (decision === 'REJECTED' && !reason?.trim()) {
      throw new BadRequestException('A reason is required when rejecting a request');
    }

    const request = await this.prisma.projectBudgetRequest.findFirst({
      where: { id: requestId, companyId },
      select: {
        id: true, projectId: true, status: true, requestedById: true,
        additionalHours: true, additionalBudget: true, memberHours: true,
      },
    });
    if (!request) throw new NotFoundException('Request not found');
    if (request.status !== 'REQUESTED') {
      throw new BadRequestException(`This request is already ${request.status.toLowerCase()}`);
    }

    if (decision === 'REJECTED') {
      const rejected = await this.prisma.projectBudgetRequest.update({
        where: { id: requestId },
        data: {
          status: 'REJECTED',
          reviewedById: reviewerEmployeeId,
          reviewedAt: new Date(),
          rejectionReason: reason!.trim(),
        },
        select: this.SELECT,
      });
      await this.notifyDecided(companyId, request.projectId, request.requestedById, reviewerEmployeeId, request, 'REJECTED', reason!.trim());
      return rejected;
    }

    // Edit & approve. The ask stays in additionalHours / additionalBudget; what
    // was granted is hoursAfter − hoursBefore, so both survive on the row.
    // 14 Dec 2026: the approver may change each person's hours. Only people in
    // the request; the total granted is their sum.
    const asked = Array.isArray(request.memberHours) ? (request.memberHours as any[]) : [];
    let grantedPeople: { employeeId: number; name: string; hours: number }[] | null = null;
    if (edits && Array.isArray(edits.memberHours) && asked.length) {
      const want = new Map(edits.memberHours.map((m) => [Number(m.employeeId), Number(m.hours)]));
      grantedPeople = asked.map((m: any) => {
        const h = want.has(Number(m.employeeId)) ? want.get(Number(m.employeeId))! : Number(m.hours);
        if (!Number.isFinite(h) || h < 0) throw new BadRequestException(`Hours for ${m.name} must be 0 or more`);
        return { employeeId: Number(m.employeeId), name: m.name, hours: Math.round(h * 100) / 100 };
      });
      const total = Math.round(grantedPeople.reduce((t, m) => t + m.hours, 0) * 100) / 100;
      edits = { ...edits, additionalHours: total > 0 ? total : null };
    }
    const granted = {
      additionalHours: edits && edits.additionalHours !== undefined
        ? this.grantedFigure(edits.additionalHours, 'hours') : request.additionalHours,
      additionalBudget: edits && edits.additionalBudget !== undefined
        ? this.grantedFigure(edits.additionalBudget, 'budget') : request.additionalBudget,
    };
    const changes = diffFields(request, granted);
    requireEditReason(changes, editReason);
    if (granted.additionalHours == null && granted.additionalBudget == null) {
      throw new BadRequestException('Grant some hours or some budget, or reject the request');
    }

    const approved = await this.prisma.$transaction(async (tx) => {
      // Read inside the transaction: the figures recorded must be the ones
      // actually moved, not what the project held when the request was raised
      // a week ago.
      const project = await tx.project.findUnique({
        where: { id: request.projectId },
        select: { estimatedHours: true, budgetAmount: true },
      });

      const hoursBefore = project?.estimatedHours ?? null;
      const budgetBefore = project?.budgetAmount ?? null;

      // A null "before" with an increase asked for starts from zero, which is
      // the only sensible reading of "add 500 to nothing".
      const hoursAfter =
        granted.additionalHours == null
          ? hoursBefore
          : (hoursBefore ?? 0) + granted.additionalHours;
      const budgetAfter =
        granted.additionalBudget == null
          ? budgetBefore
          : (budgetBefore ?? 0) + granted.additionalBudget;

      await tx.project.update({
        where: { id: request.projectId },
        data: {
          ...(granted.additionalHours != null && { estimatedHours: hoursAfter }),
          ...(granted.additionalBudget != null && { budgetAmount: budgetAfter }),
        },
      });

      // #23: each person's planned hours go up by their share — only when the
      // hours were granted as asked (an edited total is the approver's to split).
      // Each person's planned hours go up by what was granted to them: the
      // approver's per-person figures, the ask when nothing changed, or — for a
      // one-person request — the edited total.
      const perPerson: any[] = grantedPeople
        ?? (asked.length && granted.additionalHours != null && Math.abs(granted.additionalHours - (request.additionalHours || 0)) < 0.001 ? asked
          : asked.length === 1 && granted.additionalHours != null ? [{ ...asked[0], hours: granted.additionalHours }] : []);
      if (perPerson.length && granted.additionalHours != null) {
        const me = reviewerEmployeeId ? await tx.employee.findUnique({ where: { id: reviewerEmployeeId }, select: { firstName: true, lastName: true } }) : null;
        const byName = me ? `${me.firstName} ${me.lastName || ''}`.trim() : null;
        for (const m of perPerson) {
          const employeeId = Number(m.employeeId), add = Number(m.hours) || 0;
          if (!employeeId || add <= 0) continue;
          const cur = await tx.projectAllocation.findUnique({ where: { projectId_employeeId: { projectId: request.projectId, employeeId } } });
          const next = Math.round(((cur?.plannedHours || 0) + add) * 100) / 100;
          await tx.projectAllocation.upsert({
            where: { projectId_employeeId: { projectId: request.projectId, employeeId } },
            update: { plannedHours: next },
            create: { companyId, projectId: request.projectId, employeeId, plannedHours: next },
          });
          await tx.projectAllocationLog.create({ data: {
            companyId, projectId: request.projectId, employeeId, action: cur ? 'CHANGED' : 'ADDED',
            oldHours: cur?.plannedHours ?? null, newHours: next, reason: `+${add}h via budget request #${requestId}`,
            changedById: reviewerEmployeeId, changedByName: byName,
          } as any });
        }
      }

      await recordApprovalEdit(tx, {
        companyId, actorEmployeeId: reviewerEmployeeId,
        entityType: 'ProjectBudgetRequest', entityId: requestId,
        changes, reason: editReason,
      });

      return tx.projectBudgetRequest.update({
        where: { id: requestId },
        data: {
          status: 'APPROVED',
          reviewedById: reviewerEmployeeId,
          reviewedAt: new Date(),
          rejectionReason: null,
          hoursBefore, hoursAfter, budgetBefore, budgetAfter,
        },
        select: this.SELECT,
      });
    });
    await this.notifyDecided(companyId, request.projectId, request.requestedById, reviewerEmployeeId, request, 'APPROVED');
    return approved;
  }

  /** A granted figure: a positive number, or null for "none of this kind". */
  private grantedFigure(v: number | null, what: string): number | null {
    if (v == null) return null;
    const n = Number(v);
    if (!Number.isFinite(n) || n <= 0) {
      throw new BadRequestException(`The approved ${what} must be a positive number`);
    }
    return n;
  }

  /** A PM withdrawing their own request before anybody has ruled on it. */
  async cancel(companyId: number, employeeId: number | null, role: string, requestId: number) {
    const request = await this.prisma.projectBudgetRequest.findFirst({
      where: { id: requestId, companyId },
      select: { id: true, projectId: true, status: true },
    });
    if (!request) throw new NotFoundException('Request not found');
    if (request.status !== 'REQUESTED') {
      throw new BadRequestException('Only a request still awaiting review can be cancelled');
    }

    const project = await this.loadProject(companyId, request.projectId);
    if (!this.managesProject(project, employeeId) && !this.ADMIN_ROLES.includes(role)) {
      throw new ForbiddenException('Only a project manager can cancel this request');
    }

    return this.prisma.projectBudgetRequest.update({
      where: { id: requestId },
      data: { status: 'CANCELLED' },
      select: this.SELECT,
    });
  }
}
