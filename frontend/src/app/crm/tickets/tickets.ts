import { PageHeaderComponent } from '../../shared/components/page-header/page-header';
import { Component, Input, OnInit, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { AgGridModule } from 'ag-grid-angular';
import { ColDef, GridApi, GridReadyEvent, AllCommunityModule, ModuleRegistry } from 'ag-grid-community';
import { HotToastService } from '@ngneat/hot-toast';
import {
  LucideTicket,
  LucidePlus,
  LucideRefreshCw,
  LucideSearch,
  LucideChevronDown,
  LucideX,
  LucideFilter,
  LucideRotateCcw,
  LucideBuilding,
  LucideLayers,
  LucideAlertCircle,
  LucideTimer,
  LucideCheckCircle2,
  LucideFlame,
  LucideUser, LucideUserCheck,
  LucideInbox,
  LucideCheck,
  LucideSparkles,
  LucideClock,
  LucideImagePlus,
  LucideTrash2,
  LucideLoader2,
  LucideInfo,
  LucideXCircle
} from '@lucide/angular';
import { QuillModule } from 'ngx-quill';
import { TicketService, Ticket, TicketStats, NewTicketAttachment, TicketPermissions } from '../../services/ticket.service';
import { MasterDataService, Department } from '../../services/master-data.service';
import { EmployeeService, Employee } from '../../services/employee.service';
import { AuthService } from '../../services/auth.service';
import { TicketDetailComponent } from './ticket-detail/ticket-detail';
import { ChartCardComponent } from '../../shared/components/chart-card/chart-card.component';
import { SkeletonComponent } from '../../shared/components/skeleton/skeleton.component';

// AG Grid v33+ renders nothing unless its modules are registered.
ModuleRegistry.registerModules([AllCommunityModule]);

@Component({
  selector: 'app-tickets',
  standalone: true,
  imports: [PageHeaderComponent, 
    CommonModule, FormsModule, AgGridModule, QuillModule,
    LucideTicket, LucidePlus, LucideRefreshCw, LucideSearch,
    LucideChevronDown, LucideX, LucideFilter, LucideRotateCcw,
    LucideBuilding, LucideLayers, LucideAlertCircle, LucideTimer,
    LucideCheckCircle2, LucideFlame, LucideUser, LucideUserCheck,
    LucideInbox, LucideCheck, LucideSparkles,
    LucideClock,
    LucideImagePlus, LucideTrash2, LucideLoader2, LucideInfo,
    LucideXCircle,
    TicketDetailComponent, ChartCardComponent, SkeletonComponent,
  ],
  templateUrl: './tickets.html',
  styleUrls: ['./tickets.css'],
})
export class TicketsComponent implements OnInit {
  private ticketService = inject(TicketService);
  private masterDataService = inject(MasterDataService);
  private employeeService = inject(EmployeeService);
  private authService = inject(AuthService);
  private toast = inject(HotToastService);
  private route = inject(ActivatedRoute);
  private router = inject(Router);

  tickets: Ticket[] = [];
  stats: TicketStats | null = null;
  departments: Department[] = [];
  employees: Employee[] = [];
  isLoading = false;
  showCreateModal = false;
  selectedTicket: Ticket | null = null;

  /** Resolved server-side; gates the triage controls in the detail drawer. */
  permissions: TicketPermissions | null = null;

  // Filters
  filterDept = '';
  filterEmployee = '';
  filterStatus = '';
  filterPriority = '';
  filterPlatform = '';
  filterMonth = 'all'; // all, today, this_week, last_month, etc.
  filterDateField: 'created' | 'resolved' | 'closed' = 'created';
  filterDeadline = 'all'; // all, overdue, today, this_week, next_week
  /** Assigned-to filter (8 Dec 2026): '' all, 'none' unassigned, or an employee id. HR, IT and admins only. */
  filterAssignee = '';
  allEmployees: Employee[] = [];
  searchTerm = '';
  
  activeTab: 'list' | 'reports' = 'list';
  analytics: any = null;
  analyticsLoading = false;
  analyticsDays = 30;
  readonly analyticsRanges = [
    { days: 7, label: '7 days' },
    { days: 30, label: '30 days' },
    { days: 90, label: '3 months' },
    { days: 180, label: '6 months' },
    { days: 365, label: '1 year' },
  ];

  // Filter Searchable Dropdown States
  showDeptDropdown = false;
  deptSearchQuery = '';

  showEmployeeDropdown = false;
  employeeSearchQuery = '';
  showAssigneeDropdown = false;
  assigneeSearchQuery = '';

  showStatusDropdown = false;
  statusSearchQuery = '';

  showPriorityDropdown = false;
  prioritySearchQuery = '';

  showPlatformDropdown = false;
  platformSearchQuery = '';

  // Create Modal Searchable Dropdown States
  showModalTypeDropdown = false;
  modalTypeSearchQuery = '';

  showModalPlatformDropdown = false;
  modalPlatformSearchQuery = '';

  showModalPriorityDropdown = false;
  modalPrioritySearchQuery = '';

  showModalRaisedByDropdown = false;
  modalRaisedBySearchQuery = '';


  // Create form — department is resolved server-side (always the software dev team),
  // so the reporter only supplies the issue itself.
  newTicket: Partial<Ticket> = {
    title: '',
    description: '',
    type: 'BUG',
    priority: 'MEDIUM',
    platform: 'WEB',
  };

  /**
   * An attendance issue goes to HR rather than the development team, and asks
   * HR to overrule a clock record — so it needs the day it concerns and proof,
   * both of which the server also insists on.
   */
  get isAttendanceIssue(): boolean {
    return this.newTicket.type === 'ATTENDANCE_ISSUE';
  }

  /**
   * An attendance problem filed as a bug goes to IT, who cannot fix a clock
   * record. Spot the common words so the form can offer to send it to HR.
   */
  get looksLikeAttendance(): boolean {
    if (this.isAttendanceIssue) return false;
    const text = `${this.newTicket.title || ''} ${(this.newTicket as any).description || ''}`.toLowerCase();
    return /attendance|half[\s-]?day|absent|clock[\s-]?(in|out)|punch|regulari[sz]|late mark|comp[\s-]?off|night shift|shift (is )?wrong|leave (is )?not|missed clock/.test(text);
  }

  switchToAttendanceIssue() {
    this.newTicket = { ...this.newTicket, type: 'ATTENDANCE_ISSUE' } as any;
  }

  goToRegularization() {
    this.showCreateModal = false;
    this.router.navigate(['/attendance/timesheets'], { queryParams: { regularize: 1 } });
  }

  /** Today, as the date input wants it — an issue cannot be in the future. */
  get todayIso(): string {
    return new Date().toISOString().split('T')[0];
  }
  creating = false;

  // Image attachments (uploaded to ImageKit before the ticket is submitted)
  pendingAttachments: NewTicketAttachment[] = [];
  uploadingCount = 0;
  isDraggingFiles = false;

  readonly maxAttachments = 8;
  private readonly maxAttachmentBytes = 20 * 1024 * 1024;

  /** Mirrors the server allowlist in upload.controller.ts. */
  readonly allowedAttachmentExtensions = [
    '.jpg', '.jpeg', '.png', '.gif', '.webp', '.bmp', '.heic',
    '.pdf', '.doc', '.docx', '.odt', '.rtf',
    '.xls', '.xlsx', '.ods', '.csv',
    '.ppt', '.pptx', '.odp',
    '.txt', '.log', '.json', '.xml', '.md',
    '.zip', '.rar', '.7z',
  ];

  readonly quillModules = {
    toolbar: [
      ['bold', 'italic', 'underline', 'strike'],
      [{ list: 'ordered' }, { list: 'bullet' }],
      [{ header: [1, 2, 3, false] }],
      ['blockquote', 'code-block'],
      ['link'],
      ['clean'],
    ],
  };

  private gridApi!: GridApi;

  readonly statusOptions = ['OPEN', 'IN_PROGRESS', 'RESOLVED', 'CLOSED', 'REJECTED'];
  readonly priorityOptions = ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW'];
  readonly typeOptions = ['BUG', 'FEATURE_REQUEST', 'IMPROVEMENT', 'QUESTION', 'ATTENDANCE_ISSUE'];
  readonly platformOptions = ['WEB', 'MOBILE', 'BOTH'];

  /**
   * Display names for platforms. The stored enum stays WEB/MOBILE/BOTH — only
   * the label changes, so existing tickets and filters keep working.
   */
  readonly platformLabels: Record<string, string> = {
    WEB: 'Website',
    MOBILE: 'Mobile',
    BOTH: 'Both',
  };

  platformLabel(value?: string): string {
    return this.platformLabels[value ?? ''] ?? value ?? '—';
  }

  readonly typeBadgeClasses: Record<string, string> = {
    BUG: 'type-bug',
    FEATURE_REQUEST: 'type-feature',
    IMPROVEMENT: 'type-improvement',
    QUESTION: 'type-question',
    ATTENDANCE_ISSUE: 'type-attendance',
  };

  readonly priorityColors: Record<string, string> = {
    CRITICAL: 'priority-critical',
    HIGH: 'priority-high',
    MEDIUM: 'priority-medium',
    LOW: 'priority-low',
  };

  readonly priorityDotColors: Record<string, string> = {
    CRITICAL: '#ef4444',
    HIGH: '#f97316',
    MEDIUM: '#3b82f6',
    LOW: '#64748b',
  };

  readonly statusColors: Record<string, string> = {
    OPEN: 'status-open',
    IN_PROGRESS: 'status-in-progress',
    RESOLVED: 'status-resolved',
    CLOSED: 'status-closed',
    REJECTED: 'status-rejected',
  };

  columnDefs: ColDef[] = [
    {
      field: 'ticketNumber',
      headerName: 'TICKET ID',
      width: 110,
      minWidth: 105,
      cellRenderer: (p: any) => `<span class="ticket-num-badge">${p.value}</span>`,
    },
    {
      field: 'title',
      headerName: 'TITLE & TYPE',
      flex: 1,
      minWidth: 260,
      cellRenderer: (p: any) => {
        const typeKey = p.data?.type || 'BUG';
        const typeLabel = typeKey.replace(/_/g, ' ');
        const typeBadgeClass = this.typeBadgeClasses[typeKey] || 'type-improvement';
        return `
          <div class="cell-ticket-title-wrapper">
            <div class="cell-title-text" title="${this.escapeHtml(p.value || '')}">${this.escapeHtml(p.value || '')}</div>
            <div class="cell-meta-row">
              <span class="type-pill ${typeBadgeClass}">${typeLabel}</span>
            </div>
          </div>
        `;
      },
    },
    {
      field: 'platform',
      headerName: 'PLATFORM',
      width: 95,
      minWidth: 90,
      cellRenderer: (p: any) => {
        const val = p.value || 'WEB';
        return `<span class="platform-tag platform-${val.toLowerCase()}">${val}</span>`;
      },
    },
    {
      colId: 'raisedByDept',
      headerName: 'DEPARTMENT',
      width: 140,
      minWidth: 125,
      valueGetter: (p: any) =>
        p.data?.raisedByDepartment?.name ?? p.data?.reporter?.department?.name ?? '—',
      cellRenderer: (p: any) => `<span class="dept-pill">${this.escapeHtml(p.value)}</span>`,
    },
    {
      field: 'priority',
      headerName: 'PRIORITY',
      width: 115,
      minWidth: 110,
      cellRenderer: (p: any) => {
        const cls = this.priorityColors[p.value] ?? 'priority-low';
        const dotColor = this.priorityDotColors[p.value] ?? '#94a3b8';
        return `<span class="priority-pill ${cls}"><span class="priority-dot" style="background-color: ${dotColor};"></span>${p.value}</span>`;
      },
    },
    {
      field: 'status',
      headerName: 'STATUS',
      width: 125,
      minWidth: 120,
      cellRenderer: (p: any) => {
        const cls = this.statusColors[p.value] ?? 'status-closed';
        const label = (p.value || '').replace(/_/g, ' ');
        return `<span class="status-pill ${cls}"><span class="status-indicator-dot"></span>${label}</span>`;
      },
    },
    {
      field: 'assignee',
      headerName: 'ASSIGNEE',
      width: 155,
      minWidth: 140,
      cellRenderer: (p: any) => {
        const a = p.data?.assignee;
        if (!a) {
          return `<div class="user-cell unassigned"><span class="avatar-circle neutral">?</span><span class="user-name-text">Unassigned</span></div>`;
        }
        const initials = ((a.firstName?.[0] || '') + (a.lastName?.[0] || '')).toUpperCase();
        const avatarHtml = a.avatarUrl
          ? `<img class="avatar-img" src="${this.escapeHtml(a.avatarUrl)}" alt="" onerror="this.style.display='none'; if(this.nextElementSibling) this.nextElementSibling.style.display='flex';" /><span class="avatar-circle" style="display:none;">${initials}</span>`
          : `<span class="avatar-circle">${initials}</span>`;
        return `
          <div class="user-cell">
            ${avatarHtml}
            <div class="user-info">
              <span class="user-name-text">${this.escapeHtml(a.firstName)} ${this.escapeHtml(a.lastName)}</span>
            </div>
          </div>
        `;
      },
    },
    {
      field: 'reporter',
      headerName: 'RAISED BY',
      width: 165,
      minWidth: 150,
      cellRenderer: (p: any) => {
        const r = p.data?.reporter;
        if (!r) return `<span class="text-muted">—</span>`;
        const initials = ((r.firstName?.[0] || '') + (r.lastName?.[0] || '')).toUpperCase();
        const avatarHtml = r.avatarUrl
          ? `<img class="avatar-img" src="${this.escapeHtml(r.avatarUrl)}" alt="" onerror="this.style.display='none'; if(this.nextElementSibling) this.nextElementSibling.style.display='flex';" /><span class="avatar-circle reporter-avatar" style="display:none;">${initials}</span>`
          : `<span class="avatar-circle reporter-avatar">${initials}</span>`;
        const dept = r.department?.name ? `<span class="user-sub-text">${this.escapeHtml(r.department.name)}</span>` : '';
        return `
          <div class="user-cell">
            ${avatarHtml}
            <div class="user-info">
              <span class="user-name-text">${this.escapeHtml(r.firstName)} ${this.escapeHtml(r.lastName)}</span>
              ${dept}
            </div>
          </div>
        `;
      },
    },
    {
      field: 'dueDate',
      headerName: 'DEADLINE',
      width: 110,
      minWidth: 105,
      valueFormatter: (p: any) => p.value ? new Date(p.value).toLocaleDateString('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric' }).replace(/\//g, '-') : '—',
      cellRenderer: (p: any) => {
        if (!p.value) return '—';
        const date = new Date(p.value);
        const today = new Date();
        const str = date.toLocaleDateString('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric' }).replace(/\//g, '-');
        if (date < today && p.data?.status !== 'RESOLVED' && p.data?.status !== 'CLOSED') {
          return `<span style="color: #dc2626; font-weight: 600;">${str}</span>`;
        }
        return str;
      }
    },
    {
      field: 'createdAt',
      headerName: 'CREATED',
      width: 110,
      minWidth: 105,
      valueFormatter: (p: any) => p.value ? new Date(p.value).toLocaleDateString('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric' }).replace(/\//g, '-') : '—',
      cellRenderer: (p: any) => {
        if (!p.value) return '—';
        const d = new Date(p.value);
        const dateStr = d.toLocaleDateString('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric' }).replace(/\//g, '-');
        const timeStr = d.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' });
        return `<span title="Created on ${dateStr} at ${timeStr}">${dateStr}</span>`;
      }
    },
    {
      field: 'resolvedAt',
      headerName: 'RESOLVED',
      width: 115,
      minWidth: 105,
      valueFormatter: (p: any) => p.value ? new Date(p.value).toLocaleDateString('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric' }).replace(/\//g, '-') : '—',
      cellRenderer: (p: any) => {
        if (!p.value) return '<span class="text-muted">—</span>';
        const d = new Date(p.value);
        const dateStr = d.toLocaleDateString('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric' }).replace(/\//g, '-');
        const timeStr = d.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' });
        return `<span class="resolved-date-cell" style="color: #059669; font-weight: 600;" title="Resolved on ${dateStr} at ${timeStr}">${dateStr}</span>`;
      }
    },
    {
      field: 'closedAt',
      headerName: 'CLOSED',
      width: 105,
      minWidth: 100,
      valueFormatter: (p: any) => p.value ? new Date(p.value).toLocaleDateString('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric' }).replace(/\//g, '-') : '—',
      cellRenderer: (p: any) => {
        if (!p.value) return '<span class="text-muted">—</span>';
        const d = new Date(p.value);
        const dateStr = d.toLocaleDateString('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric' }).replace(/\//g, '-');
        const timeStr = d.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' });
        return `<span title="Closed on ${dateStr} at ${timeStr}">${dateStr}</span>`;
      }
    },
    {
      headerName: 'ACTIONS',
      width: 95,
      minWidth: 95,
      sortable: false,
      filter: false,
      pinned: 'right',
      cellRenderer: () => `<button class="btn-grid-action" title="View details"><svg viewBox="0 0 24 24" width="12" height="12" stroke="currentColor" fill="none" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/></svg> <span>Details</span></button>`,
    }
  ];

  defaultColDef: ColDef = {
    sortable: true,
    filter: false,
    resizable: true,
  };

  /** Tints each row by status so the queue is scannable at a glance. */
  rowClassRules = {
    'row-status-open':        (p: any) => p.data?.status === 'OPEN',
    'row-status-in-progress': (p: any) => p.data?.status === 'IN_PROGRESS',
    'row-status-resolved':    (p: any) => p.data?.status === 'RESOLVED',
    'row-status-closed':      (p: any) => p.data?.status === 'CLOSED',
    'row-status-rejected':    (p: any) => p.data?.status === 'REJECTED',
  };

  /** 17 Nov 2026: set inside an employee profile — tickets raised by or assigned to that person. */
  @Input() profileEmployeeId: number | null = null;

  ngOnInit() {
    if (this.profileEmployeeId) {
      this.filterEmployee = String(this.profileEmployeeId);
      this.loadTickets();
      this.masterDataService.getDepartments().subscribe({ next: (d) => (this.departments = d) });
      return;
    }
    this.loadAll();

    // Handed off from the attendance screen's "Report an issue" button, which
    // knows the date but nothing about tickets. Opening the form here keeps one
    // copy of it, with its evidence rule and HR routing intact.
    const params = this.route.snapshot.queryParamMap;

    // A ticket email's button links straight to its ticket.
    const linked = Number(params.get('ticket'));
    if (Number.isInteger(linked) && linked > 0) {
      this.openTicketDetail(linked);
      this.router.navigate([], { relativeTo: this.route, queryParams: {}, replaceUrl: true });
    }

    if (params.get('report') === 'attendance') {
      this.openAttendanceIssue(params.get('date'));
      // Cleared so a refresh, or going back, does not reopen the form.
      this.router.navigate([], { relativeTo: this.route, queryParams: {}, replaceUrl: true });
    }
  }

  /** Open the create form as an attendance issue, seeded with the day. */
  openAttendanceIssue(date?: string | null) {
    this.openCreateModal();
    const valid = date && /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : null;
    this.newTicket = {
      ...this.newTicket,
      type: 'ATTENDANCE_ISSUE',
      attendanceDate: valid,
      title: valid ? `Attendance issue on ${new Date(valid + 'T00:00:00').toLocaleDateString('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric' }).replace(/\//g, '-')}` : '',
    } as Partial<Ticket>;
  }

  onGridReady(params: GridReadyEvent) {
    this.gridApi = params.api;
  }

  loadAll() {
    this.loadTickets();
    this.loadStats();
    this.masterDataService.getDepartments().subscribe({ next: (d) => (this.departments = d) });
    this.employeeService.getEmployeesBasicList().subscribe({
      next: (e) => {
        const currentUser = this.authService.currentUser();
        const role = currentUser?.role;
        const myEmpId = currentUser?.employeeId;
        const isAdmin = role === 'ADMIN' || role === 'SUPERADMIN';
        
        let list = e || [];
        this.allEmployees = [...list].sort((a, b) => `${a.firstName} ${a.lastName || ''}`.localeCompare(`${b.firstName} ${b.lastName || ''}`));
        if (!isAdmin && myEmpId) {
          list = list.filter(emp => String(emp.id) === String(myEmpId) || String(emp.managerId) === String(myEmpId));
        }
        this.employees = list;
      },
      error: () => {},
    });
    this.ticketService.getMyPermissions().subscribe({
      next: (p) => (this.permissions = p),
    });
  }

  loadTickets() {
    this.isLoading = true;
    const filters: Record<string, any> = {};
    if (this.filterDept) filters['departmentId'] = this.filterDept;
    if (this.filterEmployee) filters['employeeId'] = this.filterEmployee;
    if (this.filterAssignee) filters['assigneeId'] = this.filterAssignee;
    if (this.filterStatus) filters['status'] = this.filterStatus;
    if (this.filterPriority) filters['priority'] = this.filterPriority;
    if (this.filterPlatform) filters['platform'] = this.filterPlatform;

    if (this.filterMonth && this.filterMonth !== 'all') {
      const now = new Date();
      let fromDate: Date | null = null;
      let toDate: Date | null = null;
      
      switch (this.filterMonth) {
        case 'today':
          fromDate = new Date(now.getFullYear(), now.getMonth(), now.getDate());
          break;
        case 'this_week':
          fromDate = new Date(now);
          fromDate.setDate(now.getDate() - now.getDay());
          fromDate.setHours(0,0,0,0);
          break;
        case 'last_month':
          fromDate = new Date(now.getFullYear(), now.getMonth() - 1, 1);
          toDate = new Date(now.getFullYear(), now.getMonth(), 0, 23, 59, 59, 999);
          break;
        case 'last_year':
          fromDate = new Date(now.getFullYear() - 1, 0, 1);
          toDate = new Date(now.getFullYear() - 1, 11, 31, 23, 59, 59, 999);
          break;
        case '1_month':
          fromDate = new Date(now);
          fromDate.setMonth(now.getMonth() - 1);
          break;
        case '3_months':
          fromDate = new Date(now);
          fromDate.setMonth(now.getMonth() - 3);
          break;
        case '6_months':
          fromDate = new Date(now);
          fromDate.setMonth(now.getMonth() - 6);
          break;
      }
      if (fromDate) filters['fromDate'] = fromDate.toISOString();
      if (toDate) filters['toDate'] = toDate.toISOString();
      if (this.filterDateField) {
        filters['dateField'] = this.filterDateField === 'resolved' ? 'resolvedAt' : (this.filterDateField === 'closed' ? 'closedAt' : 'createdAt');
      }
    }

    if (this.filterDeadline && this.filterDeadline !== 'all') {
      if (this.filterDeadline === 'overdue') {
        filters['deadline'] = 'overdue';
      } else {
        const now = new Date();
        let fromDate: Date | null = null;
        let toDate: Date | null = null;
        
        switch (this.filterDeadline) {
          case 'today':
            fromDate = new Date(now.getFullYear(), now.getMonth(), now.getDate());
            toDate = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999);
            break;
          case 'this_week':
            fromDate = new Date(now);
            fromDate.setDate(now.getDate() - now.getDay());
            fromDate.setHours(0,0,0,0);
            toDate = new Date(fromDate);
            toDate.setDate(fromDate.getDate() + 6);
            toDate.setHours(23,59,59,999);
            break;
          case 'next_week':
            fromDate = new Date(now);
            fromDate.setDate(now.getDate() - now.getDay() + 7);
            fromDate.setHours(0,0,0,0);
            toDate = new Date(fromDate);
            toDate.setDate(fromDate.getDate() + 6);
            toDate.setHours(23,59,59,999);
            break;
        }
        if (fromDate) filters['dueDateFrom'] = fromDate.toISOString();
        if (toDate) filters['dueDateTo'] = toDate.toISOString();
      }
    }

    this.ticketService.getTickets(filters).subscribe({
      next: (t) => {
        this.tickets = t;
        this.isLoading = false;
        if (this.searchTerm) {
          setTimeout(() => this.onSearch(), 50);
        }
      },
      error: () => {
        this.toast.error('Failed to load tickets');
        this.isLoading = false;
      },
    });
  }

  loadAnalytics() {
    this.analyticsLoading = true;
    this.ticketService.getAnalytics(this.analyticsDays).subscribe({
      next: (data) => {
        this.analytics = data;
        this.buildChartData();
        this.analyticsLoading = false;
      },
      error: () => { this.toast.error('Failed to load analytics'); this.analyticsLoading = false; },
    });
  }

  setAnalyticsRange(days: number) {
    this.analyticsDays = days;
    this.loadAnalytics();
  }

  setTab(tab: 'list' | 'reports') {
    this.activeTab = tab;
    if (tab === 'reports' && !this.analytics) {
      this.loadAnalytics();
    }
  }

  // ─── Analytics chart data ──────────────────────────────────────────────────
  // Palettes validated with the dataviz colour checks (CVD separation, chroma,
  // lightness band). Magnitude charts use one hue; identity charts use the
  // categorical order; state/severity charts use the reserved status colours.

  readonly catPalette = ['#2a78d6', '#8f8f90', '#1baf7a', '#767677', '#b1b1b2'];
  readonly singleHue = ['#2a78d6'];
  readonly trendPalette = ['#2a78d6', '#1baf7a'];

  private readonly statusPalette: Record<string, string> = {
    OPEN: '#2a78d6',
    IN_PROGRESS: '#767677',
    RESOLVED: '#0ca30c',
    CLOSED: '#64748b',
    REJECTED: '#e11d48',
  };

  private readonly priorityPalette: Record<string, string> = {
    CRITICAL: '#858586',
    HIGH: '#a2a3a4',
    MEDIUM: '#89898a',
    LOW: '#64748b',
  };

  /** Short weekday/day label so a 30-day axis stays readable. */
  private shortDate(iso: string): string {
    const d = new Date(iso + 'T00:00:00');
    return d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
  }

  private labelsOf(rows: any[]): string[] {
    return (rows ?? []).map((r) => this.formatLabel(r.label));
  }

  private valuesOf(rows: any[]): number[] {
    return (rows ?? []).map((r) => r.value);
  }

  // Chart inputs are built ONCE per analytics load, never in getters. A getter
  // returns a fresh array on every change-detection pass, which ng-apexcharts
  // reads as a changed input and re-renders — with eight charts that pins the
  // main thread and the page stops responding to clicks.
  trendCategories: string[] = [];
  trendSeries: any[] = [];
  statusLabels: string[] = [];
  statusValues: number[] = [];
  statusColors2: string[] = [];
  priorityCategories: string[] = [];
  prioritySeries: any[] = [];
  priorityColors2: string[] = [];
  typeLabels: string[] = [];
  typeValues: number[] = [];
  deptCategories: string[] = [];
  deptSeries: any[] = [];
  ageingCategories: string[] = [];
  ageingSeries: any[] = [];
  assigneeCategories: string[] = [];
  assigneeSeries: any[] = [];
  resolutionCategories: string[] = [];
  resolutionSeries: any[] = [];
  platformCategories: string[] = [];
  platformSeries: any[] = [];

  private buildChartData() {
    const a = this.analytics;
    if (!a) return;

    this.trendCategories = (a.trend ?? []).map((p: any) => this.shortDate(p.date));
    this.trendSeries = [
      { name: 'Raised', data: (a.trend ?? []).map((p: any) => p.created) },
      { name: 'Resolved', data: (a.trend ?? []).map((p: any) => p.resolved) },
    ];

    this.statusLabels = this.labelsOf(a.byStatus);
    this.statusValues = this.valuesOf(a.byStatus);
    this.statusColors2 = (a.byStatus ?? []).map((r: any) => this.statusPalette[r.label] ?? '#64748b');

    this.priorityCategories = this.labelsOf(a.byPriority);
    this.prioritySeries = [{ name: 'Tickets', data: this.valuesOf(a.byPriority) }];
    this.priorityColors2 = (a.byPriority ?? []).map((r: any) => this.priorityPalette[r.label] ?? '#64748b');

    this.typeLabels = this.labelsOf(a.byType);
    this.typeValues = this.valuesOf(a.byType);

    this.deptCategories = this.labelsOf(a.byDepartment);
    this.deptSeries = [{ name: 'Tickets raised', data: this.valuesOf(a.byDepartment) }];

    this.ageingCategories = this.labelsOf(a.ageing);
    this.ageingSeries = [{ name: 'Open tickets', data: this.valuesOf(a.ageing) }];

    this.assigneeCategories = this.labelsOf(a.topAssignees);
    this.assigneeSeries = [{ name: 'Assigned', data: this.valuesOf(a.topAssignees) }];

    this.resolutionCategories = this.labelsOf(a.resolutionByPriority);
    this.resolutionSeries = [{ name: 'Avg hours', data: this.valuesOf(a.resolutionByPriority) }];

    this.platformCategories = this.labelsOf(a.byPlatform);
    this.platformSeries = [{ name: 'Tickets', data: this.valuesOf(a.byPlatform) }];
  }

  /** Hours read badly past a day — promote to days once it crosses 24h. */
  formatHours(hours: number | undefined | null): string {
    const h = hours ?? 0;
    if (h <= 0) return '—';
    if (h < 1) return `${Math.round(h * 60)}m`;
    if (h < 24) return `${h.toFixed(1)}h`;
    return `${(h / 24).toFixed(1)}d`;
  }

  exportToCSV() {
    this.gridApi?.exportDataAsCsv({ fileName: 'mira-erp-tickets.csv' });
  }

  loadStats() {
    this.ticketService.getStats().subscribe({ next: (s) => (this.stats = s) });
  }

  onSearch() {
    this.gridApi?.setGridOption('quickFilterText', this.searchTerm);
  }

  toggleStatusCard(status: string) {
    if (this.filterStatus === status) {
      this.filterStatus = '';
      this.filterDateField = 'created';
    } else {
      this.filterStatus = status;
      if (status === 'RESOLVED') {
        this.filterDateField = 'resolved';
      } else if (status === 'CLOSED') {
        this.filterDateField = 'closed';
      } else {
        this.filterDateField = 'created';
      }
    }
    this.loadTickets();
  }

  /** HR, the ticket team (IT / engineering) and admins can filter by who a ticket is assigned to. */
  canFilterAssignee(): boolean {
    const role = this.authService.currentUser()?.role;
    return role === 'HR' || !!this.permissions?.isManagement || !!this.permissions?.isDevTeam;
  }
  myEmployeeId(): string {
    return String(this.authService.currentUser()?.employeeId ?? '');
  }

  hasActiveFilters(): boolean {
    return !!(this.filterAssignee || this.searchTerm || (this.filterEmployee && !this.profileEmployeeId) || this.filterDept || this.filterStatus || this.filterPriority || this.filterPlatform || (this.filterMonth && this.filterMonth !== 'all') || (this.filterDeadline && this.filterDeadline !== 'all'));
  }

  closeAllDropdowns() {
    this.showDeptDropdown = false;
    this.showEmployeeDropdown = false;
    this.showStatusDropdown = false;
    this.showPriorityDropdown = false;
    this.showPlatformDropdown = false;
    this.showModalTypeDropdown = false;
    this.showModalPlatformDropdown = false;
    this.showModalPriorityDropdown = false;
    this.showModalRaisedByDropdown = false;
  }

  // Filter Dropdown Handlers
  getFilteredEmployees(query: string): Employee[] {
    const q = (query || '').toLowerCase().trim();
    if (!q) return this.employees;
    return this.employees.filter(e => {
      const name = `${e.firstName || ''} ${e.lastName || ''}`.toLowerCase();
      const dept = (e.department?.name || '').toLowerCase();
      const desig = (e.designation?.name || '').toLowerCase();
      const email = (e.email || e.user?.email || '').toLowerCase();
      return name.includes(q) || dept.includes(q) || desig.includes(q) || email.includes(q);
    });
  }

  getFilteredDepartments(query: string): Department[] {
    const q = (query || '').toLowerCase().trim();
    if (!q) return this.departments;
    return this.departments.filter(d => d.name.toLowerCase().includes(q));
  }

  getFilteredStatuses(query: string): string[] {
    const q = (query || '').toLowerCase().trim();
    if (!q) return this.statusOptions;
    return this.statusOptions.filter(s => this.formatLabel(s).toLowerCase().includes(q) || s.toLowerCase().includes(q));
  }

  getFilteredPriorities(query: string): string[] {
    const q = (query || '').toLowerCase().trim();
    if (!q) return this.priorityOptions;
    return this.priorityOptions.filter(p => p.toLowerCase().includes(q));
  }

  getFilteredPlatforms(query: string): string[] {
    const q = (query || '').toLowerCase().trim();
    if (!q) return this.platformOptions;
    return this.platformOptions.filter(p => p.toLowerCase().includes(q));
  }

  getFilteredTypes(query: string): string[] {
    const q = (query || '').toLowerCase().trim();
    if (!q) return this.typeOptions;
    return this.typeOptions.filter(t => this.formatLabel(t).toLowerCase().includes(q) || t.toLowerCase().includes(q));
  }

  // Label Getters for Filters
  isCurrentUser(empId?: number | string): boolean {
    if (!empId) return false;
    return String(empId) === String(this.authService.currentUser()?.employeeId);
  }

  getSelectedEmployeeLabel(): string {
    if (!this.filterEmployee) return 'All Employees';
    const emp = this.employees.find(e => String(e.id) === String(this.filterEmployee));
    if (!emp) return 'All Employees';
    return `${emp.firstName} ${emp.lastName}${this.isCurrentUser(emp.id) ? ' (you)' : ''}`;
  }

  /** Filters on the department that raised the ticket, not the team working it. */
  getSelectedDeptLabel(): string {
    if (!this.filterDept) return 'All Departments';
    const dept = this.departments.find(d => String(d.id) === String(this.filterDept));
    return dept ? `From: ${dept.name}` : 'All Departments';
  }

  getSelectedStatusLabel(): string {
    if (!this.filterStatus) return 'All Statuses';
    return this.formatLabel(this.filterStatus);
  }

  getSelectedPriorityLabel(): string {
    if (!this.filterPriority) return 'All Priorities';
    return this.filterPriority;
  }

  getSelectedPlatformLabel(): string {
    if (!this.filterPlatform) return 'All Platforms';
    return this.filterPlatform;
  }

  getSelectedAssigneeLabel(): string {
    if (!this.filterAssignee) return 'Assigned to: anyone';
    if (this.filterAssignee === 'none') return 'Unassigned';
    if (this.filterAssignee === this.myEmployeeId()) return 'Assigned to me';
    const emp = this.allEmployees.find(e => String(e.id) === String(this.filterAssignee));
    return emp ? `Assigned: ${emp.firstName} ${emp.lastName || ''}`.trim() : 'Assigned to: anyone';
  }

  getFilteredAssignees(query: string): Employee[] {
    const q = (query || '').toLowerCase().trim();
    if (!q) return this.allEmployees;
    return this.allEmployees.filter(e =>
      `${e.firstName || ''} ${e.lastName || ''} ${e.designation?.name || ''} ${e.department?.name || ''}`.toLowerCase().includes(q));
  }

  selectAssigneeFilter(id: string | number) {
    this.filterAssignee = id ? String(id) : '';
    this.showAssigneeDropdown = false;
    this.assigneeSearchQuery = '';
    this.loadTickets();
  }

  // Select Action Handlers for Filters
  selectEmployeeFilter(id: string | number) {
    this.filterEmployee = id ? String(id) : '';
    this.showEmployeeDropdown = false;
    this.showAssigneeDropdown = false;
    this.employeeSearchQuery = '';
    this.loadTickets();
  }

  getEmployeeInitials(emp: Employee): string {
    const f = (emp.firstName || '')[0] || '';
    const l = (emp.lastName || '')[0] || '';
    return (f + l).toUpperCase() || '?';
  }

  selectDeptFilter(id: string | number) {
    this.filterDept = id ? String(id) : '';
    this.showDeptDropdown = false;
    this.loadTickets();
  }

  /** The reporter's own department — the default "raised by" value. */
  myDepartmentName(): string {
    return this.permissions?.departmentName ?? 'your department';
  }

  getModalRaisedByLabel(): string {
    const id = this.newTicket.raisedByDepartmentId;
    if (!id) return this.myDepartmentName();
    const d = this.departments.find(x => x.id === id);
    return d ? d.name : this.myDepartmentName();
  }

  selectModalRaisedBy(id: number | null) {
    this.newTicket.raisedByDepartmentId = id;
    this.showModalRaisedByDropdown = false;
    this.modalRaisedBySearchQuery = '';
  }

  selectStatusFilter(status: string) {
    this.filterStatus = status || '';
    this.showStatusDropdown = false;
    if (status === 'RESOLVED') {
      this.filterDateField = 'resolved';
    } else if (status === 'CLOSED') {
      this.filterDateField = 'closed';
    } else {
      this.filterDateField = 'created';
    }
    this.loadTickets();
  }

  selectPriorityFilter(priority: string) {
    this.filterPriority = priority || '';
    this.showPriorityDropdown = false;
    this.loadTickets();
  }

  selectPlatformFilter(platform: string) {
    this.filterPlatform = platform || '';
    this.showPlatformDropdown = false;
    this.loadTickets();
  }

  // Modal Select Handlers
  getSelectedModalTypeLabel(): string {
    return this.newTicket.type ? this.formatLabel(this.newTicket.type) : 'Select Type';
  }

  getSelectedModalPlatformLabel(): string {
    return this.newTicket.platform || 'Select Platform';
  }

  getSelectedModalPriorityLabel(): string {
    return this.newTicket.priority || 'Select Priority';
  }

  selectModalType(type: any) {
    this.newTicket.type = type;
    this.showModalTypeDropdown = false;
  }

  selectModalPlatform(platform: any) {
    this.newTicket.platform = platform;
    this.showModalPlatformDropdown = false;
  }

  selectModalPriority(priority: any) {
    this.newTicket.priority = priority;
    this.showModalPriorityDropdown = false;
  }

  getActiveFilterChips(): { key: string; label: string; clear: () => void }[] {
    const chips: { key: string; label: string; clear: () => void }[] = [];

    if (this.searchTerm) {
      chips.push({
        key: 'search',
        label: `Search: "${this.searchTerm}"`,
        clear: () => { this.searchTerm = ''; this.onSearch(); },
      });
    }

    if (this.filterMonth && this.filterMonth !== 'all') {
      const fieldName = this.filterDateField === 'resolved' ? 'Resolved' : (this.filterDateField === 'closed' ? 'Closed' : 'Created');
      chips.push({
        key: 'date',
        label: `Date (${fieldName}): ${this.formatLabel(this.filterMonth)}`,
        clear: () => { this.filterMonth = 'all'; this.loadTickets(); },
      });
    }

    if (this.filterDeadline && this.filterDeadline !== 'all') {
      chips.push({
        key: 'deadline',
        label: `Deadline: ${this.formatLabel(this.filterDeadline)}`,
        clear: () => { this.filterDeadline = 'all'; this.loadTickets(); },
      });
    }

    if (this.filterDept) {
      const dept = this.departments.find(d => String(d.id) === String(this.filterDept));
      chips.push({
        key: 'dept',
        label: `Dept: ${dept ? dept.name : this.filterDept}`,
        clear: () => { this.filterDept = ''; this.loadTickets(); },
      });
    }

    if (this.filterEmployee && !this.profileEmployeeId) {
      const emp = this.employees.find(e => String(e.id) === String(this.filterEmployee));
      chips.push({
        key: 'employee',
        label: `Employee: ${emp ? emp.firstName + ' ' + emp.lastName : this.filterEmployee}`,
        clear: () => { this.filterEmployee = ''; this.loadTickets(); },
      });
    }

    if (this.filterStatus) {
      chips.push({
        key: 'status',
        label: `Status: ${this.formatLabel(this.filterStatus)}`,
        clear: () => { this.filterStatus = ''; this.loadTickets(); },
      });
    }

    if (this.filterPriority) {
      chips.push({
        key: 'priority',
        label: `Priority: ${this.filterPriority}`,
        clear: () => { this.filterPriority = ''; this.loadTickets(); },
      });
    }

    if (this.filterPlatform) {
      chips.push({
        key: 'platform',
        label: `Platform: ${this.filterPlatform}`,
        clear: () => { this.filterPlatform = ''; this.loadTickets(); },
      });
    }

    return chips;
  }

  clearFilters() {
    this.filterDept = '';
    this.filterAssignee = '';
    this.filterEmployee = this.profileEmployeeId ? String(this.profileEmployeeId) : '';
    this.employeeSearchQuery = '';
    this.filterStatus = '';
    this.filterPriority = '';
    this.filterPlatform = '';
    this.filterMonth = 'all';
    this.filterDateField = 'created';
    this.filterDeadline = 'all';
    this.searchTerm = '';
    this.gridApi?.setGridOption('quickFilterText', '');
    this.loadTickets();
  }

  openCreateModal() {
    this.newTicket = {
      title: '',
      description: '',
      type: 'BUG',
      priority: 'MEDIUM',
      platform: 'WEB',
      // Defaults to the reporter's own department; they can change it if the
      // issue is being raised on another team's behalf.
      raisedByDepartmentId: this.permissions?.departmentId ?? null,
      attendanceDate: null,
    } as Partial<Ticket>;
    this.pendingAttachments = [];
    this.uploadingCount = 0;
    this.isDraggingFiles = false;
    this.modalTypeSearchQuery = '';
    this.modalPlatformSearchQuery = '';
    this.modalPrioritySearchQuery = '';
    this.modalRaisedBySearchQuery = '';
    this.closeAllDropdowns();
    this.showCreateModal = true;
  }

  closeCreateModal() {
    this.showCreateModal = false;
    this.closeAllDropdowns();
  }

  // ─── Image attachments ─────────────────────────────────────────────────────

  onAttachmentsPicked(event: Event) {
    const input = event.target as HTMLInputElement;
    if (input.files?.length) this.uploadFiles(Array.from(input.files));
    // Reset so picking the same file twice still fires a change event.
    input.value = '';
  }

  onAttachmentDrop(event: DragEvent) {
    event.preventDefault();
    this.isDraggingFiles = false;
    const files = Array.from(event.dataTransfer?.files ?? []);
    if (files.length) this.uploadFiles(files);
  }

  onAttachmentDragOver(event: DragEvent) {
    event.preventDefault();
    this.isDraggingFiles = true;
  }

  onAttachmentDragLeave() {
    this.isDraggingFiles = false;
  }

  private uploadFiles(files: File[]) {
    const remaining = this.maxAttachments - this.pendingAttachments.length - this.uploadingCount;
    if (remaining <= 0) {
      this.toast.error(`You can attach at most ${this.maxAttachments} files`);
      return;
    }

    const accepted = files.slice(0, remaining);
    if (files.length > remaining) {
      this.toast.error(`Only ${remaining} more file${remaining === 1 ? '' : 's'} can be attached`);
    }

    for (const file of accepted) {
      const ext = this.fileExtension(file.name);
      if (!this.allowedAttachmentExtensions.includes(ext)) {
        this.toast.error(`"${file.name}" is not an allowed file type`);
        continue;
      }
      if (file.size > this.maxAttachmentBytes) {
        this.toast.error(`"${file.name}" is larger than 20MB`);
        continue;
      }

      this.uploadingCount++;
      this.ticketService.uploadImage(file).subscribe({
        next: (res) => {
          this.pendingAttachments = [
            ...this.pendingAttachments,
            { fileName: file.name, fileUrl: res.url, fileSize: file.size },
          ];
          this.uploadingCount--;
        },
        error: () => {
          this.toast.error(`Failed to upload "${file.name}"`);
          this.uploadingCount--;
        },
      });
    }
  }

  /** Lowercased extension including the dot, e.g. ".pdf". */
  fileExtension(name: string): string {
    const i = (name || '').lastIndexOf('.');
    return i === -1 ? '' : name.slice(i).toLowerCase();
  }

  /** Only images get a thumbnail preview; everything else shows a typed badge. */
  isImageAttachment(fileName: string): boolean {
    return ['.jpg', '.jpeg', '.png', '.gif', '.webp', '.bmp', '.svg', '.heic']
      .includes(this.fileExtension(fileName));
  }

  /** Short uppercase label for a non-image file, e.g. "PDF", "XLSX". */
  fileTypeLabel(fileName: string): string {
    return this.fileExtension(fileName).replace('.', '').toUpperCase() || 'FILE';
  }

  /** Groups extensions so the badge can be colour-coded by kind. */
  fileTypeClass(fileName: string): string {
    const ext = this.fileExtension(fileName);
    if (['.pdf'].includes(ext)) return 'file-pdf';
    if (['.doc', '.docx', '.odt', '.rtf'].includes(ext)) return 'file-doc';
    if (['.xls', '.xlsx', '.ods', '.csv'].includes(ext)) return 'file-sheet';
    if (['.ppt', '.pptx', '.odp'].includes(ext)) return 'file-slide';
    if (['.zip', '.rar', '.7z'].includes(ext)) return 'file-archive';
    return 'file-generic';
  }

  removeAttachment(index: number) {
    this.pendingAttachments = this.pendingAttachments.filter((_, i) => i !== index);
  }

  formatFileSize(bytes?: number | null): string {
    if (!bytes) return '';
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }

  /** Quill leaves an empty document as "<p><br></p>" — treat that as no description. */
  private hasDescription(): boolean {
    const raw = this.newTicket.description ?? '';
    return raw.replace(/<[^>]*>/g, '').trim().length > 0;
  }

  canSubmit(): boolean {
    return !!this.newTicket.title?.trim() && !this.creating && this.uploadingCount === 0;
  }

  submitCreate() {
    if (!this.newTicket.title?.trim()) {
      this.toast.error('Ticket title is required');
      return;
    }
    if (this.uploadingCount > 0) {
      this.toast.error('Please wait for images to finish uploading');
      return;
    }
    if (this.isAttendanceIssue) {
      if (!(this.newTicket as any).attendanceDate) {
        this.toast.error('Select the date the attendance issue happened on');
        return;
      }
      // Checked here as well as on the server so the person sees it before the
      // round trip, not as a red toast after it.
      if (!this.pendingAttachments.length) {
        this.toast.error('Attach evidence before raising an attendance issue');
        return;
      }
    }

    this.creating = true;
    this.ticketService.createTicket({
      ...this.newTicket,
      description: this.hasDescription() ? this.newTicket.description : undefined,
      attachments: this.pendingAttachments,
    }).subscribe({
      next: (t) => {
        this.tickets = [t, ...this.tickets];
        this.loadStats();
        this.showCreateModal = false;
        this.creating = false;
        this.toast.success(`Ticket #${t.ticketNumber} created successfully!`);
      },
      error: (err) => {
        this.toast.error(err?.error?.message || 'Failed to create ticket');
        this.creating = false;
      },
    });
  }

  onRowClicked(event: any) {
    if (event.data) this.openTicketDetail(event.data.id);
  }

  openTicketDetail(id: number) {
    this.ticketService.getTicket(id).subscribe({
      next: (t) => (this.selectedTicket = t),
      error: () => this.toast.error('Failed to load ticket details'),
    });
  }

  onDetailClosed() {
    this.selectedTicket = null;
  }

  onTicketUpdated(updated: Ticket) {
    this.tickets = this.tickets.map((t) => (t.id === updated.id ? { ...t, ...updated } : t));
    this.selectedTicket = updated;
    this.loadStats();
  }

  formatLabel(val: string) {
    return (val || '').replace(/_/g, ' ');
  }

  escapeHtml(str: string): string {
    if (!str) return '';
    return str
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  }
}
