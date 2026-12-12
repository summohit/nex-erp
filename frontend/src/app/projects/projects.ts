import { Component, signal, inject, OnInit, computed, DestroyRef, HostListener, Input, Output, EventEmitter } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Router, RouterModule, ActivatedRoute, NavigationEnd } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { firstValueFrom } from 'rxjs';
import { filter } from 'rxjs/operators';
import { AgGridModule } from 'ag-grid-angular';
import { ColDef } from 'ag-grid-community';
import {
  LucidePlus,
  LucideKanban,
  LucideX,
  LucideUser,
  LucideCheck,
  LucideMoreHorizontal,
  LucideStar,
  LucideSearch,
  LucideClock,
  LucideEdit2,
  LucideArchive,
  LucideRotateCcw,
  LucideBrainCircuit,
  LucideLayoutGrid,
  LucideList,
  LucideListChecks,
  LucideChevronDown,
  LucideAlertTriangle,
  LucideUsers,
  LucideBriefcase,
  LucideFolder,
  LucideCheckSquare,
  LucideCalendar,
  LucideFilter,
  LucideMapPin,
  LucideExternalLink,
  LucideLayers,
  LucideCheckCircle2,
  LucidePaperclip,
  LucideUploadCloud,
  LucideFileText,
  LucideTrash2,
  LucideLoader2,
  LucideTag,
  LucideBuilding,
  LucideMail,
  LucidePhone,
  LucideActivity,
  LucideInfo,
  LucideCopy
} from '@lucide/angular';
import { ProjectsService } from '../services/projects';
import { ClientsService } from '../services/clients';
import { MasterDataService } from '../services/master-data.service';
import { SocketService } from '../services/socket.service';
import { EmployeeService } from '../services/employee.service';
import { AuthService } from '../services/auth.service';
import { UploadService } from '../services/upload.service';
import { HotToastService } from '@ngneat/hot-toast';
import { DialogService } from '../shared/services/dialog.service';
import { ProjectStarCellRendererComponent } from '../shared/components/project-star-cell-renderer.component';
import { ProjectActionCellRendererComponent } from '../shared/components/project-action-cell-renderer.component';
import { ProjectStatusCellRendererComponent } from '../shared/components/project-status-cell-renderer.component';
import { getAccessToken } from '../core/token-storage';
import { RoleService } from '../services/role.service';
import {
  TasksService, MyTask, TaskCapabilities, TaskType, LeadOption, TaskScope,
  PreSalesInfo, PreSalesTaskHistoryEntry, TaskPerformer,
} from '../services/tasks.service';

/**
 * Project status, as of the Delivery module: DRAFT, ACTIVE, ON_HOLD, AT_RISK,
 * COMPLETED, CLOSED, CANCELLED. The three legacy values are kept because a
 * cached response or an un-migrated row would otherwise render colourless.
 */
const STATUS_COLORS: Record<string, { bg: string; color: string }> = {
  DRAFT: { bg: '#f1f2f4', color: '#6b7280' },
  ACTIVE: { bg: '#dbeafe', color: '#1d4ed8' },
  ON_HOLD: { bg: '#f3efff', color: '#4f2aa7' },
  AT_RISK: { bg: '#dbeafe', color: '#0f4f9c' },
  COMPLETED: { bg: '#dcfce7', color: '#15803d' },
  CLOSED: { bg: '#e0e7ff', color: '#4338ca' },
  CANCELLED: { bg: '#dbeafe', color: '#0f4f9c' },
  // Retired vocabulary, still possible on unmigrated rows.
  FINISHED: { bg: '#dcfce7', color: '#15803d' },
  IN_PROGRESS: { bg: '#dbeafe', color: '#1d4ed8' },
  NOT_STARTED: { bg: '#f1f2f4', color: '#6b7280' },
  ARCHIVED: { bg: '#dbeafe', color: '#0f4f9c' },
  BLOCKED: { bg: '#dbeafe', color: '#0f4f9c' }
};

/**
 * Where a project sits in the closure process (§5).
 *
 * Labels rather than raw values: WORK_PENDING is what the column holds, "Work
 * in progress" is what somebody filtering for it has in mind.
 */
export const PROJECT_CLOSURE_STATUSES = [
  { value: 'WORK_PENDING', label: 'Work in progress' },
  { value: 'SIGNOFF_PENDING', label: 'Awaiting sign-off' },
  { value: 'FINANCE_PENDING', label: 'Awaiting finance' },
  { value: 'PAYMENT_PENDING', label: 'Awaiting payment' },
  { value: 'FULLY_CLOSED', label: 'Fully closed' },
];

export const PROJECT_STATUSES = [
  'DRAFT', 'ACTIVE', 'ON_HOLD', 'AT_RISK', 'COMPLETED', 'CLOSED', 'CANCELLED'
] as const;

export const PROJECT_PRIORITIES = ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW'] as const;

const PRIORITY_COLORS: Record<string, { bg: string; color: string }> = {
  CRITICAL: { bg: '#dbeafe', color: '#0f4f9c' },
  HIGH: { bg: '#dbeafe', color: '#0f4f9c' },
  MEDIUM: { bg: '#f3efff', color: '#4f2aa7' },
  LOW: { bg: '#f1f5f9', color: '#475569' }
};

function getStatusColors(status: string): { bg: string; color: string } {
  return STATUS_COLORS[(status || '').toUpperCase()] || { bg: '#f1f2f4', color: '#44546f' };
}

import { TaskTransferComponent } from '../shared/components/task-transfer/task-transfer';
import { LocationPickerComponent } from '../shared/components/task-locations/location-picker';
import { LocationExecutionsComponent } from '../shared/components/task-locations/location-executions';
import { TaskLocationsService, TaskLocation, ProjectCity, ProjectSite, LOCATION_TRACKING_ENABLED } from '../services/task-locations.service';
import { ProjectLocationsEditorComponent } from '../shared/components/task-locations/project-locations-editor';
import { PageHeaderComponent } from '../shared/components/page-header/page-header';
@Component({
  selector: 'app-projects',
  standalone: true,
  imports: [PageHeaderComponent, TaskTransferComponent, LocationPickerComponent, LocationExecutionsComponent, ProjectLocationsEditorComponent, 
    CommonModule, FormsModule, RouterModule, LucidePlus, LucideKanban,
    LucideX, LucideUser, LucideBrainCircuit,
    LucideCheck, LucideStar, LucideSearch, LucideClock, LucideEdit2, LucideArchive, LucideRotateCcw,
    LucideLayoutGrid, LucideList, LucideListChecks, LucideChevronDown, LucideAlertTriangle, LucideUsers,
    LucideBriefcase, LucideFolder, LucideCheckSquare, LucideCalendar, LucideFilter, LucideMapPin, LucideExternalLink, LucideLayers, LucideCheckCircle2,
    LucidePaperclip, LucideUploadCloud, LucideFileText, LucideTrash2, LucideLoader2,
    LucideTag, LucideBuilding, LucideMail, LucidePhone, LucideActivity, LucideInfo,
    LucideCopy,
    AgGridModule
  ],
  templateUrl: './projects.html',
  styleUrls: ['./projects.css']
})
export class ProjectsComponent implements OnInit {
  private projectsService = inject(ProjectsService);
  private roles = inject(RoleService);
  private clientsService = inject(ClientsService);
  private masterDataService = inject(MasterDataService);
  private employeeService = inject(EmployeeService);
  private router = inject(Router);
  private authService = inject(AuthService);
  private tasksService = inject(TasksService);
  private socketService = inject(SocketService);
  private uploadService = inject(UploadService);
  private toast = inject(HotToastService);
  private route = inject(ActivatedRoute);
  private dialog = inject(DialogService);
  private destroyRef = inject(DestroyRef);

  showArchiveWarningModal = false;
  pendingArchiveProjectId: number | null = null;
  pendingArchiveProject: any | null = null;
  archiveWarningMessage = '';
  isArchiving = false;

  // ── Duplicate Project modal ────────────────────────────────────────────
  duplicateModalProject = signal<any | null>(null);
  duplicateCopy = signal<Record<string, boolean>>({
    summary: true,
    boards: true,
    members: true,
    milestones: true,
    tasks: true,
    taskAssignments: true,
    taskDependencies: true,
    labels: true,
    attachments: true,
    evidence: true,
    // Historical or operational records stay behind by default.
    comments: false,
    activity: false,
    timeLogs: false,
    clientVisits: false,
    tickets: false,
    discussions: false,
    budgetRequests: false,
  });
  duplicateSubmitting = signal<boolean>(false);

  duplicateCopyOptions: { key: string; label: string }[] = [
    { key: 'summary', label: 'Summary' },
    { key: 'boards', label: 'Board' },
    { key: 'members', label: 'Team members' },
    { key: 'tasks', label: 'List (tasks & subtasks)' },
    { key: 'milestones', label: 'Milestones' },
    { key: 'labels', label: 'Labels' },
    { key: 'attachments', label: 'Attachments' },
    { key: 'evidence', label: 'Evidence' },
    { key: 'clientVisits', label: 'Field Visits' },
    { key: 'tickets', label: 'Tickets' },
    { key: 'discussions', label: 'Discussions' },
    { key: 'budgetRequests', label: 'Budget requests' },
    { key: 'comments', label: 'Comments' },
    { key: 'activity', label: 'Activity history' },
    { key: 'timeLogs', label: 'Time logs' },
  ];

  setDuplicateCopy(key: string, value: boolean) {
    this.duplicateCopy.update((c) => ({ ...c, [key]: value }));
  }

  currentUser = this.authService.currentUser;

  projects = signal<any[]>([]);
  archivedProjects = signal<any[]>([]);
  clients = signal<any[]>([]);
  /** Active departments, for the project form and the Department filter. */
  departments = signal<any[]>([]);
  /**
   * §4: the project form's Client field lists LEAD CONTACTS, not clients —
   * at the point a project is opened, the contact is who the business knows.
   * Choosing one resolves server-side to the Client the project is saved
   * against, creating it if there is not one already.
   */
  leadContacts = signal<any[]>([]);
  employees = signal<any[]>([]);
  searchQuery = signal<string>('');
  activeTab = signal<'all' | 'starred' | 'recent' | 'archived' | 'my-tasks'>(
    (() => {
      try {
        if (typeof window !== 'undefined' && window.location.pathname.startsWith('/tasks')) {
          return 'my-tasks';
        }
        if (typeof window !== 'undefined') {
          const urlParams = new URLSearchParams(window.location.search);
          const tab = urlParams.get('tab') as any;
          if (['all', 'starred', 'recent', 'archived'].includes(tab)) {
            return tab;
          }
        }
        const saved = (localStorage.getItem('projects-board-tab') || localStorage.getItem('projects-active-tab')) as any;
        return (saved && ['all', 'starred', 'recent', 'archived'].includes(saved)) ? saved : 'all';
      } catch (e) {
        return 'all';
      }
    })()
  );
  viewMode = signal<'card' | 'table'>((localStorage.getItem('projects-view-mode') as 'card' | 'table') || 'table');
  quickFilter = signal<'none' | 'overdue' | 'due-week' | 'led-by-me'>('none');

  // ── My Tasks ───────────────────────────────────────────────────────────
  myTasks = signal<MyTask[]>([]);
  myTasksLoading = signal<boolean>(false);
  myTasksLoaded = signal<boolean>(false);
  myTasksTruncated = signal<boolean>(false);
  // This is a personal work register, so start with the complete assignment
  // history. The control still lets someone hide completed work when they
  // want to focus on their active queue.
  myTasksShowDone = signal<boolean>(true);
  /** Tracks if user explicitly clicked the Assigned to me / Everyone toggle */
  userExplicitlyToggledScope = false;

  private isUserAdmin(): boolean {
    if (this.taskCapabilities().isAdmin) {
      return true;
    }
    const role = this.currentUser()?.role || this.authService.currentUser()?.role;
    if (role === 'ADMIN' || role === 'SUPERADMIN') {
      return true;
    }
    try {
      const token = getAccessToken();
      if (token) {
        const parts = token.split('.');
        if (parts.length > 1) {
          const payload = JSON.parse(atob(parts[1]));
          if (payload?.role === 'ADMIN' || payload?.role === 'SUPERADMIN') {
            return true;
          }
        }
      }
    } catch (e) {}
    return false;
  }

  /**
   * Whose tasks the list is showing.
   *
   * Only administrators are offered 'all'; for administrators, it defaults to 'all'
   * ("Everyone") so they see company work without having to toggle manually.
   */
  myTasksScope = signal<TaskScope>(
    (() => {
      try {
        const token = getAccessToken();
        if (token) {
          const parts = token.split('.');
          if (parts.length > 1) {
            const payload = JSON.parse(atob(parts[1]));
            if (payload?.role === 'ADMIN' || payload?.role === 'SUPERADMIN') {
              return 'all';
            }
          }
        }
      } catch (e) {}
      return 'mine';
    })()
  );
  /** Answered by the server so the department rule has one authority. */
  taskCapabilities = signal<TaskCapabilities>({ canCreateTask: false, canCreateGeneral: false, canCreateAnywhere: false, isAdmin: false });
  pmDropdownOpen = signal(false);
  pmSearchQuery = signal<string>('');

  /**
   * The technical architect picker.
   *
   * Its own list rather than a role dropdown on each member, because this is
   * the question the owner is actually answering — who holds the shape of the
   * work — and it belongs next to the manager it sits beside.
   */
  architectDropdownOpen = signal(false);
  architectSearchQuery = signal<string>('');
  coordinatorDropdownOpen = signal(false);
  coordinatorSearchQuery = signal<string>('');
  leadEngineerDropdownOpen = signal(false);
  leadEngineerSearchQuery = signal<string>('');

  private filterEmployees(query: string) {
    const q = query.toLowerCase().trim();
    const all = this.employees() || [];
    if (!q) return all;
    return all.filter((e: any) =>
      `${e.firstName || ''} ${e.lastName || ''}`.toLowerCase().includes(q) ||
      (e.user?.email || '').toLowerCase().includes(q) ||
      (e.designation?.name || '').toLowerCase().includes(q) ||
      (e.department?.name || '').toLowerCase().includes(q)
    );
  }

  filteredCoordinatorEmployees = computed(() => this.filterEmployees(this.coordinatorSearchQuery()));
  filteredLeadEngineerEmployees = computed(() => this.filterEmployees(this.leadEngineerSearchQuery()));

  filteredArchitectEmployees = computed(() => {
    const q = this.architectSearchQuery().toLowerCase().trim();
    const all = this.employees() || [];
    if (!q) return all;
    return all.filter((e: any) =>
      `${e.firstName || ''} ${e.lastName || ''}`.toLowerCase().includes(q) ||
      (e.user?.email || '').toLowerCase().includes(q) ||
      (e.designation?.name || '').toLowerCase().includes(q) ||
      (e.department?.name || '').toLowerCase().includes(q)
    );
  });

  projectManagerEmployees = computed(() => {
    return this.employees().filter((e: any) =>
      e.isProjectManager === true || /project.*manager|manager.*project/i.test(e.designation?.name || '')
    );
  });

  filteredPmEmployees = computed(() => {
    const q = this.pmSearchQuery().toLowerCase().trim();
    const all = this.employees() || [];
    if (!q) {
      const pms = all.filter((e: any) =>
        e.isProjectManager === true || /project.*manager|manager.*project/i.test(e.designation?.name || '')
      );
      const others = all.filter((e: any) => !pms.includes(e));
      return [...pms, ...others];
    }
    return all.filter((e: any) =>
      `${e.firstName || ''} ${e.lastName || ''}`.toLowerCase().includes(q) ||
      (e.user?.email || '').toLowerCase().includes(q) ||
      (e.designation?.name || '').toLowerCase().includes(q) ||
      (e.department?.name || '').toLowerCase().includes(q)
    );
  });

  get isProjectManager(): boolean {
    const empId = this.currentUser()?.employeeId;
    if (!empId) return false;
    return this.projectManagerEmployees().some((e: any) => e.id === empId);
  }

  getPmName(id: number): string {
    const emp = this.employees().find((e: any) => e.id === id);
    return emp ? `${emp.firstName || ''} ${emp.lastName || ''}`.trim() : '';
  }

  getPmInitial(id: number): string {
    const emp = this.employees().find((e: any) => e.id === id);
    if (!emp) return '?';
    return ((emp.firstName || '')[0] || '').toUpperCase();
  }

  getPmAvatarUrl(id: number): string | null {
    const emp = this.employees().find((e: any) => e.id === id);
    return emp?.avatarUrl || null;
  }

  getPmColor(id: number): string {
    const colors = ['#6366f1', '#8b5cf6', '#6b3fd6', '#1373e5', '#1373e5', '#0f4f9c', '#22c55e', '#06b6d4', '#3b82f6'];
    return colors[id % colors.length];
  }

  // --- Avatar stack (team members) ---
  readonly maxStackAvatars = 4;

  memberDisplayName(m: any): string {
    const emp = m?.employee || m;
    return `${emp?.firstName || ''} ${emp?.lastName || ''}`.trim() || 'Unknown';
  }

  isProjectOverdue(p: any): boolean {
    if (!p?.endDate || this.isProjectClosed(p)) return false;
    const end = new Date(p.endDate);
    const now = new Date();
    now.setHours(0, 0, 0, 0);
    return end.getTime() < now.getTime();
  }

  private memberInitial(m: any): string {
    const emp = m?.employee || m;
    return ((emp?.firstName || '?')[0] || '?').toUpperCase();
  }

  private memberAvatarUrl(m: any): string | null {
    return m?.employee?.avatarUrl || m?.avatarUrl || null;
  }

  getTeamStack(project: any): { visible: any[]; overflow: number } {
    const members: any[] = project?.members || [];
    const visible = members.slice(0, this.maxStackAvatars);
    const overflow = Math.max(0, members.length - visible.length);
    return { visible, overflow };
  }

  private readonly avatarBase = `width:28px;height:28px;border-radius:50%;border:2px solid #fff;display:inline-flex;align-items:center;justify-content:center;font-size:11px;font-weight:700;color:#fff;box-shadow:0 1px 3px rgba(9,30,66,.2);flex-shrink:0;`;

  /** Builds an avatar + name chip for a single person, for use in ag-Grid cellRenderers. */
  private buildPersonHtml(person: any): string {
    if (!person) return '<span style="color:#94a3b8;font-size:12px;">—</span>';
    const name = `${person.firstName || ''} ${person.lastName || ''}`.trim() || 'Unknown';
    const initial = ((person.firstName || '?')[0] || '?').toUpperCase();
    const avatarStyle = `width:24px;height:24px;border-radius:50%;display:inline-flex;align-items:center;justify-content:center;font-size:10px;font-weight:700;color:#fff;flex-shrink:0;`;
    const avatar = person.avatarUrl
      ? `<span style="${avatarStyle}background:url('${person.avatarUrl}') center/cover no-repeat;"></span>`
      : `<span style="${avatarStyle}background:${this.getPmColor(person.id || 0)};">${initial}</span>`;
    return `<div style="display:flex;align-items:center;gap:6px;">${avatar}<span>${name}</span></div>`;
  }

  /** Builds a wrapped list of avatar + name chips, for use in ag-Grid cellRenderers. */
  private buildPeopleHtml(people: any[]): string {
    if (!people?.length) return '<span style="color:#94a3b8;font-size:12px;">—</span>';
    return `<div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;">${people.map(p => this.buildPersonHtml(p)).join('')}</div>`;
  }

  /** Builds a raw-HTML avatar stack for use in ag-Grid cellRenderers (inline styles — no component CSS available). */
  buildTeamStackHtml(project: any): string {
    const members: any[] = project?.members || [];
    const total = members.length;
    if (total === 0) return '<span style="color:#94a3b8;font-size:12px;">—</span>';

    const visible = members.slice(0, this.maxStackAvatars);
    const overflow = Math.max(0, total - visible.length);

    const circles = visible.map((m, i) => {
      const url = this.memberAvatarUrl(m);
      const name = this.esc(this.memberDisplayName(m));
      const ml = i === 0 ? '0' : '-8px';
      const z = visible.length - i;
      const empId = m.employeeId || m.employee?.id || m.id;
      const linkOpen = empId ? `<a href="/employees/${empId}/profile" style="display:inline-block;line-height:0;margin-left:${ml};z-index:${z};text-decoration:none;" title="${name} — View Profile">` : '';
      const linkClose = empId ? `</a>` : '';
      const marginStyle = empId ? 'margin-left:0;z-index:auto;' : `margin-left:${ml};z-index:${z};`;

      if (url) {
        return `${linkOpen}<span style="${this.avatarBase}${marginStyle}background:url('${url}') center/cover no-repeat;" title="${name}"></span>${linkClose}`;
      }
      const color = this.getPmColor(m.employeeId || m.id || i);
      return `${linkOpen}<span style="${this.avatarBase}${marginStyle}background:${color};" title="${name}">${this.memberInitial(m)}</span>${linkClose}`;
    }).join('');

    const overflowCircle = overflow > 0
      ? `<span style="${this.avatarBase}margin-left:-8px;background:#44546f;font-size:9px;">+${overflow}</span>`
      : '';

    const countBtn = `<button
        data-team-project-id="${project.id}"
        style="margin-left:8px;border:none;background:none;padding:2px 6px;border-radius:10px;cursor:pointer;font-size:11px;font-weight:600;color:#44546f;background:#f1f2f4;"
        title="View all members">
        ${total}
      </button>`;

    return `<div style="display:flex;align-items:center;height:100%;">${circles}${overflowCircle}${countBtn}</div>`;
  }

  // ── Assigned users ─────────────────────────────────────────────────────
  // Separate from project managers: a manager owns the delivery, a user works
  // on it. They are stored as ProjectMember MEMBER rows, and somebody picked
  // in both lists keeps the higher role — the server collapses the duplicate.
  memberDropdownOpen = signal<boolean>(false);
  memberSearchQuery = signal<string>('');

  filteredMemberEmployees = computed(() => {
    const q = this.memberSearchQuery().toLowerCase().trim();
    const all = this.employees() || [];
    if (!q) return all;
    return all.filter((e: any) =>
      `${e.firstName} ${e.lastName}`.toLowerCase().includes(q) ||
      (e.user?.email || '').toLowerCase().includes(q) ||
      (e.designation?.name || '').toLowerCase().includes(q) ||
      (e.department?.name || '').toLowerCase().includes(q)
    );
  });

  toggleMember(id: number) {
    const idx = this.projectForm.memberIds.indexOf(id);
    if (idx >= 0) {
      this.projectForm.memberIds.splice(idx, 1);
    } else {
      this.projectForm.memberIds.push(id);
    }
  }

  removeMember(id: number) {
    const idx = this.projectForm.memberIds.indexOf(id);
    if (idx >= 0) this.projectForm.memberIds.splice(idx, 1);
  }

  togglePm(id: number) {
    const idx = this.projectForm.pmIds.indexOf(id);
    if (idx >= 0) {
      this.projectForm.pmIds.splice(idx, 1);
    } else {
      this.projectForm.pmIds.push(id);
    }
  }

  removePm(id: number) {
    const idx = this.projectForm.pmIds.indexOf(id);
    if (idx >= 0) this.projectForm.pmIds.splice(idx, 1);
  }

  toggleArchitect(id: number) {
    const idx = this.projectForm.architectIds.indexOf(id);
    if (idx >= 0) {
      this.projectForm.architectIds.splice(idx, 1);
    } else {
      this.projectForm.architectIds.push(id);
    }
  }

  removeArchitect(id: number) {
    const idx = this.projectForm.architectIds.indexOf(id);
    if (idx >= 0) this.projectForm.architectIds.splice(idx, 1);
  }

  toggleCoordinator(id: number) {
    const idx = this.projectForm.coordinatorIds.indexOf(id);
    if (idx >= 0) this.projectForm.coordinatorIds.splice(idx, 1);
    else this.projectForm.coordinatorIds.push(id);
  }

  removeCoordinator(id: number) {
    const idx = this.projectForm.coordinatorIds.indexOf(id);
    if (idx >= 0) this.projectForm.coordinatorIds.splice(idx, 1);
  }

  toggleLeadEngineer(id: number) {
    const idx = this.projectForm.leadEngineerIds.indexOf(id);
    if (idx >= 0) this.projectForm.leadEngineerIds.splice(idx, 1);
    else this.projectForm.leadEngineerIds.push(id);
  }

  removeLeadEngineer(id: number) {
    const idx = this.projectForm.leadEngineerIds.indexOf(id);
    if (idx >= 0) this.projectForm.leadEngineerIds.splice(idx, 1);
  }
  
  // Local persistence for Starred & Recently Viewed
  starredBoardIds = signal<number[]>([]);
  recentlyViewedIds = signal<number[]>([]);

  isCreateModalOpen = signal(false);
  isSubmitted = signal(false);
  editingProjectId = signal<number | null>(null);
  /**
   * Edit-only mode: a project's Summary embeds this component to open the
   * very same edit form over its own page. Nothing else of the boards page is
   * rendered or loaded; closing the form tells the host whether it saved.
   */
  /** 17 Nov 2026: set inside an employee profile — only that person's boards. */
  @Input() profileEmployeeId: number | null = null;
  /** Which profile tab this instance serves. */
  @Input() profileTab: 'projects' | 'tasks' = 'projects';
  @Input() editOnlyProjectId: number | null = null;
  @Output() editClosed = new EventEmitter<boolean>();
  /** Which field the host wants in view and highlighted when the form opens. */
  @Input() editFocus: 'budget' | 'hours' | 'code' | null = null;
  /** Project code in the edit form (super admin only); compared with the original on save. */
  editKey = '';
  private originalKey = '';
  private editSaved = false;
  teamModalProject = signal<any | null>(null);

  openTeamModal(project: any, event?: Event) {
    if (event) event.stopPropagation();
    this.teamModalProject.set(project);
  }

  closeTeamModal() {
    this.teamModalProject.set(null);
  }

  setViewMode(mode: 'card' | 'table') {
    this.viewMode.set(mode);
    localStorage.setItem('projects-view-mode', mode);
  }

  setQuickFilter(filter: 'none' | 'overdue' | 'due-week' | 'led-by-me') {
    this.quickFilter.set(this.quickFilter() === filter ? 'none' : filter);
  }

  isProjectClosed(p: any): boolean {
    return p.workStatus === 'FINISHED' || p.status === 'ARCHIVED';
  }

  private applyQuickFilter(list: any[]): any[] {
    const filter = this.quickFilter();
    if (filter === 'none') return list;

    if (filter === 'led-by-me') {
      const empId = this.currentUser()?.employeeId;
      return list.filter(p => p.lead?.id === empId);
    }

    const now = new Date();
    const weekFromNow = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);
    return list.filter(p => {
      if (!p.endDate || this.isProjectClosed(p)) return false;
      const end = new Date(p.endDate);
      if (filter === 'overdue') return end < now;
      if (filter === 'due-week') return end >= now && end <= weekFromNow;
      return true;
    });
  }

  // ── Point 17 (29 Nov 2026): filter by health ──
  static readonly HEALTH = [
    { key: 'over-budget', label: 'Over budget', color: '#dc2626', tip: 'Spent more than the approved budget' },
    { key: 'near-budget', label: 'Near budget', color: '#d97706', tip: '80% or more of the budget used' },
    { key: 'overdue', label: 'Past deadline', color: '#b91c1c', tip: 'Deadline passed and not finished' },
    { key: 'at-risk', label: 'At risk', color: '#ea580c', tip: 'More of the time used than of the work done' },
    { key: 'on-track', label: 'On track', color: '#16a34a', tip: 'Within budget, on time, work keeping pace' },
  ] as const;
  healthOptions = ProjectsComponent.HEALTH;
  healthFilter = signal<string>('none');
  setHealthFilter(key: string) { this.healthFilter.set(this.healthFilter() === key ? 'none' : key); }
  /** One health per open project, worst first; null for closed projects. */
  projectHealthKey(p: any): string | null {
    if (this.isProjectClosed(p) || ['COMPLETED', 'CLOSED', 'CANCELLED'].includes(String(p?.status || '').toUpperCase())) return null;
    const total = Number(p?.budgetAmount) || 0;
    const used = Number(p?.budgetUsed) || 0;
    const money = !!p?.canViewFinancials && total > 0;
    if (money && (used > total || Number(p?.budgetRemaining) < 0)) return 'over-budget';
    const now = Date.now();
    const end = p?.endDate ? new Date(p.endDate).getTime() : null;
    if (end !== null && end < new Date().setHours(0, 0, 0, 0)) return 'overdue';
    if (money && used / total >= 0.8) return 'near-budget';
    const start = p?.startDate ? new Date(p.startDate).getTime() : null;
    if (start !== null && end !== null && end > start && now > start) {
      const timePct = Math.min(100, ((now - start) / (end - start)) * 100);
      if (timePct > (Number(p?.progress) || 0) + 10) return 'at-risk';
    }
    return 'on-track';
  }
  projectHealthMeta(p: any) { const k = this.projectHealthKey(p); return ProjectsComponent.HEALTH.find(h => h.key === k) || null; }
  healthCounts = computed(() => {
    // #18: counts follow the chosen status (and progress band).
    const out: Record<string, number> = {};
    for (const p of this.applyStatusProgress(this.myProjects())) { const k = this.projectHealthKey(p); if (k) out[k] = (out[k] || 0) + 1; }
    return out;
  });

  // ── #18 (2 Dec 2026): status and progress groups ──
  static readonly STATUS = [
    { key: 'all', label: 'All projects', tip: 'Every project in this tab' },
    { key: 'not-started', label: 'Not started', tip: 'Stage is Not started, or the start date is still ahead' },
    { key: 'ongoing', label: 'Ongoing', tip: 'Started and not finished — includes overdue projects' },
    { key: 'in-progress', label: 'In progress', tip: 'Started, not finished and still within the deadline' },
    { key: 'overdue', label: 'Overdue', tip: 'Deadline has passed and the project is not finished' },
    { key: 'completed', label: 'Completed', tip: 'Stage is Finished or Completed, or the project is closed' },
  ] as const;
  static readonly PROGRESS = [
    { key: '0-20', label: '0–20%', min: 0, max: 20 }, { key: '20-40', label: '20–40%', min: 20, max: 40 },
    { key: '40-60', label: '40–60%', min: 40, max: 60 }, { key: '60-80', label: '60–80%', min: 60, max: 80 },
    { key: '80-100', label: '80–100%', min: 80, max: 101 },
  ] as const;
  statusOptions = ProjectsComponent.STATUS;
  progressOptions = ProjectsComponent.PROGRESS;
  statusFilter = signal<string>('all');
  progressFilter = signal<string>('none');
  setStatusFilter(k: string) { this.statusFilter.set(k); }
  setProgressFilter(k: string) { this.progressFilter.set(this.progressFilter() === k ? 'none' : k); }
  /** Progress % = tasks done ÷ all tasks; the project's own figure when it has no tasks. */
  projectPct(p: any): number {
    const total = Number(p?.totalIssues ?? p?._count?.issues ?? 0);
    if (total > 0) return Math.round(((total - Number(p?.remainingIssues ?? 0)) / total) * 100);
    return Math.round(Number(p?.progress) || 0);
  }
  projectStatusKeys(p: any): string[] {
    const ws = String(p?.workStatus || '').toUpperCase();
    if (this.isProjectClosed(p) || ['FINISHED', 'COMPLETED', 'DONE', 'CLOSED'].includes(ws) || ['COMPLETED', 'CLOSED'].includes(String(p?.status || '').toUpperCase())) return ['completed'];
    const today = new Date().setHours(0, 0, 0, 0);
    const start = p?.startDate ? new Date(p.startDate).getTime() : null;
    if (['NOT_STARTED', 'PLANNING', 'PLANNED', 'BACKLOG'].includes(ws) || (start !== null && start > Date.now() && !this.projectPct(p))) return ['not-started'];
    const overdue = !!p?.endDate && new Date(p.endDate).getTime() < today;
    return overdue ? ['ongoing', 'overdue'] : ['ongoing', 'in-progress'];
  }
  private applyStatusProgress(list: any[]): any[] {
    const st = this.statusFilter(), pr = this.progressOptions.find(o => o.key === this.progressFilter());
    return list.filter(p => (st === 'all' || this.projectStatusKeys(p).includes(st))
      && (!pr || (this.projectPct(p) >= pr.min && this.projectPct(p) < pr.max)));
  }
  statusCounts = computed(() => {
    const out: Record<string, number> = { all: 0 };
    for (const p of this.myProjects()) { out['all']++; for (const k of this.projectStatusKeys(p)) out[k] = (out[k] || 0) + 1; }
    return out;
  });
  progressCounts = computed(() => {
    const out: Record<string, number> = {}; const st = this.statusFilter();
    for (const p of this.myProjects()) {
      if (st !== 'all' && !this.projectStatusKeys(p).includes(st)) continue;
      const pct = this.projectPct(p); const b = this.progressOptions.find(o => pct >= o.min && pct < o.max); if (b) out[b.key] = (out[b.key] || 0) + 1;
    }
    return out;
  });
  /** #21: Super Admin, or a project manager on any board. */
  canEstimate = computed(() => {
    const u: any = this.currentUser(); if (String(u?.role || '').toUpperCase() === 'SUPERADMIN') return true;
    const me = u?.employeeId;
    return !!me && this.myProjects().some((p: any) => (p.members || []).some((m: any) => (m.employeeId === me || m.employee?.id === me) && m.role === 'PROJECT_MANAGER'));
  });
  chipFiltersOn = computed(() => this.statusFilter() !== 'all' || this.progressFilter() !== 'none' || this.healthFilter() !== 'none' || this.quickFilter() !== 'none');
  clearChipFilters() { this.statusFilter.set('all'); this.progressFilter.set('none'); this.healthFilter.set('none'); this.quickFilter.set('none'); }

  quickFilterCounts = computed(() => {
    const base = this.myProjects();
    const empId = this.currentUser()?.employeeId;
    const now = new Date();
    const weekFromNow = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);
    let overdue = 0, dueWeek = 0, ledByMe = 0;
    for (const p of base) {
      if (p.lead?.id === empId) ledByMe++;
      if (!p.endDate || this.isProjectClosed(p)) continue;
      const end = new Date(p.endDate);
      if (end < now) overdue++;
      else if (end <= weekFromNow) dueWeek++;
    }
    return { overdue, dueWeek, ledByMe };
  });

  // AG Grid: Table View
  // Show a useful first page of the work register while retaining a pager for
  // longer assignment histories.
  paginationPageSize = 10;
  paginationPageSizeOptions = [5, 10, 20, 50];
  gridApi: any;
  selectedProjects = signal<any[]>([]);

  gridOptions = {
    // The list has a deliberately small column set; size its rows naturally
    // and keep every column inside the table instead of creating grid scrollbars.
    domLayout: 'autoHeight' as const,
    suppressHorizontalScroll: true,
    rowSelection: {
      mode: 'multiRow' as const,
      checkboxes: true,
      headerCheckbox: true,
      enableClickSelection: false
    }
  };

  defaultColDef: ColDef = {
    sortable: true,
    filter: true,
    resizable: true
  };

  onBoardsGridReady(params: any) {
    this.gridApi = params.api;
  }

  onBoardsSelectionChanged() {
    if (this.gridApi) this.selectedProjects.set(this.gridApi.getSelectedRows());
  }

  clearSelection() {
    this.gridApi?.deselectAll();
    this.selectedProjects.set([]);
  }

  bulkArchiveSelected() {
    const selected = this.selectedProjects();
    if (selected.length === 0) return;
    if (!confirm(`Archive ${selected.length} selected board(s)?`)) return;

    let remaining = selected.length;
    selected.forEach((p) => {
      this.projectsService.archiveProject(p.id, false).subscribe({
        next: () => {
          remaining--;
          if (remaining === 0) {
            this.clearSelection();
            this.loadProjects();
            this.loadArchivedProjects();
            this.toast.success(`${selected.length} board(s) archived`);
          }
        },
        error: (err) => {
          remaining--;
          this.toast.error(err?.error?.message || `Failed to archive "${p.name}"`);
          if (remaining === 0) {
            this.clearSelection();
            this.loadProjects();
            this.loadArchivedProjects();
          }
        }
      });
    });
  }

  /**
   * Whether money is on screen at all.
   *
   * The server decides per project and stamps each row with
   * `canViewFinancials` — a project manager sees the budget of the projects
   * they run and nobody else's, so this is not a single answer about the
   * viewer. The columns appear if any row grants them, and each cell falls
   * back to a dash for the rows that do not.
   */
  canSeeAnyFinancials = computed(() =>
    this.filteredProjects().some((p: any) => p.canViewFinancials)
  );

  /** Keep an over-budget project visually full while its label carries the overrun. */
  projectBudgetBarWidth(project: any): number {
    const total = Number(project?.budgetAmount) || 0;
    const used = Number(project?.budgetUsed) || 0;
    return total > 0 ? Math.min(100, Math.max(0, (used / total) * 100)) : 0;
  }

  private money(value: number | null | undefined, row: any): string {
    if (!row?.canViewFinancials) return '<span class="cell-muted">—</span>';
    if (value == null) return '<span class="cell-muted">—</span>';
    const symbol = row.currency === 'USD' ? '$' : row.currency === 'EUR' ? '€' : '₹';
    return `${symbol}${Number(value).toLocaleString('en-IN')}`;
  }

  private hours(value: number | null | undefined): string {
    if (value == null) return '<span class="cell-muted">—</span>';
    const rounded = Math.round(Number(value) * 10) / 10;
    return `${rounded.toLocaleString('en-IN')}h`;
  }

  /**
   * §2.1 list columns. A computed rather than a fixed array because the money
   * columns come and go with the rows the viewer is allowed to see.
   */
  boardsColumnDefs = computed<ColDef[]>(() => {
    const cols: ColDef[] = [
      {
        headerName: '',
        field: 'star',
        width: 56,
        sortable: false,
        filter: false,
        resizable: false,
        cellRenderer: ProjectStarCellRendererComponent,
        cellRendererParams: {
          isStarred: (data: any) => this.isStarred(data.id),
          onToggle: (data: any) => this.toggleStar(data.id)
        }
      },
      {
        // Rule 10: the project code is a column of its own, searchable and
        // sortable. It used to be tacked onto the end of the name cell, where
        // it could not be sorted on and read as part of the title.
        headerName: 'Code',
        field: 'key',
        width: 140,
        minWidth: 120,
        cellRenderer: (params: any) => {
          if (!params.value) return '<span class="cell-muted">—</span>';
          const id = params.data?.id;
          const code = this.esc(params.value);
          return id
            ? `<span class="project-code-chip"><a href="/projects/${id}" style="color:inherit;text-decoration:none;" title="Open in new tab">${code}</a></span>`
            : `<span class="project-code-chip">${code}</span>`;
        }
      },
      {
        headerName: 'Project',
        field: 'name',
        flex: 2,
        minWidth: 240,
        cellRenderer: (params: any) => {
          if (!params.data) return '';
          const color = this.getGradient(params.data.color, params.node?.rowIndex || 0);
          const name = this.esc(params.data.name || '—');
          const id = params.data?.id;
          const link = id
            ? `<a href="/projects/${id}" class="board-title-link" style="color:inherit;text-decoration:none;">${name}</a>`
            : name;
          return `
            <div class="table-name-cell">
              <span class="table-color-dot" style="background:${color}"></span>
              <span class="board-title">${link}</span>
            </div>
          `;
        }
      },
      {
        headerName: 'Progress',
        field: 'progress',
        width: 155,
        minWidth: 135,
        valueGetter: (params: any) => params.data?.progress ?? 0,
        cellRenderer: (params: any) => {
          const pct = Math.max(0, Math.min(100, Math.round(Number(params.value ?? 0))));
          const status = params.data?.workStatus;
          const total = params.data?.totalIssues ?? params.data?._count?.issues ?? 0;
          const remaining = params.data?.remainingIssues ?? 0;
          const done = Math.max(0, total - remaining);

          // Tooltip description
          let title = `${pct}% complete`;
          if (total > 0) {
            title += ` (${done} of ${total} tasks done)`;
          }
          if (status) {
            title += ` • Status: ${status.replace(/_/g, ' ')}`;
          }

          // State-specific palette & accents
          let gradient = 'linear-gradient(90deg, #6366f1 0%, #3b82f6 100%)';
          let textColor = '#2563eb';
          let glow = '0 1px 3px rgba(59, 130, 246, 0.25)';
          let iconHtml = '';

          if (pct === 100 || status === 'COMPLETED' || status === 'FINISHED' || status === 'CLOSED') {
            gradient = 'linear-gradient(90deg, #10b981 0%, #059669 100%)';
            textColor = '#059669';
            glow = '0 1px 3px rgba(16, 185, 129, 0.35)';
            iconHtml = `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="#059669" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" style="flex-shrink:0;"><polyline points="20 6 9 17 4 12"/></svg>`;
          } else if (status === 'AT_RISK') {
            gradient = 'linear-gradient(90deg, #1373e5 0%, #1373e5 100%)';
            textColor = '#1373e5';
            glow = '0 1px 3px rgba(239, 68, 68, 0.25)';
          } else if (status === 'ON_HOLD') {
            gradient = 'linear-gradient(90deg, #8f8f90 0%, #6b3fd6 100%)';
            textColor = '#4f2aa7';
            glow = '0 1px 3px rgba(217, 119, 6, 0.2)';
          } else if (pct >= 70) {
            gradient = 'linear-gradient(90deg, #0ea5e9 0%, #10b981 100%)';
            textColor = '#0d9488';
            glow = '0 1px 3px rgba(14, 165, 233, 0.25)';
          } else if (pct >= 30) {
            gradient = 'linear-gradient(90deg, #6366f1 0%, #3b82f6 100%)';
            textColor = '#2563eb';
            glow = '0 1px 3px rgba(59, 130, 246, 0.25)';
          } else if (pct > 0) {
            gradient = 'linear-gradient(90deg, #818cf8 0%, #6366f1 100%)';
            textColor = '#4f46e5';
            glow = '0 1px 3px rgba(99, 102, 241, 0.2)';
          } else {
            textColor = '#94a3b8';
            glow = 'none';
          }

          const fillStyle = pct > 0
            ? `width:${pct}%;height:100%;background:${gradient};border-radius:999px;box-shadow:${glow};transition:width 0.3s cubic-bezier(0.4, 0, 0.2, 1);`
            : `width:0%;height:100%;border-radius:999px;`;

          return `
            <div class="progress-cell" title="${title}" style="display:flex;align-items:center;gap:10px;width:100%;height:100%;box-sizing:border-box;">
              <div class="progress-track" style="flex:1;min-width:55px;height:7px;border-radius:999px;background:#e2e8f0;overflow:hidden;position:relative;box-shadow:inset 0 1px 2px rgba(15,23,42,0.06);">
                <div class="progress-fill" style="${fillStyle}"></div>
              </div>
              <div class="progress-label-wrap" style="display:flex;align-items:center;gap:3px;min-width:44px;justify-content:flex-end;flex-shrink:0;">
                ${iconHtml}
                <span class="progress-label" style="font-size:12px;font-weight:700;color:${textColor};font-variant-numeric:tabular-nums;line-height:1;">${pct}%</span>
              </div>
            </div>
          `;
        }
      },
      {
        headerName: 'Client',
        field: 'client.name',
        width: 170,
        valueGetter: (params: any) => params.data?.client?.name || '—'
      },
      {
        headerName: 'PM',
        field: 'pm',
        width: 170,
        sortable: false,
        valueGetter: (params: any) => {
          const pms = (params.data?.members || []).filter((m: any) => m.role === 'PROJECT_MANAGER');
          if (!pms.length) return '—';
          return pms.map((m: any) => `${m.employee?.firstName || ''} ${m.employee?.lastName || ''}`.trim()).join(', ');
        },
        cellRenderer: (params: any) => {
          const pms = (params.data?.members || [])
            .filter((m: any) => m.role === 'PROJECT_MANAGER')
            .map((m: any) => m.employee);
          return this.buildPeopleHtml(pms);
        }
      },
      {
        headerName: 'Lead',
        field: 'lead',
        width: 170,
        valueGetter: (params: any) => {
          const lead = params.data?.lead;
          return lead ? `${lead.firstName || ''} ${lead.lastName || ''}`.trim() : '—';
        },
        cellRenderer: (params: any) => this.buildPersonHtml(params.data?.lead)
      },
      {
        headerName: 'Department',
        field: 'department.name',
        width: 150,
        valueGetter: (params: any) => params.data?.department?.name || '—'
      },
      {
        headerName: 'Category',
        field: 'category',
        width: 160,
        valueGetter: (params: any) => params.data?.category || '—'
      },
      {
        headerName: 'Health',
        colId: 'health',
        width: 130,
        valueGetter: (params: any) => this.projectHealthMeta(params.data)?.label || 'Closed',
        cellRenderer: (params: any) => {
          const h = this.projectHealthMeta(params.data);
          if (!h) return '<span class="cell-muted">—</span>';
          return `<span title="${h.tip}" style="display:inline-flex;align-items:center;gap:6px;font-size:12px;font-weight:600;color:${h.color};"><span style="width:8px;height:8px;border-radius:50%;background:${h.color};"></span>${h.label}</span>`;
        }
      },
      {
        headerName: 'Status',
        field: 'workStatus',
        width: 130,
        cellRenderer: (params: any) => {
          const s = params.data?.workStatus || '';
          if (!s) return '<span class="cell-muted">—</span>';
          const { bg, color } = getStatusColors(s);
          return `<span class="pstatus-pill" style="background:${bg};color:${color}">${s.replace(/_/g, ' ')}</span>`;
        }
      },
      {
        headerName: 'Priority',
        field: 'priority',
        width: 120,
        cellRenderer: (params: any) => {
          const v = (params.value || 'MEDIUM').toUpperCase();
          const { bg, color } = PRIORITY_COLORS[v] || PRIORITY_COLORS['MEDIUM'];
          return `<span class="pstatus-pill" style="background:${bg};color:${color}">${v}</span>`;
        }
      },
      {
        headerName: 'Team',
        field: 'members',
        width: 150,
        sortable: false,
        filter: false,
        cellRenderer: (params: any) => this.buildTeamStackHtml(params.data),
        onCellClicked: (params: any) => {
          const btn = (params.event?.target as HTMLElement)?.closest('[data-team-project-id]');
          if (btn) this.openTeamModal(params.data);
        }
      },
      {
        headerName: 'Tasks',
        field: '_count.issues',
        width: 150,
        valueGetter: (params: any) => params.data?._count?.issues ?? 0,
        cellRenderer: (params: any) => {
          const total = params.data?.totalIssues ?? params.data?._count?.issues ?? 0;
          const remaining = params.data?.remainingIssues ?? 0;
          const done = total - remaining;
          if (total === 0) return '<span class="cell-muted">—</span>';
          const pct = Math.round((done / total) * 100);
          const color = pct === 100 ? '#16a34a' : pct >= 50 ? '#6b3fd6' : '#1373e5';
          const bg = pct === 100 ? '#dcfce7' : pct >= 50 ? '#f3efff' : '#dbeafe';
          return `
            <div style="display:flex;align-items:center;gap:6px;height:100%;">
              <span style="background:${bg};color:${color};font-weight:700;font-size:11.5px;padding:3px 8px;border-radius:10px;white-space:nowrap;">${remaining} left</span>
              <span style="background:#eef2ff;color:#4338ca;font-weight:700;font-size:11.5px;padding:3px 8px;border-radius:10px;white-space:nowrap;">${total} total</span>
            </div>
          `;
        }
      },
      // §8: estimated → logged → remaining, the module's core metric. Hours
      // are work, not money, so every role sees them.
      {
        headerName: 'Est. hrs',
        field: 'estimatedHours',
        width: 110,
        type: 'numericColumn',
        cellRenderer: (params: any) => this.hours(params.value)
      },
      {
        headerName: 'Logged hrs',
        field: 'loggedHours',
        width: 120,
        type: 'numericColumn',
        cellRenderer: (params: any) => this.hours(params.value)
      },
      {
        headerName: 'Remaining hrs',
        field: 'remainingHours',
        width: 140,
        type: 'numericColumn',
        cellRenderer: (params: any) => {
          if (params.value == null) return '<span class="cell-muted">—</span>';
          const over = Number(params.value) < 0;
          return `<span style="color:${over ? '#0f4f9c' : 'inherit'};font-weight:${over ? 700 : 400}">${this.hours(params.value)}</span>`;
        }
      }
    ];

    // Rule 1: budget, cost and utilisation are for Admin, Finance and the
    // project's own PM. The server has already removed the values; this keeps
    // the empty columns off everyone else's screen too.
    if (this.canSeeAnyFinancials()) {
      cols.push(
        {
          headerName: 'Budget',
          field: 'budgetAmount',
          width: 140,
          type: 'numericColumn',
          cellRenderer: (params: any) => this.money(params.value, params.data)
        },
        {
          // §23: logged hours × each person's internal cost rate.
          headerName: 'Employee cost',
          field: 'employeeCost',
          width: 150,
          type: 'numericColumn',
          cellRenderer: (params: any) => {
            const base = this.money(params.value, params.data);
            const unpriced = params.data?.unratedHours ?? 0;
            if (!params.data?.canViewFinancials || unpriced <= 0) return base;
            // The figure is an understatement whenever somebody logged hours
            // without a cost rate. Saying so beats a number that looks whole.
            return `<span title="Excludes ${unpriced}h logged by people with no cost rate set">${base}<span class="cost-partial">*</span></span>`;
          }
        },
        {
          // Employee cost + approved expenses. This is what the project has
          // actually consumed, and what budget remaining is measured against.
          headerName: 'Actual cost',
          field: 'actualCost',
          width: 140,
          type: 'numericColumn',
          cellRenderer: (params: any) => this.money(params.value, params.data)
        },
        {
          headerName: 'Budget left',
          field: 'budgetRemaining',
          width: 140,
          type: 'numericColumn',
          cellRenderer: (params: any) => {
            if (!params.data?.canViewFinancials || params.value == null) {
              return '<span class="cell-muted">—</span>';
            }
            const over = Number(params.value) < 0;
            return `<span style="color:${over ? '#0f4f9c' : 'inherit'};font-weight:${over ? 700 : 400}">${this.money(params.value, params.data)}</span>`;
          }
        }
      );
    }

    cols.push(
      {
        headerName: 'Start date',
        field: 'startDate',
        width: 130,
        valueFormatter: (params: any) => params.value ? new Date(params.value).toLocaleDateString('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric' }).replace(/\//g, '-') : '—'
      },
      {
        // Labelled Deadline per §2.1; `endDate` is the column that has always
        // held it, and adding a second date field would leave two answers.
        headerName: 'Deadline',
        field: 'endDate',
        width: 130,
        valueFormatter: (params: any) => params.value ? new Date(params.value).toLocaleDateString('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric' }).replace(/\//g, '-') : '—'
      },
      {
        headerName: '',
        field: 'actions',
        width: 70,
        sortable: false,
        filter: false,
        resizable: false,
        pinned: 'right',
        cellRenderer: ProjectActionCellRendererComponent,
        cellRendererParams: {
          showActions: () => this.isManagementAdmin,
          onEdit: (data: any) => this.openEditModal(data, new Event('click')),
          onArchive: (data: any) => this.archiveBoard(data, false, new Event('click')),
          onDuplicate: (data: any) => this.openDuplicateModal(data, new Event('click')),
          canDuplicate: () => this.isSuperAdmin
        }
      }
    );

    return cols;
  });

  /**
   * The list view is deliberately concise.  Detail such as department,
   * priority, hours and financials is available after opening a project; it
   * should not force a horizontal scroll in the everyday project list.
   */
  compactBoardsColumnDefs = computed<ColDef[]>(() => [
    {
      headerName: 'Code',
      field: 'key',
      width: 120,
      minWidth: 100,
      cellRenderer: (params: any) => {
        if (!params.value) return '<span class="cell-muted">—</span>';
        const id = params.data?.id;
        const code = this.esc(params.value);
        return id
          ? `<span class="project-code-chip"><a href="/projects/${id}" style="color:inherit;text-decoration:none;" title="Open in new tab">${code}</a></span>`
          : `<span class="project-code-chip">${code}</span>`;
      }
    },
    {
      headerName: 'Project name',
      field: 'name',
      flex: 1.5,
      minWidth: 150,
      // A subproject sits indented under its parent, marked with an arrow.
      cellRenderer: (params: any) => {
        const name = this.esc(params.value || '—');
        const id = params.data?.id;
        const link = id
          ? `<a href="/projects/${id}" class="board-title-link" style="color:inherit;text-decoration:none;">${name}</a>`
          : name;
        if (params.data?.parentId) {
          const parent = this.parentOf(params.data);
          return `<span class="board-title board-title-sub"><span class="sub-arrow">↳</span>${link}<span class="struct-tag sub" title="Subproject of ${parent ? this.esc(parent.key + ' — ' + parent.name) : 'another project'}">Subproject</span></span>`;
        }
        const n = this.subprojectCount(params.data);
        return n
          ? `<span class="board-title">${link}<span class="struct-tag parent" title="${n} subproject${n === 1 ? '' : 's'}">Parent · ${n}</span></span>`
          : `<span class="board-title">${link}</span>`;
      }
    },
    {
      headerName: 'Members',
      field: 'members',
      width: 130,
      minWidth: 105,
      sortable: false,
      filter: false,
      cellRenderer: (params: any) => this.buildTeamStackHtml(params.data),
      onCellClicked: (params: any) => {
        const button = (params.event?.target as HTMLElement)?.closest('[data-team-project-id]');
        if (button) this.openTeamModal(params.data);
      }
    },
    {
      headerName: 'Start date',
      field: 'startDate',
      width: 112,
      minWidth: 98,
      valueFormatter: (params: any) => this.formatProjectListDate(params.value)
    },
    {
      headerName: 'Deadline',
      field: 'endDate',
      width: 112,
      minWidth: 98,
      valueFormatter: (params: any) => this.formatProjectListDate(params.value)
    },
    {
      headerName: 'Client',
      field: 'client.name',
      width: 130,
      minWidth: 105,
      valueGetter: (params: any) => params.data?.client?.name || '—'
    },
    {
      headerName: 'Status',
      field: 'workStatus',
      width: 145,
      minWidth: 120,
      cellRenderer: ProjectStatusCellRendererComponent,
      cellRendererParams: {
        canChange: () => this.isManagementAdmin,
        onStatusChange: (project: any, stage: string) => this.updateProjectStage(project, stage)
      }
    },
    {
      headerName: 'Actions',
      field: 'actions',
      width: 70,
      sortable: false,
      filter: false,
      resizable: false,
      pinned: 'right',
      cellRenderer: ProjectActionCellRendererComponent,
      cellRendererParams: {
        showActions: () => this.isManagementAdmin,
        onEdit: (data: any) => this.openEditModal(data, new Event('click')),
        onArchive: (data: any) => this.archiveBoard(data, false, new Event('click')),
        onDuplicate: (data: any) => this.openDuplicateModal(data, new Event('click')),
        canDuplicate: () => this.isSuperAdmin
      }
    }
  ]);

  private formatProjectListDate(value: string | null | undefined): string {
    if (!value) return '—';
    return new Date(value).toLocaleDateString('en-GB', {
      day: '2-digit', month: '2-digit', year: 'numeric'
    });
  }

  updateProjectStage(project: any, workStatus: string): void {
    if (!this.isManagementAdmin || !project?.id || project.workStatus === workStatus) return;
    this.projectsService.updateProject(project.id, { workStatus }).subscribe({
      next: () => {
        this.projects.update((projects) => projects.map((item) =>
          item.id === project.id ? { ...item, workStatus } : item
        ));
        this.toast.success('Project stage updated');
      },
      error: (error) => this.toast.error(error?.error?.message || 'Could not update the project stage'),
    });
  }

  onBoardRowClicked(event: any) {
    const target = event.event?.target as HTMLElement | null;
    // Don't navigate when clicking the team count button, checkbox, action menu, or an employee avatar link
    if (target?.closest('[data-team-project-id], input[type=checkbox], .ag-checkbox, button, a[href*="/employees/"]')) return;
    if (event.data) this.goToProject(event.data.id);
  }

  // Background Options (Images & Color gradients matching Trello style)
  imageBackgrounds = [
    'https://images.unsplash.com/photo-1519501025264-65ba15a82390?w=600&q=80', // Night City (matches screenshot)
    'https://images.unsplash.com/photo-1506744038136-46273834b3fb?w=600&q=80', // Mountains
    'https://images.unsplash.com/photo-1477959858617-67f30ac4ce78?w=600&q=80', // Golden Hour City
    'https://images.unsplash.com/photo-1518709268805-4e9042af9f23?w=600&q=80'  // Red glow
  ];

  colorBackgrounds = [
    'linear-gradient(135deg, #8b5cf6 0%, #6b3fd6 100%)',
    'linear-gradient(135deg, #3b82f6 0%, #06b6d4 100%)',
    'linear-gradient(135deg, #10b981 0%, #059669 100%)',
    'linear-gradient(135deg, #6b3fd6 0%, #6b3fd6 100%)',
    'linear-gradient(135deg, #1373e5 0%, #6b3fd6 100%)',
    'linear-gradient(135deg, #6366f1 0%, #8b5cf6 100%)'
  ];

  selectedBg = signal<string>(this.colorBackgrounds[1]);

  /**
   * A blank project.
   *
   * The same object literal used to be written out three times — here, in
   * openCreateModal and in openEditModal — so every new field had to be added
   * in three places or the form silently kept the previous project's value.
   */
  private emptyProjectForm() {
    return {
      name: '',
      visibility: 'Workspace',
      description: '',
      /** §1: the short statement of what the project is. */
      summary: '',
      startDate: '',
      endDate: '',
      billingType: 'NON_BILLABLE',
      budgetAmount: null as number | null,
      hourlyRate: null as number | null,
      clientId: null as number | null,
      leadContactId: null as number | null,
      pmIds: [] as number[],
      coordinatorIds: [] as number[],
      architectIds: [] as number[],
      leadEngineerIds: [] as number[],
      memberIds: [] as number[],
      address: '',
      onsiteRepresentation: '',
      // ── Delivery (§4, §7, §9) ──
      category: '',
      priority: 'MEDIUM',
      departmentId: null as number | null,
      workStatus: 'ACTIVE',
      currency: 'INR',
      budgetNotes: '',
      estimatedHours: null as number | null,
      allowManualTimeLogging: true
    };
  }

  projectForm = this.emptyProjectForm();

  gradients = [
    'linear-gradient(135deg, #8b5cf6 0%, #6b3fd6 100%)',
    'linear-gradient(135deg, #3b82f6 0%, #06b6d4 100%)',
    'linear-gradient(135deg, #10b981 0%, #059669 100%)',
    'linear-gradient(135deg, #6b3fd6 0%, #6b3fd6 100%)',
    'linear-gradient(135deg, #1373e5 0%, #6b3fd6 100%)',
    'linear-gradient(135deg, #6366f1 0%, #8b5cf6 100%)'
  ];

  taskTransferOpen = signal(false);

  get isAdmin(): boolean {
    const user = this.currentUser();
    return user?.role === 'SUPERADMIN' || user?.role === 'ADMIN';
  }

  // Duplicating a project is a super-admin-only action.
  get isSuperAdmin(): boolean {
    return this.roles.isSuperAdmin();
  }

  // Management-level administrator: system admin role, or CEO/CTO by designation.
  get isManagementAdmin(): boolean {
    if (this.isAdmin) return true;
    const empId = this.currentUser()?.employeeId;
    if (!empId) return false;
    const emp = this.employees().find((e: any) => e.id === empId);
    const title = (emp?.designation?.name || '').toLowerCase();
    return title.includes('ceo') || title.includes('cto');
  }

  private myMemberOf(p: any): any {
    const empId = this.currentUser()?.employeeId;
    return p?.members?.find((m: any) => m.employeeId === empId) || null;
  }

  myProjects = computed(() => {
    // The API already limits this list to projects the caller may see. Filtering
    // it again by membership hides projects granted through Delivery > View All.
    return this.projects();
  });

  // Filtered lists
  // ── §3 Project filters ─────────────────────────────────────────────────
  // Each is 'ALL' or an exact value; dates are ISO yyyy-mm-dd or ''. Held as
  // separate signals rather than one object so a change to any of them
  // recomputes the list without a manual trigger.
  /**
   * Files chosen in the create form (§6).
   *
   * Held in memory until the project exists: the upload endpoint is
   * /projects/:id/documents, and there is no id to upload against until the
   * create call returns. They go up immediately afterwards.
   */
  stagedFiles = signal<{ file: File; name: string }[]>([]);
  stagedUploading = signal(false);
  /** Index of the staged file being renamed, or null. */
  renamingStagedIndex = signal<number | null>(null);
  /** Documents already uploaded — shown when editing an existing project. */
  existingDocuments = signal<any[]>([]);
  renamingDocumentId = signal<number | null>(null);
  documentNameDraft = '';

  onStagedFilesPicked(event: Event) {
    const input = event.target as HTMLInputElement;
    const picked = Array.from(input.files || []);
    if (picked.length) {
      // The name is carried beside the File rather than on it: File.name is
      // read-only, so a rename has to live somewhere else until upload.
      this.stagedFiles.update(list => [...list, ...picked.map(file => ({ file, name: file.name }))]);
    }
    // Clearing it means picking the same file twice in a row still fires.
    input.value = '';
  }

  removeStagedFile(index: number) {
    this.stagedFiles.update(list => list.filter((_, i) => i !== index));
    this.renamingStagedIndex.set(null);
  }

  // ── Renaming, before and after upload ──────────────────────────────────
  // Both edit the NAME only. The extension is shown beside the input rather
  // than in it, and the server re-applies the rule on save either way.

  fileBaseName(fileName: string): string {
    const dot = (fileName || '').lastIndexOf('.');
    return dot > 0 ? fileName.slice(0, dot) : (fileName || '');
  }

  fileExtension(fileName: string): string {
    const dot = (fileName || '').lastIndexOf('.');
    return dot > 0 ? fileName.slice(dot) : '';
  }

  getFileTypeInfo(fileName: string): { bg: string; color: string; label: string } {
    const ext = (fileName || '').split('.').pop()?.toLowerCase() || '';
    if (['png', 'jpg', 'jpeg', 'gif', 'svg', 'webp'].includes(ext)) {
      return { bg: '#eff6ff', color: '#2563eb', label: ext.toUpperCase() };
    }
    if (ext === 'pdf') {
      return { bg: '#eff6ff', color: '#1373e5', label: 'PDF' };
    }
    if (['csv', 'xls', 'xlsx'].includes(ext)) {
      return { bg: '#ecfdf5', color: '#059669', label: ext.toUpperCase() };
    }
    if (['doc', 'docx', 'txt', 'rtf'].includes(ext)) {
      return { bg: '#f0f9ff', color: '#0284c7', label: ext.toUpperCase() };
    }
    if (['env', 'json', 'js', 'ts', 'html', 'css', 'xml'].includes(ext)) {
      return { bg: '#faf5ff', color: '#7c3aed', label: ext.toUpperCase() };
    }
    return { bg: '#f1f5f9', color: '#475569', label: ext ? ext.toUpperCase() : 'FILE' };
  }

  startRenameStaged(index: number) {
    this.renamingDocumentId.set(null);
    this.renamingStagedIndex.set(index);
    this.documentNameDraft = this.fileBaseName(this.stagedFiles()[index]?.name || '');
  }

  confirmRenameStaged(index: number) {
    const base = this.documentNameDraft.trim();
    if (!base) {
      this.toast.error('A file name is required');
      return;
    }
    this.stagedFiles.update(list => list.map((entry, i) =>
      i === index ? { ...entry, name: `${base}${this.fileExtension(entry.name)}` } : entry
    ));
    this.cancelRename();
  }

  startRenameDocument(doc: any) {
    this.renamingStagedIndex.set(null);
    this.renamingDocumentId.set(doc.id);
    this.documentNameDraft = this.fileBaseName(doc.name);
  }

  confirmRenameDocument(doc: any) {
    const base = this.documentNameDraft.trim();
    if (!base) {
      this.toast.error('A file name is required');
      return;
    }
    if (base === this.fileBaseName(doc.name)) {
      this.cancelRename();
      return;
    }

    const projectId = this.editingProjectId();
    if (!projectId) return;

    this.projectsService.renameProjectDocument(projectId, doc.id, base).subscribe({
      next: (updated) => {
        this.existingDocuments.update(list => list.map(d => d.id === doc.id ? { ...d, name: updated.name } : d));
        this.cancelRename();
      },
      error: (err) => this.toast.error(err?.error?.message || 'Could not rename the file'),
    });
  }

  cancelRename() {
    this.renamingStagedIndex.set(null);
    this.renamingDocumentId.set(null);
    this.documentNameDraft = '';
  }

  deleteExistingDocument(doc: any) {
    const projectId = this.editingProjectId();
    if (!projectId) return;
    if (!confirm(`Delete "${doc.name}"? This cannot be undone.`)) return;

    this.projectsService.deleteProjectDocument(projectId, doc.id).subscribe({
      next: () => {
        this.existingDocuments.update(list => list.filter(d => d.id !== doc.id));
        this.toast.success('File deleted');
      },
      error: (err) => this.toast.error(err?.error?.message || 'Could not delete the file'),
    });
  }

  /**
   * Upload the staged files against a project that now exists.
   *
   * Failures are reported but never block: the project has already been
   * created by this point, and refusing to navigate would strand the user on
   * a form for a project that is already saved. They can re-upload from the
   * Attachments tab.
   */
  private uploadStagedFiles(projectId: number, done: () => void) {
    const files = this.stagedFiles();
    if (!files.length) {
      done();
      return;
    }

    this.stagedUploading.set(true);
    let remaining = files.length;
    const failures: { name: string; reason: string }[] = [];

    const finish = () => {
      if (--remaining > 0) return;
      this.stagedUploading.set(false);
      this.stagedFiles.set([]);
      if (failures.length) {
        // Report what the server actually said. This used to be a bare count,
        // which made a 413 from the proxy, an expired token and a rejected
        // file name all read as the same unactionable sentence -- there was no
        // way to tell from the UI why an upload had failed.
        const [first] = failures;
        this.toast.error(
          failures.length === 1
            ? `${first.name} did not upload: ${first.reason}`
            : `${failures.length} of ${files.length} files did not upload. ${first.name}: ${first.reason}`,
        );
      }
      done();
    };

    for (const entry of files) {
      this.projectsService.uploadProjectDocument(projectId, entry.file, entry.name).subscribe({
        next: () => finish(),
        error: (err) => { failures.push({ name: entry.name, reason: this.uploadFailureReason(err) }); finish(); },
      });
    }
  }

  /**
   * A sentence explaining a failed upload, from whatever the server returned.
   *
   * 413 is called out by name because it is the one the app cannot fix from
   * here: it comes from the reverse proxy, before the request ever reaches
   * Nest, so there is no server-side message to pass on.
   */
  private uploadFailureReason(err: any): string {
    if (err?.status === 413) return 'the file is larger than the server accepts';
    if (err?.status === 0) return 'the server could not be reached';
    if (err?.status === 401 || err?.status === 403) return 'you are not signed in, or lack permission';
    return err?.error?.message || err?.message || `upload failed (HTTP ${err?.status ?? 'unknown'})`;
  }

  /** The drawer edits draft values; only Apply changes the list. */
  filtersOpen = signal<boolean>(false);
  filterClientId = signal<string>('ALL');
  filterPmId = signal<string>('ALL');
  /** Employees filter (19 Oct 2026): boards any of these people are members of. */
  filterMemberIds = signal<number[]>([]);
  memberQuery = signal('');
  memberPickerOpen = signal(false);
  memberOptions = computed(() => {
    const byId = new Map<number, { id: number; name: string; avatarUrl: string | null; count: number }>();
    for (const p of this.myProjects()) {
      for (const m of p.members || []) {
        if (!m.employee) continue;
        const cur = byId.get(m.employeeId);
        if (cur) cur.count++;
        else byId.set(m.employeeId, {
          id: m.employeeId, name: `${m.employee.firstName || ''} ${m.employee.lastName || ''}`.trim(),
          avatarUrl: m.employee.avatarUrl || null, count: 1,
        });
      }
    }
    return [...byId.values()].sort((a, b) => a.name.localeCompare(b.name));
  });
  memberMatches = computed(() => {
    const q = this.memberQuery().trim().toLowerCase();
    return this.memberOptions()
      .filter((m) => !q || m.name.toLowerCase().includes(q))
      .slice(0, 50);
  });
  pickedMembers = computed(() => {
    const ids = new Set(this.filterMemberIds());
    return this.memberOptions().filter((m) => ids.has(m.id));
  });
  addMemberFilter(id: number) {
    this.filterMemberIds.update((l) => (l.includes(id) ? l : [...l, id]));
    if (this.activeTab() !== 'all') this.setActiveTab('all');
    this.scrollToYourBoards();
  }
  removeMemberFilter(id: number) { 
    this.filterMemberIds.update((l) => l.filter((x) => x !== id)); 
  }
  toggleMemberFilter(id: number) {
    if (this.filterMemberIds().includes(id)) {
      this.removeMemberFilter(id);
    } else {
      this.addMemberFilter(id);
    }
  }
  isMemberPicked(id: number): boolean {
    return this.filterMemberIds().includes(id);
  }
  toggleMemberPicker(event?: Event) {
    if (event) event.stopPropagation();
    const willOpen = !this.memberPickerOpen();
    this.memberPickerOpen.set(willOpen);
    if (willOpen) {
      this.boardDropdownOpen.set(false);
      this.memberQuery.set('');
      setTimeout(() => {
        const input = document.querySelector('.member-filter-search-input') as HTMLInputElement;
        if (input) input.focus();
      }, 50);
    }
  }
  closeMemberPicker() {
    this.memberPickerOpen.set(false);
    this.memberQuery.set('');
  }
  clearAllMemberFilters(event?: Event) {
    if (event) event.stopPropagation();
    this.filterMemberIds.set([]);
    this.memberQuery.set('');
  }
  filterDepartmentId = signal<string>('ALL');
  filterCategory = signal<string>('ALL');
  filterStatus = signal<string>('ALL');
  /** §5: where the project sits in the closure process. */
  filterClosureStatus = signal<string>('ALL');
  filterPriority = signal<string>('ALL');
  /** ALL, PARENT (has subprojects), SUB (is one), STANDALONE (neither), or "UNDER:<id>" for one parent's family. */
  filterStructure = signal<string>('ALL');
  filterStartFrom = signal<string>('');
  filterDeadlineTo = signal<string>('');

  draftFilterClientId = signal<string>('ALL');
  draftFilterPmId = signal<string>('ALL');
  draftFilterDepartmentId = signal<string>('ALL');
  draftFilterCategory = signal<string>('ALL');
  draftFilterStatus = signal<string>('ALL');
  draftFilterClosureStatus = signal<string>('ALL');
  draftFilterPriority = signal<string>('ALL');
  draftFilterStructure = signal<string>('ALL');
  draftFilterStartFrom = signal<string>('');
  draftFilterDeadlineTo = signal<string>('');

  readonly projectStatusOptions = PROJECT_STATUSES;
  readonly projectClosureStatusOptions = PROJECT_CLOSURE_STATUSES;
  readonly projectPriorityOptions = PROJECT_PRIORITIES;

  /**
   * Filter dropdowns are built from the projects on screen, not from master
   * data: offering a department that no project uses produces an option that
   * can only ever return nothing.
   */
  private distinctFrom(pick: (p: any) => string | null | undefined): string[] {
    const seen = new Set<string>();
    for (const p of this.myProjects()) {
      const v = pick(p);
      if (v) seen.add(String(v));
    }
    return Array.from(seen).sort((a, b) => a.localeCompare(b));
  }

  clientOptions = computed(() => {
    const byId = new Map<number, string>();
    for (const p of this.myProjects()) {
      if (p.client?.id) byId.set(p.client.id, p.client.name);
    }
    return Array.from(byId, ([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name));
  });

  departmentOptions = computed(() => {
    const byId = new Map<number, string>();
    for (const p of this.myProjects()) {
      if (p.department?.id) byId.set(p.department.id, p.department.name);
    }
    return Array.from(byId, ([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name));
  });

  pmOptions = computed(() => {
    const byId = new Map<number, string>();
    for (const p of this.myProjects()) {
      for (const m of p.members || []) {
        if (m.role === 'PROJECT_MANAGER' && m.employee) {
          byId.set(m.employeeId, `${m.employee.firstName || ''} ${m.employee.lastName || ''}`.trim());
        }
      }
    }
    return Array.from(byId, ([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name));
  });

  projectCategories: string[] = [
    'Implementation & Deployment',
    'Implementation & Migration',
    'Products',
    'AMC (Annual Maintenance Contract)',
    'FMS (Resource Contract)',
    'Rental',
    'Corporate Training',
    'POC',
    'Other',
    'Inbound',
    'Implementation',
    'Software',
    'Enterprise'
  ];

  categoryOptions = computed(() => {
    const fromProjects = this.distinctFrom(p => p.category);
    const combined = new Set([...this.projectCategories, ...fromProjects]);
    return Array.from(combined);
  });

  allBoardsForSelect = computed(() => {
    const list = this.myProjects();
    return [...list].sort((a, b) => (a.name || '').localeCompare(b.name || ''));
  });

  allTasksForSelect = computed(() => {
    const list = this.myTasks();
    return [...list].sort((a, b) => (a.title || '').localeCompare(b.title || ''));
  });

  // Hub Control Bar Searchable Select
  boardDropdownOpen = signal<boolean>(false);
  boardFilterSearch = signal<string>('');

  filteredBoardsForSelect = computed(() => {
    const list = this.allBoardsForSelect();
    const q = this.boardFilterSearch().toLowerCase().trim();
    if (!q) return list;
    return list.filter(p =>
      (p.name && p.name.toLowerCase().includes(q)) ||
      (p.key && p.key.toLowerCase().includes(q)) ||
      (p.client?.name && p.client.name.toLowerCase().includes(q))
    );
  });

  filteredTasksForSelect = computed(() => {
    const list = this.allTasksForSelect();
    const q = this.boardFilterSearch().toLowerCase().trim();
    if (!q) return list;
    return list.filter(t =>
      (t.title && t.title.toLowerCase().includes(q)) ||
      (t.refKey && t.refKey.toLowerCase().includes(q))
    );
  });

  toggleBoardDropdown(event?: Event) {
    if (event) event.stopPropagation();
    const willOpen = !this.boardDropdownOpen();
    this.boardDropdownOpen.set(willOpen);
    if (willOpen) {
      this.memberPickerOpen.set(false);
      this.boardFilterSearch.set('');
      setTimeout(() => {
        const inputEl = document.querySelector('.dropdown-search-input') as HTMLInputElement;
        if (inputEl) inputEl.focus();
      }, 50);
    }
  }

  closeBoardDropdown() {
    this.boardDropdownOpen.set(false);
    this.boardFilterSearch.set('');
  }

  selectBoardOption(val: string) {
    this.searchQuery.set(val);
    this.closeBoardDropdown();
    if (val) {
      if (this.activeTab() !== 'my-tasks' && this.activeTab() !== 'all') {
        this.setActiveTab('all');
      }
      this.scrollToYourBoards();
    }
  }

  onBoardFilterSearchEnter() {
    const q = this.boardFilterSearch().trim();
    if (this.activeTab() === 'my-tasks') {
      const tasks = this.filteredTasksForSelect();
      if (tasks.length > 0) {
        this.selectBoardOption(tasks[0].title);
      } else if (q) {
        this.selectBoardOption(q);
      }
    } else if (q) {
      // Enter searches (19 Oct 2026): every board matching the text, as cards
      // under "Your boards" — not just the first match. Picking one option
      // from the list still narrows to that board.
      this.selectBoardOption(q);
    }
  }

  scrollToYourBoards() {
    setTimeout(() => {
      const targetId = this.activeTab() === 'my-tasks' ? 'my-tasks-section' : 'your-boards-section';
      const targetEl = document.getElementById(targetId);
      if (targetEl) {
        targetEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
      } else {
        const heading = Array.from(document.querySelectorAll('h2')).find(h => 
          h.textContent?.toLowerCase().includes('your boards') || 
          h.textContent?.toLowerCase().includes('all tasks') ||
          h.textContent?.toLowerCase().includes('my tasks')
        );
        if (heading) {
          heading.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
      }
    }, 100);
  }

  clearBoardFilter(event: Event) {
    event.stopPropagation();
    this.searchQuery.set('');
    this.boardFilterSearch.set('');
  }

  @HostListener('document:click', ['$event'])
  onDocumentClick(event: MouseEvent) {
    const target = event.target as HTMLElement;
    if (this.boardDropdownOpen()) {
      if (!target.closest('.search-select-box')) {
        this.closeBoardDropdown();
      }
    }
    if (this.memberPickerOpen()) {
      if (!target.closest('.member-filter')) {
        this.closeMemberPicker();
      }
    }
    // The in-row status menu closes on any click that is neither an option in
    // the menu nor another status button. Opening a button sets the menu, and
    // this handler skips the same button so the open survives this listener.
    if (this.myTasksStatusMenu()
        && !target.closest('.my-tasks-status-menu')
        && !target.closest('[data-act="board-status"]')) {
      this.myTasksStatusMenu.set(null);
    }
  }

  @HostListener('document:keydown.escape')
  onEscape() {
    if (this.boardDropdownOpen()) this.closeBoardDropdown();
    if (this.memberPickerOpen()) this.closeMemberPicker();
  }

  // Create / Edit Modal Searchable Selects
  clientDropdownOpen = signal<boolean>(false);
  clientSearchQuery = signal<string>('');

  categoryDropdownOpen = signal<boolean>(false);
  categorySearchQuery = signal<string>('');

  filteredLeadContacts = computed(() => {
    const list = this.leadContacts() || [];
    const q = this.clientSearchQuery().toLowerCase().trim();
    if (!q) return list;
    return list.filter(c => 
      (c.name && c.name.toLowerCase().includes(q)) ||
      (c.companyName && c.companyName.toLowerCase().includes(q)) ||
      (c.email && c.email.toLowerCase().includes(q)) ||
      (c.phone && c.phone.toLowerCase().includes(q))
    );
  });

  getSelectedLeadContact(): any | null {
    if (!this.projectForm.leadContactId) return null;
    return (this.leadContacts() || []).find(c => c.id === this.projectForm.leadContactId) || null;
  }

  getContactInitial(c: any): string {
    const n = c?.name || c?.companyName || '?';
    return n.charAt(0).toUpperCase();
  }

  selectLeadContact(c: any | null) {
    this.projectForm.leadContactId = c ? c.id : null;
    this.clientDropdownOpen.set(false);
    this.clientSearchQuery.set('');
  }

  filteredCategories = computed(() => {
    const q = this.categorySearchQuery().toLowerCase().trim();
    if (!q) return this.projectCategories;
    return this.projectCategories.filter(c => c.toLowerCase().includes(q));
  });

  selectCategory(cat: string) {
    this.projectForm.category = cat;
    this.categoryDropdownOpen.set(false);
    this.categorySearchQuery.set('');
  }

  departmentDropdownOpen = signal<boolean>(false);
  departmentSearchQuery = signal<string>('');

  filteredDepartments = computed(() => {
    const list = this.departments() || [];
    const q = this.departmentSearchQuery().toLowerCase().trim();
    if (!q) return list;
    return list.filter((d: any) => (d.name && d.name.toLowerCase().includes(q)));
  });

  getSelectedDepartment(): any | null {
    if (!this.projectForm.departmentId) return null;
    return (this.departments() || []).find((d: any) => d.id === this.projectForm.departmentId) || null;
  }

  selectDepartment(d: any | null) {
    this.projectForm.departmentId = d ? d.id : null;
    this.departmentDropdownOpen.set(false);
    this.departmentSearchQuery.set('');
  }

  closeAllModalDropdowns() {
    this.pmDropdownOpen.set(false);
    this.architectDropdownOpen.set(false);
    this.memberDropdownOpen.set(false);
    this.clientDropdownOpen.set(false);
    this.categoryDropdownOpen.set(false);
    this.departmentDropdownOpen.set(false);
  }

  // Deadline cannot precede the start date. Checked on both fields and again
  // on save, so a value typed straight into the date input cannot slip past.
  /**
   * Which required fields a NEW project is still missing.
   *
   * Names all of them at once: sending someone round the form one error at a
   * time is worse than one message listing what is left.
   */
  /**
   * Required fields in the order they appear on the form, so "the first one
   * missing" is also the first one the user would scroll past.
   */
  private readonly REQUIRED_FIELDS: { anchor: string; label: string; isMissing: () => boolean }[] = [
    { anchor: 'name',         label: 'Board title',     isMissing: () => !this.projectForm.name.trim() },
    { anchor: 'category',     label: 'Category',        isMissing: () => !this.projectForm.category?.trim() },
    { anchor: 'departmentId', label: 'Department',      isMissing: () => !this.projectForm.departmentId },
    { anchor: 'startDate',    label: 'Start date',      isMissing: () => !this.projectForm.startDate },
    { anchor: 'endDate',      label: 'Deadline',        isMissing: () => !this.projectForm.endDate },
    { anchor: 'pmIds',        label: 'Project manager', isMissing: () => this.projectForm.pmIds.length === 0 },
    { anchor: 'memberIds',    label: 'Support engineer', isMissing: () => this.projectForm.memberIds.length === 0 },
  ];

  missingRequiredFields(): string[] {
    return this.REQUIRED_FIELDS.filter(f => f.isMissing()).map(f => f.label);
  }

  /**
   * Scroll the first missing field into view.
   *
   * The form is long enough that a toast alone leaves people hunting — and on
   * an existing project the missing field is usually one they never filled in
   * and would not think to look for.
   */
  /** Scroll a field of the open form into view, mark it, and put the cursor in it. */
  private highlightEditField(field: string) {
    setTimeout(() => {
      const group = document.querySelector(`[data-edit-field="${field}"]`) as HTMLElement | null;
      if (!group) return;
      group.scrollIntoView({ behavior: 'smooth', block: 'center' });
      group.classList.add('cbm-field-highlight');
      (group.querySelector('input, select, textarea') as HTMLElement | null)?.focus({ preventScroll: true });
      setTimeout(() => group.classList.remove('cbm-field-highlight'), 4000);
    }, 250);
  }

  private focusFirstInvalidField() {
    const first = this.REQUIRED_FIELDS.find(f => f.isMissing());
    if (!first) return;

    // After the toast, so the browser has painted the error states.
    setTimeout(() => {
      const label = document.querySelector(`[data-field="${first.anchor}"]`) as HTMLElement | null;
      if (!label) return;
      label.scrollIntoView({ behavior: 'smooth', block: 'center' });
      // The anchor sits on the label; the control is its sibling, so focus has
      // to come from the surrounding group rather than from inside the label.
      const group = label.closest('.cbm-field-group') || label.parentElement;
      (group?.querySelector('input, select, textarea') as HTMLElement | null)?.focus({ preventScroll: true });
    }, 0);
  }

  /** Only a new project is held to the rules — see saveProject. */
  isRequiredMissing(field: 'startDate' | 'endDate' | 'departmentId' | 'category' | 'pmIds' | 'memberIds'): boolean {
    if (!this.isSubmitted()) return false;
    if (field === 'pmIds') return this.projectForm.pmIds.length === 0;
    if (field === 'memberIds') return this.projectForm.memberIds.length === 0;
    if (field === 'category') return !this.projectForm.category?.trim();
    return !this.projectForm[field];
  }

  isDateRangeInvalid(): boolean {
    if (!this.projectForm.startDate || !this.projectForm.endDate) return false;
    return this.projectForm.endDate < this.projectForm.startDate;
  }

  onStartDateChange() {
    if (this.projectForm.startDate && this.projectForm.endDate && this.projectForm.endDate < this.projectForm.startDate) {
      this.projectForm.endDate = this.projectForm.startDate;
    }
  }

  onEndDateChange() {
    if (this.projectForm.startDate && this.projectForm.endDate && this.projectForm.endDate < this.projectForm.startDate) {
      this.toast.warning('Deadline must be equal to or after Start Date');
    }
  }

  activeFilterCount = computed(() =>
    [
      this.filterClientId(), this.filterPmId(), this.filterDepartmentId(),
      this.filterCategory(), this.filterStatus(), this.filterPriority(),
      this.filterClosureStatus(), this.filterStructure()
    ].filter(v => v !== 'ALL').length
    + (this.filterMemberIds().length ? 1 : 0)
    + (this.filterStartFrom() ? 1 : 0)
    + (this.filterDeadlineTo() ? 1 : 0)
  );

  clearProjectFilters() {
    this.filterMemberIds.set([]);
    this.filterClientId.set('ALL');
    this.filterPmId.set('ALL');
    this.filterDepartmentId.set('ALL');
    this.filterCategory.set('ALL');
    this.filterStatus.set('ALL');
    this.filterClosureStatus.set('ALL');
    this.filterPriority.set('ALL');
    this.filterStructure.set('ALL');
    this.filterStartFrom.set('');
    this.filterDeadlineTo.set('');
    this.resetProjectFilterDraft();
  }

  openProjectFilters() {
    this.draftFilterClientId.set(this.filterClientId());
    this.draftFilterPmId.set(this.filterPmId());
    this.draftFilterDepartmentId.set(this.filterDepartmentId());
    this.draftFilterCategory.set(this.filterCategory());
    this.draftFilterStatus.set(this.filterStatus());
    this.draftFilterClosureStatus.set(this.filterClosureStatus());
    this.draftFilterPriority.set(this.filterPriority());
    this.draftFilterStructure.set(this.filterStructure());
    this.draftFilterStartFrom.set(this.filterStartFrom());
    this.draftFilterDeadlineTo.set(this.filterDeadlineTo());
    this.filtersOpen.set(true);
  }

  closeProjectFilters() {
    this.filtersOpen.set(false);
  }

  resetProjectFilterDraft() {
    this.draftFilterClientId.set('ALL');
    this.draftFilterPmId.set('ALL');
    this.draftFilterDepartmentId.set('ALL');
    this.draftFilterCategory.set('ALL');
    this.draftFilterStatus.set('ALL');
    this.draftFilterClosureStatus.set('ALL');
    this.draftFilterPriority.set('ALL');
    this.draftFilterStructure.set('ALL');
    this.draftFilterStartFrom.set('');
    this.draftFilterDeadlineTo.set('');
  }

  applyProjectFilterDraft() {
    this.filterClientId.set(this.draftFilterClientId());
    this.filterPmId.set(this.draftFilterPmId());
    this.filterDepartmentId.set(this.draftFilterDepartmentId());
    this.filterCategory.set(this.draftFilterCategory());
    this.filterStatus.set(this.draftFilterStatus());
    this.filterClosureStatus.set(this.draftFilterClosureStatus());
    this.filterPriority.set(this.draftFilterPriority());
    this.filterStructure.set(this.draftFilterStructure());
    this.filterStartFrom.set(this.draftFilterStartFrom());
    this.filterDeadlineTo.set(this.draftFilterDeadlineTo());
    this.filtersOpen.set(false);
  }

  /** Ids of projects that have at least one subproject. */
  parentProjectIds = computed(() => new Set(this.myProjects().filter((p: any) => p.parentId).map((p: any) => p.parentId)));

  /** Parent projects, for the Structure filter's "Under …" options. */
  parentProjectOptions = computed(() => {
    const ids = this.parentProjectIds();
    return this.myProjects().filter((p: any) => ids.has(p.id))
      .sort((a: any, b: any) => String(a.key).localeCompare(String(b.key)));
  });

  /** A subproject's parent, when it is in this person's list. */
  parentOf(p: any): any | null {
    if (!p?.parentId) return null;
    return this.myProjects().find((x: any) => x.id === p.parentId) ?? null;
  }

  /** How many subprojects this person can see under a project. */
  subprojectCount(p: any): number {
    return this.myProjects().filter((x: any) => x.parentId === p.id).length;
  }

  private applyProjectFilters(list: any[]): any[] {
    const client = this.filterClientId();
    const pm = this.filterPmId();
    const dept = this.filterDepartmentId();
    const category = this.filterCategory();
    const status = this.filterStatus();
    const closure = this.filterClosureStatus();
    const priority = this.filterPriority();
    const startFrom = this.filterStartFrom();
    const deadlineTo = this.filterDeadlineTo();

    const memberIds = this.filterMemberIds();
    const structure = this.filterStructure();
    const parentIds = this.parentProjectIds();
    return list.filter(p => {
      if (structure === 'PARENT' && !parentIds.has(p.id)) return false;
      if (structure === 'SUB' && !p.parentId) return false;
      if (structure === 'STANDALONE' && (p.parentId || parentIds.has(p.id))) return false;
      if (structure.startsWith('UNDER:')) {
        const id = Number(structure.slice(6));
        if (p.id !== id && p.parentId !== id) return false;
      }
      if (memberIds.length && !(p.members || []).some((m: any) => memberIds.includes(m.employeeId))) return false;
      if (client !== 'ALL' && String(p.client?.id ?? '') !== client) return false;
      if (dept !== 'ALL' && String(p.department?.id ?? '') !== dept) return false;
      if (category !== 'ALL' && (p.category || '') !== category) return false;
      if (status !== 'ALL' && (p.workStatus || '') !== status) return false;
      // §5: WORK_PENDING is the default for every project, so a missing
      // value matches it rather than dropping out of the filter.
      if (closure !== 'ALL' && (p.closureStatus || 'WORK_PENDING') !== closure) return false;
      if (priority !== 'ALL' && (p.priority || 'MEDIUM') !== priority) return false;

      if (pm !== 'ALL') {
        const isPm = (p.members || []).some(
          (m: any) => m.role === 'PROJECT_MANAGER' && String(m.employeeId) === pm
        );
        if (!isPm) return false;
      }

      // "Started on or after" and "due on or before" — the two halves people
      // actually ask for. A full range on both dates was four inputs for a
      // question nobody was asking.
      if (startFrom && (!p.startDate || new Date(p.startDate) < new Date(startFrom))) return false;
      if (deadlineTo && (!p.endDate || new Date(p.endDate) > new Date(deadlineTo))) return false;

      return true;
    });
  }

  filteredProjects = computed(() => {
    const q = this.searchQuery().toLowerCase().trim();

    if (this.activeTab() === 'archived') {
      return this.applyProjectFilters(this.archivedProjects());
    }

    let list = this.myProjects();

    if (this.activeTab() === 'starred') {
      list = list.filter(p => this.myMemberOf(p)?.isStarred);
    } else if (this.activeTab() === 'recent') {
      const ids = this.recentlyViewedIds();
      // #19: newest first, as the old Recently viewed cards were.
      list = list.filter(p => ids.includes(p.id)).sort((x, y) => ids.indexOf(x.id) - ids.indexOf(y.id));
    }

    list = this.applyQuickFilter(list);
    list = this.applyStatusProgress(list);
    if (this.healthFilter() !== 'none') list = list.filter(p => this.projectHealthKey(p) === this.healthFilter());
    list = this.applyProjectFilters(list);

    // §3: name, code and client are all searchable from the one box.
    if (q) {
      list = list.filter(p =>
        p.name.toLowerCase().includes(q)
        || p.key?.toLowerCase().includes(q)
        || p.client?.name?.toLowerCase().includes(q)
      );
    }
    return this.nestSubprojects(list);
  });

  /**
   * Subprojects directly under their parent (ABC, then ABC-A, ABC-B), in sub
   * code order. A subproject whose parent is not in the list — filtered out,
   * or not visible to this person — stays where it was.
   */
  private nestSubprojects(list: any[]): any[] {
    const ids = new Set(list.map((p) => p.id));
    const childrenOf = new Map<number, any[]>();
    for (const p of list) {
      if (p.parentId && ids.has(p.parentId)) {
        childrenOf.set(p.parentId, [...(childrenOf.get(p.parentId) ?? []), p]);
      }
    }
    if (!childrenOf.size) return list;
    const out: any[] = [];
    for (const p of list) {
      if (p.parentId && ids.has(p.parentId)) continue;
      out.push(p);
      const kids = (childrenOf.get(p.id) ?? []).sort((a, b) => String(a.subCode ?? '').localeCompare(String(b.subCode ?? '')));
      out.push(...kids);
    }
    return out;
  }

  starredProjects = computed(() => {
    if (this.isAdmin) return this.myProjects().filter(p => p.members?.some((m: any) => m.employeeId === this.currentUser()?.employeeId && m.isStarred));
    return this.myProjects().filter(p => this.myMemberOf(p)?.isStarred);
  });

  recentlyViewedProjects = computed(() => {
    return this.myProjects().filter(p => this.recentlyViewedIds().includes(p.id));
  });

  ngOnInit() {
    if (this.editOnlyProjectId) {
      // Only what the form's pickers need, then the form itself.
      this.loadClients();
      this.loadDepartments();
      this.loadLeadContacts();
      this.loadEmployees();
      this.projectsService.getProject(this.editOnlyProjectId).subscribe({
        next: (p: any) => {
          this.openEditModal(p, undefined as any);
          if (this.editFocus) this.highlightEditField(this.editFocus);
        },
        error: () => { this.toast.error('Could not open the project for editing'); this.editClosed.emit(false); },
      });
      return;
    }
    if (this.profileEmployeeId) {
      if (this.profileTab === 'tasks') {
        this.activeTab.set('my-tasks');
        this.configureTaskTableColumns();
        this.loadMyTasks();
      } else {
        this.activeTab.set('all');
        this.loadProjects();
      }
      return;
    }
    this.configureTaskTableColumns();
    this.syncTabFromRoute();

    // Live sync with the board (§ tasks ↔ board): the socket only delivers
    // issue_updated to clients inside the affected project's room, so — once
    // we have joined each room whose tasks the list shows — a card moved or a
    // status changed on the board lands here and the list re-reads the truth.
    // Without this, the two halves of the same status drifted until reload.
    this.socketService.onIssueUpdated()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => {
        if (this.activeTab() === 'my-tasks') this.scheduleMyTasksReload();
      });
    this.destroyRef.onDestroy(() => {
      this.myTasksJoinedRooms.forEach((id) => this.socketService.leaveProject(id));
      this.myTasksJoinedRooms.clear();
    });

    // Listen to route changes because Angular reuses this component instance
    // when navigating between /projects and /tasks (both point to ProjectsComponent).
    this.router.events
      .pipe(
        filter((event): event is NavigationEnd => event instanceof NavigationEnd),
        takeUntilDestroyed(this.destroyRef)
      )
      .subscribe(() => {
        this.syncTabFromRoute();
      });

    const qp = this.route.snapshot.queryParamMap;
    const newTaskLeadId = Number(qp.get('newTaskLeadId'));
    // 12 Dec 2026: "Save to project → New project" on Resource Estimate lands
    // here and opens the normal Create Project form filled from the estimate.
    const fromEstimate = Number(qp.get('fromEstimate'));
    if (fromEstimate > 0) this.openCreateFromEstimate(fromEstimate);

    this.loadStarredAndRecent();
    this.loadProjects();
    this.loadArchivedProjects();
    this.loadClients();
    this.loadDepartments();
    this.loadLeadContacts();
    this.loadEmployees();
    // Cheap, and it decides whether the Add Task button exists at all. The
    // tasks themselves wait until somebody opens the tab.
    this.tasksService.getCapabilities().subscribe({
      next: (c) => {
        this.taskCapabilities.set(c);
        if (c.isAdmin && this.myTasksScope() === 'mine' && !this.userExplicitlyToggledScope) {
          this.myTasksScope.set('all');
          if (this.activeTab() === 'my-tasks') this.loadMyTasks();
        }
      },
      error: () => {},
    });

    if (newTaskLeadId) {
      this.openComposerForLead(newTaskLeadId, Number(qp.get('newTaskAssigneeId')) || null);
      // One-shot parameters: a reload should show the list, not reopen the form.
      this.router.navigate([], {
        relativeTo: this.route,
        queryParams: { tab: 'my-tasks' },
        replaceUrl: true,
      });
    }
  }

  private syncTabFromRoute() {
    const currentUrl = this.router.url;
    const path = currentUrl.split('?')[0];
    const qp = this.route.snapshot.queryParamMap;
    const forcedTab = this.route.snapshot.data['forceTab'] as
      | 'all' | 'starred' | 'recent' | 'archived' | 'my-tasks' | undefined;

    // A `/tasks?search=<key>` deep link (Timesheets "open task", a
    // notification) is meant to land on the row, not just the tab. Without
    // this the key is ignored and the list opens unfiltered.
    const deepSearch = qp.get('search');
    if (deepSearch) {
      this.searchQuery.set(deepSearch);
    }

    // Delivery > Tasks (/tasks) or forcedTab: always show my-tasks
    if (path.startsWith('/tasks') || forcedTab === 'my-tasks') {
      this.activeTab.set('my-tasks');
      if (this.isUserAdmin() && !this.userExplicitlyToggledScope && this.myTasksScope() !== 'all') {
        this.myTasksScope.set('all');
      }
      if (!this.myTasksLoaded()) {
        this.loadMyTasks();
      }
      return;
    }

    // Direct deep-link parameters that target a task
    const psTask = Number(qp.get('psTask'));
    if (psTask) {
      this.activeTab.set('my-tasks');
      this.highlightedPreSalesTaskId = psTask;
      if (!this.myTasksLoaded()) {
        this.loadMyTasks();
      }
      return;
    }

    const newTaskLeadId = Number(qp.get('newTaskLeadId'));
    if (newTaskLeadId) {
      this.activeTab.set('my-tasks');
      if (!this.myTasksLoaded()) {
        this.loadMyTasks();
      }
      return;
    }

    // Otherwise we are on /projects: check query param or last remembered board tab
    const qpTab = qp.get('tab') as 'all' | 'starred' | 'recent' | 'archived' | null;
    const validBoardTabs: Array<'all' | 'starred' | 'recent' | 'archived'> = ['all', 'starred', 'recent', 'archived'];

    if (qpTab && validBoardTabs.includes(qpTab)) {
      this.activeTab.set(qpTab);
      try {
        localStorage.setItem('projects-board-tab', qpTab);
      } catch (e) {}
      if (qpTab === 'archived') {
        this.loadArchivedProjects();
      }
    } else {
      let savedTab: 'all' | 'starred' | 'recent' | 'archived' = 'all';
      try {
        const saved = localStorage.getItem('projects-board-tab') as any;
        if (saved && validBoardTabs.includes(saved)) {
          savedTab = saved;
        } else {
          const legacy = localStorage.getItem('projects-active-tab') as any;
          if (legacy && validBoardTabs.includes(legacy)) {
            savedTab = legacy;
          }
        }
      } catch (e) {}
      this.activeTab.set(savedTab);
      if (savedTab === 'archived') {
        this.loadArchivedProjects();
      }
    }
  }

  /**
   * Open the composer already pointed at a deal.
   *
   * The deal options have to be in hand before the modal appears: isPreSalesTarget
   * reads the chosen deal's `flow`, so opening first would render the form in its
   * ordinary shape — a priority, a start date, everyone in the company as an
   * assignee — and then reshape it under the user a moment later.
   */
  private openComposerForLead(leadId: number, assigneeId: number | null) {
    const fill = () => {
      this.openCreateTask();
      this.taskForm.parentKind = 'LEAD';
      this.taskForm.leadId = leadId;
      if (assigneeId) this.taskForm.assigneeIds = [assigneeId];
      this.loadPreSalesInfoFor(leadId, assigneeId);
    };

    if (this.leadOptions().length) {
      fill();
      return;
    }

    this.tasksService.getLeadOptions().subscribe({
      next: (opts) => {
        this.leadOptions.set(opts);
        fill();
      },
      error: () => fill(),
    });
  }

  loadClients() {
    this.clientsService.getClients().subscribe({
      next: (res) => this.clients.set(res || []),
      error: (err) => console.error('Error loading clients', err)
    });
  }

  /**
   * The people a task can be assigned to.
   *
   * The basic list, not the full directory. `getEmployees()` is guarded by
   * `assertDirectoryAccess` on the server, so anybody without the
   * employees/directory permission — an ordinary team member, for instance —
   * got a 403, the error went to the console, and the "Assign to" dropdown
   * simply sat empty with nothing to explain why. Assigning a task is not
   * reading the HR directory, and basic-list exists precisely for this.
   */
  loadEmployees() {
    this.employeeService.getEmployeesBasicList().subscribe({
      next: (res) => this.employees.set(res || []),
      error: (err) => {
        // Surfaced, not only logged: an empty picker with a silent console
        // error is the failure that wasted the longest here.
        console.error('Error loading employees', err);
        this.toast.error('Could not load the team list. Please refresh.');
      }
    });
  }

  loadExistingDocuments(projectId: number) {
    this.projectsService.getProjectDocuments(projectId).subscribe({
      next: (docs) => this.existingDocuments.set(docs || []),
      error: () => this.existingDocuments.set([]),
    });
  }

  loadLeadContacts() {
    this.projectsService.getLeadContactOptions().subscribe({
      next: (res) => this.leadContacts.set(res || []),
      error: (err) => console.error('Error loading lead contacts', err)
    });
  }

  /** "Acme Ltd — Priya Sharma", or just the name when there is no company. */
  leadContactLabel(c: any): string {
    return c?.companyName ? `${c.companyName} — ${c.name}` : (c?.name || 'Unnamed contact');
  }

  loadDepartments() {
    // Active only: a retired department should not be offered on a new
    // project, though existing projects keep the one they were given.
    this.masterDataService.getDepartments(true).subscribe({
      next: (res) => this.departments.set(res || []),
      error: (err) => console.error('Error loading departments', err)
    });
  }

  setActiveTab(tab: 'all' | 'starred' | 'recent' | 'archived' | 'my-tasks') {
    this.activeTab.set(tab);

    const isCurrentRouteTasks = this.router.url.split('?')[0].startsWith('/tasks') ||
      this.route.snapshot.data['forceTab'] === 'my-tasks';

    if (tab === 'my-tasks') {
      if (!isCurrentRouteTasks) {
        this.router.navigate(['/tasks']);
      }
      if (this.isUserAdmin() && !this.userExplicitlyToggledScope && this.myTasksScope() !== 'all') {
        this.myTasksScope.set('all');
      }
      if (!this.myTasksLoaded()) {
        this.loadMyTasks();
      }
      return;
    }

    // A board tab was selected: 'all' | 'starred' | 'recent' | 'archived'
    try {
      localStorage.setItem('projects-board-tab', tab);
    } catch (e) {}

    if (isCurrentRouteTasks) {
      this.router.navigate(['/projects'], {
        queryParams: tab === 'all' ? {} : { tab }
      });
    } else {
      // Update query params in URL without reload so refreshing retains the tab
      this.router.navigate([], {
        relativeTo: this.route,
        queryParams: { tab: tab === 'all' ? null : tab },
        queryParamsHandling: 'merge',
        replaceUrl: true
      });
    }

    if (tab === 'archived') {
      this.loadArchivedProjects();
    }
  }

  // ── Creating a task ──────────────────────────────────────────────────────

  isCreateTaskOpen = signal(false);
  isSavingTask = signal(false);
  taskTypes = signal<TaskType[]>([]);
  /** §8: the company's active delivery phases, for the task form. */
  projectPhases = signal<any[]>([]);
  /** Active task locations, for the Create Task modal's Locations section. */
  taskLocations = signal<TaskLocation[]>([]);
  /** Tasks page: the flat, location-wise execution view instead of the task list. */
  myTasksByLocation = signal(false);
  /** Per-location tracking (and the By location view), off for now. */
  readonly locationTracking = LOCATION_TRACKING_ENABLED;
  private taskLocationsApi = inject(TaskLocationsService);
  phaseDropdownOpen = signal(false);
  phaseSearch = '';
  leadOptions = signal<LeadOption[]>([]);
  assigneeSearch = signal('');

  // Dropdown open states and search signals for Add Task modal
  taskProjectDropdownOpen = signal(false);
  taskProjectSearch = signal('');

  taskLeadDropdownOpen = signal(false);
  taskLeadSearch = signal('');

  taskTypeDropdownOpen = signal(false);
  taskTypeSearch = signal('');

  taskPriorityDropdownOpen = signal(false);
  taskAssigneeDropdownOpen = signal(false);
  /** Planned hours by employee for the date currently being scheduled. */
  assigneeWorkload = signal<Record<string, number>>({});
  assigneeWorkloadDate = signal('');
  private workloadRequestDate = '';

  // Attachment upload states
  isUploadingAttachment = signal(false);
  uploadingFileName = signal('');
  isAttachmentDragOver = signal(false);

  presalesDeals = computed(() => this.leadOptions().filter((l) => l.flow === 'PRE_SALES'));
  salesLeads = computed(() => this.leadOptions().filter((l) => l.flow !== 'PRE_SALES'));

  /**
   * May this person raise a task in this particular project?
   *
   * Mirrors canCreateTask on the server: an administrator or a department
   * flagged for task creation may raise one anywhere, anybody else only in a
   * project they own or manage. Without this a project manager was offered
   * every project in the company and told "no" on submit for all but theirs.
   * The server still decides — this only stops the form offering what it will
   * refuse.
   */
  canRaiseInProject(p: any): boolean {
    // "Anywhere" is the admin / flagged-department rule — not the general-task
    // one, which project managers also hold but which grants no other project.
    if (this.taskCapabilities().canCreateAnywhere ?? this.taskCapabilities().isAdmin) return true;
    const me = this.currentUser()?.employeeId;
    if (!me) return false;
    return (
      p.leadId === me ||
      (p.members ?? []).some((m: any) => m.employeeId === me && m.role === 'PROJECT_MANAGER')
    );
  }

  /**
   * Whether a general task can be raised at all.
   *
   * Separate from the Add Task button on purpose: being a project manager shows
   * the button but grants nothing outside your own projects, and the form used
   * to open on General regardless and only the server said no, after everything
   * had been typed in.
   */
  get canPickGeneral(): boolean {
    return this.taskCapabilities().canCreateGeneral;
  }

  filteredModalProjects = computed(() => {
    const q = this.taskProjectSearch().toLowerCase().trim();
    const raisable = this.projects().filter((p) => this.canRaiseInProject(p));
    if (!q) return raisable;
    return raisable.filter((p) =>
      (p.name || '').toLowerCase().includes(q) ||
      (p.key || '').toLowerCase().includes(q)
    );
  });

  filteredModalPresalesDeals = computed(() => {
    const q = this.taskLeadSearch().toLowerCase().trim();
    const deals = this.presalesDeals();
    if (!q) return deals;
    return deals.filter((l) =>
      (l.title || '').toLowerCase().includes(q) ||
      (l.companyName || '').toLowerCase().includes(q) ||
      (l.leadCode || '').toLowerCase().includes(q) ||
      (l.contactName || '').toLowerCase().includes(q)
    );
  });

  filteredModalSalesLeads = computed(() => {
    // A task on an ordinary sales lead is a general task underneath, so it needs
    // the same permission. Pre-sales deals do not — they have their own rule.
    if (!this.taskCapabilities().canCreateGeneral) return [];
    const q = this.taskLeadSearch().toLowerCase().trim();
    const leads = this.salesLeads();
    if (!q) return leads;
    return leads.filter((l) =>
      (l.title || '').toLowerCase().includes(q) ||
      (l.companyName || '').toLowerCase().includes(q) ||
      (l.leadCode || '').toLowerCase().includes(q) ||
      (l.contactName || '').toLowerCase().includes(q)
    );
  });

  filteredModalTaskTypes = computed(() => {
    const q = this.taskTypeSearch().toLowerCase().trim();
    if (!q) return this.taskTypes();
    return this.taskTypes().filter((t) => (t.name || '').toLowerCase().includes(q));
  });

  taskForm: any = this.blankTaskForm();

  private blankTaskForm() {
    return {
      title: '',
      description: '',
      // Open on a tab the person can actually use. A project manager cannot
      // raise a general task, and a form that opens there and refuses on submit
      // makes the first thing they see a dead end.
      parentKind: (this.taskCapabilities().canCreateGeneral ? 'GENERAL' : 'PROJECT') as 'PROJECT' | 'LEAD' | 'GENERAL',
      projectId: null as number | null,
      leadId: null as number | null,
      taskTypeId: null as number | null,
      phaseId: null as number | null,
      priority: 'MEDIUM',
      startDate: '',
      dueDate: '',
      /** Optional work already performed by the employee creating the task. */
      logInitialTime: false,
      workStartDate: '',
      workStartTime: '',
      workEndDate: '',
      workEndTime: '',
      workNote: '',
      // Pre-sales work is scheduled to an instant, not a day — "6:24 PM on the
      // 14th" is the whole point of a site visit or a call.
      dueTime: '',
      estimatedHours: null as number | null,
      assigneeIds: [] as number[],
      attachments: [] as { fileName: string; fileUrl: string; fileSize?: number }[],
      /** Where the task is carried out — one execution record per location. */
      locationIds: [] as number[],
    };
  }

  closeAllTaskDropdowns() {
    this.taskProjectDropdownOpen.set(false);
    this.taskLeadDropdownOpen.set(false);
    this.taskTypeDropdownOpen.set(false);
    this.taskPriorityDropdownOpen.set(false);
    this.taskAssigneeDropdownOpen.set(false);
  }

  openCreateTask() {
    this.taskForm = this.blankTaskForm();
    this.assigneeSearch.set('');
    this.taskProjectSearch.set('');
    this.taskLeadSearch.set('');
    this.taskTypeSearch.set('');
    this.closeAllTaskDropdowns();
    this.isAttachmentDragOver.set(false);
    this.editingPreSalesTaskId.set(null);
    this.preSalesInfo.set(null);
    this.taskSubmitted = false;
    this.taskErrors.set({});
    this.assigneeWorkload.set({});
    this.assigneeWorkloadDate.set('');
    this.workloadRequestDate = '';
    this.isCreateTaskOpen.set(true);
    this.ensureTaskPickerData();
  }

  /** Task types and deals, fetched once and reused by every open of the modal. */
  private ensureTaskPickerData() {
    if (!this.taskTypes().length) {
      this.tasksService.getTaskTypes().subscribe({
        next: (t) => this.taskTypes.set(t || []),
        error: () => {},
      });
    }
    // Fetched every time the modal opens: an admin may have just added some.
    this.loadTaskLocationOptions();
    // §8: the phase list, fetched alongside the task types it sits beside.
    if (!this.projectPhases().length) {
      this.masterDataService.getProjectPhases().subscribe({
        next: (p) => this.projectPhases.set(p || []),
        error: () => {},
      });
    }
    if (!this.leadOptions().length) {
      this.tasksService.getLeadOptions().subscribe({
        next: (l) => this.leadOptions.set(l || []),
        error: () => {},
      });
    }
  }

  closeCreateTask() {
    this.closeAllTaskDropdowns();
    this.isCreateTaskOpen.set(false);
    this.editingPreSalesTaskId.set(null);
  }

  toggleTaskAssignee(employeeId: number) {
    const current = this.taskForm.assigneeIds as number[];
    // A pre-sales task has exactly one assignee: it is their hours budget it
    // spends, and only they can move its status.
    if (this.isPreSalesTarget) {
      this.taskForm.assigneeIds = current.includes(employeeId) ? [] : [employeeId];
      this.taskAssigneeDropdownOpen.set(false);
      this.revalidateTask();
      return;
    }
    this.taskForm.assigneeIds = current.includes(employeeId)
      ? current.filter((id) => id !== employeeId)
      : [...current, employeeId];
  }

  /** Reload capacity when the task's schedule date changes. */
  onTaskScheduleDateChange() {
    this.revalidateTask();
    const date = this.taskWorkloadDate();
    if (!date) {
      this.assigneeWorkload.set({});
      this.assigneeWorkloadDate.set('');
      this.workloadRequestDate = '';
      return;
    }
    if (date === this.workloadRequestDate) return;
    this.workloadRequestDate = date;
    this.tasksService.getAssigneeWorkload(date).subscribe({
      next: (result) => {
        // A slower request for a previously selected date must not replace the
        // availability numbers for the date now visible in the form.
        if (this.workloadRequestDate !== date) return;
        this.assigneeWorkload.set(result.hoursByEmployee || {});
        this.assigneeWorkloadDate.set(result.date);
      },
      error: () => {
        if (this.workloadRequestDate !== date) return;
        this.assigneeWorkload.set({});
        this.assigneeWorkloadDate.set('');
      },
    });
  }

  /** The start day for regular work; a pre-sales item is scheduled on its due day. */
  taskWorkloadDate(): string {
    return this.isPreSalesTarget ? this.taskForm.dueDate : (this.taskForm.startDate || this.taskForm.dueDate || '');
  }

  assigneeWorkloadHours(employeeId: number): number {
    return Number(this.assigneeWorkload()[String(employeeId)] || 0);
  }

  assigneeWorkloadLabel(employeeId: number): string {
    const hours = this.assigneeWorkloadHours(employeeId);
    return `${Number.isInteger(hours) ? hours : hours.toFixed(1)}h assigned`;
  }

  removeTaskAssignee(employeeId: number, event?: Event) {
    if (event) event.stopPropagation();
    const current = this.taskForm.assigneeIds as number[];
    this.taskForm.assigneeIds = current.filter((id) => id !== employeeId);
  }

  isTaskAssignee(employeeId: number): boolean {
    return (this.taskForm.assigneeIds as number[]).includes(employeeId);
  }

  getEmployeeById(id: number): any {
    return this.employees().find((e: any) => e.id === id);
  }

  getEmployeeAvatar(emp: any): string | null {
    return emp?.avatarUrl || emp?.user?.avatarUrl || emp?.profilePicture || emp?.avatar || null;
  }

  leadLabel(lead: any): string {
    if (!lead) return '';
    const code = lead.leadCode ? `[${lead.leadCode}] ` : '';
    const title = (lead.title || '').trim();
    const company = (lead.companyName || '').trim();
    if (title && company) return `${code}${title} — ${company}`;
    if (title) return `${code}${title}`;
    if (company) return `${code}${company}`;
    if (lead.contactName) return `${code}${lead.contactName}`;
    return `${code}Deal #${lead.id}`;
  }

  getSelectedProject(): any {
    return this.projects().find((p) => p.id === this.taskForm.projectId);
  }

  getSelectedLead(): any {
    return this.leadOptions().find((l) => l.id === this.taskForm.leadId);
  }

  getSelectedTaskType(): any {
    return this.taskTypes().find((t) => t.id === this.taskForm.taskTypeId);
  }
  /** §8: only active phases are offered; a retired one stays on old tasks. */
  filteredModalPhases() {
    const q = (this.phaseSearch || '').toLowerCase().trim();
    const active = this.projectPhases().filter((p: any) => p.isActive);
    if (!q) return active;
    return active.filter((p: any) => (p.name || '').toLowerCase().includes(q));
  }

  getSelectedPhase() {
    return this.projectPhases().find((p: any) => p.id === this.taskForm.phaseId);
  }

  selectPhase(id: number | null) {
    this.taskForm.phaseId = id;
    this.phaseDropdownOpen.set(false);
    this.phaseSearch = '';
    this.revalidateTask();
  }


  getPriorityDetails(priority: string): { label: string; dotClass: string } {
    switch ((priority || '').toUpperCase()) {
      case 'CRITICAL':
        return { label: 'Critical', dotClass: 'dot-critical' };
      case 'HIGH':
        return { label: 'High', dotClass: 'dot-high' };
      case 'MEDIUM':
        return { label: 'Medium', dotClass: 'dot-medium' };
      case 'LOW':
        return { label: 'Low', dotClass: 'dot-low' };
      default:
        return { label: priority || 'Medium', dotClass: 'dot-medium' };
    }
  }

  /**
   * The Location field's options: the chosen project's own cities and sites
   * when it lists any (23 Oct 2026), else the company-wide list. A location
   * that is no longer offered is dropped from the form.
   */
  private loadTaskLocationOptions() {
    const projectId = this.taskForm?.parentKind === 'PROJECT' ? Number(this.taskForm.projectId) || null : null;
    this.taskLocationsApi.forProject(projectId).subscribe({
      next: (l) => {
        this.taskLocations.set(l || []);
        const ok = new Set((l || []).map((x) => x.id));
        if (this.taskForm?.locationIds?.some((id: number) => !ok.has(id))) {
          this.taskForm.locationIds = this.taskForm.locationIds.filter((id: number) => ok.has(id));
        }
      },
      error: () => {},
    });
  }

  selectTaskProject(id: number) {
    this.taskForm.projectId = id;
    this.loadTaskLocationOptions();
    this.taskProjectDropdownOpen.set(false);
    this.revalidateTask();
  }

  selectTaskLead(id: number) {
    const changed = this.taskForm.leadId !== id;
    this.taskForm.leadId = id;
    this.taskLeadDropdownOpen.set(false);
    this.revalidateTask();
    if (!changed) return;

    // A pre-sales task may only go to someone on that deal's team, so the
    // assignee picker has to be repopulated from the deal — and anyone picked
    // from the previous list is no longer a valid choice.
    this.taskForm.assigneeIds = [];
    this.preSalesInfo.set(null);
    if (this.leadOptions().find((l) => l.id === id)?.flow === 'PRE_SALES') {
      this.loadPreSalesInfoFor(id);
    }
  }

  selectTaskType(id: number | null) {
    this.taskForm.taskTypeId = id;
    this.taskTypeDropdownOpen.set(false);
  }

  selectTaskPriority(p: string) {
    this.taskForm.priority = p;
    this.taskPriorityDropdownOpen.set(false);
  }

  // ── Attachment handling ───────────────────────────────────────────────────

  onAttachmentFilesSelected(event: any) {
    const files = event.target?.files;
    if (files && files.length) {
      this.uploadFiles(Array.from(files));
    }
    event.target.value = '';
  }

  onAttachmentDrop(event: DragEvent) {
    event.preventDefault();
    this.isAttachmentDragOver.set(false);
    if (event.dataTransfer?.files?.length) {
      this.uploadFiles(Array.from(event.dataTransfer.files));
    }
  }

  onAttachmentDragOver(event: DragEvent) {
    event.preventDefault();
    this.isAttachmentDragOver.set(true);
  }

  onAttachmentDragLeave(event: DragEvent) {
    event.preventDefault();
    this.isAttachmentDragOver.set(false);
  }

  uploadFiles(files: File[]) {
    for (const file of files) {
      if (file.size > 20 * 1024 * 1024) {
        this.toast.error(`"${file.name}" exceeds maximum size of 20MB`);
        continue;
      }
      this.isUploadingAttachment.set(true);
      this.uploadingFileName.set(file.name);
      this.uploadService.uploadFile(file).subscribe({
        next: (res: any) => {
          this.isUploadingAttachment.set(false);
          this.uploadingFileName.set('');
          const url = res?.url || res?.fileUrl;
          if (url) {
            this.taskForm.attachments.push({
              fileName: file.name,
              fileUrl: url,
              fileSize: file.size,
            });
            this.toast.success(`Attached ${file.name}`);
          }
        },
        error: (err: any) => {
          this.isUploadingAttachment.set(false);
          this.uploadingFileName.set('');
          this.toast.error(err?.error?.message || `Failed to upload "${file.name}"`);
        },
      });
    }
  }

  removeAttachment(index: number, event?: Event) {
    if (event) event.stopPropagation();
    this.taskForm.attachments.splice(index, 1);
  }

  formatFileSize(bytes?: number): string {
    if (!bytes || isNaN(bytes)) return '';
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }

  getFileExtension(fileName: string): string {
    if (!fileName) return 'FILE';
    const parts = fileName.split('.');
    return (parts.length > 1 ? parts.pop()! : 'FILE').toUpperCase();
  }

  // ── Validation ───────────────────────────────────────────────────────────

  /** Field → message. Empty means the form is good to send. */
  taskErrors = signal<Record<string, string>>({});
  /** Errors only appear after a first attempt, so an empty form is not shouting. */
  taskSubmitted = false;

  taskError(field: string): string {
    return this.taskSubmitted ? (this.taskErrors()[field] ?? '') : '';
  }

  /**
   * Everything wrong with the form, in one pass.
   *
   * Mirrors the server (TasksService.assertValidSchedule and the phase rule) so
   * a mistake is caught beside the field it is about rather than as a toast
   * after submitting. The server remains the authority — the mobile app and
   * anything else calling the API never goes through this.
   */
  private validateTaskForm(): Record<string, string> {
    const f = this.taskForm;
    const e: Record<string, string> = {};
    const preSales = this.isPreSalesTarget;

    if (!f.title?.trim()) e['title'] = 'Give the task a title.';

    if (f.parentKind === 'PROJECT' && !f.projectId) e['project'] = 'Choose a project.';
    if (f.parentKind === 'LEAD' && !f.leadId) e['lead'] = 'Choose a pre-sales deal.';

    // A phase is a stage of a project's delivery, so it is asked for project
    // tasks only — and only when the company has phases at all, as the server does.
    if (
      f.parentKind === 'PROJECT' && !f.phaseId &&
      this.projectPhases().some((ph: any) => ph.isActive)
    ) {
      e['phase'] = 'Choose the project phase.';
    }


    // At least one location for project and general work, once the company
    // has set any up — the server's rule too.
    if (!preSales && this.taskLocations().length && !(f.locationIds as number[]).length) {
      e['locations'] = 'Choose a location.';
    }

    // Both dates for ordinary work. A pre-sales task has a single scheduled
    // moment and no start, so only its range check applies.
    if (!preSales) {
      if (!f.startDate) e['startDate'] = 'Choose a start date.';
      if (!f.dueDate) e['dueDate'] = 'Choose a due date.';
    }
    // 'YYYY-MM-DD' strings sort the same as the dates they name.
    if (f.startDate && f.dueDate && f.dueDate < f.startDate) {
      e['dueDate'] = 'The due date cannot be before the start date.';
    }

    const hours = Number(f.estimatedHours);
    if (f.estimatedHours == null || f.estimatedHours === '' || !Number.isFinite(hours) || hours <= 0) {
      e['hours'] = 'Enter the estimated hours — it must be more than 0.';
    }

    if (preSales && !(f.assigneeIds as number[])[0]) {
      e['assignee'] = 'Choose the pre-sales specialist this task is for.';
    }
    return e;
  }

  /** Re-check live once the person has tried to submit, so errors clear as they fix them. */
  revalidateTask() {
    if (this.taskSubmitted) this.taskErrors.set(this.validateTaskForm());
  }

  setParentKind(kind: 'GENERAL' | 'PROJECT' | 'LEAD') {
    this.taskForm.parentKind = kind;
    this.loadTaskLocationOptions();
    this.closeAllTaskDropdowns();
    this.revalidateTask();
    this.onTaskScheduleDateChange();
  }

  /** A datetime-local value is interpreted in the employee's browser timezone. */
  private employeeDateTime(date: string, time: string): string {
    return new Date(`${date}T${time}:00`).toISOString();
  }

  private initialTimeLogPayload(): { startedAt: string; endedAt: string; note?: string } | undefined {
    if (!this.taskForm.logInitialTime) return undefined;
    const { workStartDate, workStartTime, workEndDate, workEndTime } = this.taskForm;
    if (!workStartDate || !workStartTime || !workEndDate || !workEndTime) {
      this.toast.error('Enter the start date, end date, start time, and end time for your work log.');
      return undefined;
    }
    const startedAt = this.employeeDateTime(workStartDate, workStartTime);
    const endedAt = this.employeeDateTime(workEndDate, workEndTime);
    if (Number.isNaN(Date.parse(startedAt)) || Number.isNaN(Date.parse(endedAt)) || Date.parse(endedAt) <= Date.parse(startedAt)) {
      this.toast.error('Your work log must end after it starts.');
      return undefined;
    }
    return { startedAt, endedAt, note: this.taskForm.workNote.trim() || undefined };
  }

  saveTask() {
    this.taskSubmitted = true;
    const errors = this.validateTaskForm();
    this.taskErrors.set(errors);
    if (Object.keys(errors).length) {
      this.toast.error('Please fix the highlighted fields.');
      // Bring the first problem into view — the form is taller than the modal.
      setTimeout(() => {
        document.querySelector('.task-modal-card .has-error')
          ?.scrollIntoView({ block: 'center', behavior: 'smooth' });
      });
      return;
    }

    const initialTimeLog = this.initialTimeLogPayload();
    if (this.taskForm.logInitialTime && !initialTimeLog) return;

    // A pre-sales deal gets a pre-sales task — a different model, different
    // endpoint, and an hours budget the CRM enforces.
    if (this.isPreSalesTarget) {
      this.savePreSalesTask();
      return;
    }

    this.isSavingTask.set(true);
    this.tasksService.createTask({
      title: this.taskForm.title.trim(),
      description: this.taskForm.description || null,
      parentKind: this.taskForm.parentKind,
      projectId: this.taskForm.parentKind === 'PROJECT' ? Number(this.taskForm.projectId) : undefined,
      leadId: this.taskForm.parentKind === 'LEAD' ? Number(this.taskForm.leadId) : undefined,
      taskTypeId: this.taskForm.taskTypeId ? Number(this.taskForm.taskTypeId) : undefined,
      // Only project work has a phase; a stale value left from a tab the person
      // has since switched away from must not ride along.
      phaseId: this.taskForm.parentKind === 'PROJECT' && this.taskForm.phaseId
        ? Number(this.taskForm.phaseId) : undefined,
      priority: this.taskForm.priority,
      startDate: this.taskForm.startDate || undefined,
      dueDate: this.taskForm.dueDate || undefined,
      estimatedHours: this.taskForm.estimatedHours != null && this.taskForm.estimatedHours !== ''
        ? Number(this.taskForm.estimatedHours) : undefined,
      assigneeIds: this.taskForm.assigneeIds,
      attachments: this.taskForm.attachments?.length ? this.taskForm.attachments : undefined,
      locationIds: this.taskForm.parentKind !== 'LEAD' && this.taskForm.locationIds.length
        ? this.taskForm.locationIds : undefined,
      initialTimeLog,
    }).subscribe({
      next: (created: any) => {
        this.isSavingTask.set(false);
        this.isCreateTaskOpen.set(false);
        const waiting = created?.approvalState === 'PENDING_ADMIN' || created?.approvalState === 'PENDING_TECHNICAL';
        this.toast.success(waiting
          ? `${created?.key || 'Task'} created and sent for ${created.approvalState === 'PENDING_ADMIN' ? 'admin' : 'technical'} approval`
          : `${created?.key || 'Task'} created`);
        this.loadMyTasks();
      },
      error: (err) => {
        this.isSavingTask.set(false);
        this.toast.error(err?.error?.message || 'Could not create the task.');
      },
    });
  }

  // ── §Tasks1: top task performers ─────────────────────────────────────────

  topPerformers = signal<TaskPerformer[]>([]);
  topPerformersWindow = signal(30);

  /**
   * Super Admin only. The server refuses anybody else, so this is only about
   * not asking — and not showing an empty panel to people who will never see
   * anything in it.
   */
  get canSeeTopPerformers(): boolean {
    return this.authService.currentUser()?.role === 'SUPERADMIN';
  }

  loadTopPerformers() {
    if (!this.canSeeTopPerformers) return;
    this.tasksService.topPerformers(this.topPerformersWindow()).subscribe({
      next: (res) => this.topPerformers.set(res?.performers || []),
      // Silent: a missing recognition panel is a far smaller problem than an
      // error toast over a task list that has otherwise loaded fine.
      error: () => this.topPerformers.set([]),
    });
  }

  /** Gold, silver, bronze — the same ladder the attendance champions use. */
  performerRankClass(index: number): string {
    return ['rank-gold', 'rank-silver', 'rank-bronze'][index] ?? 'rank-other';
  }

  performerInitials(p: TaskPerformer): string {
    return (p.name || '')
      .split(' ')
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part[0])
      .join('')
      .toUpperCase() || '?';
  }

  // ── My Tasks ─────────────────────────────────────────────────────────────

  myTasksFilter = signal<'all' | 'overdue' | 'due-week' | 'PROJECT' | 'PRE_SALES' | 'GENERAL'>('all');

  setMyTasksFilter(filter: 'all' | 'overdue' | 'due-week' | 'PROJECT' | 'PRE_SALES' | 'GENERAL') {
    this.myTasksFilter.set(filter);
  }

  /**
   * The administrator's company-wide view.
   *
   * Without it an admin with nothing assigned to them opened this screen onto
   * "No tasks assigned to you" while the company had open work everywhere.
   */
  setMyTasksScope(scope: TaskScope) {
    if (this.myTasksScope() === scope) return;
    this.userExplicitlyToggledScope = true;
    this.myTasksScope.set(scope);
    this.loadMyTasks();
  }

  /** Project rooms joined so board changes reach this page's list. */
  private myTasksJoinedRooms = new Set<number>();
  private myTasksReloadTimer: any = null;

  loadMyTasks() {
    // §Tasks1: alongside the list, not instead of it. Fails quietly on its own.
    if (!this.profileEmployeeId) this.loadTopPerformers();
    this.myTasksLoading.set(true);
    // In the company-wide view, one person's tasks are fetched from the server
    // rather than picked out of the first 200 it sent.
    const assignee = this.myTasksScope() === 'all' && this.tfAssignee() !== 'ALL' ? Number(this.tfAssignee()) : undefined;
    this.tasksService.getMyTasks({
      includeDone: this.myTasksShowDone(),
      scope: this.myTasksScope(),
      assigneeId: this.profileEmployeeId ? undefined : assignee,
      forEmployeeId: this.profileEmployeeId ? Number(this.profileEmployeeId) : undefined,
    }).subscribe({
      next: (res) => {
        this.myTasks.set(res.items || []);
        this.myTasksTruncated.set(!!res.truncated);
        // What the server gave us, not what we asked for.
        if (res.scope && !this.profileEmployeeId) this.myTasksScope.set(res.scope);
        this.myTasksLoading.set(false);
        this.myTasksLoaded.set(true);
        // Join each project room whose tasks the list shows, so board changes
        // emit here. Pre-sales rows have no project room of their own; general
        // rows join their (system) project like any other.
        (res.items || [])
          .filter((t: any) => t.projectId != null)
          .forEach((t: any) => {
            if (!this.myTasksJoinedRooms.has(t.projectId)) {
              this.myTasksJoinedRooms.add(t.projectId);
              this.socketService.joinProject(t.projectId);
            }
          });
      },
      error: () => {
        this.myTasks.set([]);
        this.myTasksLoading.set(false);
        this.myTasksLoaded.set(true);
      },
    });
  }

  /** Collapse a burst of board moves into one refresh. */
  private scheduleMyTasksReload() {
    if (this.myTasksReloadTimer) clearTimeout(this.myTasksReloadTimer);
    this.myTasksReloadTimer = setTimeout(() => {
      this.myTasksReloadTimer = null;
      this.loadMyTasks();
    }, 400);
  }

  toggleMyTasksDone() {
    this.myTasksShowDone.set(!this.myTasksShowDone());
    this.loadMyTasks();
  }

  myTasksCount = computed(() => this.myTasks().length);
  myTasksOverdueCount = computed(() => this.myTasks().filter((t) => t.isOverdue).length);
  myTasksBlockedCount = computed(() => this.myTasks().filter((t) => t.blockedBy?.length).length);
  myTasksDueWeekCount = computed(() => {
    const now = new Date();
    const nextWeek = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);
    return this.myTasks().filter((t) => {
      if (!t.dueDate) return false;
      const d = new Date(t.dueDate);
      return d >= now && d <= nextWeek;
    }).length;
  });
  myTasksProjectCount = computed(() => this.myTasks().filter((t) => t.source === 'PROJECT').length);
  myTasksPreSalesCount = computed(() => this.myTasks().filter((t) => t.source === 'PRE_SALES').length);
  myTasksGeneralCount = computed(() => this.myTasks().filter((t) => t.source === 'GENERAL').length);

  // ── §17 Task filters ───────────────────────────────────────────────────
  // Sit alongside the quick chips rather than replacing them: the chips answer
  // "what needs me today", these answer "find the thing I am thinking of".
  taskFiltersOpen = signal<boolean>(false);
  tfProject = signal<string>('ALL');
  tfProjectCode = signal<string>('ALL');
  tfAssignee = signal<string>('ALL');
  tfStatus = signal<string>('ALL');
  tfPriority = signal<string>('ALL');

  tfMilestone = signal<string>('ALL');
  /** §8: narrow My Tasks to one delivery phase. */
  tfPhase = signal<string>('ALL');
  /** The task's location, as "City, State". */
  tfLocation = signal<string>('ALL');
  tfDueFrom = signal<string>('');
  tfDueTo = signal<string>('');
  tfDuration = signal<string>('ALL');

  // Dropdown states for searchable filter selects
  tfAssigneeDropdownOpen = signal<boolean>(false);
  tfAssigneeSearchQuery = signal<string>('');
  tfProjectDropdownOpen = signal<boolean>(false);
  tfProjectSearchQuery = signal<string>('');
  tfProjectCodeDropdownOpen = signal<boolean>(false);
  tfProjectCodeSearchQuery = signal<string>('');

  readonly taskStatusOptions = ['TODO', 'IN_PROGRESS', 'IN_REVIEW', 'BLOCKED', 'DONE', 'CANCELLED'] as const;
  readonly taskDurationOptions = ['Today', 'Last 30 Days', 'This Month', 'Last Month', 'Last 90 Days', 'Last 6 Months', 'Last 1 Year'] as const;

  /**
   * Options come from the tasks on screen, not from master data: offering a
   * project or a person with nothing in the list produces a choice that can
   * only ever return an empty table.
   */
  private taskOptionsFrom(pick: (t: MyTask) => string | null | undefined): string[] {
    const seen = new Set<string>();
    for (const t of this.myTasks()) {
      const v = pick(t);
      if (v) seen.add(String(v));
    }
    return Array.from(seen).sort((a, b) => a.localeCompare(b));
  }

  taskProjectOptions = computed(() => this.taskOptionsFrom(t => t.parent?.name));
  taskCodeOptions = computed(() => this.taskOptionsFrom(t => t.projectCode));
  taskTypeOptions = computed(() => this.taskOptionsFrom(t => t.taskType));
  taskMilestoneOptions = computed(() => this.taskOptionsFrom(t => t.milestone?.name));
  // §8: only phases actually present, so no option returns nothing.
  taskPhaseOptions = computed(() => this.taskOptionsFrom(t => t.phase));
  taskLocationOptions = computed(() => this.taskOptionsFrom(t => (t as any).location));
  taskPriorityOptions = computed(() => this.taskOptionsFrom(t => t.priority));

  taskAssigneeList = computed(() => {
    const byId = new Map<number, { id: number; name: string; email?: string; avatarUrl?: string | null }>();
    // Everyone view: every employee can be picked, not only the people who
    // happen to be in the first 200 tasks loaded.
    if (this.myTasksScope() === 'all') {
      for (const e of this.employees()) {
        if (!e?.id) continue;
        byId.set(e.id, {
          id: e.id,
          name: `${e.firstName || ''} ${e.lastName || ''}`.trim() || `User #${e.id}`,
          email: e.email || e.user?.email || '',
          avatarUrl: e.avatarUrl || e.profilePicture || null,
        });
      }
    }
    for (const t of this.myTasks()) {
      for (const a of t.assignees || []) {
        if (!byId.has(a.id)) {
          const emp = this.employees().find((e: any) => e.id === a.id);
          const fullName = `${a.firstName || emp?.firstName || ''} ${a.lastName || emp?.lastName || ''}`.trim() || `User #${a.id}`;
          const avatarUrl = a.avatarUrl || emp?.avatarUrl || emp?.profilePicture || null;
          const email = emp?.email || emp?.user?.email || '';
          byId.set(a.id, { id: a.id, name: fullName, email, avatarUrl });
        }
      }
    }
    return Array.from(byId.values()).sort((a, b) => a.name.localeCompare(b.name));
  });

  taskAssigneeOptions = computed(() => {
    return this.taskAssigneeList().map(u => ({ id: u.id, name: u.name }));
  });

  filteredTfAssignees = computed(() => {
    const q = this.tfAssigneeSearchQuery().toLowerCase().trim();
    const list = this.taskAssigneeList();
    if (!q) return list;
    return list.filter(u => u.name.toLowerCase().includes(q) || (u.email && u.email.toLowerCase().includes(q)));
  });

  filteredTfProjects = computed(() => {
    const q = this.tfProjectSearchQuery().toLowerCase().trim();
    const list = this.taskProjectOptions();
    if (!q) return list;
    return list.filter(p => p.toLowerCase().includes(q));
  });

  filteredTfProjectCodes = computed(() => {
    const q = this.tfProjectCodeSearchQuery().toLowerCase().trim();
    const list = this.taskCodeOptions();
    if (!q) return list;
    return list.filter(c => c.toLowerCase().includes(q));
  });

  getSelectedTaskAssignee(): { id: number; name: string; email?: string; avatarUrl?: string | null } | null {
    const selId = this.tfAssignee();
    if (!selId || selId === 'ALL') return null;
    return this.taskAssigneeList().find(a => String(a.id) === selId) || null;
  }

  selectTfAssignee(id: string | number) {
    const changed = this.tfAssignee() !== String(id);
    this.tfAssignee.set(String(id));
    this.tfAssigneeDropdownOpen.set(false);
    this.tfAssigneeSearchQuery.set('');
    if (changed && this.myTasksScope() === 'all') this.loadMyTasks();
  }

  selectTfProject(p: string) {
    this.tfProject.set(p);
    this.tfProjectDropdownOpen.set(false);
    this.tfProjectSearchQuery.set('');
  }

  selectTfProjectCode(c: string) {
    this.tfProjectCode.set(c);
    this.tfProjectCodeDropdownOpen.set(false);
    this.tfProjectCodeSearchQuery.set('');
  }

  closeTaskFilterDropdowns() {
    this.tfAssigneeDropdownOpen.set(false);
    this.tfProjectDropdownOpen.set(false);
    this.tfProjectCodeDropdownOpen.set(false);
  }

  clearAndCloseTaskFilters() {
    this.clearTaskFilters();
    this.closeTaskFilterDropdowns();
    this.taskFiltersOpen.set(false);
  }

  getUserInitials(name: string): string {
    if (!name) return '?';
    const parts = name.trim().split(/\s+/);
    if (parts.length >= 2) {
      return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
    }
    return name.slice(0, 2).toUpperCase();
  }

  activeTaskFilterCount = computed(() =>
    [
      this.tfProject(), this.tfProjectCode(), this.tfAssignee(),
      this.tfStatus(), this.tfPriority(), this.tfMilestone(), this.tfPhase(), this.tfLocation(),
      this.tfDuration()
    ].filter(v => v !== 'ALL').length
    + (this.tfDueFrom() ? 1 : 0)
    + (this.tfDueTo() ? 1 : 0)
  );

  clearTaskFilters() {
    // A person picked in the Everyone view was fetched from the server, so
    // clearing them has to fetch the whole list back.
    const refetch = this.myTasksScope() === 'all' && this.tfAssignee() !== 'ALL';
    this.tfProject.set('ALL');
    this.tfProjectCode.set('ALL');
    this.tfAssignee.set('ALL');
    if (refetch) queueMicrotask(() => this.loadMyTasks());
    this.tfStatus.set('ALL');
    this.tfPriority.set('ALL');
    this.tfMilestone.set('ALL');
    this.tfPhase.set('ALL');
    this.tfLocation.set('ALL');
    this.tfDuration.set('ALL');
    this.tfDueFrom.set('');
    this.tfDueTo.set('');
  }

  private applyTaskFilters(list: MyTask[]): MyTask[] {
    const project = this.tfProject();
    const code = this.tfProjectCode();
    const assignee = this.tfAssignee();
    const status = this.tfStatus();
    const priority = this.tfPriority();
    const milestone = this.tfMilestone();
    const phase = this.tfPhase();
    const location = this.tfLocation();
    const duration = this.tfDuration();
    const dueFrom = this.tfDueFrom();
    const dueTo = this.tfDueTo();

    return list.filter(t => {
      if (project !== 'ALL' && (t.parent?.name || '') !== project) return false;
      if (code !== 'ALL' && (t.projectCode || '') !== code) return false;
      if (status !== 'ALL' && t.status !== status) return false;
      if (location !== 'ALL' && ((t as any).location || '') !== location) return false;
      if (priority !== 'ALL' && (t.priority || '') !== priority) return false;
      if (milestone !== 'ALL' && (t.milestone?.name || '') !== milestone) return false;
      if (phase !== 'ALL' && (t.phase || '') !== phase) return false;

      if (assignee !== 'ALL') {
        const has = (t.assignees || []).some((a: any) => String(a.id) === assignee);
        if (!has) return false;
      }

      if (duration !== 'ALL') {
        if (!t.dueDate) return false;
        const taskDate = new Date(t.dueDate);
        const now = new Date();
        now.setHours(0, 0, 0, 0);
        let fd: Date | null = null;
        let td: Date | null = null;

        if (duration === 'Today') {
          fd = new Date(now);
          td = new Date(now);
          td.setHours(23, 59, 59, 999);
        } else if (duration === 'Last 30 Days') {
          fd = new Date(now);
          fd.setDate(fd.getDate() - 30);
          td = new Date(now);
          td.setHours(23, 59, 59, 999);
        } else if (duration === 'This Month') {
          fd = new Date(now.getFullYear(), now.getMonth(), 1);
          td = new Date(now.getFullYear(), now.getMonth() + 1, 0, 23, 59, 59, 999);
        } else if (duration === 'Last Month') {
          fd = new Date(now.getFullYear(), now.getMonth() - 1, 1);
          td = new Date(now.getFullYear(), now.getMonth(), 0, 23, 59, 59, 999);
        } else if (duration === 'Last 90 Days') {
          fd = new Date(now);
          fd.setDate(fd.getDate() - 90);
          td = new Date(now);
          td.setHours(23, 59, 59, 999);
        } else if (duration === 'Last 6 Months') {
          fd = new Date(now);
          fd.setMonth(fd.getMonth() - 6);
          td = new Date(now);
          td.setHours(23, 59, 59, 999);
        } else if (duration === 'Last 1 Year') {
          fd = new Date(now);
          fd.setFullYear(fd.getFullYear() - 1);
          td = new Date(now);
          td.setHours(23, 59, 59, 999);
        }

        if (fd && td && (taskDate < fd || taskDate > td)) return false;
      }

      // A task with no due date is not "due before X", so it drops out of a
      // date-bounded search rather than quietly passing it.
      if (dueFrom && (!t.dueDate || new Date(t.dueDate) < new Date(dueFrom))) return false;
      if (dueTo && (!t.dueDate || new Date(t.dueDate) > new Date(dueTo))) return false;

      return true;
    });
  }

  filteredMyTasks = computed(() => {
    let list = this.myTasks();
    const filter = this.myTasksFilter();
    if (filter === 'overdue') {
      list = list.filter((t) => t.isOverdue);
    } else if (filter === 'due-week') {
      const now = new Date();
      const nextWeek = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);
      list = list.filter((t) => {
        if (!t.dueDate) return false;
        const d = new Date(t.dueDate);
        return d >= now && d <= nextWeek;
      });
    } else if (filter === 'PROJECT' || filter === 'PRE_SALES' || filter === 'GENERAL') {
      list = list.filter((t) => t.source === filter);
    }

    const q = this.searchQuery().toLowerCase().trim();
    if (q) {
      list = list.filter((t) =>
        (t.title || '').toLowerCase().includes(q) ||
        (t.refKey || '').toLowerCase().includes(q) ||
        (t.parent?.name || '').toLowerCase().includes(q) ||
        (t.taskType || '').toLowerCase().includes(q) ||
        (t.assignees || []).some((a: any) =>
          `${a.firstName || ''} ${a.lastName || ''}`.toLowerCase().includes(q)
        )
      );
    }
    return this.applyTaskFilters(list);
  });

  /**
   * Where a row goes depends on what it actually is, and the server already
   * decided — see MyTaskDto.link. Routing rules per source in one place.
   */
  /**
   * The project or deal a task belongs to, under its title — a link to it.
   * General tasks have no page of their own, so theirs is plain text.
   */
  private parentLinkHtml(task: any): string {
    const parent = task?.parent;
    if (!parent?.name) return '';
    const url = parent.kind === 'PROJECT' ? `/projects/${parent.id}`
      : parent.kind === 'LEAD' ? `/crm/leads/${parent.id}`
      : null;
    const name = this.esc(parent.name);
    return url
      ? `<a class="cell-parent-link" data-act="open-parent" data-url="${url}" title="Open ${name}">${name}</a>`
      : `<span class="cell-parent-link plain">${name}</span>`;
  }

  onMyTaskRowClicked(event: any) {
    const task: MyTask = event?.data;
    if (!task) return;

    // The action buttons are rendered inside the row, so a click on one of
    // them arrives here as a row click too. Whichever was hit wins; only a
    // click on the row itself falls through to navigation.
    const hit = (event.event?.target as HTMLElement | undefined)?.closest?.('[data-act]') as HTMLElement | null;
    const act = hit?.getAttribute('data-act');

    // The project (or deal) name under the title goes there, not to the task.
    if (act === 'open-parent') {
      const url = hit!.getAttribute('data-url');
      if (url) this.router.navigateByUrl(url);
      return;
    }

    if (act) {
      if (act === 'task-actions') return;
      if (act === 'task-action') {
        this.runTaskTableAction(hit!.getAttribute('data-task-action') || '', task);
        return;
      }
      if (act === 'task') { this.openTaskFromRegister(task); return; }
      if (act === 'project') { this.openProjectFromRegister(task); return; }
      if (act === 'board-status') { this.openMyTasksStatusMenu(task, hit); return; }
      if (act === 'status') this.openPreSalesStatus(task, hit!.getAttribute('data-status') || 'WORKING');
      else if (act === 'history') this.openPreSalesHistory(task);
      else if (act === 'edit') this.openEditPreSalesTask(task);
      else if (act === 'delete') this.deletePreSalesTask(task);
      return;
    }

    // A pre-sales task is worked from this screen now, so its row opens its
    // trail rather than navigating to a page that no longer lists it.
    if (task.source === 'PRE_SALES') {
      this.openPreSalesHistory(task);
      return;
    }
    if (!task.link) return;
    this.router.navigate([task.link.route], { queryParams: task.link.queryParams });
  }

  private openTaskFromRegister(task: MyTask): void {
    if (task.source === 'PRE_SALES') {
      this.openPreSalesHistory(task);
      return;
    }
    if (task.link) this.router.navigate([task.link.route], { queryParams: task.link.queryParams });
  }

  private openProjectFromRegister(task: MyTask): void {
    if (task.projectId != null) this.goToProject(task.projectId);
    else this.openTaskFromRegister(task);
  }

  // ── In-row status change (§ status ↔ board) ─────────────────────────────
  // The STATUS cell of an issue row is a button; clicking it opens this
  // floating menu here instead of navigating to the project. Choosing an item
  // writes through the same endpoint the board's column drop uses, so every
  // side effect that runs on the board (timer start/stop, ticket sync, the
  // Done review request, the blocked-by gate) runs exactly the same here.
  myTasksStatusMenu = signal<{ x: number; y: number; task: MyTask } | null>(null);

  myTasksStatusOptions: { value: string; label: string; cls: string }[] = [
    { value: 'TODO', label: 'To Do', cls: 'status-open' },
    { value: 'IN_PROGRESS', label: 'In Progress', cls: 'status-in-progress' },
    { value: 'IN_REVIEW', label: 'In Review', cls: 'status-in-progress' },
    { value: 'DONE', label: 'Completed', cls: 'status-resolved' },
  ];

  openMyTasksStatusMenu(task: MyTask, btn: HTMLElement | null) {
    const rect = btn?.getBoundingClientRect();
    if (!rect) { this.myTasksStatusMenu.set({ x: 0, y: 0, task }); return; }
    const menuW = 190;
    const menuH = 4 * 40 + 30;
    const x = Math.max(8, Math.min(rect.left, window.innerWidth - menuW - 8));
    const fitsBelow = rect.bottom + 6 + menuH <= window.innerHeight - 8;
    const y = fitsBelow ? rect.bottom + 6 : Math.max(8, rect.top - menuH - 6);
    this.myTasksStatusMenu.set({ x, y, task });
  }

  onMyTasksStatusPick(status: string) {
    const menu = this.myTasksStatusMenu();
    this.myTasksStatusMenu.set(null);
    const task = menu?.task;
    if (!task || task.projectId == null || task.status === status) return;
    // 19 Nov 2026: Review and Completed need evidence, which is attached in the
    // task itself — open it there instead of changing the status blind.
    if (status === 'IN_REVIEW' || status === 'DONE') {
      this.toast.info('Attach evidence to move this task — opening it now.');
      this.router.navigate(['/projects', task.projectId], { queryParams: { task: task.id } });
      return;
    }
    this.projectsService.updateIssue(task.projectId, task.id, { status }).subscribe({
      next: () => {
        this.toast.success('Status updated');
        this.loadMyTasks();
      },
      error: (err) => {
        this.toast.error(err?.error?.message || 'Could not update the status. Try again.');
        this.loadMyTasks();
      },
    });
  }

  myTasksStatusDotColor(value: string): string {
    const map: Record<string, string> = {
      TODO: '#3b82f6',
      IN_PROGRESS: '#6b3fd6',
      IN_REVIEW: '#6b3fd6',
      DONE: '#10b981',
    };
    return map[value] || '#3b82f6';
  }

  // ── Pre-sales tasks ──────────────────────────────────────────────────────
  //
  // A pre-sales task used to be created and driven from the deal page. That
  // table has moved here, so everything it could do has to live here too:
  // raising one, editing it, walking it through NEW → WORKING → ON HOLD →
  // COMPLETED, reading its history, and deleting it.
  //
  // It is NOT an Issue. It is assigned within a deal's pre-sales team and it
  // spends that person's hours budget, both enforced by the CRM — so it keeps
  // its own model and its own endpoints, and the composer changes shape when
  // the chosen deal turns out to be a pre-sales engagement.

  /**
   * Ringed when a notification links straight to one row.
   *
   * A plain field, not a signal: it is read from inside an ag-Grid row-class
   * callback, which runs during the grid's own render pass, and a signal read
   * there ties grid rendering to Angular's reactive graph for no benefit — the
   * value is set once, before any rows exist.
   */
  highlightedPreSalesTaskId: number | null = null;

  /** The chosen deal's team and permissions, loaded when a deal is picked. */
  preSalesInfo = signal<PreSalesInfo | null>(null);
  preSalesInfoLoading = signal<boolean>(false);
  editingPreSalesTaskId = signal<number | null>(null);

  /**
   * True when what is being raised is a pre-sales task rather than an issue.
   *
   * Decided by the deal, not by a fourth tab in the picker: the dropdown
   * already separates "Pre-Sales Deals" from "Sales Opportunities", and asking
   * someone to state twice which kind of thing they just chose is a question
   * with only one right answer. A plain getter rather than a computed because
   * taskForm is an object, not a signal.
   */
  get isPreSalesTarget(): boolean {
    if (this.taskForm.parentKind !== 'LEAD' || !this.taskForm.leadId) return false;
    return this.getSelectedLead()?.flow === 'PRE_SALES';
  }

  /** Only ACTIVE members may be given a task — the server refuses the rest. */
  activePreSalesMembers(): any[] {
    return (this.preSalesInfo()?.members || []).filter((m: any) => m.status === 'ACTIVE');
  }

  /** Server-decided, never inferred from the role here. */
  get canCreatePreSalesTask(): boolean {
    return this.preSalesInfo()?.permissions?.canCreateTasks === true;
  }

  /**
   * Who this task may go to. For a pre-sales deal that is the deal's own team;
   * for anything else it is everybody.
   */
  taskAssigneeCandidates(): any[] {
    if (!this.isPreSalesTarget) return this.employees();
    return this.activePreSalesMembers().map((m: any) => ({
      ...(m.employee || {}),
      id: m.employeeId,
    }));
  }

  filteredTaskAssignees(): any[] {
    const q = this.assigneeSearch().toLowerCase().trim();
    const list = this.taskAssigneeCandidates();
    if (!q) return list;
    return list.filter((e: any) =>
      `${e.firstName || ''} ${e.lastName || ''}`.toLowerCase().includes(q) ||
      (e.designation?.name || '').toLowerCase().includes(q) ||
      (e.department?.name || '').toLowerCase().includes(q) ||
      (e.user?.email || '').toLowerCase().includes(q)
    );
  }

  /** Reopen the composer on an existing pre-sales task. */
  openEditPreSalesTask(task: MyTask) {
    if (!task.preSales) return;
    this.taskForm = this.blankTaskForm();
    this.taskForm.parentKind = 'LEAD';
    this.taskForm.leadId = task.preSales.leadId;
    this.taskForm.title = task.title || '';
    this.taskForm.description = task.preSales.description || '';
    this.taskForm.assigneeIds = task.preSales.assignedToId ? [task.preSales.assignedToId] : [];
    if (task.preSales.scheduledAt) {
      const when = new Date(task.preSales.scheduledAt);
      this.taskForm.dueDate = this.toDateInput(when);
      this.taskForm.dueTime = when.toTimeString().slice(0, 5);
    }
    if (task.preSales.estimatedMinutes != null) {
      this.taskForm.estimatedHours = Math.round((task.preSales.estimatedMinutes / 60) * 100) / 100;
    }
    const matchedType = this.taskTypes().find((t) => t.name === task.taskType);
    this.taskForm.taskTypeId = matchedType?.id ?? null;

    this.editingPreSalesTaskId.set(task.id);
    this.taskSubmitted = false;
    this.taskErrors.set({});
    this.assigneeSearch.set('');
    this.closeAllTaskDropdowns();
    this.isCreateTaskOpen.set(true);
    this.ensureTaskPickerData();
    this.loadPreSalesInfoFor(task.preSales.leadId);
    this.onTaskScheduleDateChange();
  }

  /** A date input wants local YYYY-MM-DD; toISOString would shift the day. */
  private toDateInput(d: Date): string {
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  }

  /**
   * `expectAssigneeId` is the person a deal page pre-selected. It is checked
   * against the team once the team is known — someone taken off the deal since
   * that page was last loaded would otherwise sit in the form as a chip and come
   * back as a 400 on save.
   */
  private loadPreSalesInfoFor(leadId: number, expectAssigneeId: number | null = null) {
    this.preSalesInfo.set(null);
    this.preSalesInfoLoading.set(true);
    this.tasksService.getPreSalesInfo(leadId).subscribe({
      next: (info) => {
        this.preSalesInfo.set(info);
        this.preSalesInfoLoading.set(false);
        if (expectAssigneeId && !this.activePreSalesMembers().some((m: any) => m.employeeId === expectAssigneeId)) {
          this.taskForm.assigneeIds = [];
          this.toast.error('That person is no longer on this deal\u2019s pre-sales team. Choose someone else.');
        }
      },
      error: () => {
        this.preSalesInfo.set(null);
        this.preSalesInfoLoading.set(false);
      },
    });
  }

  /**
   * Save the composer as a pre-sales task.
   *
   * Duration goes over as minutes: the CRM stores minutes and the budget is
   * checked in minutes, so rounding here once beats rounding in two places.
   */
  private savePreSalesTask() {
    const leadId = Number(this.taskForm.leadId);
    const assignedToId = (this.taskForm.assigneeIds as number[])[0];
    if (!assignedToId) {
      this.toast.error('Choose the pre-sales specialist this task is for.');
      return;
    }
    if (this.isUploadingAttachment()) {
      this.toast.error('Wait for the attachments to finish uploading.');
      return;
    }

    const hours = this.taskForm.estimatedHours;
    const payload: any = {
      title: this.taskForm.title.trim(),
      description: this.taskForm.description || '',
      taskType: this.getSelectedTaskType()?.name || '',
      assignedToId,
      scheduledDate: this.taskForm.dueDate || '',
      scheduledTime: this.taskForm.dueTime || '',
      estimatedMinutes: hours != null && hours !== '' ? Math.round(Number(hours) * 60) : null,
    };
    const editingId = this.editingPreSalesTaskId();
    // The CRM only takes attachments when the task is raised; on an edit they
    // are attached through a status change instead.
    if (!editingId && this.taskForm.attachments?.length) {
      payload.attachments = this.taskForm.attachments;
    }

    this.isSavingTask.set(true);
    const request = editingId
      ? this.tasksService.updatePreSalesTask(leadId, editingId, payload)
      : this.tasksService.createPreSalesTask(leadId, payload);

    request.subscribe({
      next: () => {
        this.isSavingTask.set(false);
        this.isCreateTaskOpen.set(false);
        this.editingPreSalesTaskId.set(null);
        this.toast.success(editingId ? 'Pre-sales task updated' : 'Pre-sales task created');
        this.loadMyTasks();
      },
      error: (err) => {
        this.isSavingTask.set(false);
        this.toast.error(err?.error?.message || 'Could not save the pre-sales task.');
      },
    });
  }

  // ── pre-sales status ─────────────────────────────────────────────────────

  isPreSalesStatusOpen = signal<boolean>(false);
  preSalesStatusTask = signal<MyTask | null>(null);
  preSalesStatusForm: { status: string; remark: string; attachments: any[] } =
    { status: 'WORKING', remark: '', attachments: [] };
  isSavingPreSalesStatus = signal<boolean>(false);
  uploadingPreSalesFiles = signal<number>(0);

  /** Which moves this task can make next. COMPLETED is terminal. */
  nextPreSalesStatuses(task: MyTask | null): string[] {
    switch (String(task?.rawStatus || 'NEW')) {
      case 'NEW': return ['WORKING'];
      case 'WORKING': return ['ON_HOLD', 'COMPLETED'];
      case 'ON_HOLD': return ['WORKING', 'COMPLETED'];
      default: return [];
    }
  }

  preSalesStatusLabel(status: string): string {
    return status === 'WORKING' ? 'Start' : status === 'ON_HOLD' ? 'Hold' : 'Complete';
  }

  preSalesStatusHeading(status: string): string {
    return status === 'WORKING' ? 'Start working on this task'
      : status === 'ON_HOLD' ? 'Put this task on hold'
      : 'Mark this task as completed';
  }

  /** Required for ON_HOLD and COMPLETED — the server insists too. */
  get preSalesRemarkRequired(): boolean {
    return this.preSalesStatusForm.status === 'ON_HOLD' || this.preSalesStatusForm.status === 'COMPLETED';
  }

  openPreSalesStatus(task: MyTask, status: string) {
    this.preSalesStatusTask.set(task);
    this.preSalesStatusForm = { status, remark: '', attachments: [] };
    this.uploadingPreSalesFiles.set(0);
    this.isPreSalesStatusOpen.set(true);
  }

  closePreSalesStatus() {
    if (this.isSavingPreSalesStatus()) return;
    this.isPreSalesStatusOpen.set(false);
    this.preSalesStatusTask.set(null);
  }

  onPreSalesStatusFilesSelected(event: any) {
    const files: File[] = Array.from(event.target?.files || []);
    event.target.value = '';
    for (const file of files) {
      this.uploadingPreSalesFiles.update((n) => n + 1);
      this.uploadService.uploadFile(file).subscribe({
        next: (res: any) => {
          const url = res?.url || res?.fileUrl;
          if (url) {
            this.preSalesStatusForm.attachments = [
              ...this.preSalesStatusForm.attachments,
              { fileName: file.name, fileUrl: url, fileSize: file.size },
            ];
          }
          this.uploadingPreSalesFiles.update((n) => n - 1);
        },
        error: () => {
          this.uploadingPreSalesFiles.update((n) => n - 1);
          this.toast.error(`Failed to upload "${file.name}"`);
        },
      });
    }
  }

  savePreSalesStatus() {
    const task = this.preSalesStatusTask();
    if (!task?.preSales) return;
    if (this.preSalesRemarkRequired && !this.preSalesStatusForm.remark.trim()) {
      this.toast.error(this.preSalesStatusForm.status === 'ON_HOLD'
        ? 'Say why the task is on hold.'
        : 'Add a completion remark before marking the task complete.');
      return;
    }
    if (this.uploadingPreSalesFiles() > 0) {
      this.toast.error('Wait for the attachments to finish uploading.');
      return;
    }

    this.isSavingPreSalesStatus.set(true);
    this.tasksService.changePreSalesTaskStatus(task.preSales.leadId, task.id, this.preSalesStatusForm)
      .subscribe({
        next: () => {
          this.isSavingPreSalesStatus.set(false);
          this.isPreSalesStatusOpen.set(false);
          this.preSalesStatusTask.set(null);
          this.toast.success('Task updated');
          this.loadMyTasks();
        },
        error: (err) => {
          this.isSavingPreSalesStatus.set(false);
          this.toast.error(err?.error?.message || 'Could not update the task.');
        },
      });
  }

  // ── pre-sales history ────────────────────────────────────────────────────

  isPreSalesHistoryOpen = signal<boolean>(false);
  preSalesHistoryTask = signal<MyTask | null>(null);
  preSalesHistory = signal<PreSalesTaskHistoryEntry[]>([]);
  preSalesHistoryLoading = signal<boolean>(false);

  openPreSalesHistory(task: MyTask) {
    if (!task.preSales) return;
    this.preSalesHistoryTask.set(task);
    this.preSalesHistory.set([]);
    this.preSalesHistoryLoading.set(true);
    this.isPreSalesHistoryOpen.set(true);
    this.tasksService.getPreSalesTaskHistory(task.preSales.leadId, task.id).subscribe({
      next: (rows) => {
        this.preSalesHistory.set(rows || []);
        this.preSalesHistoryLoading.set(false);
      },
      error: () => {
        this.preSalesHistoryLoading.set(false);
        this.toast.error('Could not load the task history.');
      },
    });
  }

  closePreSalesHistory() {
    this.isPreSalesHistoryOpen.set(false);
    this.preSalesHistoryTask.set(null);
  }

  preSalesStatusClass(status: string): string {
    return 'ps-status-' + String(status || 'NEW').toLowerCase().replace('_', '-');
  }

  preSalesStatusWord(status: string): string {
    return String(status || 'NEW').replace('_', ' ');
  }

  personName(p: any): string {
    return `${p?.firstName || ''} ${p?.lastName || ''}`.trim() || '—';
  }

  // ── deleting ─────────────────────────────────────────────────────────────

  /** Deleting removes the task and its history; completing keeps the record. */
  async deletePreSalesTask(task: MyTask) {
    if (!task.preSales) return;
    const ok = await this.dialog.confirm(
      `Delete "${task.title}"? Its status history and attachments go with it.`,
      'Delete task', 'Delete', 'Cancel',
    );
    if (!ok) return;
    this.tasksService.deletePreSalesTask(task.preSales.leadId, task.id).subscribe({
      next: () => {
        this.toast.success('Task deleted');
        this.loadMyTasks();
      },
      error: (err) => this.toast.error(err?.error?.message || 'Could not delete the task.'),
    });
  }

  /** Escapes text bound for a raw-HTML ag-Grid cell. */
  private esc(v: any): string {
    return String(v ?? '').replace(/[&<>"]/g, (c) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' } as any)[c]);
  }

  myTasksGridApi: any = null;

  onMyTasksGridReady(params: any) {
    this.myTasksGridApi = params.api;
    setTimeout(() => {
      params.api.sizeColumnsToFit();
      // autoHeight reflows after the first paint; without this the grid can
      // collapse to nothing but the pagination bar when a large page loads.
      params.api.onGridSizeChanged();
      const scrollContainer = document.querySelector('.my-tasks-grid .ag-body-horizontal-scroll-viewport');
      if (scrollContainer) (scrollContainer as HTMLElement).scrollLeft = 0;
    }, 50);
  }

  /** Recompute the height when the page-size selector changes row count. */
  onMyTasksPaginationChanged(e: any) {
    setTimeout(() => e?.api?.onGridSizeChanged(), 0);
  }

  myTasksDefaultColDef: ColDef = {
    sortable: true,
    filter: false,
    resizable: true,
  };

  /** Tints each row by status so the queue is scannable at a glance, exactly like CRM tickets. */
  myTasksRowClassRules = {
    // Waiting for approval, or sent back, outranks the status colour: it is
    // why the task cannot be worked yet.
    'row-awaiting-approval': (p: any) =>
      p.data?.approvalState === 'PENDING_TECHNICAL' || p.data?.approvalState === 'PENDING_ADMIN',
    'row-needs-changes': (p: any) => p.data?.approvalState === 'REJECTED',
    // The row a pre-sales assignment notification pointed at.
    'row-linked': (p: any) =>
      p.data?.source === 'PRE_SALES' && p.data?.id === this.highlightedPreSalesTaskId,
    'row-status-open':        (p: any) => p.data?.status === 'TODO' || p.data?.status === 'OPEN',
    'row-status-in-progress': (p: any) => p.data?.status === 'IN_PROGRESS' || p.data?.status === 'IN_REVIEW',
    'row-status-resolved':    (p: any) => p.data?.status === 'DONE' || p.data?.status === 'RESOLVED',
    'row-status-closed':      (p: any) => p.data?.status === 'CANCELLED' || p.data?.status === 'CLOSED',
    'row-status-rejected':    (p: any) => p.data?.status === 'BLOCKED' || (p.data?.isOverdue && p.data?.status !== 'DONE' && p.data?.status !== 'CANCELLED'),
  };

  /** Compact delivery register shown on the Tasks tab. */
  taskTableColDefs: ColDef[] = [
    { headerName: 'Code', field: 'refKey', width: 112, minWidth: 96,
      cellRenderer: (p: any) => `<button type="button" class="task-table-link task-code-link" data-act="task">${this.esc(p.value || '—')}</button>` },
    { headerName: 'Task', field: 'title', flex: 1.6, minWidth: 190,
      cellRenderer: (p: any) => {
        const priority = p.data?.priority ? `<span class="task-priority-chip">${this.esc(p.data.priority)}</span>` : '';
        const project = p.data?.parent?.name ? `<button type="button" class="task-table-link task-project-link" data-act="project">${this.esc(p.data.parent.name)}</button>` : '';
        return `<div class="task-name-cell"><div><button type="button" class="task-table-link task-title-link" data-act="task">${this.esc(p.value || 'Untitled task')}</button>${priority}</div>${project}</div>`;
      } },
    { headerName: 'Completed on', field: 'workCompletedAt', width: 125, minWidth: 115, valueFormatter: (p: any) => this.taskTableDate(p.value) },
    { headerName: 'Milestones', field: 'milestone.name', width: 130, minWidth: 115, valueGetter: (p: any) => p.data?.milestone?.name || '—' },
    { headerName: 'Start date', field: 'startDate', width: 108, minWidth: 96, valueFormatter: (p: any) => this.taskTableDate(p.value) },
    { headerName: 'Due date', field: 'dueDate', width: 108, minWidth: 96, cellRenderer: (p: any) => `<span class="${p.data?.isOverdue ? 'task-due-overdue' : ''}">${this.taskTableDate(p.value)}</span>` },
    { headerName: 'Hours logged', field: 'loggedMinutes', width: 105, minWidth: 95, valueFormatter: (p: any) => this.taskTableDuration(p.value) },
    { headerName: 'Assigned to', field: 'assignees', width: 120, minWidth: 105, sortable: false, valueGetter: (p: any) => (p.data?.assignees || []).map((a: any) => `${a.firstName || ''} ${a.lastName || ''}`.trim()).join(', ') || '—' },
    // Keep this control visible at the right edge even when the table is
    // narrower than its ideal desktop width.
    { headerName: 'Status', field: 'status', width: 142, minWidth: 142, pinned: 'right', cellRenderer: (p: any) => this.taskTableStatus(p.value) },
    { headerName: 'Action', field: 'actions', width: 82, minWidth: 76, sortable: false, filter: false, cellRenderer: () => '<button type="button" class="task-table-more" data-act="task" title="Open task">⋮</button>' },
  ];

  /** Keep the delivery task table compact: faces identify owners faster than names. */
  private configureTaskTableColumns(): void {
    this.taskTableColDefs = this.taskTableColDefs.filter((column: any) => column.headerName !== 'Completed on');
    this.taskTableColDefs = this.taskTableColDefs.map((column: any) => {
      if (column.headerName !== 'Milestones') return column;
      return {
        headerName: 'Evidence', field: 'evidenceCount', width: 98, minWidth: 86, sortable: true,
        valueGetter: (p: any) => Number(p.data?.evidenceCount || 0),
        cellRenderer: (p: any) => {
          const count = Number(p.value || 0);
          return count
            ? `<span class="task-evidence-count" title="${count} evidence attachment${count === 1 ? '' : 's'} uploaded by employees">${count}</span>`
            : '<span class="task-evidence-empty">—</span>';
        },
      };
    });
    // Where the task is carried out, right after the task itself.
    if (!this.taskTableColDefs.some((c: any) => c.headerName === 'Location')) {
      const at = this.taskTableColDefs.findIndex((c: any) => c.headerName === 'Evidence');
      const esc = (t: string) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' } as any)[c]);
      this.taskTableColDefs.splice(at === -1 ? 2 : at, 0, {
        headerName: 'Location', field: 'location', width: 130, minWidth: 110, sortable: true,
        cellRenderer: (p: any) => {
          if (!p.value) return '<span class="task-evidence-empty">—</span>';
          const [city, state] = String(p.value).split(/,\s*(.+)/);
          return `<div title="${esc(p.value)}" style="display:flex;flex-direction:column;justify-content:center;line-height:1.25;height:100%;min-width:0">
            <span style="font-size:13px;font-weight:500;color:#1e293b;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(city)}</span>
            ${state ? `<span style="font-size:11px;color:#64748b;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(state)}</span>` : ''}
          </div>`;
        },
      });
    }

    const assigneeColumn: any = this.taskTableColDefs.find((column: any) => column.headerName === 'Assigned to');
    if (!assigneeColumn) return;

    assigneeColumn.width = 112;
    assigneeColumn.minWidth = 104;
    assigneeColumn.valueGetter = undefined;
    assigneeColumn.cellRenderer = (p: any) => {
      const people = p.data?.assignees || [];
      if (!people.length) return '<span class="task-assignee-empty">No assignee</span>';
      const avatars = people.slice(0, 3).map((person: any, index: number) => {
        const name = `${person.firstName || ''} ${person.lastName || ''}`.trim() || 'Unassigned';
        const initials = `${person.firstName?.[0] || ''}${person.lastName?.[0] || ''}`.toUpperCase() || 'U';
        const avatar = person.avatarUrl
          ? `<img src="${this.esc(person.avatarUrl)}" alt="${this.esc(name)}">`
          : `<span class="task-assignee-initials">${this.esc(initials)}</span>`;
        // The browser tooltip is rendered above the grid and cannot be clipped
        // by AG Grid's scrolling viewport. Keeping only this one avoids a
        // second, overlapping tooltip.
        return `<span class="task-assignee-avatar" title="${this.esc(name)}" style="z-index:${3 - index}">${avatar}</span>`;
      }).join('');
      const remaining = people.length > 3
        ? `<span class="task-assignee-more" title="${people.length - 3} more assignees">+${people.length - 3}</span>`
        : '';
      return `<div class="task-assignee-stack">${avatars}${remaining}</div>`;
    };

    const actionColumn: any = this.taskTableColDefs.find((column: any) => column.headerName === 'Action');
    if (actionColumn) {
      actionColumn.width = 70;
      actionColumn.minWidth = 64;
      actionColumn.pinned = 'right';
    }
    if (actionColumn) actionColumn.cellRenderer = (p: any) => {
      const pinned = this.isTaskTablePinned(p.data?.id);
      const item = (label: string, action: string, danger = false) => `<button type="button" data-act="task-action" data-task-action="${action}" class="task-table-action-item${danger ? ' danger' : ''}">${label}</button>`;
      const menuId = `task-actions-${p.data?.source || 'task'}-${p.data?.id}`;
      const anchor = `--${menuId}`;
      return `<button type="button" class="task-table-action-trigger" style="anchor-name:${anchor}" data-act="task-actions" popovertarget="${menuId}" title="Task actions" aria-label="Task actions">⋮</button><div id="${menuId}" popover class="task-table-action-menu" style="position-anchor:${anchor};top:anchor(bottom);right:anchor(right);margin-top:5px">${item('View', 'view')}${item('Edit', 'edit')}${item('Duplicate', 'duplicate')}${item(pinned ? 'Unpin' : 'Pin', 'pin')}${this.isSuperAdmin ? item('Delete', 'delete', true) : ''}</div>`;
    };

    const statusColumn: any = this.taskTableColDefs.find((column: any) => column.headerName === 'Status');
    if (statusColumn) statusColumn.cellRenderer = (p: any) => this.taskTableStatus(p.value, p.data?.projectId != null);
  }

  private taskTablePins = signal<number[]>(this.readTaskTablePins());

  private readTaskTablePins(): number[] {
    try { return JSON.parse(localStorage.getItem('my-tasks-pinned') || '[]'); }
    catch { return []; }
  }

  private isTaskTablePinned(id: number | null | undefined): boolean {
    return !!id && this.taskTablePins().includes(id);
  }

  private toggleTaskTablePin(task: MyTask): void {
    const pins = this.taskTablePins();
    const next = pins.includes(task.id) ? pins.filter(id => id !== task.id) : [...pins, task.id];
    this.taskTablePins.set(next);
    localStorage.setItem('my-tasks-pinned', JSON.stringify(next));
    this.myTasksGridApi?.refreshCells({ force: true });
    this.toast.success(pins.includes(task.id) ? 'Task unpinned' : 'Task pinned');
  }

  private runTaskTableAction(action: string, task: MyTask): void {
    if (action === 'view') { this.openTaskFromRegister(task); return; }
    if (action === 'edit') {
      if (task.source === 'PRE_SALES') { this.openEditPreSalesTask(task); return; }
      if (task.projectId != null) this.router.navigate(['/projects', task.projectId], { queryParams: { task: task.id, edit: 1 } });
      return;
    }
    if (action === 'pin') { this.toggleTaskTablePin(task); return; }
    if (action === 'duplicate') {
      if (task.projectId == null) { this.toast.error('This task cannot be duplicated from the register'); return; }
      this.projectsService.duplicateIssue(task.projectId, task.id, { title: `Copy of ${task.title || 'task'}` }).subscribe({
        next: () => { this.toast.success('Task duplicated'); this.loadMyTasks(); },
        error: (err: any) => this.toast.error(err?.error?.message || 'Could not duplicate task'),
      });
      return;
    }
    if (action === 'delete') {
      if (!this.isSuperAdmin) return;
      if (!window.confirm(`Delete “${task.title || 'this task'}”? This cannot be undone.`)) return;
      if (task.source === 'PRE_SALES') { this.deletePreSalesTask(task); return; }
      if (task.projectId == null) return;
      this.projectsService.deleteIssue(task.projectId, task.id).subscribe({
        next: () => { this.toast.success('Task deleted'); this.loadMyTasks(); },
        error: (err: any) => this.toast.error(err?.error?.message || 'Could not delete task'),
      });
    }
  }

  private taskTableDate(value: string | Date | null | undefined): string {
    return value ? new Date(value).toLocaleDateString('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric' }).replace(/\//g, '-') : '—';
  }

  private taskTableDuration(value: number | null | undefined): string {
    if (value == null || Number(value) === 0) return '0h';
    const minutes = Math.max(0, Number(value));
    if (minutes < 60) return `${Math.round(minutes)}m`;
    const h = Math.floor(minutes / 60);
    const m = Math.round(minutes % 60);
    return m > 0 ? `${h}h ${m}m` : `${h}h`;
  }

  private taskTableStatus(value: string, editable = false): string {
    const status = String(value || 'TODO').toUpperCase();
    const labels: Record<string, string> = { TODO: 'Incomplete', IN_PROGRESS: 'In Progress', IN_REVIEW: 'In Review', DONE: 'Completed', CANCELLED: 'Cancelled' };
    const colors: Record<string, string> = { TODO: '#dc2626', IN_PROGRESS: '#0ea5e9', IN_REVIEW: '#8b5cf6', DONE: '#16a34a', CANCELLED: '#64748b' };
    const label = labels[status] || status.replace(/_/g, ' ');
    if (!editable) return `<span class="task-table-status"><i style="background:${colors[status] || '#64748b'}"></i>${label}</span>`;
    return `<button type="button" class="task-table-status status-menu-btn" data-act="board-status" title="Change status"><i style="background:${colors[status] || '#64748b'}"></i>${label}<span class="status-menu-caret">⌄</span></button>`;
  }

  myTasksColDefs: ColDef[] = [
    {
      field: 'refKey',
      headerName: 'REF',
      width: 120,
      minWidth: 110,
      maxWidth: 140,
      pinned: 'left',
      cellRenderer: (p: any) => `<span class="ticket-num-badge" title="${this.esc(p.value)}">${this.esc(p.value || '—')}</span>`,
    },
    {
      field: 'title',
      headerName: 'TITLE & TYPE',
      flex: 1,
      minWidth: 220,
      maxWidth: 380,
      cellRenderer: (p: any) => {
        const typeKey = (p.data?.taskType || 'TASK').toUpperCase();
        const typeLabel = this.esc(p.data?.taskType || 'Task');
        let typeBadgeClass = 'type-improvement';
        if (typeKey.includes('BUG')) typeBadgeClass = 'type-bug';
        else if (typeKey.includes('FEATURE')) typeBadgeClass = 'type-feature';
        else if (typeKey.includes('QUESTION') || typeKey.includes('CALL')) typeBadgeClass = 'type-question';
        else if (typeKey.includes('ATTENDANCE')) typeBadgeClass = 'type-attendance';

        const blockers = p.data?.blockedBy?.length
          ? `<span class="type-pill type-bug" style="margin-left:4px;" title="Blocked by ${this.esc(p.data.blockedBy.map((b: any) => b.refKey).join(', '))}">BLOCKED BY ${p.data.blockedBy.length}</span>`
          : '';

        // §PB8. A task waiting on somebody is not work yet, and one that came
        // back needs its reason where the manager already is — not behind a
        // click on a board they may not have open.
        const state = p.data?.approvalState;
        let approval = '';
        if (state === 'PENDING_TECHNICAL' || state === 'PENDING_ADMIN') {
          const who = state === 'PENDING_TECHNICAL' ? 'technical' : 'admin';
          approval = `<span class="type-pill type-awaiting" title="This task is locked until it is approved">AWAITING ${who.toUpperCase()} APPROVAL</span>`;
        } else if (state === 'REJECTED') {
          const why = p.data?.approvalRejectionReason
            ? ` title="${this.esc(p.data.approvalRejectionReason)}"`
            : '';
          approval = `<span class="type-pill type-rejected"${why}>NEEDS CHANGES</span>`;
        }

        return `
          <div class="cell-ticket-title-wrapper">
            <div class="cell-title-text" title="${this.esc(p.value || '')}">${this.esc(p.value || '')}</div>
            ${this.parentLinkHtml(p.data)}
            <div class="cell-meta-row">
              <span class="type-pill ${typeBadgeClass}">${typeLabel}</span>
              ${approval}
              ${blockers}
            </div>
          </div>
        `;
      },
    },
    {
      field: 'assignee',
      headerName: 'ASSIGNEE',
      width: 155,
      minWidth: 155,
      sortable: false,
      cellRenderer: (p: any) => {
        const assignees: any[] = p.data?.assignees || [];
        if (!assignees.length) {
          return `<div class="user-cell unassigned"><span class="avatar-circle neutral">?</span><span class="user-name-text">Unassigned</span></div>`;
        }
        if (assignees.length === 1) {
          const a = assignees[0];
          const name = `${a.firstName || ''} ${a.lastName || ''}`.trim();
          const initials = ((a.firstName?.[0] || '') + (a.lastName?.[0] || '')).toUpperCase() || '?';
          const avatarHtml = a.avatarUrl
            ? `<img class="avatar-img" src="${this.esc(a.avatarUrl)}" alt="" onerror="this.style.display='none'; if(this.nextElementSibling) this.nextElementSibling.style.display='flex';" /><span class="avatar-circle" style="display:none;">${initials}</span>`
            : `<span class="avatar-circle">${initials}</span>`;
          return `
            <div class="user-cell" title="${this.esc(name)}">
              ${avatarHtml}
              <div class="user-info">
                <span class="user-name-text">${this.esc(name)}</span>
              </div>
            </div>
          `;
        }
        const visible = assignees.slice(0, 3);
        const extra = assignees.length - 3;
        const stack = visible.map((a, i) => {
          const ml = i === 0 ? '0' : '-8px';
          const initials = ((a.firstName?.[0] || '') + (a.lastName?.[0] || '')).toUpperCase() || '?';
          return a.avatarUrl
            ? `<img class="avatar-img" src="${this.esc(a.avatarUrl)}" style="margin-left:${ml};z-index:${3-i};" alt="" />`
            : `<span class="avatar-circle" style="margin-left:${ml};z-index:${3-i};">${initials}</span>`;
        }).join('');
        const extraTag = extra > 0 ? `<span class="avatar-circle neutral" style="margin-left:-6px;font-size:9px;">+${extra}</span>` : '';
        return `<div class="user-cell"><div style="display:flex;align-items:center;">${stack}${extraTag}</div></div>`;
      }
    },
    {
      field: 'source',
      headerName: 'SOURCE',
      width: 100,
      minWidth: 95,
      maxWidth: 115,
      cellRenderer: (p: any) => {
        const val = (p.value || 'GENERAL').toUpperCase();
        let cls = 'platform-web';
        let label = 'GENERAL';
        if (val === 'PROJECT') { cls = 'platform-web'; label = 'PROJECT'; }
        else if (val === 'PRE_SALES') { cls = 'platform-mobile'; label = 'PRE-SALES'; }
        else if (val === 'GENERAL') { cls = 'platform-both'; label = 'GENERAL'; }
        return `<span class="platform-tag ${cls}">${label}</span>`;
      },
    },
    {
      field: 'priority',
      headerName: 'PRIORITY',
      width: 110,
      minWidth: 110,
      cellRenderer: (p: any) => {
        const raw = String(p.value || 'LOW').toUpperCase();
        const dotColors: Record<string, string> = {
          CRITICAL: '#1373e5',
          HIGH: '#1373e5',
          MEDIUM: '#6b3fd6',
          LOW: '#94a3b8',
        };
        const dotColor = dotColors[raw] || '#94a3b8';
        const cls = `priority-${raw.toLowerCase()}`;
        return `<span class="priority-pill ${cls}"><span class="priority-dot" style="background-color: ${dotColor};"></span>${raw}</span>`;
      },
    },
    {
      field: 'status',
      headerName: 'STATUS',
      width: 150,
      minWidth: 140,
      cellRenderer: (p: any) => {
        const raw = String(p.value || 'TODO').toUpperCase();
        const statusMap: Record<string, { cls: string; label: string }> = {
          TODO:        { cls: 'status-open', label: 'To Do' },
          OPEN:        { cls: 'status-open', label: 'To Do' },
          IN_PROGRESS: { cls: 'status-in-progress', label: 'In Progress' },
          IN_REVIEW:   { cls: 'status-in-progress', label: 'In Review' },
          DONE:        { cls: 'status-resolved', label: 'Completed' },
          RESOLVED:    { cls: 'status-resolved', label: 'Completed' },
          CLOSED:      { cls: 'status-resolved', label: 'Completed' },
          ARCHIVED:    { cls: 'status-closed', label: 'Archived' },
        };
        const s = statusMap[raw] || { cls: 'status-open', label: raw.replace(/_/g, ' ') };
        // A pre-sales row moves through its own ladder via the ACTIONS column,
        // so its status stays a static badge. An issue row belongs to a board —
        // render it as a dropdown button that writes through the board's own
        // endpoint, so changing a status here is the same change as dropping
        // the card into the next column.
        if (p.data?.projectId == null) {
          return `<span class="status-pill ${s.cls}"><span class="status-indicator-dot"></span>${s.label}</span>`;
        }
        return `<button type="button" class="status-pill ${s.cls} status-menu-btn" data-act="board-status" title="Change status"><span class="status-indicator-dot"></span>${s.label}<svg class="status-menu-caret" viewBox="0 0 24 24" width="12" height="12" stroke="currentColor" fill="none" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="m6 9 6 6 6-6"/></svg></button>`;
      },
    },
    {
      field: 'dueDate',
      headerName: 'DEADLINE',
      width: 120,
      minWidth: 115,
      cellRenderer: (p: any) => {
        if (!p.value) return '<span style="color:#94a3b8;">—</span>';
        const d = new Date(p.value);
        const str = d.toLocaleDateString('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric' }).replace(/\//g, '-');
        if (p.data?.isOverdue && p.data?.status !== 'DONE' && p.data?.status !== 'CANCELLED') {
          return `<span style="color: #1373e5; font-weight: 700; font-size: 12px;">${str}</span>`;
        }
        return `<span style="color: #475569; font-size: 12.5px; font-weight: 500;">${str}</span>`;
      },
    },
    {
      headerName: 'ACTIONS',
      // Wide enough for a pre-sales row, which carries its status moves as
      // well as its trail — everything the deal page used to offer.
      width: 210,
      minWidth: 190,
      sortable: false,
      filter: false,
      pinned: 'right',
      cellRenderer: (p: any) => {
        const task: MyTask = p.data;
        if (task?.source !== 'PRE_SALES') {
          return `<button class="btn-grid-action" title="View details"><svg viewBox="0 0 24 24" width="12" height="12" stroke="currentColor" fill="none" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/></svg> <span>Details</span></button>`;
        }

        // Flags come from the server — see MyTaskDto.preSales. Rendering a
        // button the caller may not use only produces a 403 they cannot act on.
        const ps = task.preSales;
        const moves = ps?.canChangeStatus ? this.nextPreSalesStatuses(task) : [];
        const statusBtns = moves.map((st) =>
          `<button class="btn-grid-action ps-move ps-move-${st.toLowerCase().replace('_', '-')}" data-act="status" data-status="${st}" title="${this.esc(this.preSalesStatusHeading(st))}">${this.esc(this.preSalesStatusLabel(st))}</button>`,
        ).join('');

        const icon = (act: string, title: string, path: string, cls = '') =>
          `<button class="btn-grid-icon ${cls}" data-act="${act}" title="${this.esc(title)}"><svg viewBox="0 0 24 24" width="13" height="13" stroke="currentColor" fill="none" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${path}</svg></button>`;

        const history = icon('history', 'Status history', '<path d="M3 3v5h5"/><path d="M3.05 13A9 9 0 1 0 6 5.3L3 8"/><path d="M12 7v5l4 2"/>');
        const manage = ps?.canManage
          ? icon('edit', 'Edit task', '<path d="M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z"/>')
            + icon('delete', 'Delete task', '<path d="M3 6h18"/><path d="M8 6V4h8v2"/><path d="M19 6l-1 14H6L5 6"/>', 'danger')
          : '';

        return `<div class="ps-row-actions">${statusBtns}${history}${manage}</div>`;
      },
    }
  ];

  loadStarredAndRecent() {
    try {
      const recent = localStorage.getItem('recently_viewed_board_ids');
      if (recent) this.recentlyViewedIds.set(JSON.parse(recent));
    } catch (e) {}
  }

  isLoading = signal<boolean>(true);

  loadProjects() {
    this.isLoading.set(true);
    this.projectsService.getProjects(this.profileEmployeeId ? Number(this.profileEmployeeId) : undefined).subscribe({
      next: (res) => {
        this.projects.set(res);
        this.isLoading.set(false);
      },
      error: (err) => {
        console.error('Error loading projects', err);
        this.isLoading.set(false);
      }
    });
  }

  toggleStar(projectId: number, event?: Event) {
    if (event) event.stopPropagation();
    const empId = this.currentUser()?.employeeId;

    // Call the backend service
    this.projectsService.toggleProjectStar(projectId).subscribe({
      next: () => {
        // Optimistically update local project state or reload projects
        this.projects.update(list => list.map(p => {
          if (p.id === projectId) {
            const myMember = this.myMemberOf(p);
            const updatedMembers = myMember
              ? p.members.map((m: any) => m.employeeId === empId ? { ...m, isStarred: !myMember.isStarred } : m)
              : [...(p.members || []), { employeeId: empId, isStarred: true }];
            return { ...p, members: updatedMembers };
          }
          return p;
        }));
      },
      error: (err) => console.error('Failed to toggle star', err)
    });
  }

  isStarred(projectId: number): boolean {
    const p = this.projects().find(proj => proj.id === projectId);
    return !!this.myMemberOf(p)?.isStarred;
  }

  getGradient(color: string, index: number): string {
    if (color) {
      if (color.startsWith('linear-gradient')) return color;
      if (color.startsWith('http') || color.startsWith('url')) return `url(${color})`;
    }
    return this.gradients[index % this.gradients.length];
  }

  /** A project's health is intentionally more prominent than its chosen cover.
   *  Commercial and schedule risks win over the normal workflow colour. */
  projectCardHealth(project: any): { color: string; label: string; tip: string } {
    const status = String(project?.status || '').toUpperCase();
    const closed = ['COMPLETED', 'CLOSED', 'CANCELLED', 'ARCHIVED', 'FINISHED'].includes(status)
      || project?.workStatus === 'FINISHED';
    const deadlinePassed = !!project?.endDate && new Date(project.endDate).getTime() < new Date().setHours(0, 0, 0, 0);
    const overBudget = !!project?.canViewFinancials && Number(project?.budgetRemaining) < 0;

    if (!closed && (String(project?.priority || '').toUpperCase() === 'CRITICAL' || status === 'AT_RISK')) {
      return { color: 'critical', label: 'Critical', tip: 'Critical or at-risk project — needs immediate attention.' };
    }
    if (!closed && overBudget) {
      return { color: 'critical', label: 'Over budget', tip: 'Project spend has exceeded its approved budget.' };
    }
    if (!closed && deadlinePassed) {
      const signoff = project?.closureStatus === 'SIGNOFF_PENDING';
      return { color: 'critical', label: signoff ? 'Sign-off overdue' : 'Overdue', tip: signoff ? 'The project is awaiting sign-off after its deadline.' : 'The project deadline has passed.' };
    }
    if (status === 'ON_HOLD') return { color: 'on-hold', label: 'On hold', tip: 'Project is currently paused.' };
    if (status === 'DRAFT') return { color: 'draft', label: 'Draft', tip: 'Project setup is still in progress.' };
    if (status === 'ACTIVE' || status === 'IN_PROGRESS' || project?.closureStatus === 'WORK_PENDING') {
      return { color: 'in-progress', label: 'In progress', tip: 'Project work is currently in progress.' };
    }
    return { color: 'on-track', label: 'On track', tip: 'Project is operating normally.' };
  }

  projectCardBackground(project: any, index: number): string {
    const health = this.projectCardHealth(project).color;
    const colors: Record<string, string> = {
      critical: 'linear-gradient(135deg, #dc2626 0%, #991b1b 100%)',
      'on-hold': 'linear-gradient(135deg, #f59e0b 0%, #d97706 100%)',
      'in-progress': 'linear-gradient(135deg, #2563eb 0%, #0ea5e9 100%)',
      'on-track': 'linear-gradient(135deg, #16a34a 0%, #059669 100%)',
      draft: 'linear-gradient(135deg, #64748b 0%, #475569 100%)',
    };
    return colors[health] || this.getGradient(project?.color, index);
  }

  selectBg(bg: string) {
    this.selectedBg.set(bg);
  }

  // ─── Project locations (23 Oct 2026): states → cities → the project's sites ───
  projLocAll = signal<TaskLocation[]>([]);
  projLocCities = signal<ProjectCity[]>([]);
  projLocSites = signal<ProjectSite[]>([]);
  /**
   * The edit form is still fetching the project's saved locations. Save waits
   * for it: saving an empty list before they arrive would take them all off.
   */
  projLocLoading = signal(false);
  /** Loading the saved locations failed: Save leaves them untouched. */
  private projLocFailed = false;
  private loadProjectLocationForm(projectId: number | null) {
    this.projLocCities.set([]);
    this.projLocSites.set([]);
    this.projLocFailed = false;
    this.projLocLoading.set(!!projectId);
    this.taskLocationsApi.list(true).subscribe({ next: (l) => this.projLocAll.set(l || []), error: () => {} });
    if (projectId) {
      this.taskLocationsApi.projectLocations(projectId).subscribe({
        next: (p) => { this.projLocCities.set(p.cities); this.projLocSites.set(p.sites); this.projLocLoading.set(false); },
        error: () => { this.projLocFailed = true; this.projLocLoading.set(false); },
      });
    }
  }
  private projectLocationBody() {
    return {
      cities: this.projLocCities().map((c) => ({ state: c.state, city: c.city })),
      sites: this.projLocSites().map((s) => ({ id: s.id, name: s.name, state: s.state, city: s.city })),
    };
  }

  // ── Points 16/18 (30 Nov 2026): planned hours per person ──
  /** employeeId → { hours, split, months{ 'YYYY-MM': h } } */
  plan = signal<Record<number, { hours: number | null; split: boolean; months: Record<string, number | null> }>>({});
  planReason = '';
  planCheck = signal<any>(null);
  private planOriginal = '';
  private planTimer: any = null;
  planPeople(): number[] {
    const f = this.projectForm;
    return [...new Set([...(f.pmIds || []), ...(f.coordinatorIds || []), ...(f.architectIds || []), ...(f.leadEngineerIds || []), ...(f.memberIds || [])])];
  }
  planMonths(): string[] {
    const s = this.projectForm.startDate, e = this.projectForm.endDate;
    if (!s || !e || e < s) return [];
    const out: string[] = []; let [y, m] = s.slice(0, 7).split('-').map(Number); const [ey, em] = e.slice(0, 7).split('-').map(Number);
    while ((y < ey || (y === ey && m <= em)) && out.length < 36) { out.push(`${y}-${String(m).padStart(2, '0')}`); m++; if (m > 12) { m = 1; y++; } }
    return out;
  }
  monthLabel(k: string) { const [y, m] = k.split('-').map(Number); return new Date(Date.UTC(y, m - 1, 1)).toLocaleString('en-IN', { month: 'short', year: '2-digit', timeZone: 'UTC' }); }
  planRow(id: number) { return this.plan()[id] || { hours: null, split: false, months: {} }; }
  planRowHours(id: number): number {
    const r = this.planRow(id);
    return r.split ? Object.values(r.months).reduce((s: number, h) => s + (Number(h) || 0), 0) : Number(r.hours) || 0;
  }
  setPlanHours(id: number, v: any) { this.plan.update(p => ({ ...p, [id]: { ...this.planRow(id), hours: v === '' || v == null ? null : Number(v) } })); this.planChanged(); }
  setPlanMonth(id: number, k: string, v: any) { const r = this.planRow(id); this.plan.update(p => ({ ...p, [id]: { ...r, months: { ...r.months, [k]: v === '' || v == null ? null : Number(v) } } })); this.planChanged(); }
  togglePlanSplit(id: number) {
    const r = this.planRow(id); const months = this.planMonths();
    const split = !r.split;
    let m = r.months;
    if (split && months.length && !Object.keys(m).length && Number(r.hours) > 0) { const each = Math.round((Number(r.hours) / months.length) * 10) / 10; m = Object.fromEntries(months.map(k => [k, each])); }
    this.plan.update(p => ({ ...p, [id]: { ...r, split, months: m, hours: split ? r.hours : this.planRowHours(id) || r.hours } }));
    this.planChanged();
  }
  planRowsPayload() {
    return this.planPeople().map(id => {
      const r = this.planRow(id);
      const months = r.split ? Object.entries(r.months).filter(([k, h]) => Number(h) > 0 && this.planMonths().includes(k)).map(([month, h]) => ({ month, hours: Number(h) })) : null;
      return { employeeId: id, plannedHours: this.planRowHours(id), months: months && months.length ? months : null };
    }).filter(r => r.plannedHours > 0);
  }
  // ── 1 Dec 2026 (#11): planned hours look & quick fill ──
  phQuickHours: number | null = null;
  planRole(id: number): string {
    const f = this.projectForm;
    if ((f.pmIds || []).includes(id)) return 'Project manager';
    if ((f.coordinatorIds || []).includes(id)) return 'Coordinator';
    if ((f.architectIds || []).includes(id)) return 'Technical architect';
    if ((f.leadEngineerIds || []).includes(id)) return 'Lead engineer';
    return 'Support engineer';
  }
  phFillEach() { const h = Number(this.phQuickHours) || 0; if (h <= 0) return; this.plan.set(Object.fromEntries(this.planPeople().map(id => [id, { hours: h, split: false, months: {} }]))); this.planChanged(); }
  phSplitTotal() {
    const h = Number(this.phQuickHours) || 0; const ppl = this.planPeople(); if (h <= 0 || !ppl.length) return;
    const each = Math.floor((h / ppl.length) * 10) / 10; const rest = Math.round((h - each * ppl.length) * 10) / 10;
    this.plan.set(Object.fromEntries(ppl.map((id, i) => [id, { hours: i === 0 ? Math.round((each + rest) * 10) / 10 : each, split: false, months: {} }]))); this.planChanged();
  }
  phClear() { this.plan.set({}); this.phQuickHours = null; this.planChanged(); }
  phShare(id: number): number { const b = Number(this.planCheck()?.budget) || 0; const c = Number(this.planLine(id)?.cost) || 0; return b > 0 ? Math.min(100, (c / b) * 100) : 0; }
  phBudgetPct(): number { const b = Number(this.planCheck()?.budget) || 0; const c = Number(this.planCheck()?.totalCost) || 0; return b > 0 ? Math.min(100, (c / b) * 100) : 0; }
  phBudgetTone(): string { const b = Number(this.planCheck()?.budget) || 0; const c = Number(this.planCheck()?.totalCost) || 0; return !b ? '' : c > b ? 'is-over' : c / b >= 0.8 ? 'is-near' : 'is-ok'; }
  phWarnText(id: number): string { return this.planWarningsFor(id).map((w: any) => `${this.monthLabel(w.month)}: ${w.planned}h planned (incl. ${w.elsewhere}h elsewhere), ~${w.available}h available`).join('\n'); }

  planTotalHours() { return Math.round(this.planPeople().reduce((s, id) => s + this.planRowHours(id), 0) * 10) / 10; }
  planLine(id: number) { return (this.planCheck()?.lines || []).find((l: any) => l.employeeId === id); }
  planWarningsFor(id: number) { return (this.planCheck()?.warnings || []).filter((w: any) => w.employeeId === id); }
  planDirty() { return JSON.stringify(this.planRowsPayload()) !== this.planOriginal; }
  planChanged() {
    clearTimeout(this.planTimer);
    this.planTimer = setTimeout(() => {
      const rows = this.planRowsPayload();
      this.projectsService.checkAllocations({ projectId: this.editingProjectId() || undefined, startDate: this.projectForm.startDate || undefined, endDate: this.projectForm.endDate || undefined, budgetAmount: this.projectForm.budgetAmount || undefined, pmIds: this.projectForm.pmIds, rows })
        .subscribe({ next: r => this.planCheck.set(r), error: () => this.planCheck.set(null) });
    }, 400);
  }
  private resetPlan() { this.plan.set({}); this.planCheck.set(null); this.planReason = ''; this.planOriginal = JSON.stringify([]); }
  private loadPlanFor(projectId: number) {
    this.resetPlan();
    this.projectsService.getAllocations(projectId).subscribe({
      next: r => {
        const map: Record<number, any> = {};
        for (const row of r?.rows || []) if (row.planned) {
          const months = Array.isArray(row.months) ? Object.fromEntries(row.months.map((x: any) => [x.month, x.hours])) : {};
          map[row.employeeId] = { hours: row.plannedHours, split: Array.isArray(row.months) && row.months.length > 0, months };
        }
        this.plan.set(map);
        this.planOriginal = JSON.stringify(this.planRowsPayload());
        this.planChanged();
      },
      error: () => undefined,
    });
  }
  /** After the project is saved: store the plan (logged). */
  private async savePlan(projectId: number, initial: boolean) {
    if (!initial && !this.planDirty()) return;
    const rows = this.planRowsPayload();
    if (initial && !rows.length) return;
    try {
      await firstValueFrom(this.projectsService.saveAllocations(projectId, { rows, reason: this.planReason.trim() || undefined, initial }));
    } catch (err: any) {
      this.toast.error(`Project saved, but planned hours were not: ${err?.error?.message || 'try again from Edit'}`);
    }
  }

  openCreateModal() {
    this.resetPlan();
    this.loadProjectLocationForm(null);
    this.editingProjectId.set(null);
    this.projectForm = this.emptyProjectForm();
    this.stagedFiles.set([]);
    this.existingDocuments.set([]);
    this.cancelRename();
    this.selectedBg.set(this.colorBackgrounds[1]);
    this.isSubmitted.set(false);
    this.isCreateModalOpen.set(true);
  }

  openEditModal(project: any, event: Event) {
    if (event) event.stopPropagation();
    this.editingProjectId.set(project.id);
    this.loadProjectLocationForm(project.id);
    // Files staged during an earlier Create must not follow the user into an
    // Edit of a different project — they would look attached and then upload
    // themselves to the wrong board.
    this.stagedFiles.set([]);
    this.cancelRename();
    this.loadExistingDocuments(project.id);
    this.loadPlanFor(project.id);
    this.editKey = project.key || '';
    this.originalKey = project.key || '';
    this.projectForm = {
      ...this.emptyProjectForm(),
      name: project.name,
      description: project.description || '',
      startDate: project.startDate ? project.startDate.split('T')[0] : '',
      endDate: project.endDate ? project.endDate.split('T')[0] : '',
      billingType: project.billingType || 'NON_BILLABLE',
      summary: project.summary || '',
      budgetAmount: project.budgetAmount,
      hourlyRate: project.hourlyRate,
      clientId: project.clientId,
      leadContactId: project.leadContactId ?? project.leadContact?.id ?? null,
      pmIds: project.members?.filter((m: any) => m.role === 'PROJECT_MANAGER').map((m: any) => m.employeeId) || [],
      coordinatorIds: project.members?.filter((m: any) => m.role === 'PROJECT_COORDINATOR').map((m: any) => m.employeeId) || [],
      architectIds: project.members?.filter((m: any) => m.role === 'TECHNICAL_ARCHITECT').map((m: any) => m.employeeId) || [],
      leadEngineerIds: project.members?.filter((m: any) => m.role === 'LEAD_ENGINEER').map((m: any) => m.employeeId) || [],
      memberIds: project.members?.filter((m: any) => m.role === 'MEMBER').map((m: any) => m.employeeId) || [],
      address: project.address || '',
      onsiteRepresentation: project.onsiteRepresentation || '',
      category: project.category || '',
      priority: project.priority || 'MEDIUM',
      departmentId: project.department?.id ?? project.departmentId ?? null,
      workStatus: project.workStatus || 'ACTIVE',
      currency: project.currency || 'INR',
      budgetNotes: project.budgetNotes || '',
      estimatedHours: project.estimatedHours ?? null,
      allowManualTimeLogging: project.allowManualTimeLogging !== false
    };
    
    // Set the selected background (match it or use gradient as fallback)
    let color = project.color;
    if (color && color.startsWith('url(')) {
      color = color.substring(4, color.length - 1); // remove url()
    }
    this.selectedBg.set(color || this.colorBackgrounds[1]);
    
    this.isSubmitted.set(false);
    this.isCreateModalOpen.set(true);
  }

  private todayString(): string {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  }

  openDuplicateModal(project: any, event?: Event) {
    if (event) event.stopPropagation();
    const base = project.name || 'Project';
    this.duplicateModalProject.set(project);
    // The duplicate modal mirrors the Add New Board form. Every editable
    // field is pre-filled from the source project (so department, category,
    // dates, team, budget and tracking settings are all "copied") but can be
    // changed before the project is created.
    this.projectForm = {
      ...this.emptyProjectForm(),
      name: `${base} - Copy`,
      description: project.description || '',
      startDate: project.startDate ? project.startDate.split('T')[0] : '',
      endDate: project.endDate ? project.endDate.split('T')[0] : '',
      billingType: project.billingType || 'NON_BILLABLE',
      summary: project.summary || '',
      budgetAmount: project.budgetAmount,
      hourlyRate: project.hourlyRate,
      clientId: project.clientId,
      leadContactId: project.leadContactId ?? project.leadContact?.id ?? null,
      pmIds: project.members
        ?.filter((m: any) => m.role === 'PROJECT_MANAGER' || m.role === 'ADMIN')
        .map((m: any) => m.employeeId) || [],
      memberIds: project.members
        ?.filter((m: any) => m.role === 'MEMBER')
        .map((m: any) => m.employeeId) || [],
      address: project.address || '',
      category: project.category || '',
      priority: project.priority || 'MEDIUM',
      departmentId: project.department?.id ?? project.departmentId ?? null,
      // A blueprint starts fresh: the field stays editable, but the default is
      // the app's active lifecycle state rather than the source's own status.
      workStatus: 'ACTIVE',
      currency: project.currency || 'INR',
      budgetNotes: project.budgetNotes || '',
      estimatedHours: project.estimatedHours ?? null,
      allowManualTimeLogging: project.allowManualTimeLogging !== false
    };

    let color = project.color;
    if (color && color.startsWith('url(')) {
      color = color.substring(4, color.length - 1);
    }
    this.selectedBg.set(color || this.colorBackgrounds[1]);

    this.closeAllModalDropdowns();
    this.clientSearchQuery.set('');
    this.categorySearchQuery.set('');
    this.departmentSearchQuery.set('');
    this.pmSearchQuery.set('');
    this.architectSearchQuery.set('');
    this.memberSearchQuery.set('');

    this.duplicateCopy.set({
      summary: true,
      boards: true,
      members: true,
      milestones: true,
      tasks: true,
      taskAssignments: true,
      taskDependencies: true,
      labels: true,
      attachments: true,
      evidence: true,
      comments: false,
      activity: false,
      timeLogs: false,
      clientVisits: false,
      tickets: false,
      discussions: false,
      budgetRequests: false,
    });
    this.duplicateSubmitting.set(false);
    this.isSubmitted.set(false);
  }

  closeDuplicateModal() {
    this.duplicateModalProject.set(null);
    this.closeAllModalDropdowns();
  }

  duplicateProject() {
    const project = this.duplicateModalProject();
    if (!project) return;

    const name = this.projectForm.name.trim();
    if (!name) {
      this.toast.error('Board title is required');
      return;
    }
    if (this.isDateRangeInvalid()) {
      this.toast.error('Deadline must be equal to or after Start Date');
      return;
    }
    const missing = this.missingRequiredFields();
    if (missing.length) {
      this.toast.error(`${missing.join(', ')} ${missing.length === 1 ? 'is' : 'are'} required`);
      this.focusFirstInvalidField();
      return;
    }
    if (this.editingProjectId() && this.planDirty() && this.planOriginal !== '[]' && !this.planReason.trim()) {
      this.toast.error('Say why the planned hours are changing');
      return;
    }

    // Date fields drive the ledger: unchanged start/end keep the content
    // dates, clearing both blanks them, and a moved start shifts issues and
    // milestones by the same offset as the project start.
    const srcStart = project.startDate ? project.startDate.split('T')[0] : '';
    const newStart = (this.projectForm.startDate || '').trim();
    const newEnd = (this.projectForm.endDate || '').trim();
    let dateMode: 'KEEP' | 'SHIFT' | 'RESET' = 'KEEP';
    if (!newStart && !newEnd) {
      dateMode = 'RESET';
    } else if (newStart && srcStart && newStart !== srcStart) {
      dateMode = 'SHIFT';
    }

    const bgValue = this.selectedBg().startsWith('http')
      ? `url(${this.selectedBg()})`
      : this.selectedBg();

    this.duplicateSubmitting.set(true);
    const payload = {
      name,
      dateMode,
      startDate: this.projectForm.startDate || null,
      endDate: this.projectForm.endDate || null,
      pmIds: this.projectForm.pmIds,
      coordinatorIds: this.projectForm.coordinatorIds,
      architectIds: this.projectForm.architectIds,
      leadEngineerIds: this.projectForm.leadEngineerIds,
      memberIds: this.projectForm.memberIds,
      overrides: {
        summary: this.projectForm.summary || null,
        color: bgValue,
        address: this.projectForm.address || null,
        onsiteRepresentation: this.projectForm.onsiteRepresentation || null,
        billingType: this.projectForm.billingType,
        budgetAmount: this.projectForm.budgetAmount || null,
        hourlyRate: this.projectForm.hourlyRate || null,
        leadContactId: this.projectForm.leadContactId || null,
        category: this.projectForm.category || null,
        priority: this.projectForm.priority,
        departmentId: this.projectForm.departmentId || null,
        workStatus: this.projectForm.workStatus,
        currency: this.projectForm.currency,
        budgetNotes: this.projectForm.budgetNotes || null,
        estimatedHours: this.projectForm.estimatedHours || null,
        allowManualTimeLogging: this.projectForm.allowManualTimeLogging,
      },
      copy: {
        ...this.duplicateCopy(),
        // One "Attachments" checkbox: it covers the project-level documents,
        // while "Evidence" (below) covers the files attached to tasks.
        projectFiles: this.duplicateCopy()['attachments'],
        taskFiles: this.duplicateCopy()['evidence'],
      },
    };
    this.projectsService.duplicateProject(project.id, payload).subscribe({
      next: (res: any) => {
        this.duplicateSubmitting.set(false);
        this.closeDuplicateModal();
        this.toast.success(`Project "${res?.name || name}" duplicated`);
        this.loadProjects();
      },
      error: (err: any) => {
        this.duplicateSubmitting.set(false);
        this.toast.error(err?.error?.message || 'Failed to duplicate project');
      },
    });
  }

  closeCreateModal() {
    this.isCreateModalOpen.set(false);
    if (this.editOnlyProjectId) {
      this.editClosed.emit(this.editSaved);
      this.editSaved = false;
    }
    this.closeAllModalDropdowns();
    this.pmSearchQuery.set('');
    this.architectSearchQuery.set('');
    this.clientSearchQuery.set('');
    this.categorySearchQuery.set('');
    this.departmentSearchQuery.set('');
  }

  saveProject() {
    this.isSubmitted.set(true);
    if (!this.projectForm.name.trim()) return;

    if (this.isDateRangeInvalid()) {
      this.toast.error('Deadline must be equal to or after Start Date');
      return;
    }

    // Applies to edits as well as new projects. The server still only
    // enforces this on create, so an import or API caller is not blocked by
    // a rule that arrived after the data did — but a person going through
    // this form is expected to complete it.
    const missing = this.missingRequiredFields();
    if (missing.length) {
      this.toast.error(`${missing.join(', ')} ${missing.length === 1 ? 'is' : 'are'} required`);
      this.focusFirstInvalidField();
      return;
    }

    const bgValue = this.selectedBg().startsWith('http') 
      ? `url(${this.selectedBg()})` 
      : this.selectedBg();

    const payload = {
      name: this.projectForm.name.trim(),
      description: this.projectForm.description,
      summary: this.projectForm.summary || null,
      color: bgValue,
      startDate: this.projectForm.startDate || null,
      endDate: this.projectForm.endDate || null,
      billingType: this.projectForm.billingType,
      budgetAmount: this.projectForm.budgetAmount || null,
      hourlyRate: this.projectForm.hourlyRate || null,
      // The server turns this into clientId, reusing an existing client of the
      // same name. clientId is deliberately not sent: two sources for one
      // field is how they drift apart.
      leadContactId: this.projectForm.leadContactId || null,
      pmIds: this.projectForm.pmIds,
      memberIds: this.projectForm.memberIds,
      address: this.projectForm.address || null,
      onsiteRepresentation: this.projectForm.onsiteRepresentation || null,
      category: this.projectForm.category || null,
      priority: this.projectForm.priority,
      departmentId: this.projectForm.departmentId || null,
      workStatus: this.projectForm.workStatus,
      currency: this.projectForm.currency,
      budgetNotes: this.projectForm.budgetNotes || null,
      estimatedHours: this.projectForm.estimatedHours || null,
      allowManualTimeLogging: this.projectForm.allowManualTimeLogging
    };

    if (this.editingProjectId()) {
      this.saveEdit(payload);
    } else {
      this.createFromForm(payload);
    }
  }

  /**
   * An edit. A changed project code goes first, on its own endpoint: it renames
   * every task ID too, so it is confirmed with the count and done before the
   * rest of the form is saved.
   */
  private async saveEdit(payload: any) {
    const id = this.editingProjectId()!;
    const newKey = (this.editKey || '').trim().toUpperCase();
    if (this.isSuperAdmin && newKey && newKey !== this.originalKey) {
      try {
        const preview = await firstValueFrom(this.projectsService.previewKeyChange(id, newKey));
        if (!preview.ok) { this.toast.error(preview.problem || 'That code cannot be used'); return; }
        const ok = await this.dialog.confirm(
          `Change the project code from ${preview.oldKey} to ${preview.newKey}? ` +
          `${preview.taskCount} task ID${preview.taskCount === 1 ? '' : 's'} will be renumbered too ` +
          `(e.g. ${preview.oldKey}-1 → ${preview.newKey}-1). Old task IDs written in comments, exports or messages will no longer match.`,
          'Change project code', 'Change code', 'Cancel');
        if (!ok) return;
        const res = await firstValueFrom(this.projectsService.changeProjectKey(id, newKey));
        this.originalKey = res.newKey;
        this.toast.success(`Project code changed · ${res.tasksRenamed} task IDs renumbered`);
      } catch (err: any) {
        this.toast.error(err?.error?.message || 'Could not change the project code');
        return;
      }
    }
    // Locations first: a city with open tasks cannot be removed, and the
    // rest of the form should not save while that is unresolved.
    if (this.projLocLoading()) {
      this.toast.error('Project locations are still loading. Try again in a moment.');
      return;
    }
    if (!this.projLocFailed) {
      try {
        await firstValueFrom(this.taskLocationsApi.saveProjectLocations(id, this.projectLocationBody()));
      } catch (err: any) {
        this.toast.error(err?.error?.message || 'Could not save the project locations');
        return;
      }
    }
    this.projectsService.updateProject(id, payload).subscribe({
        next: async () => {
          await this.savePlan(id, false);
          // Files staged while editing were previously dropped on the floor —
          // only the create path uploaded them.
          this.uploadStagedFiles(this.editingProjectId()!, () => {
            if (this.editOnlyProjectId) {
              this.editSaved = true;
              this.toast.success('Project updated');
            } else {
              this.loadProjects();
            }
            this.closeCreateModal();
          });
        },
        error: (err) => this.toast.error(err?.error?.message || 'Error updating project')
      });
  }

  /** 12 Dec 2026: Resource Estimate → New project. */
  private estimateIdForCreate: number | null = null;
  private openCreateFromEstimate(estimateId: number) {
    this.projectsService.getEstimate(estimateId).subscribe({
      next: (est) => {
        this.openCreateModal();
        this.estimateIdForCreate = est.id;
        const rows: any[] = Array.isArray(est.rows) ? est.rows : [];
        const ids = (role: string) => rows.filter(r => r.role === role).map(r => Number(r.employeeId));
        const totalHours = rows.reduce((s, r) => s + (Number(r.plannedHours) || 0), 0);
        this.projectForm = {
          ...this.projectForm,
          name: est.name || '',
          startDate: est.startDate ? String(est.startDate).slice(0, 10) : '',
          endDate: est.endDate ? String(est.endDate).slice(0, 10) : '',
          budgetAmount: Number(est.budgetAmount) || Number(est.totalCost) || null,
          estimatedHours: totalHours ? Math.round(totalHours * 10) / 10 : null,
          pmIds: ids('PROJECT_MANAGER'),
          coordinatorIds: ids('COORDINATOR'),
          architectIds: ids('TECHNICAL_ARCHITECT'),
          leadEngineerIds: ids('LEAD_ENGINEER'),
          memberIds: ids('SUPPORT_ENGINEER'),
        };
        this.plan.set(Object.fromEntries(rows.map(r => {
          const months = Array.isArray(r.months) ? Object.fromEntries(r.months.map((x: any) => [x.month, x.hours])) : {};
          return [Number(r.employeeId), { hours: Number(r.plannedHours) || 0, split: Array.isArray(r.months) && r.months.length > 0, months }];
        })));
        this.planChanged();
        this.toast.info(`Filled from Resource Estimate "${est.name}". Add the client and anything else, then create.`);
      },
      error: (e) => this.toast.error(e?.error?.message || 'Could not open the estimate'),
    });
  }

  private createFromForm(payload: any) {
      this.projectsService.createProject(payload).subscribe({
        next: async (res) => {
          await this.savePlan(res.id, true);
          if (this.estimateIdForCreate) {
            const eid = this.estimateIdForCreate; this.estimateIdForCreate = null;
            try { await firstValueFrom(this.projectsService.linkEstimate(eid, res.id)); }
            catch (err: any) { this.toast.error(`Project created, but the estimate was not linked: ${err?.error?.message || 'try again'}`); }
          }
          this.loadProjects();
          if (this.projLocCities().length) {
            try {
              await firstValueFrom(this.taskLocationsApi.saveProjectLocations(res.id, this.projectLocationBody()));
            } catch (err: any) {
              this.toast.error(`Project created, but its locations were not saved: ${err?.error?.message || 'please add them from Edit'}`);
            }
          }
          // Files first, then navigate — landing on the board while uploads
          // are still in flight would show an Attachments tab that is missing
          // what the user just added.
          this.uploadStagedFiles(res.id, () => {
            this.closeCreateModal();
            this.goToProject(res.id);
          });
        },
        error: (err) => this.toast.error(err?.error?.message || 'Error creating project')
      });
  }

  archiveBoard(project: any, force: boolean, event: Event) {
    event.stopPropagation();
    if (force) {
      this.isArchiving = true;
    }
    this.projectsService.archiveProject(project.id, force).subscribe({
      next: () => {
        this.isArchiving = false;
        this.loadProjects();
        this.loadArchivedProjects();
        this.closeArchiveModal();
        this.toast.success(`Board archived`);
      },
      error: (err) => {
        this.isArchiving = false;
        if (err.status === 409) {
          this.pendingArchiveProjectId = project.id;
          this.pendingArchiveProject = project;
          this.archiveWarningMessage = err.error?.message || 'There are active tasks remaining in this board.';
          this.showArchiveWarningModal = true;
        } else {
          console.error('Failed to archive board', err);
          this.toast.error(err?.error?.message || 'Failed to archive board');
        }
      }
    });
  }

  loadArchivedProjects() {
    this.projectsService.getArchivedProjects().subscribe({
      next: (res) => {
        this.archivedProjects.set(res);
      },
      error: () => console.error('Failed to load archived projects')
    });
  }

  unarchiveBoard(project: any, event: Event) {
    event.stopPropagation();
    this.projectsService.unarchiveProject(project.id).subscribe({
      next: () => {
        this.loadProjects();
        this.loadArchivedProjects();
      },
      error: () => console.error('Failed to unarchive board')
    });
  }

  closeArchiveModal() {
    this.showArchiveWarningModal = false;
    this.pendingArchiveProjectId = null;
    this.pendingArchiveProject = null;
    this.archiveWarningMessage = '';
    this.isArchiving = false;
  }

  confirmArchiveBoard() {
    if (this.pendingArchiveProjectId) {
      const target = this.pendingArchiveProject || { id: this.pendingArchiveProjectId };
      this.archiveBoard(target, true, new Event('click'));
    }
  }

  goToProject(id: number) {
    // Record in recently viewed
    let recent = [id, ...this.recentlyViewedIds().filter(i => i !== id)].slice(0, 6);
    this.recentlyViewedIds.set(recent);
    localStorage.setItem('recently_viewed_board_ids', JSON.stringify(recent));

    this.router.navigate(['/projects', id]);
  }

  onCardAuxClick(event: MouseEvent, id: number) {
    if (event.button === 1) { // Middle click (scroll wheel)
      event.preventDefault();
      let recent = [id, ...this.recentlyViewedIds().filter(i => i !== id)].slice(0, 6);
      this.recentlyViewedIds.set(recent);
      localStorage.setItem('recently_viewed_board_ids', JSON.stringify(recent));
      window.open(`/projects/${id}`, '_blank');
    }
  }
}
