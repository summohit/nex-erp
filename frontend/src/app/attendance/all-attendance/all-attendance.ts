import { Component, OnInit, OnDestroy, signal, computed, inject, HostListener } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { HotToastService } from '@ngneat/hot-toast';
import { Router } from '@angular/router';
import {
  LucideCalendarClock,
  LucideRotateCcw,
  LucideSearch,
  LucideX,
  LucideChevronDown,
  LucideCheck,
  LucideFilter,
  LucideDownload,
  LucideUserCheck,
  LucideUserX,
  LucideClock,
  LucideAlertTriangle,
  LucideDoorOpen,
  LucideCalendarDays,
  LucideBuilding,
  LucideUser,
  LucideTimer,
  LucideTimerOff,
  LucideCheckCircle2,
  LucideEye,
  LucideMapPin,
  LucideInbox,
  LucideStarHalf,
  LucideAlertCircle,
  LucidePlane,
  LucideStar,
  LucideCalendar,
  LucideLayoutGrid,
  LucideList,
  LucideZap,
  LucideTrophy,
  LucideAward,
  LucideRoute,
  LucideCar,
  LucideHouse,
  LucideUsers
} from '@lucide/angular';
import { forkJoin, firstValueFrom, switchMap, of } from 'rxjs';
import { ProfileModalService } from '../../shared/profile-modal/profile-modal.service';
import { AttendanceService, AttendanceRecord } from '../../services/attendance';
import { isRestDay } from '../../shared/utils/weekly-offs';
import { MasterDataService, Department } from '../../services/master-data.service';
import { EmployeeService, Employee } from '../../services/employee.service';
import { LeavesService } from '../../services/leaves';
import { ShiftsService, RosterShift } from '../../services/shifts.service';
import { AuthService } from '../../services/auth.service';
import { PageHeaderComponent } from '../../shared/components/page-header/page-header';
import { AttendanceFilterDrawerComponent, AttendanceFilterValue, AttendanceDatePreset } from '../../shared/components/attendance-filter-drawer/attendance-filter-drawer';

export interface DayMatrixStatus {
  dayNumber: number;
  weekdayStr: string;
  date: Date;
  dateStr: string;
  isWeekend: boolean;
  isFuture: boolean;
  status: 'Present' | 'Half Day' | 'Late' | 'Absent' | 'On Meeting' | 'On Leave' | 'Holiday' | 'Day Off' | 'Missed Clock Out' | 'Empty';
  tooltip: string;
  record?: AttendanceRecord;
  /** Why this day carries the status it does — shown on hover. */
  reason?: string;
  /** This day counts towards the row's "present" tally. */
  countsPresent?: boolean;
  /** This day counts towards the row's "working days" denominator. */
  countsWorking?: boolean;
  /** Pending regularization request applied by the employee for this day. */
  pendingRegularization?: any;
}

export interface EmployeeMatrixRow {
  employee: any;
  days: DayMatrixStatus[];
  totalPresent: number;
  totalWorkingDays: number;
}

interface WorkLocationBreakdown {
  office: number;
  onsite: number;
  remote: number;
  officePercent: number;
  onsitePercent: number;
  remotePercent: number;
}

@Component({
  selector: 'app-all-attendance',
  standalone: true,
  imports: [
    PageHeaderComponent,
    AttendanceFilterDrawerComponent,
    CommonModule, FormsModule,
    LucideCalendarClock, LucideRotateCcw, LucideSearch, LucideX,
    LucideChevronDown, LucideCheck, LucideFilter, LucideDownload,
    LucideUserCheck, LucideUserX, LucideClock,
    LucideAlertTriangle, LucideDoorOpen, LucideCalendarDays,
    LucideBuilding, LucideUser, LucideTimer, LucideTimerOff, LucideCheckCircle2,
    LucideEye, LucideMapPin, LucideInbox,
    LucideStarHalf, LucideAlertCircle,
    LucidePlane, LucideStar, LucideCalendar, LucideLayoutGrid, LucideList,
    LucideZap, LucideTrophy, LucideAward,
    LucideRoute, LucideCar, LucideHouse, LucideUsers
  ],
  templateUrl: './all-attendance.html',
  styleUrls: ['./all-attendance.css']
})
export class AllAttendanceComponent implements OnInit, OnDestroy {
  private attendanceService = inject(AttendanceService);
  private masterDataService = inject(MasterDataService);
  private employeeService = inject(EmployeeService);
  private shiftsService = inject(ShiftsService);
  private authService = inject(AuthService);
  private toast = inject(HotToastService);
  profileModal = inject(ProfileModalService);
  private router = inject(Router);
  openBiometric() { this.router.navigate(['/attendance/biometric']); }
  private leavesService = inject(LeavesService);
  private auth = inject(AuthService);

  /**
   * "Change this day" in the day pop-up (11 Nov 2026): the same override as
   * Team Timeline, so the Super Admin needn't switch pages. The server checks
   * the role too.
   */
  canOverrideDay = computed(() => ['SUPERADMIN', 'SUPER_ADMIN'].includes(this.auth.currentUser()?.role));
  overrideOpen = signal(false);
  overrideSaving = signal(false);
  overrideForm = { status: 'PRESENT', note: '' };

  openOverride() {
    const st = this.selectedDayDetails()?.status;
    this.overrideForm = { status: st === 'Half Day' ? 'HALF_DAY' : st === 'Absent' ? 'ABSENT' : 'PRESENT', note: '' };
    this.overrideOpen.set(true);
  }

  applyOverride() {
    const d = this.selectedDayDetails();
    const note = (this.overrideForm.note || '').trim();
    if (!d?.employeeId || !note) { this.toast.error('Give a reason for the change'); return; }
    this.overrideSaving.set(true);
    this.leavesService.overrideDay({
      employeeId: d.employeeId,
      date: this.getIstDateString(d.date),
      status: this.overrideForm.status,
      note,
    }).subscribe({
      next: (r) => {
        this.overrideSaving.set(false);
        this.toast.success(r.leavesChanged ? 'Leave cancelled for that day and attendance updated' : 'Attendance updated');
        this.closeDayDetailsModal();
        this.load();
        this.loadToday();
      },
      error: (e) => { this.overrideSaving.set(false); this.toast.error(e?.error?.message || 'Could not change this day'); },
    });
  }

  viewMode = signal<'grid' | 'table'>('grid');
  records = signal<AttendanceRecord[]>([]);
  /** 30 Nov 2026: inactive (switched-off) people are hidden unless asked for. */
  private allRecords: AttendanceRecord[] = [];
  showInactive = signal(false);
  inactiveCount = signal(0);
  private applyInactive() {
    const isOff = (r: any) => r?.employee?.user?.status === 'SUSPENDED';
    this.inactiveCount.set(new Set(this.allRecords.filter(isOff).map((r: any) => r.employeeId ?? r.employee?.id)).size);
    this.records.set(this.showInactive() ? this.allRecords : this.allRecords.filter(r => !isOff(r)));
  }
  toggleInactive() { this.showInactive.update(v => !v); this.applyInactive(); }
  employees = signal<Employee[]>([]);
  departments = signal<Department[]>([]);
  holidays = signal<any[]>([]);
  isLoading = signal(false);
  selectedRecord = signal<AttendanceRecord | null>(null);

  // Selected Day Details for Modal (matching Screenshot 3)
  selectedDayDetails = signal<{
    employeeId: number | null;
    employeeName: string;
    employeeEmail: string;
    employeeDesignation: string;
    employeeDept: string;
    employeeRole: string;
    employeeAvatarUrl: string | null;
    date: Date;
    status: string;
    logs: any[];
    durationStr: string;
    durationLogs: any[];
    durationRecord: AttendanceRecord | undefined;
    isToday: boolean;
    /** Nobody clocked out — the 23:00 sweep closed the day. */
    autoClockedOut: boolean;
    /**
     * The day was closed late (after IST midnight) and the employee was asked
     * for a reason for the missed clock-out. Showed in the day modal.
     */
    missedClockOutReason: string | null;
    /** B3: clocks made away from the office — distance, reason and ruling. */
    outsideOffice: {
      lines: { label: string; km: string; reason: string }[];
      state: string;
      proofUrl: string | null;
      recordId?: number;
      pending?: boolean;
    } | null;
    pendingRegularization?: any;
  } | null>(null);
  isDetailsModalOpen = signal(false);
  isChangeShiftOpen = signal(false);
  changeShiftOptions = signal<RosterShift[]>([]);
  changeShiftId = signal<number | null>(null);
  changeShiftScope = signal<'day' | 'permanent'>('day');
  changeShiftStep = signal<'scope' | 'shift'>('scope');
  dayTab = signal<'attendance' | 'correct' | 'shift'>('attendance');
  dayReasonError = signal('');
  shiftError = signal('');
  isLoadingShifts = signal(false);
  isSavingShift = signal(false);
  isChangeDayOpen = signal(false);
  changeDayStatus = signal<'PRESENT' | 'HALF_DAY' | 'ABSENT' | 'DAY_OFF'>('PRESENT');
  changeDayReason = signal('');
  isSavingDayChange = signal(false);
  /** Refreshes active-session durations while the day-detail modal stays open. */
  private activeDurationTick: ReturnType<typeof setInterval> | null = null;
  activeDurationNow = signal(Date.now());
  /** Floating tooltip state positioned dynamically to avoid table overflow clipping. */
  hoveredTooltip = signal<{
    day: DayMatrixStatus;
    top: number;
    left: number;
    placement: 'top' | 'bottom';
    arrowLeft: number;
  } | null>(null);

  months = [
    { value: 1, label: 'January' }, { value: 2, label: 'February' }, { value: 3, label: 'March' },
    { value: 4, label: 'April' }, { value: 5, label: 'May' }, { value: 6, label: 'June' },
    { value: 7, label: 'July' }, { value: 8, label: 'August' }, { value: 9, label: 'September' },
    { value: 10, label: 'October' }, { value: 11, label: 'November' }, { value: 12, label: 'December' }
  ];
  monthLabels = this.months.map((month) => month.label);
  years: number[] = [];

  // Active Filter state
  filterMonth = new Date().getMonth() + 1;
  filterYear = new Date().getFullYear();
  /** Exact date (yyyy-mm-dd, local) override to show that single day only. */
  private _filterDate = signal<string | null>(null);
  get filterDate(): string | null {
    return this._filterDate();
  }
  set filterDate(v: string | null) {
    this._filterDate.set(v || null);
  }

  /** Bumped on every load() so month/year-dependent computed()s re-evaluate. */
  periodVersion = signal(0);
  filterEmployeeId: number | null = null;
  filterDepartmentId: number | null = null;

  private _filterStatus = signal<string>('');
  get filterStatus(): string {
    return this._filterStatus();
  }
  set filterStatus(v: string) {
    this._filterStatus.set(v || '');
  }

  private _filterFlag = signal<'ALL' | 'LATE' | 'EARLY' | 'ON_TIME' | 'MISSING_OUT'>('ALL');
  get filterFlag(): 'ALL' | 'LATE' | 'EARLY' | 'ON_TIME' | 'MISSING_OUT' {
    return this._filterFlag();
  }
  set filterFlag(v: 'ALL' | 'LATE' | 'EARLY' | 'ON_TIME' | 'MISSING_OUT') {
    this._filterFlag.set(v || 'ALL');
  }

  searchQuery = signal('');
  filterDrawerOpen = signal(false);
  filterStartDate = signal('');
  filterEndDate = signal('');
  filterDatePreset = signal<AttendanceDatePreset>('ALL');
  filterAllDates = signal(false);
  sortBy: 'date_desc' | 'date_asc' | 'name_asc' | 'hours_desc' = 'date_desc';

  // Searchable Dropdown state
  showMonthDropdown = false;
  monthSearchQuery = '';

  showYearDropdown = false;
  yearSearchQuery = '';

  showEmployeeDropdown = false;
  employeeSearchQuery = '';

  showDeptDropdown = false;
  deptSearchQuery = '';

  showStatusDropdown = false;
  statusSearchQuery = '';

  showFlagDropdown = false;
  flagSearchQuery = '';

  readonly statusOptions = [
    { value: '', label: 'All Statuses', icon: '', bgClass: '', iconClass: '' },
    { value: 'Present', label: 'Present', icon: 'check', bgClass: 'bg-present', iconClass: 'status-present' },
    { value: 'Half Day', label: 'Half Day', icon: 'star-half', bgClass: 'bg-half-day', iconClass: 'status-half-day' },
    { value: 'Half Day · Leave', label: 'Half Day · Leave', icon: 'star-half', bgClass: 'bg-half-day', iconClass: 'status-half-day hd-icon-leave' },
    { value: 'Half Day · Late', label: 'Half Day · Late / HR', icon: 'star-half', bgClass: 'bg-half-day', iconClass: 'status-half-day' },
    { value: 'Late', label: 'Late', icon: 'alert-circle', bgClass: 'bg-late', iconClass: 'status-late' },
    { value: 'Absent', label: 'Absent', icon: 'x', bgClass: 'bg-absent', iconClass: 'status-absent' },
    { value: 'On Meeting', label: 'On Meeting', icon: 'users', bgClass: 'bg-meeting', iconClass: 'status-meeting' },
    // Every day spent on a field visit or on site, whatever its status (18 Nov 2026).
    { value: 'Field Visit', label: 'Field Visit', icon: 'car', bgClass: 'bg-fieldvisit', iconClass: 'status-fieldvisit' },
    { value: 'On Leave', label: 'On Leave', icon: 'plane', bgClass: 'bg-leave', iconClass: 'status-leave' },
    { value: 'Holiday', label: 'Holiday', icon: 'star', bgClass: 'bg-holiday', iconClass: 'status-holiday' },
    { value: 'Day Off', label: 'Day Off', icon: 'calendar', bgClass: 'bg-day-off', iconClass: 'status-day-off' },
    { value: 'Missed Clock Out', label: 'Missed Clock Out', icon: 'timer-off', bgClass: 'bg-clockoff', iconClass: 'status-clockoff' },
    { value: 'Regularization Applied', label: 'Regularization Applied', icon: 'clock', bgClass: 'bg-reg-applied', iconClass: 'status-reg-applied' }
  ];

  get statusTags() {
    return this.statusOptions.filter(s => !!s.value);
  }

  readonly flagOptions = [
    { value: 'ALL', label: 'All Flags / Logs' },
    { value: 'LATE', label: 'Late arrival' },
    { value: 'EARLY', label: 'Early Departure' },
    { value: 'ON_TIME', label: 'On time' },
    { value: 'MISSING_OUT', label: 'Missed clock-out' }
  ];
  // computed, not a getter: a getter hands the drawer brand-new arrays on every
  // change detection (the header clock ticks each second), so its *ngFor tore
  // down and rebuilt every <select> — one <option> per employee — and the page
  // froze the moment the drawer opened.
  attendanceFilterGroups = computed(() => [
      {
        key: 'employee',
        label: 'Employee',
        placeholder: 'All Employees',
        options: this.employees().map((employee) => ({
          value: String(employee.id),
          label: `${employee.firstName} ${employee.lastName || ''}`.trim(),
        })),
      },
      {
        key: 'department',
        label: 'Department',
        placeholder: 'All Departments',
        options: this.departments().map((department) => ({
          value: String(department.id),
          label: department.name,
        })),
      },
      {
        key: 'status',
        label: 'Status',
        placeholder: 'All Statuses',
        options: this.statusOptions.filter((option) => !!option.value)
          .map(({ value, label }) => ({ value, label })),
      },
      {
        key: 'flag',
        label: 'Flags',
        placeholder: 'All Flags',
        options: this.flagOptions.filter((option) => option.value !== 'ALL'),
      },
  ]);

  /** Snapshot of the applied filters, taken when the drawer opens. */
  attendanceFilterValues: Record<string, string> = {};

  private currentFilterValues(): Record<string, string> {
    return {
      employee: this.filterEmployeeId ? String(this.filterEmployeeId) : '',
      department: this.filterDepartmentId ? String(this.filterDepartmentId) : '',
      status: this.filterStatus,
      flag: this.filterFlag === 'ALL' ? '' : this.filterFlag,
    };
  }

  constructor() {
    const current = new Date().getFullYear();
    this.years = [current - 2, current - 1, current, current + 1];
  }

  /** Today's position (IST), shown above the period KPIs. */
  today = signal<any | null>(null);
  /** Day strip filters (21 Oct 2026): '' = today; department '' = all. */
  stripDate = signal<string>('');
  stripDept = signal<string>('');
  todayKeyStr = new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
  isTodayStrip() { return !this.stripDate() || this.stripDate() === this.todayKeyStr; }
  setStripDate(v: string) { this.stripDate.set(v && v < this.todayKeyStr ? v : ''); this.loadToday(); }
  setStripDept(v: string) { this.stripDept.set(v || ''); this.loadToday(); }
  shiftStripDay(step: number) {
    const base = new Date(`${this.stripDate() || this.todayKeyStr}T00:00:00Z`);
    base.setUTCDate(base.getUTCDate() + step);
    this.setStripDate(base.toISOString().slice(0, 10));
  }

  loadToday() {
    this.attendanceService.getTodaySummary({ date: this.stripDate() || undefined, departmentId: this.stripDept() || undefined }).subscribe({
      next: (t) => this.today.set(t),
      error: () => this.today.set(null),
    });
  }

  todayPercent(count: number, total: number): number {
    if (!total || count <= 0) return 0;
    return Math.round((count / total) * 100);
  }

  // ── #27: sub-filter under the Missed Clock Out legend chip ──
  missedSub = signal<'ALL' | 'PENDING' | 'APPROVED' | 'REJECTED'>('ALL');
  missedCardOpen = signal(true);
  readonly missedSubOptions: { v: 'ALL' | 'PENDING' | 'APPROVED' | 'REJECTED'; label: string }[] = [
    { v: 'ALL', label: 'All' }, { v: 'PENDING', label: 'Pending' }, { v: 'APPROVED', label: 'Approved' },
    { v: 'REJECTED', label: 'Rejected' },
  ];
  missedCounts = computed(() => {
    const c: Record<string, number> = { ALL: 0, PENDING: 0, APPROVED: 0, REJECTED: 0 };
    for (const row of this.employeeGridRows()) for (const d of row.days) {
      const s = this.missedState(d.record);
      if (s) { c[s]++; c['ALL']++; }
    }
    return c;
  });
  private missedMatches(r: AttendanceRecord | null | undefined): boolean {
    const s = this.missedState(r);
    return !!s && (this.missedSub() === 'ALL' || this.missedSub() === s);
  }

  // ── #27 (19 Nov 2026): missed clock-out states on the grid ──
  canApproveClockOut = signal(false);
  mcoBusy = signal(false);
  mcoNote = '';

  missedState(r: AttendanceRecord | null | undefined): 'PENDING' | 'APPROVED' | 'REJECTED' | null {
    if (!r?.clockIn) return null;
    if (r.clockOutApproval === 'APPROVED') return (r.clockOutReason || r.autoClockedOut) ? 'APPROVED' : null;
    if (r.clockOutApproval === 'REJECTED') return 'REJECTED';
    if (r.clockOutApproval === 'PENDING') return 'PENDING';
    if (!this.clockOutHalfDay(r)) return null;
    return 'PENDING'; // 19 Nov 2026: no separate Auto-closed state — no reason yet counts as Pending
  }

  missedStateLabel(s: string): string {
    return s === 'APPROVED' ? 'Missed clock-out · approved (Present)'
      : s === 'REJECTED' ? 'Missed clock-out · rejected (Half day)'
      : 'Missed clock-out · waiting for approval (Half day)';
  }

  isImageUrl(u?: string | null): boolean { return !!u && /\.(png|jpe?g|webp|gif)(\?|$)/i.test(u); }

  reviewMissed(rec: AttendanceRecord, action: 'APPROVE' | 'REJECT') {
    if (!rec?.id) return;
    this.mcoBusy.set(true);
    this.attendanceService.reviewClockOut(rec.id, action, this.mcoNote.trim() || undefined).subscribe({
      next: () => {
        this.mcoBusy.set(false); this.mcoNote = '';
        this.toast.success(action === 'APPROVE' ? 'Clock-out approved: the day counts as Present.' : 'Clock-out rejected: the day stays a half day.');
        this.isDetailsModalOpen.set(false);
        this.load();
      },
      error: (e: any) => { this.mcoBusy.set(false); this.toast.error(e?.error?.message || 'Could not save the decision'); },
    });
  }

  pendingRegularizations = signal<any[]>([]);
  pendingRegularizationMap = computed(() => {
    const map = new Map<string, any>();
    for (const r of (this.pendingRegularizations() || []) as any[]) {
      if (String(r?.status || '').toUpperCase() !== 'PENDING') continue;
      const empId = r?.employeeId ?? r?.employee?.id;
      const dateStr = r?.date ? this.getBackendDateString(r.date) : '';
      if (empId && dateStr) {
        const key = `${empId}_${dateStr}`;
        if (!map.has(key)) map.set(key, r);
      }
    }
    return map;
  });

  /** Approve a waiting outside-office clock from the day modal (Super Admin only). */
  geoBusy = signal(false);
  approveLocation(id?: number) {
    if (!id) return;
    this.geoBusy.set(true);
    this.attendanceService.reviewGeofence(id, 'APPROVE').subscribe({
      next: () => {
        this.geoBusy.set(false);
        this.toast.success('Location approved: day marked Present.');
        this.isDetailsModalOpen.set(false);
        this.load();
      },
      error: (e: any) => { this.geoBusy.set(false); this.toast.error(e?.error?.message || 'Could not approve the location'); },
    });
  }

  /** Allowed to see the pending queue = allowed to decide (the server checks again). */
  canResolveReg = signal(false);
  regBusy = signal(false);
  regNote = '';

  resolveReg(reg: any, status: 'APPROVED' | 'REJECTED') {
    if (!reg?.id) return;
    if (status === 'REJECTED' && !this.regNote.trim()) { this.toast.error('Add a reason to reject.'); return; }
    this.regBusy.set(true);
    this.attendanceService.resolveRegularization(reg.id, status, status === 'REJECTED' ? this.regNote.trim() : undefined).subscribe({
      next: () => {
        this.regBusy.set(false); this.regNote = '';
        this.toast.success(status === 'APPROVED' ? 'Regularization approved: attendance updated.' : 'Regularization rejected.');
        this.isDetailsModalOpen.set(false);
        this.load();
      },
      error: (e: any) => { this.regBusy.set(false); this.toast.error(e?.error?.message || 'Could not save the decision'); },
    });
  }

  private loadPendingRegularizations() {
    this.attendanceService.getPendingRegularizations('PENDING').subscribe({
      next: (res: any) => { this.pendingRegularizations.set(res || []); this.canResolveReg.set(true); },
      error: () => this.canResolveReg.set(false),
    });
  }

  ngOnInit() {
    this.attendanceService.canApproveClockOuts().subscribe({ next: (r) => this.canApproveClockOut.set(!!r?.canApprove), error: () => this.canApproveClockOut.set(false) });
    this.loadToday();
    // No date is picked on load (19 Oct 2026): the "Today" strip above already
    // answers "who is here today?", and the cards and table show the month.
    this.employeeService.getEmployeesBasicList().subscribe({ next: (res) => this.employees.set(res || []) });
    this.masterDataService.getDepartments(true).subscribe({ next: (res) => this.departments.set(res || []) });
    this.masterDataService.getHolidays().subscribe({ next: (res: any) => this.holidays.set(res || []) });
    this.load();
  }

  ngOnDestroy() {
    if (this.activeDurationTick) clearInterval(this.activeDurationTick);
  }

  /** Opens the employee-by-employee ranking without changing this matrix view. */
  openAttendanceList(): void {
    this.router.navigate(['/attendance/list']);
  }

  load() {
    // filterMonth/filterYear are plain properties, so computed() signals can't see
    // them change. Bump this version so daysOfMonth (and the grid that derives from
    // it) recompute for the newly selected month instead of reusing the first one.
    this.periodVersion.update(v => v + 1);
    // Perf (19 Nov 2026): the year view (Champions) loads AFTER the grid, so its
    // 11 month calls no longer queue in front of the grid the user is waiting for.
    const loadYearAfter = () => { if (this.performersPeriod() === 'year') this.loadYear(); };
    this.isLoading.set(true);
    this.loadRosterDays();
    this.loadPendingRegularizations();
    this.attendanceService.getAllEmployeesAttendance({
      month: this.filterMonth,
      year: this.filterYear,
      employeeId: this.filterEmployeeId || undefined,
      departmentId: this.filterDepartmentId || undefined,
      from: this.filterStartDate() || undefined,
      to: this.filterEndDate() || undefined,
      all: this.filterAllDates(),
    }).subscribe({
      next: (res) => {
        this.allRecords = res || [];
        this.applyInactive();
        this.isLoading.set(false);
        loadYearAfter();
      },
      error: () => {
        this.toast.error('Failed to load attendance records');
        this.isLoading.set(false);
        loadYearAfter();
      }
    });
  }

  openAttendanceFilters(event?: Event): void {
    event?.preventDefault();
    event?.stopPropagation();
    this.attendanceFilterValues = this.currentFilterValues();
    this.filterDrawerOpen.set(true);
  }

  closeAttendanceFilters(): void {
    this.filterDrawerOpen.set(false);
  }

  applyAttendanceFilters(filters: AttendanceFilterValue): void {
    const selectedDate = filters.date || '';
    // Native select events can provide strings. Normalise them before adding
    // one to the zero-based month, otherwise e.g. "9" becomes "91" and the
    // attendance request silently asks for an invalid month.
    const periodMonth = Number(filters.periodMonth);
    const periodYear = Number(filters.periodYear);
    if (Number.isInteger(periodMonth) && periodMonth >= 0 && periodMonth <= 11) {
      this.filterMonth = periodMonth + 1;
    }
    if (Number.isInteger(periodYear) && periodYear > 1900) {
      this.filterYear = periodYear;
    }
    if (selectedDate) {
      const [year, month] = selectedDate.split('-').map(Number);
      this.filterYear = year;
      this.filterMonth = month;
    }
    this.filterDate = selectedDate || null;
    this.filterStartDate.set('');
    this.filterEndDate.set('');
    this.filterDatePreset.set('ALL');
    this.filterAllDates.set(false);
    this.filterEmployeeId = Number(filters.filters['employee']) || null;
    this.filterDepartmentId = Number(filters.filters['department']) || null;
    this.filterStatus = filters.filters['status'] || '';
    const flag = filters.filters['flag'];
    this.filterFlag = flag === 'LATE' || flag === 'EARLY' || flag === 'ON_TIME' || flag === 'MISSING_OUT'
      ? flag
      : 'ALL';
    this.closeAttendanceFilters();
    this.load();
  }

  downloadAttendanceTemplate(): void {
    this.downloadCsv([
      ['employee_id', 'date', 'status', 'clock_in_iso', 'clock_out_iso'],
      ['123', '2026-10-12', 'PRESENT', '2026-10-12T09:30:00+05:30', '2026-10-12T18:30:00+05:30'],
    ], 'attendance-import-template.csv');
  }

  async importAttendanceCsv(event: Event): Promise<void> {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0]; input.value = '';
    if (!file) return;
    const maxImportBytes = 5 * 1024 * 1024;
    const maxImportRows = 2_000;
    if (file.size > maxImportBytes) {
      this.toast.error('This CSV is too large to import here. Split it into files smaller than 5 MB.');
      return;
    }
    const csvRows = this.csvRows(await file.text());
    if (csvRows.length - 1 > maxImportRows) {
      this.toast.error(`This CSV has more than ${maxImportRows.toLocaleString()} rows. Split it into smaller files.`);
      return;
    }
    const rows = csvRows.slice(1).map(([employeeId, date, status, clockIn, clockOut]) => ({
      employeeId: Number(employeeId), date: (date || '').trim(), status: (status || '').trim().toUpperCase(),
      clockIn: (clockIn || '').trim() || undefined, clockOut: (clockOut || '').trim() || undefined,
    })).filter((row) => Number.isInteger(row.employeeId) && /^\d{4}-\d{2}-\d{2}$/.test(row.date));
    if (!rows.length) { this.toast.error('No valid attendance rows found. Use the template format.'); return; }
    if (!confirm(`Import ${rows.length} attendance row${rows.length === 1 ? '' : 's'}? Existing records for those employee dates will be updated.`)) return;
    try {
      const result = await firstValueFrom(this.attendanceService.importAttendance(rows));
      this.toast.success(`Imported ${result.imported} attendance row${result.imported === 1 ? '' : 's'}${result.skipped ? `; ${result.skipped} skipped` : ''}.`);
      this.load();
    } catch (error: any) { this.toast.error(error?.error?.message || 'Could not import attendance.'); }
  }

  private csvRows(text: string): string[][] {
    return text.replace(/^\uFEFF/, '').trim().split(/\r?\n/).filter(Boolean).map((line) =>
      line.match(/(?:[^,\"]+|\"(?:[^\"]|\"\")*\")+/g)?.map((cell) => cell.replace(/^\"|\"$/g, '').replace(/\"\"/g, '\"').trim()) || [],
    );
  }

  private downloadCsv(rows: string[][], fileName: string): void {
    const text = rows.map((row) => row.map((cell) => `"${String(cell ?? '').replace(/"/g, '""')}"`).join(',')).join('\r\n');
    const url = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8;' }));
    const link = document.createElement('a'); link.href = url; link.download = fileName; link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 0);
  }

  get attendanceFilterCount(): number {
    const now = new Date();
    const periodChanged = this.filterMonth !== now.getMonth() + 1 || this.filterYear !== now.getFullYear();
    return Number(!!this.filterDate || periodChanged)
      + Number(!!this.filterEmployeeId)
      + Number(!!this.filterDepartmentId)
      + Number(!!this.filterStatus)
      + Number(this.filterFlag !== 'ALL');
  }

  // Month navigation
  prevMonth() {
    this.filterDate = null;
    if (this.filterMonth === 1) {
      this.filterMonth = 12;
      this.filterYear--;
    } else {
      this.filterMonth--;
    }
    this.load();
  }

  nextMonth() {
    this.filterDate = null;
    if (this.filterMonth === 12) {
      this.filterMonth = 1;
      this.filterYear++;
    } else {
      this.filterMonth++;
    }
    this.load();
  }

  jumpToCurrentMonth() {
    const now = new Date();
    this.filterMonth = now.getMonth() + 1;
    this.filterYear = now.getFullYear();
    this.filterDate = null;
    this.load();
  }

  getBackendDateString(date: Date | string): string {
    const d = new Date(date);
    // Attendance / roster dates are calendar days, not UTC instants. The API
    // serializes a Postgres DATE at IST midnight, which is the preceding UTC
    // evening. Calling toISOString() therefore moved Arshi's Monday off to
    // Sunday in the matrix. Keep the employee's local calendar date instead.
    return this.getLocalDateString(d);
  }

  getLocalDateString(date: Date): string {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  }

  /** Calendar key in the attendance system's single source of truth: IST. */
  private getIstDateString(value: Date | string): string {
    const date = new Date(value);
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit',
    }).formatToParts(date);
    const part = (type: string) => parts.find((item) => item.type === type)?.value || '';
    return `${part('year')}-${part('month')}-${part('day')}`;
  }

  // Days in month calculation for the grid header
  daysOfMonth = computed(() => {
    this.periodVersion();          // dependency: re-run when the month/year changes
    const year = this.filterYear;
    const month = this.filterMonth;
    const totalDays = new Date(year, month, 0).getDate();
    const weekdays = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    const days = [];
    const today = new Date();
    today.setHours(0, 0, 0, 0);

    for (let dayNum = 1; dayNum <= totalDays; dayNum++) {
      const date = new Date(year, month - 1, dayNum);
      // Kept only for the column header's shading. Whether the day is actually
      // OFF is a question about a person, not a date, and is answered per
      // employee below against their branch's weeklyOffs.
      const isWeekend = date.getDay() === 0 || date.getDay() === 6;
      const isFuture = date > today;
      const weekdayStr = weekdays[date.getDay()];
      const dateStr = this.getLocalDateString(date);

      days.push({
        dayNumber: dayNum,
        weekdayStr,
        date,
        dateStr,
        isWeekend,
        isFuture
      });
    }
    return days;
  });

  /**
   * The day columns the grid actually renders. A date filter means "show me
   * that day", so it narrows the grid to that one column rather than drawing
   * the whole month and tinting one cell in it.
   */
  visibleDaysOfMonth = computed(() => {
    const only = this.filterDate;
    const days = this.daysOfMonth();
    return only ? days.filter(d => d.dateStr === only) : days;
  });

  // Employee rows for the Monthly Matrix Grid
  employeeGridRows = computed<EmployeeMatrixRow[]>(() => {
    const records = this.records();
    const holidays = this.holidays();
    const days = this.daysOfMonth();
    const recordMap = this.buildRecordMap(records);
    const emps = this.filteredEmployees(records);

    const statusFilter = this.filterStatus;
    const dateFilter = this.filterDate;

    let rows: EmployeeMatrixRow[] = emps.map(emp => {
      const dayCells = this.buildDayCells(emp, days, recordMap, holidays);

      // A date filter narrows the grid to that one day, so the row's tally has
      // to describe the days on screen — a 1-column grid showing "20/22" is
      // reporting on columns the viewer cannot see.
      const visibleCells = dateFilter
        ? dayCells.filter(d => d.dateStr === dateFilter)
        : dayCells;

      return {
        employee: emp,
        days: visibleCells,
        totalPresent: visibleCells.filter(d => d.countsPresent).length,
        totalWorkingDays: visibleCells.filter(d => d.countsWorking).length || 1
      };
    });

    // When status filter is active, only show employees who have at least one matching day
    if (statusFilter) {
      rows = rows.filter(row => row.days.some(day => this.dayMatchesStatus(day)));
    }

    // When date filter is active, only show employees who have a record or are active on that date
    if (dateFilter) {
      rows = rows.filter(row => row.days.some(day => day.record || !day.isFuture || day.status !== 'Empty'));
    }

    return rows;
  });

  private buildRecordMap(records: AttendanceRecord[]): Map<string, AttendanceRecord> {
    const recordMap = new Map<string, AttendanceRecord>();
    records.forEach(r => {
      const dateStr = this.getBackendDateString(r.date);
      recordMap.set(`${r.employeeId}_${dateStr}`, r);
    });
    return recordMap;
  }

  /**
   * The people the filter bar selects — employee, department and search —
   * with each one's details topped up from their attendance records.
   */
  private filteredEmployees(records: AttendanceRecord[]): any[] {
    const allEmps = this.employees();
    const q = this.searchQuery().toLowerCase().trim();

    const empMap = new Map<number, any>();
    allEmps.forEach(e => empMap.set(e.id, { ...e }));
    records.forEach(r => {
      if (r.employee) {
        const existing = empMap.get(r.employeeId);
        if (existing) {
          empMap.set(r.employeeId, {
            ...existing,
            ...r.employee,
            department: r.employee.department || existing.department,
            designation: r.employee.designation || existing.designation,
            user: r.employee.user || existing.user,
          });
        } else {
          empMap.set(r.employeeId, r.employee);
        }
      }
    });

    let emps = Array.from(empMap.values());

    if (this.filterEmployeeId) {
      emps = emps.filter(e => e.id === this.filterEmployeeId);
    }
    if (this.filterDepartmentId) {
      emps = emps.filter(e => e.departmentId === this.filterDepartmentId || e.department?.id === this.filterDepartmentId);
    }
    if (q) {
      emps = emps.filter(e => {
        const name = `${e.firstName || ''} ${e.lastName || ''}`.toLowerCase();
        const dept = (e.department?.name || '').toLowerCase();
        const desig = (e.designation?.name || '').toLowerCase();
        const code = (e.employeeCode || '').toLowerCase();
        return name.includes(q) || String(e.id).includes(q) || dept.includes(q) || desig.includes(q) || code.includes(q);
      });
    }
    return emps;
  }

  /** One employee's status for each of `days`, and whether each day counts. */
  /** `employeeId_YYYY-MM-DD` → rostered day off (true) or working (false). */
  rosterDays = signal<Map<string, boolean>>(new Map());
  /** #20 (19 Nov 2026): `employeeId_YYYY-MM-DD` → the rostered shift for that day. */
  rosterShifts = signal<Map<string, { name: string; startTime: string; endTime: string; colorCode?: string | null }>>(new Map());

  /** The shift in effect that day for the grid tooltip: roster wins over the standing shift. */
  dayShiftLabel(emp: any, key: string, isDayOff: boolean): { text: string; rostered: boolean; color: string } {
    // Colours match the Shift Roster (shift.colorCode, grey fallback) — 19 Nov 2026.
    const hm = (t?: string) => (t || '').slice(0, 5);
    const grey = '#94A3B8';
    const rostered = this.rosterDays().has(key);
    if (rostered && this.rosterDays().get(key)) return { text: 'Day off', rostered: true, color: grey };
    const rs = this.rosterShifts().get(key);
    if (rs) return { text: `${rs.name} · ${hm(rs.startTime)}–${hm(rs.endTime)}`, rostered: true, color: rs.colorCode || grey };
    if (isDayOff) return { text: 'Weekly day off', rostered: false, color: grey };
    const s = emp?.shift;
    if (!s) return { text: 'No shift assigned', rostered: false, color: grey };
    return { text: s.startTime ? `${s.name} · ${hm(s.startTime)}–${hm(s.endTime)}` : s.name, rostered: false, color: s.colorCode || grey };
  }
  /** The same for the year view. */
  yearRoster = signal<Map<string, boolean>>(new Map());

  private loadRosterDays() {
    const y = this.filterYear, m = this.filterMonth;
    if (!y || !m) return;
    const pad = (n: number) => String(n).padStart(2, '0');
    const last = new Date(y, m, 0).getDate();
    const from = this.filterStartDate() || `${y}-${pad(m)}-01`;
    const to = this.filterEndDate() || `${y}-${pad(m)}-${pad(last)}`;
    this.attendanceService.getRosterDays(from.slice(0, 10), to.slice(0, 10)).subscribe({
      next: (rows) => {
        this.rosterDays.set(new Map(rows.map((r) => [`${r.employeeId}_${r.date}`, r.isDayOff])));
        this.rosterShifts.set(new Map(rows.filter((r) => r.shift).map((r) => [`${r.employeeId}_${r.date}`, r.shift!])));
      },
      // Without it the grid falls back to shift and branch, as before.
      error: () => this.rosterDays.set(new Map()),
    });
  }

  private buildDayCells(
    emp: any,
    days: { dayNumber: number; weekdayStr: string; date: Date; dateStr: string; isFuture: boolean }[],
    recordMap: Map<string, AttendanceRecord>,
    holidays: any[],
    /** Roster rows for these days; the month's by default. */
    roster: Map<string, boolean> = this.rosterDays(),
  ): DayMatrixStatus[] {
      // This person's own days off, not a hardcoded Saturday and Sunday. Every
      // branch here is "0" — Sunday only — which made every Saturday read as a
      // day off: absences on Saturdays were invisible, and Saturdays worked
      // inflated the present tally without ever entering the denominator.
      const weeklyOffs = emp.branch?.weeklyOffs;

      return days.map(day => {
        let countsPresent = false;
        let countsWorking = false;
        const key = `${emp.id}_${day.dateStr}`;
        const record = recordMap.get(key);
        const holiday = holidays.find(h => this.getBackendDateString(h.date) === day.dateStr);
        // The payroll rule (15 Oct 2026): the roster row, else a shift that
        // really leaves days out, else the branch. An all-week shift used to
        // win here, so Sundays nobody worked showed as absences.
        // The person's own weekly off wins over shift and branch (21 Oct 2026).
        const ownOff = ((emp as any).weeklyOffs ?? '').trim();
        const isDayOff = isRestDay(day.date, roster.get(key), ownOff ? null : emp.shift?.workingDays, ownOff || weeklyOffs);
        // Historic WEEKLY_OFF rows were generated using the branch default.
        // They must not keep Saturday/Sunday off after a person is moved to a
        // permanent weekend shift. An explicit roster entry still wins.
        const rosteredDayOff = record?.status === 'WEEKLY_OFF'
          && (!!record.isRosteredDayOff || isDayOff);

        let status: DayMatrixStatus['status'] = 'Empty';
        let tooltip = '';

        // Planned approved leave and a rostered day off are meaningful before
        // the date arrives. They must be checked before the generic future-day
        // branch, otherwise the matrix shows an empty cell until after the day.
        if (record && record.status === 'ON_LEAVE') {
          status = 'On Leave';
          tooltip = 'On Leave';
        } else if (rosteredDayOff) {
          status = 'Day Off';
          tooltip = 'Rostered Day Off';
        } else if (day.isFuture && holiday) {
          // An upcoming holiday is known now — show it, rather than an empty
          // dot that reads like an ordinary working day.
          status = 'Holiday';
          tooltip = `${holiday.name || 'Holiday'} (upcoming)`;
        } else if (day.isFuture && isDayOff) {
          status = 'Day Off';
          tooltip = 'Weekly Day Off';
        } else if (day.isFuture) {
          status = 'Empty';
          tooltip = `${day.dayNumber} ${day.weekdayStr} - Upcoming`;
        // Team Timeline corrections deliberately do not create fake punch
        // times. Render their Attendance.status before falling back to the
        // no-punch "Absent" rule so this matrix matches the employee view.
        } else if (this.isPendingVisit(record)) {
          // Out-of-geo visit (client meeting / unapproved field visit) waiting
          // for the Super Admin: Present once approved, Absent if rejected.
          status = 'On Meeting';
          tooltip = 'On meeting — visit awaiting approval';
          countsWorking = !isDayOff && !holiday;
        } else if (record?.status === 'ABSENT') {
          status = 'Absent';
          tooltip = 'Absent (set from Team Timeline)';
          countsWorking = !isDayOff && !holiday;
        } else if (record?.status === 'HALF_DAY') {
          status = 'Half Day';
          tooltip = `Half Day · ${this.halfSrc(record)?.text || (record.clockIn ? 'Half Day' : 'set from Team Timeline')}`;
          countsPresent = true;
          countsWorking = !isDayOff && !holiday;
        } else if (record && record.fieldVisit && !record.clockIn) {
          // A scheduled field visit is Absent until the person clocks in (12 Nov 2026).
          status = 'Absent';
          tooltip = this.fvNotAttended(record)
            ? `Field visit at ${record.fieldVisit.location || 'site'} — NOT ATTENDED (no clock-in) · 1 day loss of pay`
            : `Field visit at ${record.fieldVisit.location || 'site'} — not clocked in`;
          countsWorking = !isDayOff && !holiday;
        } else if (record?.status === 'PRESENT' && !record.clockIn) {
          status = 'Present';
          tooltip = 'Present (set from Team Timeline)';
          countsPresent = true;
          countsWorking = !isDayOff && !holiday;
        } else if (record && record.clockIn) {
          if (this.clockOutHalfDay(record)) {
            // 19 Oct 2026, HR's rule: until the clock-out is approved the day
            // is a half day (payroll pays it the same way).
            status = 'Half Day';
            tooltip = `Half day — ${this.clockOutHalfDayReason(record)}`;
          } else if (record.clockOutApproval === 'APPROVED') {
            status = 'Present';
            tooltip = 'Clock-out approved';
          } else if (holiday) {
            // Worked a holiday (B1): recorded, never late or a half day —
            // nobody was expected in.
            status = 'Present';
          } else if (record.isLate) {
            status = 'Late';
          } else {
            status = 'Present';
          }

          // The attendance row is the payroll source, while logs are the
          // punch timeline source.  Some legacy rows use different timestamp
          // serialisation for those two shapes, so use the timeline values in
          // the hover card just as the detail modal does.
          const timeline = this.tooltipTimeline(record);
          const inTime = this.formatTime(timeline.clockIn);
          const outTime = timeline.clockOut ? this.formatTime(timeline.clockOut) : '...';
          tooltip = `In: ${inTime} · Out: ${outTime}`;
          if (holiday) tooltip = `Worked on holiday (${holiday.name || 'Holiday'}) · ${tooltip}`;
          if (record.clockOutReason) {
            tooltip += ' · Missed clock out';
          }
          // B3: clocked away from the office — where, why, and where it stands.
          const geo: any = record;
          if (geo.clockInOutside || geo.clockOutOutside) {
            const km = (v: number | null) => (v == null ? 'no GPS' : `${Number(v).toFixed(2)} km`);
            const parts: string[] = [];
            if (geo.clockInOutside) parts.push(`In ${km(geo.clockInDistanceKm)} away: "${geo.clockInOutsideReason ?? ''}"`);
            if (geo.clockOutOutside) parts.push(`Out ${km(geo.clockOutDistanceKm)} away: "${geo.clockOutOutsideReason ?? ''}"`);
            const state = geo.geofenceApproval === 'APPROVED' ? 'Approved'
              : geo.geofenceApproval === 'REJECTED' ? `Rejected${geo.geofenceReviewNote ? ' — ' + geo.geofenceReviewNote : ''}`
              : 'Pending approval';
            const proof = geo.clockInOutsideProofUrl || geo.clockOutOutsideProofUrl ? ' · has attachment' : '';
            tooltip += ` · Outside office (${state}) · ${parts.join(' · ')}${proof}`;
          }
          if (['Present', 'Late', 'Half Day'].includes(status)) {
            countsPresent = true;
            // A day actually worked belongs in both halves of the fraction.
            // Counting it as present but not as a working day is what produced
            // totals like "23/20", where the numerator could exceed the
            // denominator and the ratio stopped meaning anything.
            countsWorking = true;
          } else if (!isDayOff && !holiday) {
            countsWorking = true;
          }
        } else if (record && record.status === 'ON_LEAVE') {
          status = 'On Leave';
          tooltip = 'On Leave';
        } else if (holiday || (record && record.status === 'HOLIDAY')) {
          status = 'Holiday';
          tooltip = (holiday && holiday.name) || 'Holiday';
        } else if (isDayOff) {
          status = 'Day Off';
          tooltip = 'Weekly Day Off';
        } else {
          status = 'Absent';
          tooltip = 'Absent (No punch recorded)';
          countsWorking = true;
        }

        const reason = this.statusReason(status, record, holiday);
        const pendingRegularization = this.pendingRegularizationMap().get(key) || null;
        const baseTooltip = reason ? `${tooltip} · ${reason}` : tooltip;

        return {
          dayNumber: day.dayNumber,
          weekdayStr: day.weekdayStr,
          date: day.date,
          dateStr: day.dateStr,
          // The cell's own answer, not the calendar's.
          isWeekend: isDayOff,
          isFuture: day.isFuture,
          status,
          tooltip: pendingRegularization ? `${baseTooltip} · Applied for regularization (Pending)` : baseTooltip,
          reason,
          shift: this.dayShiftLabel(emp, key, isDayOff),
          record,
          countsPresent,
          countsWorking,
          pendingRegularization
        };
      });
  }

  /**
   * §Att6: Top Attendance Performers.
   * Calculates the best attendance records based on total present days,
   * punctuality (fewest late days), and total working days.
   */
  private dayName(date: Date): string {
    return ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][date.getDay()];
  }

  topPerformers = computed(() =>
    this.performersPeriod() === 'year'
      ? this.rankPerformers(this.yearGridRows())
      : this.rankPerformers(this.employeeGridRows())
  );

  /** Whether Attendance Champions ranks the selected month or the whole year. */
  performersPeriod = signal<'month' | 'year'>('year');
  /** Local month/year picker anchored to the Champions period button. */
  championPeriodPickerOpen = signal(false);
  /** Every record of `yearRecordsFor` — only fetched once year mode is picked. */
  yearRecords = signal<AttendanceRecord[]>([]);
  yearLoading = signal(false);
  /** The year + filters `yearRecords` was fetched for, so a repeat pick doesn't refetch. */
  private yearRecordsFor = '';

  setPerformersPeriod(period: 'month' | 'year') {
    this.performersPeriod.set(period);
    if (period === 'year') this.loadYear();
  }

  toggleChampionPeriodPicker(event?: Event): void {
    event?.preventDefault();
    event?.stopPropagation();
    this.championPeriodPickerOpen.update((open) => !open);
  }

  setChampionMonth(value: number | string): void {
    const month = Number(value);
    if (month >= 1 && month <= 12) this.selectMonth(month);
    this.performersPeriod.set('month');
  }

  setChampionYear(value: number | string): void {
    const year = Number(value);
    if (year > 1900) this.selectYear(year);
  }

  closeChampionPeriodPicker(): void {
    this.championPeriodPickerOpen.set(false);
  }

  /**
   * The API serves one month per call, so the year is its months fetched side
   * by side — only up to the current month, since later ones hold nothing yet.
   */
  loadYear() {
    const year = this.filterYear;
    const key = `${year}|${this.filterEmployeeId ?? ''}|${this.filterDepartmentId ?? ''}`;
    if (key === this.yearRecordsFor) return;
    this.yearRecordsFor = key;

    const now = new Date();
    const lastMonth = year < now.getFullYear() ? 12 : year > now.getFullYear() ? 0 : now.getMonth() + 1;
    if (lastMonth === 0) {
      this.yearRecords.set([]);
      return;
    }

    this.yearLoading.set(true);
    const months = Array.from({ length: lastMonth }, (_, i) => i + 1);
    // The year's roster rows, so the year view decides rest days like the month.
    const lastDay = new Date(year, lastMonth, 0).getDate();
    this.attendanceService.getRosterDays(`${year}-01-01`, `${year}-${String(lastMonth).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`).subscribe({
      next: (rows) => {
        if (key !== this.yearRecordsFor) return;
        this.yearRoster.set(new Map(rows.map((r) => [`${r.employeeId}_${r.date}`, r.isDayOff])));
      },
      error: () => this.yearRoster.set(new Map()),
    });
    // The grid's month is already loaded with the same filters — reuse it rather
    // than fetching it a second time (19 Nov 2026).
    const gridMonthReusable = year === this.filterYear && !this.isLoading()
      && !this.filterStartDate() && !this.filterEndDate() && !this.filterAllDates();
    forkJoin(months.map(month => gridMonthReusable && month === Number(this.filterMonth)
      ? of(this.records())
      : this.attendanceService.getAllEmployeesAttendance({
      month,
      year,
      employeeId: this.filterEmployeeId || undefined,
      departmentId: this.filterDepartmentId || undefined
    }))).subscribe({
      next: (perMonth) => {
        // A newer pick may have started while this one was in flight.
        if (key !== this.yearRecordsFor) return;
        this.yearRecords.set(perMonth.flatMap(r => r || []));
        this.yearLoading.set(false);
      },
      error: () => {
        if (key !== this.yearRecordsFor) return;
        this.yearRecordsFor = '';
        this.yearLoading.set(false);
        this.toast.error('Failed to load the year\'s attendance');
      }
    });
  }

  /** Every day of the selected year, Jan 1 to Dec 31. */
  daysOfYear = computed(() => {
    this.periodVersion();
    const year = this.filterYear;
    const weekdays = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const days = [];
    for (let date = new Date(year, 0, 1); date.getFullYear() === year; date = new Date(year, date.getMonth(), date.getDate() + 1)) {
      days.push({
        dayNumber: date.getDate(),
        weekdayStr: weekdays[date.getDay()],
        date,
        dateStr: this.getLocalDateString(date),
        isFuture: date > today
      });
    }
    return days;
  });

  /**
   * One row per filtered employee across the whole year. The status and date
   * filters are left out on purpose: both narrow the grid to a day or a kind of
   * day, which says nothing about who did best over a year.
   */
  yearGridRows = computed<EmployeeMatrixRow[]>(() => {
    const records = this.yearRecords();
    const holidays = this.holidays();
    const days = this.daysOfYear();
    const recordMap = this.buildRecordMap(records);
    return this.filteredEmployees(records).map(emp => {
      const cells = this.buildDayCells(emp, days, recordMap, holidays, this.yearRoster());
      return {
        employee: emp,
        days: cells,
        totalPresent: cells.filter(d => d.countsPresent).length,
        totalWorkingDays: cells.filter(d => d.countsWorking).length || 1
      };
    });
  });

  private rankPerformers(rows: EmployeeMatrixRow[]) {
    if (!rows || rows.length === 0) return [];
    
    // We want employees who have recorded attendance in this period
    let candidates = rows.map(r => {
      // If employee worked extra shifts/weekends, present can exceed scheduled working days,
      // but standard attendance rate cannot exceed 100%.
      const workingDenominator = Math.max(r.totalWorkingDays, 1);
      const rawPct = (r.totalPresent / workingDenominator) * 100;
      const pct = Math.min(100, Math.round(rawPct));
      
      let onTime = 0;
      let totalPresents = 0;
      let lateCount = 0;
      r.days.forEach(d => {
        if (d.countsPresent) {
          totalPresents++;
          if (d.record && !d.record.isLate) {
            onTime++;
          } else if (d.record && d.record.isLate) {
            lateCount++;
          }
        }
      });
      
      const punctualityRate = totalPresents > 0 ? (onTime / totalPresents) * 100 : 0;
      const punctuality = Math.round(punctualityRate);

      // Composite performance score:
      // High attendance (60%) + High punctuality (40%) + bonus for extra working days
      const extraDaysBonus = Math.min(5, Math.max(0, r.totalPresent - r.totalWorkingDays));
      const compositeScore = (pct * 0.60) + (punctuality * 0.40) + extraDaysBonus;

      return {
        emp: r.employee,
        pct: pct,
        punctuality: punctuality,
        presentDays: r.totalPresent,
        workingDays: r.totalWorkingDays,
        onTimeDays: onTime,
        lateDays: lateCount,
        score: compositeScore
      };
    }).filter(c => c.presentDays > 0);

    // Sort by composite score descending, then punctuality, then presentDays
    candidates.sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      if (b.pct !== a.pct) return b.pct - a.pct;
      if (b.punctuality !== a.punctuality) return b.punctuality - a.punctuality;
      return b.presentDays - a.presentDays;
    });

    const rankMeta = [
      { title: 'Top Performer', tier: 'Gold Tier', badge: '1st Place', class: 'rank-gold', icon: 'trophy' },
      { title: 'Runner Up', tier: 'Silver Tier', badge: '2nd Place', class: 'rank-silver', icon: 'medal' },
      { title: 'Honorable Mention', tier: 'Bronze Tier', badge: '3rd Place', class: 'rank-bronze', icon: 'award' }
    ];

    return candidates.slice(0, 3).map((c, idx) => ({
      ...c,
      meta: rankMeta[idx] || rankMeta[2],
      rankNumber: idx + 1
    }));
  }

  /**
   * Everything the filter bar narrows EXCEPT the status and flag filters.
   *
   * The KPI cards are themselves the status filter (clicking "Late" sets
   * filterStatus), so the cards have to count a set that the card's own
   * filter has not already narrowed — otherwise picking one card zeroes
   * every other card and there is no way to read your way back out.
   */
  baseFilteredRecords = computed(() => {
    let list = this.records();
    const q = this.searchQuery().toLowerCase().trim();

    // 1. Exact-date filter (show that single day only)
    if (this.filterDate) {
      list = list.filter(r => this.getBackendDateString(r.date) === this.filterDate);
    }

    // 2. Text Search (Employee name, department)
    if (q) {
      list = list.filter(r => {
        const name = `${r.employee?.firstName || ''} ${r.employee?.lastName || ''}`.toLowerCase();
        const dept = (r.employee?.department?.name || '').toLowerCase();
        return name.includes(q) || dept.includes(q);
      });
    }

    return list;
  });

  /**
   * Computed metrics. Counted over the filtered set, not the whole month, so
   * the KPI row and the table below it always describe the same records.
   *
   * Statuses come from recordDayStatus() — the same function the status
   * filter and the grid cells use — so a card's number and the rows you get
   * from clicking that card cannot disagree.
   */
  stats = computed(() => {
    const list = this.baseFilteredRecords();
    const total = list.length;
    const byStatus = (name: string) => list.filter(r => this.recordDayStatus(r) === name).length;

    const present = byStatus('Present');
    const halfDay = byStatus('Half Day');
    const absent = byStatus('Absent');
    const onLeave = byStatus('On Leave');
    const late = list.filter(r => r.isLate && r.status !== 'HALF_DAY').length;
    const early = list.filter(r => r.isEarlyLeave).length;
    const missedClockOut = list.filter(r => this.isMissedClockOut(r)).length;

    // On-time rate is a share of the days actually worked, not of every row —
    // leave, holidays and days off are not late and should not dilute it.
    const worked = list.filter(r => !!r.clockIn).length;
    const onTime = present;
    const onTimeRate = worked > 0 ? Math.round((onTime / worked) * 100) : 0;

    return {
      total,
      present,
      halfDay,
      absent,
      onLeave,
      late,
      early,
      missedClockOut,
      onTime,
      onTimeRate,
      totalLocations: this.workLocationBreakdown(list),
      presentLocations: this.workLocationBreakdown(list.filter(r => this.recordDayStatus(r) === 'Present')),
      lateLocations: this.workLocationBreakdown(list.filter(r => r.isLate && r.status !== 'HALF_DAY')),
      halfDayLocations: this.workLocationBreakdown(list.filter(r => this.recordDayStatus(r) === 'Half Day')),
      absentLocations: this.workLocationBreakdown(list.filter(r => this.recordDayStatus(r) === 'Absent')),
      leaveLocations: this.workLocationBreakdown(list.filter(r => this.recordDayStatus(r) === 'On Leave')),
    };
  });

  /**
   * Work location is derived from the same attendance record that feeds the
   * KPI. Field visits and approved on-site work take precedence; an ordinary
   * outside-office clock is treated as work from home/remote, and an in-radius
   * clock is office work. Percentages use the KPI's own record count.
   */
  private workLocationBreakdown(records: AttendanceRecord[]): WorkLocationBreakdown {
    let office = 0;
    let onsite = 0;
    let remote = 0;
    for (const record of records) {
      if (!record.clockIn) continue;
      if (record.isOnsite || record.fieldVisit) onsite++;
      else if (record.clockInOutside || record.clockOutOutside) remote++;
      else office++;
    }
    const denominator = records.length;
    const percent = (count: number) => denominator ? Math.round((count / denominator) * 100) : 0;
    return {
      office, onsite, remote,
      officePercent: percent(office), onsitePercent: percent(onsite), remotePercent: percent(remote),
    };
  }

  // Filtered & Sorted Records
  filteredRecords = computed(() => {
    let list = [...this.baseFilteredRecords()];

    // 1. Attendance Status filter (client-side, mirrors the grid's day-status)
    if (this.filterStatus) {
      list = list.filter(r => this.recordMatchesStatus(r));
    }

    // 2. Flag filter
    if (this.filterFlag === 'LATE') {
      list = list.filter(r => r.isLate);
    } else if (this.filterFlag === 'EARLY') {
      list = list.filter(r => r.isEarlyLeave);
    } else if (this.filterFlag === 'ON_TIME') {
      list = list.filter(r => r.status === 'PRESENT' && !r.isLate);
    } else if (this.filterFlag === 'MISSING_OUT') {
      list = list.filter(r => r.status === 'PRESENT' && !r.clockOut);
    }

    // 3. Sorting
    list.sort((a, b) => {
      if (this.sortBy === 'date_desc') {
        return new Date(b.date).getTime() - new Date(a.date).getTime();
      }
      if (this.sortBy === 'date_asc') {
        return new Date(a.date).getTime() - new Date(b.date).getTime();
      }
      if (this.sortBy === 'name_asc') {
        const nameA = `${a.employee?.firstName || ''} ${a.employee?.lastName || ''}`;
        const nameB = `${b.employee?.firstName || ''} ${b.employee?.lastName || ''}`;
        return nameA.localeCompare(nameB);
      }
      if (this.sortBy === 'hours_desc') {
        const durA = this.getDurationMinutes(a.clockIn, a.clockOut);
        const durB = this.getDurationMinutes(b.clockIn, b.clockOut);
        return durB - durA;
      }
      return 0;
    });

    return list;
  });

  // Dropdown Handlers
  closeAllDropdowns() {
    this.showMonthDropdown = false;
    this.showYearDropdown = false;
    this.showEmployeeDropdown = false;
    this.showDeptDropdown = false;
    this.showStatusDropdown = false;
    this.showFlagDropdown = false;
  }

  // Filtered dropdown options getters
  getFilteredMonths(query: string) {
    const q = (query || '').toLowerCase().trim();
    if (!q) return this.months;
    return this.months.filter(m => m.label.toLowerCase().includes(q));
  }

  getFilteredYears(query: string) {
    const q = (query || '').toLowerCase().trim();
    if (!q) return this.years;
    return this.years.filter(y => String(y).includes(q));
  }

  getFilteredEmployees(query: string) {
    const q = (query || '').toLowerCase().trim();
    const emps = this.employees();
    if (!q) return emps;
    return emps.filter(e => {
      const full = `${e.firstName || ''} ${e.lastName || ''}`.toLowerCase();
      const dept = (e.department?.name || '').toLowerCase();
      const desig = (e.designation?.name || '').toLowerCase();
      return full.includes(q) || dept.includes(q) || desig.includes(q);
    });
  }

  getSelectedEmployee(): Employee | undefined {
    if (!this.filterEmployeeId) return undefined;
    return this.employees().find(e => e.id === this.filterEmployeeId);
  }

  onAvatarError(emp: any) {
    if (emp) {
      emp.avatarUrl = null;
      if (emp.user) emp.user.avatarUrl = null;
    }
  }

  getFilteredDepartments(query: string) {
    const q = (query || '').toLowerCase().trim();
    const depts = this.departments();
    if (!q) return depts;
    return depts.filter(d => d.name.toLowerCase().includes(q));
  }

  getFilteredStatuses(query: string) {
    const q = (query || '').toLowerCase().trim();
    if (!q) return this.statusOptions;
    return this.statusOptions.filter(s => s.label.toLowerCase().includes(q));
  }

  getFilteredFlags(query: string) {
    const q = (query || '').toLowerCase().trim();
    if (!q) return this.flagOptions;
    return this.flagOptions.filter(f => f.label.toLowerCase().includes(q));
  }

  // Label Getters
  getSelectedMonthLabel(): string {
    const found = this.months.find(m => m.value === this.filterMonth);
    return found ? found.label : 'Select Month';
  }

  /**
   * What the KPI numbers are counting, said plainly. The cards no longer read
   * the whole month, so the row has to admit when it is showing a narrowed
   * set — otherwise a filtered total looks like a wrong total.
   */
  statsScopeLabel = computed(() => {
    if (this.filterDate) {
      return `On ${this.formatDateLabel(this.filterDate)}`;
    }
    const scope = `${this.getSelectedMonthLabel()} ${this.filterYear}`;
    const narrowed = !!this.searchQuery().trim();
    return narrowed ? `Matching records in ${scope}` : `Logged in ${scope}`;
  });

  getSelectedEmployeeLabel(): string {
    if (!this.filterEmployeeId) return 'All Employees';
    const found = this.employees().find(e => e.id === this.filterEmployeeId);
    return found ? `${found.firstName} ${found.lastName}` : 'All Employees';
  }

  getSelectedDeptLabel(): string {
    if (!this.filterDepartmentId) return 'All Departments';
    const found = this.departments().find(d => d.id === this.filterDepartmentId);
    return found ? found.name : 'All Departments';
  }

  getSelectedStatusLabel(): string {
    if (!this.filterStatus) return 'All Statuses';
    const found = this.statusOptions.find(s => s.value === this.filterStatus);
    return found ? found.label : this.filterStatus;
  }

  getSelectedFlagLabel(): string {
    if (this.filterFlag === 'ALL') return 'All Flags';
    const found = this.flagOptions.find(f => f.value === this.filterFlag);
    return found ? found.label : 'All Flags';
  }

  // Select Actions
  selectMonth(month: number) {
    this.filterMonth = month;
    this.filterDate = null;
    this.showMonthDropdown = false;
    this.load();
  }

  selectYear(year: number) {
    this.filterYear = year;
    this.filterDate = null;
    this.showYearDropdown = false;
    this.load();
  }

  selectEmployee(empId: number | null) {
    this.filterEmployeeId = empId;
    this.showEmployeeDropdown = false;
    this.load();
  }

  selectDepartment(deptId: number | null) {
    this.filterDepartmentId = deptId;
    this.showDeptDropdown = false;
    this.load();
  }

  selectStatus(status: string) {
    this.filterStatus = status;
    this.showStatusDropdown = false;
  }

  toggleStatusFilter(status: string) {
    this.missedSub.set('ALL');
    this.missedCardOpen.set(true);
    if (this.filterStatus === status) {
      this.clearStatusFilter();
    } else {
      this.selectStatus(status);
    }
  }

  clearStatusFilter() {
    this.filterStatus = '';
    this.showStatusDropdown = false;
  }

  selectFlag(flag: any) {
    this.filterFlag = flag;
    this.showFlagDropdown = false;
  }

  selectDate(value: string) {
    const dateStr = value || '';
    if (!dateStr) {
      this.filterDate = null;
      return;
    }
    const d = new Date(`${dateStr}T00:00:00`);
    const year = d.getFullYear();
    const month = d.getMonth() + 1;
    if (year !== this.filterYear || month !== this.filterMonth) {
      this.filterYear = year;
      this.filterMonth = month;
      this.filterDate = dateStr;
      this.load();
    } else {
      this.filterDate = dateStr;
    }
  }

  clearDate() {
    this.filterDate = null;
  }

  formatDateLabel(value: string): string {
    if (!value) return '';
    return new Date(`${value}T00:00:00`).toLocaleDateString('en-US', {
      month: 'short', day: 'numeric', year: 'numeric'
    });
  }

  /**
   * KPI pop-up (19 Oct 2026): clicking a number shows the people behind it.
   * Today's strip uses the server's lists; the cards below use the records
   * the current filters show, so the list always matches the number.
   */
  kpiModal = signal<{
    title: string;
    heading: string;
    scope: string;
    tone: 'indigo' | 'emerald' | 'amber' | 'rose' | 'violet' | 'danger' | 'slate';
    status: string | null;
    rows: any[];
  } | null>(null);
  kpiQuery = signal('');
  kpiQuickFilter = signal<'ALL' | 'OFFICE' | 'WFH' | 'ONSITE' | 'FIELD' | 'WORKING' | 'LATE' | 'HALF_DAY'>('ALL');
  kpiDeptFilter = signal<string>('ALL');
  kpiVisibleLimit = signal<number>(60);

  kpiDepartments = computed(() => {
    const m = this.kpiModal();
    if (!m) return [];
    const set = new Set<string>();
    for (const r of m.rows) {
      if (r.department) set.add(r.department);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  });

  /** Half day from either source: today's cards send `status`, the month view sets the flag. */
  private isHalfDayRow(r: any): boolean {
    return !!r?.isHalfDayStatus || String(r?.status || '').toUpperCase() === 'HALF_DAY';
  }

  kpiBreakdown = computed(() => {
    const m = this.kpiModal();
    const rows = m?.rows || [];
    let office = 0;
    let wfh = 0;
    let onsite = 0;
    let working = 0;
    let late = 0;
    let halfDay = 0;
    let field = 0;
    for (const r of rows) {
      if ((r as any).fieldVisit) field++;
      if (r.where === 'Office') office++;
      else if (r.where === 'WFH / outside') wfh++;
      else if (r.where === 'On site') onsite++;
      if (r.clockIn && !r.clockOut) working++;
      if (this.isHalfDayRow(r)) halfDay++;
      else if (r.isLate) late++;
    }
    return { total: rows.length, office, wfh, onsite, field, working, late, halfDay };
  });

  kpiRows = computed(() => {
    const m = this.kpiModal();
    if (!m) return [];
    const q = this.kpiQuery().trim().toLowerCase();
    const qf = this.kpiQuickFilter();
    const dept = this.kpiDeptFilter();

    return m.rows.filter((r) => {
      if (dept !== 'ALL' && (r.department || '') !== dept) return false;
      if (qf === 'OFFICE' && r.where !== 'Office') return false;
      if (qf === 'WFH' && r.where !== 'WFH / outside') return false;
      if (qf === 'ONSITE' && r.where !== 'On site') return false;
      if (qf === 'FIELD' && !(r as any).fieldVisit) return false;
      if (qf === 'WORKING' && !(r.clockIn && !r.clockOut)) return false;
      if (qf === 'LATE' && (!r.isLate || this.isHalfDayRow(r))) return false;
      if (qf === 'HALF_DAY' && !this.isHalfDayRow(r)) return false;
      if (q) {
        const hay = `${r.name} ${r.department ?? ''} ${r.designation ?? ''} ${r.employeeCode ?? ''} ${r.where ?? ''} ${r.dayStatus ?? ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  });

  kpiVisibleRows = computed(() => {
    return this.kpiRows().slice(0, this.kpiVisibleLimit());
  });

  hasKpiActiveFilters = computed(() => {
    return (
      !!this.kpiQuery().trim() ||
      this.kpiQuickFilter() !== 'ALL' ||
      this.kpiDeptFilter() !== 'ALL'
    );
  });

  resetKpiModalFilters() {
    this.kpiQuery.set('');
    this.kpiQuickFilter.set('ALL');
    this.kpiDeptFilter.set('ALL');
    this.kpiVisibleLimit.set(60);
  }

  setKpiQuickFilter(f: 'ALL' | 'OFFICE' | 'WFH' | 'ONSITE' | 'FIELD' | 'WORKING' | 'LATE' | 'HALF_DAY') {
    this.kpiQuickFilter.set(this.kpiQuickFilter() === f && f !== 'ALL' ? 'ALL' : f);
    this.kpiVisibleLimit.set(60);
  }

  loadMoreKpiRows() {
    this.kpiVisibleLimit.update((n) => n + 60);
  }

  private resolveKpiTone(keyOrStatus: string): 'indigo' | 'emerald' | 'amber' | 'rose' | 'violet' | 'danger' | 'slate' {
    const k = (keyOrStatus || '').toLowerCase();
    if (k.includes('present') || k === 'ontime') return 'emerald';
    if (k.includes('late')) return 'amber';
    if (k.includes('half')) return 'rose';
    if (k.includes('leave')) return 'violet';
    if (k.includes('absent') || k.includes('notclockedin')) return 'danger';
    if (k.includes('off')) return 'slate';
    return 'indigo';
  }

  /** Half day / held-absent marker for a pop-up row (Today rows carry `status`, table rows `dayStatus`). */
  kpiDayKind(r: any): 'half' | 'absent' | null {
    const st = String(r?.status ?? r?.dayStatus ?? '').toUpperCase().replace(/\s+/g, '_');
    if (st === 'HALF_DAY') return 'half';
    if (st === 'ABSENT') return 'absent';
    return null;
  }

  openTodayKpi(key: string, title: string) {
    const rows = this.today()?.lists?.[key] ?? [];
    this.resetKpiModalFilters();
    this.kpiModal.set({
      title: `${title} · ${this.isTodayStrip() ? 'today' : this.stripDate()}`,
      heading: title,
      scope: 'Today',
      tone: this.resolveKpiTone(key),
      status: null,
      rows,
    });
  }

  openStatKpi(status: string, title: string) {
    let list = this.baseFilteredRecords();
    if (status === 'Late') list = list.filter((r) => r.isLate && r.status !== 'HALF_DAY');
    else if (status !== 'ALL') list = list.filter((r) => this.recordDayStatus(r) === status);
    const rows = list.map((r: any) => ({
      id: r.employeeId,
      name: `${r.employee?.firstName ?? ''} ${r.employee?.lastName ?? ''}`.trim(),
      employeeCode: r.employee?.employeeCode ?? null,
      avatarUrl: r.employee?.avatarUrl ?? null,
      department: r.employee?.department?.name ?? null,
      designation: r.employee?.designation?.name ?? null,
      date: this.getBackendDateString(r.date),
      clockIn: r.clockIn ?? null,
      clockOut: r.clockOut ?? null,
      isLate: !!r.isLate,
      // Half day kept apart from Late, as the cards above do (27 Nov 2026).
      isHalfDayStatus: String(r.status || '').toUpperCase() === 'HALF_DAY',
      dayStatus: this.recordDayStatus(r),
      where: r.clockIn ? (r.isOnsite || r.fieldVisit ? 'On site' : r.clockInOutside || r.clockOutOutside ? 'WFH / outside' : 'Office') : null,
      leaveType: r.leaveType ?? null,
      halfDayLeave: !!r.isHalfDay,
      fieldVisit: !!r.fieldVisit, // #19 (19 Nov 2026): Field Visit chip
    }));
    const scope = this.statsScopeLabel();
    this.resetKpiModalFilters();
    this.kpiModal.set({
      title: `${title} · ${scope}`,
      heading: title,
      scope,
      tone: this.resolveKpiTone(status),
      status: status === 'ALL' ? null : status,
      rows,
    });
  }

  exportKpiModalCsv() {
    const m = this.kpiModal();
    const list = this.kpiRows();
    if (!m || !list.length) return;
    const header = ['Employee', 'Employee Code', 'Designation', 'Department', 'Date', 'Clock In', 'Clock Out', 'Work Mode', 'Status'];
    const csvData = [
      header,
      ...list.map((r) => [
        r.name || '',
        r.employeeCode || '',
        r.designation || '',
        r.department || '',
        r.date || this.today()?.date || '',
        r.clockIn ? new Date(r.clockIn).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }) : '',
        r.clockOut ? new Date(r.clockOut).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }) : (r.clockIn ? 'Still working' : ''),
        r.where || '',
        r.leaveType || r.dayStatus || (r.isLate ? 'Late' : 'Present'),
      ]),
    ];
    const slug = m.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    this.downloadCsv(csvData, `attendance-${slug || 'kpi'}.csv`);
  }

  /** From the pop-up: narrow the table below to the same records. */
  filterTableFromKpi() {
    const m = this.kpiModal();
    this.kpiModal.set(null);
    if (!m?.status) { this.filterStatus = ''; this.filterFlag = 'ALL'; return; }
    if (this.filterStatus !== m.status) this.toggleKpiStatus(m.status);
  }

  kpiInitials(n: string) { return (n || '?').split(' ').filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase(); }
  trackByKpiRow = (idx: number, r: any) => `${r.id || idx}-${r.date || ''}-${idx}`;

  toggleKpiStatus(status: string) {
    if (this.filterStatus === status) {
      this.clearStatusFilter();
    } else {
      this.selectStatus(status);
    }
  }

  hasActiveFilters(): boolean {
    return !!(
      this.searchQuery() ||
      this.filterDate ||
      this.filterStartDate() ||
      this.filterEndDate() ||
      this.filterAllDates() ||
      this.filterMonth !== new Date().getMonth() + 1 ||
      this.filterYear !== new Date().getFullYear() ||
      this.filterEmployeeId ||
      this.filterDepartmentId ||
      this.filterStatus ||
      this.filterFlag !== 'ALL'
    );
  }

  getActiveFilterChips(): { key: string; label: string; clear: () => void }[] {
    const chips: { key: string; label: string; clear: () => void }[] = [];

    if (this.searchQuery()) {
      chips.push({
        key: 'search',
        label: `Search: "${this.searchQuery()}"`,
        clear: () => { this.searchQuery.set(''); }
      });
    }

    if (this.filterDate) {
      chips.push({
        key: 'date',
        label: `Date: ${this.formatDateLabel(this.filterDate)}`,
        clear: () => { this.clearDate(); }
      });
    } else if (
      this.filterMonth !== new Date().getMonth() + 1
      || this.filterYear !== new Date().getFullYear()
    ) {
      chips.push({
        key: 'period',
        label: `Period: ${this.getSelectedMonthLabel()} ${this.filterYear}`,
        clear: () => { this.jumpToCurrentMonth(); }
      });
    }

    if (this.filterEmployeeId) {
      chips.push({
        key: 'employee',
        label: `Employee: ${this.getSelectedEmployeeLabel()}`,
        clear: () => { this.filterEmployeeId = null; this.load(); }
      });
    }

    if (this.filterDepartmentId) {
      chips.push({
        key: 'dept',
        label: `Department: ${this.getSelectedDeptLabel()}`,
        clear: () => { this.filterDepartmentId = null; this.load(); }
      });
    }

    if (this.filterStatus) {
      chips.push({
        key: 'status',
        label: `Status: ${this.getSelectedStatusLabel()}`,
        clear: () => { this.clearStatusFilter(); }
      });
    }

    if (this.filterFlag !== 'ALL') {
      chips.push({
        key: 'flag',
        label: `Flag: ${this.getSelectedFlagLabel()}`,
        clear: () => { this.filterFlag = 'ALL'; }
      });
    }

    return chips;
  }

  resetFilters() {
    const now = new Date();
    this.filterMonth = now.getMonth() + 1;
    this.filterYear = now.getFullYear();
    this.filterEmployeeId = null;
    this.filterDepartmentId = null;
    this.filterDate = null;
    this.filterStartDate.set('');
    this.filterEndDate.set('');
    this.filterDatePreset.set('ALL');
    this.filterAllDates.set(false);
    this.filterStatus = '';
    this.filterFlag = 'ALL';
    this.searchQuery.set('');
    this.closeAllDropdowns();
    this.load();
  }

  /** A clocked day whose out-of-geo visit request hasn't been decided yet. */
  isPendingVisit(r?: AttendanceRecord | null): boolean {
    return !!r && !!r.clockIn && (r as any).geofenceApproval === 'PENDING';
  }

  /** Whether this record represents a field visit or on-site work. */
  /** 1 Dec 2026: an approved field visit day that has passed with no clock-in. */
  fvNotAttended(r?: AttendanceRecord | null): boolean {
    const fv: any = (r as any)?.fieldVisit;
    if (!fv || !fv.requestId || r?.clockIn) return false;
    const day = String((r as any).date || '').slice(0, 10);
    return fv.status === 'NOT_ATTENDED' || (!!day && day < new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10));
  }
  isFieldVisit(r?: AttendanceRecord | null): boolean {
    return !!r && (!!(r as any).fieldVisit || !!r.isOnsite);
  }

  /** Whether the employee clocked in or out outside their assigned office branch. */
  isOutsideOffice(r?: AttendanceRecord | null): boolean {
    return !!r && (!!r.clockInOutside || !!r.clockOutOutside);
  }

  // Mirrors the grid's day-cell classification for a single record.
  recordDayStatus(r: AttendanceRecord): string {
    // A day still ahead is planned, not missed (19 Oct 2026): a booked field
    // visit or leave on a future date must not count as Absent.
    if (!r.clockIn && this.getBackendDateString(r.date) > this.getLocalDateString(new Date())) {
      return r.status === 'ON_LEAVE' ? 'On Leave' : 'Upcoming';
    }
    // These values can be explicitly set in Team Timeline without inventing
    // punch times; they must match the calendar's rendered result.
    if (this.isPendingVisit(r)) return 'On Meeting';
    if (r.status === 'ABSENT') return 'Absent';
    if (r.status === 'HALF_DAY') return 'Half Day';
    // A planned field visit with no clock-in is Absent until they clock in.
    if (!r.clockIn && (r as any).fieldVisit) return 'Absent';
    if (r.status === 'PRESENT' && !r.clockIn) return 'Present';
    if (r.clockIn) {
      if (this.clockOutHalfDay(r)) return 'Half Day';
      if (r.clockOutApproval === 'APPROVED') return 'Present';
      if (r.isLate) return 'Late';
      return 'Present';
    }
    if (r.status === 'ON_LEAVE') return 'On Leave';
    if (r.status === 'HOLIDAY') return 'Holiday';
    if (r.status === 'WEEKLY_OFF') return 'Day Off';
    return 'Absent';
  }

  /**
   * Why a day carries the status it does, in one short clause.
   *
   * A status badge says what was decided; it does not say why, and "Half Day"
   * or "Absent" against your own name is the kind of thing people want to
   * query. Everything here is read off the record — no thresholds are assumed,
   * so a reason is only offered where the data actually carries one.
   */
  statusReason(status: string, r?: AttendanceRecord, holiday?: any): string {
    if (status === 'Holiday') {
      return holiday?.name ? `Company holiday — ${holiday.name}` : 'Company holiday';
    }
    if (holiday && r?.clockIn) {
      return `Worked on a company holiday — ${holiday.name || 'Holiday'}. Recorded only; no late mark.`;
    }
    if (status === 'Day Off') return 'Non-working day on this roster';
    if (status === 'On Leave') {
      const type = (r as any)?.leaveType;
      const by = (r as any)?.leaveApprovedBy;
      const half = (r as any)?.isHalfDay ? ' (half day)' : '';
      return `${type ? type + half : 'Approved leave' + half}${by ? ' · Approved by ' + by : ''}`;
    }
    if (status === 'On Meeting') {
      const why = (r as any)?.clockInOutsideReason || (r as any)?.clockOutOutsideReason;
      return `Out-of-office visit awaiting Super Admin approval${why ? ' — ' + why : ''}. Present once approved.`;
    }
    if (status === 'Absent' && r?.fieldVisit && !r.clockIn) {
      const fv = r.fieldVisit;
      return `Field Visit ${fv.requestNumber || ''} at ${fv.location || 'site'} — not clocked in yet`;
    }
    if (status === 'Absent' && r?.clockIn) {
      // 1 Dec 2026: clocked in but saved Absent — say why.
      const ap = (r as any)?.geofenceApproval; const note = (r as any)?.geofenceReviewNote;
      const which = (r as any)?.clockInOutside ? 'clock-in' : 'clock-out';
      const why = (r as any)?.clockInOutsideReason || (r as any)?.clockOutOutsideReason;
      if (ap === 'REJECTED') return `Absent: outside-office ${which} rejected${note ? ' — "' + note + '"' : ''}${why ? ' (their reason: ' + why + ')' : ''}`;
      if (ap === 'PENDING') return `Absent until approved: outside-office ${which} waiting for Super Admin approval${why ? ' — ' + why : ''}`;
      return 'Marked Absent by HR (clocked in)';
    }
    if (status === 'Absent') return 'No clock-in recorded on a working day';
    if (!r) return '';

    const parts: string[] = [];
    if (r.fieldVisit) {
      const fv = r.fieldVisit;
      parts.push(`Field Visit ${fv.requestNumber || ''} at ${fv.location || 'site'}${fv.startTime && fv.endTime ? ` (${fv.startTime} - ${fv.endTime})` : ''}`);
    } else if (r.isOnsite) {
      parts.push('On-site work');
    }
    if (status === 'Half Day' && this.clockOutHalfDay(r)) {
      parts.push(`Half day — ${this.clockOutHalfDayReason(r)}`);
    } else if (status === 'Half Day') {
      parts.push(
        r.totalHours
          ? `Half day — ${this.formatHours(r.totalHours)} recorded`
          : 'Half day — short of a full shift'
      );
    }
    // Manual corrections are named, so they never read as a real punch (13 Nov 2026).
    if (String(r.clockOutReviewNote || '').startsWith('Corrected to ')) parts.push(String(r.clockOutReviewNote));
    if (r.isLate) parts.push('Clocked in after shift start');
    if (r.isEarlyLeave) parts.push('Clocked out before shift end');
    if (r.clockOutReason) parts.push(`Missed clock-out — "${r.clockOutReason}"`);
    else if (r.autoClockedOut) parts.push('Never clocked out — closed by the 23:00 sweep');
    else if (r.missedClockOut) parts.push('Still open — clock-out overdue');

    return parts.join(' · ');
  }

  /** Hours as "7h 30m", so a reason never reads "7.5h". */
  formatHours(hours: number): string {
    const mins = Math.round(hours * 60);
    const h = Math.floor(mins / 60);
    const m = mins % 60;
    if (h && m) return `${h}h ${m}m`;
    return h ? `${h}h` : `${m}m`;
  }

  /** The hover reason for a table row, which has no prebuilt day cell. */
  recordReason(r: AttendanceRecord): string {
    const h = this.halfSrc(r);
    const base = this.statusReason(this.recordDayStatus(r), r);
    return h ? `Half day · ${h.text}${base ? ' — ' + base : ''}` : base;
  }

  /**
   * Point 3 (4 Dec 2026): where a half day came from. 'LEAVE' = approved
   * half-day leave; 'LATE' = late clock-in / early or missed clock-out;
   * 'HR' = set by hand. The server sends it; older rows are worked out here.
   */
  halfSrc(r: any): { kind: 'LEAVE' | 'LATE' | 'HR'; text: string } | null {
    if (!r) return null;
    const t = (d: any) => d ? new Date(d).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', hour12: true }) : '';
    if (r.halfDaySource === 'LEAVE' || (r.status === 'ON_LEAVE' && r.isHalfDay)) {
      return { kind: 'LEAVE', text: r.halfDayReason || `${r.leaveType || 'Leave'} · ${r.halfDayPeriod === 'PM' ? 'Afternoon off' : 'Morning off'}` };
    }
    if (r.halfDaySource === 'HR' || r.halfDaySource === 'LATE') return { kind: r.halfDaySource, text: r.halfDayReason || 'Half day' };
    if (r.status === 'HALF_DAY') {
      const note = String(r.clockOutReviewNote || '');
      if (note.startsWith('Corrected to Half Day') || !r.clockIn) return { kind: 'HR', text: note ? note.replace(/^Corrected to Half Day /, 'Marked ') : 'Marked by HR' };
      if (r.isEarlyLeave) return { kind: 'LATE', text: `Early clock-out${r.clockOut ? ' (' + t(r.clockOut) + ')' : ''}` };
      return { kind: 'LATE', text: `Late clock-in (${t(r.clockIn)})` };
    }
    if (this.clockOutHalfDay(r)) return { kind: 'LATE', text: 'Missed clock-out (not approved)' };
    return null;
  }

  halfSrcTag(r: any): string {
    const h = this.halfSrc(r);
    return !h ? '' : h.kind === 'LEAVE' ? 'Leave' : h.kind === 'HR' ? 'HR' : 'Late';
  }

  isMissedClockOut(r: AttendanceRecord): boolean {
    return this.needsClockOutApproval(r) || !!r.missedClockOut || (r.status === 'PRESENT' && !r.clockOut);
  }

  /**
   * Half day because of the clock-out (19 Oct 2026): missed and still open,
   * waiting for approval, or rejected. Approval gives the full day back.
   * Today's open session is still being worked, so it is not counted.
   */
  clockOutHalfDay(r: AttendanceRecord | null | undefined): boolean {
    if (!r?.clockIn || r.clockOutApproval === 'APPROVED') return false;
    if (this.needsClockOutApproval(r)) return true;
    // Same rule as payroll: open after the shift, closed automatically, or
    // closed late with a reason (older days too) — until approved.
    if (!!r.missedClockOut && !r.clockOut) return true;
    // Older late/automatic clock-outs count only from 1 Sep 2026, as in payroll.
    return this.getBackendDateString(r.date) >= '2026-09-01' && (!!r.autoClockedOut || !!r.clockOutReason);
  }

  clockOutHalfDayReason(r: AttendanceRecord): string {
    if (r.clockOutApproval === 'PENDING') return 'clock-out waiting for approval';
    if (r.clockOutApproval === 'REJECTED') return `clock-out rejected${r.clockOutReviewNote ? ': ' + r.clockOutReviewNote : ''}`;
    if (r.autoClockedOut) return 'never clocked out (closed automatically)';
    if (r.clockOutReason) return `clocked out late, not approved yet — "${r.clockOutReason}"`;
    return 'missed clock-out';
  }

  /** A clock-out pending or rejected review cannot yet count as Present. */
  needsClockOutApproval(r: AttendanceRecord | null | undefined): boolean {
    return r?.clockOutApproval === 'PENDING' || r?.clockOutApproval === 'REJECTED';
  }

  /** Keep the small clock marker once an approved (or legacy) clock-out is settled. */
  showResolvedClockOutMarker(r: AttendanceRecord | null | undefined): boolean {
    return r?.clockOutApproval === 'APPROVED' && (!!r.clockOutReason || !!r.autoClockedOut);
  }

  recordMatchesStatus(r: AttendanceRecord): boolean {
    const f = this.filterStatus;
    if (!f) return true;
    if (f === 'Missed Clock Out') return this.missedMatches(r); // #27: same rule as the cell icon + sub-filter
    if (f === 'Field Visit') return this.isFieldVisit(r);
    return this.recordDayStatus(r) === f;
  }

  dayMatchesStatus(day: DayMatrixStatus): boolean {
    const f = this.filterStatus;
    if (!f) return true;
    if (day.status === 'Empty') return false;
    if (f === 'Missed Clock Out') return this.missedMatches(day.record);
    if (f === 'Field Visit') return this.isFieldVisit(day.record);
    if (f === 'Regularization Applied') return !!day.pendingRegularization;
    if (f === 'Half Day · Leave') return this.halfSrcTag(day.record) === 'Leave';
    if (f === 'Half Day · Late') return ['Late', 'HR'].includes(this.halfSrcTag(day.record));
    return day.status === f;
  }

  hasMatchingDay(row: EmployeeMatrixRow): boolean {
    return row.days.some(day => this.dayMatchesStatus(day));
  }

  statusClass(status: string): string {
    if (status === 'Present') return 'status-approved';
    if (status === 'Absent') return 'status-rejected';
    if (status === 'On Meeting') return 'status-meeting-badge';
    if (status === 'Half Day' || status === 'Late') return 'status-pending';
    if (status === 'On Leave') return 'status-leave-badge';
    if (status === 'Holiday') return 'status-holiday-badge';
    if (status === 'Day Off') return 'status-dayoff-badge';
    if (status === 'Missed Clock Out') return 'status-clockoff-badge';
    return 'status-pending';
  }

  formatTime(value: string | null): string {
    if (!value) return '—';
    const date = this.attendanceInstant(value);
    if (Number.isNaN(date.getTime())) return '—';
    // Attendance timestamps are persisted as UTC.  Always render them in IST,
    // rather than inheriting the browser/host time zone, so the matrix hover
    // agrees with the session modal and all other attendance screens.
    return date.toLocaleTimeString('en-IN', {
      timeZone: 'Asia/Kolkata', hour: 'numeric', minute: '2-digit', hour12: true,
    });
  }

  /**
   * API responses can contain legacy wall-clock timestamps with no UTC suffix.
   * Those values are attendance times in IST, not browser-local/UTC times.
   * Parse them explicitly so both the displayed punch and elapsed duration use
   * exactly the same instant.
   */
  private attendanceInstant(value: string | Date): Date {
    if (value instanceof Date) return value;
    const raw = String(value || '').trim();
    if (!raw) return new Date(NaN);
    if (/([zZ]|[+-]\d\d:\d\d)$/.test(raw)) return new Date(raw);
    const iso = raw.replace(' ', 'T');
    return new Date(`${iso}+05:30`);
  }

  /**
   * The hover card should echo the session modal: first punch in and last
   * punch out.  Fall back to the attendance row for records without logs.
   */
  tooltipTimeline(record?: AttendanceRecord | null): { clockIn: string | null; clockOut: string | null } {
    if (!record) return { clockIn: null, clockOut: null };
    const logs = Array.isArray(record.logs) ? record.logs.filter((log: any) => log?.clockIn) : [];
    if (!logs.length) return { clockIn: record.clockIn, clockOut: record.clockOut };
    return {
      clockIn: logs[0].clockIn ?? record.clockIn,
      clockOut: logs[logs.length - 1].clockOut ?? record.clockOut,
    };
  }

  getDurationMinutes(inTime: string | null, outTime: string | null): number {
    if (!inTime || !outTime) return 0;
    const start = this.attendanceInstant(inTime).getTime();
    const end = this.attendanceInstant(outTime).getTime();
    return Math.max(0, Math.floor((end - start) / 60000));
  }

  calculateWorkHours(inTime: string | null, outTime: string | null): { text: string; isOngoing: boolean } {
    if (!inTime) return { text: '—', isOngoing: false };
    if (!outTime) return { text: 'In Progress', isOngoing: true };
    const mins = this.getDurationMinutes(inTime, outTime);
    if (mins <= 0) return { text: '—', isOngoing: false };
    const h = Math.floor(mins / 60);
    const m = mins % 60;
    return { text: `${h}h ${m}m`, isOngoing: false };
  }

  private durationForSessions(logs: any[], nowMs = Date.now()): { minutes: number; active: boolean } {
    let minutes = 0;
    let active = false;
    for (const log of logs || []) {
      if (!log?.clockIn) continue;
      const start = this.attendanceInstant(log.clockIn).getTime();
      const end = log.clockOut ? this.attendanceInstant(log.clockOut).getTime() : nowMs;
      if (Number.isFinite(start) && end > start) minutes += Math.floor((end - start) / 60_000);
      if (!log.clockOut) active = true;
    }
    return { minutes, active };
  }

  /**
   * The Attendance row is the daily source of truth.  Logs are a session
   * timeline and may contain legacy values from before a regularisation.  Use
   * the row for the day total so every screen agrees with the modal.
   */
  private durationForAttendance(record: AttendanceRecord | undefined, logs: any[], nowMs = Date.now()): { minutes: number; active: boolean } {
    if (record?.clockIn) {
      const start = this.attendanceInstant(record.clockIn).getTime();
      const end = record.clockOut ? this.attendanceInstant(record.clockOut).getTime() : nowMs;
      return { minutes: Number.isFinite(start) && end > start ? Math.floor((end - start) / 60_000) : 0, active: !record.clockOut };
    }
    return this.durationForSessions(logs, nowMs);
  }

  exportToCsv() {
    const data = this.filteredRecords();
    if (!data.length) {
      this.toast.error('No attendance records to export');
      return;
    }
    const rows = [
      ['Employee', 'Department', 'Date', 'Status', 'Clock In', 'Clock Out', 'Duration', 'Late', 'Early Leave', 'Half day from', 'Half day reason'],
      ...data.map(r => [
        `${r.employee?.firstName || ''} ${r.employee?.lastName || ''}`.trim(),
        r.employee?.department?.name || '—',
        new Date(r.date).toLocaleDateString('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric' }).replace(/\//g, '-'),
        r.status || '', this.formatTime(r.clockIn), this.formatTime(r.clockOut),
        this.calculateWorkHours(r.clockIn, r.clockOut).text,
        r.isLate ? 'Yes' : 'No', r.isEarlyLeave ? 'Yes' : 'No',
        this.halfSrcTag(r), this.halfSrc(r)?.text || '',
      ]),
    ];
    // Blob URLs avoid constructing a large encoded data URL on the UI thread.
    this.downloadCsv(rows, `Attendance_${this.getSelectedMonthLabel()}_${this.filterYear}.csv`);
    this.toast.success('Attendance report exported successfully!');
  }

  // Open Detailed Session Modal (Screenshot 3)
  openDayDetails(emp: any, day: any, record?: AttendanceRecord) {
    this.dayTab.set('attendance');
    this.isChangeDayOpen.set(false);
    if (day.isFuture) return;
    this.hoveredTooltip.set(null);

    // Merge emp and record.employee so we have all fields available
    const mergedEmp = {
      ...(emp || {}),
      ...(record?.employee || {}),
      user: record?.employee?.user || emp?.user,
      department: record?.employee?.department || emp?.department,
      designation: record?.employee?.designation || emp?.designation,
    };

    const empName = `${mergedEmp.firstName || ''} ${mergedEmp.lastName || ''}`.trim() || mergedEmp.name || 'Employee';
    const empEmail = mergedEmp.user?.email || mergedEmp.email || '';
    const empDesignation = mergedEmp.designation?.name || (typeof mergedEmp.designation === 'string' ? mergedEmp.designation : '');
    const empDept = mergedEmp.department?.name || (typeof mergedEmp.department === 'string' ? mergedEmp.department : '');
    const empRole = mergedEmp.user?.role || mergedEmp.role || 'EMPLOYEE';
    const empAvatar = mergedEmp.avatarUrl || null;

    let logs: any[] = [];
    let durationStr = '—';

    if (record) {
      if (record.logs && record.logs.length > 0) {
        logs = record.logs;
      } else if (record.clockIn) {
        logs = [{
          clockIn: record.clockIn,
          clockOut: record.clockOut,
          clockInLat: record.clockInLat,
          clockInLng: record.clockInLng,
          clockOutLat: record.clockOutLat,
          clockOutLng: record.clockOutLng,
          autoClockedOut: record.autoClockedOut
        }];
      }

      // Records corrected before shift times were persisted still need to be
      // understandable. Show the assigned shift as a planned session in the
      // detail modal; real punch logs always win above.
      const shift: any = (record as any).shift || mergedEmp.shift;
      if (!logs.length && ['PRESENT', 'HALF_DAY'].includes(record.status) && shift?.startTime && shift?.endTime) {
        const onDay = new Date(day.date);
        const toTime = (hhmm: string) => {
          const [hours, minutes] = hhmm.split(':').map(Number);
          const time = new Date(onDay);
          time.setHours(hours, minutes, 0, 0);
          return time;
        };
        const clockIn = toTime(shift.startTime);
        const clockOut = toTime(shift.endTime);
        if (clockOut <= clockIn) clockOut.setDate(clockOut.getDate() + 1);
        logs = [{ clockIn, clockOut, plannedShift: true }];
      }

      const sessionDuration = this.durationForAttendance(record, logs);
      if (logs.length && !sessionDuration.active) {
        const hours = Math.floor(sessionDuration.minutes / 60);
        const mins = sessionDuration.minutes % 60;
        // The clock-out is a cutoff, not a departure, so the span it closes is
        // not time anyone stood behind. Say "up to" rather than assert it.
        durationStr = record.autoClockedOut
          ? `up to ${hours} hrs ${mins} mins`
          : `${hours} hrs ${mins} mins`;
      } else if (logs.length) {
        // An open session is only "active" if it's today; a past day with no
        // clock-out means the person never clocked out (imported/historical).
        // The record date is stored at IST midnight, which is the previous
        // UTC day. Comparing browser-local dates incorrectly treated an open
        // 27 Oct IST session as historical and froze its duration.
        const dayStr = this.getIstDateString(day.date);
        const todayStr = this.getIstDateString(new Date());
        if (dayStr === todayStr) {
          const hours = Math.floor(sessionDuration.minutes / 60);
          const mins = sessionDuration.minutes % 60;
          durationStr = `${hours} hrs ${mins} mins (Active)`;
        } else {
          durationStr = 'Did not clock out';
        }
      }
    }

    this.selectedDayDetails.set({
      employeeId: mergedEmp.id ?? record?.employeeId ?? null,
      employeeName: empName,
      employeeEmail: empEmail,
      employeeDesignation: empDesignation,
      employeeDept: empDept,
      employeeRole: empRole,
      employeeAvatarUrl: empAvatar,
      date: day.date,
      status: day.status,
      logs,
      durationStr,
      durationLogs: logs,
      durationRecord: record,
      isToday: this.getIstDateString(day.date) === this.getIstDateString(new Date()),
      autoClockedOut: !!record?.autoClockedOut,
      missedClockOutReason: record?.clockOutReason ?? null,
      outsideOffice: this.outsideOfficeNote(record),
      pendingRegularization: day?.pendingRegularization || null
    });

    this.isDetailsModalOpen.set(true);
    if (this.activeDurationTick) clearInterval(this.activeDurationTick);
    this.activeDurationTick = setInterval(() => this.activeDurationNow.set(Date.now()), 60_000);
  }

  displayedDuration(details: any): string {
    // Read the signal so Angular recalculates this label every minute for an
    // open session instead of freezing the duration from when the modal opened.
    this.activeDurationNow();
    if (!details?.isToday) return details?.durationStr || '—';
    const duration = this.durationForAttendance(details.durationRecord, details.durationLogs || []);
    if (!duration.active) return details?.durationStr || '—';
    return `${Math.floor(duration.minutes / 60)} hrs ${duration.minutes % 60} mins (Active)`;
  }

  private outsideOfficeNote(record: any): NonNullable<ReturnType<typeof this.selectedDayDetails>>['outsideOffice'] {
    if (!record || !(record.clockInOutside || record.clockOutOutside)) return null;
    const km = (v: number | null) => (v == null ? 'no GPS' : `${Number(v).toFixed(2)} km away`);
    const lines: { label: string; km: string; reason: string }[] = [];
    if (record.clockInOutside) lines.push({ label: 'Clock in', km: km(record.clockInDistanceKm), reason: record.clockInOutsideReason || '—' });
    if (record.clockOutOutside) lines.push({ label: 'Clock out', km: km(record.clockOutDistanceKm), reason: record.clockOutOutsideReason || '—' });
    const state = record.geofenceApproval === 'APPROVED' ? 'Approved'
      : record.geofenceApproval === 'REJECTED' ? `Rejected${record.geofenceReviewNote ? ' — ' + record.geofenceReviewNote : ''}`
      : 'Pending approval';
    return { lines, state, proofUrl: record.clockInOutsideProofUrl || record.clockOutOutsideProofUrl || null,
      recordId: record.id, pending: record.geofenceApproval === 'PENDING' };
  }

  closeDayDetailsModal() {
    this.overrideOpen.set(false);
    this.isDetailsModalOpen.set(false);
    this.isChangeShiftOpen.set(false);
    this.isChangeDayOpen.set(false);
    this.selectedDayDetails.set(null);
    if (this.activeDurationTick) {
      clearInterval(this.activeDurationTick);
      this.activeDurationTick = null;
    }
  }

  canChangeShift(): boolean {
    const role = this.authService.currentUser()?.role;
    return role === 'SUPERADMIN' || role === 'SUPER_ADMIN';
  }

  canChangeDay(): boolean {
    const role = this.authService.currentUser()?.role;
    return role === 'SUPERADMIN' || role === 'SUPER_ADMIN' || role === 'ADMIN' || role === 'HR';
  }

  openChangeDay(): void {
    const details = this.selectedDayDetails();
    if (!details?.employeeId) return;
    const current = details.status === 'Half Day' ? 'HALF_DAY' : details.status === 'Absent' ? 'ABSENT' : details.status === 'Day Off' ? 'DAY_OFF' : 'PRESENT';
    this.changeDayStatus.set(current);
    this.changeDayReason.set('');
    this.dayReasonError.set('');
    this.isChangeDayOpen.set(true);
  }

  /**
   * #1 (23 Nov 2026): correcting a day off to Present / Half Day / Absent must
   * also make it a working day in the roster — for this date only. Upserts a
   * roster entry with the employee's standing shift; other dates are untouched.
   */
  private workingDayRoster(employeeId: number, date: string, note: string) {
    return this.shiftsService.getRoster({ start: date, end: date, employeeId }).pipe(
      switchMap(grid => {
        const row = grid.rows[0];
        const cell = row?.cells[0];
        const shiftId = row?.defaultShift?.id ?? null;
        if (cell?.type !== 'DAY_OFF' || !shiftId) return of(null);
        return this.shiftsService.assignRoster({ employeeId, date, shiftId, isDayOff: false, note: `Corrected day: ${note}`.slice(0, 500) });
      }));
  }

  saveDayChange(): void {
    const details = this.selectedDayDetails();
    const note = this.changeDayReason().trim();
    if (!details?.employeeId || !note || this.isSavingDayChange()) {
      if (!note) this.dayReasonError.set('Reason is required.');
      return;
    }
    this.isSavingDayChange.set(true);
    const date = this.getBackendDateString(details.date);
    const employeeId = details.employeeId;
    // Day off (13 Nov 2026): the roster decides days off (and payroll follows
    // it), so mark the roster first, then record the day as a weekly off.
    const request = this.changeDayStatus() === 'DAY_OFF'
      ? this.shiftsService.assignRoster({ employeeId, date, shiftId: null, isDayOff: true } as any).pipe(
          switchMap(() => this.attendanceService.overrideAttendance(employeeId, date, 'WEEKLY_OFF', note)))
      : this.workingDayRoster(employeeId, date, note).pipe(
          switchMap(() => this.attendanceService.overrideAttendance(employeeId, date, this.changeDayStatus(), note)));
    request.subscribe({
      next: () => {
        this.isSavingDayChange.set(false);
        this.isChangeDayOpen.set(false);
        this.selectedDayDetails.set(null);
        this.toast.success('Attendance day updated');
        this.load();
      },
      error: (error: any) => { this.isSavingDayChange.set(false); this.toast.error(error?.error?.message || 'Could not update attendance'); },
    });
  }

  /** Tabs in the day pop-up: Attendance, Correct day, Change shift. */
  selectDayTab(tab: 'attendance' | 'correct' | 'shift'): void {
    if (tab === this.dayTab()) return;
    this.dayTab.set(tab);
    this.isChangeDayOpen.set(tab === 'correct');
    if (tab === 'correct') this.openChangeDay();
    if (tab === 'shift') this.openChangeShift();
  }

  openChangeShift(): void {
    const details = this.selectedDayDetails();
    if (!details?.employeeId) return;
    this.dayTab.set('shift');
    this.changeShiftOptions.set([]);
    this.changeShiftId.set(null);
    this.changeShiftScope.set('day');
    this.shiftError.set('');
    this.isLoadingShifts.set(true);
    const date = this.getBackendDateString(details.date);
    this.shiftsService.getRoster({ start: date, end: date, employeeId: details.employeeId }).subscribe({
      next: grid => {
        this.isLoadingShifts.set(false);
        this.changeShiftOptions.set(grid.shifts || []);
        const cell = grid.rows[0]?.cells[0];
        this.changeShiftId.set(cell?.shift?.id ?? null);
      },
      error: () => { this.isLoadingShifts.set(false); this.shiftError.set('Could not load shifts.'); },
    });
  }

  /** Step 2 goes back to step 1; step 1 closes and reopens the day pop-up. */
  changeShiftBack(): void {
    if (this.changeShiftStep() === 'shift') { this.changeShiftStep.set('scope'); return; }
    this.isChangeShiftOpen.set(false);
    if (this.selectedDayDetails()) this.isDetailsModalOpen.set(true);
  }

  saveShiftChange(): void {
    const details = this.selectedDayDetails();
    const shiftId = this.changeShiftId();
    if (!shiftId) { this.shiftError.set('Select a shift.'); return; }
    if (!details?.employeeId || this.isSavingShift()) return;
    this.isSavingShift.set(true);
    const request = this.changeShiftScope() === 'permanent'
      ? this.shiftsService.assignPermanent({ employeeId: details.employeeId, shiftId })
      : this.shiftsService.assignRoster({ employeeId: details.employeeId, date: this.getBackendDateString(details.date), shiftId });
    request.subscribe({
      next: () => {
        this.isSavingShift.set(false);
        this.isChangeShiftOpen.set(false);
        this.dayTab.set('attendance');
        this.toast.success(this.changeShiftScope() === 'permanent' ? 'Standing shift updated' : 'Shift changed for this day');
        this.load();
      },
      error: (error: any) => {
        this.isSavingShift.set(false);
        this.shiftError.set(error?.error?.message || 'Could not change shift.');
      },
    });
  }

  openDetail(record: AttendanceRecord) {
    const day = {
      date: new Date(record.date),
      status: record.status === 'HALF_DAY' ? 'Half Day' : record.isLate ? 'Late' : (record.clockIn || record.status === 'PRESENT') ? 'Present' : 'Absent',
      isFuture: false
    };
    this.openDayDetails(record.employee, day, record);
  }

  closeDetail() {
    this.selectedRecord.set(null);
  }

  // ── Custom Dynamic Cell Tooltip ──────────────────────────────────────────
  onCellMouseEnter(event: MouseEvent, day: DayMatrixStatus) {
    if (day.status === 'Empty' || !day.tooltip) {
      this.hoveredTooltip.set(null);
      return;
    }

    const target = event.currentTarget as HTMLElement;
    const rect = target.getBoundingClientRect();
    const tooltipWidth = 286;

    // Flip to bottom if there's not enough room above (e.g. single user row right under sticky thead)
    const placeBelow = rect.top < 220;
    const placement: 'top' | 'bottom' = placeBelow ? 'bottom' : 'top';

    const badgeCenterX = rect.left + rect.width / 2;

    // Clamp horizontally to stay within viewport
    const minMargin = 12;
    const maxLeft = Math.max(minMargin, window.innerWidth - tooltipWidth - minMargin);
    const tooltipLeft = Math.max(minMargin, Math.min(maxLeft, badgeCenterX - tooltipWidth / 2));

    // Vertical coordinate
    const tooltipTop = placement === 'bottom' ? rect.bottom + 8 : rect.top - 8;

    // Arrow pointer relative to tooltip box
    const rawArrowLeft = badgeCenterX - tooltipLeft;
    const arrowLeft = Math.max(16, Math.min(tooltipWidth - 16, rawArrowLeft));

    this.hoveredTooltip.set({
      day,
      top: tooltipTop,
      left: tooltipLeft,
      placement,
      arrowLeft
    });
  }

  /** Holiday name for a grid day, for the column header. */
  holidayName(dateStr: string): string | null {
    const h = this.holidays().find(x => this.getBackendDateString(x.date) === dateStr);
    return h ? (h.name || 'Holiday') : null;
  }

  onCellMouseLeave() {
    this.hoveredTooltip.set(null);
  }

  onMatrixScroll() {
    if (this.hoveredTooltip()) {
      this.hoveredTooltip.set(null);
    }
  }

  @HostListener('window:scroll')
  onWindowScroll() {
    if (this.hoveredTooltip()) {
      this.hoveredTooltip.set(null);
    }
  }
}
