import { ClPayoutComponent } from './cl-payout/cl-payout';
import { DatePresetFilterComponent, DatePreset, DateRange } from '../shared/components/date-preset-filter/date-preset-filter';
import { Component, OnInit, OnDestroy, inject, signal, computed, HostListener, Input } from '@angular/core';
import { CompOffHistoryComponent } from '../shared/components/comp-off-history/comp-off-history';
import { CommonModule, DatePipe } from '@angular/common';
import { DomSanitizer, SafeResourceUrl } from '@angular/platform-browser';
import { ActivatedRoute, Router } from '@angular/router';
import { FormsModule } from '@angular/forms';
import { HttpClient } from '@angular/common/http';
import { environment } from '../../environments/environment';
import { AttendanceService, AttendanceRecord, Shift } from '../services/attendance';
import { UploadService } from '../services/upload.service';
import { LeavesService, LeaveBalance, LeaveRequest } from '../services/leaves';
import { LifecycleService } from '../services/lifecycle.service';
import { MasterDataService, Holiday, LeaveType } from '../services/master-data.service';
import { EmployeeService, Employee } from '../services/employee.service';
import { ShiftsService } from '../services/shifts.service';
import { SystemSettingsService } from '../services/system-settings.service';
import { AuthService } from '../services/auth.service';
import { LeaveActionCellRendererComponent } from '../shared/components/leave-action-cell-renderer.component';
import { ActionCellRendererComponent } from '../shared/components/action-cell-renderer.component';
import { forkJoin, firstValueFrom } from 'rxjs';
import { SkeletonComponent } from '../shared/components/skeleton/skeleton.component';
import { SearchableSelectComponent, SearchableSelectOption } from '../shared/components/searchable-select/searchable-select.component';
import {
  LucideCheck,
  LucideStarHalf,
  LucideAlertCircle,
  LucideX,
  LucideAlertTriangle,
  LucidePlane,
  LucideStar,
  LucideCalendar,
  LucideUploadCloud,
  LucideFile,
  LucidePaperclip,
  LucidePlus,
  LucideFilter,
  LucideTrash2,
  LucideEdit,
  LucideChevronLeft,
  LucideChevronRight,
  LucideSearch,
  LucideClock,
  LucideFlag,
  LucideUser,
  LucideHistory,
  LucideUpload,
  LucideDownload,
  LucideCalendarPlus,
  LucidePencil,
  LucideUsers,
  LucideSparkles,
  LucideRefreshCw
} from '@lucide/angular';
import { HotToastService } from '@ngneat/hot-toast';
import { AgGridAngular } from 'ag-grid-angular';
import { ColDef, ModuleRegistry, AllCommunityModule, ValueFormatterParams, CellClickedEvent, ValidationModule, GridOptions } from 'ag-grid-community';

ModuleRegistry.registerModules([AllCommunityModule, ValidationModule]);

export interface DayStatus {
  date: Date;
  dayNumber: number;
  weekdayStr: string;
  status: 'Present' | 'Half Day' | 'Late' | 'Absent' | 'On Meeting' | 'On Leave' | 'Holiday' | 'Day Off' | 'Empty';
  tooltip?: string;
  isFuture: boolean;
  isToday?: boolean;
  clockInStr?: string;
  clockOutStr?: string;
  clockInLat?: number | null;
  clockInLng?: number | null;
  clockOutLat?: number | null;
  clockOutLng?: number | null;
}

import { OutsideOfficeAnswer, OutsideOfficeService } from '../shared/services/outside-office.service';
import { GeolocationService } from '../shared/services/geolocation.service';
import { isRestDay } from '../shared/utils/weekly-offs';
import { PageHeaderComponent } from '../shared/components/page-header/page-header';
import { AttendanceFilterDrawerComponent, AttendanceFilterValue, AttendanceDatePreset } from '../shared/components/attendance-filter-drawer/attendance-filter-drawer';
@Component({
  selector: 'app-attendance-leave',
  standalone: true,
  imports: [
    ClPayoutComponent,
    DatePresetFilterComponent,
    PageHeaderComponent,
    CompOffHistoryComponent,
    CommonModule,
    FormsModule, 
    LucideCheck,
    LucideStarHalf,
    LucideAlertCircle,
    LucideX, LucideAlertTriangle,
    LucidePlane,
    LucideStar,
    LucideCalendar,
    AgGridAngular,
    LucideUploadCloud,
    LucideFile,
    LucidePaperclip,
    LucidePlus,
    LucideFilter,
    LucideTrash2,
    LucideEdit,
    LucideChevronLeft,
    LucideChevronRight,
    LucideSearch,
    LucideClock,
    LucideFlag,
    SkeletonComponent,
    SearchableSelectComponent,
    AttendanceFilterDrawerComponent,
    LucideUser,
    LucideHistory,
    LucideUpload,
    LucideDownload,
    LucideCalendarPlus, LucidePencil,
    LucideUsers,
    LucideSparkles,
    LucideRefreshCw
  ],
  providers: [DatePipe],
  templateUrl: './attendance-leave.html',
  styleUrls: ['./attendance-leave.css']
})
export class AttendanceLeaveComponent implements OnInit {
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private attendanceService = inject(AttendanceService);
  private uploadService = inject(UploadService);
  private leavesService = inject(LeavesService);
  private lifecycleApi = inject(LifecycleService);
  /** The signed-in person's probation, for the Request Leave notice (no paid leave on probation). */
  myProbation = signal<{ onProbation: boolean; endDate?: string } | null>(null);
  private http = inject(HttpClient);
  private masterDataService = inject(MasterDataService);
  private employeeService = inject(EmployeeService);
  private shiftsService = inject(ShiftsService);
  private systemSettingsService = inject(SystemSettingsService);
  private sanitizer = inject(DomSanitizer);
  public authService = inject(AuthService);
  private toast = inject(HotToastService);
  private outsideOffice = inject(OutsideOfficeService);
  private geo = inject(GeolocationService);
  private datePipe = inject(DatePipe);

  shiftRosterVisible = signal<boolean>(false);
  myShift = signal<{ shift: Shift | null; rotations: any[] } | null>(null);
  isLoadingMyShift = signal<boolean>(false);

  activeTab = signal<string>('attendance');
  leaveSection = signal<'application' | 'approvals' | 'team-approvals' | 'balances' | 'regularizations'>('application');
  leaveViewMode = signal<'list' | 'calendar' | 'employee'>('list');
  leaveCalendarMonth = signal(new Date(new Date().getFullYear(), new Date().getMonth(), 1));
  filterDrawerOpen = signal(false);
  filterStartDate = signal('');
  filterEndDate = signal('');
  filterEmployeeQuery = signal('');
  filterDatePreset = signal<AttendanceDatePreset>('ALL');
  filterLeaveTypeId = signal('');
  leaveStatusFilter = signal('');
  leaveApplicationsSearch = signal('');
  attendanceDateFilter = signal('');
  attendanceDepartmentFilter = signal('');
  attendanceStatusFilter = signal('');
  attendanceFlagFilter = signal('');
  attendanceSearch = signal('');

  // Built once per change of its inputs (21 Oct 2026): as a getter it was a
  // new list on every check, so the filter drawer redrew without end.
  attendanceFilterGroups = computed(() => {
    const departments = [...new Set(
      this.employees().map((employee) => employee.department?.name).filter((name): name is string => !!name),
    )].sort((a, b) => a.localeCompare(b));
    return [
      // 17 Nov 2026: inside a profile the person is fixed — no Employee/Department pickers.
      ...(this.canViewAllAttendance() && !this.profileEmployeeId ? [{
        key: 'employee',
        label: 'Employee',
        placeholder: 'My Attendance',
        options: this.employees().map((employee) => ({
          value: String(employee.id),
          label: `${employee.firstName} ${employee.lastName}`.trim(),
        })),
      }] : []),
      ...(this.canViewAllAttendance() && !this.profileEmployeeId ? [{
        key: 'department',
        label: 'Department',
        placeholder: 'All Departments',
        options: departments.map((name) => ({ value: name, label: name })),
      }] : []),
      {
        key: 'status',
        label: 'Status',
        placeholder: 'All Statuses',
        options: ['Present', 'Half Day', 'Late', 'Absent', 'On Leave', 'Holiday', 'Day Off', 'Empty']
          .map((status) => ({ value: status, label: status })),
      },
      {
        key: 'flag',
        label: 'Flags',
        placeholder: 'All Flags',
        options: [
          { value: 'MISSED_CLOCK_OUT', label: 'Missed Clock Out' },
          { value: 'GPS_LOGGED', label: 'GPS Logged' },
        ],
      },
    ];
  });

  // Built once per change of its inputs (21 Oct 2026): as a getter it was a
  // new list on every check, so the filter drawer redrew without end.
  attendanceDrawerValues = computed(() => {
    return {
      employee: this.selectedAttendanceEmployeeId() === null ? '' : String(this.selectedAttendanceEmployeeId()),
      department: this.attendanceDepartmentFilter(),
      status: this.attendanceStatusFilter(),
      flag: this.attendanceFlagFilter(),
    };
  });

  filteredMonthlyGrid = computed(() => {
    const date = this.attendanceDateFilter();
    const department = this.attendanceDepartmentFilter();
    const status = this.attendanceStatusFilter();
    const flag = this.attendanceFlagFilter();
    const search = this.attendanceSearch().trim().toLowerCase();
    const employee = this.selectedAttendanceEmployee();
    const currentEmployee = employee || this.authService.currentUser()?.employee;
    const departmentMatches = !department || currentEmployee?.department?.name === department;
    if (!departmentMatches) return [];

    return this.monthlyGrid().filter((day) => {
      const dayKey = this.getLocalDateString(day.date);
      const matchesFlag = !flag
        || (flag === 'MISSED_CLOCK_OUT' && !!day.clockInStr && !day.clockOutStr && !day.isFuture)
        || (flag === 'GPS_LOGGED' && (!!day.clockInLat || !!day.clockOutLat));
      const searchText = [
        day.dayNumber, day.weekdayStr, day.status, day.tooltip,
        this.months[this.selectedMonth()], this.selectedYear(),
        currentEmployee?.firstName, currentEmployee?.lastName,
        currentEmployee?.department?.name,
      ].filter(Boolean).join(' ').toLowerCase();
      return (!date || dayKey === date)
        && (!status || day.status === status)
        && matchesFlag
        && (!search || searchText.includes(search));
    });
  });

  filteredAttendanceTotals = computed(() => {
    const days = this.filteredMonthlyGrid();
    return {
      present: days.filter((day) => day.status === 'Present' || day.status === 'Half Day' || day.status === 'Late').length,
      // 22 Dec 2026: same basis as All Attendance — leave days sit outside the fraction,
      // and an off day or holiday counts only when it was actually worked.
      working: days.filter((day) => !day.isFuture && day.status !== 'On Leave' && day.status !== 'Empty'
        && (!['Day Off', 'Holiday'].includes(day.status))).length,
    };
  });

  private matchesLeaveApplicationSearch(request: LeaveRequest): boolean {
    const query = this.leaveApplicationsSearch().trim().toLocaleLowerCase();
    if (!query) return true;

    const employee = request.employee;
    const values = [
      employee?.firstName,
      employee?.lastName,
      `${employee?.firstName ?? ''} ${employee?.lastName ?? ''}`,
      employee?.employeeCode,
      employee?.id,
      request.startDate,
      request.endDate,
      this.datePipe.transform(request.startDate, 'dd-MM-yyyy (EEEE)'),
      this.datePipe.transform(request.endDate, 'dd-MM-yyyy (EEEE)'),
      request.isHalfDay ? `Half Day ${request.halfDayPeriod || 'AM'}` : 'Full Day',
      request.status,
      request.leaveType?.name,
      request.leaveType?.isPaid === false ? 'Unpaid' : 'Paid',
    ].filter((value) => value !== null && value !== undefined)
      .map((value) => String(value).toLocaleLowerCase());

    return query.split(/\s+/).every((term) => values.some((value) => value.includes(term)));
  }

  // Built once per change of its inputs (21 Oct 2026): as a getter it was a
  // new list on every check, so the filter drawer redrew without end.
  leaveFilterGroups = computed(() => {
    const groups = [{
      key: 'leaveType',
      label: 'Leave type',
      placeholder: 'All leave types',
      options: this.leaveTypes().map((type) => ({ value: String(type.id), label: type.name })),
    }];
    if (this.leaveSection() !== 'balances') {
      groups.push({
        key: 'status',
        label: 'Request status',
        placeholder: 'All statuses',
        options: [
          { value: 'PENDING', label: 'Pending' },
          { value: 'APPROVED', label: 'Approved' },
          { value: 'REJECTED', label: 'Rejected' },
          { value: 'CANCELLED', label: 'Cancelled' },
        ],
      });
      // #24c (19 Nov 2026): Emergency = applied on the day the leave starts.
      groups.push({
        key: 'urgency',
        label: 'Applied',
        placeholder: 'Any time',
        options: [{ value: 'EMERGENCY', label: `Emergency · same day (${this.emergencyLeaveCount()})` }],
      });
    }
    return groups;
  });

  // Built once per change of its inputs (21 Oct 2026): as a getter it was a
  // new list on every check, so the filter drawer redrew without end.
  leaveDrawerValues = computed(() => {
    return {
      leaveType: this.filterLeaveTypeId(),
      status: this.isAdmin() && this.leaveSection() !== 'balances'
        ? (this.approvalStatusFilter() === 'ALL' ? '' : this.approvalStatusFilter())
        : this.leaveStatusFilter(),
      urgency: this.urgencyFilter() === 'ALL' ? '' : this.urgencyFilter(),
    };
  });

  private matchesAttendanceFilters(employee: any, startDate?: string | Date, endDate?: string | Date): boolean {
    const query = this.filterEmployeeQuery().trim().toLowerCase();
    if (query && employee) {
      const name = `${employee?.firstName ?? ''} ${employee?.lastName ?? ''}`.trim().toLowerCase();
      const code = String(employee?.employeeCode ?? '').toLowerCase();
      const id = String(employee?.id ?? employee?.employeeId ?? '');
      if (!name.includes(query) && !code.includes(query) && !id.includes(query)) return false;
    }
    const from = this.filterStartDate();
    const to = this.filterEndDate();
    if (from || to) {
      const recordStart = String(startDate ?? endDate ?? '').slice(0, 10);
      const recordEnd = String(endDate ?? startDate ?? '').slice(0, 10);
      if (!recordStart || !recordEnd || (to && recordStart > to) || (from && recordEnd < from)) return false;
    }
    return true;
  }

  filteredMyRequests = computed(() =>
    this.myRequests().filter(r =>
      this.matchesLeaveApplicationSearch(r)
      &&
      (!this.filterLeaveTypeId() || String(r.leaveTypeId) === this.filterLeaveTypeId())
      && (!this.leaveStatusFilter() || r.status === this.leaveStatusFilter())
      && this.matchesAttendanceFilters(r.employee, r.startDate, r.endDate)),
  );

  leaveCalendarCells = computed(() => {
    const month = this.leaveCalendarMonth();
    const firstDay = new Date(month.getFullYear(), month.getMonth(), 1);
    const start = new Date(firstDay);
    start.setDate(firstDay.getDate() - firstDay.getDay());
    return Array.from({ length: 42 }, (_, index) => {
      const date = new Date(start);
      date.setDate(start.getDate() + index);
      const dateKey = this.datePipe.transform(date, 'yyyy-MM-dd') || '';
      return {
        date,
        dateKey,
        inMonth: date.getMonth() === month.getMonth(),
        requests: this.filteredLeaveApplications().filter((request) =>
          request.startDate.slice(0, 10) <= dateKey && request.endDate.slice(0, 10) >= dateKey),
      };
    });
  });

  leaveCalendarTitle = computed(() =>
    this.leaveCalendarMonth().toLocaleDateString(undefined, { month: 'long', year: 'numeric' }),
  );

  filteredRequests = computed(() => {
    const status = this.approvalStatusFilter();
    return this.allRequests().filter(r =>
      this.matchesLeaveApplicationSearch(r)
      &&
      (status === 'ALL' || r.status === status)
      && (!this.filterLeaveTypeId() || String(r.leaveTypeId) === this.filterLeaveTypeId())
      && this.matchesAttendanceFilters(r.employee, r.startDate, r.endDate),
    );
  });

  filteredManagerRequests = computed(() =>
    this.managerRequests().filter(r =>
      this.matchesLeaveApplicationSearch(r)
      &&
      (!this.filterLeaveTypeId() || String(r.leaveTypeId) === this.filterLeaveTypeId())
      && (!this.leaveStatusFilter() || r.status === this.leaveStatusFilter())
      && this.matchesAttendanceFilters(r.employee, r.startDate, r.endDate),
    ),
  );

  /** Whose leave a calendar entry is: "Karan V.", or "You" for your own. */
  calendarPersonName(r: LeaveRequest): string {
    const e: any = (r as any).employee;
    if (!e?.firstName) return 'You';
    return `${e.firstName}${e.lastName ? ' ' + e.lastName.charAt(0) + '.' : ''}`;
  }

  calendarInitials(r: LeaveRequest): string {
    const e: any = (r as any).employee;
    return `${e?.firstName?.charAt(0) ?? ''}${e?.lastName?.charAt(0) ?? ''}`.toUpperCase() || '?';
  }

  // Newest application first — what just came in is what needs looking at.
  // Ordering by leave date put a leave applied for weeks ago at the top just
  // because it was far in the future.
  private newestAppliedFirst = (a: LeaveRequest, b: LeaveRequest) =>
    String((b as any).createdAt ?? '').localeCompare(String((a as any).createdAt ?? '')) || b.id - a.id;

  /** #24d (19 Nov 2026): the KPI cards' scope — every filter except status and Emergency. */
  leaveKpiScope = computed(() => this.leaveApplicationsList().filter(r =>
    this.matchesLeaveApplicationSearch(r)
    && (!this.filterLeaveTypeId() || String(r.leaveTypeId) === this.filterLeaveTypeId())
    && this.matchesAttendanceFilters((r as any).employee, r.startDate, r.endDate)));

  private leaveDays(r: any): number {
    if (r?.isHalfDay) return 0.5;
    const s = new Date(String(r?.startDate).slice(0, 10) + 'T00:00:00Z').getTime();
    const e = new Date(String(r?.endDate ?? r?.startDate).slice(0, 10) + 'T00:00:00Z').getTime();
    return Number.isFinite(s) && Number.isFinite(e) ? Math.max(0.5, Math.round((e - s) / 86400000) + 1 - this.halvesOff(r)) : 0;
  }

  /** 4 Dec 2026: ½ off for a multi-day leave starting in the afternoon, ½ for one ending at lunch. */
  halvesOff(r: any): number {
    if (!r || r.isHalfDay) return 0;
    if (String(r.startDate).slice(0, 10) === String(r.endDate ?? r.startDate).slice(0, 10)) return 0;
    const s0 = String(r.startDate).slice(0, 10), e0 = String(r.endDate ?? r.startDate).slice(0, 10);
    const parts = Object.entries(r.dayParts || {}).filter(([k, v]) => k >= s0 && k <= e0 && (v === 'AM' || v === 'PM')).length;
    return (r.startHalf === 'PM' ? 0.5 : 0) + (r.endHalf === 'AM' ? 0.5 : 0) + 0.5 * parts;
  }

  /** 'AM' / 'PM' when this leave covers only half of the day, else null. */
  leaveHalfPeriodOn(r: any, day: string): 'AM' | 'PM' | null {
    if (!r) return null;
    const s0 = String(r.startDate).slice(0, 10), e0 = String(r.endDate ?? r.startDate).slice(0, 10);
    if (day < s0 || day > e0) return null;
    if (r.isHalfDay) return r.halfDayPeriod === 'PM' ? 'PM' : 'AM';
    if (s0 === e0) return null;
    const p = (r.dayParts || {})[day];
    if (p === 'AM' || p === 'PM') return p;
    if (day === s0 && r.startHalf === 'PM') return 'PM';
    if (day === e0 && r.endHalf === 'AM') return 'AM';
    return null;
  }

  /** "first day from afternoon · last day till lunch", or '' */
  halvesText(r: any): string {
    if (!this.halvesOff(r)) return '';
    const s0 = String(r.startDate).slice(0, 10), e0 = String(r.endDate ?? r.startDate).slice(0, 10);
    const n = Object.keys(r.dayParts || {}).filter((k) => k >= s0 && k <= e0).length;
    return [r.startHalf === 'PM' ? 'first day from afternoon' : '', r.endHalf === 'AM' ? 'last day till lunch' : '', n ? `${n} half day${n === 1 ? '' : 's'}` : ''].filter(Boolean).join(' · ');
  }

  leaveKpis = computed(() => {
    const rows = this.leaveKpiScope();
    const k = { total: rows.length, PENDING: 0, APPROVED: 0, REJECTED: 0, CANCELLED: 0, emergency: 0, days: 0, paidDays: 0, unpaidDays: 0 };
    for (const r of rows as any[]) {
      if (r.status in k) (k as any)[r.status]++;
      if (this.leaveUrgency(r) === 'EMERGENCY') k.emergency++;
      if (r.status === 'APPROVED') {
        const d = this.leaveDays(r);
        k.days += d;
        if (r.leaveType?.isPaid === false) k.unpaidDays += d; else k.paidDays += d;
      }
    }
    return k;
  });

  pickLeaveKpi(kind: 'ALL' | 'PENDING' | 'APPROVED' | 'REJECTED' | 'CANCELLED' | 'EMERGENCY') {
    if (kind === 'EMERGENCY') { this.approvalStatusFilter.set('ALL'); this.toggleUrgency('EMERGENCY'); return; }
    this.urgencyFilter.set('ALL');
    this.approvalStatusFilter.set(kind);
  }

  /** #24c (19 Nov 2026): Emergency / After-the-fact filter on top of the others. */
  urgencyFilter = signal<'ALL' | 'EMERGENCY' | 'LATE'>('ALL');
  emergencyLeaveCount = computed(() => this.baseLeaveApplications().filter(r => this.leaveUrgency(r) === 'EMERGENCY').length);
  toggleUrgency(v: 'EMERGENCY' | 'LATE') { this.urgencyFilter.set(this.urgencyFilter() === v ? 'ALL' : v); }
  filteredLeaveApplications = computed(() => {
    const u = this.urgencyFilter();
    const base = this.baseLeaveApplications();
    return u === 'ALL' ? base : base.filter(r => this.leaveUrgency(r) === u);
  });

  baseLeaveApplications = computed(() => {
    if (this.profileEmployeeId) {
      const status = this.approvalStatusFilter();
      return this.profileRequests().filter(r =>
        this.matchesLeaveApplicationSearch(r)
        && (status === 'ALL' || r.status === status)
        && (!this.filterLeaveTypeId() || String(r.leaveTypeId) === this.filterLeaveTypeId())
        && this.matchesAttendanceFilters(r.employee, r.startDate, r.endDate),
      ).sort(this.newestAppliedFirst);
    }
    if (this.isAdmin()) return [...this.filteredRequests()].sort(this.newestAppliedFirst);
    const requests = new Map<number, LeaveRequest>();
    for (const request of [...this.filteredMyRequests(), ...this.filteredManagerRequests()]) {
      requests.set(request.id, request);
    }
    return [...requests.values()].sort(this.newestAppliedFirst);
  });

  myLeaveQuotaRows = computed(() => {
    const balancesByType = new Map<number, { allocated: number; used: number }>();
    for (const balance of this.myBalances()) {
      const totals = balancesByType.get(balance.leaveTypeId) ?? { allocated: 0, used: 0 };
      totals.allocated += balance.allocated;
      totals.used += balance.used;
      balancesByType.set(balance.leaveTypeId, totals);
    }

    const rowsByName = new Map<string, {
      leaveType: LeaveType;
      allocated: number;
      used: number;
    }>();
    for (const leaveType of this.leaveTypes()) {
      const key = leaveType.name.trim().toLocaleLowerCase();
      const balance = balancesByType.get(leaveType.id) ?? { allocated: 0, used: 0 };
      const row = rowsByName.get(key);
      if (row) {
        row.allocated += balance.allocated;
        row.used += balance.used;
      } else {
        rowsByName.set(key, { leaveType, ...balance });
      }
    }

    return [...rowsByName.values()]
      .sort((a, b) => a.leaveType.name.localeCompare(b.leaveType.name))
      .map(({ leaveType, allocated, used }) => ({
        leaveType,
        allocated,
        used,
        remaining: Math.max(allocated - used, 0),
        overUtilized: Math.max(used - allocated, 0),
        unused: allocated - used,
      }));
  });

  myRemainingLeaveDays = computed(() =>
    this.myLeaveQuotaRows().reduce((total, row) => total + row.remaining, 0),
  );

  isLoadingLeaveApplications = computed(() =>
    this.profileEmployeeId ? this.profileRequestsLoading() :
    this.isLoadingRequests()
      || (this.isAdmin() && this.isLoadingLeaveApprovals())
      || (!this.isAdmin() && this.isLoadingManagerRequests()),
  );

  // A manager decides their team's leave, never their own: the request has to
  // be one of the reportees' (managerRequests), not one of myRequests.
  /** Nobody but a Super Admin decides their own leave; the server repeats this. */
  canApproveLeaveApplication = (request: LeaveRequest): boolean => {
    const role = this.authService.currentUser()?.role;
    if (role === 'SUPERADMIN' || role === 'SUPER_ADMIN') return true;
    if (this.myRequests().some((ownRequest) => ownRequest.id === request.id)) return false;
    return this.isAdmin() || this.managerRequests().some((teamRequest) => teamRequest.id === request.id);
  };

  canEditLeaveApplication = (request: LeaveRequest): boolean =>
    (this.authService.currentUser()?.role === 'SUPERADMIN'
      || this.authService.currentUser()?.role === 'SUPER_ADMIN')
    && (request.status === 'PENDING' || request.status === 'REJECTED');

  /** Employees may cancel only their own leave before it starts. The server
   * repeats this check. A Super Admin may cancel an eligible request from the
   * approvals queue, preserving it as a cancelled record rather than deleting it. */
  canCancelLeaveApplication = (request: LeaveRequest): boolean =>
    this.authService.currentUser()?.role === 'SUPERADMIN'
    || this.authService.currentUser()?.role === 'SUPER_ADMIN'
    || this.myRequests().some((ownRequest) => ownRequest.id === request.id);
  
  // Clock in widget
  math = Math;
  todayAttendance = signal<AttendanceRecord | null>(null);
  isClocking = signal<boolean>(false);

  // Shift Management State
  allShifts = signal<Shift[]>([]);
  isAssigningShift = signal<boolean>(false);
  
  // Create Shift Form State
  isCreateShiftModalOpen = signal<boolean>(false);
  shiftEditMode = signal<'create' | 'edit'>('create');
  editingShiftId = signal<number | null>(null);
  readonly WEEK_DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

  shiftForm: any = { ...this.blankShift() };

  private blankShift() {
    return {
      name: '',
      shortCode: '',
      colorCode: '#2A97D8',
      shiftType: 'STRICT',
      startTime: '09:00',
      endTime: '18:00',
      halfDayTime: '09:00',
      halfDayHours: 4,
      totalHours: 9,
      earlyClockInMinutes: 60,
      autoClockOutHours: 0,
      bufferTimeMinutes: 15,
      maxCheckIns: 2,
      workingDays: [...this.WEEK_DAYS],
    };
  }

  isDayOn(day: string): boolean {
    return (this.shiftForm.workingDays || []).includes(day);
  }

  toggleDay(day: string) {
    const days: string[] = this.shiftForm.workingDays || [];
    this.shiftForm.workingDays = days.includes(day)
      ? days.filter(d => d !== day)
      : [...days, day];
  }
  
  showTimelineRescheduleModal = signal(false);
  selectedTimelineEmp = signal<any>(null);
  selectedTimelineDate = signal<Date | null>(null);
  private probationLoaded = false;
  loadMyProbation() {
    if (this.probationLoaded) return;
    this.probationLoaded = true;
    this.lifecycleApi.myProbation().subscribe({ next: (r) => this.myProbation.set(r), error: () => {} });
  }

  rescheduleForm = {
    status: 'PRESENT',
    note: ''
  };

  /**
   * §Att10: deleting a leave request is the Super Admin's alone — narrower
   * than `isAdmin`, which admits ADMIN and HR. The server enforces the same
   * rule; this only decides whether the button is worth showing.
   */
  canDeleteLeave = computed(() => {
    const role = this.authService.currentUser()?.role;
    return role === 'SUPERADMIN' || role === 'SUPER_ADMIN';
  });

  /** Comp-off history panel: own, or everyone's for HR/admin. */
  compOffHistoryOpen = signal(false);
  compOffHistoryAll = signal(false);
  openCompOffHistory(all: boolean) {
    this.compOffHistoryAll.set(all);
    this.compOffHistoryOpen.set(true);
  }

  isAdmin = computed(() => {
    const role = this.authService.currentUser()?.role;
    return role === 'ADMIN' || role === 'HR' || role === 'SUPERADMIN' || role === 'SUPER_ADMIN';
  });

  /** The employee picker exposes colleagues' attendance, so it follows the
   * same narrow rule as the merged company-wide Attendance page. */
  canViewAllAttendance = computed(() => {
    const role = this.authService.currentUser()?.role;
    return role === 'SUPERADMIN' || role === 'SUPER_ADMIN' || role === 'HR';
  });

  /**
   * A reporting manager: anyone with people reporting to them. MIRA has no
   * MANAGER login role — managers hold an ordinary role (EMPLOYEE etc.) and
   * are managers through the reporting line, which is exactly what
   * managerRequests() is loaded from. Keyed on the role alone, a reporting
   * manager saw their team's leave but had no Approve/Reject, although the
   * server (isEmployeeInHierarchy) lets them decide it.
   */
  isManager = computed(() => {
    const role = this.authService.currentUser()?.role;
    return role === 'MANAGER' || this.managerRequests().length > 0;
  });

  attendanceColDefs: ColDef[] = [
    { 
      field: 'date', 
      headerName: 'Date', 
      flex: 1,
      valueFormatter: (params: ValueFormatterParams) => this.datePipe.transform(params.value, 'mediumDate') || ''
    },
    { 
      field: 'clockIn', 
      headerName: 'Clock In', 
      flex: 1,
      valueFormatter: (params: ValueFormatterParams) => params.value ? (this.datePipe.transform(params.value, 'shortTime') || '') : '-'
    },
    { 
      field: 'clockOut', 
      headerName: 'Clock Out', 
      flex: 1,
      valueFormatter: (params: ValueFormatterParams) => params.value ? (this.datePipe.transform(params.value, 'shortTime') || '') : '-'
    },
    {
      headerName: 'Clock-In Location',
      flex: 1.2,
      minWidth: 180,
      cellRenderer: (params: any) => {
        const lat = params.data?.clockInLat;
        const lng = params.data?.clockInLng;
        if (!lat || !lng) return '<span style="color: #94A3B8;">-</span>';
        const coords = `${lat.toFixed(5)}, ${lng.toFixed(5)}`;
        return `<a href="https://www.google.com/maps?q=${lat},${lng}" target="_blank" title="Open in Google Maps" style="color: #2563EB; text-decoration: underline; font-size: 12px;">📍 ${coords}</a>`;
      }
    },
    {
      field: 'status',
      headerName: 'Status',
      flex: 1,
      cellRenderer: (params: any) => {
        const val = params.value;
        const color = val === 'PRESENT' ? '#10B981' : (val === 'ABSENT' ? '#1373e5' : '#6b3fd6');
        return `<span style="color: ${color}; font-weight: 500;">${val || '-'}</span>`;
      }
    },
    {
      headerName: 'Action',
      flex: 1,
      cellRenderer: (params: any) => {
        let buttons = '';
        if (params.data.logs && params.data.logs.length > 0) {
          buttons += `<button style="background:none; border:none; color:#1E40AF; cursor:pointer; text-decoration:underline; font-size:12px; padding:0; margin-right: 12px;" onclick="window.dispatchEvent(new CustomEvent('view-punches', {detail: '${params.data.date}'}))">View Punches</button>`;
        }
        if (params.data.status === 'ABSENT' || params.data.isLate || params.data.isEarlyLeave) {
          buttons += `<button style="background:none; border:none; color:#3B82F6; cursor:pointer; text-decoration:underline; font-size:12px; padding:0;" onclick="window.dispatchEvent(new CustomEvent('regularize-attendance', {detail: '${params.data.date}'}))">Regularize</button>`;
        }
        return buttons;
      }
    }
  ];

    constructor() {}

  leaveColDefs: ColDef[] = [
    {
      headerName: 'Employee',
      field: 'employee',
      minWidth: 240,
      flex: 1.4,
      pinned: 'left',
      cellRenderer: (params: any) => {
        const employee = params.data?.employee;
        const name = `${employee?.firstName ?? ''} ${employee?.lastName ?? ''}`.trim()
          || `${this.authService.currentUser()?.firstName ?? ''} ${this.authService.currentUser()?.lastName ?? ''}`.trim()
          || 'You';
        const subtitle = [employee?.designation?.name, employee?.department?.name].filter(Boolean).join(' · ')
          || employee?.employeeCode
          || 'Employee';
        const initials = name.split(/\s+/).map((part: string) => part[0]).slice(0, 2).join('').toUpperCase();
        const escapeHtml = (value: string) => value.replace(/[&<>"']/g, (char) => ({
          '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
        })[char] || char);
        const avatar = employee?.avatarUrl
          ? `<img src="${escapeHtml(employee.avatarUrl)}" alt="" style="width:36px;height:36px;border-radius:50%;object-fit:cover;flex:none;border:1.5px solid #e2e8f0;">`
          : `<span style="width:36px;height:36px;border-radius:50%;display:grid;place-items:center;background:#eff6ff;color:#2563eb;font-weight:700;font-size:12px;flex:none;border:1.5px solid #dbeafe;">${escapeHtml(initials)}</span>`;
        return `
          <div style="display:flex;align-items:center;gap:10px;height:100%;min-width:0;cursor:pointer;" title="Click to view details">
            ${avatar}
            <div style="display:flex;flex-direction:column;min-width:0;line-height:1.25;">
              <div style="display:flex;align-items:center;gap:6px;min-width:0;">
                <span style="font-size:13px;font-weight:600;color:#0f172a;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escapeHtml(name)}</span>
                <span style="font-size:9.5px;font-weight:700;color:#2563eb;background:#eff6ff;border:1px solid #bfdbfe;border-radius:4px;padding:1px 5px;white-space:nowrap;">You</span>
              </div>
              <span style="font-size:11.5px;color:#64748b;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;margin-top:2px;">${escapeHtml(subtitle)}</span>
            </div>
          </div>
        `;
      }
    },
    {
      headerName: 'Leave Date',
      minWidth: 200,
      flex: 1.3,
      cellRenderer: (params: any) => {
        if (!params.data?.startDate || !params.data?.endDate) return '-';
        const isSingleDay = params.data.startDate.slice(0, 10) === params.data.endDate.slice(0, 10);
        const sDate = this.datePipe.transform(params.data.startDate, 'dd MMM yyyy');
        if (isSingleDay) {
          const fullDay = this.datePipe.transform(params.data.startDate, 'EEEE');
          return `
            <div style="display:flex;flex-direction:column;justify-content:center;height:100%;line-height:1.3;">
              <span style="font-size:13px;font-weight:600;color:#0f172a;letter-spacing:-0.2px;">${sDate}</span>
              <span style="font-size:11.5px;color:#64748b;margin-top:1px;">${fullDay}</span>
            </div>
          `;
        }
        const eDate = this.datePipe.transform(params.data.endDate, 'dd MMM yyyy');
        const sDay = this.datePipe.transform(params.data.startDate, 'EEE');
        const eDay = this.datePipe.transform(params.data.endDate, 'EEE');
        const days = this.leaveDuration(params.data);
        return `
          <div style="display:flex;flex-direction:column;justify-content:center;height:100%;line-height:1.3;">
            <div style="display:flex;align-items:center;gap:5px;font-size:12.5px;font-weight:600;color:#0f172a;">
              <span>${sDate}</span>
              <span style="color:#94a3b8;font-weight:400;">→</span>
              <span>${eDate}</span>
            </div>
            <div style="display:flex;align-items:center;gap:6px;font-size:11.5px;color:#64748b;margin-top:2px;">
              <span>${sDay} – ${eDay}</span>
              <span style="display:inline-block;width:3px;height:3px;border-radius:50%;background:#94a3b8;"></span>
              <span style="color:#475569;font-weight:600;">${days} ${days === 1 ? 'day' : 'days'}</span>
            </div>
          </div>
        `;
      }
    },
    {
      headerName: 'Duration',
      minWidth: 125,
      flex: 0.8,
      cellRenderer: (params: any) => {
        if (params.data?.isHalfDay) {
          const period = params.data.halfDayPeriod || 'AM';
          const periodLabel = period === 'PM' ? 'Half Day (PM)' : 'Half Day (AM)';
          return `
            <div style="display:flex;align-items:center;height:100%;">
              <span style="display:inline-flex;align-items:center;gap:4px;height:22px;line-height:20px;padding:0 8px;border-radius:6px;font-size:11px;font-weight:600;background:#eff6ff;color:#1e40af;border:1px solid #bfdbfe;white-space:nowrap;box-sizing:border-box;width:fit-content;max-width:fit-content;flex-shrink:0;">
                <span style="font-size:11px;line-height:1;">🌓</span>
                <span>${periodLabel}</span>
              </span>
            </div>
          `;
        }
        const halves = this.halvesText(params.data);
        return `
          <div style="display:flex;align-items:center;height:100%;">
            <span title="${halves}" style="display:inline-flex;align-items:center;gap:4px;height:22px;line-height:20px;padding:0 8px;border-radius:6px;font-size:11px;font-weight:600;background:#f8fafc;color:#334155;border:1px solid #e2e8f0;white-space:nowrap;box-sizing:border-box;width:fit-content;max-width:fit-content;flex-shrink:0;">
              <span style="font-size:11px;line-height:1;">☀️</span>
              <span>${halves ? 'Full + half' : 'Full Day'}</span>
            </span>
          </div>
        `;
      }
    },
    {
      field: 'status',
      headerName: 'Leave Status',
      minWidth: 155,
      flex: 1.1,
      cellRenderer: (params: any) => {
        const s = (params.value || 'PENDING').toUpperCase();
        let bg = '#fffbeb';
        let border = '#fde68a';
        let color = '#92400e';
        let dot = '#f59e0b';
        let label = 'Pending';
        if (s === 'APPROVED') {
          bg = '#ecfdf5';
          border = '#a7f3d0';
          color = '#065f46';
          dot = '#10b981';
          label = 'Approved';
        } else if (s === 'REJECTED') {
          bg = '#fef2f2';
          border = '#fecaca';
          color = '#991b1b';
          dot = '#ef4444';
          label = 'Rejected';
        } else if (s === 'CANCELLED') {
          bg = '#f1f5f9';
          border = '#e2e8f0';
          color = '#475569';
          dot = '#94a3b8';
          label = 'Cancelled';
        }
        const safeReason = (params.data?.rejectionReason || '').replace(/"/g, '&quot;');
        const reasonHtml = s === 'REJECTED' && params.data?.rejectionReason
          ? `<div class="view-reason-link" title="Reason: ${safeReason}" style="font-size:10.5px;color:#dc2626;font-weight:500;cursor:pointer;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:140px;display:inline-flex;align-items:center;gap:3px;background:#fef2f2;padding:1px 6px;border-radius:4px;border:1px solid #fecaca;margin-top:3px;line-height:1.2;">
              <span style="opacity:0.8;">Reason:</span>
              <span style="font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:85px;">${safeReason}</span>
            </div>`
          : '';
        return `
          <div style="display:flex;flex-direction:column;justify-content:center;align-items:flex-start;height:100%;box-sizing:border-box;">
            <span style="display:inline-flex;align-items:center;height:22px;line-height:20px;padding:0 8px;border-radius:11px;font-size:11px;font-weight:600;background:${bg};border:1px solid ${border};color:${color};white-space:nowrap;flex-shrink:0;box-sizing:border-box;">
              <span style="width:6px;height:6px;min-width:6px;min-height:6px;border-radius:50%;background:${dot};margin-right:5px;flex-shrink:0;display:inline-block;"></span>
              <span>${label}</span>
            </span>
            ${reasonHtml}
          </div>
        `;
      }
    },
    {
      field: 'leaveType.name',
      headerName: 'Leave Type',
      minWidth: 165,
      flex: 1.1,
      cellRenderer: (params: any) => {
        if (!params.value) return '<span style="color:#94a3b8;">—</span>';
        const typeName = params.value;
        const color = this.getLeaveTypeColor(typeName);
        const bg = this.getLeaveTypeBgColor(typeName);
        const border = this.getLeaveTypeBorderColor(typeName);
        const attachHtml = params.data?.attachmentUrl
          ? `<a href="${params.data.attachmentUrl}" target="_blank" rel="noopener noreferrer" 
                title="View attached document" 
                style="display:inline-flex;align-items:center;gap:3px;font-size:10.5px;font-weight:500;color:#2563eb;background:#eff6ff;border:1px solid #bfdbfe;border-radius:4px;padding:1px 6px;margin-top:3px;text-decoration:none;width:fit-content;line-height:1.2;">
                <span>📎</span> Receipt
             </a>`
          : '';
        return `
          <div style="display:flex;flex-direction:column;justify-content:center;align-items:flex-start;height:100%;min-width:0;max-width:100%;box-sizing:border-box;">
            <span style="display:inline-flex;align-items:center;height:22px;line-height:20px;padding:0 8px;border-radius:6px;font-size:11px;font-weight:600;background:${bg};color:${color};border:1px solid ${border};white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:100%;box-sizing:border-box;flex-shrink:0;" title="${typeName}">
              <span style="width:5px;height:5px;min-width:5px;min-height:5px;border-radius:50%;background:${color};margin-right:5px;flex-shrink:0;display:inline-block;"></span>
              <span style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${typeName}</span>
            </span>
            ${attachHtml}
          </div>
        `;
      }
    },
    {
      // #24a/c (19 Nov 2026): when it was raised, plus Emergency / After the fact.
      headerName: 'Applied on',
      colId: 'appliedOn',
      minWidth: 170,
      flex: 0.9,
      sortable: true,
      valueGetter: (p: any) => p.data?.createdAt ? new Date(p.data.createdAt).getTime() : 0,
      cellRenderer: (p: any) => this.appliedOnCell(p.data),
    },
    {
      headerName: 'Paid',
      minWidth: 100,
      flex: 0.6,
      cellRenderer: (params: any) => {
        const isPaid = params.data?.leaveType?.isPaid !== false;
        const label = isPaid ? 'Paid' : 'Unpaid';
        const color = isPaid ? '#15803d' : '#b91c1c';
        const background = isPaid ? '#dcfce7' : '#fee2e2';
        const border = isPaid ? '#bbf7d0' : '#fecaca';
        return `
          <div style="display:flex;align-items:center;height:100%;">
            <span style="display:inline-flex;align-items:center;height:22px;line-height:20px;padding:0 8px;background:${background};color:${color};border:1px solid ${border};font-size:11px;font-weight:600;border-radius:6px;white-space:nowrap;box-sizing:border-box;">
              ${label}
            </span>
          </div>
        `;
      }
    },
    {
      headerName: 'Action',
      minWidth: 120,
      width: 140,
      pinned: 'right',
      sortable: false,
      filter: false,
      cellRenderer: LeaveActionCellRendererComponent,
      cellRendererParams: {
        onView: (data: any) => this.openLeaveDetail(data),
        onEdit: (data: any) => this.editLeaveRequest(data),
        onCancel: (data: any) => this.cancelLeaveRequest(data.id),
        canEdit: (data: LeaveRequest) => this.canEditLeaveApplication(data),
        canCancel: (data: LeaveRequest) => this.canCancelLeaveApplication(data),
        onViewAttachment: (data: any) => this.viewAttachment(data.attachmentUrl),
        onViewReason: (data: any) => this.openRejectionReasonModal(data.rejectionReason)
      }
    }
  ];

  shiftColDefs: ColDef[] = [
    { field: 'name', headerName: 'Shift Name', flex: 1.5, minWidth: 180 },
    { 
      field: 'startTime', 
      headerName: 'Start Time', 
      flex: 1,
      valueFormatter: (params: ValueFormatterParams) => {
        if (!params.value) return '';
        const [h, m] = params.value.split(':');
        const hour = parseInt(h, 10);
        const ampm = hour >= 12 ? 'PM' : 'AM';
        const h12 = hour % 12 || 12;
        return `${h12}:${m} ${ampm}`;
      }
    },
    { 
      field: 'endTime', 
      headerName: 'End Time', 
      flex: 1,
      valueFormatter: (params: ValueFormatterParams) => {
        if (!params.value) return '';
        const [h, m] = params.value.split(':');
        const hour = parseInt(h, 10);
        const ampm = hour >= 12 ? 'PM' : 'AM';
        const h12 = hour % 12 || 12;
        return `${h12}:${m} ${ampm}`;
      }
    },
    { 
      field: 'bufferTimeMinutes', 
      headerName: 'Buffer (mins)', 
      flex: 0.8,
      valueFormatter: (params: ValueFormatterParams) => params.value ? `${params.value} min` : '15 min'
    },
    {
      field: '_count.employees',
      headerName: 'Assigned Employees',
      flex: 1,
      valueFormatter: (params: ValueFormatterParams) => {
        const count = params.data?._count?.employees;
        return count !== undefined ? `${count} employee${count !== 1 ? 's' : ''}` : '0 employees';
      }
    },
    { 
      headerName: 'Action',
      width: 120,
      flex: 0,
      sortable: false,
      filter: false,
      cellRenderer: ActionCellRendererComponent,
      cellRendererParams: {
        onEdit: (data: any) => this.openEditShift(data),
        onDelete: (data: any) => this.deleteShift(data.id)
      }
    }
  ];

  regularizationColDefs: ColDef[] = [
    { 
      field: 'date', 
      headerName: 'Date', 
      minWidth: 145, 
      flex: 1, 
      cellRenderer: (params: any) => {
        if (!params.value) return '—';
        const formattedDate = this.datePipe.transform(params.value, 'dd MMM yyyy') || params.value;
        const dayOfWeek = this.datePipe.transform(params.value, 'EEEE') || '';
        return `
          <div style="display: flex; flex-direction: column; justify-content: center; height: 100%; line-height: 1.3;">
            <span style="font-size: 13px; font-weight: 600; color: #0f172a; letter-spacing: -0.2px;">${formattedDate}</span>
            <span style="font-size: 11.5px; color: #64748b; margin-top: 1px;">${dayOfWeek}</span>
          </div>
        `;
      }
    },
    { 
      field: 'proposedClockIn', 
      headerName: 'Proposed In', 
      minWidth: 130, 
      flex: 0.9, 
      cellRenderer: (params: any) => {
        if (!params.value) return '<span style="color:#94a3b8;">—</span>';
        const t = this.datePipe.transform(params.value, 'shortTime') || params.value;
        return `
          <div style="display: flex; align-items: center; height: 100%;">
            <span style="display: inline-flex; align-items: center; gap: 5px; height: 24px; line-height: 22px; padding: 0 8px; border-radius: 6px; font-size: 11.5px; font-weight: 600; background: #f0fdf4; color: #15803d; border: 1px solid #bbf7d0; white-space: nowrap;">
              <span style="font-size: 11px;">☀️</span>
              <span>${t}</span>
            </span>
          </div>
        `;
      }
    },
    { 
      field: 'proposedClockOut', 
      headerName: 'Proposed Out', 
      minWidth: 130, 
      flex: 0.9, 
      cellRenderer: (params: any) => {
        if (!params.value) return '<span style="color:#94a3b8;">—</span>';
        const t = this.datePipe.transform(params.value, 'shortTime') || params.value;
        return `
          <div style="display: flex; align-items: center; height: 100%;">
            <span style="display: inline-flex; align-items: center; gap: 5px; height: 24px; line-height: 22px; padding: 0 8px; border-radius: 6px; font-size: 11.5px; font-weight: 600; background: #eff6ff; color: #1d4ed8; border: 1px solid #bfdbfe; white-space: nowrap;">
              <span style="font-size: 11px;">🌙</span>
              <span>${t}</span>
            </span>
          </div>
        `;
      }
    },
    { 
      field: 'reason', 
      headerName: 'Reason', 
      minWidth: 180, 
      flex: 1.4,
      cellRenderer: (params: any) => {
        const reason = params.value || 'No reason provided';
        const safeReason = (reason || '').replace(/"/g, '&quot;');
        return `
          <div style="display: flex; align-items: center; height: 100%; min-width: 0;" title="${safeReason}">
            <span style="font-size: 12.5px; color: #334155; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; display: inline-block; max-width: 100%; line-height: 1.4;">
              ${safeReason}
            </span>
          </div>
        `;
      }
    },
    {
      // Optional proof attached to the request (18 Nov 2026).
      field: 'proofUrl',
      headerName: 'Proof',
      minWidth: 90,
      maxWidth: 110,
      sortable: false,
      cellRenderer: (params: any) => {
        const url = String(params.value || '');
        if (!/^https?:\/\//i.test(url)) return `<span style="color:#94a3b8;font-size:12px;">—</span>`;
        const safe = url.replace(/"/g, '&quot;');
        return `<a href="${safe}" target="_blank" rel="noopener" style="display:inline-flex;align-items:center;gap:4px;height:24px;padding:0 8px;border-radius:6px;font-size:11.5px;font-weight:600;background:#eef2ff;color:#4338ca;border:1px solid #c7d2fe;text-decoration:none;">📎 View</a>`;
      }
    },
    { 
      field: 'status', 
      headerName: 'Status', 
      minWidth: 120, 
      flex: 0.8,
      cellRenderer: (params: any) => {
        const s = (params.value || 'PENDING').toUpperCase();
        let bg = '#fffbeb';
        let border = '#fde68a';
        let color = '#92400e';
        let dot = '#f59e0b';
        let label = 'Pending';
        if (s === 'APPROVED') {
          bg = '#ecfdf5';
          border = '#a7f3d0';
          color = '#065f46';
          dot = '#10b981';
          label = 'Approved';
        } else if (s === 'REJECTED') {
          bg = '#fef2f2';
          border = '#fecaca';
          color = '#991b1b';
          dot = '#ef4444';
          label = 'Rejected';
        }
        return `
          <div style="display: flex; align-items: center; height: 100%;">
            <span style="display: inline-flex; align-items: center; height: 22px; line-height: 20px; padding: 0 8px; border-radius: 11px; font-size: 11px; font-weight: 600; background:${bg}; border: 1px solid ${border}; color:${color}; white-space: nowrap; flex-shrink: 0; box-sizing: border-box;">
              <span style="width: 6px; height: 6px; min-width: 6px; min-height: 6px; border-radius: 50%; background:${dot}; margin-right: 5px; flex-shrink: 0; display: inline-block;"></span>
              <span>${label}</span>
            </span>
          </div>
        `;
      }
    }
  ];

  hrRegularizationColDefs: ColDef[] = [
    { 
      field: 'employee',
      headerName: 'Employee',
      filter: false,
      valueGetter: (p: any) => {
        const emp = p.data?.employee;
        if (!emp) return `Employee #${p.data?.employeeId ?? '—'}`;
        return `${emp.firstName ?? ''} ${emp.lastName ?? ''}`.trim() || `Employee #${p.data?.employeeId ?? '—'}`;
      },
      valueFormatter: (p) => p.value || 'Employee',
      minWidth: 205,
      flex: 1.55,
      cellRenderer: (params: any) => {
        const emp = params.data?.employee;
        if (!emp) return `<span class="text-secondary" style="font-size: 13px;">Employee #${params.data?.employeeId ?? '—'}</span>`;
        const fullEmp = (this.employees() || []).find((e: any) => e.id === (emp.id ?? params.data?.employeeId));
        const name = `${emp.firstName ?? ''} ${emp.lastName ?? ''}`.trim() || `Employee #${params.data?.employeeId ?? '—'}`;
        const email = emp.user?.email || emp.email || fullEmp?.user?.email || fullEmp?.email || '';
        const safeName = (name || '').replace(/"/g, '&quot;').replace(/</g, '&lt;');
        const safeEmail = (email || '').replace(/"/g, '&quot;').replace(/</g, '&lt;');
        const uiAvatarUrl = `https://ui-avatars.com/api/?name=${encodeURIComponent(name)}&background=2563EB&color=fff&size=128&bold=true`;
        const avatarSrc = emp.avatarUrl || fullEmp?.avatarUrl || uiAvatarUrl;
        return `
          <div class="lv-emp-cell" title="Click to view details">
            <img src="${avatarSrc}" class="lv-emp-avatar" alt="${safeName}" onerror="this.onerror=null; this.src='${uiAvatarUrl}';" />
            <div class="lv-emp-info">
              <span class="lv-emp-name">${safeName}</span>
              ${safeEmail ? `<span class="lv-emp-email" title="${safeEmail}">${safeEmail}</span>` : ''}
            </div>
          </div>
        `;
      }
    },
    { 
      field: 'date', 
      headerName: 'Date',
      filter: false,
      valueGetter: (p: any) => p.data?.date ? new Date(p.data.date).getTime() : 0,
      minWidth: 120,
      flex: 0.95,
      cellRenderer: (params: any) => {
        const raw = params.data?.date;
        if (!raw) return '<span class="lv-dash">—</span>';
        const formattedDate = this.datePipe.transform(raw, 'dd MMM yyyy') || raw;
        const dayOfWeek = this.datePipe.transform(raw, 'EEE') || '';
        return `
          <div class="lv-date-cell">
            <span class="lv-date-primary">${formattedDate}</span>
            <span class="lv-date-sub">${dayOfWeek}</span>
          </div>
        `;
      }
    },
    {
      headerName: 'Proposed Timing',
      colId: 'proposedTiming',
      filter: false,
      minWidth: 185,
      flex: 1.4,
      valueGetter: (p: any) => p.data?.proposedClockIn ? new Date(p.data.proposedClockIn).getTime() : 0,
      cellRenderer: (params: any) => {
        const inRaw = params.data?.proposedClockIn;
        const outRaw = params.data?.proposedClockOut;
        const inStr = inRaw ? (this.datePipe.transform(inRaw, 'shortTime') || inRaw) : '';
        const outStr = outRaw ? (this.datePipe.transform(outRaw, 'shortTime') || outRaw) : '';
        const dur = this.getRegularizationDuration(params.data);
        const hasDur = dur && dur !== 'N/A';
        const matchedShift = this.detectShiftForRecord(params.data);
        if (!inStr && !outStr) return '<span class="lv-dash">—</span>';
        const inHtml = inStr
          ? `<span class="reg-time-pill in">${inStr}</span>`
          : `<span class="reg-time-miss">—</span>`;
        const outHtml = outStr
          ? `<span class="reg-time-pill out">${outStr}</span>`
          : `<span class="reg-time-miss">No out</span>`;
        const shiftHtml = matchedShift
          ? `<span class="reg-shift-pill" title="${matchedShift.name} (${this.formatShiftTime12h(matchedShift.startTime)} – ${this.formatShiftTime12h(matchedShift.endTime)})"><span class="reg-shift-pill-dot" style="background:${matchedShift.colorCode || '#2563eb'};"></span>${matchedShift.name}</span>`
          : '';
        const subMeta = (hasDur || shiftHtml)
          ? `<div class="reg-time-sub">${hasDur ? `<span class="reg-dur-meta">${dur}</span>` : ''}${shiftHtml}</div>`
          : '';
        return `
          <div class="reg-time-cell">
            <div class="reg-time-row">
              ${inHtml}
              <span class="reg-time-arrow">→</span>
              ${outHtml}
            </div>
            ${subMeta}
          </div>
        `;
      }
    },
    { 
      field: 'reason', 
      headerName: 'Reason',
      filter: false,
      minWidth: 190,
      flex: 1.5,
      cellRenderer: (params: any) => {
        const raw = String(params.value || '').trim();
        const reason = raw || 'No reason provided';
        const safeReason = reason.replace(/"/g, '&quot;').replace(/</g, '&lt;');
        const isLong = raw.length > 46;
        const url = String(params.data?.proofUrl || '');
        const proofHtml = /^https?:\/\//i.test(url)
          ? `<a href="${url.replace(/"/g, '&quot;')}" target="_blank" rel="noopener" onclick="event.stopPropagation()" class="lv-attach-chip">📎 View proof</a>`
          : '';
        const readMoreHtml = isLong
          ? `<button type="button" class="reg-read-more">Read more</button>`
          : '';
        const actionsHtml = (readMoreHtml || proofHtml)
          ? `<div class="reg-reason-actions">${readMoreHtml}${proofHtml}</div>`
          : '';
        return `
          <div class="reg-reason-cell" title="${safeReason}">
            <span class="reg-reason-text">${safeReason}</span>
            ${actionsHtml}
          </div>
        `;
      }
    },
    { 
      field: 'status', 
      headerName: 'Status',
      filter: false,
      valueGetter: (p: any) => {
        const s = (p.data?.status || 'PENDING').toUpperCase();
        return s === 'APPROVED' ? 'Approved' : (s === 'REJECTED' ? 'Rejected' : 'Pending');
      },
      minWidth: 105,
      flex: 0.85,
      cellRenderer: (params: any) => {
        const s = (params.data?.status || params.value || 'PENDING').toUpperCase();
        const cls = s === 'APPROVED' ? 'approved' : s === 'REJECTED' ? 'rejected' : 'pending';
        const label = s === 'APPROVED' ? 'Approved' : s === 'REJECTED' ? 'Rejected' : 'Pending';
        return `
          <div class="lv-status-cell">
            <span class="lv-status-pill ${cls}">
              <span class="lv-status-dot"></span>
              <span>${label}</span>
            </span>
          </div>
        `;
      }
    },
    {
      headerName: 'Action',
      width: 82,
      minWidth: 78,
      maxWidth: 86,
      sortable: false,
      filter: false,
      cellClass: 'lv-action-cell',
      headerClass: 'lv-action-hdr',
      cellRenderer: LeaveActionCellRendererComponent,
      cellRendererParams: {
        onView: (data: any) => this.openRegularizationDetail(data),
        onApprove: (data: any) => this.resolveRegularization(data.id, 'APPROVED'),
        onReject: (data: any) => this.openRejectRegularizationModal(data),
        canApprove: (data: any) => (data?.status || 'PENDING').toUpperCase() === 'PENDING',
        canReject: (data: any) => (data?.status || 'PENDING').toUpperCase() === 'PENDING',
        onViewReason: (data: any) => this.openRejectionReasonModal(data.rejectionReason)
      }
    }
  ];

  shiftDefaultColDef: ColDef = {
    flex: 1,
    minWidth: 120,
    filter: true,
    sortable: true
  };

  shiftGridOptions = {
    rowSelection: { mode: 'multiRow' as const, enableClickSelection: false }
  };

  hrRequestsColDefs: ColDef[] = [
    { 
      field: 'employee',
      headerName: 'Employee',
      filter: false,
      valueGetter: (p: any) => {
        const emp = p.data?.employee;
        return emp ? `${emp.firstName ?? ''} ${emp.lastName ?? ''}`.trim() : `Employee #${p.data?.employeeId ?? '—'}`;
      },
      valueFormatter: (p) => p.value || 'Employee',
      minWidth: 215,
      flex: 1.65,
      cellRenderer: (params: any) => {
        const emp = params.data?.employee;
        if (!emp) return `<span class="text-secondary">Employee #${params.data?.employeeId ?? '—'}</span>`;
        const name = `${emp.firstName ?? ''} ${emp.lastName ?? ''}`.trim() || `Employee #${params.data?.employeeId ?? '—'}`;
        const email = emp.user?.email || emp.email || '';
        const safeName = (name || '').replace(/"/g, '&quot;').replace(/</g, '&lt;');
        const safeEmail = (email || '').replace(/"/g, '&quot;').replace(/</g, '&lt;');
        const uiAvatarUrl = `https://ui-avatars.com/api/?name=${encodeURIComponent(name)}&background=2563EB&color=fff&size=128&bold=true`;
        const avatarSrc = emp.avatarUrl || uiAvatarUrl;
        return `
          <div class="lv-emp-cell" title="Click to view details">
            <img src="${avatarSrc}" class="lv-emp-avatar" alt="${safeName}" onerror="this.onerror=null; this.src='${uiAvatarUrl}';" />
            <div class="lv-emp-info">
              <span class="lv-emp-name">${safeName}</span>
              ${safeEmail ? `<span class="lv-emp-email" title="${safeEmail}">${safeEmail}</span>` : ''}
            </div>
          </div>
        `;
      }
    },
    {
      headerName: 'Leave Date',
      filter: false,
      minWidth: 165,
      flex: 1.25,
      valueGetter: (p: any) => p.data?.startDate ? new Date(p.data.startDate).getTime() : 0,
      cellRenderer: (params: any) => {
        if (!params.data?.startDate || !params.data?.endDate) return '<span class="lv-dash">—</span>';
        const isSingleDay = params.data.startDate.slice(0, 10) === params.data.endDate.slice(0, 10);
        const sDate = this.datePipe.transform(params.data.startDate, 'dd MMM yyyy');
        const isHalf = !!params.data?.isHalfDay;
        const halves = this.halvesText(params.data);
        const durChip = isHalf
          ? `<span class="lv-dur-chip half">Half (${params.data.halfDayPeriod || 'AM'})</span>`
          : halves ? `<span class="lv-dur-chip half" title="${halves}">${halves}</span>`
          : `<span class="lv-dur-chip full">Full Day</span>`;
        if (isSingleDay) {
          const shortDay = this.datePipe.transform(params.data.startDate, 'EEE');
          return `
            <div class="lv-date-cell">
              <span class="lv-date-primary">${sDate}</span>
              <div class="lv-date-sub">
                <span>${shortDay}</span>
                ${durChip}
              </div>
            </div>
          `;
        }
        const eDate = this.datePipe.transform(params.data.endDate, 'dd MMM');
        const sShort = this.datePipe.transform(params.data.startDate, 'dd MMM');
        const days = this.leaveDuration(params.data);
        return `
          <div class="lv-date-cell">
            <div class="lv-date-primary lv-date-range">
              <span>${sShort}</span>
              <span class="lv-date-arrow">→</span>
              <span>${eDate}</span>
            </div>
            <div class="lv-date-sub">
              <strong class="lv-days-count">${days} ${days === 1 ? 'day' : 'days'}</strong>
              ${durChip}
            </div>
          </div>
        `;
      }
    },
    {
      // #24a/c (19 Nov 2026): when it was raised, right after Leave Date
      headerName: 'Applied On',
      colId: 'appliedOn',
      filter: false,
      minWidth: 145,
      flex: 1.05,
      sortable: true,
      valueGetter: (p: any) => p.data?.createdAt ? new Date(p.data.createdAt).getTime() : 0,
      cellRenderer: (p: any) => this.appliedOnCell(p.data),
    },
    {
      field: 'leaveType.name',
      headerName: 'Leave Type',
      filter: false,
      minWidth: 155,
      flex: 1.2,
      cellRenderer: (params: any) => {
        if (!params.value) return '<span class="lv-dash">—</span>';
        const typeName = params.value;
        const color = this.getLeaveTypeColor(typeName);
        const bg = this.getLeaveTypeBgColor(typeName);
        const border = this.getLeaveTypeBorderColor(typeName);
        const isPaid = params.data?.leaveType?.isPaid !== false;
        const unpaidHtml = !isPaid ? `<span class="lv-unpaid-chip">Unpaid</span>` : '';
        const attachHtml = params.data?.attachmentUrl
          ? `<a href="${params.data.attachmentUrl}" target="_blank" rel="noopener noreferrer" title="View attached document" class="lv-attach-chip">📎 Receipt</a>`
          : '';
        const subRow = (unpaidHtml || attachHtml) ? `<div class="lv-type-sub">${unpaidHtml}${attachHtml}</div>` : '';
        return `
          <div class="lv-type-cell">
            <span class="lv-type-pill" style="background:${bg};color:${color};border-color:${border};" title="${typeName}">
              <span class="lv-pill-dot" style="background:${color};"></span>
              <span class="lv-pill-text">${typeName}</span>
            </span>
            ${subRow}
          </div>
        `;
      }
    },
    {
      headerName: 'Status',
      field: 'status',
      filter: false,
      flex: 0.9,
      minWidth: 112,
      cellRenderer: (params: any) => {
        const s = (params.value || 'PENDING').toUpperCase();
        const cls = s === 'APPROVED' ? 'approved' : s === 'REJECTED' ? 'rejected' : s === 'CANCELLED' ? 'cancelled' : 'pending';
        const label = s === 'APPROVED' ? 'Approved' : s === 'REJECTED' ? 'Rejected' : s === 'CANCELLED' ? 'Cancelled' : 'Pending';
        const safeReason = (params.data?.rejectionReason || '').replace(/"/g, '&quot;');
        const reasonHtml = s === 'REJECTED' && params.data?.rejectionReason
          ? `<div class="view-reason-link lv-rej-chip" title="Reason: ${safeReason}">${safeReason}</div>`
          : '';
        return `
          <div class="lv-status-cell">
            <span class="lv-status-pill ${cls}">
              <span class="lv-status-dot"></span>
              <span>${label}</span>
            </span>
            ${reasonHtml}
          </div>
        `;
      }
    },
    {
      headerName: 'Action',
      width: 72,
      minWidth: 68,
      maxWidth: 78,
      sortable: false,
      filter: false,
      cellClass: 'lv-action-cell',
      headerClass: 'lv-action-hdr',
      cellRenderer: LeaveActionCellRendererComponent,
      cellRendererParams: {
        onView: (data: any) => this.openLeaveDetail(data),
        onEdit: (data: any) => this.editLeaveRequest(data),
        onCancel: (data: any) => this.cancelLeaveRequest(data.id),
        onApprove: (data: any) => this.approveLeaveRequest(data.id),
        onReject: (data: any) => this.openRejectModal(data.id),
        canEdit: (data: LeaveRequest) => this.canEditLeaveApplication(data),
        canCancel: (data: LeaveRequest) => this.canCancelLeaveApplication(data),
        canApprove: (data: LeaveRequest) => this.canApproveLeaveApplication(data),
        canReject: (data: LeaveRequest) => this.canApproveLeaveApplication(data),
        onViewAttachment: (data: any) => this.viewAttachment(data.attachmentUrl),
        onViewReason: (data: any) => this.openRejectionReasonModal(data.rejectionReason)
      }
    }
  ];

  // Leave balances
  myBalances = signal<LeaveBalance[]>([]);
  myRequests = signal<LeaveRequest[]>([]);
  isLoadingBalances = signal<boolean>(true);
  isLoadingRequests = signal<boolean>(true);
  myHistory = signal<AttendanceRecord[]>([]);
  holidays = signal<Holiday[]>([]);
  isLoadingHolidays = signal<boolean>(true);

  // Manage Balances (HR/Admin)
  allBalances = signal<LeaveBalance[]>([]);
  allRequests = signal<LeaveRequest[]>([]);
  isLoadingLeaveApprovals = signal<boolean>(true);
  // #23 (19 Nov 2026): opens on Pending so HR sees what needs action first.
  approvalStatusFilter = signal<'ALL' | 'PENDING' | 'APPROVED' | 'REJECTED' | 'CANCELLED'>('PENDING');

  leaveApplicationsList = computed(() => {
    if (this.profileEmployeeId) return this.profileRequests();
    if (this.isAdmin()) return this.allRequests();
    const requests = new Map<number, LeaveRequest>();
    for (const r of [...this.myRequests(), ...this.managerRequests()]) {
      requests.set(r.id, r);
    }
    return [...requests.values()];
  });

  totalLeaveCount = computed(() => this.leaveApplicationsList().length);
  pendingLeaveCount = computed(() => this.leaveApplicationsList().filter(r => r.status === 'PENDING').length);
  approvedLeaveCount = computed(() => this.leaveApplicationsList().filter(r => r.status === 'APPROVED').length);
  rejectedLeaveCount = computed(() => this.leaveApplicationsList().filter(r => r.status === 'REJECTED').length);
  cancelledLeaveCount = computed(() => this.leaveApplicationsList().filter(r => r.status === 'CANCELLED').length);
  pendingCount = computed(() => this.pendingLeaveCount());

  /** IST calendar day (YYYY-MM-DD) of an instant or a date-only value. */
  private istDay(v: any): string {
    if (!v) return '';
    if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}(T00:00:00(\.000)?Z?)?$/.test(v)) return v.slice(0, 10);
    return new Date(new Date(v).getTime() + 330 * 60000).toISOString().slice(0, 10);
  }

  /** #24c: EMERGENCY = applied on the start day (IST); LATE = applied after it starts. */
  leaveUrgency(r: any): 'EMERGENCY' | 'LATE' | null {
    if (!r?.createdAt || !r?.startDate) return null;
    const applied = this.istDay(r.createdAt);
    const start = String(r.startDate).slice(0, 10);
    if (applied === start) return 'EMERGENCY';
    if (applied > start) return 'LATE';
    return null;
  }

  appliedOnCell(r: any): string {
    if (!r?.createdAt) return '<span class="lv-dash">—</span>';
    const d = new Date(r.createdAt);
    const date = d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' });
    const time = d.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'Asia/Kolkata' });
    const u = this.leaveUrgency(r);
    const tag = u === 'EMERGENCY'
      ? '<span class="lv-emerg-chip" title="Applied on the same day the leave starts">Emergency</span>'
      : '';
    return `<div class="lv-applied-cell">
      <span class="lv-applied-date">${date}</span>
      <div class="lv-applied-sub"><span>${time}</span>${tag}</div>
    </div>`;
  }

  /** Status dropdown in the filter row (replaces the KPI cards). */
  get leaveStatusOptions(): SearchableSelectOption[] {
    return [
      { id: 'ALL', name: `All (${this.totalLeaveCount()})` },
      { id: 'PENDING', name: `Pending (${this.pendingLeaveCount()})` },
      { id: 'APPROVED', name: `Approved (${this.approvedLeaveCount()})` },
      { id: 'REJECTED', name: `Rejected (${this.rejectedLeaveCount()})` },
      { id: 'CANCELLED', name: `Cancelled (${this.cancelledLeaveCount()})` },
    ] as any;
  }

  setApprovalFilter(status: 'ALL' | 'PENDING' | 'APPROVED' | 'REJECTED' | 'CANCELLED') {
    this.approvalStatusFilter.set(status);
  }

  clearAllLeaveFilters(): void {
    this.leaveApplicationsSearch.set('');
    this.urgencyFilter.set('ALL');
    this.approvalStatusFilter.set('PENDING');
    this.filterStartDate.set('');
    this.filterEndDate.set('');
    this.filterEmployeeQuery.set('');
    this.filterLeaveTypeId.set('');
    this.leaveStatusFilter.set('');
    this.filterDatePreset.set('ALL');
    this.leaveDatePreset = 'ALL';
  }

  /** Leave date picker (17 Nov 2026): Any time / Today / … / Custom range. */
  leaveDatePreset: DatePreset = 'ALL';
  onLeaveDateRange(r: DateRange) {
    const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    this.filterStartDate.set(r ? ymd(r.from) : '');
    this.filterEndDate.set(r ? ymd(r.to) : '');
  }

  selectedApprovalIds = signal<number[]>([]);
  private approvalGridApi: any;
  /** Tick box column sits first, left of the pinned Employee column. */
  readonly leaveSelectionColumnDef = { pinned: 'left' as const, width: 52, maxWidth: 52, resizable: false, sortable: false, suppressHeaderMenuButton: true, lockPosition: 'left' as const };

  readonly approvalRowSelection = {
    mode: 'multiRow' as const,
    // Every row shows a tick box in the first column; rows that cannot be
    // decided show it greyed out (isRowSelectable below).
    checkboxes: true,
    hideDisabledCheckboxes: false,
    // Only Pending leaves this user may decide can be ticked (12 Nov 2026).
    isRowSelectable: (node: any) => node.data?.status === 'PENDING' && this.canApproveLeaveApplication(node.data),
    headerCheckbox: true,
    // The header checkbox is a page action: with 10 rows on screen it must
    // never silently select pending requests on later pages.
    selectAll: 'currentPage' as const,
    enableClickSelection: false,
  };
  managerRequests = signal<LeaveRequest[]>([]);
  isLoadingManagerRequests = signal<boolean>(true);
  employees = signal<Employee[]>([]);
  isLoadingEmployees = signal<boolean>(false);
  leaveTypes = signal<LeaveType[]>([]);
  /** 1 Dec 2026: unpaid leave (Loss of Pay) needs no balance, so it can always be submitted. */
  selectedTypeIsUnpaid(): boolean {
    const id = Number(this.requestForm?.leaveTypeId);
    const t: any = this.leaveTypes().find((x: any) => Number(x.id) === id);
    return !!t && t.isPaid === false;
  }
  targetEmployeeBalances = signal<LeaveBalance[] | null>(null);
  isLoadingEmployeeBalances = signal<boolean>(false);

  // Keep a refresh or route change from launching the same expensive requests twice.
  private leaveApplicationLoading = false;
  // Which admin dataset is in flight. Keyed by page, so switching from
  // Balances to Leaves mid-load still fetches the requests instead of
  // being dropped by the guard and leaving HR with an empty list.
  private adminDataLoading: 'balances' | 'requests' | null = null;
  private managerDataLoading = false;
  private holidaysLoading = false;
  myLeaveRequestsLoaded = false;
  /** True once my balances have actually been fetched (25 Nov 2026). */
  myBalancesChecked = signal(false);

  // Whether the currently selected leave type allows half-day
  selectedLeaveTypeAllowsHalfDay = computed(() => {
    const id = this.requestForm.leaveTypeId;
    if (!id) return true;
    const isBehalf = this.requestForm.onBehalfOfEmployeeId !== null;
    const balances = isBehalf 
      ? (this.targetEmployeeBalances() || [])
      : this.myBalances();
    const balance = balances.find(b => b.leaveType?.id === Number(id));
    if (balance) {
      return balance.leaveType.allowHalfDay !== false;
    }
    const lt = this.leaveTypes().find(t => t.id === Number(id));
    return lt ? (lt.allowHalfDay !== false) : true;
  });

  getLeaveTypeColor(name: string): string {
    const n = (name || '').toLowerCase();
    if (n.includes('sick')) return '#0ea5e9'; // sky blue
    if (n.includes('casual')) return '#10b981'; // emerald green
    if (n.includes('earned') || n.includes('privilege') || n.includes('annual')) return '#6366f1'; // indigo
    if (n.includes('maternity') || n.includes('paternity')) return '#ec4899'; // pink
    if (n.includes('bereavement')) return '#64748b'; // slate
    if (n.includes('compensatory') || n.includes('comp')) return '#f59e0b'; // amber
    if (n.includes('loss') || n.includes('unpaid') || n.includes('lwp')) return '#ef4444'; // red
    if (n.includes('eid') || n.includes('diwali') || n.includes('holiday') || n.includes('optional')) return '#8b5cf6'; // purple
    return '#3b82f6';
  }

  getLeaveTypeBgColor(name: string): string {
    const n = (name || '').toLowerCase();
    if (n.includes('sick')) return '#f0f9ff';
    if (n.includes('casual')) return '#ecfdf5';
    if (n.includes('earned') || n.includes('privilege') || n.includes('annual')) return '#eef2ff';
    if (n.includes('maternity') || n.includes('paternity')) return '#fdf2f8';
    if (n.includes('bereavement')) return '#f8fafc';
    if (n.includes('compensatory') || n.includes('comp')) return '#fffbeb';
    if (n.includes('loss') || n.includes('unpaid') || n.includes('lwp')) return '#fef2f2';
    if (n.includes('eid') || n.includes('diwali') || n.includes('holiday') || n.includes('optional')) return '#f5f3ff';
    return '#eff6ff';
  }

  getLeaveTypeBorderColor(name: string): string {
    const n = (name || '').toLowerCase();
    if (n.includes('sick')) return '#bae6fd';
    if (n.includes('casual')) return '#a7f3d0';
    if (n.includes('earned') || n.includes('privilege') || n.includes('annual')) return '#c7d2fe';
    if (n.includes('maternity') || n.includes('paternity')) return '#fbcfe8';
    if (n.includes('bereavement')) return '#e2e8f0';
    if (n.includes('compensatory') || n.includes('comp')) return '#fde68a';
    if (n.includes('loss') || n.includes('unpaid') || n.includes('lwp')) return '#fecaca';
    if (n.includes('eid') || n.includes('diwali') || n.includes('holiday') || n.includes('optional')) return '#ddd6fe';
    return '#bfdbfe';
  }

  getAvatarBgColor(str?: string): string {
    if (!str) return '#3b82f6';
    const colors = ['#3b82f6', '#10b981', '#6366f1', '#8b5cf6', '#ec4899', '#f59e0b', '#06b6d4', '#14b8a6'];
    let hash = 0;
    for (let i = 0; i < str.length; i++) {
      hash = str.charCodeAt(i) + ((hash << 5) - hash);
    }
    return colors[Math.abs(hash) % colors.length];
  }

  // Searchable options for "Applying for"
  applyingForOptions = computed<SearchableSelectOption[]>(() => {
    const list: SearchableSelectOption[] = [
      { 
        id: null, 
        name: 'Myself', 
        subtitle: 'Apply for your own account',
        avatarText: 'ME',
        avatarColor: '#2563eb',
        badge: 'Self',
        badgeType: 'info'
      }
    ];
    for (const emp of this.onBehalfEmployees()) {
      const initials = emp.name
        .split(' ')
        .filter((n: string) => n.length > 0)
        .map((n: string) => n[0])
        .slice(0, 2)
        .join('')
        .toUpperCase() || 'U';
      const found = this.employees().find(e => e.id === emp.id);
      list.push({
        id: emp.id,
        name: emp.name,
        subtitle: emp.subtitle,
        avatarUrl: found?.avatarUrl || undefined,
        avatarText: initials,
        avatarColor: this.getAvatarBgColor(emp.name)
      });
    }
    return list;
  });

  // Searchable options for "Leave Type", filtered dynamically by selected employee
  /** #27: the person the form is for is a trainee (T-series) or intern (I-series). */
  formTargetIsTrainee(): boolean {
    const id = this.requestForm.onBehalfOfEmployeeId;
    const e: any = id !== null ? this.employees().find((x: any) => x.id === id) : this.authService.currentUser()?.employee;
    if (!e) return false;
    const code = String(e.employeeCode || '').trim().toUpperCase();
    return String(e.employmentCategory || '').toUpperCase() === 'TRAINEE' || code.startsWith('T') || code.startsWith('I');
  }

  availableLeaveTypeOptions = computed<SearchableSelectOption[]>(() => {
    const targetBalances = this.targetEmployeeBalances();
    const myBals = this.myBalances();
    const allTypes = this.leaveTypes();

    const isBehalf = this.requestForm.onBehalfOfEmployeeId !== null;
    const balances = isBehalf 
      ? (targetBalances || [])
      : myBals;

    // #27 (2 Dec 2026): trainees and interns see only unpaid types (and comp-off).
    const noPaid = this.formTargetIsTrainee();
    // WFH is its own request now (19 Oct 2026), not a leave type to apply for.
    return allTypes.filter(type => !/work\s*from\s*home|wfh|remote/i.test(type.name))
      .filter((type: any) => !noPaid || !type.isPaid || type.isCompOff).map(type => {
      const b = balances.find(bal => bal.leaveType?.id === type.id);
      const allocated = b ? b.allocated : 0;
      const used = b ? b.used : 0;
      const pending = Number((b as any)?.pending) || 0;
      const remaining = allocated - used - pending;

      const initials = type.name
        .replace(/[^a-zA-Z0-9\s]/g, '')
        .split(' ')
        .filter((w: string) => w.length > 0)
        .map((w: string) => w[0])
        .slice(0, 2)
        .join('')
        .toUpperCase() || 'LV';

      const color = this.getLeaveTypeColor(type.name);
      const isOptional = type.name.toLowerCase().includes('(optional)') || type.name.toLowerCase().includes('optional');
      const cleanName = type.name.replace(/\(optional\)/gi, '').trim();

      let tag: string | undefined = undefined;
      let tagClass = 'tag-default';
      if (!type.isPaid) {
        tag = 'Unpaid';
        tagClass = 'tag-amber';
      } else if (isOptional) {
        tag = 'Optional';
        tagClass = 'tag-purple';
      }

      let badge = '';
      let badgeType: 'success' | 'warning' | 'danger' | 'info' | 'neutral' = 'neutral';
      // Unpaid leave does not run out: it is time off without pay, approved
      // like any other request. Its "balance" is not a limit, so it is not
      // shown as one.
      if (!type.isPaid) {
        badge = 'No limit';
        badgeType = 'info';
      } else if (remaining > 0) {
        badge = `${remaining} ${remaining === 1 ? 'day' : 'days'} left`;
        badgeType = 'success';
      } else if (remaining === 0) {
        badge = 'None left · use LOP';
        badgeType = 'danger';
      } else {
        badge = `${Math.abs(remaining)} ${Math.abs(remaining) === 1 ? 'day' : 'days'} over`;
        badgeType = 'danger';
      }

      const subParts: string[] = [];
      subParts.push(type.isPaid ? `${used} used${pending ? ` · ${pending} pending` : ''} / ${allocated} total` : `${used} used this year · deducted from pay`);
      if (type.allowHalfDay !== false) {
        subParts.push('Half-day ok');
      }

      return {
        id: type.id,
        name: cleanName,
        subtitle: subParts.join(' · '),
        tag,
        tagClass,
        badge,
        badgeType,
        avatarText: initials,
        avatarColor: color
      };
    });
  });

  /** 12 Dec 2026: the chosen paid type has nothing left (pending counted): only the Super Admin may go over. */
  selectedTypeExhausted(): { name: string; pending: number } | null {
    const b: any = this.selectedLeaveTypeBalance();
    if (!b?.leaveType?.isPaid || this.requestForm.onBehalfOfEmployeeId !== null) return null;
    const left = (Number(b.allocated) || 0) - (Number(b.used) || 0) - (Number(b.pending) || 0);
    return left <= 0 ? { name: b.leaveType.name, pending: Number(b.pending) || 0 } : null;
  }

  // Computed details of the selected leave type
  selectedLeaveTypeBalance = computed(() => {
    const targetBalances = this.targetEmployeeBalances();
    const myBals = this.myBalances();
    const allTypes = this.leaveTypes();

    const id = Number(this.requestForm.leaveTypeId);
    if (!id) return null;
    const isBehalf = this.requestForm.onBehalfOfEmployeeId !== null;
    const balances = isBehalf 
      ? (targetBalances || [])
      : myBals;
      
    const b = balances.find(bal => bal.leaveType?.id === id);
    if (b) return b;
    
    const type = allTypes.find(t => t.id === id);
    if (type) {
      return {
        leaveType: type,
        allocated: 0,
        used: 0
      };
    }
    return null;
  });

  // Dynamically calculated working days for UI preview
  calculatedWorkingDays(): number | null {
    if (!this.requestForm.startDate || !this.requestForm.endDate) return null;
    if (this.requestForm.endDate < this.requestForm.startDate) return null;
    if (this.requestForm.isHalfDay) return 0.5;
    const start = new Date(this.requestForm.startDate);
    const end = new Date(this.requestForm.endDate);
    const diffTime = Math.abs(end.getTime() - start.getTime());
    // 4 Dec 2026: the applicant's own days off (roster, weekly off, holiday) are not leave.
    const off = this.ensureOffDays().filter((d) => d >= this.requestForm.startDate && d <= this.requestForm.endDate).length;
    return Math.max(0, Math.ceil(diffTime / (1000 * 60 * 60 * 24)) + 1 - off - this.multiDayHalfDeduction());
  }

  /** Off days for the person and dates in the form, loaded once per change. */
  private offDaysKey = '';
  private offDays: string[] = [];
  ensureOffDays(): string[] {
    const f = this.requestForm;
    if (!f.startDate || !f.endDate || f.endDate < f.startDate) return [];
    const key = `${f.onBehalfOfEmployeeId ?? 'me'}|${f.startDate}|${f.endDate}`;
    if (key !== this.offDaysKey) {
      this.offDaysKey = key;
      this.offDays = [];
      const params: any = { start: f.startDate, end: f.endDate };
      if (f.onBehalfOfEmployeeId != null) params.employeeId = f.onBehalfOfEmployeeId;
      this.http.get<{ offDays: string[] }>(`${environment.apiUrl}/leaves/off-days`, { params }).subscribe({
        next: (r) => {
          if (this.offDaysKey !== key) return;
          this.offDays = r?.offDays || [];
          // A half picked on a day that turns out to be off is dropped.
          const next = { ...this.requestForm.dayParts };
          for (const d of this.offDays) delete next[d];
          this.requestForm.dayParts = next;
        },
        error: () => {},
      });
    }
    return this.offDays;
  }

  /** Halves taken off a multi-day request: ½ for an afternoon start, ½ for a lunch end. */
  multiDayHalfDeduction(): number {
    const f = this.requestForm;
    if (f.isHalfDay || !f.startDate || !f.endDate || f.startDate === f.endDate) return 0;
    return (f.startHalf === 'PM' ? 0.5 : 0) + (f.endHalf === 'AM' ? 0.5 : 0) + 0.5 * this.halfDayCount();
  }

  showDayParts = false;
  /** Dates (YYYY-MM-DD) from start to end of the form. */
  leaveDaysInRange(): string[] {
    const f = this.requestForm, out: string[] = [];
    if (!f.startDate || !f.endDate || f.endDate < f.startDate) return out;
    for (let d = new Date(f.startDate + 'T00:00:00Z'); d.toISOString().slice(0, 10) <= f.endDate && out.length < 370; d.setUTCDate(d.getUTCDate() + 1)) {
      out.push(d.toISOString().slice(0, 10));
    }
    const off = new Set(this.ensureOffDays());
    return out.filter((d) => !off.has(d));
  }
  /** Half days picked inside the current range. */
  halfDayCount(): number {
    const f = this.requestForm;
    if (!f.startDate || !f.endDate || f.startDate === f.endDate) return 0;
    return Object.keys(f.dayParts || {}).filter((k) => k >= f.startDate && k <= f.endDate).length;
  }
  setDayPart(day: string, v: string) {
    const next = { ...this.requestForm.dayParts };
    if (v === 'AM' || v === 'PM') next[day] = v; else delete next[day];
    this.requestForm.dayParts = next;
  }
  private dayPartsForSubmit(): Record<string, 'AM' | 'PM'> | null {
    const f = this.requestForm;
    if (f.isHalfDay || f.startDate === f.endDate) return null;
    const out: Record<string, 'AM' | 'PM'> = {};
    for (const [k, v] of Object.entries(f.dayParts || {})) if (k >= f.startDate && k <= f.endDate) out[k] = v;
    return Object.keys(out).length ? out : null;
  }

  // Assignment Form State
  assignToAll = signal<boolean>(false);
  selectedEmployeeId = signal<string>('');
  selectedLeaveTypeId = signal<string>('');
  allocatedDays = signal<number>(0);
  assignYear = signal<number>(new Date().getFullYear());
  isAssigning = signal<boolean>(false);

  // Searchable options for Assign Leave Balance
  employeeAssignOptions = computed<SearchableSelectOption[]>(() => {
    // #37 (20 Nov 2026): active people only.
    return this.employees().filter((e: any) => !e.isCompanyAccount && e.offboardingStatus !== 'SEPARATED' && (e.user?.status ?? e.status ?? 'ACTIVE') !== 'SUSPENDED' && e.isActive !== false).map(emp => {
      const code = emp.employeeCode ? `#${emp.employeeCode}` : '';
      const des = emp.designation?.name || '';
      const dept = emp.department?.name ? ` · ${emp.department.name}` : '';
      const initials = `${emp.firstName?.[0] || ''}${emp.lastName?.[0] || ''}`.toUpperCase() || 'EMP';
      return {
        id: emp.id.toString(),
        name: `${emp.firstName} ${emp.lastName}`.trim(),
        // 19 Nov 2026: show the login email instead of code + designation · department.
        subtitle: (emp as any).user?.email || emp.email || `${des}${dept}`.trim(),
        tag: undefined,
        avatarUrl: emp.avatarUrl || undefined,
        avatarText: initials,
        avatarColor: this.getAvatarBgColor(emp.firstName)
      };
    });
  });

  leaveTypeAssignOptions = computed<SearchableSelectOption[]>(() => {
    return this.leaveTypes().map(type => {
      const initials = type.name
        .replace(/[^a-zA-Z0-9\s]/g, '')
        .split(' ')
        .filter((w: string) => w.length > 0)
        .map((w: string) => w[0])
        .slice(0, 2)
        .join('')
        .toUpperCase() || 'LV';
      return {
        id: type.id.toString(),
        name: type.name,
        subtitle: `Default: ${type.defaultDays} days${type.allowHalfDay !== false ? ' · Half-day ok' : ''}`,
        badge: `${type.defaultDays}d default`,
        badgeType: 'info',
        avatarText: initials,
        avatarColor: this.getLeaveTypeColor(type.name)
      };
    });
  });

  // Selected employee profile data for Assign Balance
  selectedAssignEmployee = computed(() => {
    const id = Number(this.selectedEmployeeId());
    if (!id) return null;
    return this.employees().find(e => e.id === id) || null;
  });

  // Current year balances of the selected employee
  selectedEmployeeCurrentBalances = computed(() => {
    const id = Number(this.selectedEmployeeId());
    if (!id) return [];
    const yr = Number(this.assignYear()) || new Date().getFullYear();
    return (this.allBalances() || []).filter((b: any) => b.employeeId === id && b.year === yr);
  });

  // Request Leave Form
  isRequestModalOpen = signal<boolean>(false);
  isSubmittingRequest = signal<boolean>(false);
  editMode = signal<boolean>(false);
  selectedRequestId = signal<number | null>(null);
  showFormErrors = signal<boolean>(false);
  selectedFile: File | null = null;
  requestForm = {
    leaveTypeId: '',
    startDate: '',
    endDate: '',
    reason: '',
    attachmentUrl: '',
    isHalfDay: false,
    halfDayPeriod: 'AM',
    /** 4 Dec 2026: multi-day halves — 'PM' = first day from afternoon, 'AM' = last day till lunch. */
    startHalf: '' as '' | 'PM',
    endHalf: '' as '' | 'AM',
    /** Each day of a multi-day leave: { 'YYYY-MM-DD': 'AM' | 'PM' }; missing = full day. */
    dayParts: {} as Record<string, 'AM' | 'PM'>,
    /** §Att9: whose leave this is. Null — the default — means the applicant's own. */
    onBehalfOfEmployeeId: null as number | null,
  };

  /**
   * §Att9. Null until the server has answered: the option must not flicker
   * into view, and an administrator must not be told they cannot do something
   * while the check is still running.
   */
  canActOnBehalf = computed(() => this.isAdmin());
  onBehalfEmployees = signal<{ id: number; name: string; subtitle?: string }[]>([]);

  // Regularization State
  myRegularizations = signal<any[]>([]);
  allRegularizations = signal<any[]>([]);
  regularizationStatusFilter = signal<'ALL' | 'PENDING' | 'APPROVED' | 'REJECTED'>('ALL');
  regularizationSearch = signal<string>('');
  isLoadingRegularizations = signal<boolean>(false);

  pendingRegularizations = computed(() => {
    return this.allRegularizations().filter(r => (r.status || 'PENDING').toUpperCase() === 'PENDING');
  });

  approvedRegularizations = computed(() => {
    return this.allRegularizations().filter(r => (r.status || '').toUpperCase() === 'APPROVED');
  });

  rejectedRegularizations = computed(() => {
    return this.allRegularizations().filter(r => (r.status || '').toUpperCase() === 'REJECTED');
  });

  filteredPendingRegularizations = computed(() => {
    let list = this.allRegularizations();
    const sf = this.regularizationStatusFilter();
    if (sf !== 'ALL') {
      list = list.filter((r) => (r.status || 'PENDING').toUpperCase() === sf);
    }
    const q = this.regularizationSearch().trim().toLowerCase();
    if (!q) return list;
    return list.filter((r) => {
      const emp = r.employee;
      const name = `${emp?.firstName ?? ''} ${emp?.lastName ?? ''}`.toLowerCase();
      const code = (emp?.employeeCode ?? '').toLowerCase();
      const dept = (emp?.department?.name ?? '').toLowerCase();
      const des = (emp?.designation?.name ?? '').toLowerCase();
      const reason = (r.reason ?? '').toLowerCase();
      const status = (r.status ?? 'pending').toLowerCase();
      const rawDate = (r.date ?? '').toLowerCase();
      const formattedDate = (this.datePipe.transform(r.date, 'dd MMM yyyy') || '').toLowerCase();
      const dayOfWeek = (this.datePipe.transform(r.date, 'EEEE') || '').toLowerCase();
      const clockIn = (this.datePipe.transform(r.proposedClockIn, 'shortTime') || '').toLowerCase();
      const clockOut = (this.datePipe.transform(r.proposedClockOut, 'shortTime') || '').toLowerCase();
      const duration = this.getRegularizationDuration(r).toLowerCase();

      return name.includes(q) || code.includes(q) || dept.includes(q) || des.includes(q) ||
             reason.includes(q) || status.includes(q) || rawDate.includes(q) || formattedDate.includes(q) ||
             dayOfWeek.includes(q) || clockIn.includes(q) || clockOut.includes(q) || duration.includes(q);
    });
  });

  uniquePendingRegularizationEmployeesCount = computed(() => {
    const list = this.pendingRegularizations();
    const ids = new Set<number>();
    for (const item of list) {
      if (item.employeeId) ids.add(item.employeeId);
      else if (item.employee?.id) ids.add(item.employee.id);
    }
    return ids.size;
  });

  /** Status dropdown and bulk select for Pending Regularizations (12 Nov 2026). */
  get regStatusOptions(): SearchableSelectOption[] {
    return [
      { id: 'ALL', name: `All (${this.pendingRegularizations().length + this.approvedRegularizations().length + this.rejectedRegularizations().length})` },
      { id: 'PENDING', name: `Pending (${this.pendingRegularizations().length})` },
      { id: 'APPROVED', name: `Approved (${this.approvedRegularizations().length})` },
      { id: 'REJECTED', name: `Rejected (${this.rejectedRegularizations().length})` },
    ] as any;
  }
  regGridApi: any;
  selectedRegIds = signal<number[]>([]);
  bulkRejectRegIds = signal<number[]>([]);
  readonly regRowSelection = {
    mode: 'multiRow' as const,
    checkboxes: true,
    hideDisabledCheckboxes: false,
    headerCheckbox: true,
    selectAll: 'currentPage' as const,
    enableClickSelection: false,
    isRowSelectable: (node: any) => String(node.data?.status || 'PENDING').toUpperCase() === 'PENDING',
  };
  onRegSelectionChanged(event: any): void {
    this.selectedRegIds.set(event.api.getSelectedRows()
      .filter((r: any) => String(r.status || 'PENDING').toUpperCase() === 'PENDING').map((r: any) => r.id));
  }
  clearRegSelection(): void { this.regGridApi?.deselectAll(); this.selectedRegIds.set([]); }
  async approveSelectedRegs(): Promise<void> {
    const ids = this.selectedRegIds();
    if (!ids.length || !confirm(`Approve ${ids.length} regularization${ids.length === 1 ? '' : 's'}?`)) return;
    await this.resolveRegsInBulk(ids, 'APPROVED');
  }
  rejectSelectedRegs(): void {
    const ids = this.selectedRegIds();
    if (!ids.length) return;
    this.bulkRejectRegIds.set(ids);
    this.rejectingRegularizationId.set(ids[0]);
    this.rejectingRegularizationData.set(null);
    this.rejectingRegularizationReason.set('');
    this.isRejectRegularizationModalOpen.set(true);
  }
  private async resolveRegsInBulk(ids: number[], status: 'APPROVED' | 'REJECTED', reason?: string): Promise<void> {
    // One at a time, as for leave: each approval rewrites attendance.
    let ok = 0;
    for (const id of ids) {
      try { await firstValueFrom(this.attendanceService.resolveRegularization(id, status, reason)); ok++; } catch { /* keep going */ }
    }
    this.clearRegSelection();
    this.loadPendingRegularizations();
    const label = status === 'APPROVED' ? 'approved' : 'rejected';
    if (ok === ids.length) this.toast.success(`${ok} regularization${ok === 1 ? '' : 's'} ${label}`);
    else this.toast.error(`${ok} of ${ids.length} regularizations ${label}. Refresh and try the rest again.`);
  }

  setRegularizationStatusFilter(filter: 'ALL' | 'PENDING' | 'APPROVED' | 'REJECTED') {
    this.regularizationStatusFilter.set(filter);
  }

  // Regularization Detail & Reject Modals
  isRegularizationDetailOpen = signal<boolean>(false);
  selectedRegularization = signal<any>(null);
  isRejectRegularizationModalOpen = signal<boolean>(false);
  rejectingRegularizationId = signal<number | null>(null);
  rejectingRegularizationData = signal<any>(null);
  rejectingRegularizationReason = signal<string>('');

  isRegularizationModalOpen = signal<boolean>(false);
  /** One or more days, each with its own times, and one reason for all. */
  regularizationForm: {
    days: { date: string; proposedClockIn: string; proposedClockOut: string }[];
    reason: string;
    proofFile: File | null;
  } = { days: [{ date: '', proposedClockIn: '', proposedClockOut: '' }], reason: '', proofFile: null };

  // Reject Modal
  isRejectModalOpen = signal<boolean>(false);
  rejectReason = signal<string>('');
  rejectingRequestId = signal<number | null>(null);
  rejectingRequestIds = signal<number[]>([]);

  // Rejection Reason Modal
  isRejectionReasonModalOpen = signal<boolean>(false);
  currentRejectionReason = signal<string>('');

  // Team Timeline State
  timelineStartDate = signal<string>(new Date(new Date().getFullYear(), new Date().getMonth(), 1).toISOString().split('T')[0]);
  timelineEndDate = signal<string>(new Date(new Date().getFullYear(), new Date().getMonth() + 1, 0).toISOString().split('T')[0]);
  timelineEmployees = signal<any[]>([]);
  teamTimelineData = signal<any[]>([]);
  timelineEmployeeQuery = signal('');
  timelineDepartmentFilter = signal('');

  timelineVisibleEmployees = computed(() => {
    const query = this.timelineEmployeeQuery().trim().toLowerCase();
    const department = this.timelineDepartmentFilter();
    return this.timelineEmployees().filter((employee) => {
      const name = `${employee.firstName ?? ''} ${employee.lastName ?? ''}`.toLowerCase();
      const id = String(employee.id ?? '');
      return (!query || name.includes(query) || id.includes(query))
        && (!department || employee.department?.name === department);
    }).filter((employee) => {
      // Status (13 Nov 2026): people with at least one such day in the range.
      const want = this.timelineStatusFilter();
      if (!want) return true;
      return this.timelineDays().some(day => this.getTimelineStatus(employee, day.date)?.type === want);
    });
  });

  /** Team Timeline dropdowns (13 Nov 2026). */
  timelineStatusFilter = signal('');
  readonly timelineStatusOptions = [
    { id: 'absent', name: 'Has an absence' },
    { id: 'late', name: 'Was late' },
    { id: 'half-day', name: 'Has a half day' },
    { id: 'leave', name: 'Was on leave' },
  ];
  timelineDepartmentOptions = computed(() => {
    const names = new Set<string>();
    for (const e of this.timelineEmployees()) if (e.department?.name) names.add(e.department.name);
    return Array.from(names).sort().map(n => ({ id: n, name: n }));
  });
  clearTimelineFilters(): void {
    this.timelineEmployeeQuery.set('');
    this.timelineDepartmentFilter.set('');
    this.timelineStatusFilter.set('');
  }

  // Holiday Tab Signals & State
  selectedHolidayYear = signal<number>(new Date().getFullYear());
  holidayViewMode = signal<'cards' | 'calendar'>('cards');
  holidayCalendarDate = signal(new Date());
  holidayFilterDrawerOpen = signal(false);
  holidayQuery = signal('');
  holidayStatusFilter = signal('');
  holidayStartDate = signal('');
  holidayEndDate = signal('');
  readonly holidayFilterGroups = [{
    key: 'status',
    label: 'Holiday timing',
    placeholder: 'Upcoming and past',
    options: [
      { value: 'upcoming', label: 'Upcoming' },
      { value: 'today', label: 'Today' },
      { value: 'past', label: 'Past' },
    ],
  }];
  /** Holiday timing dropdown in the filter row (13 Nov 2026): same values as the drawer. */
  readonly holidayTimingOptions = [
    { id: 'upcoming', name: 'Upcoming' },
    { id: 'today', name: 'Today' },
    { id: 'past', name: 'Past' },
  ];
  get holidayFilterValues(): Record<string, string> {
    return { status: this.holidayStatusFilter() };
  }
  /** Show field errors under the inputs once Save is pressed (13 Nov 2026). */
  holidayTried = signal(false);
  submitHolidayForm(): void {
    this.holidayTried.set(true);
    if (!String(this.holidayForm.name || '').trim() || !this.holidayForm.date) return;
    this.holidayTried.set(false);
    this.saveHoliday();
  }
  isHolidayModalOpen = signal<boolean>(false);
  isSavingHoliday = signal<boolean>(false);
  holidayForm = {
    id: 0,
    name: '',
    date: '',
    isOptional: false, // #28 (19 Nov 2026)
  };

  filteredHolidays = computed(() => {
    const year = Number(this.selectedHolidayYear());
    const query = this.holidayQuery().trim().toLowerCase();
    const list = this.holidays()
      .filter(h => {
        const date = String(h.date).slice(0, 10);
        const inRange = this.holidayStartDate() || this.holidayEndDate()
          ? (!this.holidayStartDate() || date >= this.holidayStartDate())
            && (!this.holidayEndDate() || date <= this.holidayEndDate())
          : new Date(h.date).getFullYear() === year;
        const status = this.holidayStatusFilter();
        const timingMatches = !status || this.getHolidayStatus(h.date).class === `status-${status}`;
        return inRange && timingMatches && (!query || h.name.toLowerCase().includes(query));
      })
      .sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());

    const seen = new Set<string>();
    return list.filter(h => {
      const dStr = new Date(h.date).toISOString().split('T')[0];
      const key = `${h.name.toLowerCase().trim()}_${dStr}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  });

  upcomingHolidaysCount = computed(() => {
    const today = new Date();
    today.setHours(0,0,0,0);
    return this.filteredHolidays().filter(h => new Date(h.date) >= today).length;
  });

  pastHolidaysCount = computed(() => {
    const today = new Date();
    today.setHours(0,0,0,0);
    return this.filteredHolidays().filter(h => new Date(h.date) < today).length;
  });

  nextUpcomingHoliday = computed(() => {
    const today = new Date();
    today.setHours(0,0,0,0);
    const upcoming = this.filteredHolidays().filter(h => new Date(h.date) >= today);
    if (upcoming.length === 0) return null;
    const next = upcoming[0];
    const diffTime = new Date(next.date).getTime() - today.getTime();
    const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));
    return {
      ...next,
      daysLeft: diffDays
    };
  });

  holidayCalendarDays = computed(() => {
    const date = this.holidayCalendarDate();
    const year = date.getFullYear();
    const month = date.getMonth();
    const firstDay = new Date(year, month, 1);
    const lastDay = new Date(year, month + 1, 0);

    const today = new Date();
    today.setHours(0,0,0,0);
    
    const days: any[] = [];
    for (let i = 0; i < firstDay.getDay(); i++) {
      days.push({ empty: true });
    }
    const allHolidays = this.holidays();
    for (let i = 1; i <= lastDay.getDate(); i++) {
      const cellDate = new Date(year, month, i);
      cellDate.setHours(0,0,0,0);
      const isWeekend = this.isOffDay(cellDate);
      const isToday = cellDate.getTime() === today.getTime();

      const isHoliday = allHolidays.find(h => {
        const hd = new Date(h.date);
        return hd.getFullYear() === year && hd.getMonth() === month && hd.getDate() === i;
      });
      days.push({
        dayNumber: i,
        holiday: isHoliday,
        isWeekend,
        isToday
      });
    }
    return days;
  });

  holidayCurrentMonthName = computed(() => {
    return this.holidayCalendarDate().toLocaleString('default', { month: 'long', year: 'numeric' });
  });

  todayFullDate = computed(() => {
    return new Date().toLocaleDateString('en-US', {
      weekday: 'long',
      year: 'numeric',
      month: 'short',
      day: 'numeric'
    });
  });

  isCurrentHolidayMonth = computed(() => {
    const today = new Date();
    const current = this.holidayCalendarDate();
    return today.getFullYear() === current.getFullYear() && today.getMonth() === current.getMonth();
  });

  jumpToCurrentHolidayMonth() {
    this.holidayCalendarDate.set(new Date());
  }

  prevHolidayMonth() {
    const current = this.holidayCalendarDate();
    this.holidayCalendarDate.set(new Date(current.getFullYear(), current.getMonth() - 1, 1));
  }

  nextHolidayMonth() {
    const current = this.holidayCalendarDate();
    this.holidayCalendarDate.set(new Date(current.getFullYear(), current.getMonth() + 1, 1));
  }

  loadShifts() {
    this.shiftsService.getShifts().subscribe({
      next: (res) => this.allShifts.set(res)
    });
  }

  saveShift() {
    if (this.shiftEditMode() === 'edit' && this.editingShiftId()) {
      this.shiftsService.updateShift(this.editingShiftId()!, this.shiftForm).subscribe({
        next: () => {
          this.toast.success('Shift updated successfully');
          this.closeShiftDrawer();
          this.loadShifts();
        },
        error: (err) => this.toast.error(err.error?.message || 'Failed to update shift')
      });
    } else {
      this.shiftsService.createShift(this.shiftForm).subscribe({
        next: () => {
          this.toast.success('Shift created successfully');
          this.closeShiftDrawer();
          this.loadShifts();
        },
        error: (err) => this.toast.error(err.error?.message || 'Failed to create shift')
      });
    }
  }

  deleteShift(id: number) {
    if (confirm('Are you sure you want to delete this shift?')) {
      this.shiftsService.deleteShift(id).subscribe({
        next: () => {
          this.toast.success('Shift deleted');
          this.loadShifts();
        },
        error: (err) => this.toast.error(err.error?.message || 'Failed to delete shift')
      });
    }
  }

  openEditShift(shift: any) {
    this.shiftEditMode.set('edit');
    this.editingShiftId.set(shift.id);
    this.shiftForm = {
      ...this.blankShift(),
      ...shift,
      // Stored as a comma-separated string; the checkboxes want an array.
      workingDays: shift.workingDays ? String(shift.workingDays).split(',') : [...this.WEEK_DAYS],
    };
    this.isCreateShiftModalOpen.set(true);
  }

  openCreateShift() {
    this.shiftEditMode.set('create');
    this.editingShiftId.set(null);
    this.shiftForm = { ...this.blankShift() };
    this.isCreateShiftModalOpen.set(true);
  }

  closeShiftDrawer() {
    this.isCreateShiftModalOpen.set(false);
    this.shiftEditMode.set('create');
    this.editingShiftId.set(null);
    this.shiftForm = { ...this.blankShift() };
  }

  // --- Grid and Calendar Logic ---

  // ── 3 Dec 2026 (#4): single day or multiple days ──
  dayMode: 'single' | 'multi' = 'single';
  setDayMode(m: 'single' | 'multi') {
    this.dayMode = m;
    if (m === 'single') { this.requestForm.endDate = this.requestForm.startDate; this.requestForm.startHalf = ''; this.requestForm.endHalf = ''; this.requestForm.dayParts = {}; }
    else { this.requestForm.isHalfDay = false; }
  }
  onSingleDate(v: string) { this.requestForm.startDate = v; this.requestForm.endDate = v; }
  /** Leave Type list still loading (own balances or the chosen person's). */
  leaveTypesLoading(): boolean {
    return this.requestForm.onBehalfOfEmployeeId !== null ? this.isLoadingEmployeeBalances() : !this.myBalancesChecked();
  }

  openRequestModal(request?: LeaveRequest) {
    // The form can open from the Dashboard ("Apply Leave") before the leave tab
    // ever loaded my balances — load them now instead of saying "none" (25 Nov 2026).
    if (!this.myBalancesChecked()) {
      this.leavesService.getMyBalances().subscribe({
        next: (b: any) => { this.myBalances.set(b || []); this.myBalancesChecked.set(true); },
        error: () => this.myBalancesChecked.set(true),
      });
    }
    this.targetEmployeeBalances.set(null);
    this.isLoadingEmployeeBalances.set(false);
    if (request) {
      this.editMode.set(true);
      this.selectedRequestId.set(request.id);
      this.requestForm = {
        leaveTypeId: request.leaveTypeId.toString(),
        startDate: new Date(request.startDate).toISOString().split('T')[0],
        endDate: new Date(request.endDate).toISOString().split('T')[0],
        reason: request.reason || '',
        attachmentUrl: request.attachmentUrl || '',
        isHalfDay: !!request.isHalfDay,
        halfDayPeriod: request.halfDayPeriod || 'AM',
        startHalf: request.startHalf === 'PM' ? 'PM' : '',
        endHalf: request.endHalf === 'AM' ? 'AM' : '',
        dayParts: { ...((request as any).dayParts || {}) },
        // Editing an existing request never changes whose it is.
        onBehalfOfEmployeeId: null,
      };
      this.dayMode = this.requestForm.startDate === this.requestForm.endDate ? 'single' : 'multi';
    } else {
      this.dayMode = 'single';
      this.editMode.set(false);
      this.selectedRequestId.set(null);
      this.requestForm = { leaveTypeId: '', startDate: '', endDate: '', reason: '', attachmentUrl: '', isHalfDay: false, halfDayPeriod: 'AM', startHalf: '', endHalf: '', dayParts: {}, onBehalfOfEmployeeId: null };
    }
    this.isRequestModalOpen.set(true);
  }

  stepLeaveCalendarMonth(step: number): void {
    const month = this.leaveCalendarMonth();
    this.leaveCalendarMonth.set(new Date(month.getFullYear(), month.getMonth() + step, 1));
  }

  onApplyingForChange(empId: any) {
    const id = (empId === null || empId === undefined || empId === 'null' || empId === '') ? null : Number(empId);
    this.requestForm.onBehalfOfEmployeeId = id;
    this.requestForm.leaveTypeId = ''; // Reset leave type when employee changes

    if (id === null) {
      this.targetEmployeeBalances.set(null);
      this.isLoadingEmployeeBalances.set(false);
    } else {
      this.isLoadingEmployeeBalances.set(true);
      this.leavesService.getAllBalances(undefined, id).subscribe({
        next: (res: any[]) => {
          this.targetEmployeeBalances.set(res ?? []);
          this.isLoadingEmployeeBalances.set(false);
        },
        error: () => {
          this.targetEmployeeBalances.set([]);
          this.isLoadingEmployeeBalances.set(false);
        }
      });
    }
  }

  onLeaveTypeSelected(typeId: any) {
    this.requestForm.leaveTypeId = (typeId !== null && typeId !== undefined && typeId !== '') ? String(typeId) : '';
    this.onLeaveTypeChange();
  }

  onLeaveTypeChange() {
    if (!this.selectedLeaveTypeAllowsHalfDay()) {
      this.requestForm.isHalfDay = false;
      this.requestForm.startHalf = '';
      this.requestForm.endHalf = '';
      this.requestForm.dayParts = {};
    }
  }

  closeRequestModal() {
    this.isRequestModalOpen.set(false);
    this.showFormErrors.set(false);
    this.editMode.set(false);
    this.selectedRequestId.set(null);
    this.selectedFile = null;
    this.targetEmployeeBalances.set(null);
    this.isLoadingEmployeeBalances.set(false);
    this.requestForm = { leaveTypeId: '', startDate: '', endDate: '', reason: '', attachmentUrl: '', isHalfDay: false, halfDayPeriod: 'AM', startHalf: '', endHalf: '', dayParts: {}, onBehalfOfEmployeeId: null };
  }

  onFileSelected(event: any) {
    const file = event.target.files[0];
    if (file) {
      this.selectedFile = file;
    }
  }

  isDragOver = signal<boolean>(false);

  onDragOver(event: DragEvent) {
    event.preventDefault();
    event.stopPropagation();
    this.isDragOver.set(true);
  }

  onDragLeave(event: DragEvent) {
    event.preventDefault();
    event.stopPropagation();
    this.isDragOver.set(false);
  }

  onDrop(event: DragEvent) {
    event.preventDefault();
    event.stopPropagation();
    this.isDragOver.set(false);
    const files = event.dataTransfer?.files;
    if (files && files.length > 0) {
      this.selectedFile = files[0];
    }
  }

  editLeaveRequest(request: LeaveRequest) {
    this.openRequestModal(request);
  }

  viewAttachment(url: string) {
    if (url) {
      window.open(url, '_blank');
    }
  }

  cancelLeaveRequest(id: number) {
    if (confirm('Are you sure you want to cancel this leave request?')) {
      this.leavesService.cancelRequest(id).subscribe({
        next: () => {
          this.toast.success('Leave request cancelled');
          this.loadData();
        },
        error: (err) => this.toast.error('Failed to cancel request')
      });
    }
  }

  // Regularization Methods
  @HostListener('window:view-punches', ['$event'])
  onViewPunches(event: Event) {
    const dateStr = (event as CustomEvent).detail; // This is the date string
    // Find the corresponding day from monthlyGrid or generate a dummy day to pass to openDayDetailsModal
    const targetDay = this.monthlyGrid().find(d => this.getBackendDateString(d.date) === dateStr);
    if (targetDay) {
      this.openDayDetailsModal(targetDay);
    } else {
      // Fallback if not in grid
      const d = new Date(dateStr);
      this.openDayDetailsModal({
        date: d,
        dayNumber: d.getDate(),
        weekdayStr: d.toLocaleDateString('en-US', { weekday: 'short' }),
        status: 'Present',
        isFuture: false
      } as any);
    }
  }

  @HostListener('window:regularize-attendance', ['$event'])
  onRegularizeAttendance(event: Event) {
    this.openRegularizationModal((event as CustomEvent).detail);
  }

  @HostListener('window:resolve-reg', ['$event'])
  onResolveReg(event: Event) {
    const detail = (event as CustomEvent).detail;
    this.resolveRegularization(detail.id, detail.status);
  }

  /** Pending regularizations for the employee's own attendance strip, keyed by YYYY-MM-DD. */
  pendingRegularizationByDate = computed(() => {
    const map = new Map<string, any>();
    for (const r of (this.myRegularizations() || []) as any[]) {
      if (String(r?.status || '').toUpperCase() !== 'PENDING') continue;
      const key = typeof r?.date === 'string' ? r.date.slice(0, 10) : '';
      if (key && !map.has(key)) map.set(key, r);
    }
    return map;
  });

  pendingRegForDay(day: DayStatus | null | undefined): any | null {
    if (!day?.date) return null;
    const d = new Date(day.date);
    if (isNaN(d.getTime())) return null;
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    return this.pendingRegularizationByDate().get(key) || null;
  }

  dayTooltipWithReg(day: DayStatus): string {
    const base = day.tooltip || day.status || '';
    const reg = this.pendingRegForDay(day);
    if (!reg) return base;
    const inStr = reg.proposedClockIn ? (this.datePipe.transform(reg.proposedClockIn, 'shortTime') || '') : '';
    const outStr = reg.proposedClockOut ? (this.datePipe.transform(reg.proposedClockOut, 'shortTime') || '') : '';
    const range = inStr || outStr ? ` (${inStr || '—'} → ${outStr || '—'})` : '';
    return base ? `${base} · Regularization applied (Pending)${range}` : `Regularization applied (Pending)${range}`;
  }

  private shiftsFetchInFlight = false;
  private ensureShiftsLoaded() {
    if (this.allShifts().length || this.shiftsFetchInFlight) return;
    this.shiftsFetchInFlight = true;
    this.shiftsService.getShifts().subscribe({
      next: (res) => {
        this.allShifts.set(res || []);
        this.shiftsFetchInFlight = false;
        this.regGridApi?.refreshCells({ columns: ['proposedTiming'], force: true });
      },
      error: () => {
        this.shiftsFetchInFlight = false;
      },
    });
  }

  formatShiftTime12h(hhmm?: string | null): string {
    if (!hhmm || !hhmm.includes(':')) return hhmm || '';
    const [hRaw, mRaw] = hhmm.split(':').map(Number);
    if (!Number.isFinite(hRaw) || !Number.isFinite(mRaw)) return hhmm;
    const ampm = hRaw >= 12 ? 'PM' : 'AM';
    const h = hRaw % 12 || 12;
    return `${h}:${String(mRaw).padStart(2, '0')} ${ampm}`;
  }

  private parseMinutesOfDay(val?: string | null): number | null {
    if (!val) return null;
    const s = String(val).trim();
    const hm = /^(\d{1,2}):(\d{2})/.exec(s);
    if (hm) {
      const h = Number(hm[1]);
      const m = Number(hm[2]);
      if (h >= 0 && h < 24 && m >= 0 && m < 60) return h * 60 + m;
    }
    const d = new Date(s);
    if (isNaN(d.getTime())) return null;
    // Convert instant to IST (UTC+5:30) wall-clock minutes
    const istMs = d.getTime() + 330 * 60000;
    const ist = new Date(istMs);
    return ist.getUTCHours() * 60 + ist.getUTCMinutes();
  }

  detectShiftFromTimes(inVal?: string | null, outVal?: string | null): Shift | null {
    const shifts = this.allShifts();
    if (!shifts.length) return null;
    const inMins = this.parseMinutesOfDay(inVal);
    const outMins = this.parseMinutesOfDay(outVal);
    if (inMins === null && outMins === null) return null;

    const circDiff = (a: number, b: number) => {
      const diff = Math.abs(a - b);
      return Math.min(diff, 1440 - diff);
    };

    const isInputOvernight = inMins !== null && outMins !== null && outMins < inMins;
    let bestShift: Shift | null = null;
    let bestScore = Infinity;

    for (const sh of shifts) {
      const sStart = this.parseMinutesOfDay(sh.startTime);
      const sEnd = this.parseMinutesOfDay(sh.endTime);
      if (sStart === null || sEnd === null) continue;

      const startDiff = inMins !== null ? circDiff(inMins, sStart) : 0;
      const endDiff = outMins !== null ? circDiff(outMins, sEnd) : 0;

      if (inMins !== null && outMins !== null) {
        const isShiftOvernight = sEnd < sStart;
        // Strongly prefer matching overnight vs daytime orientation
        if (isInputOvernight !== isShiftOvernight && startDiff > 120) continue;
        if (startDiff > 210 || endDiff > 240) continue;
        const score = startDiff + endDiff + (isInputOvernight === isShiftOvernight ? 0 : 120);
        if (score < bestScore) {
          bestScore = score;
          bestShift = sh;
        }
      } else if (inMins !== null) {
        if (startDiff > 150) continue;
        if (startDiff < bestScore) {
          bestScore = startDiff;
          bestShift = sh;
        }
      } else if (outMins !== null) {
        if (endDiff > 150) continue;
        if (endDiff < bestScore) {
          bestScore = endDiff;
          bestShift = sh;
        }
      }
    }
    return bestShift;
  }

  detectShiftForDay(d: { proposedClockIn?: string; proposedClockOut?: string }): Shift | null {
    return this.detectShiftFromTimes(d?.proposedClockIn, d?.proposedClockOut);
  }

  detectShiftForRecord(reg: any): Shift | null {
    if (!reg) return null;
    return this.detectShiftFromTimes(reg.proposedClockIn, reg.proposedClockOut);
  }

  openRegularizationModal(dateStr?: string) {
    this.ensureShiftsLoaded();
    if (!this.myShift()) {
      this.shiftsService.getMyShift().subscribe({
        next: (res) => this.myShift.set(res),
        error: () => {},
      });
    }
    this.regularizationForm = {
      days: [{ date: dateStr || '', proposedClockIn: '', proposedClockOut: '' }],
      reason: '',
      proofFile: null,
    };
    this.showFormErrors.set(false);
    this.isRegularizationModalOpen.set(true);
  }

  closeRegularizationModal() {
    this.isRegularizationModalOpen.set(false);
  }

  addRegularizationDay() {
    if (this.regularizationForm.days.length >= 31) return;
    const last = this.regularizationForm.days[this.regularizationForm.days.length - 1];
    // Same hours as the day above: several missed days are usually one shift.
    this.regularizationForm.days.push({ date: '', proposedClockIn: last?.proposedClockIn ?? '', proposedClockOut: last?.proposedClockOut ?? '' });
  }

  removeRegularizationDay(i: number) {
    if (this.regularizationForm.days.length > 1) this.regularizationForm.days.splice(i, 1);
  }

  /** A day picked twice — the server refuses it, so say so first. */
  isDuplicateRegularizationDay(i: number): boolean {
    const d = this.regularizationForm.days[i]?.date;
    return !!d && this.regularizationForm.days.findIndex((x) => x.date === d) !== i;
  }

  /** Optional attachment on a regularization (18 Nov 2026). */
  onRegularizationProof(ev: Event) {
    const input = ev.target as HTMLInputElement;
    const f = input.files?.[0] ?? null;
    input.value = '';
    if (!f) return;
    if (f.size > 5 * 1024 * 1024) { this.toast.error('Attachment is larger than 5 MB.'); return; }
    if (!/^image\/|application\/pdf/.test(f.type)) { this.toast.error('Attach an image or a PDF.'); return; }
    this.regularizationForm.proofFile = f;
  }

  private nextCalendarDate(isoDate: string): string {
    const [y, m, day] = isoDate.slice(0, 10).split('-').map(Number);
    return new Date(Date.UTC(y, m - 1, day + 1)).toISOString().slice(0, 10);
  }

  isOvernightRegularizationDay(d: { date?: string; proposedClockIn?: string; proposedClockOut?: string }): boolean {
    return !!d?.proposedClockIn && !!d?.proposedClockOut && d.proposedClockOut < d.proposedClockIn;
  }

  overnightRegularizationLabel(d: { date?: string; proposedClockIn?: string; proposedClockOut?: string }): string {
    if (!d?.date || !this.isOvernightRegularizationDay(d)) return '';
    const nextDate = this.nextCalendarDate(d.date);
    const nextLabel = this.datePipe.transform(`${nextDate}T00:00:00`, 'd MMM yyyy') || nextDate;
    const dur = this.getRegularizationDuration({
      proposedClockIn: `${d.date}T${d.proposedClockIn}:00+05:30`,
      proposedClockOut: `${nextDate}T${d.proposedClockOut}:00+05:30`,
    });
    return dur && dur !== 'N/A'
      ? `Overnight shift: Clock-out ends next day (${nextLabel}) · ${dur}`
      : `Overnight shift: Clock-out ends next day (${nextLabel})`;
  }

  submitRegularization() {
    this.showFormErrors.set(true);
    const days = this.regularizationForm.days;
    if (!this.regularizationForm.reason.trim() || days.some((d) => !d.date)
      || days.some((_, i) => this.isDuplicateRegularizationDay(i))) return;

    const sameTimeDay = days.find((d) => d.proposedClockIn && d.proposedClockOut && d.proposedClockIn === d.proposedClockOut);
    if (sameTimeDay) {
      this.toast.error(`${sameTimeDay.date}: clock-out must be different from clock-in.`);
      return;
    }

    // Guard against an AM/PM slip turning into a very long "overnight" day.
    const mins = (t: string) => { const [h, m] = t.split(':').map(Number); return h * 60 + m; };
    const longDay = days.find((d) => {
      if (!d.proposedClockIn || !d.proposedClockOut) return false;
      const span = (mins(d.proposedClockOut) - mins(d.proposedClockIn) + 1440) % 1440;
      return span > 14 * 60;
    });
    if (longDay) {
      const span = (mins(longDay.proposedClockOut) - mins(longDay.proposedClockIn) + 1440) % 1440;
      const hrs = Math.floor(span / 60), rest = span % 60;
      if (!confirm(`${longDay.date}: ${longDay.proposedClockIn} → ${longDay.proposedClockOut} is ${hrs}h${rest ? ' ' + rest + 'm' : ''}${this.isOvernightRegularizationDay(longDay) ? ' (clock-out next day)' : ''}. Is that right? Check AM/PM.`)) return;
    }

    this.isSubmittingRequest.set(true);
    // The times are IST wall-clock. Without the offset the server — which does
    // not run in India — read 09:30 in its own time zone. For overnight / night
    // shifts (clock-out earlier than clock-in), clock-out falls on the next day.
    const at = (date: string, time: string) => (time ? `${date}T${time}:00+05:30` : undefined);
    const data: any = {
      reason: this.regularizationForm.reason.trim(),
      entries: days.map((d) => {
        const outDate = this.isOvernightRegularizationDay(d) ? this.nextCalendarDate(d.date) : d.date;
        return {
          date: d.date,
          proposedClockIn: at(d.date, d.proposedClockIn),
          proposedClockOut: at(outDate, d.proposedClockOut),
        };
      }),
    };

    const send = () => this.attendanceService.requestRegularization(data as any).subscribe({
      next: () => {
        this.toast.success(days.length > 1
          ? `Regularization requested for ${days.length} days`
          : 'Regularization request submitted');
        this.closeRegularizationModal();
        this.attendanceService.getMyRegularizations().subscribe((res: any) => this.myRegularizations.set(res));
        this.isSubmittingRequest.set(false);
      },
      error: (err) => {
        this.toast.error(err?.error?.message || 'Failed to submit request');
        this.isSubmittingRequest.set(false);
      }
    });

    const file = this.regularizationForm.proofFile;
    if (!file) { send(); return; }
    this.uploadService.uploadAttendanceProof(file).subscribe({
      next: (res: any) => { data.proofUrl = res?.url ?? res?.path; send(); },
      error: () => {
        this.toast.error('The attachment could not be uploaded. Try again or remove it.');
        this.isSubmittingRequest.set(false);
      },
    });
  }

  resolveRegularization(id: number, status: string, reason?: string) {
    if (status === 'REJECTED') {
      if (reason) {
        this.attendanceService.resolveRegularization(id, status, reason).subscribe({
          next: () => {
            this.toast.success('Regularization rejected');
            this.loadPendingRegularizations();
          },
          error: () => this.toast.error('Failed to reject regularization')
        });
      } else {
        const reg = this.allRegularizations().find(r => r.id === id);
        this.openRejectRegularizationModal(reg || id);
      }
      return;
    }
    this.attendanceService.resolveRegularization(id, status).subscribe({
      next: () => {
        this.toast.success('Regularization approved successfully');
        this.loadPendingRegularizations();
      },
      error: () => this.toast.error('Failed to approve regularization')
    });
  }

  openRejectRegularizationModal(dataOrId: any) {
    if (typeof dataOrId === 'object' && dataOrId !== null) {
      this.rejectingRegularizationId.set(dataOrId.id);
      this.rejectingRegularizationData.set(dataOrId);
    } else {
      this.rejectingRegularizationId.set(dataOrId);
      const reg = this.allRegularizations().find(r => r.id === dataOrId);
      this.rejectingRegularizationData.set(reg || null);
    }
    this.rejectingRegularizationReason.set('');
    this.isRejectRegularizationModalOpen.set(true);
  }

  closeRejectRegularizationModal() {
    this.bulkRejectRegIds.set([]);
    this.isRejectRegularizationModalOpen.set(false);
    this.rejectingRegularizationId.set(null);
    this.rejectingRegularizationData.set(null);
    this.rejectingRegularizationReason.set('');
  }

  submitRejectRegularization() {
    const id = this.rejectingRegularizationId();
    const reason = this.rejectingRegularizationReason().trim();
    if (!id) return;
    if (!reason) {
      this.toast.error('Rejection reason is required');
      return;
    }
    const bulk = this.bulkRejectRegIds();
    if (bulk.length) {
      this.bulkRejectRegIds.set([]);
      this.closeRejectRegularizationModal();
      void this.resolveRegsInBulk(bulk, 'REJECTED', reason);
      return;
    }
    this.attendanceService.resolveRegularization(id, 'REJECTED', reason).subscribe({
      next: () => {
        this.toast.success('Regularization request rejected');
        this.closeRejectRegularizationModal();
        if (this.isRegularizationDetailOpen() && this.selectedRegularization()?.id === id) {
          this.closeRegularizationDetail();
        }
        this.loadPendingRegularizations();
      },
      error: (err: any) => this.toast.error(err?.error?.message || 'Failed to reject regularization')
    });
  }

  openRegularizationDetail(data: any) {
    this.ensureShiftsLoaded();
    this.selectedRegularization.set(data);
    this.isRegularizationDetailOpen.set(true);
  }

  closeRegularizationDetail() {
    this.isRegularizationDetailOpen.set(false);
    this.selectedRegularization.set(null);
  }

  approveSelectedRegularization() {
    const reg = this.selectedRegularization();
    if (!reg) return;
    this.resolveRegularization(reg.id, 'APPROVED');
    this.closeRegularizationDetail();
  }

  rejectSelectedRegularization() {
    const reg = this.selectedRegularization();
    if (!reg) return;
    this.openRejectRegularizationModal(reg);
  }

  onRegularizationCellClicked(params: CellClickedEvent) {
    if ((params.colDef.field === 'employee' || params.colDef.field === 'reason') && params.data) {
      this.openRegularizationDetail(params.data);
    }
  }

  refreshPendingRegularizations() {
    this.isLoadingRegularizations.set(true);
    this.attendanceService.getPendingRegularizations('ALL').subscribe({
      next: (res: any) => {
        this.allRegularizations.set(res || []);
        this.isLoadingRegularizations.set(false);
        this.toast.success('Regularizations refreshed');
      },
      error: () => {
        this.allRegularizations.set([]);
        this.isLoadingRegularizations.set(false);
        this.toast.error('Failed to refresh regularizations');
      }
    });
  }

  exportPendingRegularizationsCsv(): void {
    const rows = [['id', 'employee_code', 'employee_name', 'department', 'designation', 'date', 'proposed_clock_in', 'proposed_clock_out', 'reason', 'status']];
    const list = this.filteredPendingRegularizations();
    for (const r of list) {
      const emp = r.employee;
      const empName = emp ? `${emp.firstName ?? ''} ${emp.lastName ?? ''}`.trim() : `Employee #${r.employeeId ?? ''}`;
      rows.push([
        String(r.id),
        emp?.employeeCode || '',
        empName,
        emp?.department?.name || '',
        emp?.designation?.name || '',
        String(r.date || '').slice(0, 10),
        r.proposedClockIn ? (this.datePipe.transform(r.proposedClockIn, 'shortTime') || '') : '',
        r.proposedClockOut ? (this.datePipe.transform(r.proposedClockOut, 'shortTime') || '') : '',
        r.reason || '',
        r.status || 'PENDING'
      ]);
    }
    this.downloadCsv(rows, 'pending-regularizations.csv');
    this.toast.success(`Exported ${list.length} regularization request${list.length === 1 ? '' : 's'}`);
  }

  getRegularizationEmployeeAvatar(reg: any): string {
    const emp = reg?.employee;
    if (emp?.avatarUrl) return emp.avatarUrl;
    const name = this.getRegularizationEmployeeName(reg);
    return `https://ui-avatars.com/api/?name=${encodeURIComponent(name)}&background=3B82F6&color=fff&size=128&bold=true`;
  }

  getRegularizationEmployeeName(reg: any): string {
    const emp = reg?.employee;
    if (!emp) return `Employee #${reg?.employeeId ?? '—'}`;
    return `${emp.firstName ?? ''} ${emp.lastName ?? ''}`.trim() || `Employee #${reg?.employeeId ?? '—'}`;
  }

  getRegularizationDuration(reg: any): string {
    if (!reg?.proposedClockIn || !reg?.proposedClockOut) return 'N/A';
    try {
      const dIn = new Date(reg.proposedClockIn);
      const dOut = new Date(reg.proposedClockOut);
      const diffMs = dOut.getTime() - dIn.getTime();
      if (isNaN(diffMs) || diffMs <= 0) return 'N/A';
      const hrs = Math.floor(diffMs / (1000 * 60 * 60));
      const mins = Math.floor((diffMs % (1000 * 60 * 60)) / (1000 * 60));
      return hrs > 0 ? (mins > 0 ? `${hrs} hrs ${mins} mins` : `${hrs} hrs`) : `${mins} mins`;
    } catch {
      return 'N/A';
    }
  }

  saveLeaveRequest() {
    this.showFormErrors.set(true);
    
    if (!this.requestForm.leaveTypeId || !this.requestForm.startDate || !this.requestForm.endDate) {
      this.toast.error('Please fill in all required fields');
      return;
    }
    
    if (this.requestForm.endDate < this.requestForm.startDate) {
      this.toast.error('End Date cannot be before Start Date');
      return;
    }

    if (this.requestForm.isHalfDay) {
      if (this.requestForm.startDate !== this.requestForm.endDate) {
        this.toast.error('Half-day leave is only allowed for a single day.');
        this.requestForm.isHalfDay = false;
        return;
      }
      if (!this.selectedLeaveTypeAllowsHalfDay()) {
        this.toast.error('Half-day leave is not allowed for this leave type.');
        this.requestForm.isHalfDay = false;
        return;
      }
    }

    const start = new Date(this.requestForm.startDate);
    const end = new Date(this.requestForm.endDate);
    const diffTime = Math.abs(end.getTime() - start.getTime());
    const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24)) + 1;
    const requestedDays = this.requestForm.isHalfDay ? 0.5 : (this.calculatedWorkingDays() ?? diffDays - this.multiDayHalfDeduction());

    // §Att9: this check reads the APPLICANT's balance, which is the wrong
    // person's the moment the leave is being raised for somebody else. Skipped
    // rather than adapted — the server holds the target's real balance and is
    // the only place that can answer it without a second round trip.
    const isBehalf = this.requestForm.onBehalfOfEmployeeId !== null;
    const currentBalances = isBehalf 
      ? (this.targetEmployeeBalances() || []) 
      : this.myBalances();
    const balance = currentBalances.find(b => b.leaveType.id === Number(this.requestForm.leaveTypeId));
    // Unpaid leave (Loss of Pay) has no limit, for everyone: it still needs
    // approval and is deducted from pay, but a balance cannot refuse it.
    const leaveType = this.leaveTypes().find((t: any) => t.id === Number(this.requestForm.leaveTypeId));
    const isUnpaid = leaveType?.isPaid === false || balance?.leaveType?.isPaid === false;
    if (balance && !isUnpaid) {
      const available = balance.allocated - balance.used;
      if (requestedDays > available) {
        this.toast.error(`Insufficient balance. ${isBehalf ? 'This employee has' : 'You have'} only ${available} days available, but requested ${requestedDays} ${requestedDays === 1 ? 'day' : 'days'}.`);
        return;
      }
    }
    
    this.isSubmittingRequest.set(true);

    const submitData = () => {
      const payload: any = {
        leaveTypeId: Number(this.requestForm.leaveTypeId),
        startDate: this.requestForm.startDate,
        endDate: this.requestForm.endDate,
        reason: this.requestForm.reason,
        attachmentUrl: this.requestForm.attachmentUrl,
        isHalfDay: this.requestForm.isHalfDay,
        halfDayPeriod: this.requestForm.isHalfDay ? this.requestForm.halfDayPeriod : null,
        startHalf: !this.requestForm.isHalfDay && this.requestForm.startDate !== this.requestForm.endDate && this.requestForm.startHalf === 'PM' ? 'PM' : null,
        endHalf: !this.requestForm.isHalfDay && this.requestForm.startDate !== this.requestForm.endDate && this.requestForm.endHalf === 'AM' ? 'AM' : null,
        dayParts: this.dayPartsForSubmit(),
      };

      // §Att9: raising it for somebody else is a different endpoint, not a flag
      // on this one — the server will not accept an employeeId here.
      const onBehalfOf = this.requestForm.onBehalfOfEmployeeId;

      const ob$ = this.editMode() && this.selectedRequestId()
        ? this.leavesService.updateRequest(this.selectedRequestId()!, payload)
        : onBehalfOf
          ? this.leavesService.requestLeaveOnBehalf({ ...payload, employeeId: onBehalfOf })
          : this.leavesService.requestLeave(payload);

      ob$.subscribe({
        next: (res: any) => {
          // §9: the request is filed either way, but somebody who is on an
          // approved field visit those days needs to be told now rather than
          // discover it when the trip loses the day.
          const clashes = res?.fieldVisitConflicts ?? [];
          if (clashes.length) {
            const spoken = clashes
              .map((c: any) => `${c.requestNumber} at ${c.location} (${c.days} day${c.days === 1 ? '' : 's'})`)
              .join(', ');
            this.toast.warning(
              `Leave requested — but you are on approved field visit ${spoken}. `
              + 'Your approver will see the clash, and approving the leave takes those days off the trip.',
              { duration: 9000 },
            );
          } else {
            this.toast.success(
              this.editMode() ? 'Leave request updated'
                : onBehalfOf ? 'Leave applied and approved'
                : 'Leave requested successfully',
            );
          }
          this.closeRequestModal();
          this.loadData();
        },
        error: (err: any) => {
          this.toast.error(err.error?.message || 'Failed to submit leave request');
          this.isSubmittingRequest.set(false);
        },
        complete: () => {
          this.isSubmittingRequest.set(false);
        }
      });
    };

    if (this.selectedFile) {
      const formData = new FormData();
      formData.append('file', this.selectedFile);
      this.http.post<{url?: string, fileUrl?: string, path?: string}>(`${environment.apiUrl}/upload`, formData).subscribe({
        next: (res) => {
          this.requestForm.attachmentUrl = res.url || res.fileUrl || res.path || 'uploaded-file-url';
          submitData();
        },
        error: (err) => {
          this.toast.error('Failed to upload file');
          this.isSubmittingRequest.set(false);
        }
      });
    } else {
      submitData();
    }
  }

  // HR Actions
  approveLeaveRequest(id: number) {
    if (confirm('Are you sure you want to approve this leave request?')) {
      this.leavesService.updateRequestStatus(id, 'APPROVED').subscribe({
        next: () => {
          this.toast.success('Leave request approved');
          this.loadAdminData();
          this.loadManagerData();
          this.loadData();
        },
        error: (err) => this.toast.error('Failed to approve request')
      });
    }
  }

  onApprovalsGridReady(event: any): void {
    this.approvalGridApi = event.api;
  }

  onApprovalSelectionChanged(event: any): void {
    const pendingIds = event.api.getSelectedRows()
      .filter((request: LeaveRequest) => request.status === 'PENDING' && this.canApproveLeaveApplication(request))
      .map((request: LeaveRequest) => request.id);
    this.selectedApprovalIds.set(pendingIds);
  }

  clearApprovalSelection(): void {
    this.approvalGridApi?.deselectAll();
    this.selectedApprovalIds.set([]);
  }

  async approveSelectedLeaveRequests(): Promise<void> {
    const ids = this.selectedApprovalIds();
    if (!ids.length) return;
    if (!confirm(`Approve ${ids.length} selected leave request${ids.length === 1 ? '' : 's'}?`)) return;
    await this.updateSelectedLeaveRequests(ids, 'APPROVED');
  }

  rejectSelectedLeaveRequests(): void {
    const ids = this.selectedApprovalIds();
    if (!ids.length) return;
    this.rejectingRequestId.set(null);
    this.rejectingRequestIds.set(ids);
    this.rejectReason.set('');
    this.isRejectModalOpen.set(true);
  }

  private async updateSelectedLeaveRequests(ids: number[], status: 'APPROVED' | 'REJECTED', rejectionReason?: string): Promise<void> {
    // Keep requests deliberately sequential. Each approval updates balances,
    // attendance and notifications in a transaction; flooding the small DB
    // pool creates the exact UI stall bulk actions are meant to avoid.
    let succeeded = 0;
    for (const id of ids) {
      try {
        await firstValueFrom(this.leavesService.updateRequestStatus(id, status, rejectionReason));
        succeeded++;
      } catch {
        // Continue so one stale request does not prevent the rest of a batch.
      }
    }
    this.clearApprovalSelection();
    this.loadAdminData();
    this.loadManagerData();
    this.loadData();
    const label = status === 'APPROVED' ? 'approved' : 'rejected';
    if (succeeded === ids.length) {
      this.toast.success(`${succeeded} leave request${succeeded === 1 ? '' : 's'} ${label}`);
    } else {
      this.toast.error(`${succeeded} of ${ids.length} leave requests ${label}. Refresh the list and try the remaining requests again.`);
    }
  }

  onCellClicked(params: CellClickedEvent) {
    if (params.colDef.field === 'status' && params.event?.target) {
      const target = params.event.target as HTMLElement;
      if (target.classList.contains('view-reason-link') || target.closest('.view-reason-link')) {
        this.openRejectionReasonModal(params.data.rejectionReason);
      }
    }
    if (params.colDef.field === 'employee' && params.data) {
      this.openLeaveDetail(params.data);
    }
  }

  // ── Leave detail modal ──────────────────────────────────────────────────
  isLeaveDetailOpen = signal(false);
  selectedLeave = signal<any>(null);

  /** The people leave can be raised for (§Att9). */
  private loadOnBehalfEmployees() {
    this.employeeService.getEmployeesBasicList().subscribe({
      next: (list: any[]) => this.onBehalfEmployees.set(
        (list ?? []).map((e) => ({
          id: e.id,
          name: `${e.firstName ?? ''} ${e.lastName ?? ''}`.trim() || `Employee ${e.id}`,
          subtitle: e.employeeCode || e.designation?.name || e.designation || undefined,
        })),
      ),
      error: () => this.toast.error('Could not load the employee list'),
    });
  }

  /** The chosen person's name, for the notice in the modal. */
  onBehalfName(): string {
    const id = this.requestForm.onBehalfOfEmployeeId;
    if (!id) return '';
    return this.onBehalfEmployees().find((e) => e.id === id)?.name ?? '';
  }

  /**
   * §Att10: remove a leave request outright. Super Admin only — the server
   * refuses anybody else, and the button is hidden from them too.
   *
   * Asked about first, and the wording says what it costs: for an approved
   * request the days go back, which is the part nobody expects.
   */
  deleteLeaveRequest(request: any) {
    const who = request?.employee
      ? `${request.employee.firstName} ${request.employee.lastName}`.trim()
      : 'this employee';
    const approved = request?.status === 'APPROVED';

    const ok = confirm(
      approved
        ? `Delete ${who}'s APPROVED leave?\n\nThe days go back to their balance and the request disappears everywhere, including payroll.`
        : `Delete ${who}'s leave request?\n\nIt will disappear everywhere.`,
    );
    if (!ok) return;

    this.leavesService.deleteRequest(request.id).subscribe({
      next: () => {
        this.toast.success('Leave request deleted');
        this.loadData();
        this.loadAdminData();
      },
      error: (err: any) => this.toast.error(err.error?.message || 'Could not delete that request'),
    });
  }

  // #24b (19 Nov 2026): balance impact, team off, timeline for the details window.
  leaveContext = signal<any>(null);
  leaveContextLoading = signal(false);
  leaveReasonExpanded = signal(false);

  openLeaveDetail(data: any) {
    this.selectedLeave.set(data);
    this.isLeaveDetailOpen.set(true);
    this.leaveContext.set(null);
    this.leaveReasonExpanded.set(false);
    if (!data?.id) return;
    this.leaveContextLoading.set(true);
    this.leavesService.getRequestContext(data.id).subscribe({
      next: (c) => { if (this.selectedLeave()?.id === data.id) this.leaveContext.set(c); this.leaveContextLoading.set(false); },
      error: () => this.leaveContextLoading.set(false),
    });
  }

  closeLeaveDetail() {
    this.isLeaveDetailOpen.set(false);
    this.selectedLeave.set(null);
    this.leaveContext.set(null);
  }

  teamOffName(t: any): string { return `${t?.employee?.firstName ?? ''} ${t?.employee?.lastName ?? ''}`.trim(); }
  teamOffInitials(t: any): string { return this.teamOffName(t).split(/\s+/).map((w: string) => w[0]).slice(0, 2).join('').toUpperCase(); }

  /** Whole days between start and end, or 0.5 when the leave is a half day. */
  leaveDuration(leave: any): number {
    if (!leave?.startDate || !leave?.endDate) return 0;
    if (leave.isHalfDay) return 0.5;
    const s = new Date(leave.startDate);
    const e = new Date(leave.endDate);
    return Math.ceil(Math.abs(e.getTime() - s.getTime()) / 86400000) + 1 - this.halvesOff(leave);
  }

  leaveEmployeeName(leave: any): string {
    const emp = leave?.employee;
    if (emp) return `${emp.firstName || ''} ${emp.lastName || ''}`.trim() || 'Employee';

    // Own-leave rows that predate the employee being included still resolve to
    // a real name rather than "You", by falling back to the signed-in user.
    const me = this.authService.currentUser();
    const mine = `${me?.employee?.firstName || me?.firstName || ''} ${me?.employee?.lastName || me?.lastName || ''}`.trim();
    return mine || 'You';
  }

  /** Two initials for the placeholder, not one. */
  leaveEmployeeInitials(leave: any): string {
    const parts = this.leaveEmployeeName(leave).split(/\s+/);
    return ((parts[0]?.[0] || '') + (parts[1]?.[0] || '')).toUpperCase() || 'E';
  }

  /** Designation and department, falling back to whichever exists. */
  leaveEmployeeSubtitle(leave: any): string {
    const emp = leave?.employee;
    const bits = [emp?.designation?.name, emp?.department?.name].filter(Boolean);
    if (bits.length) return bits.join(' · ');
    const me = this.authService.currentUser();
    return me?.employee?.designation?.name || me?.employee?.department?.name || '—';
  }

  leaveEmployeeEmail(leave: any): string {
    return leave?.employee?.user?.email || leave?.employee?.email || '';
  }

  leaveEmployeeRole(leave: any): string {
    return leave?.employee?.user?.role || '';
  }

  encodeURIComponent = encodeURIComponent;

  leaveEmployeeAvatar(leave: any): string {
    const name = this.leaveEmployeeName(leave);
    const uiAvatar = `https://ui-avatars.com/api/?name=${encodeURIComponent(name)}&background=3B82F6&color=fff&size=128&bold=true`;
    return leave?.employee?.avatarUrl || uiAvatar;
  }

  onLeaveAvatarError(event: any, leave: any) {
    const name = this.leaveEmployeeName(leave);
    if (event?.target) {
      event.target.onerror = null;
      event.target.src = `https://ui-avatars.com/api/?name=${encodeURIComponent(name)}&background=3B82F6&color=fff&size=128&bold=true`;
    }
  }

  selectedLeaveQuota = computed(() => {
    const leave = this.selectedLeave();
    if (!leave) return null;
    const empId = leave.employeeId || leave.employee?.id;
    const ltId = leave.leaveTypeId || leave.leaveType?.id;
    if (!empId || !ltId) return null;
    const year = new Date(leave.startDate).getFullYear();
    const balance = (this.allBalances() || []).find((b: any) => 
      b.employeeId === empId && 
      b.leaveTypeId === ltId && 
      b.year === year
    );
    return balance || null;
  });

  openRejectionReasonModal(reason: string) {
    this.currentRejectionReason.set(reason);
    this.isRejectionReasonModalOpen.set(true);
  }

  closeRejectionReasonModal() {
    this.isRejectionReasonModalOpen.set(false);
    this.currentRejectionReason.set('');
  }

  openRejectModal(id: number) {
    this.rejectingRequestId.set(id);
    this.rejectingRequestIds.set([]);
    this.rejectReason.set('');
    this.isRejectModalOpen.set(true);
  }

  closeRejectModal() {
    this.isRejectModalOpen.set(false);
    this.rejectingRequestId.set(null);
    this.rejectingRequestIds.set([]);
    this.rejectReason.set('');
  }

  submitRejectRequest() {
    if (!this.rejectReason().trim()) {
      this.toast.error('Rejection reason is required');
      return;
    }
    const id = this.rejectingRequestId();
    const ids = this.rejectingRequestIds();
    if (ids.length) {
      const reason = this.rejectReason().trim();
      this.closeRejectModal();
      void this.updateSelectedLeaveRequests(ids, 'REJECTED', reason);
      return;
    }
    if (!id) return;

    this.leavesService.updateRequestStatus(id, 'REJECTED', this.rejectReason()).subscribe({
      next: () => {
        this.toast.success('Leave request rejected');
        this.closeRejectModal();
        if (this.isAdmin()) {
          this.loadAdminData();
          this.loadShifts();
        }
        this.loadManagerData();
        this.loadData();
      },
      error: (err) => {
        this.toast.error('Failed to reject request');
      }
    });
  }

  /** Pending (applied, not yet approved) days per employee + leave type, this year (19 Nov 2026). */
  pendingLeaveDays = computed(() => {
    const yr = this.selectedYear ? Number(this.selectedYear()) : new Date().getFullYear();
    const map = new Map<string, number>();
    for (const r of (this.allRequests() || []) as any[]) {
      if (r.status !== 'PENDING' || r.deletedAt) continue;
      if (new Date(r.startDate).getFullYear() !== yr) continue;
      const days = r.isHalfDay ? 0.5 : Math.round((new Date(r.endDate).getTime() - new Date(r.startDate).getTime()) / 86400000) + 1;
      const k = `${r.employeeId}:${r.leaveTypeId}`;
      map.set(k, (map.get(k) ?? 0) + days);
    }
    return map;
  });

  pivotedBalances = computed(() => {
    const balances = this.filteredBalanceRecords();
    const pending = this.pendingLeaveDays();
    const empMap = new Map<number, any>();
    const employeesList = this.employees() || [];
    const empLookup = new Map<number, any>(employeesList.map((e: any) => [e.id, e]));

    balances.forEach((b: any) => {
      if (!empMap.has(b.employeeId)) {
        const fullEmp = empLookup.get(b.employeeId);
        const emp = b.employee || fullEmp;
        empMap.set(b.employeeId, {
          employee: emp ? `${emp.firstName ?? ''} ${emp.lastName ?? ''}`.trim() : 'Unknown',
          employeeData: {
            ...fullEmp,
            ...b.employee
          },
          employeeId: b.employeeId
        });
      }
      const empData = empMap.get(b.employeeId);
      if (b.leaveType && b.leaveType.name) {
        const available = b.allocated - b.used;
        const p = pending.get(`${b.employeeId}:${b.leaveTypeId}`) ?? 0;
        empData[b.leaveType.name] = `${available} / ${b.allocated} / ${p}`;
      }
    });

    return Array.from(empMap.values());
  });

  filteredBalanceRecords = computed(() => {
    const selectedType = this.filterLeaveTypeId();
    const term = this.filterEmployeeQuery().trim().toLowerCase();
    const search = this.balanceSearch().trim().toLowerCase();
    return (this.allBalances() || []).filter((balance: any) => {
      const employee = balance.employee;
      const name = `${employee?.firstName ?? ''} ${employee?.lastName ?? ''}`.trim().toLowerCase();
      const employeeCode = String(employee?.employeeCode ?? '').toLowerCase();
      const dept = String(employee?.department?.name ?? '').toLowerCase();
      const des = String(employee?.designation?.name ?? '').toLowerCase();
      const leaveType = String(balance.leaveType?.name ?? '').toLowerCase();
      return (!selectedType || String(balance.leaveTypeId) === selectedType)
        && (!term || name.includes(term) || employeeCode.includes(term) || String(balance.employeeId).includes(term) || dept.includes(term) || des.includes(term))
        && (!search || name.includes(search) || employeeCode.includes(search)
          || String(balance.employeeId).includes(search) || leaveType.includes(search) || dept.includes(search) || des.includes(search));
    });
  });

  dynamicColDefs = computed(() => {
    const balances = this.allBalances() || [];
    
    const cols: ColDef[] = [
      {
        headerName: 'Employee',
        field: 'employee',
        flex: 1.8,
        minWidth: 260,
        pinned: 'left',
        cellRenderer: (params: any) => {
          const emp = params.data?.employeeData || params.data?.employee;
          const name = typeof emp === 'object' 
            ? `${emp?.firstName ?? ''} ${emp?.lastName ?? ''}`.trim() || 'Employee'
            : (params.value || 'Employee');
          const dept = emp?.department?.name || emp?.department || '';
          const des = emp?.designation?.name || emp?.designation || '';
          const sub = [des, dept].filter(Boolean).join(' · ') || 'General';
          const code = emp?.employeeCode;
          const codeBadge = code 
            ? `<span style="font-size: 10px !important; font-weight: 600 !important; color: #0369a1 !important; background: #e0f2fe !important; border: 1px solid #bae6fd !important; border-radius: 4px !important; padding: 1px 5px !important; flex-shrink: 0 !important; line-height: 1.2 !important;">#${code}</span>` 
            : '';
          const safeName = (name || '').replace(/"/g, '&quot;');
          const uiAvatarUrl = `https://ui-avatars.com/api/?name=${encodeURIComponent(name || 'Employee')}&background=3B82F6&color=fff&size=128&bold=true`;
          const avatarSrc = emp?.avatarUrl || uiAvatarUrl;
          return `
            <div style="display: flex !important; align-items: center !important; gap: 10px !important; height: 100% !important; min-width: 0 !important; width: 100% !important;">
              <img src="${avatarSrc}" 
                   alt="${safeName}" 
                   style="width: 36px !important; height: 36px !important; min-width: 36px !important; min-height: 36px !important; max-width: 36px !important; max-height: 36px !important; border-radius: 50% !important; object-fit: cover !important; flex-shrink: 0 !important; border: 1.5px solid #e2e8f0 !important; display: block !important;" 
                   onerror="this.onerror=null; this.src='${uiAvatarUrl}';" />
              <div style="min-width: 0 !important; flex: 1 !important; overflow: hidden !important; display: flex !important; flex-direction: column !important; justify-content: center !important; line-height: 1.25 !important;">
                <div style="display: flex !important; align-items: center !important; gap: 6px !important; min-width: 0 !important;">
                  <span style="font-size: 13px !important; font-weight: 600 !important; color: #0f172a !important; white-space: nowrap !important; overflow: hidden !important; text-overflow: ellipsis !important;">${safeName}</span>
                </div>
                <div style="font-size: 11.5px !important; white-space: nowrap !important; margin-top: 2px !important;">${code ? `<span style="color:#94a3b8 !important;">Emp ID:</span> <span style="color:#2563eb !important; font-weight:600 !important;">${code}</span>` : '<span style="color:#cbd5e1 !important;">—</span>'}</div>
              </div>
            </div>
          `;
        }
      }
    ];

    const types = new Set<string>();
    const typeHalfDay = new Map<string, boolean>();
    balances.forEach((b: any) => {
      if (b.leaveType && b.leaveType.name) {
        types.add(b.leaveType.name);
        if (!typeHalfDay.has(b.leaveType.name)) {
          typeHalfDay.set(b.leaveType.name, b.leaveType.allowHalfDay !== false);
        }
      }
    });

    const selectedType = this.leaveTypes().find((type) => String(type.id) === this.filterLeaveTypeId());
    Array.from(types).filter((type) => !selectedType || type === selectedType.name).forEach(type => {
      const halfDay = typeHalfDay.get(type);
      const suffix = halfDay === false ? ' · No Half Day' : ' · Half Day';
      cols.push({
        headerName: type,
        headerTooltip: `${type} · Available / total · pending (applied, not approved)${suffix}`,
        field: type,
        flex: 1,
        minWidth: 120,
        sortable: true,
        filter: true,
        wrapHeaderText: true,
        autoHeaderHeight: true,
        headerClass: 'lb-type-header',
        cellRenderer: (params: any) => {
          const val = params.value;
          if (val === undefined || val === null || val === '') {
            return `<div style="display: flex; align-items: center; justify-content: center; height: 100%;"><span style="color: #cbd5e1; font-size: 12px;">—</span></div>`;
          }
          const parts = String(val).split('/');
          if (parts.length < 2) {
            return `<div style="display: flex; align-items: center; justify-content: center; height: 100%;"><span>${val}</span></div>`;
          }
          const avail = parseFloat(parts[0].trim());
          const alloc = parseFloat(parts[1].trim());
          const pend = parts[2] ? parseFloat(parts[2].trim()) : 0;
          // Nothing allocated and nothing used: a quiet dash, not a pill (12 Nov 2026).
          if (!alloc && !avail && !pend) {
            return `<div style="display:flex;align-items:center;justify-content:center;height:100%;"><span style="color:#cbd5e1;font-size:13px;">—</span></div>`;
          }
          const tone = avail < 0 ? '#dc2626' : (avail === 0 ? '#d97706' : '#15803d');
          const pct = alloc > 0 ? Math.max(0, Math.min(100, (avail / alloc) * 100)) : 0;
          const bar = avail < 0 ? '#fca5a5' : (avail === 0 ? '#fcd34d' : '#86efac');
          return `
            <div style="display:flex;flex-direction:column;align-items:center;justify-content:center;gap:5px;height:100%;">
              <span style="font-size:13px;white-space:nowrap;line-height:1;"><strong style="color:${tone};font-weight:700;">${avail}</strong><span style="color:#94a3b8;font-size:12px;"> / ${alloc}</span></span>
              <span style="display:block;width:56px;height:4px;border-radius:999px;background:#eef2f6;overflow:hidden;"><span style="display:block;height:100%;width:${avail < 0 ? 100 : pct}%;background:${bar};border-radius:999px;"></span></span>
              ${pend > 0 ? `<span title="${pend} day(s) applied, waiting for approval — available after approval: ${avail - pend}" style="font-size:10.5px;font-weight:600;color:#b45309;background:#fffbeb;border:1px solid #fde68a;border-radius:999px;padding:0 6px;line-height:16px;white-space:nowrap;">${pend} pending</span>` : ''}
            </div>
          `;
        }
      });
    });

    return cols;
  });

  // ── Leave Balances summary (19 Nov 2026): no horizontal scroll, totals + breakdown ──
  balanceStatusFilter = signal<'all' | 'available' | 'exhausted' | 'pending' | 'lop'>('all');

  /** All employee summary rows after text/type filtering, before status pill filtering. */
  balanceSummaryAllRows = computed(() => {
    const pending = this.pendingLeaveDays();
    const empLookup = new Map<number, any>((this.employees() || []).map((e: any) => [e.id, e]));
    const by = new Map<number, any>();
    for (const b of this.filteredBalanceRecords() as any[]) {
      if (!by.has(b.employeeId)) {
        by.set(b.employeeId, {
          employeeId: b.employeeId,
          employeeData: { ...empLookup.get(b.employeeId), ...b.employee },
          allocated: 0, used: 0, remaining: 0, pending: 0, lop: 0, types: [] as any[],
        });
      }
      const row = by.get(b.employeeId);
      const t = b.leaveType || {};
      const p = pending.get(`${b.employeeId}:${b.leaveTypeId}`) ?? 0;
      const paid = t.isPaid !== false;
      row.types.push({ name: t.name || 'Leave', paid, allocated: b.allocated, used: b.used, remaining: paid ? b.allocated - b.used : null, pending: p });
      if (paid) { row.allocated += b.allocated; row.used += b.used; row.remaining += b.allocated - b.used; row.pending += p; }
      else { row.lop += b.used; row.pending += p; }
    }
    for (const r of by.values()) r.types.sort((a: any, b: any) => Number(b.paid) - Number(a.paid) || a.name.localeCompare(b.name));
    return [...by.values()];
  });

  /** One row per person filtered by the active status chip. */
  balanceSummaryRows = computed(() => {
    const rows = this.balanceSummaryAllRows();
    const f = this.balanceStatusFilter();
    if (f === 'available') return rows.filter(r => r.remaining > 0);
    if (f === 'exhausted') return rows.filter(r => r.remaining <= 0);
    if (f === 'pending') return rows.filter(r => r.pending > 0);
    if (f === 'lop') return rows.filter(r => r.lop > 0);
    return rows;
  });

  /** Aggregate metrics across the current employee balance list. */
  balanceOverviewStats = computed(() => {
    const rows = this.balanceSummaryAllRows();
    let totalAllocated = 0;
    let totalUsed = 0;
    let totalRemaining = 0;
    let totalPending = 0;
    let totalLop = 0;
    let availableCount = 0;
    let exhaustedCount = 0;
    let deficitCount = 0;
    let pendingCount = 0;
    let lopCount = 0;
    for (const r of rows) {
      totalAllocated += Number(r.allocated || 0);
      totalUsed += Number(r.used || 0);
      totalRemaining += Number(r.remaining || 0);
      totalPending += Number(r.pending || 0);
      totalLop += Number(r.lop || 0);
      if (r.remaining > 0) availableCount++;
      else if (r.remaining < 0) deficitCount++;
      else exhaustedCount++;
      if (r.pending > 0) pendingCount++;
      if (r.lop > 0) lopCount++;
    }
    const round1 = (n: number) => Math.round(n * 10) / 10;
    const utilizationPct = totalAllocated > 0 ? Math.min(100, Math.round((totalUsed / totalAllocated) * 100)) : 0;
    return {
      totalEmployees: rows.length,
      totalAllocated: round1(totalAllocated),
      totalUsed: round1(totalUsed),
      totalRemaining: round1(totalRemaining),
      totalPending: round1(totalPending),
      totalLop: round1(totalLop),
      availableCount,
      exhaustedCount,
      deficitCount,
      pendingCount,
      lopCount,
      utilizationPct,
    };
  });

  balanceBreakdown = signal<any | null>(null);
  openBalanceBreakdown(row: any) { this.balanceBreakdown.set(row); }
  /** Breakdown → Assign Leave Balance (Individual) for the same person and year. */
  canEditBalances(): boolean { return ['SUPERADMIN', 'ADMIN', 'HR'].includes(this.authService.currentUser()?.role || ''); }
  editFromBreakdown(b: any) {
    const id = b?.employeeData?.id ?? b?.employeeId ?? b?.id;
    this.balanceBreakdown.set(null);
    if (!id) return;
    this.assignToAll.set(false);
    this.selectedEmployeeId.set(String(id));
    this.isAssignModalOpen.set(true);
    this.loadQuotaGrid();
  }
  closeBalanceBreakdown() { this.balanceBreakdown.set(null); }

  @HostListener('document:keydown.escape')
  onBalanceBreakdownEscape() {
    if (this.isLeaveDetailOpen()) {
      this.closeLeaveDetail();
    } else if (this.balanceBreakdown()) {
      this.closeBalanceBreakdown();
    } else if (this.isAssignModalOpen()) {
      this.closeAssignModal();
    }
  }

  balanceSummaryColDefs: ColDef[] = [
    {
      headerName: 'Employee', field: 'employeeData', flex: 2.3, minWidth: 250, filter: false,
      headerClass: 'lb-col-emp', cellClass: 'lb-cell-emp',
      valueGetter: (p: any) => `${p.data?.employeeData?.firstName ?? ''} ${p.data?.employeeData?.lastName ?? ''}`.trim(),
      cellRenderer: (p: any) => {
        const e = p.data?.employeeData || {};
        const name = `${e.firstName ?? ''} ${e.lastName ?? ''}`.trim() || 'Employee';
        const safe = name.replace(/"/g, '&quot;').replace(/</g, '&lt;');
        const code = e.employeeCode ? String(e.employeeCode).replace(/</g, '&lt;') : '';
        const dept = e.department?.name || (typeof e.department === 'string' ? e.department : '');
        const des = e.designation?.name || (typeof e.designation === 'string' ? e.designation : '');
        const meta = [des, dept].filter(Boolean).join(' · ').replace(/</g, '&lt;');
        const fallback = `https://ui-avatars.com/api/?name=${encodeURIComponent(name)}&background=2563EB&color=fff&size=128&bold=true`;
        return `<div class="lb-emp-cell">
          <img src="${e.avatarUrl || fallback}" onerror="this.onerror=null;this.src='${fallback}'" class="lb-emp-avatar" alt="${safe}">
          <div class="lb-emp-info">
            <div class="lb-emp-top">
              <span class="lb-emp-name" title="${safe}">${safe}</span>
              ${code ? `<span class="lb-emp-code">#${code}</span>` : ''}
            </div>
            <div class="lb-emp-sub" title="${meta || (code ? 'Emp ID: ' + code : '')}">
              ${meta ? meta : (code ? `Emp ID: <span class="lb-emp-code-inline">${code}</span>` : 'Team Member')}
            </div>
          </div>
        </div>`;
      },
    },
    {
      headerName: 'Allocated', field: 'allocated', flex: 1, minWidth: 110, filter: false,
      headerClass: 'lb-col-num', cellClass: 'lb-cell-num',
      headerTooltip: 'Paid leave allocated this year',
      cellRenderer: (p: any) => {
        const v = p.value ?? 0;
        return `<div class="lb-num-wrap"><span class="lb-num-main">${v}</span><span class="lb-num-unit">d</span></div>`;
      },
    },
    {
      headerName: 'Used', field: 'used', flex: 1, minWidth: 105, filter: false,
      headerClass: 'lb-col-num', cellClass: 'lb-cell-num',
      headerTooltip: 'Paid leave taken',
      cellRenderer: (p: any) => {
        const v = p.value ?? 0;
        return `<div class="lb-num-wrap"><span class="lb-num-main ${v > 0 ? 'is-used' : 'is-zero'}">${v}</span><span class="lb-num-unit">d</span></div>`;
      },
    },
    {
      headerName: 'Remaining', field: 'remaining', flex: 1.35, minWidth: 145, filter: false,
      headerClass: 'lb-col-num', cellClass: 'lb-cell-num',
      headerTooltip: 'Paid leave still available',
      cellRenderer: (p: any) => {
        const v = p.value ?? 0;
        const alloc = p.data?.allocated ?? 0;
        const pct = alloc > 0 ? Math.max(0, Math.min(100, Math.round((v / alloc) * 100))) : 0;
        const tone = v < 0 ? 'deficit' : v === 0 ? 'exhausted' : 'healthy';
        return `<div class="lb-rem-cell">
          <span class="lb-rem-badge ${tone}">
            <span class="lb-rem-dot"></span>
            <strong>${v}</strong><small>d</small>
          </span>
          <span class="lb-rem-track" title="${pct}% of paid quota remaining">
            <span class="lb-rem-fill ${tone}" style="width:${v < 0 ? 100 : pct}%"></span>
          </span>
        </div>`;
      },
    },
    {
      headerName: 'Pending', field: 'pending', flex: 1, minWidth: 110, filter: false,
      headerClass: 'lb-col-center', cellClass: 'lb-cell-center',
      headerTooltip: 'Applied, waiting for approval',
      cellRenderer: (p: any) => p.value > 0
        ? `<span class="lb-grid-pend-pill"><span class="lb-pend-dot"></span>${p.value}d pending</span>`
        : '<span class="lb-grid-dash">—</span>',
    },
    {
      headerName: 'LOP', field: 'lop', flex: 0.95, minWidth: 100, filter: false,
      headerClass: 'lb-col-center', cellClass: 'lb-cell-center',
      headerTooltip: 'Loss of Pay days taken (unpaid)',
      cellRenderer: (p: any) => p.value > 0
        ? `<span class="lb-grid-lop-pill">${p.value}d LOP</span>`
        : '<span class="lb-grid-dash">—</span>',
    },
    {
      headerName: 'Breakdown', field: 'employeeId', flex: 1.15, minWidth: 155, sortable: false, filter: false,
      headerClass: 'lb-col-action', cellClass: 'lb-cell-action',
      cellRenderer: () => `<button type="button" class="lb-breakdown-btn">
        <span>View breakdown</span>
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12h14"/><path d="m12 5 7 7-7 7"/></svg>
      </button>`,
      onCellClicked: (p: any) => this.openBalanceBreakdown(p.data),
    },
  ];

  defaultColDef: ColDef = {
    flex: 1,
    minWidth: 150,
    filter: true,
    sortable: true
  };

  gridOptions: GridOptions = {
    theme: 'legacy' as const
  };

  balanceSearch = signal('');
  balanceDefaultColDef: ColDef = {
    flex: 1,
    minWidth: 110,
    filter: true,
    sortable: true,
    resizable: true,
  };
  balanceGridOptions: GridOptions = {
    theme: 'legacy' as const,
  };

  // Leave lists run to hundreds of rows once historic leave is imported.
  leavePageSizes = [20, 50, 100, 200];

  // Grid / UI State
  viewMode = signal<'grid' | 'list'>('grid');
  months = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  years = [2024, 2025, 2026, 2027, 2028];
  selectedMonth = signal<number>(new Date().getMonth());
  selectedYear = signal<number>(new Date().getFullYear());

  monthlyGrid = signal<DayStatus[]>([]);
  totalPresent = signal<number>(0);
  totalWorkingDays = signal<number>(0);

  rowClassRules = {
    'row-approved': (params: any) => params.data && params.data.status === 'APPROVED',
    'row-rejected': (params: any) => params.data && params.data.status === 'REJECTED'
  };

  // HR Target Employee Selection & Day Log Modal State
  /**
   * 17 Nov 2026: set when shown inside an employee profile's Attendance tab.
   * Shows only that person's month strip — same look as My Attendance.
   */
  @Input() profileEmployeeId: number | null = null;
  /** Which profile tab this instance serves (17 Nov 2026). */
  @Input() profileTab: 'attendance' | 'leave' = 'attendance';
  /** That person's approved/pending leave, used instead of mine in profile mode. */
  profileRequests = signal<LeaveRequest[]>([]);
  profileRequestsLoading = signal(true);

  selectedAttendanceEmployeeId = signal<number | null>(null);
  isLoadingTimesheet = signal(false);

  isDayDetailsModalOpen = signal<boolean>(false);
  isGpsModalOpen = signal<boolean>(false);
  gpsModalData = signal<{title: string, lat: number, lng: number} | null>(null);

  openGpsModal(title: string, lat: number, lng: number) {
    this.gpsModalData.set({ title, lat, lng });
    this.isGpsModalOpen.set(true);
  }

  getMapUrl(lat: number | undefined, lng: number | undefined): SafeResourceUrl {
    if (!lat || !lng) return this.sanitizer.bypassSecurityTrustResourceUrl('');
    // Use OpenStreetMap via Leaflet or simple embed for coordinates
    const url = `https://maps.google.com/maps?q=${lat},${lng}&t=&z=15&ie=UTF8&iwloc=&output=embed`;
    return this.sanitizer.bypassSecurityTrustResourceUrl(url);
  }
  selectedDayDetails = signal<any | null>(null);

  selectedAttendanceEmployee = computed(() => {
    const empId = this.selectedAttendanceEmployeeId();
    if (!empId) return null;
    return this.employees().find(e => e.id === empId) || null;
  });

  /**
   * Loads exactly the month the grid is showing.
   *
   * The endpoint used to return the employee's entire history on every call —
   * hundreds of rows, each carrying a duplicate copy of the employee record —
   * which the grid then filtered down to about thirty. Asking for the month
   * directly is roughly a tenth of the data, and it means navigating past the
   * server's default window still works.
   */
  private loadTimesheetHistory() {
    const year = Number(this.selectedYear());
    const month = Number(this.selectedMonth()); // 0-indexed
    const from = this.getLocalDateString(new Date(year, month, 1));
    const to = this.getLocalDateString(new Date(year, month + 1, 0));

    const empId = this.selectedAttendanceEmployeeId();
    const request = empId === null
      ? this.attendanceService.getMyHistory(from, to)
      : this.attendanceService.getEmployeeHistory(empId, from, to);

    this.isLoadingTimesheet.set(true);
    request.subscribe({
      next: (res: any) => {
        this.myHistory.set(res);
        this.generateGrid();
        this.isLoadingTimesheet.set(false);
      },
      error: () => this.isLoadingTimesheet.set(false)
    });
  }

  /**
   * Raising an attendance issue hands off to the ticket form rather than
   * duplicating it here: the ticket carries evidence, routing to HR and its own
   * validation, none of which belongs on the attendance screen.
   *
   * Only offered for your own record. The server takes the reporter from the
   * token, so reporting while looking at a colleague's month would file a
   * complaint about them under your name.
   */
  get isViewingOwnAttendance(): boolean {
    return !this.selectedAttendanceEmployeeId();
  }

  reportAttendanceIssue() {
    const day = this.selectedDayDetails()?.day;
    if (!day?.date) return;
    const date = this.getLocalDateString(new Date(day.date));
    this.closeDayDetailsModal();
    this.router.navigate(['/crm/tickets'], {
      queryParams: { report: 'attendance', date },
    });
  }

  openDayDetailsModal(day: DayStatus) { console.log("Clicked day:", day); 
    if (day.isFuture) return;

    const dateString = this.getLocalDateString(day.date);
    const log = this.myHistory().find(l => this.getBackendDateString(l.date) === dateString);
    const leaveSource = this.profileEmployeeId ? this.profileRequests() : (this.isViewingOwnAttendance ? this.myRequests() : []);
    const leave = leaveSource.find(r => {
      const s = this.getBackendDateString(r.startDate);
      const e = this.getBackendDateString(r.endDate);
      return r.status === 'APPROVED' && dateString >= s && dateString <= e;
    });
    const holiday = this.holidays().find(h => this.getBackendDateString(h.date) === dateString);

    let targetEmpName = 'My Attendance Log';
    let targetEmpDept = 'Employee Profile';
    let targetAvatarUrl = null;
    if (this.selectedAttendanceEmployeeId()) {
      const emp = this.employees().find(e => e.id === this.selectedAttendanceEmployeeId());
      if (emp) {
        targetEmpName = emp.lastName ? `${emp.firstName} ${emp.lastName}` : emp.firstName;
        targetEmpDept = emp.department?.name || 'Department';
        targetAvatarUrl = emp.avatarUrl;
      }
    } else {
      const currentUser = this.authService.currentUser();
      if (currentUser) {
        targetEmpName = `${currentUser.firstName || ''} ${currentUser.lastName || ''}`.trim() || currentUser.email;
        targetEmpDept = currentUser.role;
        targetAvatarUrl = currentUser.employee?.avatarUrl || null;
      }
    }

    let clockIn12 = '-';
    let clockOut12 = '-';
    let durationStr = '-';
    let clockInLat = null;
    let clockInLng = null;
    let clockOutLat = null;
    let clockOutLng = null;

    if (log) {
      if (log.clockIn) {
        const inDate = new Date(log.clockIn);
        clockIn12 = inDate.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: true });
        clockInLat = log.clockInLat;
        clockInLng = log.clockInLng;
      }
      if (log.clockOut) {
        const outDate = new Date(log.clockOut);
        clockOut12 = outDate.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: true });
        clockOutLat = log.clockOutLat;
        clockOutLng = log.clockOutLng;
      }
      if (log.clockIn && log.clockOut) {
        const diffMs = new Date(log.clockOut).getTime() - new Date(log.clockIn).getTime();
        const hours = Math.floor(diffMs / (1000 * 60 * 60));
        const mins = Math.floor((diffMs % (1000 * 60 * 60)) / (1000 * 60));
        // On an auto-closed day the clock-out is the 23:00 cutoff, not a
        // departure, so the span it closes is an upper bound rather than time
        // anyone actually stood behind.
        durationStr = log.autoClockedOut
          ? `up to ${hours} hrs ${mins} mins`
          : `${hours} hrs ${mins} mins`;
      }
    }

    this.selectedDayDetails.set({
      day,
      log,
      leave,
      holiday,
      employeeName: targetEmpName,
      employeeDept: targetEmpDept,
      employeeAvatarUrl: targetAvatarUrl,
      clockIn12,
      clockOut12,
      durationStr,
      clockInLat,
      clockInLng,
      clockOutLat,
      clockOutLng,
      clockInAddress: '',
      clockOutAddress: ''
    });
    this.isDayDetailsModalOpen.set(true);

    if (clockInLat && clockInLng) {
      this.reverseGeocode(clockInLat, clockInLng).then(address => {
        const current = this.selectedDayDetails();
        if (current && address) {
          this.selectedDayDetails.set({ ...current, clockInAddress: address });
        }
      });
    }
    if (clockOutLat && clockOutLng) {
      this.reverseGeocode(clockOutLat, clockOutLng).then(address => {
        const current = this.selectedDayDetails();
        if (current && address) {
          this.selectedDayDetails.set({ ...current, clockOutAddress: address });
        }
      });
    }
  }

  private async reverseGeocode(lat: number, lng: number): Promise<string> {
    try {
      const res = await fetch(
        `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${lat}&lon=${lng}&zoom=18`,
        { headers: { 'Accept-Language': 'en' } }
      );
      if (res.ok) {
        const data = await res.json();
        return data.display_name || '';
      }
    } catch (err) {
      // ignore, fall back to raw coordinates
    }
    return '';
  }

  closeDayDetailsModal() {
    this.isDayDetailsModalOpen.set(false);
    this.selectedDayDetails.set(null);
  }

  currentTime = signal<Date>(new Date());
  private timerInterval: any;

  /**
   * The employee's branch weekly offs (e.g. "0,6:even" = Sundays plus 2nd and
   * 4th Saturday). Null until loaded, when Saturday+Sunday is assumed as before.
   */
  myWeeklyOffs = signal<string | null>(null);

  /** Your shift's working days, and your roster: `YYYY-MM-DD` → day off. */
  myShiftDays = signal<string | null>(null);
  myRoster = signal<Map<string, boolean>>(new Map());

  /** The payroll rule (15 Oct 2026): your roster, then your shift, then your branch. */
  private isOffDay(date: Date): boolean {
    const rule = this.myWeeklyOffs();
    if (rule === null && !this.myRoster().size) return date.getDay() === 0 || date.getDay() === 6;
    const key = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
    return isRestDay(date, this.myRoster().get(key), this.myShiftDays(), rule);
  }

  /** A year back and two months ahead, enough for the calendars on this page. */
  private loadMyRoster() {
    const d = (x: Date) => `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`;
    const from = new Date(); from.setDate(from.getDate() - 330);
    const to = new Date(); to.setDate(to.getDate() + 60);
    this.attendanceService.getMyRosterDays(d(from), d(to)).subscribe({
      next: (rows) => {
        this.myRoster.set(new Map(rows.map((r) => [r.date, r.isDayOff])));
        this.generateGrid();
      },
      error: () => {},
    });
  }

  ngOnInit() {
    if (this.profileEmployeeId) {
      this.activeTab.set(this.profileTab === 'leave' ? 'leave' : 'attendance');
      if (this.profileTab === 'leave') {
        this.leaveSection.set('application');
        this.masterDataService.getLeaveTypes().subscribe({ next: (t: any) => this.leaveTypes.set(t), error: () => {} });
      }
      this.selectedAttendanceEmployeeId.set(Number(this.profileEmployeeId));
      // That person's weekly off, not the viewer's.
      this.employeeService.getProfile(this.profileEmployeeId).subscribe({
        next: (p: any) => {
          const own = (p?.weeklyOffs ?? '').trim();
          this.myWeeklyOffs.set(own ? own : (p?.branch ? (p.branch.weeklyOffs ?? '') : null));
          this.myShiftDays.set(own ? null : (p?.shift?.workingDays ?? null));
          this.generateGrid();
        },
        error: () => {},
      });
      // Their leave and roster days off, so the strip matches their own My Attendance.
      const pid = Number(this.profileEmployeeId);
      this.loadProfileRequests();
      const d = (x: Date) => `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`;
      const rFrom = new Date(); rFrom.setDate(rFrom.getDate() - 330);
      const rTo = new Date(); rTo.setDate(rTo.getDate() + 60);
      this.attendanceService.getEmployeeRosterDays(pid, d(rFrom), d(rTo)).subscribe({
        next: (rows) => { this.myRoster.set(new Map(rows.map((r) => [r.date, r.isDayOff]))); this.generateGrid(); },
        error: () => {},
      });
      this.loadTimesheetHistory();
      this.loadHolidays();
      return;
    }
    this.loadMyProbation();
    // Deep link from the ticket form: ?regularize=1 opens the request form.
    if (this.route.snapshot.queryParamMap.get('regularize')) {
      setTimeout(() => this.openRegularizationModal(), 300);
    }
    // #29 (19 Nov 2026): Leave Quota Report "Manage" → open Assign Leave Balance
    // (Individual) for that person. Super Admin only.
    const assignFor = this.route.snapshot.queryParamMap.get('assign');
    this.assignReturnTo = this.route.snapshot.queryParamMap.get('from');
    if (this.route.snapshot.queryParamMap.has('assign') && this.authService.currentUser()?.role === 'SUPERADMIN') {
      const yr = this.route.snapshot.queryParamMap.get('year');
      setTimeout(() => {
        this.assignToAll.set(false);
        if (yr) this.assignYear.set(yr as any);
        this.selectedEmployeeId.set(assignFor ? String(assignFor) : '');
        this.isAssignModalOpen.set(true);
        if (assignFor) this.loadQuotaGrid();
      }, 300);
    }
    // Deep link from the dashboard's "Apply Leave": ?apply=1 opens the leave form.
    if (this.route.snapshot.queryParamMap.get('apply')) {
      setTimeout(() => this.openRequestModal(), 300);
    }
    this.employeeService.getMyProfile().subscribe({
      next: (p: any) => {
        // My own weekly off wins over the shift and branch (21 Oct 2026).
        const own = (p?.weeklyOffs ?? '').trim();
        this.myWeeklyOffs.set(own ? own : (p?.branch ? (p.branch.weeklyOffs ?? '') : null));
        this.myShiftDays.set(own ? null : (p?.shift?.workingDays ?? null));
        this.generateGrid();
        this.loadMyRoster();
      },
      error: () => {},
    });

    // §Att9: whether to offer applying on somebody else's behalf. Asked of the
    // server rather than inferred from the role, because a delegate holding no
    // special role may also be allowed.
    if (this.isAdmin()) {
      this.loadOnBehalfEmployees();
    }

    this.route.paramMap.subscribe(params => {
      const tab = params.get('tab');
      if (tab === 'timesheets' || tab === 'attendance') {
        this.activeTab.set('attendance');
      } else if (tab === 'leave' || tab === 'me' || tab === 'leaves' || tab === 'my-leaves' || tab === 'request') {
        this.activeTab.set('leave');
        this.leaveSection.set('application');
      } else if (tab === 'regularizations') {
        this.activeTab.set('leave');
        this.leaveSection.set('regularizations');
        this.loadPendingRegularizations();
      } else if (tab === 'balances' || tab === 'approvals' || tab === 'team-approvals') {
        this.activeTab.set('leave');
        this.leaveSection.set(tab === 'balances' ? 'balances' : 'application');
        if (tab === 'balances') {
          this.loadAdminData();
        } else {
          this.loadLeaveApplicationData();
          if (this.isAdmin()) this.loadAdminData();
          if (!this.isAdmin()) this.loadManagerData();
        }
      } else if (tab === 'shifts' || tab === 'holidays') {
        this.activeTab.set(tab);
      } else if (tab === 'timeline') {
        this.activeTab.set('timeline');
        this.loadTeamTimeline();
      } else if (tab === 'my-shift') {
        this.activeTab.set('my-shift');
        this.loadMyShift();
      } else {
        this.activeTab.set('attendance');
      }
    });

    this.timerInterval = setInterval(() => {
      this.currentTime.set(new Date());
    }, 1000);

    this.systemSettingsService.getSettings().subscribe({
      next: (res) => this.shiftRosterVisible.set(!!res.shiftRosterVisibleToEmployees),
      error: () => this.shiftRosterVisible.set(false)
    });

    this.loadData();
  }

  loadMyShift() {
    this.isLoadingMyShift.set(true);
    this.shiftsService.getMyShift().subscribe({
      next: (res) => {
        this.myShift.set(res);
        this.isLoadingMyShift.set(false);
      },
      error: () => this.isLoadingMyShift.set(false)
    });
  }

  ngOnDestroy() {
    if (this.timerInterval) {
      clearInterval(this.timerInterval);
    }
  }

  /** Profile mode: that person's leave requests (every status). */
  private loadProfileRequests() {
    if (!this.profileEmployeeId) return;
    this.leavesService.getEmployeeRequests(Number(this.profileEmployeeId)).subscribe({
      next: (rows) => { this.profileRequests.set(rows || []); this.profileRequestsLoading.set(false); this.generateGrid(); },
      error: () => this.profileRequestsLoading.set(false),
    });
  }

  loadData() {
    if (this.profileEmployeeId) {
      // After approve / reject / cancel inside a profile tab.
      this.loadProfileRequests();
      this.loadTimesheetHistory();
      return;
    }
    this.attendanceService.getTodayAttendance().subscribe((res: any) => this.todayAttendance.set(res));
    this.loadTimesheetHistory();
    this.attendanceService.getMyRegularizations().subscribe((res: any) => this.myRegularizations.set(res));
    this.loadHolidays();

    // Do not download every HR/admin dataset on every page refresh.  Those lists
    // can be large and previously competed for the two available DB connections.
    if (this.activeTab() === 'leave') {
      if (this.leaveSection() === 'application') {
        this.loadLeaveApplicationData();
        if (this.isAdmin()) this.loadAdminData();
        if (!this.isAdmin()) this.loadManagerData();
      }
      else if (this.leaveSection() === 'approvals' || this.leaveSection() === 'balances') this.loadAdminData();
      else if (this.leaveSection() === 'team-approvals') this.loadManagerData();
    } else {
      this.loadMyLeaveRequestsForGrid();
    }
  }

  private loadMyLeaveRequestsForGrid() {
    if (this.myLeaveRequestsLoaded) return;
    this.leavesService.getMyRequests().subscribe({
      next: (requests: any) => {
        this.myLeaveRequestsLoaded = true;
        this.myRequests.set(requests);
        this.generateGrid();
      },
    });
  }

  private loadLeaveApplicationData() {
    if (this.leaveApplicationLoading) return;
    this.leaveApplicationLoading = true;
    this.isLoadingBalances.set(true);
    this.isLoadingRequests.set(true);
    forkJoin({
      balances: this.leavesService.getMyBalances(),
      requests: this.leavesService.getMyRequests(),
      leaveTypes: this.masterDataService.getLeaveTypes(),
    }).subscribe({
      next: ({ balances, requests, leaveTypes }: any) => {
        this.myBalances.set(balances);
        this.myBalancesChecked.set(true);
        this.myRequests.set(requests);
        this.myLeaveRequestsLoaded = true;
        this.leaveTypes.set(leaveTypes);
      },
      error: () => {
        this.isLoadingBalances.set(false);
        this.isLoadingRequests.set(false);
        this.leaveApplicationLoading = false;
      },
      complete: () => {
        this.isLoadingBalances.set(false);
        this.isLoadingRequests.set(false);
        this.leaveApplicationLoading = false;
      },
    });
  }

  loadHolidays() {
    if (this.holidaysLoading) return;
    this.holidaysLoading = true;
    this.isLoadingHolidays.set(true);
    this.masterDataService.getHolidays().subscribe({
      next: (res: any) => {
        this.holidays.set(res);
        this.generateGrid();
        this.isLoadingHolidays.set(false);
        this.holidaysLoading = false;
      },
      error: () => {
        this.isLoadingHolidays.set(false);
        this.holidaysLoading = false;
      }
    });
  }

  /** HR / admin queue of attendance corrections awaiting a decision. */
  loadPendingRegularizations() {
    this.ensureShiftsLoaded();
    this.isLoadingRegularizations.set(true);
    this.attendanceService.getPendingRegularizations('ALL').subscribe({
      next: (res: any) => {
        this.allRegularizations.set(res || []);
        this.isLoadingRegularizations.set(false);
      },
      error: () => {
        this.allRegularizations.set([]);
        this.isLoadingRegularizations.set(false);
      },
    });
  }

  loadAdminData() {
    const isBalancesPage = this.leaveSection() === 'balances';
    const kind = isBalancesPage ? 'balances' : 'requests';
    // Restored: this queue stopped loading in an earlier refactor, so the
    // "Pending Regularizations" table was always empty.
    if (this.isAdmin() && !isBalancesPage) this.loadPendingRegularizations();
    if (!this.isAdmin() || this.adminDataLoading === kind) return;
    this.adminDataLoading = kind;
    const year = new Date().getFullYear();
    this.isLoadingBalances.set(true);
    this.isLoadingLeaveApprovals.set(true);
    this.isLoadingEmployees.set(true);
    const pageData$ = isBalancesPage
      ? forkJoin({
          balances: this.leavesService.getAllBalances(year),
          employees: this.employeeService.getEmployeesBasicList(),
          leaveTypes: this.masterDataService.getLeaveTypes(),
          // Pending requests, to show applied-but-not-approved days (19 Nov 2026).
          requests: this.leavesService.getRequests(),
        })
      : forkJoin({
          requests: this.leavesService.getRequests(),
          leaveTypes: this.masterDataService.getLeaveTypes(),
        });
    (pageData$ as any).subscribe({
      next: (data: any) => {
        if (isBalancesPage) {
          this.allBalances.set(data.balances);
          this.employees.set(data.employees);
          this.allRequests.set(data.requests || []);
        } else {
          this.allRequests.set(data.requests);
        }
        this.leaveTypes.set(data.leaveTypes);
      },
      complete: () => {
        this.isLoadingBalances.set(false);
        this.isLoadingLeaveApprovals.set(false);
        this.isLoadingEmployees.set(false);
        if (this.adminDataLoading === kind) this.adminDataLoading = null;
      },
      error: () => {
        this.isLoadingBalances.set(false);
        this.isLoadingLeaveApprovals.set(false);
        this.isLoadingEmployees.set(false);
        if (this.adminDataLoading === kind) this.adminDataLoading = null;
      },
    });
  }

  loadManagerData() {
    if (this.isAdmin() || this.managerDataLoading) return;
    this.managerDataLoading = true;
    this.isLoadingManagerRequests.set(true);
    this.leavesService.getManagerRequests().subscribe({
      next: (res: any) => {
        this.managerRequests.set(res);
        this.isLoadingManagerRequests.set(false);
        this.managerDataLoading = false;
      },
      error: () => {
        this.isLoadingManagerRequests.set(false);
        this.managerDataLoading = false;
      }
    });
  }

  onPeriodChange() {
    this.loadTimesheetHistory();
  }

  prevMonth() {
    let m = this.selectedMonth() - 1;
    let y = this.selectedYear();
    if (m < 0) {
      m = 11;
      y--;
    }
    this.selectedMonth.set(m);
    this.selectedYear.set(y);
    this.loadTimesheetHistory();
  }

  nextMonth() {
    let m = this.selectedMonth() + 1;
    let y = this.selectedYear();
    if (m > 11) {
      m = 0;
      y++;
    }
    this.selectedMonth.set(m);
    this.selectedYear.set(y);
    this.loadTimesheetHistory();
  }

  jumpToCurrentMonth() {
    const today = new Date();
    this.selectedMonth.set(today.getMonth());
    this.selectedYear.set(today.getFullYear());
    this.loadTimesheetHistory();
  }

  private getLocalDateString(date: Date): string {
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, '0');
    const d = String(date.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  private getBackendDateString(dateStr: string | Date): string {
    // If it's already a Date, just use it. If it's a string from backend, parse it.
    // Backend returns '2026-07-30T00:00:00.000Z'
    const d = new Date(dateStr);
    return d.toISOString().split('T')[0];
  }

  setViewMode(mode: 'grid' | 'list') {
    this.viewMode.set(mode);
  }

  generateGrid() {
    const year = Number(this.selectedYear());
    const month = Number(this.selectedMonth()); // 0-indexed

    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const today = new Date();
    today.setHours(0,0,0,0);
    
    let presentCount = 0;
    let workingDaysCount = 0;
    
    const newGrid: DayStatus[] = [];

    const weekdays = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    const hols = this.holidays();
    const logs = this.myHistory();
    // A pending request is still a declared absence. Showing it in the
    // employee's own calendar prevents a submitted leave day from looking
    // indistinguishable from an unexplained absence while it awaits review.
    const reqs = this.profileEmployeeId
      ? this.profileRequests().filter(r => ['APPROVED', 'PENDING'].includes(r.status))
      : this.isViewingOwnAttendance
      ? this.myRequests().filter(r => ['APPROVED', 'PENDING'].includes(r.status))
      : [];

    for (let day = 1; day <= daysInMonth; day++) {
      const date = new Date(year, month, day);
      const isToday = date.getTime() === today.getTime();
      const dateString = this.getLocalDateString(date);
      const isFuture = date > today;
      const dayOfWeek = date.getDay();
      // The branch's weekly offs — e.g. only the 2nd and 4th Saturday.
      const isWeekend = this.isOffDay(date);
      
      const weekdayStr = weekdays[dayOfWeek];

      let status: DayStatus['status'] = 'Empty';
      let tooltip = '';
      let clockInStr = '';
      let clockOutStr = '';
      let clockInLat: number | null = null;
      let clockInLng: number | null = null;
      let clockOutLat: number | null = null;
      let clockOutLng: number | null = null;

      const upcomingHoliday = isFuture
        ? hols.find(h => this.getBackendDateString(h.date) === dateString)
        : undefined;

      const leave = reqs.find(r => {
        const s = this.getBackendDateString(r.startDate);
        const e = this.getBackendDateString(r.endDate);
        return dateString >= s && dateString <= e;
      });

      if (upcomingHoliday) {
        // An upcoming holiday is already known — show it instead of a blank
        // day that reads like an ordinary working day.
        status = 'Holiday';
        tooltip = `${upcomingHoliday.name} (upcoming)`;
      } else if (isFuture) {
        if (leave) {
          status = 'On Leave';
          tooltip = leave.leaveType.name;
        } else if (isWeekend) {
          status = 'Day Off';
          tooltip = 'Weekend';
        } else {
          status = 'Empty';
        }
      } else {
        // Find if holiday
        const holiday = hols.find(h => this.getBackendDateString(h.date) === dateString);
        
        // Find attendance
        const log = logs.find(l => this.getBackendDateString(l.date) === dateString);

        // An explicit leave row has no clock-in by design. Handle it before
        // the worked-day branch so it cannot fall through to "Absent".
        if (log?.status === 'ON_LEAVE') {
          status = 'On Leave';
          tooltip = 'On Leave';
          if (!isWeekend) workingDaysCount++;
        }
        // 18 Dec 2026: a day saved as Present / Half Day with no punch — an
        // approved regularization or a Team Timeline correction. The admin grid
        // already shows these as worked; this view fell through to "Absent".
        else if (log && !log.clockIn && (log.status === 'PRESENT' || log.status === 'HALF_DAY')) {
          status = log.status === 'HALF_DAY' ? 'Half Day' : 'Present';
          tooltip = log.status === 'HALF_DAY' ? 'Half Day (set by HR / regularization)' : 'Present (approved regularization / set by HR)';
        }
        else if (log && log.clockIn) {
          const clockInDate = new Date(log.clockIn);

          // The server's verdict, as the admin view shows it. It measured the
          // day against the right shift or field visit, and an admin may have
          // corrected it since — recomputing here from fixed hours disagreed
          // with both.
          const isHalfDay = log.status === 'HALF_DAY';
          const isLate = !!log.isLate;

          // A holiday worked is recorded, never late or a half day (B1).
          // 1 Dec 2026: a saved Absent (outside-office clock-in/out rejected or
          // still waiting for approval) is what payroll uses — show it here too.
          const savedAbsent = log.status === 'ABSENT' && !holiday;
          // 21 Dec 2026: outside-office visit still waiting for Super Admin = "On Meeting",
          // same as All Attendance (Present once approved, Absent if rejected).
          const pendingVisit = (log as any).geofenceApproval === 'PENDING';
          if (pendingVisit) status = 'On Meeting';
          else if (savedAbsent) status = 'Absent';
          else if (holiday) status = 'Present';
          else if (isHalfDay) status = 'Half Day';
          else if (isLate) status = 'Late';
          else status = 'Present';

          const inStr = clockInDate.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: true });
          const outStr = log.clockOut ? new Date(log.clockOut).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: true }) : '...';
          let locText = '';
          if (log.clockInLat && log.clockInLng) {
            locText = ` 📍 ${log.clockInLat.toFixed(5)}, ${log.clockInLng.toFixed(5)}`;
          }
          tooltip = `In: ${inStr} - Out: ${outStr}${locText} (Click for details)`;
          if (holiday) tooltip = `Worked on holiday (${holiday.name}) · ${tooltip}`;
          if (pendingVisit) tooltip = `On meeting — visit awaiting approval · ${tooltip}`;
          else if (savedAbsent) tooltip = `${this.absentReason(log)} · ${tooltip}`;
          // Point 3 (4 Dec 2026): say where a half day came from.
          const leaveHalf = leave && this.leaveHalfPeriodOn(leave, dateString);
          if (leaveHalf) tooltip = `Half day · Leave (${leave.leaveType?.name || 'Leave'} · ${leaveHalf === 'PM' ? 'Afternoon off' : 'Morning off'}) · ${tooltip}`;
          else if (isHalfDay && !holiday && !savedAbsent) {
            const note = String(log.clockOutReviewNote || '');
            const why = note.startsWith('Corrected to Half Day') ? note.replace(/^Corrected to Half Day /, 'Marked ')
              : log.isEarlyLeave ? `Early clock-out (${outStr})` : `Late clock-in (${inStr})`;
            tooltip = `Half day · ${why} · ${tooltip}`;
          }
          
          clockInStr = inStr;
          clockOutStr = log.clockOut ? outStr : '';
          clockInLat = log.clockInLat;
          clockInLng = log.clockInLng;
          clockOutLat = log.clockOutLat;
          clockOutLng = log.clockOutLng;

          if (!isWeekend && !holiday) workingDaysCount++; // if they worked on weekend, does it increase working days? yes, they worked.
        } 
        else if (holiday) {
          status = 'Holiday';
          tooltip = holiday.name;
        }
        else if (leave) {
          status = 'On Leave';
          tooltip = leave.leaveType.name;
          if (!isWeekend) workingDaysCount++; // Usually working days denominator includes paid leave, or excludes? We'll just count working days as weekdays.
        }
        else if (isWeekend) {
          status = 'Day Off';
          tooltip = 'Weekend';
        }
        else {
          // Past weekday, no log, no leave, no holiday -> Absent
          status = 'Absent';
          tooltip = 'Absent';
          workingDaysCount++; // they should have worked
        }

        // If they worked on weekend/holiday, ensure it counts towards workingDays
        if (log && log.clockIn && (isWeekend || holiday)) {
          if (isWeekend) tooltip += ' (Comp Off eligible)';
          if (holiday) tooltip += ' (Comp Off eligible)';
        }
      }

      newGrid.push({
        date,
        dayNumber: day,
        weekdayStr,
        status,
        tooltip,
        isFuture,
        isToday,
        clockInStr,
        clockOutStr,
        clockInLat,
        clockInLng,
        clockOutLat,
        clockOutLng
      });
    }

    // Recalculate accurate working days (weekdays not holiday + weekend days actually worked)
    let totalWd = 0;
    let totalP = 0;
    for (const d of newGrid) {
      if (!d.isFuture) {
        const isWeekend = this.isOffDay(d.date);
        const isHol = d.status === 'Holiday';
        const worked = ['Present', 'Late', 'Half Day'].includes(d.status);

        // Same basis as the admin grid: leave days sit outside the fraction.
        if (d.status === 'On Leave') continue;
        if (!isWeekend && !isHol) {
          totalWd++;
        } else if (worked) {
          // worked on off day
          totalWd++;
        }

        if (worked) totalP++;
      }
    }

    this.totalWorkingDays.set(totalWd);
    this.totalPresent.set(totalP);
    this.monthlyGrid.set(newGrid);
    this.scrollToCurrentDay();
  }

  scrollToCurrentDay(): void {
    setTimeout(() => {
      const todayCol = document.querySelector('.day-col.is-today');
      if (todayCol) {
        todayCol.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'center' });
      }
    }, 100);
  }

  exportToCsv() {
    const grid = this.monthlyGrid();
    if (!grid.length) return;

    let empName = 'My';
    if (this.selectedAttendanceEmployeeId()) {
      const emp = this.employees().find(e => e.id === this.selectedAttendanceEmployeeId());
      if (emp) {
        empName = emp.lastName ? `${emp.firstName} ${emp.lastName}` : emp.firstName;
      }
    }

    let csv = 'Employee,Date,Day,Status,Clock In,Clock Out,Notes\n';
    for (const d of grid) {
      csv += `"${empName}",${this.getLocalDateString(d.date)},${d.weekdayStr},${d.status},"${d.clockInStr || ''}","${d.clockOutStr || ''}","${d.tooltip || ''}"\n`;
    }

    const blob = new Blob([csv], { type: 'text/csv' });
    const url = window.URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${empName.replace(/\s+/g, '_')}_Attendance_${this.months[this.selectedMonth()]}_${this.selectedYear()}.csv`;
    a.click();
    window.URL.revokeObjectURL(url);
  }

  exportHolidaysCsv(): void {
    const rows = [['holiday_name', 'date'], ...this.filteredHolidays().map((holiday: any) => [holiday.name, String(holiday.date).slice(0, 10)])];
    this.downloadCsv(rows, 'company-holidays.csv');
  }

  exportLeaveRequestsCsv(): void {
    const rows = [['request_id', 'employee_id', 'applicant', 'leave_type', 'start_date', 'end_date', 'half_day', 'status', 'reason']];
    const requests = this.filteredLeaveApplications();
    for (const request of requests) {
      const employee: any = request.employee;
      rows.push([String(request.id), String(request.employeeId), `${employee?.firstName ?? ''} ${employee?.lastName ?? ''}`.trim(), request.leaveType?.name || '', String(request.startDate).slice(0, 10), String(request.endDate).slice(0, 10), request.isHalfDay ? 'true' : 'false', request.status, request.reason || '']);
    }
    this.downloadCsv(rows, 'leave-requests.csv');
    this.toast.success(`Exported ${requests.length} leave request${requests.length === 1 ? '' : 's'}`);
  }

  exportLeaveBalancesCsv(): void {
    const rows = [['employee_id', 'employee_name', 'leave_type_id', 'leave_type', 'allocated', 'used', 'year']];
    for (const balance of this.filteredBalanceRecords()) {
      const employee: any = balance.employee;
      rows.push([String(balance.employeeId), `${employee?.firstName ?? ''} ${employee?.lastName ?? ''}`.trim(), String(balance.leaveTypeId), balance.leaveType?.name || '', String(balance.allocated), String(balance.used), String(balance.year)]);
    }
    this.downloadCsv(rows, 'leave-balances.csv');
    this.toast.success(`Exported ${this.filteredBalanceRecords().length} leave balance record${this.filteredBalanceRecords().length === 1 ? '' : 's'}`);
  }

  downloadLeaveBalanceTemplate(): void {
    this.downloadCsv([['employee_id', 'leave_type_id', 'allocated', 'year'], ['123', '4', '12', String(new Date().getFullYear())]], 'leave-balance-import-template.csv');
  }

  async importLeaveBalancesCsv(event: Event): Promise<void> {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0]; input.value = '';
    if (!file) return;
    const csvRows = await this.readImportCsv(file);
    if (!csvRows) return;
    const rows = csvRows.slice(1).map(([employeeId, leaveTypeId, allocated, year]) => ({ employeeId: Number(employeeId), leaveTypeId: Number(leaveTypeId), allocated: Number(allocated), year: Number(year) }))
      .filter((row) => Number.isInteger(row.employeeId) && Number.isInteger(row.leaveTypeId) && Number.isFinite(row.allocated) && Number.isInteger(row.year));
    if (!rows.length) { this.toast.error('No valid balance rows found. Expected columns: employee_id, leave_type_id, allocated, year.'); return; }
    if (!confirm(`Set ${rows.length} leave balance${rows.length === 1 ? '' : 's'} from this CSV?`)) return;
    try {
      for (const row of rows) await firstValueFrom(this.leavesService.assignBalance({ ...row, bulk: true }));
      this.toast.success(`Imported ${rows.length} leave balance${rows.length === 1 ? '' : 's'}`);
      this.loadAdminData();
    } catch (error: any) { this.toast.error(error?.error?.message || 'Could not import leave balances.'); }
  }

  downloadLeaveRequestTemplate(): void {
    this.downloadCsv([['employee_id', 'leave_type_id', 'start_date', 'end_date', 'reason'], ['123', '4', '2026-10-12', '2026-10-14', 'Planned leave']], 'leave-request-import-template.csv');
  }

  async importLeaveRequestsCsv(event: Event): Promise<void> {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0]; input.value = '';
    if (!file) return;
    const csvRows = await this.readImportCsv(file);
    if (!csvRows) return;
    const rows = csvRows.slice(1).map(([employeeId, leaveTypeId, startDate, endDate, reason]) => ({ employeeId: Number(employeeId), leaveTypeId: Number(leaveTypeId), startDate: (startDate || '').trim(), endDate: (endDate || '').trim(), reason: (reason || '').trim() || undefined }))
      .filter((row) => Number.isInteger(row.employeeId) && Number.isInteger(row.leaveTypeId) && /^\d{4}-\d{2}-\d{2}$/.test(row.startDate) && /^\d{4}-\d{2}-\d{2}$/.test(row.endDate));
    if (!rows.length) { this.toast.error('No valid leave request rows found. Expected columns: employee_id, leave_type_id, start_date, end_date, reason.'); return; }
    if (!confirm(`Create ${rows.length} pending leave request${rows.length === 1 ? '' : 's'}? They will still require approval.`)) return;
    try {
      for (const row of rows) await firstValueFrom(this.leavesService.requestLeaveOnBehalf(row));
      this.toast.success(`Imported ${rows.length} pending leave request${rows.length === 1 ? '' : 's'}`);
      this.loadAdminData();
      this.loadData();
    } catch (error: any) { this.toast.error(error?.error?.message || 'Could not import leave requests.'); }
  }

  downloadHolidayTemplate(): void {
    this.downloadCsv([['holiday_name', 'date'], ['New Year’s Day', '2027-01-01']], 'holiday-import-template.csv');
  }

  async importHolidaysCsv(event: Event): Promise<void> {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0]; input.value = '';
    if (!file) return;
    const csvRows = await this.readImportCsv(file);
    if (!csvRows) return;
    const rows = csvRows.slice(1)
      .map(([name, date]) => ({ name: (name || '').trim(), date: (date || '').trim() }))
      .filter((row) => row.name && /^\d{4}-\d{2}-\d{2}$/.test(row.date));
    if (!rows.length) {
      this.toast.error('No valid holiday rows found. Expected columns: holiday_name, date.');
      return;
    }
    if (!confirm(`Import ${rows.length} holiday${rows.length === 1 ? '' : 's'}?`)) return;
    try {
      await firstValueFrom(this.masterDataService.seedHolidays({ holidays: rows }));
      this.toast.success(`Imported ${rows.length} holiday${rows.length === 1 ? '' : 's'}`);
      this.loadHolidays();
    } catch (error: any) {
      this.toast.error(error?.error?.message || 'Could not import holidays.');
    }
  }

  private parseCsv(text: string): string[][] {
    return text.replace(/^\uFEFF/, '').trim().split(/\r?\n/).filter(Boolean).map((line) =>
      line.match(/(?:[^,\"]+|\"(?:[^\"]|\"\")*\")+/g)?.map((cell) => cell.replace(/^\"|\"$/g, '').replace(/\"\"/g, '\"').trim()) || [],
    );
  }

  private async readImportCsv(file: File): Promise<string[][] | null> {
    const maxImportBytes = 5 * 1024 * 1024;
    const maxImportRows = 2_000;
    if (file.size > maxImportBytes) {
      this.toast.error('This CSV is too large to import here. Split it into files smaller than 5 MB.');
      return null;
    }
    const rows = this.parseCsv(await file.text());
    if (rows.length - 1 > maxImportRows) {
      this.toast.error(`This CSV has more than ${maxImportRows.toLocaleString()} rows. Split it into smaller files.`);
      return null;
    }
    return rows;
  }

  private downloadCsv(rows: string[][], fileName: string): void {
    const csv = rows.map((row) => row.map((cell) => `"${String(cell ?? '').replace(/"/g, '""')}"`).join(',')).join('\r\n');
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8;' }));
    const a = document.createElement('a'); a.href = url; a.download = fileName; a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 0);
  }

  setTab(tab: string) {
    this.activeTab.set(tab);
    if (tab === 'attendance') {
      this.loadMyLeaveRequestsForGrid();
    }
    if (tab === 'balances' || tab === 'approvals') {
      this.loadAdminData();
    }
    if (tab === 'team-approvals') {
      this.loadManagerData();
    }
    if (tab === 'shifts') {
      this.loadShifts();
    }
    if (tab === 'timeline') {
      this.loadTeamTimeline();
    }
    if (tab === 'my-shift') {
      this.loadMyShift();
    }
    if (tab === 'holidays') {
      this.loadHolidays();
    }
    this.router.navigate(['/attendance', tab]);
  }

  setLeaveSection(section: 'application' | 'approvals' | 'team-approvals' | 'balances' | 'regularizations') {
    if (section === 'regularizations') {
      this.activeTab.set('leave');
      this.leaveSection.set('regularizations');
      this.loadPendingRegularizations();
      this.router.navigate(['/attendance', 'regularizations']);
      return;
    }
    const targetSection = section === 'balances' ? 'balances' : 'application';
    this.activeTab.set('leave');
    this.leaveSection.set(targetSection);
    if (targetSection === 'application') {
      this.loadLeaveApplicationData();
      if (this.isAdmin()) this.loadAdminData();
      if (!this.isAdmin()) this.loadManagerData();
    } else if (targetSection === 'balances') {
      this.loadAdminData();
    }
    const routeTab = targetSection === 'application' ? 'leaves' : targetSection;
    this.router.navigate(['/attendance', routeTab]);
  }

  openLeaveFilters(): void {
    this.filterDrawerOpen.set(true);
  }

  hasActiveLeaveFilters(): boolean {
    return !!(
      this.filterStartDate() || this.filterEndDate() || this.filterEmployeeQuery()
      || this.filterLeaveTypeId() || this.leaveStatusFilter()
      || this.approvalStatusFilter() !== 'PENDING' || this.urgencyFilter() !== 'ALL'
    );
  }

  hasActiveBalanceFilters(): boolean {
    return !!(this.filterEmployeeQuery() || this.filterLeaveTypeId());
  }

  hasActiveAttendanceFilters(): boolean {
    return !!(
      this.attendanceDateFilter() || this.attendanceDepartmentFilter()
      || this.attendanceStatusFilter() || this.attendanceFlagFilter()
      || this.attendanceSearch()
      || (this.selectedAttendanceEmployeeId() !== null)
      || this.selectedMonth() !== new Date().getMonth()
      || this.selectedYear() !== new Date().getFullYear()
    );
  }

  openAttendanceFilters(): void {
    this.filterDrawerOpen.set(true);
    if (this.canViewAllAttendance() && this.employees().length === 0 && !this.isLoadingEmployees()) {
      this.isLoadingEmployees.set(true);
      this.employeeService.getEmployeesBasicList().subscribe({
        next: (employees) => this.employees.set(employees),
        error: () => {
          this.isLoadingEmployees.set(false);
          this.toast.error('Could not load employees for attendance filters.');
        },
        complete: () => this.isLoadingEmployees.set(false),
      });
    }
  }

  applyAttendanceFilters(filters: AttendanceFilterValue): void {
    if (this.activeTab() === 'attendance') {
      const previousEmployeeId = this.selectedAttendanceEmployeeId();
      const previousMonth = this.selectedMonth();
      const previousYear = this.selectedYear();
      const employeeId = filters.filters['employee'];
      if (this.profileEmployeeId) {
        this.selectedAttendanceEmployeeId.set(Number(this.profileEmployeeId));
      } else if (employeeId) {
        this.selectedAttendanceEmployeeId.set(Number(employeeId));
      } else if (this.canViewAllAttendance()) {
        this.selectedAttendanceEmployeeId.set(null);
      }
      const selectedDate = filters.date || '';
      let month = filters.periodMonth ?? this.selectedMonth();
      let year = filters.periodYear ?? this.selectedYear();
      if (selectedDate) {
        const [dateYear, dateMonth] = selectedDate.split('-').map(Number);
        month = dateMonth - 1;
        year = dateYear;
      } else if (
        month !== previousMonth
        || year !== previousYear
      ) {
        this.attendanceDateFilter.set('');
      }
      this.selectedMonth.set(month);
      this.selectedYear.set(year);
      this.attendanceDateFilter.set(selectedDate);
      this.attendanceDepartmentFilter.set(filters.filters['department'] || '');
      this.attendanceStatusFilter.set(filters.filters['status'] || '');
      this.attendanceFlagFilter.set(filters.filters['flag'] || '');
      if (
        previousEmployeeId !== this.selectedAttendanceEmployeeId()
        || previousMonth !== this.selectedMonth()
        || previousYear !== this.selectedYear()
      ) {
        this.loadTimesheetHistory();
      }
      this.filterDrawerOpen.set(false);
      return;
    }

    this.filterStartDate.set(filters.startDate);
    this.filterEndDate.set(filters.endDate);
    this.filterEmployeeQuery.set(filters.employeeQuery);
    this.filterLeaveTypeId.set(filters.filters['leaveType'] || '');
    const status = filters.filters['status'] || '';
    this.urgencyFilter.set(filters.filters['urgency'] === 'EMERGENCY' ? 'EMERGENCY' : 'ALL');
    if (this.isAdmin() && this.leaveSection() !== 'balances') {
      this.approvalStatusFilter.set(
        status === 'PENDING' || status === 'APPROVED' || status === 'REJECTED' || status === 'CANCELLED'
          ? status
          : 'ALL',
      );
    } else {
      this.leaveStatusFilter.set(status);
    }

    this.filterDatePreset.set(filters.preset);
    this.filterDrawerOpen.set(false);
  }

  onTimelineStartDate(e: Event): void {
    const value = (e.target as HTMLInputElement).value;
    if (!value) return;
    this.timelineStartDate.set(value);
    if (value > this.timelineEndDate()) this.timelineEndDate.set(value);
    this.loadTeamTimeline();
  }

  onTimelineEndDate(e: Event): void {
    const value = (e.target as HTMLInputElement).value;
    if (!value) return;
    this.timelineEndDate.set(value);
    if (value < this.timelineStartDate()) this.timelineStartDate.set(value);
    this.loadTeamTimeline();
  }

  applyHolidayFilters(filters: AttendanceFilterValue): void {
    this.holidayQuery.set(filters.employeeQuery);
    this.holidayStatusFilter.set(filters.filters['status'] || '');
    this.holidayStartDate.set(filters.startDate);
    this.holidayEndDate.set(filters.endDate);
    this.holidayFilterDrawerOpen.set(false);
  }

  getHolidayStatus(dateStr: string): { label: string; class: string } {
    const today = new Date();
    today.setHours(0,0,0,0);
    const hDate = new Date(dateStr);
    hDate.setHours(0,0,0,0);

    if (hDate.getTime() === today.getTime()) {
      return { label: 'Today', class: 'status-today' };
    } else if (hDate > today) {
      return { label: 'Upcoming', class: 'status-upcoming' };
    } else {
      return { label: 'Past', class: 'status-past' };
    }
  }

  openAddHolidayModal() {
    this.holidayForm = { id: 0, name: '', date: '', isOptional: false };
    this.isHolidayModalOpen.set(true);
  }

  openEditHolidayModal(h: Holiday) {
    const dateFormatted = h.date ? new Date(h.date).toISOString().split('T')[0] : '';
    this.holidayForm = { id: h.id, name: h.name, date: dateFormatted, isOptional: !!(h as any).isOptional };
    this.isHolidayModalOpen.set(true);
  }

  closeHolidayModal() {
    this.holidayTried.set(false);
    this.isHolidayModalOpen.set(false);
  }

  saveHoliday() {
    if (!this.holidayForm.name.trim() || !this.holidayForm.date) {
      this.toast.error('Holiday name and date are required');
      return;
    }
    if (this.holidayForm.name.trim().length > 100) {
      this.toast.error('Holiday name must be 100 characters or less');
      return;
    }
    this.isSavingHoliday.set(true);
    if (this.holidayForm.id) {
      this.masterDataService.updateHoliday(this.holidayForm.id, this.holidayForm).subscribe({
        next: () => {
          this.toast.success('Holiday updated successfully');
          this.closeHolidayModal();
          this.loadData();
          this.isSavingHoliday.set(false);
        },
        error: () => {
          this.toast.error('Failed to update holiday');
          this.isSavingHoliday.set(false);
        }
      });
    } else {
      this.masterDataService.createHoliday(this.holidayForm).subscribe({
        next: () => {
          this.toast.success('Holiday added successfully');
          this.closeHolidayModal();
          this.loadData();
          this.isSavingHoliday.set(false);
        },
        error: () => {
          this.toast.error('Failed to add holiday');
          this.isSavingHoliday.set(false);
        }
      });
    }
  }

  deleteHoliday(id: number) {
    if (!confirm('Are you sure you want to delete this holiday?')) return;
    this.masterDataService.deleteHoliday(id).subscribe({
      next: () => {
        this.toast.success('Holiday deleted');
        this.loadData();
      },
      error: () => this.toast.error('Failed to delete holiday')
    });
  }

  onLeaveTypeAssignChange(id: any) {
    this.selectedLeaveTypeId.set(id ? id.toString() : '');
    this.onLeaveTypeSelect();
  }

  onLeaveTypeSelect() {
    const selected = this.leaveTypes().find(t => t.id.toString() === this.selectedLeaveTypeId());
    if (selected) {
      this.allocatedDays.set(selected.defaultDays);
    }
  }

  // ── Individual assign: all leave types in one table (19 Nov 2026) ──
  quotaGrid = signal<any[]>([]);
  quotaGridLoading = signal(false);
  quotaSaving: number | null = null;

  loadQuotaGrid() {
    const id = Number(this.selectedEmployeeId());
    if (!id || this.assignToAll()) { this.quotaGrid.set([]); return; }
    this.quotaGridLoading.set(true);
    this.leavesService.getEmployeeQuotaGrid(id, Number(this.assignYear()) || new Date().getFullYear()).subscribe({
      next: (rows) => { this.quotaGrid.set((rows || []).map((r) => ({ ...r, draft: this.remainingOf(r), lockDraft: r.locked }))); this.quotaGridLoading.set(false); },
      error: (e) => { this.quotaGridLoading.set(false); this.toast.error(e?.error?.message || 'Could not load leave balances'); },
    });
  }

  /** 19 Nov 2026: the input is the REMAINING days; allocated = remaining + used. */
  remainingOf(r: any): number { return Math.round(((Number(r.allocated) || 0) - (Number(r.used) || 0)) * 100) / 100; }

  saveQuotaRow(r: any) {
    const id = Number(this.selectedEmployeeId());
    const remaining = Number(r.draft);
    if (!id || !Number.isFinite(remaining) || remaining < 0) { this.toast.error('Enter a valid number of days'); return; }
    const days = Math.round((remaining + (Number(r.used) || 0)) * 100) / 100;
    this.quotaSaving = r.leaveTypeId;
    this.leavesService.assignBalance({
      employeeId: id, leaveTypeId: r.leaveTypeId, allocated: days, year: Number(this.assignYear()) || new Date().getFullYear(),
      ...(this.isSuperAdminUser() ? { locked: !!r.lockDraft } : {}),
    }).subscribe({
      next: () => {
        this.quotaSaving = null;
        r.allocated = days; r.locked = this.isSuperAdminUser() ? !!r.lockDraft : r.locked; r.exists = true;
        this.toast.success(`${r.name}: ${remaining} day${remaining === 1 ? '' : 's'} remaining (${days} allocated)${r.locked ? ' · locked' : ''}`);
        this.loadAdminData();
      },
      error: (e) => { this.quotaSaving = null; this.toast.error(e?.error?.message || 'Could not save'); },
    });
  }

  quotaRowChanged(r: any): boolean {
    return Number(r.draft) !== this.remainingOf(r) || !!r.lockDraft !== !!r.locked || !r.exists;
  }

  /** Paid leave already taken across all types (shown beside Remaining). */
  quotaGridUsedTotal(): number {
    const sum = this.quotaGrid()
      .filter((r) => r.isPaid !== false)
      .reduce((acc, r) => acc + (Number(r.used) || 0), 0);
    return Math.round(sum * 10) / 10;
  }

  quotaGridPaidTotal(): number {
    const sum = this.quotaGrid()
      .filter((r) => r.isPaid !== false)
      .reduce((acc, r) => acc + (Number(r.draft) || 0), 0);
    return Math.round(sum * 10) / 10;
  }

  quotaGridLockedCount(): number {
    return this.quotaGrid().filter((r) => !!r.lockDraft).length;
  }

  /** Assign Leave Balance lives in a pop-up opened from the header (12 Nov 2026). */
  isAssignModalOpen = signal(false);

  submitAssignBalance() {
    if (!this.selectedLeaveTypeId() || !this.allocatedDays() || !this.assignYear()) {
      this.toast.error('Please fill all required fields');
      return;
    }

    if (!this.assignToAll() && !this.selectedEmployeeId()) {
      this.toast.error('Please select an employee');
      return;
    }

    this.isAssigning.set(true);

    const payloadTemplate = {
      leaveTypeId: parseInt(this.selectedLeaveTypeId()),
      allocated: this.allocatedDays(),
      year: this.assignYear()
    };

    if (this.assignToAll()) {
      const requests = this.employees().map(emp => 
        this.leavesService.assignBalance({ ...payloadTemplate, employeeId: emp.id, bulk: true })
      );

      forkJoin(requests).subscribe({
        next: () => {
          this.toast.success(`Successfully assigned balances to ${requests.length} employees`);
          this.isAssignModalOpen.set(false);
          this.loadAdminData();
          this.resetAssignForm();
        },
        error: (err) => {
          this.toast.error('Error assigning bulk balances');
          this.isAssigning.set(false);
        }
      });
    } else {
      const payload = { ...payloadTemplate, employeeId: parseInt(this.selectedEmployeeId()) };
      this.leavesService.assignBalance(payload).subscribe({
        next: () => {
          this.toast.success('Successfully assigned balance');
          this.isAssignModalOpen.set(false);
          this.loadAdminData();
          this.resetAssignForm();
        },
        error: (err) => {
          this.toast.error('Error assigning balance');
          this.isAssigning.set(false);
        }
      });
    }
  }

  /** Where Assign Leave Balance was opened from (#29): close goes back there. */
  assignReturnTo: string | null = null;
  closeAssignModal() {
    this.isAssignModalOpen.set(false);
    if (this.assignReturnTo === 'leave-quota') {
      this.assignReturnTo = null;
      const yr = this.route.snapshot.queryParamMap.get('year');
      this.router.navigate(['/attendance/leave-quota'], yr ? { queryParams: { year: yr } } : {});
    }
  }

  private resetAssignForm() {
    this.selectedEmployeeId.set('');
    this.selectedLeaveTypeId.set('');
    this.allocatedDays.set(0);
    this.assignToAll.set(false);
    this.isAssigning.set(false);
  }

  clockInOut() {
    // A second tap before the button disables would send a second clock-in (27 Nov 2026).
    if (this.isClocking()) return;
    this.isClocking.set(true);
    const attendance = this.todayAttendance();
    const action = (!attendance || !attendance.clockIn) ? 'clockIn' : 'clockOut';

    // Bounded, retried and explained — see GeolocationService. Continuing
    // without a location is still possible, and then the server decides: an
    // office (General Shift) day answers with the reason box, any other shift
    // clocks as normal.
    void this.geo.locateForClock().then(({ lat, lng }) => this.executeClockAction(action, lat, lng));
  }

  private executeClockAction(
    action: 'clockIn' | 'clockOut', lat?: number, lng?: number,
    outside?: OutsideOfficeAnswer,
  ) {
    const sub = action === 'clockIn'
      ? this.attendanceService.clockIn(lat, lng, outside?.reason, outside?.proofUrl)
      : this.attendanceService.clockOut(lat, lng, undefined, undefined, outside?.reason, outside?.proofUrl);

    sub.subscribe({
      next: (res) => {
        this.toast.success(
          `Successfully ${action === 'clockIn' ? 'Clocked In' : 'Clocked Out'}!`
            + (outside ? ' Sent for admin review (outside office).' : ''),
        );
        this.todayAttendance.set(res);
        this.isClocking.set(false);
      },
      error: (err) => {
        // B3: outside the office radius — ask why, then clock again with it.
        if (this.outsideOffice.isOutsideOffice(err)) {
          this.isClocking.set(false);
          void this.outsideOffice.ask(err).then((ans) => {
            if (!ans) return;
            this.isClocking.set(true);
            this.executeClockAction(action, lat, lng, ans);
          });
          return;
        }
        this.toast.error(err.error?.message || 'Failed to clock action');
        this.isClocking.set(false);
      }
    });
  }

  // --- Team Timeline Logic ---
  loadTeamTimeline() {
    const start = this.timelineStartDate();
    const end = this.timelineEndDate();

    if (start && end && start > end) {
      this.toast.error('Start date cannot be after end date');
      return;
    }

    this.attendanceService.getTeamTimeline(start, end)
      .subscribe({
        next: (data: any[]) => {
          // The server answers one entry per EMPLOYEE (with their attendances
          // and approved leaves); the grid reads one record per DAY carrying
          // its employee. Reading the employee list as day records found no
          // `employee` on any of them, so the timeline always came up empty.
          const records: any[] = [];
          const emps: any[] = [];
          for (const e of data || []) {
            if (!e) continue;
            const emp = e.employee ?? e;           // tolerate either shape
            emps.push(emp);
            for (const a of e.attendances ?? []) records.push({ ...a, employee: emp });
            for (const l of e.leaveRequests ?? []) {
              const from = new Date(l.startDate);
              const to = new Date(l.endDate);
              for (let d = new Date(from); d <= to; d.setUTCDate(d.getUTCDate() + 1)) {
                records.push({ date: new Date(d), status: 'LEAVE', employee: emp, leaveType: l.leaveType?.name, isHalfDay: !!this.leaveHalfPeriodOn(l, new Date(d).toISOString().slice(0, 10)) });
              }
            }
            if (e.employee && !e.attendances) records.push(e); // already a day record
          }
          this.teamTimelineData.set(records);
          const seen = new Set<number>();
          this.timelineEmployees.set(
            emps.filter((x) => x?.id && !seen.has(x.id) && seen.add(x.id))
              .sort((a, b) => `${a.firstName ?? ''}`.localeCompare(`${b.firstName ?? ''}`)),
          );
        },
        error: (err) => {
          this.toast.error(err.error?.message || 'Failed to load team timeline');
        }
      });
  }

  /** What each colour on the Team Timeline means. */
  readonly timelineLegend = [
    { type: 'present', label: 'Present' },
    { type: 'late', label: 'Late' },
    { type: 'half-day', label: 'Half Day' },
    { type: 'absent', label: 'Absent' },
    { type: 'leave', label: 'On Leave' },
    { type: 'holiday', label: 'Holiday' },
  ];

  /** Per-person counts for the period, shown under their name. */
  timelineSummary(emp: any) {
    const c = { present: 0, late: 0, 'half-day': 0, absent: 0, leave: 0 } as Record<string, number>;
    for (const day of this.timelineDays()) {
      const s = this.getTimelineStatus(emp, day.date);
      if (s && s.type in c) c[s.type]++;
    }
    return c;
  }

  isTodayCol(d: Date) {
    const t = new Date();
    return d.getFullYear() === t.getFullYear() && d.getMonth() === t.getMonth() && d.getDate() === t.getDate();
  }

  /** The drawer's "today it is…" card. */
  rescheduleCurrent = signal<{ type: string; label: string } | null>(null);
  overrideSaving = signal(false);
  isSuperAdminUser = () => ['SUPERADMIN', 'SUPER_ADMIN'].includes(this.authService.currentUser()?.role);

  timelineDays = computed(() => {
    const start = new Date(this.timelineStartDate());
    const end = new Date(this.timelineEndDate());
    const days = [];
    for (let d = new Date(start); d <= end; d.setDate(d.getDate() + 1)) {
      const isWeekend = d.getDay() === 0 || d.getDay() === 6;
      const key = new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().split('T')[0];
      const holiday = this.holidays().find((h: any) => this.getBackendDateString(h.date) === key);
      days.push({ date: new Date(d), isWeekend, holidayName: holiday?.name ?? null });
    }
    return days;
  });

  openRescheduleModal(emp: any, date: Date, currentStatus: any) {
    // Overriding a day (and cancelling leave on it) is the Super Admin's call.
    const role = this.authService.currentUser()?.role;
    if (role !== 'SUPERADMIN' && role !== 'SUPER_ADMIN') return;
    if (date.getTime() > Date.now()) { this.toast.error("A future day can't be overridden yet"); return; }
    this.selectedTimelineEmp.set(emp);
    this.selectedTimelineDate.set(date);
    this.rescheduleCurrent.set(currentStatus || null);
    const t = String(currentStatus?.type || '').toUpperCase();
    this.rescheduleForm = {
      status: t === 'ABSENT' ? 'ABSENT' : t === 'HALF-DAY' ? 'HALF_DAY' : 'PRESENT',
      note: '',
      onLeave: t === 'LEAVE',
    } as any;
    this.showTimelineRescheduleModal.set(true);
  }

  closeRescheduleModal() {
    this.showTimelineRescheduleModal.set(false);
    this.selectedTimelineEmp.set(null);
    this.selectedTimelineDate.set(null);
  }

  submitReschedule() {
    if (!this.selectedTimelineEmp() || !this.selectedTimelineDate()) return;
    
    const d = this.selectedTimelineDate()!;
    // The local calendar day the cell shows (not UTC, which can be the day before in IST).
    const dateStr = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const note = String(this.rescheduleForm.note || '').trim();
    if (!note) { this.toast.error('Give a reason for the override'); return; }
    this.overrideSaving.set(true);
    this.leavesService.overrideDay({
      employeeId: this.selectedTimelineEmp().id,
      date: dateStr,
      status: this.rescheduleForm.status,
      note,
    }).subscribe({
      next: (r) => {
        this.overrideSaving.set(false);
        this.toast.success(r.leavesChanged ? 'Leave cancelled for that day and attendance updated' : 'Attendance updated');
        this.closeRescheduleModal();
        this.loadTeamTimeline();
      },
      error: (e) => { this.overrideSaving.set(false); this.toast.error(e?.error?.message || 'Could not override this day'); },
    });
  }

  getTimelineStatus(emp: any, date: Date) {
    const dateStr = new Date(date.getTime() - (date.getTimezoneOffset() * 60000)).toISOString().split('T')[0];
    const record = this.teamTimelineData().find(r => 
      r.employee.id === emp.id && 
      new Date(r.date).toISOString().split('T')[0] === dateStr
    );
    
    // Company holidays (B1): a day nobody is expected in, worked or not.
    const holiday = this.holidays().find((h: any) => this.getBackendDateString(h.date) === dateStr);
    if (holiday && !record?.clockIn && record?.status !== 'LEAVE') {
      return { type: 'holiday', label: `Holiday — ${holiday.name}` };
    }

    if (record) {
      if (record.status === 'LEAVE') return { type: 'leave', label: `On Leave${record.leaveType ? ' — ' + record.leaveType : ''}${record.isHalfDay ? ' (Half day · Leave)' : ''}` };
      if (record.isHoliday) return { type: 'holiday', label: 'Holiday' };
      if (holiday && record.clockIn) {
        return { type: 'present', label: `Worked on holiday (${holiday.name}) — In: ${new Date(record.clockIn).toLocaleTimeString()}` };
      }
      if (record.status === 'WEEKLY_OFF') return { type: 'empty', label: 'Day off' };
      if (record.status === 'ABSENT') return { type: 'absent', label: 'Absent' };
      if (record.status === 'HALF_DAY') {
        // Point 3 (4 Dec 2026): leave or late / early / HR.
        const why = record.halfDayReason
          ? `${record.halfDaySource === 'LEAVE' ? 'Leave' : record.halfDaySource === 'HR' ? 'HR' : 'Late'}: ${record.halfDayReason}`
          : String(record.clockOutReviewNote || '').startsWith('Corrected to Half Day') ? 'HR: ' + String(record.clockOutReviewNote).replace(/^Corrected to Half Day /, 'Marked ')
          : record.isEarlyLeave ? 'Late: early clock-out' : 'Late: late clock-in';
        return { type: 'half-day', label: `Half Day · ${why} (In: ${record.clockIn ? new Date(record.clockIn).toLocaleTimeString() : 'N/A'}, Out: ${record.clockOut ? new Date(record.clockOut).toLocaleTimeString() : 'N/A'})` };
      }
      if (record.status === 'PRESENT') {
        if (record.isLate) return { type: 'late', label: `Late (In: ${new Date(record.clockIn).toLocaleTimeString()})` };
        return { type: 'present', label: `Present (In: ${new Date(record.clockIn).toLocaleTimeString()}, Out: ${record.clockOut ? new Date(record.clockOut).toLocaleTimeString() : 'N/A'})` };
      }
    }
    return null;
  }

  /** 1 Dec 2026: why a day with a clock-in is still Absent (same wording as All Attendance). */
  absentReason(r: any): string {
    const ap = r?.geofenceApproval;
    const why = r?.clockInOutsideReason || r?.clockOutOutsideReason;
    if (ap === 'REJECTED') return `Absent: outside-office ${r?.clockInOutside ? 'clock-in' : 'clock-out'} rejected${r?.geofenceReviewNote ? ' — "' + r.geofenceReviewNote + '"' : ''}`;
    if (ap === 'PENDING') return `Absent until approved: outside-office ${r?.clockInOutside ? 'clock-in' : 'clock-out'} waiting for Super Admin approval${why ? ' — your reason: ' + why : ''}`;
    return 'Marked Absent by HR';
  }
}
