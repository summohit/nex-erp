import { firstValueFrom } from 'rxjs';
import { Component, inject, signal, computed, HostListener, Input } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterModule } from '@angular/router';
import { HotToastService } from '@ngneat/hot-toast';
import { forkJoin } from 'rxjs';
import {
  LucideCheck,
  LucideX,
  LucideLoader2,
  LucideClock,
  LucideChevronDown,
  LucideChevronRight,
  LucideAlertTriangle,
  LucideSearch,
  LucideRefreshCw,
  LucideHistory,
  LucideCheckCircle2,
  LucideXCircle,
  LucideSlidersHorizontal,
  LucideFolderKanban,
  LucideUser,
  LucideFileText,
  LucideArrowUpDown,
  LucideCalendar,
  LucideSparkles,
  LucideInfo,
  LucideTimer,
  LucideSliders,
  LucideMapPin,
  LucideEye,
  LucideExternalLink,
  LucideUsers,
  LucidePaperclip,
  LucideCheckSquare,
  LucideLayers,
  LucidePencil,
  LucideEllipsis,
  LucideArrowRight,
} from '@lucide/angular';
import {
  TaskHoursRequestsService,
  TaskHoursRequest,
  TaskHoursActivity,
} from '../../services/task-hours-requests';
import { ProjectsService, ScopeRequest } from '../../services/projects';
import { BudgetRequestsService, BudgetRequest } from '../../services/budget-requests';
import { ProfileModalService } from '../../shared/profile-modal/profile-modal.service';
import { DialogService } from '../../shared/services/dialog.service';
import { AuthService } from '../../services/auth.service';
import { DialogHostComponent } from '../../shared/components/dialog-host/dialog-host.component';
import {
  VisitLocationRequest,
  VisitLocationRequestCapabilities,
  VisitLocationRequestsService,
} from '../../services/visit-location-requests.service';
import { FieldVisitRequest, FieldVisitRequestsService } from '../../services/field-visit-requests';
import { RoleService } from '../../services/role.service';
import { FieldVisitChangeRequestsComponent } from '../../field-visits/change-requests/change-requests';
import { ProjectTicketsService, ProjectTicket } from '../../services/project-tickets';

export type RequestTabFilter = 'AWAITING' | 'HISTORY' | 'APPROVED' | 'REJECTED' | 'ALL';

/**
 * The kinds of decision a project throws up.
 *
 * Separate tabs rather than one merged stream: the four carry genuinely
 * different facts — hours carry a baseline and a ceiling, a budget request
 * carries money, a task approval carries a two-step state, a scope request
 * carries a scope call and its evidence. Flattening them to a common shape
 * would hide the thing each decision actually turns on.
 */
export type ProjectRequestType = 'HOURS' | 'TASKS' | 'BUDGET' | 'SCOPE' | 'VISIT_LOCATIONS' | 'FIELD_VISITS' | 'TICKETS';
export type RequestSortOption = 'newest' | 'oldest' | 'hours-desc' | 'hours-asc';
export type ApprovalDateRange = 'ALL' | 'TODAY' | 'THIS_WEEK' | 'LAST_WEEK' | 'THIS_MONTH' | 'LAST_MONTH' | 'THIS_YEAR' | 'LAST_YEAR' | 'CUSTOM';
type QueueKpi = { label: string; value: string | number; detail: string; tone: 'amber' | 'emerald' | 'rose' | 'indigo' };
import { PageHeaderComponent } from '../../shared/components/page-header/page-header';
@Component({
  selector: 'app-task-hours-requests-tab',
  standalone: true,
  imports: [PageHeaderComponent, FieldVisitChangeRequestsComponent, 
    CommonModule,
    FormsModule,
    RouterModule,
    // This route is a child of the main layout, so the dialog host is already
    // on the page — but importing it here keeps the component self-sufficient
    // if it is ever mounted standalone, which is exactly the trap project
    // detail fell into.
    DialogHostComponent,
    LucideCheck,
    LucideX,
    LucideLoader2,
    LucideClock,
    LucideChevronDown,
    LucideChevronRight,
    LucideAlertTriangle,
    LucideSearch,
    LucideRefreshCw,
    LucideHistory,
    LucideCheckCircle2,
    LucideXCircle,
    LucideSlidersHorizontal,
    LucideFolderKanban,
    LucideUser,
    LucideFileText,
    LucideArrowUpDown,
    LucideCalendar,
    LucideSparkles,
    LucideInfo,
    LucideTimer,
    LucideSliders,
    LucideMapPin,
    LucideEye,
    LucideExternalLink,
    LucideUsers,
    LucidePaperclip,
    LucideCheckSquare,
    LucideLayers,
    LucidePencil,
    LucideEllipsis,
    LucideArrowRight,
  ],
  templateUrl: './task-hours-requests-tab.html',
  styleUrls: ['./task-hours-requests-tab.css'],
})
export class TaskHoursRequestsTabComponent {
  /** Shown as a dashboard card (19 Oct 2026): no breadcrumb or hero banner. */
  @Input() embedded = false;
  /** Templates cannot reach globals; the pickers compare ids as strings. */
  protected readonly String = String;

  private api = inject(TaskHoursRequestsService);
  private toast = inject(HotToastService);

  private projectsApi = inject(ProjectsService);
  private budgetApi = inject(BudgetRequestsService);
  profileModal = inject(ProfileModalService);
  private locationApi = inject(VisitLocationRequestsService);
  private fieldVisitApi = inject(FieldVisitRequestsService);
  private route = inject(ActivatedRoute);
  private dialog = inject(DialogService);
  private auth = inject(AuthService);
  private roles = inject(RoleService);
  private ticketsApi = inject(ProjectTicketsService);
  readonly isSuperAdmin = this.roles.isSuperAdmin;

  /** Editing in this console is deliberately reserved for the company owner,
   * and disappears the moment an approver has recorded a decision. */
  canEditApprovalRequest(status: string | null | undefined): boolean {
    return this.isSuperAdmin() && ['REQUESTED', 'PENDING', 'PENDING_APPROVAL', 'PENDING_TECHNICAL', 'PENDING_ADMIN'].includes(String(status));
  }

  openLocationRequestEditor(): void {
    this.toast.info('Open this request from the Visit Locations form to edit it.');
  }

  hoursActionMenuId = signal<number | null>(null);
  toggleHoursActionMenu(id: number) { this.hoursActionMenuId.update(open => open === id ? null : id); }

  /** Which kind of decision is on screen. */
  requestType = signal<ProjectRequestType>('HOURS');
  /** One date filter shared by every Delivery approval queue. */
  approvalDateRange = signal<ApprovalDateRange>('ALL');
  customApprovalStart = signal('');
  customApprovalEnd = signal('');
  readonly approvalDateRanges: { value: ApprovalDateRange; label: string }[] = [
    { value: 'ALL', label: 'Any date' },
    { value: 'TODAY', label: 'Today' },
    { value: 'THIS_WEEK', label: 'This week' },
    { value: 'LAST_WEEK', label: 'Last week' },
    { value: 'THIS_MONTH', label: 'This month' },
    { value: 'LAST_MONTH', label: 'Last month' },
    { value: 'THIS_YEAR', label: 'This year' },
    { value: 'LAST_YEAR', label: 'Last year' },
    { value: 'CUSTOM', label: 'Custom range' },
  ];

  setApprovalDateRange(value: string): void {
    this.approvalDateRange.set(value as ApprovalDateRange);
    this.selectedTaskIds.set(new Set());
  }

  setCustomApprovalDate(which: 'start' | 'end', value: string): void {
    if (which === 'start') this.customApprovalStart.set(value);
    else this.customApprovalEnd.set(value);
  }

  private matchesApprovalDate(value: string | Date | null | undefined): boolean {
    const range = this.approvalDateRange();
    if (range === 'ALL') return true;
    if (!value) return false;
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return false;
    date.setHours(0, 0, 0, 0);

    if (range === 'CUSTOM') {
      const start = this.customApprovalStart() ? new Date(`${this.customApprovalStart()}T00:00:00`) : null;
      const end = this.customApprovalEnd() ? new Date(`${this.customApprovalEnd()}T00:00:00`) : null;
      if (start && !Number.isNaN(start.getTime()) && date < start) return false;
      if (end && !Number.isNaN(end.getTime()) && date > end) return false;
      return true;
    }

    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const startOfWeek = new Date(today);
    startOfWeek.setDate(today.getDate() - ((today.getDay() + 6) % 7));
    const endOfWeek = new Date(startOfWeek);
    endOfWeek.setDate(startOfWeek.getDate() + 7);

    if (range === 'TODAY') return date.getTime() === today.getTime();
    if (range === 'THIS_WEEK') return date >= startOfWeek && date < endOfWeek;
    if (range === 'LAST_WEEK') {
      const lastWeekStart = new Date(startOfWeek); lastWeekStart.setDate(startOfWeek.getDate() - 7);
      return date >= lastWeekStart && date < startOfWeek;
    }
    if (range === 'THIS_MONTH') return date.getFullYear() === today.getFullYear() && date.getMonth() === today.getMonth();
    if (range === 'LAST_MONTH') {
      const previousMonth = new Date(today.getFullYear(), today.getMonth() - 1, 1);
      return date.getFullYear() === previousMonth.getFullYear() && date.getMonth() === previousMonth.getMonth();
    }
    if (range === 'THIS_YEAR') return date.getFullYear() === today.getFullYear();
    return date.getFullYear() === today.getFullYear() - 1;
  }

  taskApprovals = signal<any[]>([]);

  // ── Task approvals: table view (default) with bulk decisions ─────────────
  taskView = signal<'TABLE' | 'CARDS'>(this.readTaskView());
  selectedTaskIds = signal<Set<number>>(new Set());
  bulkTaskBusy = signal(false);

  // Filters: project (name or code), person (assignee, member or who raised
  // it), and when the work is scheduled.
  taskProjectQuery = signal('');
  taskPersonQuery = signal('');
  taskWhen = signal<'ALL' | 'TODAY' | 'NEXT_30' | 'NEXT_60' | 'FUTURE'>('ALL');

  hasTaskFilters = computed(() =>
    !!this.taskProjectQuery().trim() || !!this.taskPersonQuery().trim() || this.taskWhen() !== 'ALL');

  filteredTaskApprovals = computed(() => {
    const pq = this.taskProjectQuery().trim().toLowerCase();
    const uq = this.taskPersonQuery().trim().toLowerCase();
    const when = this.taskWhen();
    const sharedProjectId = this.otherSelectedProject();

    const dayMs = 86_400_000;
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const t0 = today.getTime();

    // 12 Dec 2026: the top search box ("Search by project, requester, task…") also filters Task Approvals.
    const sq = this.otherSearchQuery().trim().toLowerCase();
    const pname = (p: any) => (p ? `${p.firstName ?? ''} ${p.lastName ?? ''} ${p.employeeCode ?? p.employeeId ?? ''}` : '');

    return this.taskApprovals().filter((t) => {
      if (!this.matchesApprovalDate(t.createdAt || t.startDate || t.dueDate)) return false;
      if (sq) {
        const hay = [t.taskCode, t.code, t.key, t.title, t.name, t.site?.name, t.siteName, t.location,
          t.project?.name, t.project?.key, t.project?.projectCode,
          pname(t.assignee), pname(t.approvalRequestedBy), ...(t.members || []).map((m: any) => pname(m.employee))]
          .filter(Boolean).join(' ').toLowerCase();
        if (!hay.includes(sq)) return false;
      }
      if (sharedProjectId !== 'ALL' && String(this.projectIdFor(t)) !== sharedProjectId) return false;
      if (pq) {
        const name = String(t.project?.name ?? '').toLowerCase();
        const key = String(t.project?.key ?? '').toLowerCase();
        const code = String(t.project?.projectCode ?? "").toLowerCase();
        if (!name.includes(pq) && !key.includes(pq) && !code.includes(pq)) return false;
      }
      if (uq) {
        const people = [t.assignee, t.approvalRequestedBy, ...(t.members || []).map((m: any) => m.employee)]
          .filter(Boolean)
          .map((p: any) => `${p.firstName ?? ''} ${p.lastName ?? ''}`.toLowerCase());
        if (!people.some((n) => n.includes(uq))) return false;
      }
      if (when !== 'ALL') {
        // The day the work is scheduled: its start date, else its due date.
        const raw = t.startDate || t.dueDate;
        if (!raw) return false;
        const d = new Date(raw); d.setHours(0, 0, 0, 0);
        const diff = Math.round((d.getTime() - t0) / dayMs);
        if (when === 'TODAY' && diff !== 0) return false;
        if (when === 'NEXT_30' && (diff < 0 || diff > 30)) return false;
        if (when === 'NEXT_60' && (diff < 0 || diff > 60)) return false;
        if (when === 'FUTURE' && diff <= 0) return false;
      }
      return true;
    });
  });

  allTasksSelected = computed(() => {
    const rows = this.filteredTaskApprovals();
    return rows.length > 0 && rows.every((t) => this.selectedTaskIds().has(t.id));
  });

  /** Changing a filter starts the selection again, so a bulk action only ever touches what is on screen. */
  setTaskFilter(which: 'project' | 'person' | 'when', value: string) {
    if (which === 'project') this.taskProjectQuery.set(value);
    else if (which === 'person') this.taskPersonQuery.set(value);
    else this.taskWhen.set(value as any);
    this.selectedTaskIds.set(new Set());
  }

  clearTaskFilters() {
    this.taskProjectQuery.set('');
    this.taskPersonQuery.set('');
    this.taskWhen.set('ALL');
    this.selectedTaskIds.set(new Set());
  }
  budgetRequests = signal<BudgetRequest[]>([]);
  scopeRequests = signal<ScopeRequest[]>([]);
  visitLocationRequests = signal<VisitLocationRequest[]>([]);
  /** Field visit requests awaiting a decision this viewer may make. */
  fieldVisitRequests = signal<FieldVisitRequest[]>([]);
  /** Project tickets awaiting an administrator, across every project (§29). */
  ticketRequests = signal<ProjectTicket[]>([]);
  locationCapabilities = signal<VisitLocationRequestCapabilities | null>(null);
  loadingOthers = signal(false);
  /** Shared lightweight filters for queues whose APIs return actionable rows only. */
  otherActiveTab = signal<RequestTabFilter>('AWAITING');
  otherSearchQuery = signal('');
  otherSortBy = signal<'newest' | 'oldest'>('newest');
  otherSelectedProject = signal('ALL');
  deliveryProjects = signal<{ id: number; name: string; key?: string | null }[]>([]);
  deliveryRequesters = signal<{ id: number; name: string; avatarUrl?: string | null }[]>([]);
  isLoadingDeliveryProjects = signal(false);
  projectPicker = signal<'hours' | 'other' | null>(null);
  filterPicker = signal<'requester' | 'date' | 'hoursSort' | 'otherSort' | 'taskWhen' | null>(null);
  projectPickerQuery = signal('');
  deliveryProjectOptions = computed(() => {
    const projects = new Map<number, { id: number; name: string; key?: string | null }>();
    const add = (project: any) => {
      const id = Number(project?.id);
      if (!Number.isInteger(id) || id <= 0) return;
      projects.set(id, { id, name: project.name || `Project ${id}`, key: project.key ?? null });
    };
    this.deliveryProjects().forEach(add);
    this.requests().forEach((request: any) => add(request.issue?.project));
    this.taskApprovals().forEach((request: any) => add(request.project));
    this.budgetRequests().forEach((request: any) => add(request.project));
    this.scopeRequests().forEach((request: any) => add(request.project));
    this.fieldVisitRequests().forEach((request: any) => add(request.project));
    return [...projects.values()].sort((a, b) => a.name.localeCompare(b.name));
  });
  filteredDeliveryProjects = computed(() => {
    const query = this.projectPickerQuery().trim().toLowerCase();
    const projects = this.deliveryProjectOptions();
    return !query ? projects : projects.filter((project) =>
      `${project.name} ${project.key ?? ''}`.toLowerCase().includes(query));
  });

  filteredBudgetRequests = computed(() =>
    this.filterOtherQueue(this.budgetRequests(), (request: any) => request.createdAt || request.requestedAt));
  filteredScopeRequests = computed(() =>
    this.filterOtherQueue(this.scopeRequests(), (request: any) => request.createdAt || request.submittedAt));
  filteredVisitLocationRequests = computed(() =>
    this.filterOtherQueue(this.visitLocationRequests(), (request: any) => request.createdAt || request.submittedAt));
  filteredTicketRequests = computed(() =>
    this.filterOtherQueue(this.ticketRequests() as any[], (ticket: any) => ticket.createdAt));
  filteredFieldVisitRequests = computed(() =>
    this.filterOtherQueue(this.fieldVisitRequests(), (request: any) => request.submittedAt || request.createdAt || request.startDate));

  setOtherActiveTab(tab: RequestTabFilter): void {
    this.otherActiveTab.set(tab);
    this.fvChangesOn.set(false);
  }

  /** Field Visits → Change requests (prepone / postpone / date change / cancel), 16 Nov 2026. */
  fvChangesOn = signal(false);
  fvChangePending = signal<number | null>(null);

  private otherTabStatus(row: any): RequestTabFilter {
    const status = String(row?.status ?? row?.approvalState ?? '').toUpperCase();
    if (['APPROVED', 'COMPLETED', 'CONVERTED'].includes(status)) return 'APPROVED';
    if (['REJECTED', 'DECLINED', 'CANCELLED', 'ARCHIVED'].includes(status)) return 'REJECTED';
    return 'AWAITING';
  }

  otherTabCount(tab: RequestTabFilter): number {
    const rows = this.otherRows();
    if (tab === 'ALL') return rows.length;
    if (tab === 'HISTORY') return rows.filter((row) => this.otherTabStatus(row) !== 'AWAITING').length;
    return rows.filter((row) => this.otherTabStatus(row) === tab).length;
  }

  private otherRows(): any[] {
    switch (this.requestType()) {
      case 'TASKS': return this.taskApprovals();
      case 'BUDGET': return this.budgetRequests();
      case 'SCOPE': return this.scopeRequests();
      case 'VISIT_LOCATIONS': return this.visitLocationRequests();
      case 'FIELD_VISITS': return this.fieldVisitRequests();
      case 'TICKETS': return this.ticketRequests();
      default: return [];
    }
  }

  private filterOtherQueue<T extends Record<string, any>>(rows: T[], dateFor: (row: T) => any): T[] {
    const query = this.otherSearchQuery().trim().toLowerCase();
    const projectId = this.otherSelectedProject();
    const tab = this.otherActiveTab();
    const result = rows.filter((row) =>
      this.matchesApprovalDate(dateFor(row))
      && (projectId === 'ALL' || String(this.projectIdFor(row)) === projectId)
      && (tab === 'ALL' || (tab === 'HISTORY'
        ? this.otherTabStatus(row) !== 'AWAITING'
        : this.otherTabStatus(row) === tab))
      && (!query || JSON.stringify(row).toLowerCase().includes(query)));
    return result.sort((a, b) => {
      const aDate = new Date(dateFor(a) || 0).getTime();
      const bDate = new Date(dateFor(b) || 0).getTime();
      return this.otherSortBy() === 'oldest' ? aDate - bDate : bDate - aDate;
    });
  }

  private projectIdFor(row: any): number | null {
    return row.projectId ?? row.project?.id ?? row.issue?.project?.id ?? null;
  }

  otherQueueCount(): number {
    switch (this.requestType()) {
      case 'TASKS': return this.taskApprovals().length;
      case 'BUDGET': return this.budgetRequests().length;
      case 'SCOPE': return this.scopeRequests().length;
      case 'VISIT_LOCATIONS': return this.visitLocationRequests().length;
      case 'FIELD_VISITS': return this.fieldVisitRequests().length;
      default: return 0;
    }
  }

  clearOtherFilters(): void {
    this.otherSearchQuery.set('');
    this.otherSortBy.set('newest');
    this.otherSelectedProject.set('ALL');
    this.approvalDateRange.set('ALL');
    this.customApprovalStart.set('');
    this.customApprovalEnd.set('');
  }

  toggleProjectPicker(kind: 'hours' | 'other'): void {
    this.projectPicker.set(this.projectPicker() === kind ? null : kind);
    this.projectPickerQuery.set('');
    this.filterPicker.set(null);
  }

  toggleFilterPicker(kind: 'requester' | 'date' | 'hoursSort' | 'otherSort' | 'taskWhen'): void {
    this.filterPicker.set(this.filterPicker() === kind ? null : kind);
    this.projectPicker.set(null);
  }

  chooseFilterPicker(kind: 'requester' | 'date' | 'hoursSort' | 'otherSort' | 'taskWhen', value: string): void {
    if (kind === 'requester') this.onRequesterChange(value);
    else if (kind === 'date') this.setApprovalDateRange(value);
    else if (kind === 'hoursSort') this.onSortChange(value as RequestSortOption);
    else if (kind === 'otherSort') this.otherSortBy.set(value as 'newest' | 'oldest');
    else this.setTaskFilter('when', value);
    this.filterPicker.set(null);
  }

  dateRangeLabel(): string { return this.approvalDateRanges.find((item) => item.value === this.approvalDateRange())?.label ?? 'Any date'; }
  requesterLabel(): string { return this.selectedRequester() === 'ALL' ? 'All Requesters' : this.availableRequesters().find((item) => String(item.id) === this.selectedRequester())?.name ?? 'All Requesters'; }
  hoursSortLabel(): string { return ({ newest: 'Newest First', oldest: 'Oldest First', 'hours-desc': 'Most Hours Requested', 'hours-asc': 'Least Hours Requested' } as any)[this.sortBy()]; }
  otherSortLabel(): string { return this.otherSortBy() === 'oldest' ? 'Oldest First' : 'Newest First'; }
  taskWhenLabel(): string { return ({ ALL: 'Any date', TODAY: 'Today', NEXT_30: 'Next 30 days', NEXT_60: 'Next 60 days', FUTURE: 'Future (after today)' } as any)[this.taskWhen()]; }

  chooseDeliveryProject(kind: 'hours' | 'other', id: string): void {
    if (kind === 'hours') this.selectedProject.set(id);
    else this.otherSelectedProject.set(id);
    this.projectPicker.set(null);
  }

  deliveryProjectLabel(id: string): string {
    if (id === 'ALL') return 'All Projects';
    const project = this.deliveryProjectOptions().find((item) => String(item.id) === id);
    return project ? `${project.name}${project.key ? ` (${project.key})` : ''}` : 'All Projects';
  }

  /** Raw requests loaded from the server */
  requests = signal<TaskHoursRequest[]>([]);
  loading = signal(true);
  busy = signal<Set<number>>(new Set());

  /** Filter & View states */
  activeTab = signal<RequestTabFilter>('AWAITING');
  searchQuery = signal<string>('');
  selectedProject = signal<string>('ALL');
  selectedRequester = signal<string>('ALL');
  sortBy = signal<RequestSortOption>('newest');

  /** Timelines fetched on demand */
  expanded = signal<Set<number>>(new Set());
  timelines = signal<Record<number, TaskHoursActivity[]>>({});

  /** The row being rejected, and the reason typed */
  rejectingId = signal<number | null>(null);
  rejectReason = '';

  /** The row being approved with custom hours */
  editingHoursId = signal<number | null>(null);
  approvedHoursDraft: number | null = null;

  // ── Metrics & Computed KPI Summaries ───────────────────────────────────────
  openRequests = computed(() => this.requests().filter((r) => r.status === 'REQUESTED'));
  openCount = computed(() => this.openRequests().length);

  approvedRequests = computed(() => this.requests().filter((r) => r.status === 'APPROVED'));
  approvedCount = computed(() => this.approvedRequests().length);

  rejectedRequests = computed(() => this.requests().filter((r) => r.status === 'REJECTED'));
  rejectedCount = computed(() => this.rejectedRequests().length);

  historyRequests = computed(() => this.requests().filter((r) => r.status !== 'REQUESTED'));
  historyCount = computed(() => this.historyRequests().length);

  totalCount = computed(() => this.requests().length);
  totalHours = computed(() => this.requests().reduce((sum, r) => sum + (r.requestedHours || 0), 0));

  // ── Filter Dropdown Options ───────────────────────────────────────────────
  availableProjects = computed(() => {
    const map = new Map<string, { id: number; name: string; key: string }>();
    for (const r of this.requests()) {
      if (r.issue?.project) {
        map.set(String(r.issue.project.id), r.issue.project);
      }
    }
    return Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name));
  });

  availableRequesters = computed(() => {
    const map = new Map<string, { id: number; name: string; avatarUrl?: string | null }>();
    for (const requester of this.deliveryRequesters()) map.set(String(requester.id), requester);
    for (const r of this.requests()) {
      if (r.requestedBy) {
        map.set(String(r.requestedBy.id), {
          id: r.requestedBy.id,
          name: this.fullName(r.requestedBy),
          avatarUrl: r.requestedBy.avatarUrl,
        });
      }
    }
    return Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name));
  });

  hasActiveFilters = computed(() => {
    return (
      this.searchQuery().trim().length > 0 ||
      this.selectedProject() !== 'ALL' ||
      this.selectedRequester() !== 'ALL' ||
      this.approvalDateRange() !== 'ALL' ||
      this.sortBy() !== 'newest' ||
      this.activeTab() !== 'AWAITING'
    );
  });

  // ── Filtered & Sorted Request List ────────────────────────────────────────
  filteredRequests = computed(() => {
    let list = [...this.requests()];

    list = list.filter((request) => this.matchesApprovalDate(request.createdAt));

    // 1. Status / View Tab Filter
    const tab = this.activeTab();
    if (tab === 'AWAITING') {
      list = list.filter((r) => r.status === 'REQUESTED');
    } else if (tab === 'HISTORY') {
      list = list.filter((r) => r.status !== 'REQUESTED');
    } else if (tab === 'APPROVED') {
      list = list.filter((r) => r.status === 'APPROVED');
    } else if (tab === 'REJECTED') {
      list = list.filter((r) => r.status === 'REJECTED');
    }

    // 2. Project Filter
    const proj = this.selectedProject();
    if (proj !== 'ALL') {
      list = list.filter((r) => String(r.issue?.project?.id) === proj);
    }

    // 3. Requester Filter
    const reqer = this.selectedRequester();
    if (reqer !== 'ALL') {
      list = list.filter((r) => String(r.requestedBy?.id) === reqer);
    }

    // 4. Search Filter
    const query = this.searchQuery().trim().toLowerCase();
    if (query) {
      list = list.filter((r) => {
        const taskKey = r.issue?.key?.toLowerCase() || '';
        const taskTitle = r.issue?.title?.toLowerCase() || '';
        const projectName = r.issue?.project?.name?.toLowerCase() || '';
        const reqName = this.fullName(r.requestedBy).toLowerCase();
        const revName = this.fullName(r.reviewedBy).toLowerCase();
        const reason = (r.reason || '').toLowerCase();
        const rejectionReason = (r.rejectionReason || '').toLowerCase();

        return (
          taskKey.includes(query) ||
          taskTitle.includes(query) ||
          projectName.includes(query) ||
          reqName.includes(query) ||
          revName.includes(query) ||
          reason.includes(query) ||
          rejectionReason.includes(query)
        );
      });
    }

    // 5. Sorting
    const sort = this.sortBy();
    list.sort((a, b) => {
      if (sort === 'newest') {
        return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
      }
      if (sort === 'oldest') {
        return new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
      }
      if (sort === 'hours-desc') {
        return (b.requestedHours || 0) - (a.requestedHours || 0);
      }
      if (sort === 'hours-asc') {
        return (a.requestedHours || 0) - (b.requestedHours || 0);
      }
      return 0;
    });

    return list;
  });

  constructor() {
    // Pending count for the Field Visits → Change requests tab (16 Nov 2026).
    this.fieldVisitApi.changeRequests().subscribe({
      next: (rows) => this.fvChangePending.set((rows || []).filter((c) => c.status === 'Pending').length),
      error: () => {},
    });
    this.load();
    this.loadDeliveryProjects();
    // Loaded up front so the tab badge shows how many trips are waiting
    // before anyone clicks into it.
    this.loadFieldVisits();
    this.loadOthers('TICKETS');
    this.route.queryParamMap.subscribe((params) => {
      const type = params.get('type');
      if (!this.isRequestType(type)) return;
      this.requestType.set(type);
      if (type !== 'HOURS') this.loadOthers(type);
    });
  }

  /** Complete company project list for the shared Delivery filter, not only
   * projects that happen to have a currently-pending approval. */
  private loadDeliveryProjects(): void {
    this.isLoadingDeliveryProjects.set(true);
    this.api.filterOptions().subscribe({
      next: ({ projects, requesters }) => {
        this.deliveryProjects.set((projects || [])
        .filter((project: any) => Number.isInteger(Number(project?.id)) && Number(project.id) > 0)
        .map((project: any) => ({ id: Number(project.id), name: project.name || `Project ${project.id}`, key: project.key ?? null }))
        .sort((a, b) => a.name.localeCompare(b.name)));
        this.deliveryRequesters.set(requesters || []);
      },
      error: () => { this.deliveryProjects.set([]); this.deliveryRequesters.set([]); this.isLoadingDeliveryProjects.set(false); },
      complete: () => this.isLoadingDeliveryProjects.set(false),
    });
  }

  /** Populate picker choices as soon as any approval response arrives. This is
   * also a reliable fallback when the wider project-list permission is denied. */
  private mergeDeliveryFilterOptions(rows: any[]): void {
    const projects = new Map(this.deliveryProjects().map((project) => [project.id, project]));
    const requesters = new Map(this.deliveryRequesters().map((person) => [person.id, person]));
    for (const row of rows || []) {
      const project = row.project ?? row.issue?.project;
      const projectId = Number(project?.id ?? row.projectId);
      if (Number.isInteger(projectId) && projectId > 0) {
        projects.set(projectId, { id: projectId, name: project?.name || `Project ${projectId}`, key: project?.key ?? null });
      }
      const requester = row.approvalRequestedBy ?? row.requestedBy ?? row.raisedBy;
      const requesterId = Number(requester?.id);
      if (Number.isInteger(requesterId) && requesterId > 0) {
        requesters.set(requesterId, {
          id: requesterId,
          name: `${requester.firstName ?? ''} ${requester.lastName ?? ''}`.trim() || `Employee ${requesterId}`,
          avatarUrl: requester.avatarUrl ?? null,
        });
      }
    }
    this.deliveryProjects.set([...projects.values()].sort((a, b) => a.name.localeCompare(b.name)));
    this.deliveryRequesters.set([...requesters.values()].sort((a, b) => a.name.localeCompare(b.name)));
  }

  private isRequestType(value: string | null): value is ProjectRequestType {
    return (
      value != null && ['HOURS', 'TASKS', 'BUDGET', 'SCOPE', 'VISIT_LOCATIONS', 'FIELD_VISITS', 'TICKETS'].includes(value)
    );
  }

  load() {
    this.loading.set(true);
    this.api.listAll({ status: 'ALL' }).subscribe({
      next: (rows) => {
        this.requests.set(rows || []);
        this.mergeDeliveryFilterOptions(rows || []);
        this.loading.set(false);
      },
      error: (err) => {
        this.loading.set(false);
        this.toast.error(err?.error?.message || 'Could not load additional task hours requests');
      },
    });
  }

  refresh() {
    const type = this.requestType();
    type === 'HOURS' ? this.load() : this.loadOthers(type);
  }

  isCurrentQueueLoading(): boolean {
    return this.requestType() === 'HOURS' ? this.loading() : this.loadingOthers();
  }

  currentPendingCount(): number {
    return this.countFor(this.requestType());
  }

  setActiveTab(tab: RequestTabFilter) {
    this.activeTab.set(tab);
  }

  onProjectChange(val: string) {
    this.selectedProject.set(val);
  }

  onRequesterChange(val: string) {
    this.selectedRequester.set(val);
  }

  onSortChange(val: RequestSortOption) {
    this.sortBy.set(val);
  }

  clearSearch() {
    this.searchQuery.set('');
  }

  clearAllFilters() {
    this.searchQuery.set('');
    this.selectedProject.set('ALL');
    this.selectedRequester.set('ALL');
    this.approvalDateRange.set('ALL');
    this.customApprovalStart.set('');
    this.customApprovalEnd.set('');
    this.sortBy.set('newest');
    this.activeTab.set(this.openCount() > 0 ? 'AWAITING' : 'ALL');
  }

  isBusy(id: number) {
    return this.busy().has(id);
  }

  private setBusy(id: number, on: boolean) {
    const next = new Set(this.busy());
    on ? next.add(id) : next.delete(id);
    this.busy.set(next);
  }

  toggleTimeline(r: TaskHoursRequest) {
    const next = new Set(this.expanded());
    if (next.has(r.id)) {
      next.delete(r.id);
      this.expanded.set(next);
      return;
    }
    next.add(r.id);
    this.expanded.set(next);

    if (this.timelines()[r.id]) return;
    this.api.timeline(r.id).subscribe({
      next: (rows) => this.timelines.update((m) => ({ ...m, [r.id]: rows || [] })),
      error: () => this.toast.error('Could not load this request’s history'),
    });
  }

  timelineFor(id: number): TaskHoursActivity[] | null {
    return this.timelines()[id] ?? null;
  }

  startApproveWithEdit(r: TaskHoursRequest) {
    this.cancelReject();
    this.editingHoursId.set(r.id);
    this.approvedHoursDraft = r.requestedHours;
  }

  cancelEdit() {
    this.editingHoursId.set(null);
    this.approvedHoursDraft = null;
  }

  /** Bulk approve / reject for requests waiting on this reviewer (13 Nov 2026). */
  selectedHours = signal<Set<number>>(new Set());
  bulkBusy = signal(false);
  bulkRejectReason = '';
  reviewableRows = computed(() => this.filteredRequests().filter((r: TaskHoursRequest) => this.canReview(r)));
  allReviewableSelected = computed(() => {
    const rows = this.reviewableRows();
    return rows.length > 0 && rows.every((r: TaskHoursRequest) => this.selectedHours().has(r.id));
  });
  toggleHours(id: number) {
    const next = new Set(this.selectedHours());
    next.has(id) ? next.delete(id) : next.add(id);
    this.selectedHours.set(next);
  }
  toggleAllHours(on: boolean) {
    this.selectedHours.set(on ? new Set(this.reviewableRows().map((r: TaskHoursRequest) => r.id)) : new Set());
  }
  clearHoursSelection() { this.selectedHours.set(new Set()); this.bulkRejectReason = ''; }
  async bulkApprove() {
    const rows = this.reviewableRows().filter((r: TaskHoursRequest) => this.selectedHours().has(r.id));
    if (!rows.length || !confirm(`Approve the requested hours on ${rows.length} request${rows.length === 1 ? '' : 's'}?`)) return;
    await this.runBulk(rows, 'APPROVED');
  }
  async bulkReject() {
    const reason = this.bulkRejectReason.trim();
    if (!reason) { this.toast.error('Type a reason for rejecting first'); return; }
    const rows = this.reviewableRows().filter((r: TaskHoursRequest) => this.selectedHours().has(r.id));
    if (!rows.length) return;
    await this.runBulk(rows, 'REJECTED', reason);
  }
  private async runBulk(rows: TaskHoursRequest[], decision: 'APPROVED' | 'REJECTED', reason?: string) {
    this.bulkBusy.set(true);
    let ok = 0;
    for (const r of rows) {
      try {
        await firstValueFrom(this.api.review(r.id, decision, decision === 'APPROVED' ? { approvedHours: r.requestedHours } : { reason }));
        ok++;
      } catch { /* keep going */ }
    }
    this.bulkBusy.set(false);
    this.clearHoursSelection();
    this.timelines.set({});
    this.load();
    const label = decision === 'APPROVED' ? 'approved' : 'rejected';
    if (ok === rows.length) this.toast.success(`${ok} request${ok === 1 ? '' : 's'} ${label}`);
    else this.toast.error(`${ok} of ${rows.length} requests ${label}. Refresh and try the rest again.`);
  }

  approve(r: TaskHoursRequest, approvedHours?: number | null) {
    const hoursToGrant = approvedHours !== undefined ? approvedHours : r.requestedHours;
    if (hoursToGrant != null && (isNaN(Number(hoursToGrant)) || Number(hoursToGrant) <= 0)) {
      this.toast.error('Please enter a valid positive number of hours');
      return;
    }

    this.setBusy(r.id, true);
    this.api.review(r.id, 'APPROVED', { approvedHours: hoursToGrant }).subscribe({
      next: () => {
        this.setBusy(r.id, false);
        this.cancelEdit();
        // Drop timeline cache to refresh
        this.timelines.update((m) => {
          const n = { ...m };
          delete n[r.id];
          return n;
        });
        this.toast.success(`Approved ${hoursToGrant}h for ${r.issue.key}`);
        this.load();
      },
      error: (err) => {
        this.setBusy(r.id, false);
        this.toast.error(err?.error?.message || 'Could not approve the request');
      },
    });
  }

  startReject(r: TaskHoursRequest) {
    this.cancelEdit();
    this.rejectingId.set(r.id);
    this.rejectReason = '';
  }

  cancelReject() {
    this.rejectingId.set(null);
    this.rejectReason = '';
  }

  confirmReject(r: TaskHoursRequest) {
    const reason = this.rejectReason.trim();
    if (!reason) {
      this.toast.error('A rejection reason is required so the requester knows why');
      return;
    }
    this.setBusy(r.id, true);
    this.api.review(r.id, 'REJECTED', { reason }).subscribe({
      next: () => {
        this.setBusy(r.id, false);
        this.cancelReject();
        this.timelines.update((m) => {
          const n = { ...m };
          delete n[r.id];
          return n;
        });
        this.toast.success(`Declined additional task hours on ${r.issue.key}`);
        this.load();
      },
      error: (err) => {
        this.setBusy(r.id, false);
        this.toast.error(err?.error?.message || 'Could not reject the request');
      },
    });
  }

  canReview(r: TaskHoursRequest): boolean {
    return r.status === 'REQUESTED';
  }

  fullName(p: { firstName: string; lastName: string } | null | undefined): string {
    return p ? `${p.firstName} ${p.lastName}`.trim() : '—';
  }

  getInitials(name: string): string {
    if (!name || name === '—') return '?';
    const parts = name.trim().split(/\s+/);
    if (parts.length === 1) return parts[0].substring(0, 2).toUpperCase();
    return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
  }

  getAvatarBg(name: string): string {
    const colors = [
      '#4F46E5',
      '#2563EB',
      '#0D9488',
      '#059669',
      '#6b3fd6',
      '#7e7f80',
      '#7C3AED',
      '#6b3fd6',
    ];
    let hash = 0;
    for (let i = 0; i < name.length; i++) {
      hash = name.charCodeAt(i) + ((hash << 5) - hash);
    }
    const idx = Math.abs(hash) % colors.length;
    return colors[idx];
  }

  actionLabel(action: string): string {
    switch (action) {
      case 'CREATED':
        return 'Request created';
      case 'SUBMITTED':
        return 'Request submitted';
      case 'APPROVED':
        return 'Request approved';
      case 'REJECTED':
        return 'Request declined';
      case 'HOURS_MODIFIED':
        return 'Scope adjusted';
      case 'UPDATED':
        return 'Request updated';
      default:
        return action;
    }
  }

  // ── The other three kinds of project request ──────────────────────────────

  /** What the hero says, so the page describes whichever queue is open. */
  readonly TYPE_META: Record<ProjectRequestType, { title: string; blurb: string }> = {
    HOURS: {
      title: 'Additional Task Hours Requests',
      blurb:
        'Review effort extension requests from delivery teams, authorize task scope adjustments, and audit historical time allocations.',
    },
    TASKS: {
      title: 'Task Approvals',
      blurb:
        'Tasks raised by a project manager, waiting on the technical architect and then an administrator. Until one is approved it sits on the board locked.',
    },
    BUDGET: {
      title: 'Budget Requests',
      blurb:
        'Requests to increase a project\u2019s agreed budget or planned hours. An administrator decides; approving moves the money on the project itself.',
    },
    SCOPE: {
      title: 'Scope Requests',
      blurb:
        'Raised from a project\u2019s Fix button \u2014 anything needing a decision that is not a task or a budget change, with the requester\u2019s own in-scope or out-of-scope call.',
    },
    FIELD_VISITS: {
      title: 'Field Visit Requests',
      blurb:
        'Trips raised by project managers, waiting on an administrator. Approving assigns the tasks and schedules attendance for everyone on the visit.',
    },
    TICKETS: {
      title: 'Project Tickets',
      blurb:
        'Requirements recorded by project managers, often the client\u2019s. Approving one turns it into a task on that project; rejecting needs a reason.',
    },
    VISIT_LOCATIONS: {
      title: 'Visit Location Requests',
      blurb:
        'Review new client and site locations proposed by project managers. Approval makes a location immediately available for field visit planning.',
    },
  };

  get typeTitle(): string {
    return this.TYPE_META[this.requestType()].title;
  }
  get typeBlurb(): string {
    return this.TYPE_META[this.requestType()].blurb;
  }

  setRequestType(type: ProjectRequestType) {
    if (type === this.requestType()) return;
    this.requestType.set(type);
    this.otherActiveTab.set('AWAITING');
    this.fvChangesOn.set(false);
    if (type !== 'HOURS') this.loadOthers(type);
  }

  /**
   * Each queue already answers "what may this person act on" server-side, so
   * the client asks and shows what comes back rather than second-guessing the
   * viewer's role. An architect gets tasks awaiting technical review; an
   * administrator gets everything.
   */
  loadOthers(type: ProjectRequestType) {
    this.loadingOthers.set(true);
    const done = () => this.loadingOthers.set(false);

    if (type === 'TASKS') {
      this.projectsApi.getPendingTaskApprovals().subscribe({
        next: (rows) => {
          this.taskApprovals.set(rows || []);
          this.mergeDeliveryFilterOptions(rows || []);
          // Keep only selections that are still waiting.
          const live = new Set((rows || []).map((r: any) => r.id));
          this.selectedTaskIds.update((set) => new Set([...set].filter((id) => live.has(id))));
          done();
        },
        error: () => {
          this.taskApprovals.set([]);
          done();
        },
      });
    } else if (type === 'BUDGET') {
      this.budgetApi.pending().subscribe({
        next: (rows) => {
          this.budgetRequests.set(rows || []);
          this.mergeDeliveryFilterOptions(rows || []);
          done();
        },
        error: () => {
          this.budgetRequests.set([]);
          done();
        },
      });
    } else if (type === 'SCOPE') {
      this.projectsApi.getPendingScopeRequests().subscribe({
        next: (rows) => {
          this.scopeRequests.set(rows || []);
          this.mergeDeliveryFilterOptions(rows || []);
          done();
        },
        error: () => {
          this.scopeRequests.set([]);
          done();
        },
      });
    } else if (type === 'FIELD_VISITS') {
      this.loadFieldVisits(done);
    } else if (type === 'TICKETS') {
      // The cross-project queue is the administrators' (§29); anyone else gets
      // a refusal, which simply leaves the tab empty.
      this.ticketsApi.pending().subscribe({
        next: (rows) => { this.ticketRequests.set(rows || []); done(); },
        error: () => { this.ticketRequests.set([]); done(); },
      });
    } else if (type === 'VISIT_LOCATIONS') {
      forkJoin({
        capabilities: this.locationApi.capabilities(),
        requests: this.locationApi.list(),
      }).subscribe({
        next: ({ capabilities, requests }) => {
          this.locationCapabilities.set(capabilities);
          this.visitLocationRequests.set(requests || []);
          done();
        },
        error: (err) => {
          this.locationCapabilities.set(null);
          this.visitLocationRequests.set([]);
          done();
          this.toast.error(err?.error?.message || 'Could not load visit location requests');
        },
      });
    }
  }

  /** How many are waiting, for the badge on each type tab. */
  countFor(type: ProjectRequestType): number {
    if (type === 'HOURS') return this.openCount();
    if (type === 'TASKS') return this.taskApprovals().length;
    if (type === 'BUDGET') return this.budgetRequests().length;
    if (type === 'SCOPE') return this.scopeRequests().length;
    if (type === 'FIELD_VISITS') return this.fieldVisitRequests().length;
    if (type === 'TICKETS') return this.ticketRequests().length;
    return this.visitLocationRequests().filter((request) => request.status === 'PENDING').length;
  }

  /** The four summary cards intentionally describe the queue on screen, rather
   * than repeating generic approval counts as people move between tabs. */
  currentQueueKpis(): QueueKpi[] {
    const unique = (values: Array<number | null | undefined>) => new Set(values.filter((v): v is number => v != null)).size;
    if (this.requestType() === 'TASKS') {
      const rows = this.taskApprovals();
      return [
        { label: 'Awaiting Decision', value: rows.length, detail: 'Tasks needing a decision', tone: 'amber' },
        { label: 'Technical Review', value: rows.filter((r) => r.approvalState === 'PENDING_TECHNICAL').length, detail: 'Awaiting architect', tone: 'indigo' },
        { label: 'Administrator Review', value: rows.filter((r) => r.approvalState !== 'PENDING_TECHNICAL').length, detail: 'Ready for administrator', tone: 'emerald' },
        { label: 'Projects Affected', value: unique(rows.map((r) => r.projectId ?? r.project?.id)), detail: 'Delivery plans represented', tone: 'rose' },
      ];
    }
    if (this.requestType() === 'BUDGET') {
      const rows = this.budgetRequests();
      const money = rows.reduce((sum, r) => sum + (r.additionalBudget ?? 0), 0);
      const hours = rows.reduce((sum, r) => sum + (r.additionalHours ?? 0), 0);
      return [
        { label: 'Awaiting Decision', value: rows.length, detail: 'Budget changes awaiting review', tone: 'amber' },
        { label: 'Additional Budget', value: money.toLocaleString(), detail: 'Requested across this queue', tone: 'emerald' },
        { label: 'Additional Task Hours', value: `${hours.toFixed(1)}h`, detail: 'Requested delivery capacity', tone: 'indigo' },
        { label: 'Projects Affected', value: unique(rows.map((r) => r.project?.id)), detail: 'Projects with a request', tone: 'rose' },
      ];
    }
    if (this.requestType() === 'SCOPE') {
      const rows = this.scopeRequests();
      return [
        { label: 'Awaiting Decision', value: rows.length, detail: 'Scope calls awaiting review', tone: 'amber' },
        { label: 'In Scope', value: rows.filter((r) => r.scope === 'IN_SCOPE').length, detail: 'Raised as included work', tone: 'emerald' },
        { label: 'Out of Scope', value: rows.filter((r) => r.scope === 'OUT_OF_SCOPE').length, detail: 'Raised as a change', tone: 'rose' },
        { label: 'Projects Affected', value: unique(rows.map((r) => r.projectId)), detail: 'Projects needing clarity', tone: 'indigo' },
      ];
    }
    if (this.requestType() === 'VISIT_LOCATIONS') {
      const rows = this.visitLocationRequests();
      return [
        { label: 'Awaiting Decision', value: rows.filter((r) => r.status === 'PENDING').length, detail: 'Locations needing review', tone: 'amber' },
        { label: 'Geocoded', value: rows.filter((r) => r.latitude != null && r.longitude != null).length, detail: 'With a map coordinate', tone: 'emerald' },
        { label: 'Client Linked', value: rows.filter((r) => !!r.leadContact).length, detail: 'Attached to a client contact', tone: 'indigo' },
        { label: 'All Proposals', value: rows.length, detail: 'Locations in this queue', tone: 'rose' },
      ];
    }
    if (this.requestType() === 'TICKETS') {
      const rows = this.ticketRequests();
      return [
        { label: 'Awaiting Decision', value: rows.length, detail: 'Tickets needing a decision', tone: 'amber' },
        { label: 'Critical / High', value: rows.filter((r) => r.priority === 'CRITICAL' || r.priority === 'HIGH').length, detail: 'Urgent requirements', tone: 'rose' },
        { label: 'Estimated Hours', value: `${rows.reduce((s, r) => s + (r.estimatedHours ?? 0), 0).toFixed(1)}h`, detail: 'If all become tasks', tone: 'indigo' },
        { label: 'Projects Affected', value: unique(rows.map((r) => r.project?.id)), detail: 'Projects with a ticket', tone: 'emerald' },
      ];
    }
    const rows = this.fieldVisitRequests();
    return [
      { label: 'Awaiting Decision', value: rows.length, detail: 'Trips needing approval', tone: 'amber' },
      { label: 'People Travelling', value: rows.reduce((sum, r) => sum + (r.members?.length ?? 0), 0), detail: 'Assigned across proposed trips', tone: 'emerald' },
      { label: 'Tasks Planned', value: rows.reduce((sum, r) => sum + (r.tasks?.length ?? 0), 0), detail: 'Work items to activate', tone: 'indigo' },
      { label: 'Visit Days', value: rows.reduce((sum, r) => sum + (r.visitDays ?? 0), 0), detail: 'Total proposed field time', tone: 'rose' },
    ];
  }
  // ── Task approvals ────────────────────────────────────────────────────────

  approvalStageLabel(issue: any): string {
    return issue?.approvalState === 'PENDING_TECHNICAL'
      ? 'Awaiting technical architect'
      : 'Awaiting administrator';
  }

  private readTaskView(): 'TABLE' | 'CARDS' {
    try { return localStorage.getItem('taskApprovalsView') === 'CARDS' ? 'CARDS' : 'TABLE'; } catch { return 'TABLE'; }
  }

  setTaskView(v: 'TABLE' | 'CARDS') {
    this.taskView.set(v);
    try { localStorage.setItem('taskApprovalsView', v); } catch { /* per-viewer convenience only */ }
  }

  /** Who the task is for: its assignee, then any other members. */
  /** The face for the "Assigned to" column: the assignee, else the first member. */
  taskPerson(t: any): any {
    return t?.assignee ?? (t?.members || []).map((m: any) => m.employee).find(Boolean) ?? null;
  }

  taskPeople(t: any): string {
    const names: string[] = [];
    const seen = new Set<number>();
    const add = (p: any) => {
      if (!p || seen.has(p.id)) return;
      seen.add(p.id);
      names.push(`${p.firstName ?? ''} ${p.lastName ?? ''}`.trim());
    };
    add(t.assignee);
    (t.members || []).forEach((m: any) => add(m.employee));
    return names.filter(Boolean).join(', ') || 'Unassigned';
  }

  isTaskSelected(id: number) {
    return this.selectedTaskIds().has(id);
  }

  toggleTaskSelected(id: number) {
    this.selectedTaskIds.update((set) => {
      const next = new Set(set);
      next.has(id) ? next.delete(id) : next.add(id);
      return next;
    });
  }

  toggleAllTasks() {
    const all = this.allTasksSelected();
    this.selectedTaskIds.set(all ? new Set() : new Set(this.filteredTaskApprovals().map((t) => t.id)));
  }

  /**
   * Approve or send back every selected task. One confirmation (or one reason
   * for all of them when sending back), then the same per-task review the
   * single buttons use — so permissions and notifications are unchanged.
   */
  async bulkDecideTasks(action: 'APPROVE' | 'REJECT') {
    const picked = this.filteredTaskApprovals().filter((t) => this.selectedTaskIds().has(t.id));
    if (!picked.length || this.bulkTaskBusy()) return;
    const n = picked.length;

    let reason: string | undefined;
    if (action === 'REJECT') {
      const typed = await this.dialog.prompt(
        `Send ${n} ${n === 1 ? 'task' : 'tasks'} back? The same reason goes to each, and the manager who raised them can send them back once fixed.`,
        `Send ${n} ${n === 1 ? 'Task' : 'Tasks'} Back`,
        { placeholder: 'e.g. Needs estimates and clearer acceptance criteria', confirmLabel: 'Send back', required: true },
      );
      if (!typed || !typed.trim()) return;
      reason = typed.trim();
    } else {
      const ok = await this.dialog.confirm(
        `Approve ${n} ${n === 1 ? 'task' : 'tasks'}? ${n === 1 ? 'It becomes' : 'They become'} ordinary work the team can pick up.`,
        `Approve ${n} ${n === 1 ? 'Task' : 'Tasks'}`,
        'Approve',
        'Cancel',
      );
      if (!ok) return;
    }

    this.bulkTaskBusy.set(true);
    let done = 0;
    const failed: string[] = [];
    for (const t of picked) {
      try {
        await firstValueFrom(this.projectsApi.reviewIssueApproval(t.projectId, t.id, action, reason));
        done++;
      } catch (err: any) {
        failed.push(`${t.key}: ${err?.error?.message || 'failed'}`);
      }
    }
    this.bulkTaskBusy.set(false);
    this.selectedTaskIds.set(new Set());

    if (done) this.toast.success(`${done} ${done === 1 ? 'task' : 'tasks'} ${action === 'APPROVE' ? 'approved' : 'sent back'}`);
    if (failed.length) this.toast.error(`${failed.length} could not be done — ${failed.slice(0, 3).join('; ')}${failed.length > 3 ? '…' : ''}`);
    this.loadOthers('TASKS');
  }

  async decideTaskApproval(issue: any, action: 'APPROVE' | 'REJECT') {
    let reason: string | undefined;
    if (action === 'REJECT') {
      const typed = await this.dialog.prompt(
        `What needs changing on "${issue.title}"? The manager who raised it will see this and can send it back once fixed.`,
        'Send Task Back',
        {
          placeholder: 'e.g. Needs an estimate and a clearer acceptance criterion',
          confirmLabel: 'Send back',
          required: true,
        },
      );
      if (!typed || !typed.trim()) return;
      reason = typed.trim();
    } else {
      const ok = await this.dialog.confirm(
        `Approve "${issue.title}"? It becomes ordinary work the team can pick up.`,
        'Approve Task',
        'Approve',
        'Cancel',
      );
      if (!ok) return;
    }

    this.projectsApi.reviewIssueApproval(issue.projectId, issue.id, action, reason).subscribe({
      next: () => {
        this.toast.success(action === 'APPROVE' ? 'Task approved' : 'Sent back to the manager');
        this.loadOthers('TASKS');
      },
      error: (err) => this.toast.error(err?.error?.message || 'Could not record that decision'),
    });
  }

  /**
   * §PB8: archive rather than send back. Its own action, and its own button,
   * because "fix this and return" and "this is not happening" are different
   * decisions and collapsing them is how rejection quietly became a dead end.
   */
  async archiveTaskApproval(issue: any) {
    const reason = await this.dialog.prompt(
      `Archive "${issue.title}" instead of sending it back? It will not return for approval, and the manager who raised it will be told why.`,
      'Archive Task',
      {
        placeholder: 'e.g. Duplicate of TSK-19, closing this one',
        confirmLabel: 'Archive task',
        required: true,
      },
    );
    if (!reason || !reason.trim()) return;

    this.projectsApi.archiveIssueFromApproval(issue.projectId, issue.id, reason.trim()).subscribe({
      next: () => {
        this.toast.success('Task archived');
        this.loadOthers('TASKS');
      },
      error: (err) => this.toast.error(err?.error?.message || 'Could not archive that task'),
    });
  }

  // ── Field Visit Details Modal ─────────────────────────────────────────────
  viewingVisit = signal<FieldVisitRequest | null>(null);

  openVisitDetails(r: FieldVisitRequest) {
    this.viewingVisit.set(r);
  }

  closeVisitDetails() {
    this.viewingVisit.set(null);
  }

  /** Approve or reject from the modal, then close it. */
  async decideVisitFromModal(r: FieldVisitRequest, decision: 'APPROVED' | 'REJECTED') {
    this.closeVisitDetails();
    await this.decideFieldVisit(r, decision);
  }

  isGeneralVisit(r: FieldVisitRequest): boolean {
    return !!r.project?.isSystem;
  }

  /** "09:00" → "9:00 AM", for the visit's daily hours. */
  clockLabel(t?: string | null): string {
    if (!t) return '';
    const [h, m] = t.split(':').map(Number);
    if (!Number.isFinite(h)) return t;
    const ampm = h >= 12 ? 'PM' : 'AM';
    return `${((h + 11) % 12) + 1}:${String(m || 0).padStart(2, '0')} ${ampm}`;
  }

  // ── Budget / extra-hours View modal (14 Dec 2026) ─────────────────────────
  viewingBudget = signal<BudgetRequest | null>(null);

  // ── Task Details Modal (§Complete Task Inspection) ────────────────────────
  viewingTask = signal<any | null>(null);

  openTaskDetails(t: any) {
    this.viewingTask.set(t);
  }

  closeTaskDetails() {
    this.viewingTask.set(null);
  }

  @HostListener('document:keydown.escape')
  onEscapeKey() {
    this.projectPicker.set(null);
    this.filterPicker.set(null);
    if (this.viewingVisit()) {
      this.closeVisitDetails();
      return;
    }
    if (this.viewingBudget()) {
      this.viewingBudget.set(null);
      return;
    }
    if (this.viewingTask()) {
      this.closeTaskDetails();
    }
  }

  @HostListener('document:click', ['$event'])
  onDocumentClick(event: MouseEvent) {
    const target = event.target as HTMLElement | null;
    if (target?.closest('.delivery-project-select, .thr-select-wrap, .task-date-picker')) return;
    this.projectPicker.set(null);
    this.filterPicker.set(null);
  }

  async decideFromModal(issue: any, action: 'APPROVE' | 'REJECT') {
    await this.decideTaskApproval(issue, action);
    this.closeTaskDetails();
  }

  async archiveFromModal(issue: any) {
    await this.archiveTaskApproval(issue);
    this.closeTaskDetails();
  }

  getPriorityColor(priority: string | undefined | null): string {
    const colors: Record<string, string> = {
      'CRITICAL': '#ef4444',
      'HIGH': '#f97316',
      'MEDIUM': '#0c66e4',
      'LOW': '#22c55e',
    };
    return (priority && colors[priority]) || '#94a3b8';
  }

  getPriorityLabel(priority: string | undefined | null): string {
    if (!priority) return 'None';
    return priority.charAt(0).toUpperCase() + priority.slice(1).toLowerCase();
  }

  getPriorityBadgeClass(priority: string | undefined | null): string {
    const p = (priority || '').toUpperCase();
    if (p === 'CRITICAL') return 'priority-critical';
    if (p === 'HIGH') return 'priority-high';
    if (p === 'MEDIUM') return 'priority-medium';
    if (p === 'LOW') return 'priority-low';
    return 'priority-default';
  }

  /** Deduplicate team members so the assignee isn't listed twice */
  getFilteredMembers(task: any): any[] {
    if (!task?.members || !Array.isArray(task.members)) return [];
    const assigneeId = task.assignee?.id;
    if (!assigneeId) return task.members;
    return task.members.filter((m: any) => m.employee?.id !== assigneeId);
  }

  // ── Budget requests ───────────────────────────────────────────────────────

  async decideBudgetRequest(request: BudgetRequest, decision: 'APPROVED' | 'REJECTED') {
    let reason: string | undefined;
    if (decision === 'REJECTED') {
      const typed = await this.dialog.prompt(
        `Why is this budget request being rejected?`,
        'Reject Budget Request',
        {
          placeholder: 'e.g. Not this quarter — revisit after the next milestone',
          confirmLabel: 'Reject request',
          required: true,
        },
      );
      if (!typed || !typed.trim()) return;
      reason = typed.trim();
    } else {
      const ok = await this.dialog.confirm(
        'Approving applies the increase to the project immediately. Continue?',
        'Approve Budget Request',
        'Approve',
        'Cancel',
      );
      if (!ok) return;
    }

    this.budgetApi.review(request.id, decision, reason).subscribe({
      next: () => {
        this.toast.success(
          decision === 'APPROVED' ? 'Budget request approved' : 'Budget request rejected',
        );
        this.loadOthers('BUDGET');
      },
      error: (err) => this.toast.error(err?.error?.message || 'Could not record that decision'),
    });
  }

  // ── Scope requests ────────────────────────────────────────────────────────

  scopeLabel(scope: string): string {
    return scope === 'OUT_OF_SCOPE' ? 'Out of scope' : 'In scope';
  }

  async decideTicket(ticket: ProjectTicket, decision: 'APPROVED' | 'REJECTED') {
    let reason: string | undefined;
    if (decision === 'REJECTED') {
      const typed = await this.dialog.prompt(
        `Why is "${ticket.title}" being rejected?`,
        'Reject Ticket',
        { placeholder: 'e.g. Not part of this phase', confirmLabel: 'Reject ticket', required: true },
      );
      if (!typed || !typed.trim()) return;
      reason = typed.trim();
    } else {
      const ok = await this.dialog.confirm(
        `Approve ${ticket.ticketNumber} "${ticket.title}"? It becomes a task on ${ticket.project?.name ?? 'the project'}.`,
        'Approve Ticket',
        'Approve',
        'Cancel',
      );
      if (!ok) return;
    }
    this.ticketsApi.review(ticket.id, decision, reason).subscribe({
      next: () => {
        this.toast.success(decision === 'APPROVED' ? 'Ticket approved — task created' : 'Ticket rejected');
        this.loadOthers('TICKETS');
      },
      error: (err) => this.toast.error(err?.error?.message || 'Could not save the decision'),
    });
  }

  /**
   * Bulk approve / reject for Scope, Tickets, Visit locations and Field visits
   * (13 Nov 2026). One confirmation, one reason for all; each request still
   * goes through its own review endpoint, so the server's rules apply per row.
   */
  private bulkSel = signal<Record<string, Set<number>>>({});
  bulkHas(type: string, id: number): boolean { return !!this.bulkSel()[type]?.has(id); }
  bulkCount(type: string): number { return this.bulkSel()[type]?.size ?? 0; }
  bulkCan(row: any): boolean {
    return !['APPROVED', 'REJECTED', 'CANCELLED', 'COMPLETED', 'DECLINED'].includes(String(row?.status || '').toUpperCase());
  }
  bulkToggle(type: string, id: number) {
    const all = { ...this.bulkSel() };
    const set = new Set(all[type] ?? []);
    set.has(id) ? set.delete(id) : set.add(id);
    all[type] = set;
    this.bulkSel.set(all);
  }
  bulkAllOn(type: string, rows: any[]): boolean {
    const ok = rows.filter(r => this.bulkCan(r));
    return ok.length > 0 && ok.every(r => this.bulkHas(type, r.id));
  }
  bulkToggleAll(type: string, rows: any[], on: boolean) {
    this.bulkSel.set({ ...this.bulkSel(), [type]: new Set(on ? rows.filter(r => this.bulkCan(r)).map(r => r.id) : []) });
  }
  bulkClear(type: string) { this.bulkSel.set({ ...this.bulkSel(), [type]: new Set() }); }

  async bulkDecide(type: 'SCOPE' | 'TICKETS' | 'VISIT_LOCATIONS' | 'FIELD_VISITS' | 'BUDGET', decision: 'APPROVED' | 'REJECTED') {
    const ids = Array.from(this.bulkSel()[type] ?? []);
    if (!ids.length || this.bulkBusy()) return;
    const noun = ids.length === 1 ? 'request' : 'requests';
    let reason: string | undefined;
    if (decision === 'REJECTED') {
      const typed = await this.dialog.prompt(`Why are these ${ids.length} ${noun} being rejected?`, 'Reject selected', {
        placeholder: 'One reason, sent with every rejection', confirmLabel: `Reject ${ids.length}`, required: true,
      });
      if (!typed || !typed.trim()) return;
      reason = typed.trim();
    } else {
      const ok = await this.dialog.confirm(`Approve ${ids.length} selected ${noun}?`, 'Approve selected', 'Approve', 'Cancel');
      if (!ok) return;
    }
    this.bulkBusy.set(true);
    let done = 0;
    for (const id of ids) {
      try {
        if (type === 'BUDGET') await firstValueFrom(this.budgetApi.review(id, decision, reason));
        else if (type === 'SCOPE') await firstValueFrom(this.projectsApi.reviewScopeRequest(id, decision, reason));
        else if (type === 'TICKETS') await firstValueFrom(this.ticketsApi.review(id, decision, reason));
        else if (type === 'VISIT_LOCATIONS') await firstValueFrom(this.locationApi.review(id, decision, reason));
        else await firstValueFrom(decision === 'APPROVED' ? this.fieldVisitApi.approve(id) : this.fieldVisitApi.reject(id, reason!));
        done++;
      } catch { /* keep going */ }
    }
    this.bulkBusy.set(false);
    this.bulkClear(type);
    this.loadOthers(type as any);
    const label = decision === 'APPROVED' ? 'approved' : 'rejected';
    if (done === ids.length) this.toast.success(`${done} ${done === 1 ? 'request' : 'requests'} ${label}`);
    else this.toast.error(`${done} of ${ids.length} requests ${label}. Refresh and try the rest again.`);
  }

  async decideScopeRequest(request: ScopeRequest, decision: 'APPROVED' | 'REJECTED') {
    let note: string | undefined;
    if (decision === 'REJECTED') {
      const typed = await this.dialog.prompt(
        `Why is "${request.title}" being rejected?`,
        'Reject Scope Request',
        {
          placeholder: 'e.g. Covered by the existing statement of work',
          confirmLabel: 'Reject request',
          required: true,
        },
      );
      if (!typed || !typed.trim()) return;
      note = typed.trim();
    } else {
      const ok = await this.dialog.confirm(
        `Approve "${request.title}"? This formally records the decision.`,
        'Approve Scope Request',
        'Approve',
        'Cancel',
      );
      if (!ok) return;
    }

    this.projectsApi.reviewScopeRequest(request.id, decision, note).subscribe({
      next: () => {
        this.toast.success(decision === 'APPROVED' ? 'Request approved' : 'Request rejected');
        this.loadOthers('SCOPE');
      },
      error: (err) => this.toast.error(err?.error?.message || 'Could not record that decision'),
    });
  }

  async decideVisitLocation(request: VisitLocationRequest, decision: 'APPROVED' | 'REJECTED') {
    let reason: string | undefined;
    if (decision === 'REJECTED') {
      const typed = await this.dialog.prompt(
        `Why should “${request.name}” not be added as a visit location?`,
        'Reject Visit Location',
        {
          placeholder: 'e.g. This site duplicates an existing client location',
          confirmLabel: 'Reject request',
          required: true,
        },
      );
      if (!typed?.trim()) return;
      reason = typed.trim();
    } else {
      const ok = await this.dialog.confirm(
        `Approve “${request.name}”? It will become available in field visit location selectors immediately.`,
        'Approve Visit Location',
        'Approve',
        'Cancel',
      );
      if (!ok) return;
    }

    this.locationApi.review(request.id, decision, reason).subscribe({
      next: () => {
        this.toast.success(
          decision === 'APPROVED' ? 'Visit location approved' : 'Visit location rejected',
        );
        this.loadOthers('VISIT_LOCATIONS');
      },
      error: (err) => this.toast.error(err?.error?.message || 'Could not record that decision'),
    });
  }

  // ── Field visits ──────────────────────────────────────────────────────────

  /**
   * Field-visit records, including settled outcomes, so every status tab has
   * real data. `canReview` still controls the decision buttons themselves.
   */
  loadFieldVisits(done?: () => void) {
    this.fieldVisitApi.list().subscribe({
      next: (rows) => {
        this.fieldVisitRequests.set(rows || []);
        done?.();
      },
      error: () => {
        this.fieldVisitRequests.set([]);
        done?.();
      },
    });
  }

  async decideFieldVisit(r: FieldVisitRequest, decision: 'APPROVED' | 'REJECTED') {
    if (decision === 'REJECTED') {
      const typed = await this.dialog.prompt(
        `Why is ${r.requestNumber} (${r.location}) being rejected? The manager who raised it acts on this.`,
        'Reject Field Visit',
        { placeholder: 'e.g. Dates clash with the site shutdown', confirmLabel: 'Reject request', required: true },
      );
      if (!typed?.trim()) return;
      this.fieldVisitApi.reject(r.id, typed.trim()).subscribe({
        next: () => {
          this.toast.success(`${r.requestNumber} rejected`);
          this.loadFieldVisits();
        },
        error: (err) => this.toast.error(err?.error?.message || 'Could not record that decision'),
      });
      return;
    }
    const ok = await this.dialog.confirm(
      `Approve ${r.requestNumber}? ${r.members?.length || 0} person(s) get the tasks and ${r.visitDays} day(s) of field attendance.`,
      'Approve Field Visit',
      'Approve',
      'Cancel',
    );
    if (!ok) return;
    this.fieldVisitApi.approve(r.id).subscribe({
      next: () => {
        this.toast.success(`${r.requestNumber} approved — tasks and attendance are assigned`);
        this.loadFieldVisits();
      },
      error: (err) => this.toast.error(err?.error?.message || 'Could not record that decision'),
    });
  }

  formatFileSize(bytes?: number | null): string {
    if (!bytes) return '';
    const kb = bytes / 1024;
    return kb < 1024 ? `${Math.round(kb)} KB` : `${(kb / 1024).toFixed(1)} MB`;
  }

  // ── Edit & approve ───────────────────────────────────────────────────────
  // An administrator corrects a request and approves it in one step. Their
  // edit is the decision, so it is not sent for a second approval; the server
  // keeps what was asked for and logs every change with the reason given.

  /** Administrators only: anyone else's edit would be approving their own change. */
  isAdmin = computed(() => ['SUPERADMIN', 'SUPER_ADMIN', 'ADMIN'].includes(this.auth.currentUser()?.role));

  editApproval = signal<EditApprovalState | null>(null);

  openEditApprove(type: ProjectRequestType, item: any) {
    const day = (v: any) => (v ? String(v).slice(0, 10) : '');
    let title = 'Edit & approve';
    let fields: EditApprovalField[] = [];
    switch (type) {
      case 'HOURS':
        title = `Edit & approve: ${item.issue?.key ?? ''} extra hours`;
        fields = [{ key: 'approvedHours', label: 'Hours to grant', kind: 'number', value: item.requestedHours, original: item.requestedHours, hint: `Requested ${item.requestedHours}h` }];
        break;
      case 'BUDGET':
        title = 'Edit & approve: budget request';
        // 14 Dec 2026: one hours box per person when the request names people;
        // the total is their sum (worked out on the server).
        fields = [
          ...((item.memberHours || []) as any[]).map((m) => ({ key: `m_${m.employeeId}`, label: m.name, kind: 'number' as const, value: m.hours, original: m.hours, hint: `Requested ${m.hours}h` })),
          ...(item.memberHours?.length ? [] : [{ key: 'additionalHours', label: 'Extra hours to grant', kind: 'number' as const, value: item.additionalHours, original: item.additionalHours, hint: item.additionalHours != null ? `Requested ${item.additionalHours}h` : 'None requested' }]),
          { key: 'additionalBudget', label: 'Extra budget to grant', kind: 'number', value: item.additionalBudget, original: item.additionalBudget, hint: item.additionalBudget != null ? `Requested ${item.additionalBudget}` : 'None requested' },
        ];
        break;
      case 'SCOPE':
        title = 'Edit & approve: scope request';
        fields = [
          { key: 'title', label: 'Title', kind: 'text', value: item.title, original: item.title },
          { key: 'scope', label: 'Scope', kind: 'select', value: item.scope, original: item.scope, options: [{ value: 'IN_SCOPE', label: 'In scope' }, { value: 'OUT_OF_SCOPE', label: 'Out of scope' }] },
          { key: 'body', label: 'Description', kind: 'textarea', value: item.body, original: item.body },
        ];
        break;
      case 'TASKS':
        title = `Edit & approve: ${item.key ?? 'task'}`;
        fields = [
          { key: 'title', label: 'Title', kind: 'text', value: item.title, original: item.title },
          { key: 'priority', label: 'Priority', kind: 'select', value: item.priority, original: item.priority, options: ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW'].map((p) => ({ value: p, label: p.charAt(0) + p.slice(1).toLowerCase() })) },
          { key: 'startDate', label: 'Start date', kind: 'date', value: day(item.startDate), original: day(item.startDate) },
          { key: 'dueDate', label: 'Due date', kind: 'date', value: day(item.dueDate), original: day(item.dueDate) },
          { key: 'estimatedHours', label: 'Estimate (hours)', kind: 'number', value: item.estimatedHours, original: item.estimatedHours },
        ];
        break;
      case 'VISIT_LOCATIONS':
        title = 'Edit & approve: visit location';
        fields = [
          { key: 'name', label: 'Name', kind: 'text', value: item.name, original: item.name },
          { key: 'address', label: 'Address', kind: 'textarea', value: item.address ?? '', original: item.address ?? '' },
          { key: 'latitude', label: 'Latitude', kind: 'number', value: item.latitude, original: item.latitude },
          { key: 'longitude', label: 'Longitude', kind: 'number', value: item.longitude, original: item.longitude },
        ];
        break;
      case 'FIELD_VISITS':
        title = `Edit & approve: ${item.requestNumber ?? 'field visit'}`;
        fields = [
          { key: 'location', label: 'Site', kind: 'text', value: item.location, original: item.location },
          { key: 'startDate', label: 'From', kind: 'date', value: day(item.startDate), original: day(item.startDate) },
          { key: 'endDate', label: 'To', kind: 'date', value: day(item.endDate), original: day(item.endDate) },
          { key: 'startTime', label: 'Expected clock-in', kind: 'time', value: item.startTime, original: item.startTime },
          { key: 'endTime', label: 'Expected clock-out', kind: 'time', value: item.endTime, original: item.endTime },
        ];
        break;
    }
    this.editApproval.set({ type, item, title, fields, reason: '', busy: false });
  }

  closeEditApprove() {
    if (!this.editApproval()?.busy) this.editApproval.set(null);
  }

  setEditField(key: string, value: any) {
    const st = this.editApproval();
    if (!st) return;
    this.editApproval.set({ ...st, fields: st.fields.map((f) => (f.key === key ? { ...f, value } : f)) });
  }

  setEditReason(reason: string) {
    const st = this.editApproval();
    if (st) this.editApproval.set({ ...st, reason });
  }

  /** Only what the administrator actually changed is sent. */
  editedFields(st: EditApprovalState | null): Record<string, any> {
    if (!st) return {};
    const out: Record<string, any> = {};
    for (const f of st.fields) {
      const norm = (v: any) => (v == null ? '' : String(v).trim());
      if (norm(f.value) === norm(f.original)) continue;
      out[f.key] = f.kind === 'number'
        ? (f.value === '' || f.value == null ? null : Number(f.value))
        : f.kind === 'date' ? (f.value || null) : f.value;
    }
    return out;
  }

  editChangedCount = computed(() => Object.keys(this.editedFields(this.editApproval())).length);

  /** Budget edit (14 Dec 2026): the person behind an m_<id> field, and the total being granted. */
  eaPerson(ea: EditApprovalState, key: string): any {
    return ((ea.item?.memberHours || []) as any[]).find((m) => `m_${m.employeeId}` === key) ?? null;
  }
  eaHoursTotal(ea: EditApprovalState): number {
    const people = ea.fields.filter((f) => f.key.startsWith('m_'));
    const list = people.length ? people : ea.fields.filter((f) => f.key === 'additionalHours');
    return Math.round(list.reduce((t, f) => t + (Number(f.value) || 0), 0) * 100) / 100;
  }

  submitEditApprove() {
    const st = this.editApproval();
    if (!st || st.busy) return;
    const edits = this.editedFields(st);
    const changed = Object.keys(edits).length > 0;
    const editReason = st.reason.trim();
    if (changed && !editReason) {
      this.toast.error('Say why you changed the request — the requester sees this');
      return;
    }
    const reasonArg = changed ? editReason : undefined;
    this.editApproval.set({ ...st, busy: true });

    const done = (msg: string, reload: () => void) => ({
      next: () => {
        this.toast.success(changed ? `${msg} with your changes` : msg);
        this.editApproval.set(null);
        reload();
      },
      error: (err: any) => {
        this.toast.error(err?.error?.message || 'Could not record that decision');
        const cur = this.editApproval();
        if (cur) this.editApproval.set({ ...cur, busy: false });
      },
    });

    const it = st.item;
    switch (st.type) {
      case 'HOURS':
        this.api.review(it.id, 'APPROVED', {
          approvedHours: edits['approvedHours'] ?? it.requestedHours, editReason: reasonArg,
        }).subscribe(done('Hours approved', () => this.load()));
        break;
      case 'BUDGET': {
        const people = (it.memberHours || []) as any[];
        const out: any = { ...edits };
        if (people.length) {
          for (const k of Object.keys(out)) if (k.startsWith('m_')) delete out[k];
          if (Object.keys(edits).some((k) => k.startsWith('m_'))) {
            out.memberHours = people.map((m) => {
              const f = st.fields.find((x) => x.key === `m_${m.employeeId}`);
              return { employeeId: m.employeeId, hours: Number(f?.value ?? m.hours) || 0 };
            });
          }
        }
        this.budgetApi.review(it.id, 'APPROVED', undefined, changed ? out : undefined, reasonArg)
          .subscribe(done('Budget request approved', () => this.loadOthers('BUDGET')));
        break;
      }
      case 'SCOPE':
        this.projectsApi.reviewScopeRequest(it.id, 'APPROVED', undefined, changed ? edits : undefined, reasonArg)
          .subscribe(done('Scope request approved', () => this.loadOthers('SCOPE')));
        break;
      case 'TASKS':
        this.projectsApi.reviewIssueApproval(it.projectId, it.id, 'APPROVE', undefined, changed ? edits : undefined, reasonArg)
          .subscribe(done(`${it.key ?? 'Task'} approved`, () => this.loadOthers('TASKS')));
        break;
      case 'VISIT_LOCATIONS':
        this.locationApi.review(it.id, 'APPROVED', undefined, changed ? edits : undefined, reasonArg)
          .subscribe(done('Location approved', () => this.loadOthers('VISIT_LOCATIONS')));
        break;
      case 'FIELD_VISITS':
        this.fieldVisitApi.approve(it.id, changed ? { edits, editReason: reasonArg } : {})
          .subscribe(done(`${it.requestNumber ?? 'Field visit'} approved`, () => this.loadFieldVisits()));
        break;
    }
  }
}

export interface EditApprovalField {
  key: string;
  label: string;
  kind: 'text' | 'textarea' | 'number' | 'date' | 'time' | 'select';
  value: any;
  original: any;
  hint?: string;
  options?: { value: string; label: string }[];
}

export interface EditApprovalState {
  type: ProjectRequestType;
  item: any;
  title: string;
  fields: EditApprovalField[];
  reason: string;
  busy: boolean;
}
