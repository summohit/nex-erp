import { Component, HostListener, computed, inject, signal } from '@angular/core';
import { AuthService } from '../../services/auth.service';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { HotToastService } from '@ngneat/hot-toast';
import { AgGridAngular } from 'ag-grid-angular';
import { AllCommunityModule, ColDef, ICellRendererParams, ModuleRegistry } from 'ag-grid-community';
import {
  LucideCircleCheck, LucideCircleX, LucideClock, LucideHourglass, LucideListTodo, LucidePlay, LucidePlus, LucideSearch, LucideTicket, LucideX,
} from '@lucide/angular';
import { PageHeaderComponent } from '../../shared/components/page-header/page-header';
import { SearchableSelectComponent, SearchableSelectOption } from '../../shared/components/searchable-select/searchable-select.component';
import { DatePresetFilterComponent, DatePreset, DateRange } from '../../shared/components/date-preset-filter/date-preset-filter';
import { ProjectTicketsService, ProjectTicket, ProjectTicketStatus } from '../../services/project-tickets';
import { ProjectsService } from '../../services/projects';
import { TicketsTabComponent } from '../tickets/tickets-tab';

ModuleRegistry.registerModules([AllCommunityModule]);

type Group = 'REQUESTED' | 'APPROVED' | 'IN_PROGRESS' | 'DONE' | 'CLOSED';

/**
 * Delivery → Tickets (14 Dec 2026): every project ticket in one place, laid out
 * like the Tasks page. The card and form are the project tab's own
 * (<app-tickets-tab> in its embedded modes), so actions behave identically.
 */
@Component({
  selector: 'app-tickets-page',
  standalone: true,
  imports: [
    CommonModule, FormsModule, AgGridAngular, PageHeaderComponent, SearchableSelectComponent, DatePresetFilterComponent, TicketsTabComponent,
    LucideCircleCheck, LucideCircleX, LucideClock, LucideHourglass, LucideListTodo, LucidePlay, LucidePlus, LucideSearch, LucideTicket, LucideX,
  ],
  templateUrl: './tickets-page.html',
  styleUrls: ['./tickets-page.css'],
})
export class TicketsPageComponent {
  private api = inject(ProjectTicketsService);
  private projectsApi = inject(ProjectsService);
  private toast = inject(HotToastService);
  private auth = inject(AuthService);

  tickets = signal<ProjectTicket[]>([]);
  managed = signal<number[]>([]);
  isAdmin = signal(false);
  loading = signal(true);
  view = signal<'board' | 'table'>((localStorage.getItem('tickets_view') as any) === 'board' ? 'board' : 'table');

  // Filters
  search = signal('');
  project = signal<number | null>(null);
  status = signal<string | null>(null);
  priority = signal<string | null>(null);
  raisedBy = signal<number | null>(null);
  assignee = signal<number | null>(null);
  dateField = signal<'all' | 'created' | 'due'>('created');
  datePreset = signal<DatePreset>('ALL');
  dateRange = signal<DateRange>(null);
  group = signal<Group | ''>('');

  // Pop-ups
  open = signal<ProjectTicket | null>(null);
  raising = signal(false);
  raiseProject = signal<number | null>(null);
  raiseStarted = signal(false);
  projects = signal<{ id: number; name: string; key: string }[]>([]);

  readonly STATUS_LABEL: Record<ProjectTicketStatus, string> = {
    REQUESTED: 'Awaiting approval', APPROVED: 'To do', IN_PROGRESS: 'In progress', COMPLETED: 'Done',
    CONVERTED: 'Turned into task', REJECTED: 'Rejected', CANCELLED: 'Withdrawn',
  };
  readonly GROUPS: { id: Group; label: string; tone: string; statuses: ProjectTicketStatus[] }[] = [
    { id: 'REQUESTED', label: 'Awaiting approval', tone: 'amber', statuses: ['REQUESTED'] },
    { id: 'APPROVED', label: 'To do', tone: 'blue', statuses: ['APPROVED'] },
    { id: 'IN_PROGRESS', label: 'In progress', tone: 'purple', statuses: ['IN_PROGRESS'] },
    { id: 'DONE', label: 'Done / turned into task', tone: 'emerald', statuses: ['COMPLETED', 'CONVERTED'] },
    { id: 'CLOSED', label: 'Rejected / withdrawn', tone: 'slate', statuses: ['REJECTED', 'CANCELLED'] },
  ];
  readonly statusOptions: SearchableSelectOption[] = (Object.keys(this.STATUS_LABEL) as ProjectTicketStatus[]).map((s) => ({ id: s, name: this.STATUS_LABEL[s] }));
  readonly priorityOptions: SearchableSelectOption[] = ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW'].map((p) => ({ id: p, name: p[0] + p.slice(1).toLowerCase() }));

  canRaise = computed(() => this.isAdmin() || this.managed().length > 0);

  projectOptions = computed<SearchableSelectOption[]>(() => {
    const m = new Map<number, SearchableSelectOption>();
    for (const t of this.tickets()) if (t.project) m.set(t.project.id, { id: t.project.id, name: t.project.name, subtitle: t.project.key });
    return [...m.values()].sort((a, b) => a.name.localeCompare(b.name));
  });
  private people(pick: (t: ProjectTicket) => any) {
    const m = new Map<number, SearchableSelectOption>();
    for (const t of this.tickets()) {
      const p = pick(t);
      if (p) m.set(p.id, { id: p.id, name: this.name(p), avatarUrl: p.avatarUrl || undefined, avatarText: this.initials(p), avatarColor: this.color(p) });
    }
    return [...m.values()].sort((a, b) => a.name.localeCompare(b.name));
  }
  raisedByOptions = computed(() => this.people((t) => t.raisedBy));
  assigneeOptions = computed(() => this.people((t) => t.proposedAssignee));
  raiseOptions = computed<SearchableSelectOption[]>(() =>
    this.projects().filter((p) => this.isAdmin() || this.managed().includes(p.id)).map((p) => ({ id: p.id, name: p.name, subtitle: p.key })));

  /** Everything but the status-group card — the cards count within these. */
  private base = computed(() => {
    const q = this.search().trim().toLowerCase();
    const pr = this.project(), st = this.status(), pri = this.priority(), rb = this.raisedBy(), as = this.assignee();
    const range = this.dateRange(), field = this.dateField();
    return this.tickets().filter((t) => {
      if (q && !`${t.ticketNumber} ${t.title} ${t.project?.name || ''} ${t.project?.key || ''}`.toLowerCase().includes(q)) return false;
      if (pr && t.project?.id !== pr) return false;
      if (st && t.status !== st) return false;
      if (pri && t.priority !== pri) return false;
      if (rb && t.raisedBy?.id !== rb) return false;
      if (as && t.proposedAssignee?.id !== as) return false;
      if (range) {
        const inRange = (raw: any) => { if (!raw) return false; const d = new Date(raw); return d >= range.from && d <= range.to; };
        const ok = field === 'all'
          ? inRange(t.createdAt) || inRange(t.dueDate) || inRange((t as any).startDate) || inRange((t as any).completedAt)
          : inRange(field === 'due' ? t.dueDate : t.createdAt);
        if (!ok) return false;
      }
      return true;
    });
  });
  shown = computed(() => {
    const g = this.GROUPS.find((x) => x.id === this.group());
    return g ? this.base().filter((t) => g.statuses.includes(t.status)) : this.base();
  });
  count = (g: { statuses: ProjectTicketStatus[] }) => this.base().filter((t) => g.statuses.includes(t.status)).length;
  boardColumn = (g: { statuses: ProjectTicketStatus[] }) => this.shown().filter((t) => g.statuses.includes(t.status));
  hasFilters = computed(() => !!(this.search() || this.project() || this.status() || this.priority() || this.raisedBy() || this.assignee() || this.dateRange() || this.group()));

  readonly defaultColDef: ColDef = {
    sortable: true,
    filter: true,
    resizable: true,
  };
  readonly colDefs: ColDef<ProjectTicket>[] = [
    {
      headerName: 'Ticket',
      field: 'ticketNumber',
      minWidth: 92,
      maxWidth: 112,
      flex: 0.78,
      cellRenderer: (p: ICellRendererParams<ProjectTicket>) => `<span class="tp-num">${this.esc(p.value)}</span>`,
    },
    {
      headerName: 'Title',
      field: 'title',
      minWidth: 210,
      flex: 2.35,
      cellRenderer: (p: ICellRendererParams<ProjectTicket>) =>
        `<div class="tp-title-wrap" title="${this.esc(p.value)}"><span class="tp-title-txt">${this.esc(p.value)}</span></div>`,
    },
    {
      headerName: 'Project',
      minWidth: 155,
      flex: 1.5,
      valueGetter: (p) => p.data?.project?.name || '',
      cellRenderer: (p: ICellRendererParams<ProjectTicket>) =>
        `<a class="tp-two tp-proj-link" href="${this.projectUrl(p.data!)}" target="_blank" rel="noopener" title="${this.esc(p.data?.project?.name)} (${this.esc(p.data?.project?.key)}) — Open project in a new tab"><b class="tp-proj-name">${this.esc(p.data?.project?.name)}</b><small>${this.esc(p.data?.project?.key)}</small></a>`,
    },
    {
      headerName: 'Status',
      field: 'status',
      minWidth: 142,
      flex: 1.18,
      valueFormatter: (p) => this.STATUS_LABEL[p.value as ProjectTicketStatus],
      cellRenderer: (p: ICellRendererParams<ProjectTicket>) => this.statusPill(p.data!.status, this.canChangeStatus(p.data!)),
    },
    {
      headerName: 'Priority',
      field: 'priority',
      minWidth: 92,
      maxWidth: 112,
      flex: 0.78,
      cellRenderer: (p: ICellRendererParams<ProjectTicket>) =>
        `<span class="tp-pri is-${String(p.value).toLowerCase()}">${this.cap(p.value)}</span>`,
    },
    {
      headerName: 'Assignee',
      minWidth: 136,
      flex: 1.22,
      valueGetter: (p) => this.name(p.data?.proposedAssignee),
      cellRenderer: (p: ICellRendererParams<ProjectTicket>) => this.person(p.data?.proposedAssignee),
    },
    {
      headerName: 'Raised',
      field: 'createdAt',
      minWidth: 152,
      flex: 1.38,
      valueFormatter: (p) => `${this.name(p.data?.raisedBy)} · ${this.date(p.value)}`,
      cellRenderer: (p: ICellRendererParams<ProjectTicket>) => this.raisedCell(p.data),
    },
    {
      headerName: 'Due Date',
      field: 'dueDate',
      minWidth: 104,
      maxWidth: 126,
      flex: 0.9,
      valueFormatter: (p) => this.date(p.value),
      cellRenderer: (p: ICellRendererParams<ProjectTicket>) => this.dueCell(p.data),
    },
    {
      headerName: 'Est.',
      field: 'estimatedHours',
      minWidth: 64,
      maxWidth: 82,
      flex: 0.55,
      headerTooltip: 'Estimated hours',
      headerClass: 'tp-hdr-right',
      cellClass: 'tp-cell-right',
      cellRenderer: (p: ICellRendererParams<ProjectTicket>) =>
        p.value != null ? `<span class="tp-est-pill">${this.esc(p.value)}h</span>` : '<span class="tp-muted">—</span>',
    },
  ];

  constructor() { this.load(); }

  load() {
    this.api.listAll().subscribe({
      next: (r) => { this.tickets.set(r.tickets || []); this.managed.set(r.managedProjectIds || []); this.isAdmin.set(!!r.isAdmin); this.loading.set(false); this.refreshOpen(); },
      error: (e) => { this.loading.set(false); this.toast.error(e?.error?.message || 'Could not load tickets'); },
    });
  }
  /** Keep the open pop-up pointing at the fresh copy (status may have moved). */
  private refreshOpen() {
    const o = this.open();
    if (o) this.open.set(this.tickets().find((t) => t.id === o.id) || null);
  }

  setView(v: 'board' | 'table') { this.view.set(v); localStorage.setItem('tickets_view', v); }
  setGroup(g: Group) { this.group.set(this.group() === g ? '' : g); }
  clearFilters() {
    this.search.set(''); this.project.set(null); this.status.set(null); this.priority.set(null);
    this.raisedBy.set(null); this.assignee.set(null); this.datePreset.set('ALL'); this.dateRange.set(null); this.dateField.set('created'); this.group.set('');
  }

  openTicket(t?: ProjectTicket | null) { if (t) this.open.set(t); }
  /** A click on the project link opens the project (new tab), not the ticket. */
  onRow(e: any) {
    const target = e?.event?.target as HTMLElement | null;
    if (target?.closest?.('a')) return;
    const pill = target?.closest?.('[data-act="status"]') as HTMLElement | null;
    if (pill && e?.data) { this.openStatusMenu(e.data, pill); return; }
    this.openTicket(e?.data);
  }
  /** The project, opened on its Tickets tab. */
  projectUrl(t: ProjectTicket) { return t.project ? `/projects/${t.project.id}?tab=tickets` : '#'; }

  startRaise() {
    this.raising.set(true); this.raiseStarted.set(false);
    const mine = this.managed();
    this.raiseProject.set(!this.isAdmin() && mine.length === 1 ? mine[0] : null);
    if (!this.projects().length) {
      this.projectsApi.getProjects().subscribe({
        next: (list) => this.projects.set((list || []).filter((p: any) => !p.isSystem && p.status !== 'ARCHIVED').map((p: any) => ({ id: p.id, name: p.name, key: p.key })).sort((a, b) => a.name.localeCompare(b.name))),
        error: () => this.toast.error('Could not load projects'),
      });
    }
  }
  closeRaise() { this.raising.set(false); this.raiseStarted.set(false); this.raiseProject.set(null); }

  // ── display helpers ──
  name(p: any) { return p ? `${p.firstName || ''} ${p.lastName || ''}`.trim() : ''; }
  initials(p: any) { return p ? `${(p.firstName || '')[0] || ''}${(p.lastName || '')[0] || ''}`.toUpperCase() || '?' : '?'; }
  color(p: any) {
    const c = ['#2563eb', '#059669', '#d97706', '#7c3aed', '#db2777', '#0891b2', '#4f46e5', '#0d9488'];
    return c[[...this.name(p)].reduce((a, ch) => a + ch.charCodeAt(0), 0) % c.length];
  }
  date(v: string | null) { return v ? new Date(v).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : '—'; }
  cap(v: string) { return v ? v[0] + v.slice(1).toLowerCase() : ''; }
  overdue(t: ProjectTicket) { return !!t.dueDate && ['REQUESTED', 'APPROVED', 'IN_PROGRESS'].includes(t.status) && new Date(t.dueDate) < new Date(new Date().toDateString()); }
  tone(s: ProjectTicketStatus) { return this.GROUPS.find((g) => g.statuses.includes(s))?.tone || 'slate'; }
  private esc(v: any) { return String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!)); }
  private statusPill(s: ProjectTicketStatus, editable = false) {
    if (!editable) return `<span class="tp-status is-${this.tone(s)}"><i></i>${this.esc(this.STATUS_LABEL[s])}</span>`;
    return `<button type="button" class="tp-status tp-status-btn is-${this.tone(s)}" data-act="status" title="Change status"><i></i>${this.esc(this.STATUS_LABEL[s])}`
      + `<svg viewBox="0 0 24 24" width="12" height="12" stroke="currentColor" fill="none" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="m6 9 6 6 6-6"/></svg></button>`;
  }

  // ── 14 Dec 2026: "Change status" menu on the status pill, like the Tasks table ──
  readonly WORK_STATUSES: { value: ProjectTicketStatus; label: string; dot: string }[] = [
    { value: 'APPROVED', label: 'To do', dot: '#3b82f6' },
    { value: 'IN_PROGRESS', label: 'In progress', dot: '#8b5cf6' },
    { value: 'COMPLETED', label: 'Done', dot: '#10b981' },
  ];
  statusMenu = signal<{ t: ProjectTicket; x: number; y: number } | null>(null);
  /** Ticket whose "Mark as Done" proof pop-up is open. */
  doneFor = signal<ProjectTicket | null>(null);
  private myEmployeeId = computed(() => (this.auth.currentUser() as any)?.employee?.id ?? null);
  /** Same rule as the server: approved work, by an admin, the project's PM or the assignee. */
  canChangeStatus(t: ProjectTicket) {
    if (t.convertedIssue || !['APPROVED', 'IN_PROGRESS', 'COMPLETED'].includes(t.status)) return false;
    const me = this.myEmployeeId();
    return this.isAdmin() || (!!t.project && this.managed().includes(t.project.id)) || (!!me && t.proposedAssignee?.id === me);
  }
  private openStatusMenu(t: ProjectTicket, el: HTMLElement) {
    if (this.statusMenu()?.t.id === t.id) { this.statusMenu.set(null); return; }
    const r = el.getBoundingClientRect();
    const x = Math.min(r.left, window.innerWidth - 210);
    const y = r.bottom + 170 > window.innerHeight ? r.top - 166 : r.bottom + 6;
    setTimeout(() => this.statusMenu.set({ t, x, y })); // after this click reaches the document
  }
  pickStatus(status: ProjectTicketStatus) {
    const m = this.statusMenu();
    this.statusMenu.set(null);
    if (!m || status === m.t.status) return;
    if (status === 'COMPLETED') { this.doneFor.set(m.t); return; } // needs remark + proof
    this.api.work(m.t.id, { status }).subscribe({
      next: () => { this.toast.success(`${m.t.ticketNumber} updated.`); this.load(); },
      error: (e) => this.toast.error(e?.error?.message || 'Could not update that ticket.'),
    });
  }
  @HostListener('document:click') @HostListener('window:scroll') @HostListener('document:keydown.escape')
  closeStatusMenu() { if (this.statusMenu()) this.statusMenu.set(null); }
  private person(p: any) {
    if (!p) return '<span class="tp-muted">Unassigned</span>';
    const full = this.name(p);
    const pic = p.avatarUrl ? `<img class="tp-av" src="${this.esc(p.avatarUrl)}" alt="">` : `<span class="tp-av tp-av-ini" style="background:${this.color(p)}">${this.esc(this.initials(p))}</span>`;
    return `<span class="tp-person" title="${this.esc(full)}">${pic}<span>${this.esc(full)}</span></span>`;
  }
  private raisedCell(t?: ProjectTicket) {
    if (!t) return '<span class="tp-muted">—</span>';
    const p = t.raisedBy;
    const full = this.name(p) || 'Unknown';
    const dt = this.date(t.createdAt);
    const pic = p?.avatarUrl
      ? `<img class="tp-av" src="${this.esc(p.avatarUrl)}" alt="">`
      : `<span class="tp-av tp-av-ini" style="background:${this.color(p)}">${this.esc(this.initials(p))}</span>`;
    return `<span class="tp-person tp-person-stack" title="Raised by ${this.esc(full)} on ${this.esc(dt)}">${pic}<span class="tp-two"><b>${this.esc(full)}</b><small>${this.esc(dt)}</small></span></span>`;
  }
  private dueCell(t?: ProjectTicket) {
    if (!t?.dueDate) return '<span class="tp-muted">—</span>';
    const dt = this.esc(this.date(t.dueDate));
    return this.overdue(t)
      ? `<span class="tp-due-late" title="Overdue">${dt}</span>`
      : `<span class="tp-date-txt">${dt}</span>`;
  }
}
