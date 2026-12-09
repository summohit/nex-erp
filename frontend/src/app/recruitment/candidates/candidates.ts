import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Component, OnInit, inject, signal, computed, Input, Output, EventEmitter } from '@angular/core';
import { CommonModule, DatePipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { DragDropModule, CdkDrag, CdkDragDrop, moveItemInArray, transferArrayItem } from '@angular/cdk/drag-drop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { HttpClient } from '@angular/common/http';
import { environment } from '../../../environments/environment';
import { CandidatesService, JobApplication, CandidateFollowUp } from '../../services/candidates.service';
import { JobsService, Job } from '../../services/jobs.service';
import { HotToastService } from '@ngneat/hot-toast';
import { AuthService } from '../../services/auth.service';
import { PayrollService } from '../../services/payroll.service';
import {
  LucideX,
  LucideLayoutGrid,
  LucideTable,
  LucideFileText,
  LucideMail,
  LucidePhone,
  LucideLink,
  LucideGlobe,
  LucideBriefcase,
  LucideClock,
  LucideBuilding,
  LucideTrash2,
  LucideSparkles,
  LucideSend,
  LucideInbox,
  LucideEye,
  LucideStar,
  LucideUsers,
  LucideAward,
  LucideCheckCircle,
  LucideXCircle,
  LucideFilter,
  LucideDownload,
  LucideAlertCircle,
  LucideCheckCircle2,
  LucidePenLine,
  LucideCopy,
  LucideExternalLink,
  LucideChevronDown,
  LucideCheck,
  LucideMapPin,
  LucideUser,
  LucideEdit2,
  LucideSearch,
  LucideRotateCcw,
  LucideCirclePlus
} from '@lucide/angular';
import { AgGridAngular } from 'ag-grid-angular';
import { QuillModule } from 'ngx-quill';

/** Mirrors AnnexureGroup on the server (applications.service.ts). */
type AnnexureGroup = 'EARNINGS' | 'DEDUCTIONS' | 'EMPLOYEE_DEDUCTIONS';
import { ColDef, AllCommunityModule, ModuleRegistry, RowClassRules, GridOptions, GridApi } from 'ag-grid-community';
import { SearchableSelectComponent, SearchableSelectOption } from '../../shared/components/searchable-select/searchable-select.component';
import { SkeletonComponent } from '../../shared/components/skeleton/skeleton.component';
import { PageHeaderComponent } from '../../shared/components/page-header/page-header';
import { DatePresetFilterComponent, DatePreset, DateRange, inDateRange } from '../../shared/components/date-preset-filter/date-preset-filter';
import { MasterDataService } from '../../services/master-data.service';
import { DURATION_CHOICES, REMINDER_CHOICES, FALLBACK_ROUNDS, durationLabel, endTimeLabel } from '../shared/interview-options';

ModuleRegistry.registerModules([AllCommunityModule]);

@Component({
  selector: 'app-candidates',
  standalone: true,
  imports: [
    PageHeaderComponent, DatePresetFilterComponent,
    CommonModule, FormsModule, DragDropModule, AgGridAngular, DatePipe, RouterLink, QuillModule,
    LucideX, LucideLayoutGrid, LucideTable, LucideFileText,
    LucideMail, LucidePhone, LucideLink, LucideGlobe, LucideBriefcase,
    LucideClock, LucideBuilding, LucideTrash2, LucideSparkles, LucideSend,
    LucideEye, LucideUsers, LucideAward,
    LucideCheckCircle, LucideXCircle,
    LucideFilter, LucideDownload, LucideAlertCircle, LucideCheckCircle2,
    LucidePenLine, LucideCopy, LucideExternalLink, LucideChevronDown,
    LucideCheck, LucideMapPin, LucideUser,
    LucideEdit2,
    LucideSearch,
    LucideRotateCcw,
    LucideCirclePlus,
    SearchableSelectComponent,
    SkeletonComponent,
  ],
  templateUrl: './candidates.html',
  styleUrls: ['./candidates.css'],
  providers: [DatePipe]
})
export class CandidatesComponent implements OnInit {
  private candidatesService = inject(CandidatesService);
  private masterData = inject(MasterDataService);
  // Points 12–14 (26 Nov 2026): round list from Settings, picked duration, relative reminders.
  readonly durationChoices = DURATION_CHOICES;
  readonly reminderChoices = REMINDER_CHOICES;
  scheduleRoundOptions = signal<string[]>(FALLBACK_ROUNDS);
  durationCustom = signal(false);
  remindersTouched = false;
  durationText(m: number) { return durationLabel(m); }
  /** Searchable round list (27 Nov 2026, point 7): skips rounds this candidate already completed. */
  roundSelectOptions(current?: string): SearchableSelectOption[] {
    const done = new Set(this.interviews().filter(i => i.status === 'COMPLETED').map(i => String(i.title || '').trim().toLowerCase()));
    return this.roundChoicesFor(current)
      .filter(r => r === current || !done.has(r.trim().toLowerCase()))
      .map(r => ({ id: r, name: r }));
  }
  roundChoicesFor(current?: string): string[] {
    const list = this.scheduleRoundOptions();
    return current && !list.includes(current) ? [current, ...list] : list;
  }
  pickDuration(m: number | 'CUSTOM') {
    if (m === 'CUSTOM') { this.durationCustom.set(true); return; }
    this.durationCustom.set(false);
    this.newInterview.update(v => ({ ...v, durationMins: m }));
  }
  interviewEndLabel(): string {
    const v = this.newInterview();
    const mins = Number(v.durationMins) || (this.durationCustom() ? 0 : 30);
    const end = endTimeLabel(v.scheduledAt, mins);
    return mins > 0 ? `${durationLabel(mins)}${end ? ` · ends ${end}` : ''}` : '';
  }
  toggleInterviewReminder(m: number) {
    this.remindersTouched = true;
    const cur: number[] = (this.newInterview() as any).reminderOffsets || [];
    this.newInterview.update(v => ({ ...v, reminderOffsets: cur.includes(m) ? cur.filter(x => x !== m) : [...cur, m] }));
  }
  hasReminder(m: number): boolean { return ((this.newInterview() as any).reminderOffsets || []).includes(m); }
  private payrollService = inject(PayrollService);
  private jobsService = inject(JobsService);
  private toast = inject(HotToastService);
  /** Outcome of the offer email the server sends when a candidate reaches Offered (8 Dec 2026). */
  private offerEmailWatch = this.candidatesService.offerEmail$.pipe(takeUntilDestroyed()).subscribe((o) => {
    if (o.sent) this.toast.success(`Offer letter emailed to ${o.email}. The signing link works for 7 days.`);
    else this.toast.error(`Moved to Offered, but the offer email failed: ${o.error}. Use Download or Re-send.`, { duration: 8000 });
    if (this.selectedApp()?.id === o.applicationId) this.loadOfferLetter(o.applicationId);
  });
  private authService = inject(AuthService);
  private datePipe = inject(DatePipe);
  private http = inject(HttpClient);
  private route = inject(ActivatedRoute);
  private router = inject(Router);

  viewMode = signal<'KANBAN' | 'TABLE'>('KANBAN');
  isLoadingApplications = signal<boolean>(true);
  isLoadingJobs = signal<boolean>(false);
  
  jobs = signal<Job[]>([]);
  selectedJobId = signal<number | null>(null);

  selectedJob = computed(() => {
    const id = this.selectedJobId();
    if (!id) return null;
    return this.jobs().find(j => j.id === id) || null;
  });

  applications = signal<JobApplication[]>([]);
  
  /**
   * The recruitment pipeline, in order. Single source of truth for the Kanban
   * columns, the KPI tiles, the status badges and the table's status filter.
   */
  readonly STAGES: { key: string; label: string; tone: string }[] = [
    { key: 'APPLIED',         label: 'Applied',         tone: 'blue'    },
    { key: 'PHONE_SCREENING', label: 'Phone Screening', tone: 'purple'  },
    { key: 'INTERVIEW',       label: 'Interview',       tone: 'amber'   },
    { key: 'NEGOTIATION',     label: 'Negotiation',     tone: 'orange'  },
    { key: 'OFFERED',         label: 'Offered',         tone: 'emerald' },
    { key: 'HIRED',           label: 'Hired',           tone: 'green'   },
    { key: 'ONBOARDED',       label: 'Onboarded',       tone: 'teal'    },
    { key: 'ON_HOLD',         label: 'On Hold',         tone: 'slate'   },
    { key: 'REJECTED',        label: 'Rejected',        tone: 'red'     },
  ];

  /** One icon per stage for the stat strip (12 Nov 2026). */
  stageIcon(key: string): string[] {
    switch (key) {
      case 'APPLIED': return ['M22 12h-6l-2 3h-4l-2-3H2', 'M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z'];
      case 'PHONE_SCREENING': return ['M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6A19.79 19.79 0 0 1 2.12 4.18 2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.13.96.36 1.9.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.91.34 1.85.57 2.81.7A2 2 0 0 1 22 16.92z'];
      case 'INTERVIEW': return ['M8 2v4', 'M16 2v4', 'M3 10h18', 'M5 4h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z', 'm9 16 2 2 4-4'];
      case 'NEGOTIATION': return ['M12 2v20', 'M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6'];
      case 'OFFERED': return ['M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z', 'M14 2v6h6', 'M16 13H8', 'M16 17H8'];
      case 'HIRED': return ['M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2', 'M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8z', 'm16 11 2 2 4-4'];
      case 'ONBOARDED': return ['M22 11.08V12a10 10 0 1 1-5.93-9.14', 'M22 4 12 14.01l-3-3'];
      case 'ON_HOLD': return ['M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20z', 'M10 15V9', 'M14 15V9'];
      case 'REJECTED': return ['M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20z', 'm15 9-6 6', 'm9 9 6 6'];
      default: return [];
    }
  }
  /** "Pritish Agnihotri", not "PRITISH AGNIHOTRI". */
  displayName(n: string | null | undefined): string {
    return (n || '').toLowerCase().replace(/\b\w/g, c => c.toUpperCase());
  }

  /** Applications grouped by stage key, so the board renders from one loop. */
  byStage = computed<Record<string, JobApplication[]>>(() => {
    const out: Record<string, JobApplication[]> = {};
    for (const s of this.STAGES) out[s.key] = [];
    for (const a of this.filteredApplications()) {
      // Legacy rows may still carry the retired vocabulary.
      const k = this.normaliseStage(a.status);
      (out[k] ||= []).push(a);
    }
    return out;
  });

  stageApps(key: string): JobApplication[] {
    return this.byStage()[key] || [];
  }

  /** Map any retired status onto a current stage. */
  normaliseStage(status: string | undefined): string {
    switch (status) {
      case 'NEW': return 'APPLIED';
      case 'REVIEWING':
      case 'SHORTLISTED': return 'PHONE_SCREENING';
      case 'INTERVIEWING': return 'INTERVIEW';
      default: return status || 'APPLIED';
    }
  }

  stageLabel(key: string): string {
    return this.STAGES.find(s => s.key === this.normaliseStage(key))?.label || key;
  }

  /**
   * Stages a candidate may skip: Phone Screening, Interview and Negotiation are
   * optional, and On Hold / Rejected are detours that must never block the path
   * to onboarding.
   */
  readonly SKIPPABLE_STAGES = ['PHONE_SCREENING', 'INTERVIEW', 'NEGOTIATION', 'ON_HOLD', 'REJECTED'];

  /** Every stage a candidate must have passed through before being Offered. */
  readonly MANDATORY_BEFORE_OFFER = ['APPLIED'];

  /** Stages the candidate has been through, including the one they sit in now. */
  private visitedStages(app: JobApplication): Set<string> {
    const visited = new Set<string>(['APPLIED']);
    for (const stage of app.completedStages || []) visited.add(this.normaliseStage(stage));
    visited.add(this.normaliseStage(app.status));
    return visited;
  }

  /**
   * Mandatory stages this candidate still owes before `target` is reachable.
   * Empty means the move is allowed. Mirrors the backend gate, so the UI can
   * grey out a move the server would reject anyway.
   */
  blockedStagesFor(app: JobApplication, target: string): string[] {
    if (this.SKIPPABLE_STAGES.includes(target)) return [];
    if (!['OFFERED', 'HIRED', 'ONBOARDED'].includes(target)) return [];

    const visited = this.visitedStages(app);
    const missing = this.MANDATORY_BEFORE_OFFER.filter(k => !visited.has(k));

    if ((target === 'HIRED' || target === 'ONBOARDED') && !visited.has('OFFERED')) missing.push('OFFERED');
    if (target === 'ONBOARDED' && !visited.has('HIRED')) missing.push('HIRED');

    return missing;
  }

  /**
   * Why `target` is closed to this candidate, or null when the move is legal.
   * Covers both gates the server applies: mandatory stages, and an above-budget
   * offer that has not been signed off.
   */
  stageBlockReason(app: JobApplication, target: string): string | null {
    const hasSignedOffer = app.offerLetter?.status === 'ACCEPTED';
    const isSuperAdmin = String(this.authService.currentUser()?.role || '').toUpperCase() === 'SUPERADMIN';
    if (hasSignedOffer && ['ON_HOLD', 'REJECTED'].includes(target) && !isSuperAdmin) {
      return 'Only a Super Admin can change a signed offer to On Hold or Rejected';
    }

    const missing = this.blockedStagesFor(app, target);
    if (missing.length > 0) {
      return `Requires ${missing.map(k => this.stageLabel(k)).join(', ')} first`;
    }

    if (target === 'HIRED' || target === 'ONBOARDED') {
      if (app.approvalStatus === 'PENDING_APPROVAL') {
        return 'The above-budget offer is still waiting for approval';
      }
      if (app.approvalStatus === 'REJECTED') {
        return 'The extra payment was rejected — revise the offered salary first';
      }
    }

    return null;
  }

  canMoveTo(app: JobApplication | null, target: string): boolean {
    if (!app) return true;
    return this.stageBlockReason(app, target) === null;
  }

  isTraineeConversion(app: JobApplication): boolean {
    try {
      return !!JSON.parse(app.answers || '{}')?.__traineeConversion?.sourceTraineeId;
    } catch {
      return false;
    }
  }

  /**
   * cdkDropList predicates are re-read on every drag, so the factory is memoised
   * per stage — a fresh arrow function each change-detection pass would make the
   * CDK tear the drop list down mid-drag.
   */
  private dropPredicates = new Map<string, (drag: CdkDrag) => boolean>();

  stageDropPredicate(stageKey: string): (drag: CdkDrag) => boolean {
    let predicate = this.dropPredicates.get(stageKey);
    if (!predicate) {
      predicate = (drag: CdkDrag) => this.canMoveTo(drag.data as JobApplication, stageKey);
      this.dropPredicates.set(stageKey, predicate);
    }
    return predicate;
  }

  /** Tooltip for a stage the candidate cannot legally be moved to yet. */
  blockedStageTooltip(app: JobApplication | null, target: string): string {
    return app ? (this.stageBlockReason(app, target) || '') : '';
  }

  // Detail drawer
  selectedApp = signal<JobApplication | null>(null);
  activeTab = signal<'details' | 'interviews' | 'history'>('details');
  showInterviewForm = signal(false);
  showSalaryPrompt = signal(false);
  pendingStatusChange = signal<{ id: number, status: string } | null>(null);
  offeredSalaryInput = signal<number | null>(null);
  // Both print on the generated offer letter, so they are captured at offer time.
  joiningDateInput = signal<string>('');
  addressInput = signal<string>('');

  pendingCandidate = computed(() => {
    const pending = this.pendingStatusChange();
    if (!pending) return null;
    return this.applications().find(a => a.id === pending.id) || this.selectedApp() || null;
  });

  pendingRejectCandidate = computed(() => {
    const id = this.pendingRejectId();
    if (!id) return null;
    return this.applications().find(a => a.id === id) || this.selectedApp() || null;
  });

  /**
   * The budget the offer is measured against: the candidate's own approved
   * budget, falling back to the job's ceiling when nobody has set one. Mirrors
   * ApplicationsService.effectiveProfileBudget on the server.
   */
  profileBudgetOf(app: JobApplication | null | undefined): number | null {
    if (!app) return null;
    // A job posted with only a floor and no ceiling is common; whichever bound
    // exists is the budget, otherwise the rule silently switches itself off.
    for (const value of [app.profileBudget, app.job?.maxSalary, app.job?.minSalary]) {
      if (value !== null && value !== undefined) return Number(value);
    }
    return null;
  }

  /** True when the budget shown is the job's ceiling rather than a candidate-specific figure. */
  isInheritedBudget(app: JobApplication | null | undefined): boolean {
    return !!app && (app.profileBudget === null || app.profileBudget === undefined);
  }

  pendingProfileBudget = computed(() => this.profileBudgetOf(this.pendingCandidate()));

  /**
   * How far the pending request sits above budget, measured against the budget
   * snapshotted at request time so a later edit cannot move the goalposts.
   */
  approvalOverageOf(app: JobApplication): number {
    const budget = app.approvalBudget ?? this.profileBudgetOf(app);
    if (budget === null || budget === undefined || !app.offeredSalary) return 0;
    return Math.max(0, Number(app.offeredSalary) - Number(budget));
  }

  salaryExceedsBudget = computed(() => {
    const budget = this.pendingProfileBudget();
    const offered = this.offeredSalaryInput();
    if (budget === null || !offered) return false;
    return Number(offered) > budget;
  });

  /** How far above the profile budget the proposed offer sits. */
  budgetOverage = computed(() => {
    const budget = this.pendingProfileBudget();
    const offered = this.offeredSalaryInput();
    if (budget === null || !offered) return 0;
    return Math.max(0, Number(offered) - budget);
  });

  /** Reason for the extra payment — mandatory once the offer is above budget. */
  approvalReasonInput = signal<string>('');

  // ── Pending offer approvals ───────────────────────────────
  // Surfaced at the top of the board so an approver does not have to open each
  // candidate's drawer to find out that money is waiting on them.
  pendingApprovals = signal<JobApplication[]>([]);
  showApprovalsPanel = signal(true);
  decidingApprovalId = signal<number | null>(null);

  loadPendingApprovals() {
    this.candidatesService.getPendingApprovals().subscribe({
      next: (list) => this.pendingApprovals.set(list || []),
      error: () => this.pendingApprovals.set([]),
    });
  }

  /** Approve or reject straight from the queue, without opening the drawer. */
  decideApproval(app: JobApplication, approve: boolean) {
    this.decidingApprovalId.set(app.id);
    const request = approve
      ? this.candidatesService.approveSalary(app.id)
      : this.candidatesService.rejectSalary(app.id);

    request.subscribe({
      next: () => {
        this.decidingApprovalId.set(null);
        this.toast.success(
          approve
            ? `Approved — ${app.fullName} moved to ${this.stageLabel(app.approvalRequestedStage || 'OFFERED')}`
            : `Rejected the extra payment for ${app.fullName}`
        );
        this.loadPendingApprovals();
        this.loadApplications();
        if (this.selectedApp()?.id === app.id) {
          this.candidatesService.getApplication(app.id).subscribe({
            next: (fresh) => this.selectedApp.set(fresh),
            error: () => {},
          });
        }
      },
      error: (err) => {
        this.decidingApprovalId.set(null);
        this.toast.error(err?.error?.message || 'Failed to record the decision');
      },
    });
  }

  /** The modal cannot be submitted without a reason for an above-budget offer. */
  offerSubmitBlocked = computed(() => {
    const amt = this.offeredSalaryInput();
    if (!amt || amt <= 0) return true;
    return this.salaryExceedsBudget() && !this.approvalReasonInput().trim();
  });

  setQuickOfferedSalary(amount: number) {
    this.offeredSalaryInput.set(amount);
  }

  // ── Candidate profile budget ──────────────────────────────
  // Edited on the profile rather than inside the offer modal on purpose: a
  // recruiter who could raise the budget in the same breath as the offer would
  // make the approval gate meaningless.
  editingProfileBudget = signal(false);
  profileBudgetInput = signal<number | null>(null);
  isSavingProfileBudget = signal(false);

  startEditProfileBudget() {
    const app = this.selectedApp();
    this.profileBudgetInput.set(app?.profileBudget ?? null);
    this.editingProfileBudget.set(true);
  }

  cancelEditProfileBudget() {
    this.editingProfileBudget.set(false);
    this.profileBudgetInput.set(null);
  }

  saveProfileBudget() {
    const app = this.selectedApp();
    if (!app) return;
    const value = this.profileBudgetInput();
    this.isSavingProfileBudget.set(true);
    this.candidatesService.setProfileBudget(app.id, value === null || value === undefined ? null : Number(value)).subscribe({
      next: (updated) => {
        this.isSavingProfileBudget.set(false);
        this.editingProfileBudget.set(false);
        this.toast.success('Profile budget updated');
        this.selectedApp.update(a => a ? { ...a, profileBudget: updated.profileBudget } : a);
        this.loadApplications();
      },
      error: (err) => {
        this.isSavingProfileBudget.set(false);
        this.toast.error(err?.error?.message || 'Failed to update profile budget');
      }
    });
  }

  // ── E-signature link sharing ──────────────────────────────
  copiedKey = signal<string | null>(null);

  /** Built client-side so the link always matches the host actually in use. */
  getSigningLink(ol: any): string {
    return `${window.location.origin}${ol?.signingPath || ''}`;
  }

  copyText(value: string, key: string) {
    if (!value) return;
    navigator.clipboard.writeText(value).then(() => {
      this.copiedKey.set(key);
      this.toast.success(key === 'pw' ? 'Password copied' : 'Signing link copied');
      setTimeout(() => { if (this.copiedKey() === key) this.copiedKey.set(null); }, 2000);
    });
  }

  /**
   * Opens the offer modal, seeding the offer-letter fields from whatever the
   * candidate record already has (address falls back to the location they
   * applied with; joining date defaults to two weeks out).
   */
  private openSalaryPrompt(app: JobApplication, status: string) {
    this.pendingStatusChange.set({ id: app.id, status });
    this.offeredSalaryInput.set(app.offeredSalary ?? null);
    this.approvalReasonInput.set(app.approvalReason || '');
    this.addressInput.set(app.address || app.currentLocation || '');

    if (app.joiningDate) {
      this.joiningDateInput.set(app.joiningDate.split('T')[0]);
    } else {
      const d = new Date();
      d.setDate(d.getDate() + 14);
      this.joiningDateInput.set(d.toISOString().split('T')[0]);
    }

    // Salary group + regime: what the annexure (and later the pay profile) is built from.
    const saved = (app as any).compensationStructure;
    this.annexureGroupCode.set(saved?.salaryGroupCode || '');
    this.annexureRegime.set(saved?.taxRegime === 'OLD' ? 'OLD' : 'NEW');
    this.offerSubmitted.set(false);
    this.loadAnnexureGroups();

    this.showSalaryPrompt.set(true);
  }

  /**
   * The salary was settled when the candidate was offered (and negotiated), so
   * moving them on to Hired doesn't ask for it again (13 Nov 2026).
   */
  private offerAlreadyAgreed(app: JobApplication): boolean {
    return Number(app.offeredSalary) > 0 && !!(app as any).compensationStructure?.salaryGroupCode;
  }

  private hireWithAgreedOffer(app: JobApplication) {
    this.candidatesService.updateStatus(
      app.id, 'HIRED', app.offeredSalary ?? undefined, undefined,
      app.joiningDate ? app.joiningDate.split('T')[0] : undefined,
      app.address || undefined,
      app.approvalReason || undefined,
    ).subscribe({
      next: (updatedApp) => {
        this.toast.success(updatedApp.approvalStatus === 'PENDING_APPROVAL'
          ? `Sent for approval — ${updatedApp.fullName} stays in ${this.stageLabel(updatedApp.status)} until it is approved.`
          : `${updatedApp.fullName} moved to Hired with the agreed offer`);
        this.loadPendingApprovals();
        this.loadApplications(false);
        if (this.selectedApp()?.id === updatedApp.id) this.selectedApp.set(updatedApp);
      },
      error: (err) => { this.toast.error(err?.error?.message || 'Failed to update status'); this.loadApplications(false); },
    });
  }

  offerSubmitted = signal(false);
  offerGroupMissing = computed(() => this.offerSubmitted() && !this.annexureGroupCode());

  private loadAnnexureGroups() {
    if (this.annexureGroups().length) return;
    this.payrollService.getPayrollSalaryGroups().subscribe({
      next: (g: any[]) => this.annexureGroups.set(g.map((x) => ({ code: x.code, name: x.name, payeeType: x.payeeType }))),
      error: () => {},
    });
  }

  showRejectPrompt = signal(false);
  pendingRejectId = signal<number | null>(null);
  rejectReasonInput = signal<string>('');
  
  showAnnexureModal = signal(false);
  annexureData = signal<any>(null);
  isLoadingAnnexure = signal(false);
  annexureAppId = signal<number | null>(null);

  // Editable CTC structure state — mirrors the breakdown from the backend but
  // lets the recruiter tweak amounts and add/remove components live.
  annexureEditing = signal(false);
  /** Payroll salary groups, so the offer is split by the same rules as the payslip. */
  annexureGroups = signal<{ code: string; name: string; payeeType: string }[]>([]);
  annexureGroupCode = signal<string>('');
  /** New regime by default; HR can switch to Old. Drives the TDS line and the pay profile. */
  annexureRegime = signal<'NEW' | 'OLD'>('NEW');
  isFillingFromGroup = signal(false);
  isSavingAnnexure = signal(false);
  annexureComponents = signal<any[]>([]);
  annexureCatId = signal('');
  /** A component the catalogue does not carry, named by the recruiter. */
  annexureCustomName = signal('');
  annexureCustomGroup = signal<AnnexureGroup>('EARNINGS');

  annexureEarningsComps = computed(() => this.annexureComponents().filter(c => c.group === 'EARNINGS'));
  annexureDeductionsComps = computed(() => this.annexureComponents().filter(c => c.group === 'DEDUCTIONS'));
  annexureEmployeeDedComps = computed(() => this.annexureComponents().filter(c => c.group === 'EMPLOYEE_DEDUCTIONS'));
  annexureEarningsMonthly = computed(() => this.annexureEarningsComps().filter(c => c.included !== false).reduce((s, c) => s + (Number(c.monthly) || 0), 0));
  annexureDeductionsMonthly = computed(() => this.annexureDeductionsComps().filter(c => c.included !== false).reduce((s, c) => s + (Number(c.monthly) || 0), 0));
  annexureEmployeeDedMonthly = computed(() => this.annexureEmployeeDedComps().filter(c => c.included !== false).reduce((s, c) => s + (Number(c.monthly) || 0), 0));
  /** CTC = gross + employer contributions. What the employee has withheld is
   *  already inside gross, so it is deliberately absent from this sum. */
  annexureTotalMonthly = computed(() => this.annexureEarningsMonthly() + this.annexureDeductionsMonthly());
  /** How far the edited components exceed the offered monthly CTC (0 when they fit). */
  annexureOverCtc = computed(() => Math.max(0, this.annexureTotalMonthly() - this.annexureOfferedMonthly()));
  /** The offer's monthly CTC (what balancing fills to). */
  annexureOfferedMonthly = computed(() => { const d = this.annexureData(); return Math.round((d?.offeredCTC ?? d?.totalCTC ?? 0) / 12); });
  /** With balancing off: how much of the offered CTC the table leaves unallocated. */
  annexureUnderCtc = computed(() => this.annexureNoBalancer() ? Math.max(0, this.annexureOfferedMonthly() - this.annexureTotalMonthly()) : 0);
  annexureNetMonthly = computed(() => Math.max(0, this.annexureEarningsMonthly() - this.annexureEmployeeDedMonthly()));
  annexureTotalAnnual = computed(() => this.annexureTotalMonthly() * 12);

  /** Components the recruiter may add to the structure from the picker. */
  annexureCatalogue: { id: string; group: AnnexureGroup; name: string }[] = [
    { id: 'basic', group: 'EARNINGS', name: 'Basic Salary' },
    { id: 'hra', group: 'EARNINGS', name: 'House Rent Allowance (HRA)' },
    { id: 'special', group: 'EARNINGS', name: 'Special Allowance / Bonus' },
    { id: 'conveyance', group: 'EARNINGS', name: 'Conveyance Allowance' },
    { id: 'medical', group: 'EARNINGS', name: 'Medical Allowance' },
    { id: 'lta', group: 'EARNINGS', name: 'Leave Travel Allowance (LTA)' },
    { id: 'leave-encashment', group: 'EARNINGS', name: 'Leave Encashment' },
    { id: 'performance-bonus', group: 'EARNINGS', name: 'Performance Bonus' },
    { id: 'telephone', group: 'EARNINGS', name: 'Telephone / Reimbursement Allowance' },
    { id: 'fuel', group: 'EARNINGS', name: 'Fuel Allowance' },
    { id: 'shift', group: 'EARNINGS', name: 'Shift Allowance' },
    { id: 'night-shift', group: 'EARNINGS', name: 'Night Shift Allowance' },
    { id: 'education', group: 'EARNINGS', name: 'Education Allowance' },
    { id: 'books', group: 'EARNINGS', name: 'Books & Periodicals' },
    { id: 'uniform', group: 'EARNINGS', name: 'Uniform Allowance' },
    { id: 'relocation', group: 'EARNINGS', name: 'Relocation Allowance' },
    { id: 'other-allowance', group: 'EARNINGS', name: 'Other Allowance' },
    { id: 'pf', group: 'DEDUCTIONS', name: 'Provident Fund (Employer PF)' },
    { id: 'gratuity', group: 'DEDUCTIONS', name: 'Gratuity Allocation' },
    { id: 'esi', group: 'DEDUCTIONS', name: 'Employer ESI' },
    { id: 'health-insurance', group: 'DEDUCTIONS', name: 'Group Health Insurance' },
    { id: 'term-life', group: 'DEDUCTIONS', name: 'Group Term Life' },
    { id: 'other-contribution', group: 'DEDUCTIONS', name: 'Other Employer Contribution' },
    // Withheld from the candidate's own gross — inside CTC already, so these
    // reduce take-home without changing the cost of the hire.
    { id: 'employee-pf', group: 'EMPLOYEE_DEDUCTIONS', name: 'Employee PF' },
    { id: 'employee-esic', group: 'EMPLOYEE_DEDUCTIONS', name: 'Employee ESIC' },
    { id: 'professional-tax', group: 'EMPLOYEE_DEDUCTIONS', name: 'Professional Tax' },
    { id: 'tds', group: 'EMPLOYEE_DEDUCTIONS', name: 'TDS / Income Tax' },
    { id: 'employee-insurance', group: 'EMPLOYEE_DEDUCTIONS', name: 'Insurance Premium (Employee Share)' },
    { id: 'other-employee-deduction', group: 'EMPLOYEE_DEDUCTIONS', name: 'Other Employee Deduction' },
  ];

  offerLetter = signal<any>(null);
  isGeneratingOfferLetter = signal(false);
  isSendingOfferLetter = signal(false);

  // ── Per-candidate offer letter text ──────────────────────────────────────
  showLetterEditor = signal(false);
  isLoadingLetterDraft = signal(false);
  isSavingLetterDraft = signal(false);
  /** The body being edited. Plain property: ngModel on quill-editor writes it. */
  letterDraftBody = '';
  /** The template's own rendering, kept so "revert" needs no second request. */
  letterTemplateBody = signal('');
  letterDraftCustomised = signal(false);
  letterDraftLocked = signal(false);

  readonly letterQuillModules = {
    toolbar: [
      [{ header: [1, 2, 3, false] }],
      ['bold', 'italic', 'underline', 'strike'],
      [{ color: [] }, { background: [] }],
      [{ list: 'ordered' }, { list: 'bullet' }],
      [{ align: [] }],
      [{ indent: '-1' }, { indent: '+1' }],
      ['blockquote', 'link'],
      ['clean'],
    ],
  };
  
  newInterview = signal<any>({});
  editInterviewMode = signal<number | null>(null);
  isSubmittingInterview = signal<boolean>(false);
  attemptedInterviewSubmit = signal<boolean>(false);
  interviews = signal<any[]>([]);
  drawerFollowUps = signal<CandidateFollowUp[]>([]);
  minDate = new Date().toISOString().slice(0, 16);
  employees = signal<any[]>([]);
  parseInt = parseInt;
  Math = Math;

  isEmpDropdownOpen = signal(false);
  empSearchQuery = signal('');

  selectedEmp = computed(() => {
    const id = this.newInterview().interviewerId;
    return this.employees().find(e => e.id === id) || null;
  });

  filteredEmployees = computed(() => {
    const query = this.empSearchQuery().toLowerCase();
    // 4 Dec 2026: people who have left are not offered as interviewers.
    const active = this.employees().filter((e: any) => !e?.user?.status || e.user.status === 'ACTIVE');
    if (!query) return active;
    return active.filter(e => {
      const matchName = `${e.firstName} ${e.lastName}`.toLowerCase().includes(query);
      const matchDept = e.department?.name?.toLowerCase().includes(query);
      const matchRole = e.designation?.name?.toLowerCase().includes(query);
      return matchName || matchDept || matchRole;
    });
  });

  toggleEmpDropdown() {
    this.isEmpDropdownOpen.set(!this.isEmpDropdownOpen());
    if (this.isEmpDropdownOpen()) {
      this.empSearchQuery.set('');
    }
  }

  closeEmpDropdown() {
    this.isEmpDropdownOpen.set(false);
  }

  selectEmpFromDropdown(id: number | null) {
    this.newInterview.update(v => ({ ...v, interviewerId: id || undefined }));
    this.closeEmpDropdown();
  }
  
  parsedAnswers = computed(() => {
    const app = this.selectedApp();
    if (!app || !app.answers) return [];
    try {
      const parsed = JSON.parse(app.answers);
      // Candidate follow-ups are stored beside screening answers until the
      // database migration is available; keep the existing answer UI intact.
      return Array.isArray(parsed) ? parsed : (Array.isArray(parsed?.answers) ? parsed.answers : []);
    } catch {
      return [];
    }
  });

  // Table Setup
  gridApi: GridApi | null = null;
  gridOptions: GridOptions = {
    suppressColumnVirtualisation: true,
    rowBuffer: 15,
    animateRows: false,
    // The page scrolls as needed; keep the grid itself free of nested tracks.
    domLayout: 'autoHeight',
    suppressHorizontalScroll: true,
    isFullWidthRow: (params: any) => !!params.rowNode.data?.__followUpDetail,
    fullWidthCellRenderer: (params: any) => this.renderFollowUpDetailRow(params.data.application),
    getRowHeight: (params: any) => params.data?.__followUpDetail
      ? Math.max(190, 132 + ((params.data.application?.followUps?.length || 0) * 72))
      : 60,
    getRowId: (params: any) => params.data?.__followUpDetail ? `follow-ups-${params.data.application.id}` : String(params.data.id),
  };

  defaultColDef: ColDef = { flex: 1, minWidth: 130, filter: true, sortable: true, resizable: true };

  rowClassRules: RowClassRules = {
    'ats-row-rejected': (p: any) => this.normaliseStage(p.data?.status) === 'REJECTED',
    'ats-row-hired': (p: any) => ['HIRED', 'ONBOARDED'].includes(this.normaliseStage(p.data?.status)),
    'ats-row-offered': (p: any) => this.normaliseStage(p.data?.status) === 'OFFERED',
    'ats-row-interview': (p: any) => this.normaliseStage(p.data?.status) === 'INTERVIEW',
    'ats-row-negotiation': (p: any) => this.normaliseStage(p.data?.status) === 'NEGOTIATION',
    'ats-row-screening': (p: any) => ['PHONE_SCREENING', 'SHORTLISTED', 'REVIEWING'].includes(this.normaliseStage(p.data?.status)),
    'ats-row-on-hold': (p: any) => this.normaliseStage(p.data?.status) === 'ON_HOLD',
    'ats-row-applied': (p: any) => this.normaliseStage(p.data?.status) === 'APPLIED',
  };

  colDefs: ColDef[] = [
    { 
      headerName: 'Candidate', 
      field: 'fullName',
      pinned: 'left',
      lockPinned: true,
      suppressMovable: true,
      width: 280,
      minWidth: 260,
      cellRenderer: (params: any) => {
        if (!params.data) return '';
        const initials = this.getInitials(params.data.fullName);
        const grad = this.getAvatarGradient(params.data.fullName);
        const aiScore = params.data.aiScore;
        const scoreBadge = (aiScore !== undefined && aiScore !== null && aiScore > 0)
          ? `<span class="tbl-cand-ai ${this.getScoreClass(aiScore)}">★ ${aiScore}%</span>`
          : '';
        return `
          <div class="tbl-cand-cell">
            <div class="tbl-cand-avatar" style="background: ${grad};">
              ${initials}
            </div>
            <div class="tbl-cand-meta">
              <div class="tbl-cand-name-row">
                <span class="tbl-cand-name" title="${params.data.fullName}">${params.data.fullName}</span>
                ${scoreBadge}
              </div>
              <div class="tbl-cand-email" title="${params.data.email || ''}">${params.data.email || '—'}</div>
            </div>
          </div>
        `;
      }
    },
    { 
      headerName: 'Position', 
      field: 'jobTitle',
      colId: 'position',
      minWidth: 190,
      flex: 1.2,
      valueGetter: (p) => p.data?.job?.title || 'Unknown',
      cellRenderer: (p: any) => `
        <div class="tbl-position-cell">
          <svg class="tbl-pos-icon" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="7" width="20" height="14" rx="2" ry="2"></rect><path d="M16 21V5a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v16"></path></svg>
          <span class="tbl-position-title" title="${p.value || ''}">${p.value || '—'}</span>
        </div>
      `
    },
    { 
      headerName: 'Department', 
      colId: 'department',
      minWidth: 155,
      flex: 1.0,
      valueGetter: (p) => p.data?.job?.department?.name || 'General',
      cellRenderer: (p: any) => `<span class="tbl-dept-badge">${p.value || 'General'}</span>`
    },
    { 
      headerName: 'Phone', 
      field: 'phone', 
      minWidth: 130,
      flex: 0.85,
      cellRenderer: (p: any) => p.value ? `<span class="tbl-phone">${p.value}</span>` : `<span class="tbl-empty">—</span>`
    },
    {
      headerName: 'Current CTC',
      field: 'currentCtc',
      minWidth: 125,
      flex: 0.8,
      filter: 'agNumberColumnFilter',
      valueFormatter: (p: any) => this.formatCtc(p.value),
      cellRenderer: (p: any) => {
        const ctc = this.formatCtc(p.value);
        return ctc ? `<span class="tbl-ctc-text">${ctc}</span>` : `<span class="tbl-empty">—</span>`;
      }
    },
    {
      headerName: 'Expected CTC',
      field: 'expectedCtc',
      minWidth: 130,
      flex: 0.85,
      filter: 'agNumberColumnFilter',
      valueFormatter: (p: any) => this.formatCtc(p.value),
      cellRenderer: (p: any) => {
        const ctc = this.formatCtc(p.value);
        return ctc ? `<span class="tbl-ctc-text highlight">${ctc}</span>` : `<span class="tbl-empty">—</span>`;
      }
    },
    { 
      headerName: 'Notice Period', 
      field: 'noticePeriod', 
      minWidth: 130,
      flex: 0.85,
      cellRenderer: (p: any) => {
        const np = String(p.value || '').trim();
        if (!np) return '<span class="tbl-empty">—</span>';
        let tone = 'slate';
        const lower = np.toLowerCase();
        if (lower.includes('immediate') || lower.includes('15')) tone = 'emerald';
        else if (lower.includes('30') || lower.includes('1 month')) tone = 'amber';
        return `<span class="tbl-notice-pill tone-${tone}"><span class="notice-dot"></span>${np}</span>`;
      }
    },
    { 
      headerName: 'Location', 
      field: 'currentLocation', 
      minWidth: 145,
      flex: 0.9,
      cellRenderer: (p: any) => {
        const loc = String(p.value || '').trim();
        if (!loc) return '<span class="tbl-empty">—</span>';
        return `<span class="tbl-location"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"></path><circle cx="12" cy="10" r="3"></circle></svg> ${loc}</span>`;
      }
    },
    {
      headerName: 'Status',
      field: 'status',
      minWidth: 150,
      flex: 0.95,
      filter: true,
      valueGetter: (p: any) => this.stageLabel(p.data?.status),
      cellRenderer: (p: any) => this.renderStatusBadge(p.data?.status)
    },
    {
      headerName: 'Next Follow-up', colId: 'nextFollowUp', minWidth: 175, flex: 1,
      valueGetter: (p: any) => this.nextFollowUp(p.data)?.scheduledAt || '',
      cellRenderer: (p: any) => {
        const followUp = this.nextFollowUp(p.data);
        if (!followUp) return '<span class="tbl-empty">No follow-up</span>';
        const overdue = followUp.status === 'PENDING' && new Date(followUp.scheduledAt) < new Date();
        const date = this.datePipe.transform(followUp.scheduledAt, 'dd MMM, h:mm a');
        return `<span class="tbl-notice-pill tone-${overdue ? 'red' : 'purple'}">${overdue ? 'Overdue' : date}</span>`;
      }
    },
    { 
      headerName: 'Applied Date', 
      colId: 'appliedDate',
      minWidth: 130,
      flex: 0.85,
      valueGetter: (p) => this.datePipe.transform(p.data?.createdAt, 'MMM d, y'),
      cellRenderer: (p: any) => p.value ? `<span class="tbl-date">${p.value}</span>` : '<span class="tbl-empty">—</span>'
    },
    {
      headerName: '',
      width: 76,
      minWidth: 76,
      maxWidth: 76,
      flex: 0,
      pinned: 'right',
      lockPinned: true,
      suppressMovable: true,
      sortable: false,
      filter: false,
      cellRenderer: () => `<button class="btn-tbl-more" title="Actions" aria-label="Candidate actions">&#8942;</button>`,
      onCellClicked: (p: any) => this.openActionMenu(p.data, p.event)
    }
  ];

  onGridReady(params: any) {
    this.gridApi = params.api;
    setTimeout(() => {
      this.gridApi?.sizeColumnsToFit();
      this.gridApi?.refreshCells({ force: true });
    }, 50);
  }

  setViewMode(mode: 'KANBAN' | 'TABLE') {
    this.viewMode.set(mode);
    if (mode === 'TABLE') {
      setTimeout(() => {
        if (this.gridApi) {
          this.gridApi.sizeColumnsToFit();
          this.gridApi.refreshCells({ force: true });
        }
      }, 50);
    }
  }

  onRowClicked(event: any) {
    if (event?.data?.__followUpDetail) {
      const action = event?.event?.target?.dataset?.followupAction;
      if (action === 'add') this.openFollowUpModal(event.data.application);
      return;
    }
    // The actions cell has its own menu. It must never trigger the row's
    // default "open application" interaction.
    if (event?.event?.target?.closest?.('.btn-tbl-more')) return;
    if (event && event.data) {
      this.openApplication(event.data);
    }
  }

  /**
   * Drawer-only mode (12 Nov 2026): another page (My Interviews) embeds this
   * component to show the same Application Details drawer without leaving the
   * page. Only the drawer and its pop-ups render; the board does not load.
   */
  @Input() drawerOnly = false;
  @Input() set openApplicationId(id: number | null | undefined) {
    if (!id) return;
    this.candidatesService.getApplication(+id).subscribe({
      next: (app) => this.openApplication(app),
      error: () => { this.toast.error('Application not found'); this.drawerClosed.emit(); },
    });
  }
  @Output() drawerClosed = new EventEmitter<void>();

  ngOnInit() {
    this.masterData.getInterviewRounds(true).subscribe({
      next: (rows) => { if (rows?.length) this.scheduleRoundOptions.set(rows.map(r => r.name)); },
      error: () => { /* keep the built-in list */ },
    });
    if (this.drawerOnly) {
      this.loadJobs();
      this.http.get<any[]>(`${environment.apiUrl}/employees/basic-list`).subscribe({ next: emps => this.employees.set(emps || []), error: () => {} });
      return;
    }
    this.loadJobs();
    this.http.get<any[]>(`${environment.apiUrl}/employees/basic-list`).subscribe({ next: emps => this.employees.set(emps || []), error: () => {} });
    // Company-wide, not per-job: an approver should see everything waiting on
    // them regardless of which job the board is filtered to.
    this.loadPendingApprovals();

    this.route.queryParams.subscribe(params => {
      const qJobId = params['jobId'];
      if (qJobId) {
        this.selectedJobId.set(+qJobId);
      } else {
        this.selectedJobId.set(null);
      }
      this.loadApplications();

      const applicationId = params['applicationId'];
      if (applicationId) {
        this.candidatesService.getApplication(+applicationId).subscribe({
          next: (app) => this.openApplication(app),
          error: () => this.toast.error('Application not found')
        });
      }
    });
  }

  loadJobs() {
    this.isLoadingJobs.set(true);
    this.jobsService.getJobs().subscribe({
      next: (jobs) => {
        this.jobs.set(jobs);
        this.isLoadingJobs.set(false);
      },
      error: (err) => {
        console.error('Failed to load jobs', err);
        this.isLoadingJobs.set(false);
      }
    });
  }

  loadApplications(showSkeleton = true) {
    if (showSkeleton) {
      this.isLoadingApplications.set(true);
    }
    const jobId = this.selectedJobId() || undefined;
    this.candidatesService.getApplications(jobId).subscribe({
      next: (apps) => {
        this.applications.set(apps);
        // Keep an expanded inline panel connected to the fresh row so a newly
        // saved or completed follow-up appears immediately in its table.
        const expandedId = this.expandedFollowUpApp()?.id;
        if (expandedId) {
          this.expandedFollowUpApp.set(apps.find(app => app.id === expandedId) || null);
        }
        this.isLoadingApplications.set(false);
      },
      error: (err) => {
        this.toast.error('Failed to load applications');
        this.isLoadingApplications.set(false);
      }
    });
  }

  // Analytics
  showAnalytics = signal<boolean>(false);
  analyticsData = signal<any>(null);

  onFilterChange() {
    const jobId = this.selectedJobId();
    this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { jobId: jobId || null },
      queryParamsHandling: 'merge'
    });
    this.loadApplications();
  }

  clearJobFilter() {
    this.selectedJobId.set(null);
    this.onFilterChange();
  }

  openAnalytics() {
    this.candidatesService.getAnalytics().subscribe({
      next: (data) => {
        this.analyticsData.set(data);
        this.showAnalytics.set(true);
      },
      error: () => this.toast.error('Failed to load analytics')
    });
  }

  closeAnalytics() {
    this.showAnalytics.set(false);
  }

  getDonutSegments(data: any) {
    if (!data || !data.totalApplications) return [];
    const total = data.totalApplications;
    const stages = [
      { label: 'New', count: data.pipeline.NEW || 0, color: '#2563eb' },
      { label: 'Reviewing', count: data.pipeline.REVIEWING || 0, color: '#8b5cf6' },
      { label: 'Shortlisted', count: data.pipeline.SHORTLISTED || 0, color: '#1373e5' },
      { label: 'Interviewing', count: data.pipeline.INTERVIEWING || 0, color: '#6b3fd6' },
      { label: 'Offered / Hired', count: (data.pipeline.OFFERED || 0) + (data.pipeline.HIRED || 0), color: '#10b981' },
      { label: 'Rejected', count: data.pipeline.REJECTED || 0, color: '#1373e5' },
    ];

    const circumference = 251.32; // 2 * PI * 40
    let currentOffset = 0;

    return stages.map(stage => {
      const pct = total > 0 ? stage.count / total : 0;
      const strokeDasharray = `${pct * circumference} ${circumference}`;
      const strokeDashoffset = -currentOffset;
      currentOffset += pct * circumference;
      return {
        ...stage,
        pct: Math.round(pct * 100),
        strokeDasharray,
        strokeDashoffset
      };
    });
  }

  exportCSV() {
    const apps = this.applications();
    if (apps.length === 0) return;
    
    let csvContent = 'data:text/csv;charset=utf-8,';
    csvContent += 'ID,Name,Email,Phone,Applied For,Status,Experience,Notice Period,AI Score,Applied Date\n';
    
    apps.forEach(app => {
      const row = [
        app.id,
        `"${app.fullName}"`,
        `"${app.email}"`,
        `"${app.phone}"`,
        `"${app.job?.title || ''}"`,
        app.status,
        `"${app.experienceYears || ''}"`,
        `"${app.noticePeriod || ''}"`,
        app.aiScore || '',
        `"${this.datePipe.transform(app.createdAt, 'medium')}"`
      ];
      csvContent += row.join(',') + '\n';
    });
    
    const encodedUri = encodeURI(csvContent);
    const link = document.createElement('a');
    link.setAttribute('href', encodedUri);
    link.setAttribute('download', `candidates_export_${new Date().getTime()}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  }

  // --- Kanban Logic ---

  drop(event: CdkDragDrop<JobApplication[]>, newStatus: string) {
    if (event.previousContainer === event.container) {
      moveItemInArray(event.container.data, event.previousIndex, event.currentIndex);
    } else {
      transferArrayItem(
        event.previousContainer.data,
        event.container.data,
        event.previousIndex,
        event.currentIndex,
      );
      
      const movedItem = event.container.data[event.currentIndex];

      // Refuse the move and snap the board back rather than letting the server
      // reject it after the card has already jumped.
      const blocked = this.stageBlockReason(movedItem, newStatus);
      if (blocked) {
        this.toast.error(`${movedItem.fullName} cannot move to ${this.stageLabel(newStatus)} — ${blocked.toLowerCase()}.`);
        this.loadApplications(false);
        return;
      }

      if (newStatus === 'HIRED' && this.offerAlreadyAgreed(movedItem)) {
        this.hireWithAgreedOffer(movedItem);
      } else if (newStatus === 'HIRED' || newStatus === 'OFFERED') {
        this.openSalaryPrompt(movedItem, newStatus);
      } else if (newStatus === 'REJECTED') {
        this.pendingRejectId.set(movedItem.id);
        this.rejectReasonInput.set('');
        this.showRejectPrompt.set(true);
      } else {
        movedItem.status = newStatus;
        this.candidatesService.updateStatus(movedItem.id, newStatus).subscribe({
          next: () => {
            this.toast.success(`Moved ${movedItem.fullName} to ${newStatus}`);
            this.loadApplications(false); 
          },
          error: () => {
            this.toast.error('Failed to update status');
            this.loadApplications(false); 
          }
        });
      }
    }
  }

  submitSalaryPrompt() {
    const pending = this.pendingStatusChange();
    if (!pending) return;
    this.offerSubmitted.set(true);
    if (!this.annexureGroupCode()) { this.toast.error('Pick a salary group'); return; }
    const groupCode = this.annexureGroupCode();
    const regime = this.annexureRegime();

    this.candidatesService.updateStatus(
      pending.id,
      pending.status,
      this.offeredSalaryInput() || undefined,
      undefined,
      this.joiningDateInput() || undefined,
      this.addressInput() || undefined,
      this.salaryExceedsBudget() ? this.approvalReasonInput().trim() : undefined,
    ).subscribe({
      next: (updatedApp) => {
        if (updatedApp.approvalStatus === 'PENDING_APPROVAL') {
          this.toast.success(
            `Sent for approval — ${updatedApp.fullName} stays in ${this.stageLabel(updatedApp.status)} until it is approved.`
          );
        } else {
          this.toast.success(`Moved to ${this.stageLabel(updatedApp.status)}`);
        }
        // Build the annexure from the chosen group and regime, so the letter matches the payslip.
        this.candidatesService.annexureFromGroup(updatedApp.id, groupCode, regime).subscribe({
          next: () => this.toast.success(`Annexure built from ${groupCode} (${regime === 'OLD' ? 'Old' : 'New'} regime)`),
          error: (e) => this.toast.error(e?.error?.message || 'Offer saved, but the annexure could not be built — use View Offer Annexure'),
        });
        this.closeSalaryPrompt();
        this.loadPendingApprovals();
        this.loadApplications(false);
        if (this.selectedApp()?.id === updatedApp.id) {
           this.selectedApp.set(updatedApp);
        }
      },
      error: (err) => {
        this.toast.error(err?.error?.message || 'Failed to update status');
        this.closeSalaryPrompt();
        this.loadApplications(false);
      }
    });
  }

  closeSalaryPrompt() {
    this.showSalaryPrompt.set(false);
    this.pendingStatusChange.set(null);
    this.offeredSalaryInput.set(null);
    this.approvalReasonInput.set('');
    this.joiningDateInput.set('');
    this.addressInput.set('');
    this.loadApplications(false); // Revert kanban UI if canceled
  }

  submitRejectPrompt() {
    const id = this.pendingRejectId();
    if (!id) return;

    this.candidatesService.updateStatus(id, 'REJECTED', undefined, this.rejectReasonInput().trim() || undefined).subscribe({
      next: (updatedApp) => {
        this.toast.success('Application rejected');
        this.closeRejectPrompt();
        this.loadApplications(false);
        if (this.selectedApp()?.id === updatedApp.id) {
          this.selectedApp.set(updatedApp);
        }
      },
      error: () => {
        this.toast.error('Failed to reject application');
        this.closeRejectPrompt();
        this.loadApplications(false);
      }
    });
  }

  closeRejectPrompt() {
    this.showRejectPrompt.set(false);
    this.pendingRejectId.set(null);
    this.rejectReasonInput.set('');
    this.loadApplications(false); // Revert kanban UI if canceled
  }

  // --- Detail Drawer ---

  openApplication(app: JobApplication) {
    this.selectedApp.set(app);
    this.activeTab.set('details');
    this.showInterviewForm.set(false);
    this.editInterviewMode.set(null);
    this.newInterview.set({});
    
    // Load interviews if already fetched, or fetch them
    this.loadInterviews(app.id);
    this.loadDrawerFollowUps(app.id);
    this.loadOfferLetter(app.id);

    // Also load employees for interviewer dropdown if not loaded
    if (this.employees().length === 0) {
      this.http.get<any[]>(`${environment.apiUrl}/employees/basic-list`).subscribe(emps => {
        this.employees.set(emps);
      });
    }
  }

  closeDrawer() {
    if (this.drawerOnly) this.drawerClosed.emit();
    this.selectedApp.set(null);
    this.offeredSalaryInput.set(null);
    this.offerLetter.set(null);
  }

  loadOfferLetter(applicationId: number) {
    this.candidatesService.getOfferLetter(applicationId).subscribe({
      next: (letter) => this.offerLetter.set(letter),
      error: () => this.offerLetter.set(null)
    });
  }

  generateOfferLetter() {
    const app = this.selectedApp();
    if (!app) return;

    const letter = this.offerLetter();
    if (letter && letter.status === 'ACCEPTED') {
      this.toast.error('This offer is already signed. Withdraw it before issuing revised terms.');
      return;
    }
    if (letter && (letter.status === 'SENT' || letter.viewedAt)) {
      const ok = confirm(
        'Rebuild this offer letter from the current CTC and joining date?\n\n' +
        'The candidate keeps the same signing link, but any copy they have already ' +
        'opened will be replaced by the revised terms.');
      if (!ok) return;
    }

    // Ask for variable pay % and signatory first (8 Dec 2026).
    const ad: any = this.annexureData();
    const pct = ad && this.annexureAppId() === app.id && ad.variablePayPercent != null ? ad.variablePayPercent : 0;
    this.genVariablePct.set(pct);
    // Point 5 (9 Dec 2026): Shaila Badar is preselected; HR can still pick someone else.
    const shaila: any = this.signatoryOptions().find((p: any) => /^shaila\s+badar$/i.test(String(p.name || '').trim()));
    const remembered = Number(localStorage.getItem('offerLetterSignatoryId')) || null;
    this.genSignatoryId.set(shaila?.id ?? remembered);
    this.showGenerateDialog.set(true);
  }

  showGenerateDialog = signal(false);
  genVariablePct = signal<number>(0);
  genSignatoryId = signal<number | null>(null);
  // Point 4 (9 Dec 2026): type a name to find the signatory.
  signatorySearch = signal('');
  signatoryPickerOpen = signal(false);
  filteredSignatoryOptions = computed(() => {
    const q = this.signatorySearch().toLowerCase().trim();
    const list = this.signatoryOptions();
    return q ? list.filter((p: any) => `${p.name} ${p.designation || ''}`.toLowerCase().includes(q)) : list;
  });
  signatoryLabel = computed(() => {
    const p: any = this.signatoryOptions().find((x: any) => x.id === this.genSignatoryId());
    return p ? p.name + (p.designation ? ' — ' + p.designation : '') : '';
  });
  selectedSignatory = computed<any>(() => this.signatoryOptions().find((x: any) => x.id === this.genSignatoryId()) || null);
  pickSignatory(id: number | null) { this.genSignatoryId.set(id); this.signatoryPickerOpen.set(false); this.signatorySearch.set(''); }

  /** Staff who can sign, sorted by name. */
  signatoryOptions = computed(() =>
    this.employees()
      .filter((e: any) => !e?.user?.status || e.user.status === 'ACTIVE')
      .map((e: any) => ({ id: e.id, name: [e.firstName, e.lastName].filter(Boolean).join(' ') || e.fullName || `#${e.id}`, designation: e.designation?.name || e.designation || '', avatarUrl: e.avatarUrl || null, initials: ((e.firstName || '?').charAt(0) + (e.lastName || '').charAt(0)).toUpperCase() }))
      .sort((a: any, b: any) => a.name.localeCompare(b.name)));

  /** A full postal address has a house/street part and a PIN code, not just a city. */
  addressLooksIncomplete(app: any): boolean {
    const a = String(app?.address || app?.currentLocation || '').trim();
    return !a || !/\b\d{6}\b/.test(a) || a.split(',').filter(x => x.trim()).length < 3;
  }

  confirmGenerateOfferLetter() {
    const app = this.selectedApp();
    if (!app) return;
    const pct = Number(this.genVariablePct());
    if (!Number.isFinite(pct) || pct < 0 || pct > 100) {
      this.toast.error('Variable pay % must be between 0 and 100.');
      return;
    }
    const signer = this.genSignatoryId();
    if (!signer) {
      this.toast.error('Pick who signs the letter.');
      return;
    }
    localStorage.setItem('offerLetterSignatoryId', String(signer));
    this.showGenerateDialog.set(false);

    this.isGeneratingOfferLetter.set(true);
    this.candidatesService.generateOfferLetter(app.id, { variablePayPercent: pct, signatoryEmployeeId: signer }).subscribe({
      next: (letter) => {
        this.offerLetter.set(letter);
        this.isGeneratingOfferLetter.set(false);
        this.toast.success('Offer letter generated');
      },
      error: (err) => {
        this.isGeneratingOfferLetter.set(false);
        this.toast.error(err?.error?.message || 'Failed to generate offer letter');
      }
    });
  }

  /** The signing link works 7 days from its latest email (8 Dec 2026). */
  linkExpiry(ol: any): Date | null {
    return ol?.linkSentAt ? new Date(new Date(ol.linkSentAt).getTime() + 7 * 86400000) : null;
  }
  linkExpired(ol: any): boolean {
    const e = this.linkExpiry(ol);
    return !!e && e.getTime() < Date.now();
  }

  sendOfferLetter() {
    const app = this.selectedApp();
    const letter = this.offerLetter();
    if (!app || !letter) return;
    if (!app.email) { this.toast.error('This candidate has no email address on file'); return; }

    const resend = letter.status === 'SENT' || letter.status === 'VIEWED';
    const prompt = resend
      ? `Re-send the offer letter to ${app.email}? They will get the same signing link, working for another 7 days.`
      : `Email the offer letter to ${app.fullName} at ${app.email}?`;
    if (!confirm(prompt)) return;

    this.isSendingOfferLetter.set(true);
    this.candidatesService.sendOfferLetter(app.id).subscribe({
      next: (res) => {
        this.isSendingOfferLetter.set(false);
        this.toast.success(`Offer letter sent to ${res.email}`);
        // Sending moves a draft to SENT, so refresh the letter state.
        this.candidatesService.getOfferLetter(app.id).subscribe({
          next: (l) => this.offerLetter.set(l),
        });
      },
      error: (err) => {
        this.isSendingOfferLetter.set(false);
        this.toast.error(err?.error?.message || 'Failed to send the offer letter');
      }
    });
  }

  viewAnnexure(applicationId: number) {
    this.annexureAppId.set(applicationId);
    this.annexureEditing.set(false);
    this.annexureComponents.set([]);
    this.annexureCatId.set('');
    this.isLoadingAnnexure.set(true);
    this.showAnnexureModal.set(true);
    if (!this.annexureGroups().length) {
      this.payrollService.getPayrollSalaryGroups().subscribe({
        next: (g: any[]) => this.annexureGroups.set(g.map((x) => ({ code: x.code, name: x.name, payeeType: x.payeeType }))),
        error: () => {},
      });
    }
    this.candidatesService.getAnnexure(applicationId).subscribe({
      next: (data) => {
        this.annexureData.set(data);
        this.annexureGroupCode.set(data?.salaryGroupCode || '');
        this.annexureRegime.set(data?.taxRegime === 'OLD' ? 'OLD' : 'NEW');
        this.isLoadingAnnexure.set(false);
      },
      error: (err) => {
        console.error('Failed to load annexure', err);
        this.toast.error(err.error?.message || 'Failed to load annexure');
        this.closeAnnexureModal();
      }
    });
  }

  /** Replace the table with the salary group's breakup for the offered CTC. */
  fillAnnexureFromGroup() {
    const id = this.annexureAppId();
    const code = this.annexureGroupCode();
    if (!id) return;
    if (!code) { this.toast.error('Pick a salary group'); return; }
    const d = this.annexureData();
    if (d?.isCustomized && !d?.salaryGroupCode && !confirm('This replaces the edited salary table with the salary group\'s breakup. Continue?')) return;
    this.isFillingFromGroup.set(true);
    this.candidatesService.annexureFromGroup(id, code, this.annexureRegime()).subscribe({
      next: (data) => {
        this.annexureData.set(data);
        this.annexureEditing.set(false);
        this.isFillingFromGroup.set(false);
        this.toast.success(`Salary table filled from ${code} — same rules as payroll`);
      },
      error: (err) => {
        this.isFillingFromGroup.set(false);
        this.toast.error(err?.error?.message || 'Could not fill from the salary group');
      },
    });
  }

  closeAnnexureModal() {
    this.showAnnexureModal.set(false);
    this.annexureData.set(null);
    this.annexureAppId.set(null);
    this.annexureComponents.set([]);
    this.annexureEditing.set(false);
    this.isLoadingAnnexure.set(false);
  }

  /** Read-mode helpers — group the visible (included) components for the two table sections. */
  annexureEarnings(d: any): any[] {
    return d?.components?.filter((c: any) => c.group === 'EARNINGS' && c.included !== false) ?? [];
  }

  /** Employee-side deductions on a saved annexure (read mode). */
  annexureEmployeeDeductions(d: any): any[] {
    return (d?.components || []).filter((c: any) => c.group === 'EMPLOYEE_DEDUCTIONS');
  }

  annexureDeductions(d: any): any[] {
    return d?.components?.filter((c: any) => c.group === 'DEDUCTIONS' && c.included !== false) ?? [];
  }

  /** Catalogue entries not yet present in the structure (matched by name). */
  availableAnnexureCatalogue(): any[] {
    const present = this.annexureComponents().map(c => String(c.name || '').trim().toLowerCase());
    return this.annexureCatalogue.filter(i => !present.includes(i.name.trim().toLowerCase()));
  }

  /**
   * Recompute the editor state after any change: keep every fixed row (toggled
   * rows keep their amounts), then derive the BALANCER row so the included
   * components reach the offered monthly CTC — nothing is ever overwritten.
   */
  /** Auto-balancing switched off: no "Other Allowance (Balancing)" row; the table is what was typed. */
  annexureNoBalancer = signal(false);

  /** Turn the balancing row on or off (setting it to 0 turns it off). */
  setAnnexureBalancing(on: boolean) {
    this.annexureNoBalancer.set(!on);
    this.annexureComponents.set(this.recalcAnnexure(this.annexureComponents()));
  }

  private recalcAnnexure(list: any[]): any[] {
    const d = this.annexureData();
    const target = Math.max(1, Math.round((d?.offeredCTC ?? d?.totalCTC ?? 0) / 12));
    const base = list.filter(c => c.kind !== 'BALANCER');
    // Employee deductions come out of gross, not on top of it, so they must not
    // consume the CTC the balancer is filling — otherwise ticking "Employee PF"
    // would quietly cut the same amount off the candidate's allowances.
    const includedFixed = base
      .filter(c => c.included !== false && c.group !== 'EMPLOYEE_DEDUCTIONS')
      .reduce((s, c) => s + (Number(c.monthly) || 0), 0);
    const balanceMonthly = Math.max(0, target - includedFixed);
    const out = base.map(c => ({ ...c }));
    if (balanceMonthly > 0 && !this.annexureNoBalancer()) {
      out.push({
        id: 'balance',
        name: 'Other Allowance (Balancing)',
        group: 'EARNINGS',
        kind: 'BALANCER',
        included: true,
        monthly: balanceMonthly,
        annual: balanceMonthly * 12,
      });
    }
    return out;
  }

  enterAnnexureEdit() {
    const d = this.annexureData();
    if (!d) return;
    const source = Array.isArray(d.allComponents) ? d.allComponents : (this.annexureComponents() as any[]);
    if (!Array.isArray(source) || source.length === 0) return;
    this.annexureNoBalancer.set(!!d.noBalancer);
    this.annexureComponents.set(this.recalcAnnexure(source.map(c => ({
      ...c,
      included: c.included !== false,
      isCustom: (c.isCustom === true || String(c.id).startsWith('custom_')),
    }))));
    this.annexureCatId.set('');
    this.annexureEditing.set(true);
  }

  cancelAnnexureEdit() {
    this.annexureEditing.set(false);
    this.annexureComponents.set([]);
    this.annexureCatId.set('');
    this.annexureCustomName.set('');
  }

  /** Include/exclude a component. Excluded rows keep their amount for later. */
  toggleAnnexureComponent(id: string) {
    const next = this.annexureComponents().map(c => c.id === id ? { ...c, included: c.included === false } : c);
    this.annexureComponents.set(this.recalcAnnexure(next));
  }

  updateAnnexureComponent(id: string, monthly: number) {
    const val = Math.max(0, Math.round(Number(monthly) || 0));
    // Typing over the balancing amount pins it: it becomes a fixed "Other
    // Allowance" row, and only what is still left of the CTC balances.
    // 0 on the balancing row switches balancing off rather than pinning a ₹0 row.
    if (val === 0 && this.annexureComponents().some(c => c.id === id && c.kind === 'BALANCER')) {
      this.setAnnexureBalancing(false);
      return;
    }
    const next = this.annexureComponents().map(c => (c.id === id
      ? (c.kind === 'BALANCER'
          ? { ...c, id: `custom_other_allowance_${Date.now()}`, name: 'Other Allowance', kind: 'FIXED', isCustom: true, monthly: val }
          : { ...c, monthly: val })
      : c));
    this.annexureComponents.set(this.recalcAnnexure(next));
  }

  addAnnexureComponent() {
    const catId = this.annexureCatId();
    const item = this.annexureCatalogue.find(i => i.id === catId);
    if (!item) {
      this.toast.error('Select a component to add');
      return;
    }
    if (!this.availableAnnexureCatalogue().some(i => i.id === item.id)) {
      this.toast.warning(`${item.name} is already part of the structure`);
      return;
    }
    const next = [
      ...this.annexureComponents(),
      {
        id: `custom_${Date.now()}`,
        name: item.name,
        group: item.group,
        kind: 'FIXED',
        monthly: 0,
        annual: 0,
        included: true,
        isCustom: true,
      },
    ];
    this.annexureComponents.set(this.recalcAnnexure(next));
    this.annexureCatId.set('');
  }

  /**
   * Add a component the catalogue does not carry.
   *
   * The catalogue covers the usual two dozen, but a structure is a commercial
   * document and companies keep inventing rows for it. The server already
   * accepts any name (normalizeComponents caps it at 100 characters), so this
   * only ever needed a way in from the screen.
   */
  addCustomAnnexureComponent() {
    const name = this.annexureCustomName().trim();
    if (!name) {
      this.toast.error('Give the component a name');
      return;
    }

    const taken = this.annexureComponents()
      .some(c => String(c.name || '').trim().toLowerCase() === name.toLowerCase());
    if (taken) {
      this.toast.warning(`${name} is already part of the structure`);
      return;
    }

    const next = [
      ...this.annexureComponents(),
      {
        id: `custom_${Date.now()}`,
        name: name.slice(0, 100),
        group: this.annexureCustomGroup(),
        kind: 'FIXED',
        monthly: 0,
        annual: 0,
        included: true,
        isCustom: true,
      },
    ];
    this.annexureComponents.set(this.recalcAnnexure(next));
    this.annexureCustomName.set('');
  }

  removeAnnexureComponent(id: string) {
    this.annexureComponents.set(this.recalcAnnexure(this.annexureComponents().filter(c => c.id !== id)));
  }

  /**
   * Put this candidate back on the company's standard structure.
   *
   * Confirmed first: it throws away every amount the recruiter has entered,
   * and the components it restores are the company defaults, not what was
   * there a moment ago.
   */
  resetAnnexureToCompany() {
    const appId = this.annexureAppId();
    if (!appId) return;
    const ok = confirm(
      'Rebuild this annexure from the company\'s standard salary structure?\n\n'
      + 'Any amounts or components customised for this candidate will be discarded.');
    if (!ok) return;

    this.isSavingAnnexure.set(true);
    this.candidatesService.resetAnnexure(appId).subscribe({
      next: (data) => {
        this.annexureData.set(data);
        this.annexureComponents.set([]);
        this.annexureEditing.set(false);
        this.isSavingAnnexure.set(false);
        this.toast.success('Reset to the company structure');
      },
      error: (err) => {
        this.isSavingAnnexure.set(false);
        this.toast.error(err.error?.message || 'Could not reset the CTC structure');
      },
    });
  }

  saveAnnexure() {
    const appId = this.annexureAppId();
    if (!appId) return;
    const components = this.annexureComponents().map(({ annual, ...c }: any) => c);
    this.isSavingAnnexure.set(true);
    this.candidatesService.saveAnnexure(appId, { components, noBalancer: this.annexureNoBalancer() } as any).subscribe({
      next: (data) => {
        this.annexureData.set(data);
        this.annexureEditing.set(false);
        this.annexureComponents.set([]);
        this.isSavingAnnexure.set(false);
        this.toast.success('CTC structure saved');
      },
      error: (err) => {
        console.error('Failed to save annexure', err);
        this.isSavingAnnexure.set(false);
        this.toast.error(err.error?.message || 'Failed to save the CTC structure');
      }
    });
  }

  /**
   * Open this candidate's offer letter for editing.
   *
   * What loads is the finished letter, merge tags already resolved, not the
   * template — the recruiter is changing wording for one person, and asking
   * them to edit ##PLACEHOLDERS## would mean proof-reading a form rather than
   * the document the candidate actually receives.
   */
  editOfferLetterText() {
    const appId = this.selectedApp()?.id;
    if (!appId) return;

    this.isLoadingLetterDraft.set(true);
    this.showLetterEditor.set(true);
    this.candidatesService.getOfferLetterDraft(appId).subscribe({
      next: (draft) => {
        this.letterDraftBody = draft.body || '';
        this.letterTemplateBody.set(draft.templateBody || '');
        this.letterDraftCustomised.set(!!draft.isCustomised);
        this.letterDraftLocked.set(!!draft.isLocked);
        this.isLoadingLetterDraft.set(false);
      },
      error: (err) => {
        this.isLoadingLetterDraft.set(false);
        this.showLetterEditor.set(false);
        this.toast.error(err.error?.message || 'Could not open the offer letter');
      },
    });
  }

  closeLetterEditor() {
    this.showLetterEditor.set(false);
    this.letterDraftBody = '';
    this.letterTemplateBody.set('');
    this.isLoadingLetterDraft.set(false);
    this.isSavingLetterDraft.set(false);
  }

  saveOfferLetterText() {
    const appId = this.selectedApp()?.id;
    if (!appId) return;
    if (!this.letterDraftBody || !this.letterDraftBody.trim()) {
      this.toast.error('The offer letter cannot be saved empty');
      return;
    }

    // Rebuilding the PDF is the point of saving — a saved body nobody
    // regenerated is a letter that reads correctly on screen and wrong on
    // file. The one case worth a question first is a letter the candidate can
    // already open: the rebuild replaces what they were sent.
    const letter = this.offerLetter();
    if (letter && (letter.status === 'SENT' || letter.viewedAt)) {
      const ok = confirm(
        'Save this wording and rebuild the offer letter?\n\n' +
        'The candidate keeps the same signing link, but any copy they have already ' +
        'opened will be replaced by the revised text.');
      if (!ok) return;
    }

    this.isSavingLetterDraft.set(true);
    this.candidatesService.saveOfferLetterDraft(appId, this.letterDraftBody).subscribe({
      next: (result) => {
        this.letterDraftCustomised.set(true);
        this.showLetterEditor.set(false);
        this.offerLetter.set(result.letter);
        this.isSavingLetterDraft.set(false);
        this.toast.success('Letter saved and regenerated');
      },
      error: (err) => {
        this.isSavingLetterDraft.set(false);
        this.toast.error(err.error?.message || 'Could not save the offer letter');
      },
    });
  }

  /** Discard this candidate's edits and go back to the shared template. */
  revertOfferLetterText() {
    const appId = this.selectedApp()?.id;
    if (!appId) return;

    this.isSavingLetterDraft.set(true);
    this.candidatesService.resetOfferLetterDraft(appId).subscribe({
      next: () => {
        this.letterDraftBody = this.letterTemplateBody();
        this.letterDraftCustomised.set(false);
        this.isSavingLetterDraft.set(false);
        this.toast.success('Reverted to the company template');
      },
      error: (err) => {
        this.isSavingLetterDraft.set(false);
        this.toast.error(err.error?.message || 'Could not revert the offer letter');
      },
    });
  }

  printAnnexure() {
    window.print();
  }

  /** Point 16 (26 Nov 2026): clear the old list and show a loader, so another
      candidate's (or a stale) interview is never shown with live buttons. */
  interviewsLoading = signal(false);
  loadInterviews(appId: number) {
    this.interviews.set([]);
    this.interviewsLoading.set(true);
    this.candidatesService.getInterviews(appId).subscribe({
      next: (data) => { if (this.selectedApp()?.id === appId) this.interviews.set(data); this.interviewsLoading.set(false); },
      error: () => { this.toast.error('Failed to load interviews'); this.interviewsLoading.set(false); }
    });
  }

  /** Points 11 and 17 (26 Nov 2026): cancelling needs a reason, completing needs a remark. */
  readonly cancelReasons = ['Candidate not available', 'Interviewer not available', 'Rescheduled', 'Position on hold', 'Candidate withdrew'];
  interviewAction = signal<{ interview: any; status: 'CANCELLED' | 'COMPLETED' } | null>(null);
  interviewActionPreset = '';
  interviewActionText = '';
  interviewActionTried = false;
  interviewActionSaving = signal(false);
  openInterviewAction(interview: any, status: 'CANCELLED' | 'COMPLETED') {
    this.interviewActionPreset = '';
    this.interviewActionText = status === 'COMPLETED' ? (interview.feedback || '') : '';
    this.interviewActionTried = false;
    this.interviewAction.set({ interview, status });
  }
  interviewActionNote(): string {
    const a = this.interviewAction();
    if (!a) return '';
    const text = this.interviewActionText.trim();
    if (a.status === 'COMPLETED') return text;
    if (!this.interviewActionPreset) return '';
    if (this.interviewActionPreset === 'Other') return text;
    return text ? `${this.interviewActionPreset}: ${text}` : this.interviewActionPreset;
  }
  submitInterviewAction() {
    const a = this.interviewAction();
    if (!a) return;
    this.interviewActionTried = true;
    const note = this.interviewActionNote();
    if (!note) return;
    this.interviewActionSaving.set(true);
    this.candidatesService.updateInterview(a.interview.id, { status: a.status, rating: a.interview.rating, feedback: note }).subscribe({
      next: () => {
        this.interviewActionSaving.set(false);
        this.interviewAction.set(null);
        this.toast.success(a.status === 'CANCELLED' ? 'Interview cancelled' : 'Interview marked completed');
        const app = this.selectedApp();
        if (app) this.loadInterviews(app.id);
      },
      error: (err) => { this.interviewActionSaving.set(false); this.toast.error(err?.error?.message || 'Failed to update interview'); }
    });
  }
  /** Buttons only for a live round of a candidate still in the process (point 15). */
  canActOnInterview(interview: any): boolean {
    const appStatus = String(this.selectedApp()?.status || '').toUpperCase();
    return interview?.status === 'SCHEDULED' && !['REJECTED', 'HIRED', 'ONBOARDED'].includes(appStatus);
  }

  loadDrawerFollowUps(appId: number) {
    this.candidatesService.getFollowUps(appId).subscribe({
      next: data => this.drawerFollowUps.set(data || []),
      error: () => this.drawerFollowUps.set([]),
    });
  }

  interviewStatusLabel(interview: any): string {
    if (interview?.status === 'CANCELLED') return 'Cancelled';
    if (interview?.status === 'COMPLETED' || interview?.rating) return 'Completed';
    return new Date(interview?.scheduledAt) >= new Date() ? 'Scheduled' : 'Needs feedback';
  }

  interviewStatusClass(interview: any): string {
    return this.interviewStatusLabel(interview).toLowerCase().replace(/\s+/g, '-');
  }

  evaluationCount(): number {
    // A cancel reason is not an evaluation (26 Nov 2026).
    return this.interviews().filter(interview => interview.status !== 'CANCELLED' && (!!interview.rating || !!interview.feedback)).length;
  }

  hasEvaluations(): boolean {
    return this.evaluationCount() > 0;
  }

  followUpStatusClass(followUp: CandidateFollowUp): string {
    if (followUp.status === 'PENDING' && new Date(followUp.scheduledAt) < new Date()) return 'overdue';
    return String(followUp.status || 'PENDING').toLowerCase();
  }

  /** 26 Nov 2026: scheduled rounds first (by date), then cancelled / completed. */
  showPastRounds = signal(false);
  orderedInterviews(): any[] {
    const list = [...this.interviews()];
    const live = list.filter(i => i.status === 'SCHEDULED');
    const past = list.filter(i => i.status !== 'SCHEDULED').sort((a, b) => new Date(b.scheduledAt).getTime() - new Date(a.scheduledAt).getTime());
    return [...live, ...past];
  }
  activeInterviewCount(): number { return this.interviews().filter(i => i.status === 'SCHEDULED').length; }
  roundsSummary(): string {
    const list = this.interviews();
    const n = (s: string) => list.filter(i => i.status === s).length;
    const parts = [`${n('SCHEDULED')} scheduled`, n('COMPLETED') ? `${n('COMPLETED')} completed` : '', n('CANCELLED') ? `${n('CANCELLED')} cancelled` : ''].filter(Boolean);
    return `${list.length} round${list.length === 1 ? '' : 's'} · ${parts.join(' · ')}`;
  }
  canScheduleRounds(): boolean {
    const s = String(this.selectedApp()?.status || '').toUpperCase();
    return !['HIRED', 'REJECTED', 'ONBOARDED'].includes(s);
  }
  /** Reschedule button is hidden for now (asked 26 Nov 2026); set true to bring it back. */
  readonly showReschedule = false;
  /** Book a cancelled round again: same name, interviewer, length and link; pick a new time. */
  rescheduleInterview(interview: any) {
    this.remindersTouched = false;
    this.durationCustom.set(!DURATION_CHOICES.includes(Number(interview.durationMins)));
    this.editInterviewMode.set(null);
    this.newInterview.set({
      title: interview.title,
      scheduledAt: '',
      durationMins: interview.durationMins,
      interviewerId: interview.interviewerId,
      locationUrl: interview.locationUrl
    });
    this.showInterviewForm.set(true);
  }

  editScheduledInterview(interview: any) {
    this.remindersTouched = false;
    this.durationCustom.set(!DURATION_CHOICES.includes(Number(interview.durationMins)));
    this.editInterviewMode.set(interview.id);
    this.newInterview.set({
      title: interview.title,
      scheduledAt: this.toIstDateTimeInput(interview.scheduledAt),
      durationMins: interview.durationMins,
      interviewerId: interview.interviewerId,
      locationUrl: interview.locationUrl
    });
    this.showInterviewForm.set(true);
  }

  /** A datetime-local input has no timezone; populate it with the IST clock. */
  private toIstDateTimeInput(value: string | Date): string {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    }).formatToParts(new Date(value));
    const get = (type: string) => parts.find(part => part.type === type)?.value ?? '';
    return `${get('year')}-${get('month')}-${get('day')}T${get('hour')}:${get('minute')}`;
  }

  cancelInterviewForm() {
    this.remindersTouched = false;
    this.durationCustom.set(false);
    this.showInterviewForm.set(false);
    this.editInterviewMode.set(null);
    this.newInterview.set({
      title: '',
      scheduledAt: '',
      durationMins: 30,
      interviewerId: undefined,
      locationUrl: ''
    });
    this.isSubmittingInterview.set(false);
    this.attemptedInterviewSubmit.set(false);
  }

  submitInterview() {
    this.attemptedInterviewSubmit.set(true);
    const app = this.selectedApp();
    if (!app) return;
    const data = this.newInterview();
    if (!data.title || !data.scheduledAt) {
      this.toast.error('Round and date are required');
      return;
    }
    // 30 min is the default length when nothing was picked.
    const mins = Math.round(this.durationCustom() ? Number(data.durationMins) || 0 : Number(data.durationMins) || 30);
    if (mins < 5 || mins > 480) { this.toast.error('Enter a length between 5 and 480 minutes'); return; }
    const offsets: number[] = (data as any).reminderOffsets || [];
    const startMs = new Date(data.scheduledAt).getTime();
    if (offsets.some(m => startMs - m * 60_000 < Date.now())) { this.toast.error('Some reminders would be in the past. Untick them or pick a later start.'); return; }
    const payload: any = { ...data, durationMins: mins };
    if (this.editInterviewMode() && !this.remindersTouched) delete payload.reminderOffsets;
    // Point 18 (26 Nov 2026): every new round needs an interviewer.
    if (!data.interviewerId && !this.editInterviewMode()) {
      this.toast.error('Pick an interviewer');
      return;
    }
    if (!data.locationUrl || !data.locationUrl.trim()) {
      this.toast.error('Meeting Link is required');
      return;
    }
    
    this.isSubmittingInterview.set(true);
    const editId = this.editInterviewMode();
    if (editId) {
      this.candidatesService.updateInterview(editId, payload).subscribe({
        next: (res) => {
          this.toast.success('Interview updated');
          this.cancelInterviewForm();
          this.loadInterviews(app.id);
          this.isSubmittingInterview.set(false);
        },
        error: () => {
          this.toast.error('Failed to update interview');
          this.isSubmittingInterview.set(false);
        }
      });
    } else {
      this.candidatesService.scheduleInterview(app.id, payload).subscribe({
        next: (res) => {
          this.toast.success('Interview scheduled');
          this.cancelInterviewForm();
          this.loadInterviews(app.id);
          // Scheduling advances active candidates to the Interview pipeline
          // stage on the server; refresh the drawer and board to show it.
          this.candidatesService.getApplication(app.id).subscribe({
            next: updated => this.selectedApp.set(updated),
            error: () => {},
          });
          this.loadApplications(false);
          this.isSubmittingInterview.set(false);
        },
        error: () => {
          this.toast.error('Failed to schedule interview');
          this.isSubmittingInterview.set(false);
        }
      });
    }
  }

  updateInterviewStatus(id: number, status: string, rating?: number, feedback?: string) {
    this.candidatesService.updateInterview(id, { status, rating, feedback }).subscribe({
      next: () => {
        this.toast.success('Interview updated');
        const app = this.selectedApp();
        if (app) this.loadInterviews(app.id);
      },
      error: () => this.toast.error('Failed to update interview')
    });
  }

  /**
   * Re-open the offer modal for a candidate who is already OFFERED or HIRED, so
   * the CTC, joining date or address can be revised. The status dropdown only
   * fires on a change, so without this there was no way back into these fields.
   */
  toggleSalaryAnnexure(app: any, include: boolean) {
    this.candidatesService.setIncludeSalaryAnnexure(app.id, include).subscribe({
      next: (res) => {
        app.includeSalaryAnnexure = res.includeSalaryAnnexure;
        this.selectedApp.set({ ...(this.selectedApp() as any), includeSalaryAnnexure: res.includeSalaryAnnexure });
        this.toast.success(include ? 'Annexure will be included — regenerate the letter' : 'Annexure will be left out — regenerate the letter');
      },
      error: (err) => this.toast.error(err?.error?.message || 'Could not save the setting'),
    });
  }

  editOfferTerms() {
    const app = this.selectedApp();
    if (!app) return;
    const stage = this.normaliseStage(app.status);
    this.openSalaryPrompt(app, stage === 'HIRED' ? 'HIRED' : 'OFFERED');
  }

  updateDrawerStatus(newStatus: string) {
    const app = this.selectedApp();
    if (!app) return;

    const blocked = this.stageBlockReason(app, newStatus);
    if (blocked) {
      this.toast.error(`Cannot move to ${this.stageLabel(newStatus)} — ${blocked.toLowerCase()}.`);
      // Bounce the <select> back to the stage the candidate is actually in.
      this.selectedApp.update(a => a ? { ...a } : a);
      return;
    }

    if (newStatus === 'HIRED' && this.offerAlreadyAgreed(app)) {
      this.hireWithAgreedOffer(app);
      return;
    }

    if (newStatus === 'HIRED' || newStatus === 'OFFERED') {
      this.openSalaryPrompt(app, newStatus);
      return;
    }

    if (newStatus === 'REJECTED') {
      this.pendingRejectId.set(app.id);
      this.rejectReasonInput.set('');
      this.showRejectPrompt.set(true);
      return;
    }

    this.candidatesService.updateStatus(app.id, newStatus).subscribe({
      next: (updatedApp) => {
        this.toast.success('Status updated');
        this.selectedApp.set(updatedApp);
        this.loadApplications(false); // Sync main board
      },
      error: (err) => this.toast.error(err?.error?.message || 'Failed to update status')
    });
  }

  approveSalary() {
    const app = this.selectedApp();
    if (!app) return;
    this.candidatesService.approveSalary(app.id).subscribe({
      next: () => {
        this.toast.success('Offer approved');
        this.loadPendingApprovals();
        this.loadApplications(false);
        if (this.selectedApp()?.id === app.id) {
          this.selectedApp.update(a => ({ ...a!, approvalStatus: 'APPROVED' }));
        }
      },
      error: (err) => this.toast.error(err?.error?.message || 'Failed to approve salary')
    });
  }

  rejectSalary() {
    const app = this.selectedApp();
    if (!app) return;
    this.candidatesService.rejectSalary(app.id).subscribe({
      next: () => {
        this.toast.success('Offer rejected');
        this.loadPendingApprovals();
        this.loadApplications(false);
        if (this.selectedApp()?.id === app.id) {
          this.selectedApp.update(a => ({ ...a!, approvalStatus: 'REJECTED' }));
        }
      },
      error: (err) => this.toast.error(err?.error?.message || 'Failed to reject salary')
    });
  }

  onboardCandidate() {
    const app = this.selectedApp();
    if (!app) return;
    
    this.candidatesService.onboardCandidate(app.id).subscribe({
      next: (res: any) => {
        if (res?.alreadyOnboarded) this.toast.success(`${app.fullName} already has an employee login.`);
        else if (res?.credentialsEmailed === false) this.toast.error(`Onboarding started, but the login email to ${app.email} failed. Use "Reset password" on their profile to resend.`);
        else this.toast.success(`Onboarding started — login details emailed to ${app.email}`);
        this.closeDrawer();
        this.loadApplications();
      },
      error: (err) => {
        this.toast.error(err.error?.message || 'Failed to onboard candidate');
      }
    });
  }

  deleteApplication() {
    const app = this.selectedApp();
    if (!app) return;

    if (confirm(`Are you sure you want to delete the application for ${app.fullName}?`)) {
      this.candidatesService.deleteApplication(app.id).subscribe({
        next: () => {
          this.toast.success('Application deleted');
          this.closeDrawer();
          this.loadApplications();
        },
        error: () => this.toast.error('Failed to delete application')
      });
    }
  }

  // --- Helpers ---

  getInitials(name: string): string {
    if (!name) return '?';
    const cleaned = name.replace(/\([^)]*\)/g, ' ').replace(/[^a-zA-Z\s]/g, ' ').trim();
    const parts = (cleaned || name.trim()).split(/\s+/).filter(Boolean);
    if (parts.length === 0) return '?';
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return (parts[0].charAt(0) + parts[parts.length - 1].charAt(0)).toUpperCase();
  }

  getAvatarGradient(name: string): string {
    const gradients = [
      'linear-gradient(135deg, #4f46e5, #3730a3)', // Indigo
      'linear-gradient(135deg, #0284c7, #0369a1)', // Sky
      'linear-gradient(135deg, #059669, #047857)', // Emerald
      'linear-gradient(135deg, #6b3fd6, #4f2aa7)', // Amber
      'linear-gradient(135deg, #7c3aed, #5b21b6)', // Violet
      'linear-gradient(135deg, #7e7f80, #676869)', // Rose
      'linear-gradient(135deg, #0d9488, #0f766e)', // Teal
    ];
    if (!name) return gradients[0];
    let hash = 0;
    for (let i = 0; i < name.length; i++) {
      hash = name.charCodeAt(i) + ((hash << 5) - hash);
    }
    const idx = Math.abs(hash) % gradients.length;
    return gradients[idx];
  }

  /**
   * CTC display. The source data is inconsistent: recruiters entered some values
   * in rupees (687171) and others in lakhs-per-annum (5.5, 21.5). A figure under
   * 1000 can't be an annual salary in rupees, so it's read as LPA.
   */
  formatCtc(v: any): string {
    const n = Number(v);
    if (!v || isNaN(n) || n <= 0) return '';
    if (n < 1000) return `₹${n.toFixed(2)} L`;              // entered as LPA
    if (n >= 10000000) return `₹${(n / 10000000).toFixed(2)} Cr`;
    if (n >= 100000) return `₹${(n / 100000).toFixed(2)} L`;
    return `₹${n.toLocaleString('en-IN')}`;
  }

  // ── Toolbar filters ────────────────────────────────────────────────────
  searchQuery = signal<string>('');
  filterPosition = signal<string>('');
  filterLocation = signal<string>('');
  filterNotice = signal<string>('');
  filterStatus = signal<string>('');
  filterFollowUpStatus = signal<string>('');
  filterAssignedHr = signal<string>('');
  filterMinCtc = signal<string>('');
  filterMaxCtc = signal<string>('');

  /** Distinct, sorted values for the dropdowns, taken from the loaded rows. */
  private distinct(pick: (a: any) => string | undefined | null): string[] {
    const set = new Set<string>();
    for (const a of this.applications()) {
      const v = (pick(a) || '').toString().trim();
      if (v) set.add(v);
    }
    return [...set].sort((x, y) => x.localeCompare(y));
  }
  positionOptions = computed(() => this.distinct(a => a.job?.title));
  locationOptions = computed(() => this.distinct(a => a.currentLocation));
  noticeOptions = computed(() => this.distinct(a => a.noticePeriod));

  jobSelectOptions = computed<SearchableSelectOption[]>(() => {
    return this.jobs().map(j => ({
      id: j.id,
      name: `${j.title}${j.department?.name ? ' (' + j.department.name + ')' : ''}`
    }));
  });

  assignedHrOptions = computed<SearchableSelectOption[]>(() => {
    const recruiters = new Map<number, string>();
    for (const job of this.jobs()) {
      const recruiter = job.recruiter;
      if (recruiter?.id) recruiters.set(recruiter.id, `${recruiter.firstName} ${recruiter.lastName}`.trim());
    }
    return [...recruiters.entries()]
      .map(([id, name]) => ({ id: String(id), name }))
      .sort((a, b) => a.name.localeCompare(b.name));
  });

  positionSelectOptions = computed<SearchableSelectOption[]>(() => {
    return this.positionOptions().map(p => ({ id: p, name: p }));
  });

  stageSelectOptions = computed<SearchableSelectOption[]>(() => {
    return this.STAGES.map(s => ({ id: s.key, name: s.label }));
  });

  locationSelectOptions = computed<SearchableSelectOption[]>(() => {
    return this.locationOptions().map(l => ({ id: l, name: l }));
  });

  noticeSelectOptions = computed<SearchableSelectOption[]>(() => {
    return this.noticeOptions().map(n => ({ id: n, name: n }));
  });

  followUpStatusOptions: SearchableSelectOption[] = [
    { id: 'PENDING', name: 'Pending' }, { id: 'OVERDUE', name: 'Overdue' }, { id: 'COMPLETED', name: 'Completed' }, { id: 'NONE', name: 'No follow-up' }
  ];

  activeFilterCount = computed(() => {
    let count = 0;
    if (this.searchQuery().trim()) count++;
    if (this.selectedJobId()) count++;
    if (this.filterPosition()) count++;
    if (this.filterLocation()) count++;
    if (this.filterNotice()) count++;
    if (this.filterStatus()) count++;
    if (this.filterFollowUpStatus()) count++;
    if (this.filterAssignedHr()) count++;
    if (this.filterMinCtc() || this.filterMaxCtc()) count++;
    return count;
  });

  hasToolbarFilters = computed(() => this.activeFilterCount() > 0);

  /** Applied-date dropdown and the "Filters" panel (12 Nov 2026). */
  appliedPreset = signal<DatePreset>('ALL');
  appliedRange = signal<DateRange>(null);
  moreOpen = false;
  moreFilterCount = computed(() => [this.filterAssignedHr(), this.filterPosition(), this.filterFollowUpStatus(), this.filterLocation(),
    this.filterMinCtc() || this.filterMaxCtc()].filter(v => !!v).length);

  /** Department and follow-up date, matching the table's columns (12 Nov 2026). */
  filterDepartment = signal('');
  departmentSelectOptions = computed(() =>
    [...new Set(this.applications().map(a => a.job?.department?.name).filter(Boolean) as string[])].sort()
      .map(n => ({ id: n, name: n })));
  followUpPreset = signal<DatePreset>('ALL');
  followUpRange = signal<DateRange>(null);

  clearAllFilters() {
    this.clearToolbarFilters();
    this.filterDepartment.set('');
    this.appliedPreset.set('ALL'); this.appliedRange.set(null);
    this.followUpPreset.set('ALL'); this.followUpRange.set(null);
  }

  goBackToJob() {
    const j = this.selectedJob();
    if (j) this.router.navigate(['/recruitment/jobs', j.id]);
  }

  clearToolbarFilters() {
    this.searchQuery.set('');
    this.selectedJobId.set(null);
    this.filterPosition.set('');
    this.filterLocation.set('');
    this.filterNotice.set('');
    this.filterStatus.set('');
    this.filterFollowUpStatus.set('');
    this.filterAssignedHr.set('');
    this.filterMinCtc.set('');
    this.filterMaxCtc.set('');
    this.onFilterChange();
  }

  /** Rows after the toolbar filters — expected CTC is compared in its own units. */
  filteredApplications = computed(() => {
    const q = this.searchQuery().trim().toLowerCase();
    const pos = this.filterPosition(), loc = this.filterLocation(), nt = this.filterNotice();
    const st = this.filterStatus(), followUpStatus = this.filterFollowUpStatus();
    const assignedHr = this.filterAssignedHr();
    const min = parseFloat(this.filterMinCtc()), max = parseFloat(this.filterMaxCtc());
    const range = this.appliedRange();
    const fuRange = this.followUpRange();
    const dept = this.filterDepartment();
    return this.applications().filter(a => {
      if (range && !inDateRange((a as any).createdAt, range)) return false;
      if (dept && (a.job?.department?.name || '') !== dept) return false;
      if (fuRange && !inDateRange(this.nextFollowUp(a)?.scheduledAt, fuRange)) return false;
      if (q) {
        const matchName = (a.fullName || '').toLowerCase().includes(q);
        const matchEmail = (a.email || '').toLowerCase().includes(q);
        const matchPhone = (a.phone || '').toLowerCase().includes(q);
        const matchJob = (a.job?.title || '').toLowerCase().includes(q);
        if (!matchName && !matchEmail && !matchPhone && !matchJob) return false;
      }
      if (pos && (a.job?.title || '') !== pos) return false;
      if (loc && (a.currentLocation || '') !== loc) return false;
      if (nt && (a.noticePeriod || '') !== nt) return false;
      if (st && this.normaliseStage(a.status) !== st) return false;
      if (assignedHr && String(a.job?.recruiterId || '') !== assignedHr) return false;
      const followUp = this.nextFollowUp(a);
      if (followUpStatus === 'NONE' && followUp) return false;
      if (followUpStatus === 'OVERDUE' && (!followUp || followUp.status !== 'PENDING' || new Date(followUp.scheduledAt) >= new Date())) return false;
      if (followUpStatus && !['NONE', 'OVERDUE'].includes(followUpStatus) && (!followUp || followUp.status !== followUpStatus)) return false;

      const ctc = Number(a.expectedCtc);
      // Compare like with like: bring LPA-entered values onto the rupee scale.
      const norm = !ctc || isNaN(ctc) ? NaN : (ctc < 1000 ? ctc * 100000 : ctc);
      if (!isNaN(min) && (isNaN(norm) || norm < min * 100000)) return false;
      if (!isNaN(max) && (isNaN(norm) || norm > max * 100000)) return false;
      return true;
    });
  });

  followUpModalApp = signal<JobApplication | null>(null);
  completingFollowUp = signal<{ app: JobApplication; followUp: CandidateFollowUp } | null>(null);
  completionRemarks = '';
  expandedFollowUpApp = signal<JobApplication | null>(null);
  actionMenuApp = signal<JobApplication | null>(null);
  actionMenuPosition = signal({ top: 0, left: 0 });
  isSavingFollowUp = signal(false);
  followUpForm: any = { title: '', type: 'CALL', scheduledAt: '', assignedToId: '', notes: '' };

  nextFollowUp(app: JobApplication | null | undefined): CandidateFollowUp | null {
    const pending = (app?.followUps || []).filter(f => f.status === 'PENDING').sort((a, b) => +new Date(a.scheduledAt) - +new Date(b.scheduledAt));
    return pending[0] || null;
  }

  openFollowUpModal(app: JobApplication) {
    this.followUpModalApp.set(app);
    this.followUpForm = { title: `Follow-up with ${app.fullName}`, type: 'CALL', scheduledAt: '', notes: '' };
  }

  toggleFollowUps(app: JobApplication) {
    this.expandedFollowUpApp.update(current => current?.id === app.id ? null : app);

    // AG Grid owns the rendered rows after initialisation.  Updating the
    // signal alone does not reliably re-read the bound rowData when the
    // action is selected from a cell renderer, so explicitly give the grid
    // the newly-expanded data set as well.
    queueMicrotask(() => {
      this.gridApi?.setGridOption('rowData', this.tableRows());
      this.gridApi?.redrawRows();
    });
  }

  tableRows = computed<any[]>(() => {
    const expandedId = this.expandedFollowUpApp()?.id;
    return this.filteredApplications().flatMap(application =>
      application.id === expandedId
        ? [application, { __followUpDetail: true, application }]
        : [application]
    );
  });

  private escapeFollowUpHtml(value: unknown): string {
    return String(value ?? '').replace(/[&<>'"]/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' }[character] || character));
  }

  private renderFollowUpDetailRow(app: JobApplication): HTMLElement {
    const followUps = app.followUps || [];
    const rows = followUps.length
      ? followUps.map(followUp => {
          const scheduled = this.datePipe.transform(followUp.scheduledAt, 'dd-MM-yyyy, h:mm a') || '';
          const remark = this.escapeFollowUpHtml(followUp.completionRemarks || '—');
          return `<tr><td><span class="ats-followup-type">${this.escapeFollowUpHtml(followUp.type)}</span></td><td class="ats-followup-objective"><strong>${this.escapeFollowUpHtml(followUp.title)}</strong><small>${this.escapeFollowUpHtml(followUp.notes || '')}</small></td><td class="ats-followup-contact"><strong>${this.escapeFollowUpHtml(app.fullName)}</strong><small>${this.escapeFollowUpHtml(app.phone || 'No phone')}</small><small>${this.escapeFollowUpHtml(app.email || 'No email')}</small></td><td><span class="ats-followup-date">${scheduled}</span></td><td>${remark}</td><td><select class="ats-followup-stage-select" data-followup-id="${followUp.id}"><option value="PENDING" ${followUp.status === 'PENDING' ? 'selected' : ''}>Pending</option><option value="COMPLETED" ${followUp.status === 'COMPLETED' ? 'selected' : ''}>Completed</option><option value="CANCELLED" ${followUp.status === 'CANCELLED' ? 'selected' : ''}>Cancelled</option></select></td></tr>`;
        }).join('')
      : '<tr><td colspan="6" class="ats-inline-empty">No follow-ups have been scheduled for this candidate.</td></tr>';
    const element = document.createElement('div');
    element.innerHTML = `<section class="ats-inline-followups"><div class="ats-inline-followups-head"><div><span class="ats-inline-label">FOLLOW-UPS</span><strong>${this.escapeFollowUpHtml(app.fullName)}</strong></div><button class="btn-inline-add" data-followup-action="add">+ Add Follow-up</button></div><div class="ats-inline-followups-scroll"><table><thead><tr><th>Type</th><th>Objective / Notes</th><th>Contact Details</th><th>Scheduled For</th><th>Completion Remarks</th><th>Stage</th></tr></thead><tbody>${rows}</tbody></table></div></section>`;
    element.querySelector('[data-followup-action="add"]')?.addEventListener('click', event => { event.stopPropagation(); this.openFollowUpModal(app); });
    element.querySelectorAll<HTMLSelectElement>('.ats-followup-stage-select').forEach(select => select.addEventListener('change', event => {
      event.stopPropagation();
      const followUp = followUps.find(item => String(item.id) === select.dataset['followupId']);
      if (!followUp) return;
      if (select.value === 'COMPLETED') this.openCompleteFollowUp(app, followUp);
      else this.updateFollowUpStage(app, followUp, select.value);
    }));
    return element;
  }

  openActionMenu(app: JobApplication, event: MouseEvent) {
    event?.stopPropagation();
    const target = (event?.target as HTMLElement | null)?.closest?.('.btn-tbl-more') || event?.currentTarget as HTMLElement | null;
    const rect = target?.getBoundingClientRect();
    this.actionMenuPosition.set({ top: rect ? rect.bottom + 4 : event?.clientY || 0, left: rect ? Math.max(8, rect.right - 156) : event?.clientX || 0 });
    this.actionMenuApp.update(current => current?.id === app.id ? null : app);
  }

  closeActionMenu() { this.actionMenuApp.set(null); }

  chooseAction(action: 'view' | 'followups' | 'addFollowup', event?: MouseEvent) {
    event?.stopPropagation();
    const app = this.actionMenuApp();
    this.closeActionMenu();
    if (!app) return;
    if (action === 'view') this.openApplication(app);
    else if (action === 'followups') this.toggleFollowUps(app);
    else this.openFollowUpModal(app);
  }

  openCompleteFollowUp(app: JobApplication, followUp: CandidateFollowUp) {
    this.completionRemarks = followUp.completionRemarks || '';
    this.completingFollowUp.set({ app, followUp });
  }

  saveCompletionRemarks() {
    const target = this.completingFollowUp();
    if (!target || !this.completionRemarks.trim()) return;
    this.candidatesService.updateFollowUp(target.app.id, target.followUp.id, { status: 'COMPLETED', completionRemarks: this.completionRemarks }).subscribe({
      next: () => { this.completingFollowUp.set(null); this.toast.success('Follow-up marked completed'); this.loadDrawerFollowUps(target.app.id); this.loadApplications(false); },
      error: () => this.toast.error('Could not update follow-up')
    });
  }

  updateFollowUpStage(app: JobApplication, followUp: CandidateFollowUp, status: string) {
    this.candidatesService.updateFollowUp(app.id, followUp.id, { status }).subscribe({
      next: () => { this.toast.success('Follow-up stage updated'); this.loadDrawerFollowUps(app.id); this.loadApplications(false); },
      error: () => this.toast.error('Could not update follow-up stage')
    });
  }

  closeFollowUpModal() { this.followUpModalApp.set(null); }

  saveFollowUp() {
    const app = this.followUpModalApp();
    if (!app || !this.followUpForm.title.trim() || !this.followUpForm.scheduledAt) return;
    this.isSavingFollowUp.set(true);
    this.candidatesService.createFollowUp(app.id, this.followUpForm).subscribe({
      next: () => { this.isSavingFollowUp.set(false); this.closeFollowUpModal(); this.toast.success('Candidate follow-up scheduled'); this.loadDrawerFollowUps(app.id); this.loadApplications(false); },
      error: (err) => { this.isSavingFollowUp.set(false); this.toast.error(err?.error?.message || 'Could not schedule follow-up'); }
    });
  }

  renderStatusBadge(status: string) {
    const key = this.normaliseStage(status);
    const label = this.stageLabel(key);
    const stage = this.STAGES.find(s => s.key === key);
    const tone = stage?.tone || 'slate';
    return `<span class="tbl-status-pill status-${tone}"><span class="status-dot"></span><span class="status-text">${label}</span></span>`;
  }

  /** The stage just jumped to: its card and column flash for a moment (12 Nov 2026). */
  focusedStage = signal<string | null>(null);
  private focusTimer: any;

  scrollToColumn(stageKey: string) {
    this.focusedStage.set(null);
    clearTimeout(this.focusTimer);
    // Re-set on the next frame so clicking the same card again replays the animation.
    requestAnimationFrame(() => this.focusedStage.set(stageKey));
    this.focusTimer = setTimeout(() => this.focusedStage.set(null), 1800);
    // Columns are keyed by data-stage; the CSS class carries the colour tone.
    const element = document.querySelector(`.kanban-col[data-stage="${stageKey}"]`) as HTMLElement;
    if (element) {
      const container = element.parentElement;
      if (container) {
        container.scrollTo({
          left: element.offsetLeft - 24,
          behavior: 'smooth'
        });
      }
    }
  }

  getScoreClass(score: number): string {
    if (score >= 80) return 'score-high';
    if (score >= 50) return 'score-medium';
    return 'score-low';
  }

  parsedAiSummary() {
    const app = this.selectedApp();
    if (!app || !app.aiSummary) return null;
    try {
      // The aiSummary is stringified JSON now
      return JSON.parse(app.aiSummary);
    } catch (e) {
      // Fallback for legacy plain text summaries
      return {
        score: app.aiScore ?? null,
        strengths: app.aiSummary,
        matchingSkills: [],
        missingSkills: [],
        recommendation: 'CONSIDER'
      };
    }
  }

  getRecommendationClass(rec: string): string {
    switch (rec) {
      case 'STRONG_HIRE': return 'rec-strong';
      case 'CONSIDER': return 'rec-consider';
      case 'NOT_RECOMMENDED': return 'rec-not';
      default: return 'rec-consider';
    }
  }

  // --- Feedback Helpers ---

  getRatingStrokeDasharray(rating: number): string {
    if (!rating) return '0 100';
    const percentage = (rating / 5) * 100;
    return `${percentage} ${100 - percentage}`;
  }

  getRatingColor(rating: number): string {
    if (rating >= 4) return '#10b981'; // Emerald Green
    if (rating === 3) return '#6b3fd6'; // Amber
    return '#1373e5'; // Red
  }

  /** 1 Dec 2026 (#6): readable interview type for the card. */
  interviewTypeLabel(t?: string | null): string {
    const map: Record<string, string> = { VIDEO: 'Video call', PHONE: 'Phone', IN_PERSON: 'In person', OTHER: 'Other' };
    return map[t || 'VIDEO'] || String(t);
  }
}
