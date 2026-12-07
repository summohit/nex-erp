import { normalisePolicy, probationEndFrom, probationMonthsFor } from '../lifecycle/probation-policy';
import { PayrollMastersService } from '../payroll/masters/payroll-masters.service';
import { PayProfilesService } from '../payroll/pay-profiles/pay-profiles.service';
import { lockJobCapacity, closeFilledJobs } from './job-capacity';
import { Injectable, Logger, NotFoundException, BadRequestException, ForbiddenException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { Prisma } from '@prisma/client';
import { PayrollSettingsService } from '../payroll/payroll-settings.service';
import { LettersService } from '../letters/letters.service';
import { OfferLettersService } from './offer-letters.service';
import { NotificationsService } from '../notifications/notifications.service';
import * as bcrypt from 'bcrypt';
import { temporaryPassword } from '../common/temporary-password';
import { MailService } from '../mail/mail.service';
import { EmployeesService } from '../employees/employees.service';
import { parseIstDateTime } from '../common/timezone.util';

/**
 * Where a salary component sits in the annexure.
 *
 * EARNINGS            — paid to the candidate; sums to gross.
 * DEDUCTIONS          — employer contributions. Not paid out, but a cost to
 *                       the company, so they count towards CTC.
 * EMPLOYEE_DEDUCTIONS — withheld from the candidate's own gross (Employee PF,
 *                       ESIC, professional tax). NOT part of CTC — the company
 *                       has already been charged for this money as gross pay —
 *                       so they only reduce net take-home.
 */
export type AnnexureGroup = 'EARNINGS' | 'DEDUCTIONS' | 'EMPLOYEE_DEDUCTIONS';

export interface AnnexureComponent {
  id: string;
  name: string;
  group: AnnexureGroup;
  kind: 'FIXED' | 'BALANCER';
  monthly: number;
  annual: number;
  included: boolean;
}

@Injectable()
export class ApplicationsService {
  private readonly logger = new Logger(ApplicationsService.name);

  constructor(
    private prisma: PrismaService,
    private payrollSettingsService: PayrollSettingsService,
    private notificationsService: NotificationsService,
    private lettersService: LettersService,
    private offerLettersService: OfferLettersService,
    private mailService: MailService,
    private employeesService: EmployeesService,
    private payrollMasters: PayrollMastersService,
    private payProfiles: PayProfilesService,
  ) {}

  /**
   * The stages that gate progression. NEGOTIATION, ON_HOLD and REJECTED are
   * deliberately absent: they are skippable, so nothing is ever withheld for
   * want of them, and reaching them is never itself blocked.
   */
  private static readonly GATED_STAGES = ['OFFERED', 'HIRED', 'ONBOARDED'];

  /**
   * Every stage a candidate must have passed through before being OFFERED.
   * Phone Screening and Interview used to be required too; they are skippable
   * now (a referral or a known candidate can go straight to an offer), so only
   * Applied — which every candidate has — remains.
   */
  private static readonly MANDATORY_BEFORE_OFFER = ['APPLIED'];

  private static readonly STAGE_LABELS: Record<string, string> = {
    APPLIED: 'Applied',
    PHONE_SCREENING: 'Phone Screening',
    INTERVIEW: 'Interview',
    NEGOTIATION: 'Negotiation',
    OFFERED: 'Offered',
    HIRED: 'Hired',
    ONBOARDED: 'Onboarded',
    ON_HOLD: 'On Hold',
    REJECTED: 'Rejected',
  };

  /** Map any retired status onto a current stage. Mirrors the frontend. */
  private normaliseStage(status?: string | null): string {
    switch (status) {
      case 'NEW': return 'APPLIED';
      case 'REVIEWING':
      case 'SHORTLISTED': return 'PHONE_SCREENING';
      case 'INTERVIEWING': return 'INTERVIEW';
      default: return status || 'APPLIED';
    }
  }

  private stageLabel(key: string): string {
    return ApplicationsService.STAGE_LABELS[key] || key;
  }

  /**
   * Stages this candidate has been through: whatever was recorded, plus the
   * stage they are sitting in right now. Every application starts at APPLIED,
   * so that one is always credited.
   */
  private visitedStages(application: { status: string; completedStages?: string[] }): Set<string> {
    const visited = new Set<string>(['APPLIED']);
    for (const stage of application.completedStages || []) visited.add(this.normaliseStage(stage));
    visited.add(this.normaliseStage(application.status));
    return visited;
  }

  /**
   * The budget the offer is measured against: the candidate's own approved
   * budget, falling back to the job's ceiling.
   *
   * Plenty of jobs carry only one bound — a posted `minSalary` with no
   * `maxSalary` is common — and treating those as "no budget at all" silently
   * disabled the approval rule for them. Whichever bound exists is the ceiling.
   */
  private effectiveProfileBudget(application: any): number | null {
    const candidates = [
      application.profileBudget,
      application.job?.maxSalary,
      application.job?.minSalary,
    ];
    for (const value of candidates) {
      if (value !== null && value !== undefined) return Number(value);
    }
    return null;
  }

  /**
   * Refuse a move that skips a mandatory stage. PHONE_SCREENING, INTERVIEW,
   * NEGOTIATION, ON_HOLD and REJECTED are never required, so they are absent
   * from every check below.
   */
  private assertStageAllowed(application: any, target: string) {
    if (!ApplicationsService.GATED_STAGES.includes(target)) return;

    const visited = this.visitedStages(application);

    const missing = ApplicationsService.MANDATORY_BEFORE_OFFER.filter((s) => !visited.has(s));
    if (missing.length > 0) {
      throw new BadRequestException(
        `Cannot move to ${this.stageLabel(target)} — this candidate has not been through ` +
        `${missing.map((s) => this.stageLabel(s)).join(', ')}.`,
      );
    }

    if ((target === 'HIRED' || target === 'ONBOARDED') && !visited.has('OFFERED')) {
      throw new BadRequestException(
        `Cannot move to ${this.stageLabel(target)} — the candidate must be Offered first.`,
      );
    }

    if (target === 'ONBOARDED' && !visited.has('HIRED')) {
      throw new BadRequestException('Cannot onboard — the candidate must be Hired first.');
    }
  }

  /**
   * An above-budget offer only really gates the hire if the unapproved state
   * blocks HIRED. Checked against the approval status the write is about to
   * leave behind, not the one it started with, so revising the salary down to
   * within budget clears a previous rejection in the same call.
   */
  private assertApprovalClear(stage: string, approvalStatus?: string | null) {
    if (stage !== 'HIRED' && stage !== 'ONBOARDED') return;

    if (approvalStatus === 'PENDING_APPROVAL') {
      throw new BadRequestException(
        'This offer is above the profile budget and is still waiting for approval.',
      );
    }
    if (approvalStatus === 'REJECTED') {
      throw new BadRequestException(
        'The extra payment on this offer was rejected. Revise the offered salary before hiring.',
      );
    }
  }

  async findAll(companyId: number, jobId?: number) {
    const whereClause: any = { companyId };
    if (jobId) {
      whereClause.jobId = jobId;
    }

    const applications = await this.prisma.jobApplication.findMany({
      where: whereClause,
      include: {
        job: {
          select: {
            title: true,
            recruiterId: true,
            // The board's offer modal compares against these, so the list
            // payload has to carry them too — not just findOne's.
            minSalary: true,
            maxSalary: true,
            department: { select: { name: true } },
            designation: { select: { name: true } }
          }
        },
        offerLetter: { select: { status: true } },
      },
      orderBy: { createdAt: 'desc' },
    });
    return applications.map(application => ({ ...application, followUps: this.readCandidateFollowUps(application.answers) }));
  }

  async findOne(id: number, companyId: number) {
    const application = await this.prisma.jobApplication.findFirst({
      where: { id, companyId },
      include: {
        job: {
          select: {
            title: true,
            recruiterId: true,
            departmentId: true,
            designationId: true,
            branchId: true,
            minSalary: true,
            maxSalary: true,
            department: { select: { name: true } },
            designation: { select: { name: true } },
            branch: { select: { name: true, address: true } }
          }
        },
        offerLetter: { select: { status: true } },
      },
    });

    if (!application) {
      throw new NotFoundException(`Application #${id} not found`);
    }
    return { ...application, followUps: this.readCandidateFollowUps(application.answers) };
  }

  /**
   * Compatibility store for candidate follow-ups. The production database role
   * currently cannot create the new table, so records are kept alongside the
   * existing application answer payload without discarding any answers. Once
   * the additive table is deployed this can be migrated transparently.
   */
  private readCandidateFollowUps(answers?: string | null): any[] {
    if (!answers) return [];
    try {
      const parsed = JSON.parse(answers);
      return Array.isArray(parsed?.__candidateFollowUps) ? parsed.__candidateFollowUps : [];
    } catch { return []; }
  }

  private writeCandidateFollowUps(answers: string | null | undefined, followUps: any[]): string {
    let parsed: any;
    try { parsed = answers ? JSON.parse(answers) : []; } catch { parsed = answers || []; }
    if (Array.isArray(parsed)) return JSON.stringify({ answers: parsed, __candidateFollowUps: followUps });
    if (parsed && typeof parsed === 'object') return JSON.stringify({ ...parsed, __candidateFollowUps: followUps });
    return JSON.stringify({ answers: parsed, __candidateFollowUps: followUps });
  }

  /** Extra interview scheduling fields live with the application's other
   * compatibility metadata, preserving existing answers without a schema migration. */
  private async saveInterviewScheduleMeta(applicationId: number, answers: string | null | undefined, interviewId: number, meta: Record<string, any>) {
    let parsed: any;
    try { parsed = answers ? JSON.parse(answers) : {}; } catch { parsed = {}; }
    const base = Array.isArray(parsed) ? { answers: parsed } : (parsed && typeof parsed === 'object' ? parsed : { answers: parsed });
    await this.prisma.jobApplication.update({
      where: { id: applicationId },
      data: { answers: JSON.stringify({ ...base, __interviewScheduleMeta: { ...(base.__interviewScheduleMeta || {}), [String(interviewId)]: { ...((base.__interviewScheduleMeta || {})[String(interviewId)] || {}), ...meta } } }) },
    });
  }

  /** Point 14 (26 Nov 2026): reminders as minutes before the start, several allowed. */
  private reminderOffsets(value: any): number[] | undefined {
    if (value === undefined) return undefined;
    const list = (Array.isArray(value) ? value : [value]).map(Number).filter(n => Number.isFinite(n) && n > 0 && n <= 7 * 24 * 60);
    return [...new Set(list.map(n => Math.round(n)))].sort((a, b) => b - a);
  }

  async getFollowUps(applicationId: number, companyId: number) {
    const app = await this.findOne(applicationId, companyId);
    return app.followUps || [];
  }

  async createFollowUp(applicationId: number, companyId: number, data: any) {
    const app = await this.findOne(applicationId, companyId);
    if (!data?.scheduledAt) throw new BadRequestException('Follow-up date and time are required');
    if (!String(data?.title || '').trim()) throw new BadRequestException('Follow-up title is required');
    // ATS follow-ups belong to the recruiter who owns the job. This keeps the
    // responsibility consistent and avoids an extra HR-assignee choice per row.
    const assignedToId = app.job?.recruiterId || null;
    if (assignedToId) {
      const assignee = await this.prisma.employee.findFirst({ where: { id: assignedToId, companyId } });
      if (!assignee) throw new BadRequestException('Selected HR employee is not available');
    }
    const assignedTo = assignedToId
      ? await this.prisma.employee.findFirst({ where: { id: assignedToId, companyId }, select: { id: true, firstName: true, lastName: true, avatarUrl: true } })
      : null;
    const followUp = { id: Date.now(), applicationId, companyId, title: String(data.title).trim(), type: data.type || 'CALL',
      scheduledAt: new Date(data.scheduledAt).toISOString(), notes: data.notes?.trim() || null,
      status: data.status || 'PENDING', assignedToId, assignedTo, createdAt: new Date().toISOString() };
    const followUps = [...(app.followUps || []), followUp].sort((a: any, b: any) => +new Date(a.scheduledAt) - +new Date(b.scheduledAt));
    await this.prisma.jobApplication.update({ where: { id: applicationId }, data: { answers: this.writeCandidateFollowUps(app.answers, followUps) } });
    return followUp;
  }

  async updateFollowUp(applicationId: number, followUpId: number, companyId: number, data: any) {
    const app = await this.findOne(applicationId, companyId);
    const followUp = (app.followUps || []).find((item: any) => Number(item.id) === followUpId);
    if (!followUp) throw new NotFoundException('Candidate follow-up not found');
    const updated = { ...followUp,
      ...(data.title !== undefined ? { title: String(data.title).trim() } : {}),
      ...(data.type !== undefined ? { type: data.type } : {}), ...(data.notes !== undefined ? { notes: data.notes?.trim() || null } : {}),
      ...(data.status !== undefined ? { status: data.status } : {}),
      ...(data.completionRemarks !== undefined ? { completionRemarks: data.completionRemarks?.trim() || null } : {}),
      ...(data.scheduledAt ? { scheduledAt: new Date(data.scheduledAt).toISOString() } : {}) };
    const followUps = (app.followUps || []).map((item: any) => Number(item.id) === followUpId ? updated : item);
    await this.prisma.jobApplication.update({ where: { id: applicationId }, data: { answers: this.writeCandidateFollowUps(app.answers, followUps) } });
    return updated;
  }

  async updateStatus(
    id: number,
    companyId: number,
    status: string,
    offeredSalary?: number,
    rejectionReason?: string,
    // Captured alongside the salary when an offer is made — both are printed on
    // the generated offer letter ({{joiningDate}} / {{candidateAddress}}).
    joiningDate?: string | Date | null,
    address?: string | null,
    actorUserId?: number,
    // Why the company is paying above the candidate's profile budget. Required
    // whenever the offer exceeds it; ignored otherwise.
    approvalReason?: string | null,
    actorRole?: string | null,
  ) {
    const application = await this.findOne(id, companyId);

    const target = this.normaliseStage(status);
    this.assertStageAllowed(application, target);

    // Once a candidate has signed and accepted their offer, moving them to a
    // terminal/holding lane is an exceptional decision. Enforce it here (not
    // just in the board UI) so direct API calls cannot bypass the authority.
    const offerIsSigned = application.offerLetter?.status === 'ACCEPTED';
    const requiresSuperAdmin = offerIsSigned && ['ON_HOLD', 'REJECTED'].includes(target);
    if (requiresSuperAdmin && String(actorRole || '').toUpperCase() !== 'SUPERADMIN') {
      throw new ForbiddenException(
        'Only a Super Admin can move a candidate with a signed offer letter to On Hold or Rejected.',
      );
    }

    let approvalStatus = application.approvalStatus;
    let finalStatus = status;

    const budget = this.effectiveProfileBudget(application);
    const approvalFields: Record<string, any> = {};

    if (offeredSalary !== undefined && (target === 'HIRED' || target === 'OFFERED')) {
      if (budget !== null && offeredSalary > budget) {
        const reason = (approvalReason || '').trim();
        if (!reason) {
          throw new BadRequestException(
            `This offer is above the candidate's profile budget of ${budget}. ` +
            `Give a reason for the extra payment so it can be sent for approval.`,
          );
        }
        approvalStatus = 'PENDING_APPROVAL';
        // Hold the candidate where they are. Moving them to OFFERED here would
        // tell the board an offer had been made when the money behind it has
        // not been approved yet; approveSalary completes the move instead.
        finalStatus = application.status;
        approvalFields.approvalRequestedStage = target;
        approvalFields.approvalReason = reason;
        // Snapshot the budget in force now, so a later edit to profileBudget
        // never rewrites what the approver is being asked to sign off on.
        approvalFields.approvalBudget = budget;
        approvalFields.approvalRequestedAt = new Date();
        approvalFields.approvalDecidedAt = null;
        approvalFields.approvalDecidedById = null;
      } else {
        // A within-budget revision clears any earlier request outright, so a
        // previous rejection cannot keep blocking the hire.
        approvalStatus = 'APPROVED';
        approvalFields.approvalReason = null;
        approvalFields.approvalBudget = null;
        approvalFields.approvalRequestedStage = null;
        approvalFields.approvalRequestedAt = null;
        approvalFields.approvalDecidedAt = null;
        approvalFields.approvalDecidedById = null;
      }
    }

    this.assertApprovalClear(this.normaliseStage(finalStatus), approvalStatus);

    // Moving to ONBOARDED must actually create the employee, whichever route
    // the user took. Do it before writing the status so a failure surfaces
    // instead of leaving the application claiming an onboarding that never ran.
    let onboarding: { employeeId?: number; lettersIssued?: string[]; alreadyOnboarded?: boolean } | undefined;
    if (finalStatus === 'ONBOARDED' && application.status !== 'ONBOARDED') {
      const emp: any = await this.convertToEmployee(application, companyId, actorUserId);
      onboarding = {
        employeeId: emp?.id,
        lettersIssued: emp?.lettersIssued || [],
        alreadyOnboarded: !!emp?.alreadyOnboarded,
      };
    }

    const updated = await this.prisma.$transaction(async tx => {
      await lockJobCapacity(tx, companyId);
      const result = await tx.jobApplication.update({
      where: { id: application.id },
      data: {
        status: finalStatus,
        // Record the stage actually landed on, so a later move can tell what
        // this candidate has genuinely been through.
        completedStages: this.recordStage(application, finalStatus),
        ...(offeredSalary !== undefined && { offeredSalary }),
        ...(status === 'REJECTED' && { rejectionReason: rejectionReason || null }),
        ...(joiningDate !== undefined && {
          joiningDate: joiningDate ? new Date(joiningDate) : null,
        }),
        ...(address !== undefined && { address: address || null }),
        ...approvalFields,
        approvalStatus
      },
      });
      // 26 Nov 2026 (point 15): rejecting a candidate cancels the rounds they
      // still had open, so every screen shows the same status and reason.
      if (finalStatus === 'REJECTED') {
        await tx.interview.updateMany({
          where: { applicationId: application.id, status: 'SCHEDULED' },
          data: { status: 'CANCELLED', feedback: `Candidate rejected${rejectionReason ? `: ${String(rejectionReason).trim()}` : ''}` },
        });
      }
      await closeFilledJobs(tx, companyId);
      return result;
    });

    if (approvalStatus === 'PENDING_APPROVAL' && application.approvalStatus !== 'PENDING_APPROVAL') {
      await this.notifyBudgetApprovers(updated, companyId, budget, actorUserId);
    }

    return onboarding ? { ...updated, onboarding } : updated;
  }

  /**
   * The candidate's stage history with `stage` appended. Order is preserved and
   * duplicates dropped, so re-entering a stage does not bloat the column.
   */
  private recordStage(application: { status: string; completedStages?: string[] }, stage: string): string[] {
    const history = (application.completedStages || []).map((s) => this.normaliseStage(s));
    const current = this.normaliseStage(application.status);
    const next = this.normaliseStage(stage);
    return [...new Set(['APPLIED', ...history, current, next])];
  }

  /** Tell whoever can approve that an above-budget offer is waiting on them. */
  private async notifyBudgetApprovers(
    application: any,
    companyId: number,
    budget: number | null,
    actorUserId?: number,
  ) {
    try {
      await this.notificationsService.notifyApprovers({
        companyId,
        roles: ['SUPERADMIN', 'ADMIN', 'HR'],
        title: 'Offer above budget needs approval',
        message:
          `${application.fullName} has been offered ${application.offeredSalary}` +
          (budget !== null ? ` against a profile budget of ${budget}` : '') +
          `. Reason: ${application.approvalReason}`,
        type: 'ACTION_REQUIRED',
        linkUrl: '/recruitment/candidates',
        excludeUserId: actorUserId ?? null,
      });
    } catch (error) {
      // A failed notification must not roll back an offer that was saved.
      this.logger.error('Failed to notify budget approvers', error as any);
    }
  }

  /**
   * The candidate's own approved budget. Set on the profile rather than in the
   * offer modal on purpose — a recruiter raising the budget in the same breath
   * as the offer would make the approval gate meaningless.
   */
  async setProfileBudget(id: number, companyId: number, profileBudget: number | null) {
    const application = await this.findOne(id, companyId);
    if (profileBudget !== null && (!Number.isFinite(profileBudget) || profileBudget < 0)) {
      throw new BadRequestException('Profile budget must be a positive amount');
    }
    return this.prisma.jobApplication.update({
      where: { id: application.id },
      data: { profileBudget },
    });
  }

  /**
   * Approve the extra payment and finish the move the recruiter asked for. The
   * candidate has been sitting in their original stage all along, so approving
   * is what actually advances them.
   */
  async approveSalary(id: number, companyId: number, actorUserId?: number) {
    const application = await this.findOne(id, companyId);
    if (application.approvalStatus !== 'PENDING_APPROVAL') {
      throw new BadRequestException('There is no pending approval request on this offer');
    }

    const requested = application.approvalRequestedStage || 'OFFERED';
    // The pipeline rules still apply — approving the money never buys a way
    // past a stage the candidate has not been through.
    this.assertStageAllowed(application, this.normaliseStage(requested));

    return this.prisma.jobApplication.update({
      where: { id: application.id },
      data: {
        approvalStatus: 'APPROVED',
        status: requested,
        completedStages: this.recordStage(application, requested),
        approvalDecidedAt: new Date(),
        approvalDecidedById: actorUserId ?? null,
      },
    });
  }

  /** Every offer whose extra payment is still waiting on an approver. */
  async findPendingApprovals(companyId: number) {
    return this.prisma.jobApplication.findMany({
      where: { companyId, approvalStatus: 'PENDING_APPROVAL' },
      include: {
        job: {
          select: {
            title: true,
            minSalary: true,
            maxSalary: true,
            department: { select: { name: true } },
          },
        },
      },
      orderBy: { approvalRequestedAt: 'asc' },
    });
  }

  async rejectSalary(id: number, companyId: number, actorUserId?: number) {
    const application = await this.findOne(id, companyId);
    if (application.approvalStatus !== 'PENDING_APPROVAL') {
      throw new BadRequestException('There is no pending approval request on this offer');
    }
    return this.prisma.jobApplication.update({
      where: { id: application.id },
      data: {
        approvalStatus: 'REJECTED',
        approvalDecidedAt: new Date(),
        approvalDecidedById: actorUserId ?? null,
      },
    });
  }

  async remove(id: number, companyId: number) {
    const application = await this.findOne(id, companyId);
    return this.prisma.jobApplication.delete({
      where: { id: application.id },
    });
  }

  async onboardCandidate(id: number, companyId: number, actorUserId?: number) {
    const application = await this.findOne(id, companyId);

    if (application.status !== 'HIRED') {
      throw new BadRequestException('Only HIRED candidates can be onboarded');
    }

    this.assertStageAllowed(application, 'ONBOARDED');

    this.assertApprovalClear('ONBOARDED', application.approvalStatus);

    return this.convertToEmployee(application, companyId, actorUserId);
  }

  /**
   * Turn an application into a real User + Employee.
   *
   * Split out from onboardCandidate so that moving a candidate to ONBOARDED by
   * any route — the button, the status dropdown, a kanban drag — creates the
   * employee. Previously only the button did, so the other routes left the
   * application claiming ONBOARDED with no employee behind it.
   */
  private async convertToEmployee(application: any, companyId: number, actorUserId?: number) {
    if (!application.email) {
      throw new BadRequestException('This candidate has no email address, so no employee login can be created');
    }

    const existingUser = await this.prisma.user.findUnique({
      where: { email: application.email },
      include: { employee: { select: { id: true, companyId: true } } },
    });
    if (existingUser) {
      // Already converted: report it rather than failing the caller.
      if (existingUser.employee && existingUser.employee.companyId === companyId) {
        return { ...existingUser.employee, alreadyOnboarded: true, lettersIssued: [] as string[] };
      }
      throw new BadRequestException('A user with this email already exists');
    }

    const [firstName, ...lastNameParts] = application.fullName.split(' ');
    const lastName = lastNameParts.join(' ') || '';

    // A one-off temporary password, emailed to the new joiner, who must replace it
    // on first login (self-service onboarding, 13 Nov 2026).
    const tempPassword = temporaryPassword();
    const hashedPassword = await bcrypt.hash(tempPassword, 10);

    const joinedOn = application.joiningDate ? new Date(application.joiningDate) : new Date();
    const policySetting = await this.prisma.systemSetting.findUnique({ where: { companyId }, select: { probationPolicy: true } });
    const probationMonths = probationMonthsFor(normalisePolicy(policySetting?.probationPolicy), 'PERMANENT');
    const probationEnd = probationMonths > 0 ? probationEndFrom(joinedOn, probationMonths) : null;

    const newEmployee = await this.prisma.$transaction(async (tx) => {
      await lockJobCapacity(tx, companyId);
      const user = await tx.user.create({
        data: {
          email: application.email,
          password: hashedPassword,
          role: 'EMPLOYEE',
          companyId: companyId,
          // HR vouches for the address; the emailed password is the proof of access.
          status: 'ACTIVE',
          emailVerifiedAt: new Date(),
          mustChangePassword: true,
        }
      });

      // The employee ID is given when HR approves onboarding (26 Nov 2026).
      const employee = await tx.employee.create({
        data: {
          firstName,
          lastName,
          phone: application.phone,
          departmentId: application.job?.departmentId || null,
          designationId: application.job?.designationId || null,
          userId: user.id,
          companyId: companyId,
          branchId: application.job?.branchId || null,
          onboardingStatus: 'PENDING',
          selfOnboardingStatus: 'PENDING',
          joiningDate: joinedOn,
          // Probation from the company policy (months by employment category).
          ...(probationEnd ? { probationEndDate: probationEnd, employmentType: 'On Probation' } : {}),
        }
      });

      if (application.resumeUrl) {
        await tx.employeeDocument.create({
          data: {
            employeeId: employee.id,
            fileName: 'Candidate Resume',
            fileUrl: application.resumeUrl
          }
        });
      }

      const defaultTasks = [
        { title: 'Complete your profile details', description: 'Fill out emergency contacts and address' },
        { title: 'Upload ID Proof', description: 'Upload government issued ID card' },
        { title: 'Read Company Handbook', description: 'Review the latest HR policies' }
      ];

      await tx.employeeOnboardingTask.createMany({
        data: defaultTasks.map(t => ({
          employeeId: employee.id,
          title: t.title,
          description: t.description
        }))
      });

      await tx.jobApplication.update({
        where: { id: application.id },
        data: {
          status: 'ONBOARDED',
          completedStages: this.recordStage(application, 'ONBOARDED'),
        }
      });

      await closeFilledJobs(tx, companyId);
      return employee;
    });

    // The signed annexure becomes the new employee's pay profile, from the
    // joining date, so payroll needs no import step and the first payslip
    // matches the offer. Outside the transaction: a profile that can't be
    // created must not undo the hire.
    if (Number(application.offeredSalary) > 0) {
      try {
        await this.payProfileFromAnnexure(companyId, newEmployee.id, application, actorUserId);
      } catch (err) {
        this.logger.error(`Pay profile from offer failed for employee ${newEmployee.id}: ${err}`);
      }
    }

    // Now that the employee exists, issue whatever letters are flagged to go out
    // at onboarding (Joining Letter, Welcome Letter, …). Kept outside the
    // transaction: a letter that fails to render must not undo the hire.
    let letters = { issued: 0, titles: [] as string[] };
    try {
      letters = await this.lettersService.generateOnboardingLetters(
        companyId, newEmployee.id, actorUserId);
    } catch {
      // Onboarding succeeded; letters can be generated manually instead.
    }

    let credentialsEmailed = true;
    try {
      const company = await this.prisma.company.findUnique({ where: { id: companyId }, select: { name: true } });
      await this.mailService.sendOnboardingCredentialsEmail({
        email: application.email,
        name: application.fullName,
        employeeCode: newEmployee.employeeCode || "",
        tempPassword,
        companyName: company?.name,
      });
    } catch (err) {
      credentialsEmailed = false;
      this.logger.error(`Failed to send onboarding credentials email: ${err}`);
    }

    return { ...newEmployee, lettersIssued: letters.titles, credentialsEmailed };
  }

  // ── Compensation Annexure & CTC Structure ──────────────────────────────────
  //
  // The annexure is built from an ordered list of monthly components. Every
  // component carries `group` (EARNINGS = part of gross pay, DEDUCTIONS =
  // employer contributions that still count towards CTC) and `kind`
  // (FIXED = value entered by the recruiter, BALANCER = recomputed last so the
  // rows always add up to the offered CTC). A candidate can have a customised
  // structure persisted on `JobApplication.compensationStructure`; when none
  // exists the company's default percentage split is used.

  /**
   * Normalise raw component input. Every component carries:
   *  - `included`  – a checkbox-style flag; excluded rows are kept (so a
   *                  toggled-off component can be restored later) but are not
   *                  counted in the totals and not shown in the table.
   *  - `kind`      – FIXED (value entered by the recruiter) or BALANCER. A
   *                  single auto row is derived, never authored by the client:
   *                  when the included fixed components don't reach the offered
   *                  monthly CTC, the difference shows as a transparent
   *                  "Balance / Flexible Allowance" row so the annexure always
   *                  adds up. No fixed component is ever silently overwritten.
   *
   * Returns EARNINGS components first, then DEDUCTIONS, plus the derived
   * `annual` (= monthly * 12) on every row.
   */
  private normalizeComponents(
    raw: any[],
    targetMonthly: number,
    /** Auto-balancing switched off by the recruiter: no balancing row at all. */
    noBalancer = false,
  ): AnnexureComponent[] {
    const items: Omit<AnnexureComponent, 'annual'>[] =
      raw.map((c) => {
        const group: AnnexureGroup =
          c?.group === 'DEDUCTIONS' ? 'DEDUCTIONS'
            : c?.group === 'EMPLOYEE_DEDUCTIONS' ? 'EMPLOYEE_DEDUCTIONS'
              : 'EARNINGS';
        const kind: 'FIXED' | 'BALANCER' = c?.kind === 'BALANCER' ? 'BALANCER' : 'FIXED';
        const monthly = Math.max(0, Math.round(Number(c?.monthly) || 0));
        const included = c?.included !== false;
        const id = String(c?.id || `custom_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`).slice(0, 60);
        const name = String(c?.name || 'Allowance').slice(0, 100);
        return { id, name, group, kind, monthly, included };
      });

    // The client never authors a BALANCER row; it is always derived here.
    const fixed = items.filter((c) => c.kind !== 'BALANCER');

    // Employee deductions are withheld from pay the candidate has already been
    // costed for — they are not a cost to the company and must not consume the
    // CTC the balancer is filling, or adding "Employee PF" would silently
    // shrink somebody's allowances by the same amount.
    const includedFixedSum = fixed
      .filter((c) => c.included && c.group !== 'EMPLOYEE_DEDUCTIONS')
      .reduce((sum, c) => sum + c.monthly, 0);

    const balanceMonthly = Math.max(0, targetMonthly - includedFixedSum);
    let withBalance = [...fixed];
    if (balanceMonthly > 0 && !noBalancer) {
      withBalance.push({
        id: 'balance', name: 'Other Allowance (Balancing)',
        group: 'EARNINGS', kind: 'BALANCER', monthly: balanceMonthly, included: true,
      });
    }

    const sorted = [
      ...withBalance.filter((c) => c.group === 'EARNINGS'),
      ...withBalance.filter((c) => c.group === 'DEDUCTIONS'),
      ...withBalance.filter((c) => c.group === 'EMPLOYEE_DEDUCTIONS'),
    ];

    return sorted.map((c) => ({ ...c, annual: c.monthly * 12 }));
  }

  /** Reduces an ordered component list to the annexure response shape. */
  private renderAnnexure(application: any, components: any[]) {
    const visible = components.filter((c) => c.included !== false);
    const earnings = visible.filter((c) => c.group === 'EARNINGS');
    const deductions = visible.filter((c) => c.group === 'DEDUCTIONS');
    const employeeDeductions = visible.filter((c) => c.group === 'EMPLOYEE_DEDUCTIONS');

    const grossMonthly = earnings.reduce((sum, c) => sum + c.monthly, 0);
    const dedMonthly = deductions.reduce((sum, c) => sum + c.monthly, 0);
    const empDedMonthly = employeeDeductions.reduce((sum, c) => sum + c.monthly, 0);
    const grossAnnual = earnings.reduce((sum, c) => sum + c.annual, 0);
    const dedAnnual = deductions.reduce((sum, c) => sum + c.annual, 0);
    const empDedAnnual = employeeDeductions.reduce((sum, c) => sum + c.annual, 0);

    // CTC is gross plus what the employer contributes on top. What the
    // candidate has withheld is already inside gross, so counting it again
    // here would inflate the cost of hiring them.
    const totalMonthly = grossMonthly + dedMonthly;
    const netMonthly = Math.max(0, grossMonthly - empDedMonthly);

    return {
      candidateName: application.fullName,
      jobTitle: application.job?.title || 'Position',
      isCustomized: Array.isArray(application.compensationStructure?.components),
      /** Set when the table was filled from a payroll salary group (the same engine payslips use). */
      salaryGroupCode: application.compensationStructure?.salaryGroupCode ?? null,
      taxRegime: application.compensationStructure?.taxRegime ?? null,
      /** Auto-balancing switched off: the table is exactly what was typed. */
      noBalancer: !!application.compensationStructure?.noBalancer,
      /** This offer's variable pay %; null = company default. */
      variablePayPercent: application.compensationStructure?.variablePayPercent ?? null,
      /** The offer's CTC — what balancing fills to, even when the table totals less. */
      offeredCTC: application.offeredSalary ?? totalMonthly * 12,
      totalCTC: totalMonthly * 12,
      monthlyCTC: totalMonthly,
      components: visible,
      // Every component, including ones toggled off — the edit modal uses this
      // so opting back in restores the previous amount instead of resetting it.
      allComponents: components,
      breakdown: {
        earnings: {
          totalGross: { annual: grossAnnual, monthly: grossMonthly },
        },
        deductions: {
          totalDeductions: { annual: dedAnnual, monthly: dedMonthly },
        },
        employeeDeductions: {
          totalDeductions: { annual: empDedAnnual, monthly: empDedMonthly },
        },
        netPay: {
          annual: netMonthly * 12,
          monthly: netMonthly,
        },
      },
    };
  }

  /** HR's per-candidate switch: annexure table in newly generated letters or not. */
  async setIncludeSalaryAnnexure(id: number, companyId: number, include: boolean) {
    const found = await this.prisma.jobApplication.findFirst({ where: { id, companyId }, select: { id: true } });
    if (!found) throw new NotFoundException('Application not found');
    return this.prisma.jobApplication.update({
      where: { id },
      data: { includeSalaryAnnexure: include },
      select: { id: true, includeSalaryAnnexure: true },
    });
  }

  async generateAnnexure(id: number, companyId: number) {
    const application = await this.findOne(id, companyId);
    if (!application.offeredSalary) {
      throw new BadRequestException('Cannot generate annexure. Salary is not finalized for this application.');
    }

    const ctc = application.offeredSalary;
    const targetMonthly = Math.round(ctc / 12);

    let components: any[];
    if (Array.isArray((application as any).compensationStructure?.components)) {
      components = this.normalizeComponents((application as any).compensationStructure.components, targetMonthly, !!(application as any).compensationStructure.noBalancer);
    } else {
      // The company's standard structure, defined once alongside the offer
      // letter's own table. These used to be derived here from payrollSettings
      // while the letter derived its from offerLetterConfig, so the same
      // candidate had two different Employer PF figures depending on which
      // document you opened. "Other Allowance" is not in the list — it is the
      // balancing row, derived below so the components always reconcile to the
      // offered CTC.
      components = this.normalizeComponents(
        await this.offerLettersService.defaultAnnexureComponents(companyId, ctc),
        targetMonthly,
      );
    }

    return this.renderAnnexure(application, components);
  }

  /**
   * Pay profile from the annexure the candidate signed (11 Nov 2026).
   *
   * Group: the one the annexure was filled from; otherwise the employee
   * group most profiles already use. CTC is the offered CTC and the monthly
   * gross is the annexure's gross. Amounts typed on the annexure (Basic, HRA,
   * Travelling, …) go in as per-person amounts wherever the group lets that
   * line be set per person. Anything the group can't hold is listed in the
   * version's reason so HR sees what the payroll breakup does differently.
   */
  private async payProfileFromAnnexure(companyId: number, employeeId: number, application: any, actorUserId?: number) {
    const cs = application.compensationStructure ?? null;
    const annualCtc = Number(application.offeredSalary);
    const from = (application.joiningDate ? new Date(application.joiningDate) : new Date()).toISOString().slice(0, 10);
    const on = new Date(from);

    let groupCode: string | null = cs?.salaryGroupCode ?? null;
    if (!groupCode) {
      const common = await this.prisma.employeePayProfile.groupBy({
        by: ['salaryGroupCode'], where: { companyId }, _count: { _all: true },
        orderBy: { _count: { salaryGroupCode: 'desc' } },
      }).catch(() => [] as any[]);
      for (const g of common) {
        const grp = await this.prisma.payrollSalaryGroup.findFirst({ where: { companyId, code: g.salaryGroupCode, retiredAt: null, payeeType: 'EMPLOYEE' } });
        if (grp) { groupCode = grp.code; break; }
      }
    }
    if (!groupCode) {
      this.logger.warn(`No salary group for the pay profile of employee ${employeeId}; set it in Pay Profiles.`);
      return;
    }

    // Hand-built annexure: carry its amounts. Group-filled annexures already
    // are the group's breakup, so the group alone reproduces them.
    const comps: any[] = Array.isArray(cs?.components) && !cs?.salaryGroupCode
      ? cs.components.filter((c: any) => c?.included !== false && (c?.group ?? 'EARNINGS') === 'EARNINGS')
      : [];
    let grossMonthly: number | null = null;
    const overrides: Record<string, number> = {};
    const notes: string[] = [];
    if (comps.length) {
      const group = await this.prisma.payrollSalaryGroup.findFirst({
        where: { companyId, code: groupCode, effectiveFrom: { lte: on }, OR: [{ retiredAt: null }, { retiredAt: { gt: on } }] },
        orderBy: { version: 'desc' },
        include: { lines: { include: { component: true } } },
      });
      const typed = comps.reduce((t: number, c: any) => t + (Number(c.monthly) || 0), 0);
      const balance = cs?.noBalancer ? 0 : Math.max(0, Math.round(annualCtc / 12) - typed
        - (cs.components as any[]).filter((c: any) => c?.included !== false && c?.group === 'DEDUCTIONS').reduce((t: number, c: any) => t + (Number(c.monthly) || 0), 0));
      grossMonthly = Math.round(typed + balance) || null;
      const codeFor = (c: any): string | null => {
        const t = `${c.id ?? ''} ${c.name ?? ''}`.toLowerCase();
        if (/basic/.test(t)) return 'BASIC';
        if (/\bhra\b|house rent/.test(t)) return 'HRA';
        if (/travel/.test(t)) return 'TRAVEL_ALLOWANCE';
        if (/medical/.test(t)) return 'MEDICAL_ALLOWANCE';
        if (/other allowance/.test(t)) return 'OTHER_ALLOWANCE';
        const byName = group?.lines.find((l: any) => l.component.name.toLowerCase() === String(c.name ?? '').toLowerCase());
        return byName?.component.code ?? null;
      };
      for (const c of comps) {
        const code = codeFor(c);
        const line = code ? group?.lines.find((l: any) => l.component.code === code) : null;
        const amount = Math.round(Number(c.monthly) || 0);
        if (line && line.overrideAllowed && line.calcType !== 'BALANCING') overrides[code!] = amount;
        else if (!line || line.calcType !== 'BALANCING') notes.push(`${c.name} ₹${amount.toLocaleString('en-IN')}`);
      }
      if (balance > 0) notes.push(`Other Allowance (Balancing) ₹${balance.toLocaleString('en-IN')}`);
    }

    const reason = notes.length
      ? `From the signed annexure at onboarding. Not set per person in ${groupCode} (the group's rules / balancing line cover them): ${notes.join(', ')}`
      : 'From the signed annexure at onboarding';
    const body = {
      salaryGroupCode: groupCode, annualCtc, effectiveFrom: from, grossMonthly,
      taxRegime: cs?.taxRegime ?? null, reason: reason.slice(0, 500), source: 'OFFER',
      overrides: Object.keys(overrides).length ? overrides : null,
    };
    try {
      await this.payProfiles.addVersion(companyId, employeeId, body, actorUserId);
    } catch (err) {
      // Typed amounts the group refuses (e.g. Basic under its minimum): keep CTC and gross.
      this.logger.warn(`Annexure amounts refused for employee ${employeeId} (${err}); creating the profile from CTC and gross only.`);
      await this.payProfiles.addVersion(companyId, employeeId, {
        ...body, overrides: null,
        reason: `From the signed annexure at onboarding — per-person amounts not accepted by ${groupCode}: ${String((err as any)?.message ?? err).slice(0, 200)}`,
      }, actorUserId);
    }
  }

  /**
   * Persist a customised CTC structure for the candidate. The BALANCER row is
   * always recomputed on save so the annexure stays internally consistent.
   */
  async saveAnnexure(id: number, companyId: number, body: any) {
    const application = await this.findOne(id, companyId);
    if (!application.offeredSalary) {
      throw new BadRequestException('Cannot save an annexure. Salary is not finalized for this application.');
    }

    if (!Array.isArray(body?.components) || body.components.length === 0) {
      throw new BadRequestException('At least one salary component is required.');
    }

    const targetMonthly = Math.round(application.offeredSalary / 12);
    const noBalancer = !!body?.noBalancer;
    // The per-offer variable pay % (8 Dec 2026) lives in the same JSON; saving rows keeps it.
    const keepLetterOpts = this.letterOpts((application as any).compensationStructure);
    const components = this.normalizeComponents(body.components, targetMonthly, noBalancer);

    // `annual` is derived from `monthly` and the BALANCER row is re-derived on
    // load, so persist only the fixed rows (including toggled-off ones).
    const persisted = components
      .filter((c: any) => c.kind !== 'BALANCER')
      .map(({ annual, ...c }: any) => c);

    await this.prisma.jobApplication.update({
      where: { id },
      data: { compensationStructure: { ...keepLetterOpts, version: 1, components: persisted, noBalancer } },
    });

    (application as any).compensationStructure = { ...keepLetterOpts, version: 1, components: persisted, noBalancer };
    return this.renderAnnexure(application, components);
  }

  /**
   * Fill the annexure from a payroll salary group — the same engine, formulas,
   * PF/ESI/PT rules and statutory rates the monthly payslip uses — so the offer
   * letter and the first payslip agree. At onboarding the group and CTC become
   * the employee's pay profile.
   */
  async annexureFromSalaryGroup(id: number, companyId: number, groupCode: string, taxRegime?: string) {
    const application = await this.findOne(id, companyId);
    const ctc = Number(application.offeredSalary) || 0;
    if (!(ctc > 0)) throw new BadRequestException('Set the offered salary (annual CTC) first.');
    const code = String(groupCode || '').trim().toUpperCase();
    const onDate = (application as any).joiningDate ? new Date((application as any).joiningDate) : new Date();
    const regime: 'NEW' | 'OLD' = taxRegime === 'OLD' ? 'OLD' : 'NEW'; // New regime unless Old is chosen
    const m = onDate.getMonth() + 1;
    const fy = m >= 4 ? onDate.getFullYear() : onDate.getFullYear() - 1;
    const financialYear = `${fy}-${String((fy + 1) % 100).padStart(2, '0')}`;
    const calc = await this.payrollMasters.prepareCalculator(companyId, code, onDate, { regimeCode: regime, financialYear });
    if (!calc) throw new BadRequestException(`No salary group "${code}" in force on ${onDate.toISOString().slice(0, 10)}.`);
    const out: any = calc.run(ctc);
    const isEmployee = !['CONSULTANT', 'CONTRACTOR'].includes(String(calc.group.payeeType));

    const group = (cat: string): AnnexureGroup | null =>
      cat === 'EARNING' ? 'EARNINGS' : cat === 'EMPLOYER_CONTRIBUTION' ? 'DEDUCTIONS' : cat === 'EMPLOYEE_DEDUCTION' ? 'EMPLOYEE_DEDUCTIONS' : null;
    const raw = out.lines
      // Employees' TDS comes from the tax slabs of the chosen regime (added below), not a group line.
      .filter((l: any) => group(l.category) && !(isEmployee && l.code === 'TDS') && Math.round(l.monthly) > 0)
      .map((l: any) => ({ id: `pg_${l.code}`.toLowerCase(), name: l.name, group: group(l.category), kind: 'FIXED', monthly: Math.round(l.monthly), included: true }));
    if (isEmployee && out.tax && Math.round(out.tax.monthlyTds) > 0) {
      raw.push({ id: 'pg_tds', name: `Income Tax (TDS) — ${regime === 'OLD' ? 'Old' : 'New'} regime, estimate`, group: 'EMPLOYEE_DEDUCTIONS', kind: 'FIXED', monthly: Math.round(out.tax.monthlyTds), included: true });
    }
    if (!raw.length) throw new BadRequestException(`Salary group ${code} gives no lines for this CTC.`);

    const components = this.normalizeComponents(raw, Math.round(ctc / 12));
    const persisted = components.filter((c: any) => c.kind !== 'BALANCER').map(({ annual, ...c }: any) => c);
    const structure = { ...this.letterOpts((application as any).compensationStructure), version: 1, salaryGroupCode: code, taxRegime: regime, components: persisted };
    // An offer built from a salary group always carries its annexure in the letter.
    await this.prisma.jobApplication.update({ where: { id }, data: { compensationStructure: structure, includeSalaryAnnexure: true } });
    (application as any).includeSalaryAnnexure = true;
    (application as any).compensationStructure = structure;
    return this.renderAnnexure(application, components);
  }

  /**
   * Drop a candidate's customised structure and go back to the company's.
   *
   * Without this a saved annexure is a one-way door: the standard structure is
   * only ever used when none is stored, so a structure saved before the
   * company's own changed could never be brought back into line except by
   * editing every row by hand.
   */
  /** Offer-letter options kept beside the annexure rows (variable pay %). */
  private letterOpts(cs: any): Record<string, any> {
    return cs && cs.variablePayPercent != null ? { variablePayPercent: cs.variablePayPercent } : {};
  }

  async resetAnnexure(id: number, companyId: number) {
    const application = await this.findOne(id, companyId);
    if (!application.offeredSalary) {
      throw new BadRequestException('Cannot reset an annexure. Salary is not finalized for this application.');
    }
    const keep = this.letterOpts((application as any).compensationStructure);

    await this.prisma.jobApplication.update({
      where: { id },
      data: { compensationStructure: Object.keys(keep).length ? keep : Prisma.DbNull },
    });

    (application as any).compensationStructure = Object.keys(keep).length ? keep : null;
    return this.generateAnnexure(id, companyId);
  }

  // --- Interview Methods ---

  async getInterviews(applicationId: number, companyId: number) {
    const app = await this.findOne(applicationId, companyId);
    const rows = await this.prisma.interview.findMany({
      where: { applicationId: app.id },
      include: {
        interviewer: { select: { id: true, firstName: true, lastName: true, avatarUrl: true, designation: { select: { name: true } } } }
      },
      orderBy: { scheduledAt: 'asc' }
    });
    // 1 Dec 2026 (#6): who scheduled / completed / cancelled, type, comments.
    let meta: any = {};
    try { meta = JSON.parse(String(app.answers || '{}'))?.__interviewScheduleMeta || {}; } catch { meta = {}; }
    return rows.map((r) => ({ ...r, meta: meta[String(r.id)] || {} }));
  }

  /** Name + role of the person acting, for the interview's record. */
  private async actorStamp(companyId: number, actor?: { userId: number; role: string }) {
    if (!actor?.userId) return null;
    const e = await this.prisma.employee.findFirst({ where: { userId: actor.userId, companyId }, select: { id: true, firstName: true, lastName: true } });
    return { id: e?.id ?? null, name: e ? `${e.firstName} ${e.lastName || ''}`.trim() : 'Unknown', role: actor.role, at: new Date().toISOString() };
  }

  async getMyInterviews(companyId: number, userId: number, role?: string) {
    const isAdmin = role === 'ADMIN' || role === 'SUPERADMIN' || role === 'HR';
    const employee = await this.prisma.employee.findFirst({
      where: { companyId, userId }
    });

    if (!employee && !isAdmin) return [];

    const whereClause: any = { application: { companyId } };
    if (!isAdmin) {
      whereClause.interviewerId = employee!.id;
    }

    return this.prisma.interview.findMany({
      where: whereClause,
      include: {
        interviewer: {
          select: { id: true, firstName: true, lastName: true, avatarUrl: true }
        },
        application: {
          select: {
            id: true,
            fullName: true,
            email: true,
            phone: true,
            resumeUrl: true,
            photoUrl: true,
            experienceYears: true,
            status: true,
            job: { select: { id: true, title: true, department: true } }
          }
        }
      },
      orderBy: { scheduledAt: 'asc' }
    });
  }

  private normalizeUrl(url?: string | null): string | null {
    if (!url) return null;
    const trimmed = url.trim();
    if (!trimmed) return null;
    if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) return trimmed;
    return 'https://' + trimmed;
  }

  async scheduleInterview(applicationId: number, companyId: number, data: any, actor?: { userId: number; role: string }) {
    const scheduledAt = parseIstDateTime(data?.scheduledAt);
    if (!scheduledAt) throw new BadRequestException('A valid interview date and time is required');
    const reminderAt = data?.reminderAt ? parseIstDateTime(data.reminderAt) : null;
    if (data?.reminderAt && !reminderAt) throw new BadRequestException('A valid reminder date and time is required');
    if (reminderAt && reminderAt >= scheduledAt) throw new BadRequestException('The reminder must be before the interview begins');

    const app = await this.findOne(applicationId, companyId);
    const interview = await this.prisma.interview.create({
      data: {
        applicationId: app.id,
        title: data.title,
        scheduledAt,
        durationMins: data.durationMins ? parseInt(data.durationMins, 10) : 30,
        interviewerId: data.interviewerId || null,
        locationUrl: this.normalizeUrl(data.locationUrl),
        status: 'SCHEDULED'
      },
      include: {
        interviewer: { select: { id: true, firstName: true, lastName: true, avatarUrl: true } }
      }
    });

    // A scheduled round belongs in the recruitment flow as well as the
    // interviewer's queue. Never pull candidates backwards from a later stage.
    const currentStage = this.normaliseStage(app.status);
    if (['APPLIED', 'PHONE_SCREENING'].includes(currentStage)) {
      await this.prisma.jobApplication.update({
        where: { id: app.id },
        data: {
          status: 'INTERVIEW',
          completedStages: this.recordStage(app, 'INTERVIEW'),
        },
      });
    }

    await this.saveInterviewScheduleMeta(app.id, app.answers, interview.id, {
      interviewType: data.interviewType || 'VIDEO',
      interviewerComments: data.interviewerComments?.trim() || null,
      candidateComments: data.candidateComments?.trim() || null,
      reminderAt: reminderAt?.toISOString() || null,
      reminderSentAt: null,
      reminderOffsets: this.reminderOffsets(data.reminderOffsets) || [],
      remindersSent: [],
      scheduledBy: await this.actorStamp(companyId, actor),
    });

    const when = interview.scheduledAt.toLocaleString('en-IN', {
      dateStyle: 'medium',
      timeStyle: 'short',
      timeZone: 'Asia/Kolkata',
    });

    // Notify interviewer
    if (interview.interviewerId) {
      await this.notificationsService.notifyEmployees([interview.interviewerId], {
        companyId,
        title: 'Interview Scheduled',
        message: `You are interviewing ${app.fullName} for ${app.job?.title ?? 'a role'} on ${when}.`,
        type: 'ASSIGNMENT',
        linkUrl: '/recruitment/interviews',
      });
    }

    // Notify candidate
    if (app.email && interview.locationUrl) {
      await this.mailService.sendInterviewScheduledEmail(
        app.email, 
        app.fullName, 
        interview.title, 
        when, 
        interview.durationMins, 
        interview.locationUrl!
      );
    }

    return interview;
  }

  async updateInterview(interviewId: number, companyId: number, data: any, actor?: { userId: number; role: string }) {
    const interview = await this.prisma.interview.findUnique({
      where: { id: interviewId },
      include: { application: true }
    });
    if (!interview || interview.application.companyId !== companyId) {
      throw new NotFoundException('Interview not found');
    }
    // HR and admins may change anything. Anyone else must be the interviewer,
    // and may only record the outcome: feedback, rating and status.
    if (actor && !['SUPERADMIN', 'ADMIN', 'HR'].includes(actor.role)) {
      const me = await this.prisma.employee.findFirst({ where: { userId: actor.userId, companyId }, select: { id: true } });
      if (!me || interview.interviewerId !== me.id) {
        throw new ForbiddenException('Only the interviewer, HR or an administrator can update this interview');
      }
      data = { feedback: data?.feedback, rating: data?.rating, status: data?.status };
    }

    // Points 11 and 17 (26 Nov 2026): a reason to cancel, a remark to complete.
    if (data.status && data.status !== interview.status) {
      const note = typeof data.feedback === 'string' ? data.feedback.trim() : '';
      if (data.status === 'CANCELLED' && !note) throw new BadRequestException('Give a reason for cancelling this interview.');
      if (data.status === 'COMPLETED' && !note && !data.rating) throw new BadRequestException('Add a remark before marking this interview completed.');
    }

    const updateData: any = {};
    if (data.status) updateData.status = data.status;
    if (data.rating !== undefined) updateData.rating = data.rating;
    if (data.feedback !== undefined) updateData.feedback = data.feedback;
    if (data.title) updateData.title = data.title;
    if (data.scheduledAt) {
      const scheduledAt = parseIstDateTime(data.scheduledAt);
      if (!scheduledAt) throw new BadRequestException('A valid interview date and time is required');
      updateData.scheduledAt = scheduledAt;
    }
    if (data.durationMins) updateData.durationMins = parseInt(data.durationMins, 10);
    if (data.locationUrl !== undefined) updateData.locationUrl = this.normalizeUrl(data.locationUrl);
    if (data.interviewerId !== undefined) updateData.interviewerId = data.interviewerId;
    // 1 Dec 2026 (#6): remember who changed the status / wrote feedback, and when.
    const stamp = await this.actorStamp(companyId, actor);
    const statusChanged = !!data.status && data.status !== interview.status;
    if (stamp && (statusChanged || data.feedback !== undefined || data.rating !== undefined || data.scheduledAt || data.interviewerId !== undefined)) {
      const extra: any = {};
      if (statusChanged) Object.assign(extra, { statusBy: stamp, statusNote: typeof data.feedback === 'string' ? data.feedback.trim() : null, statusFrom: interview.status });
      if (data.feedback !== undefined || data.rating !== undefined) extra.feedbackBy = stamp;
      if (data.scheduledAt && !statusChanged) extra.rescheduledBy = stamp;
      if (data.interviewerId !== undefined && data.interviewerId !== interview.interviewerId) extra.interviewerChangedBy = stamp;
      await this.saveInterviewScheduleMeta(interview.applicationId, interview.application.answers, interviewId, extra);
      const fresh = await this.prisma.jobApplication.findUnique({ where: { id: interview.applicationId }, select: { answers: true } });
      interview.application.answers = fresh?.answers ?? interview.application.answers;
    }
    const updated = await this.prisma.interview.update({
      where: { id: interviewId },
      data: updateData,
      include: {
        interviewer: { select: { id: true, firstName: true, lastName: true, avatarUrl: true } }
      }
    });
    if (data.reminderOffsets !== undefined) {
      // Moving the interview re-arms its reminders; they are offsets from the new start.
      await this.saveInterviewScheduleMeta(interview.applicationId, interview.application.answers, interviewId, {
        reminderOffsets: this.reminderOffsets(data.reminderOffsets) || [], remindersSent: [],
      });
      const fresh = await this.prisma.jobApplication.findUnique({ where: { id: interview.applicationId }, select: { answers: true } });
      interview.application.answers = fresh?.answers ?? interview.application.answers;
    } else if (data.scheduledAt) {
      await this.saveInterviewScheduleMeta(interview.applicationId, interview.application.answers, interviewId, { remindersSent: [] });
      const fresh = await this.prisma.jobApplication.findUnique({ where: { id: interview.applicationId }, select: { answers: true } });
      interview.application.answers = fresh?.answers ?? interview.application.answers;
    }
    if (data.interviewType !== undefined || data.interviewerComments !== undefined || data.candidateComments !== undefined || data.reminderAt !== undefined) {
      const reminderAt = data.reminderAt ? parseIstDateTime(data.reminderAt) : null;
      if (data.reminderAt && !reminderAt) throw new BadRequestException('A valid reminder date and time is required');
      await this.saveInterviewScheduleMeta(interview.applicationId, interview.application.answers, interviewId, {
        interviewType: data.interviewType || 'VIDEO',
        interviewerComments: data.interviewerComments?.trim() || null,
        candidateComments: data.candidateComments?.trim() || null,
        reminderAt: reminderAt?.toISOString() || null,
        reminderSentAt: null,
      });
    }
    return updated;
  }

  async deleteInterview(interviewId: number, companyId: number) {
    const interview = await this.prisma.interview.findUnique({
      where: { id: interviewId },
      include: { application: true }
    });
    if (!interview || interview.application.companyId !== companyId) {
      throw new NotFoundException('Interview not found');
    }
    return this.prisma.interview.delete({
      where: { id: interviewId }
    });
  }

  // --- Analytics Methods ---

  async getAnalytics(companyId: number) {
    const applications = await this.prisma.jobApplication.findMany({
      where: { companyId },
      select: { status: true, aiScore: true }
    });

    const pipelineCounts = {
      NEW: 0, REVIEWING: 0, SHORTLISTED: 0, INTERVIEWING: 0, OFFERED: 0, HIRED: 0, REJECTED: 0
    };
    let totalScore = 0;
    let scoredCount = 0;

    for (const app of applications) {
      if (pipelineCounts[app.status] !== undefined) {
        pipelineCounts[app.status]++;
      }
      if (app.aiScore !== null && app.aiScore > 0) {
        totalScore += app.aiScore;
        scoredCount++;
      }
    }

    return {
      totalApplications: applications.length,
      pipeline: pipelineCounts,
      averageScore: scoredCount > 0 ? Math.round(totalScore / scoredCount) : 0,
    };
  }

  async getHiringReports(companyId: number) {
    const applications = await this.prisma.jobApplication.findMany({
      where: { companyId },
      select: {
        status: true,
        jobId: true,
        createdAt: true,
        updatedAt: true,
        job: {
          select: {
            id: true,
            title: true,
            type: true,
            status: true,
            totalOpenings: true,
            department: { select: { id: true, name: true } },
            branch: { select: { id: true, name: true } },
            recruiterId: true,
            recruiter: { 
              select: { 
                id: true,
                firstName: true, 
                lastName: true,
                avatarUrl: true,
                user: { select: { email: true } },
                designation: { select: { name: true } },
                department: { select: { name: true } }
              } 
            },
          },
        },
      },
    });

    const perJob: Record<string, { 
      jobId: number; 
      jobTitle: string; 
      department: string;
      branch: string;
      type: string;
      status: string;
      totalOpenings: number;
      total: number; 
      pipeline: Record<string, number> 
    }> = {};
    const perRecruiter: Record<string, { 
      recruiterId: number | null;
      recruiterName: string;
      avatarUrl: string | null;
      email: string | null;
      designation: string | null;
      department: string | null;
      total: number; 
      hired: number 
    }> = {};

    let totalTimeToHireDays = 0;
    let hiredCount = 0;

    for (const app of applications) {
      const jobKey = String(app.jobId);
      if (!perJob[jobKey]) {
        perJob[jobKey] = { 
          jobId: app.jobId, 
          jobTitle: app.job.title, 
          department: app.job.department?.name || 'General',
          branch: app.job.branch?.name || 'Main Office',
          type: app.job.type || 'Full Time',
          status: app.job.status || 'Open',
          totalOpenings: app.job.totalOpenings || 1,
          total: 0, 
          pipeline: {} 
        };
      }
      perJob[jobKey].total++;
      perJob[jobKey].pipeline[app.status] = (perJob[jobKey].pipeline[app.status] || 0) + 1;

      const recruiterKey = app.job.recruiterId ? String(app.job.recruiterId) : 'unassigned';
      const recruiterName = app.job.recruiter
        ? `${app.job.recruiter.firstName} ${app.job.recruiter.lastName}`
        : 'Unassigned';
      if (!perRecruiter[recruiterKey]) {
        perRecruiter[recruiterKey] = { 
          recruiterId: app.job.recruiter?.id || null,
          recruiterName, 
          avatarUrl: app.job.recruiter?.avatarUrl || null,
          email: app.job.recruiter?.user?.email || null,
          designation: app.job.recruiter?.designation?.name || null,
          department: app.job.recruiter?.department?.name || null,
          total: 0, 
          hired: 0 
        };
      }
      perRecruiter[recruiterKey].total++;

      if (app.status === 'HIRED' || app.status === 'ONBOARDED') {
        perRecruiter[recruiterKey].hired++;
        const days = (app.updatedAt.getTime() - app.createdAt.getTime()) / (1000 * 60 * 60 * 24);
        totalTimeToHireDays += days;
        hiredCount++;
      }
    }

    return {
      perJob: Object.values(perJob),
      perRecruiter: Object.values(perRecruiter),
      averageTimeToHireDays: hiredCount > 0 ? Math.round(totalTimeToHireDays / hiredCount) : null,
      timeToHireNote: 'Approximated from application creation to last status update — no status-change history is tracked, so this is a lower bound, not an exact figure.',
    };
  }
}
