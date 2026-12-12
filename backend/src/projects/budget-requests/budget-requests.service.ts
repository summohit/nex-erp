import { diffFields, recordApprovalEdit, requireEditReason } from '../../common/approval-edits';
import {
  Injectable, NotFoundException, ForbiddenException, BadRequestException,
} from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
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
  constructor(private prisma: PrismaService) {}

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
    return this.prisma.projectBudgetRequest.findMany({
      where: { companyId, status: 'REQUESTED' },
      select: {
        ...this.SELECT,
        project: {
          select: {
            id: true, name: true, key: true, currency: true,
            estimatedHours: true, budgetAmount: true,
          },
        },
      },
      orderBy: { createdAt: 'desc' },
    });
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
        memberHours = [...clean.entries()].map(([employeeId, hours]) => { const e = emps.find((x) => x.id === employeeId); return { employeeId, name: e ? `${e.firstName} ${e.lastName || ''}`.trim() : `#${employeeId}`, hours }; });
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
    edits?: { additionalHours?: number | null; additionalBudget?: number | null },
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
        id: true, projectId: true, status: true,
        additionalHours: true, additionalBudget: true, memberHours: true,
      },
    });
    if (!request) throw new NotFoundException('Request not found');
    if (request.status !== 'REQUESTED') {
      throw new BadRequestException(`This request is already ${request.status.toLowerCase()}`);
    }

    if (decision === 'REJECTED') {
      return this.prisma.projectBudgetRequest.update({
        where: { id: requestId },
        data: {
          status: 'REJECTED',
          reviewedById: reviewerEmployeeId,
          reviewedAt: new Date(),
          rejectionReason: reason!.trim(),
        },
        select: this.SELECT,
      });
    }

    // Edit & approve. The ask stays in additionalHours / additionalBudget; what
    // was granted is hoursAfter − hoursBefore, so both survive on the row.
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

    return this.prisma.$transaction(async (tx) => {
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
      const perPerson = Array.isArray(request.memberHours) ? (request.memberHours as any[]) : [];
      if (perPerson.length && granted.additionalHours != null && Math.abs(granted.additionalHours - (request.additionalHours || 0)) < 0.001) {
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
