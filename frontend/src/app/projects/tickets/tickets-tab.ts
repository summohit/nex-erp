import { Component, HostListener, inject, input, output, signal, computed, effect } from '@angular/core';
import { forkJoin } from 'rxjs';
import { CommonModule, NgTemplateOutlet } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { QuillModule } from 'ngx-quill';
import { HotToastService } from '@ngneat/hot-toast';
import {
  LucidePlus, LucideX, LucideCheck, LucideTicket, LucideClock, LucideUser,
  LucideCalendar, LucideAlertTriangle, LucideLoader2, LucidePencil, LucideArrowRight,
  LucideSearch, LucideChevronDown,
} from '@lucide/angular';
import {
  ProjectTicketsService, ProjectTicket, ProjectTicketStatus,
} from '../../services/project-tickets';
import { ProjectsService } from '../../services/projects';
import { SearchableSelectComponent, SearchableSelectOption } from '../../shared/components/searchable-select/searchable-select.component';
import { DatePresetFilterComponent, DatePreset, DateRange } from '../../shared/components/date-preset-filter/date-preset-filter';
import { AuthService } from '../../services/auth.service';

/**
 * Project tickets (§29, §30).
 *
 * Its own component rather than another block inside project-detail, which is
 * already four and a half thousand lines — the same call milestones made.
 *
 * ── What a ticket is ─────────────────────────────────────────────────────
 * A proposed task. A project manager can already create a task outright, so a
 * ticket is specifically for work that needs somebody else's yes first: scope
 * the client has asked for that grows the project. The approval is the whole
 * point, which is why the screen leads with status and who is waiting on whom.
 *
 * Once approved the ticket stops being something you act on and becomes the
 * record of why a task exists — so a converted ticket shows its task and
 * offers no buttons.
 */
@Component({
  selector: 'app-tickets-tab',
  standalone: true,
  imports: [
    CommonModule, FormsModule, QuillModule, NgTemplateOutlet, SearchableSelectComponent, DatePresetFilterComponent,
    LucidePlus, LucideX, LucideCheck, LucideTicket, LucideClock, LucideUser,
    LucideCalendar, LucideAlertTriangle, LucideLoader2, LucidePencil, LucideArrowRight,
    LucideSearch, LucideChevronDown,
  ],
  templateUrl: './tickets-tab.html',
  styleUrls: ['./tickets-tab.css'],
})
export class TicketsTabComponent {
  private api = inject(ProjectTicketsService);
  private projectsService = inject(ProjectsService);
  private auth = inject(AuthService);
  private toast = inject(HotToastService);

  projectId = input.required<number>();
  /** Delivery → Tickets (14 Dec 2026): show just this ticket's card, with its actions. */
  onlyTicketId = input<number | null>(null);
  /** Delivery → Tickets: open straight into "Raise a ticket"; `closed` fires when the form shuts. */
  startNew = input(false);
  /** Delivery → Tickets: open only the "Mark as Done" proof pop-up for onlyTicketId. */
  startDone = input(false);
  private startedDone = false;
  /** Something about the tickets changed (raised, edited, approved…). */
  changed = output<void>();
  closed = output<void>();
  /** Inside the Delivery → Tickets page rather than a project's tab. */
  embedded = computed(() => this.onlyTicketId() != null || this.startNew() || this.startDone());
  private startedNew = false;

  tickets = signal<ProjectTicket[]>([]);
  members = signal<any[]>([]);
  loading = signal(true);
  saving = signal(false);

  /** The ticket being edited, or 'new', or null when the form is closed. */
  editing = signal<number | 'new' | null>(null);
  statusFilter = signal<string>('ALL');
  /** Ids with a decision in flight, so a button cannot be pressed twice. */
  busy = signal<Set<number>>(new Set());

  /** Searchable assignee dropdown & validation state */
  assigneeDropdownOpen = signal(false);
  assigneeSearchQuery = signal('');
  submitted = signal(false);

  form = this.blankForm();

  private role = computed(() => this.auth.currentUser()?.role ?? 'EMPLOYEE');
  isAdmin = computed(() => ['SUPERADMIN', 'ADMIN'].includes(this.role()));

  readonly STATUSES: { value: string; label: string }[] = [
    { value: 'ALL', label: 'All' },
    { value: 'REQUESTED', label: 'Awaiting approval' },
    { value: 'APPROVED', label: 'To do' },
    { value: 'IN_PROGRESS', label: 'In progress' },
    { value: 'COMPLETED', label: 'Done' },
    { value: 'CONVERTED', label: 'Converted to task (old)' },
    { value: 'REJECTED', label: 'Rejected' },
    { value: 'CANCELLED', label: 'Cancelled' },
  ];

  readonly PRIORITIES = ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW'] as const;

  constructor() {
    effect(() => {
      const id = this.projectId();
      if (id) this.load(id);
    });
  }

  visible = computed(() => {
    const f = this.statusFilter();
    const only = this.onlyTicketId();
    const list = only != null ? this.tickets().filter((t) => t.id === only) : this.tickets();
    if (only != null) return list;
    const as = this.assigneeFilter(), rb = this.raisedByFilter(), range = this.dateRange(), field = this.dateField();
    const filtered = list.filter((t) => {
      if (f !== 'ALL' && t.status !== f) return false;
      if (as === 0 && t.proposedAssignee) return false;
      if (as && t.proposedAssignee?.id !== as) return false;
      if (rb && t.raisedBy?.id !== rb) return false;
      if (range) {
        const inRange = (raw: any) => { if (!raw) return false; const d = new Date(raw); return d >= range.from && d <= range.to; };
        const ok = field === 'all'
          ? inRange(t.createdAt) || inRange(t.dueDate) || inRange(t.startDate) || inRange((t as any).completedAt)
          : inRange(field === 'due' ? t.dueDate : field === 'start' ? t.startDate : t.createdAt);
        if (!ok) return false;
      }
      return true;
    });
    return [...filtered].sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  });

  // ── 14 Dec 2026: one row of filters on the project tab ──
  assigneeFilter = signal<number | null>(null); // 0 = unassigned
  raisedByFilter = signal<number | null>(null);
  dateField = signal<'all' | 'created' | 'due' | 'start'>('created');
  datePreset = signal<DatePreset>('ALL');
  dateRange = signal<DateRange>(null);
  statusOptions = computed<SearchableSelectOption[]>(() =>
    this.STATUSES.filter((s) => s.value !== 'ALL').map((s) => ({ id: s.value, name: s.label, subtitle: `${this.statusCount(s.value)}` })));
  private peopleOptions(pick: (t: ProjectTicket) => any): SearchableSelectOption[] {
    const m = new Map<number, SearchableSelectOption>();
    for (const t of this.tickets()) {
      const p = pick(t);
      if (p) m.set(p.id, { id: p.id, name: this.fullName(p), avatarUrl: p.avatarUrl || undefined, avatarText: this.initials(p), avatarColor: this.getMemberColor(p) });
    }
    return [...m.values()].sort((a, b) => a.name.localeCompare(b.name));
  }
  assigneeOptions = computed<SearchableSelectOption[]>(() => {
    const list = this.peopleOptions((t) => t.proposedAssignee);
    return this.tickets().some((t) => !t.proposedAssignee) ? [{ id: 0, name: 'Unassigned' }, ...list] : list;
  });
  raisedByOptions = computed(() => this.peopleOptions((t) => t.raisedBy));
  hasFilters = computed(() => this.statusFilter() !== 'ALL' || this.assigneeFilter() != null || !!this.raisedByFilter() || !!this.dateRange());
  clearFilters() {
    this.statusFilter.set('ALL'); this.assigneeFilter.set(null); this.raisedByFilter.set(null);
    this.datePreset.set('ALL'); this.dateRange.set(null); this.dateField.set('created');
  }

  /** Priority: a PM/admin may change it until the work is done. */
  canEditPriority(t: ProjectTicket) {
    return (this.isAdmin() || this.isPmHere()) && !t.convertedIssue && ['REQUESTED', 'APPROVED', 'IN_PROGRESS'].includes(t.status);
  }
  setPriority(t: ProjectTicket, priority: string) {
    if (this.isBusy(t.id) || priority === t.priority) return;
    this.setBusy(t.id, true);
    const call = t.status === 'REQUESTED' ? this.api.update(t.id, { priority } as any) : this.api.work(t.id, { priority } as any);
    call.subscribe({
      next: () => { this.setBusy(t.id, false); this.toast.success(`${t.ticketNumber} priority updated.`); this.reload(); },
      error: (e) => { this.setBusy(t.id, false); this.fail(e, 'Could not change the priority.'); this.reload(); },
    });
  }

  // ── 14 Dec 2026: table on the project tab; a row opens its card in a pop-up ──
  openId = signal<number | null>(null);
  openTicket = computed(() => { const id = this.openId(); return id == null ? null : this.tickets().find((t) => t.id === id) || null; });
  /** Cards to draw: the open one on the project tab, else the embedded list. */
  cards = computed(() => (this.startDone() ? [] : this.embedded() ? this.visible() : this.openTicket() ? [this.openTicket()!] : []));

  // ── Moving to Done needs a remark and 1–5 proof files, like a task ──
  readonly MAX_PROOF_FILES = 5;
  readonly MAX_PROOF_BYTES = 10 * 1024 * 1024;
  proofFor = signal<ProjectTicket | null>(null);
  proofFiles = signal<File[]>([]);
  proofRemark = '';
  proofSaving = signal(false);

  awaitingCount = computed(() => this.tickets().filter((t) => t.status === 'REQUESTED').length);

  statusCount(status: string): number {
    const all = this.tickets();
    return status === 'ALL' ? all.length : all.filter((t) => t.status === status).length;
  }

  isOverdue(t: ProjectTicket): boolean {
    return !!t.dueDate && ['REQUESTED', 'APPROVED', 'IN_PROGRESS'].includes(t.status) && new Date(t.dueDate) < new Date(new Date().toDateString());
  }

  filteredMembers = computed(() => {
    const q = this.assigneeSearchQuery().toLowerCase().trim();
    const list = this.members();
    if (!q) return list;
    return list.filter((m) => {
      const name = `${m.firstName || ''} ${m.lastName || ''}`.toLowerCase();
      const role = (m.memberRole || '').toLowerCase();
      const email = (m.user?.email || '').toLowerCase();
      return name.includes(q) || role.includes(q) || email.includes(q);
    });
  });

  /**
   * The employee currently chosen, for the closed selector (§6).
   *
   * A method, not a computed. `form` is a plain object, so a computed reading
   * form.proposedAssigneeId has no signal to invalidate it: it evaluated once
   * with nothing selected, cached null, and kept saying "Select employee…"
   * after a choice was made. That is exactly the confusion this section is
   * about, and it got worse the longer the list, because the picked name
   * scrolled out of view with nothing on the trigger to confirm it.
   *
   * Resolved against the full member list rather than the filtered one, so a
   * search that excludes the chosen person does not blank the trigger.
   */
  selectedMember() {
    const id = this.form.proposedAssigneeId;
    if (!id) return null;
    return this.members().find((m) => m.id === id) || null;
  }

  /** Same reason as selectedMember above: `form` is not a signal. */
  dateError() {
    if (this.form.startDate && this.form.dueDate && this.form.dueDate < this.form.startDate) {
      return 'Due date cannot be earlier than start date';
    }
    return null;
  }


  private load(projectId: number) {
    this.loading.set(true);
    this.api.list(projectId).subscribe({
      next: (rows) => {
        this.tickets.set(rows || []); this.loading.set(false);
        if (this.startNew() && !this.startedNew) { this.startedNew = true; this.openNew(); }
        if (this.startDone() && !this.startedDone) {
          this.startedDone = true;
          const t = (rows || []).find((r) => r.id === this.onlyTicketId());
          if (t) { this.proofFor.set(t); this.proofFiles.set([]); this.proofRemark = ''; } else this.closed.emit();
        }
      },
      error: (e) => { this.loading.set(false); this.fail(e, 'Could not load tickets.'); },
    });

    // Members, because a proposed assignee has to be one — the server refuses
    // anybody else, so the picker should not offer them.
    this.projectsService.getProject(projectId).subscribe({
      next: (p: any) => {
        const list = p?.members?.map((m: any) => {
          if (!m.employee) return null;
          return {
            ...m.employee,
            memberRole: m.role || 'MEMBER',
          };
        }).filter(Boolean) ?? [];
        this.members.set(list);
        const me = this.myEmployeeId();
        this.isPmHere.set(!!me && (p?.leadId === me || list.some((m: any) => m.id === me && m.memberRole === 'PROJECT_MANAGER')));
      },
      error: () => this.members.set([]),
    });
  }

  reload() { this.load(this.projectId()); this.changed.emit(); }

  private blankForm() {
    return {
      title: '',
      description: '',
      proposedAssigneeId: null as number | null,
      priority: 'MEDIUM',
      startDate: '',
      dueDate: '',
      estimatedHours: null as number | null,
    };
  }

  openNew() {
    this.submitted.set(false);
    this.assigneeDropdownOpen.set(false);
    this.assigneeSearchQuery.set('');
    this.form = this.blankForm();
    this.editing.set('new');
  }

  openEdit(ticket: ProjectTicket) {
    this.submitted.set(false);
    this.assigneeDropdownOpen.set(false);
    this.assigneeSearchQuery.set('');
    this.form = {
      title: ticket.title,
      description: this.toEditorHtml(ticket.description ?? ''),
      proposedAssigneeId: ticket.proposedAssignee?.id ?? null,
      priority: ticket.priority,
      startDate: ticket.startDate ? ticket.startDate.slice(0, 10) : '',
      dueDate: ticket.dueDate ? ticket.dueDate.slice(0, 10) : '',
      estimatedHours: ticket.estimatedHours,
    };
    this.editing.set(ticket.id);
  }

  // ── Details editor (14 Dec 2026) ──────────────────────────────────
  // Details are written in a text editor now, so they are stored as HTML.
  // Older tickets hold plain text; both are shown correctly.
  readonly quillModules = {
    toolbar: [
      ['bold', 'italic', 'underline', 'strike'],
      [{ list: 'ordered' }, { list: 'bullet' }],
      ['link', 'clean'],
    ],
  };

  /** The words in a description, without any HTML (for "is it empty?"). */
  descText(v: string | null | undefined): string {
    return String(v || '').replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').trim();
  }

  isHtml(v: string | null | undefined): boolean {
    return /<\/?(p|br|ol|ul|li|strong|em|u|s|a|h[1-6])\b/i.test(String(v || ''));
  }

  /** Plain text from an older ticket becomes one paragraph per line in the editor. */
  private toEditorHtml(v: string): string {
    if (!v || this.isHtml(v)) return v;
    const esc = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    return v.split(/\r?\n/).map((l) => `<p>${l.trim() ? esc(l) : '<br>'}</p>`).join('');
  }

  closeForm() {
    if (this.startNew()) this.closed.emit();
    this.editing.set(null);
    this.submitted.set(false);
    this.assigneeDropdownOpen.set(false);
    this.assigneeSearchQuery.set('');
    this.form = this.blankForm();
  }

  toggleAssigneeDropdown() {
    const next = !this.assigneeDropdownOpen();
    this.assigneeDropdownOpen.set(next);
    if (next) {
      this.assigneeSearchQuery.set('');
    }
  }

  selectMember(m: any) {
    this.form.proposedAssigneeId = m.id;
    this.assigneeDropdownOpen.set(false);
    this.assigneeSearchQuery.set('');
  }

  clearMember(event?: Event) {
    if (event) event.stopPropagation();
    this.form.proposedAssigneeId = null;
    this.assigneeDropdownOpen.set(false);
  }

  save() {
    this.submitted.set(true);

    if (!this.form.title.trim()) {
      this.toast.error('Ticket title is required.');
      return;
    }
    if (!this.descText(this.form.description)) {
      this.toast.error('Ticket details / description are required.');
      return;
    }
    if (!this.form.proposedAssigneeId) {
      this.toast.error('Please assign this ticket to a team member.');
      return;
    }
    if (!this.form.priority) {
      this.toast.error('Priority is required.');
      return;
    }
    if (!this.form.startDate) {
      this.toast.error('Start date is required.');
      return;
    }
    if (!this.form.dueDate) {
      this.toast.error('Due date is required.');
      return;
    }
    if (this.form.dueDate < this.form.startDate) {
      this.toast.error('Due date cannot be earlier than start date.');
      return;
    }
    if (this.form.estimatedHours == null || Number(this.form.estimatedHours) <= 0) {
      this.toast.error('Estimated hours are required and must be greater than 0.');
      return;
    }

    if (this.saving()) return;
    this.saving.set(true);

    const payload = {
      title: this.form.title.trim(),
      description: (this.form.description || '').trim(),
      proposedAssigneeId: this.form.proposedAssigneeId,
      priority: this.form.priority,
      startDate: this.form.startDate,
      dueDate: this.form.dueDate,
      estimatedHours: Number(this.form.estimatedHours),
    };

    const editing = this.editing();
    const request$ =
      editing === 'new'
        ? this.api.create(this.projectId(), payload)
        : this.api.update(editing as number, payload);

    request$.subscribe({
      next: () => {
        this.saving.set(false);
        this.toast.success(editing === 'new' ? 'Ticket raised for approval.' : 'Ticket updated.');
        this.closeForm();
        this.reload();
      },
      error: (e) => { this.saving.set(false); this.fail(e, 'Could not save that ticket.'); },
    });
  }

  approve(ticket: ProjectTicket) {
    if (this.isBusy(ticket.id)) return;
    this.setBusy(ticket.id, true);
    this.api.review(ticket.id, 'APPROVED').subscribe({
      next: () => {
        this.setBusy(ticket.id, false);
        // Point 3 (9 Dec 2026): approval keeps it a ticket; no task is made.
        this.toast.success(`${ticket.ticketNumber} approved. Work it from this Tickets tab.`);
        this.reload();
      },
      error: (e) => { this.setBusy(ticket.id, false); this.fail(e, 'Could not approve that ticket.'); },
    });
  }

  /** §30 rejection. The reason reaches the PM, so it is collected up front. */
  reject(ticket: ProjectTicket) {
    const reason = window.prompt(
      `Why is ${ticket.ticketNumber} being rejected?\n\nThe project manager sees this.`,
    );
    if (reason === null) return;
    if (!reason.trim()) {
      this.toast.error('A rejection needs a reason.');
      return;
    }
    if (this.isBusy(ticket.id)) return;
    this.setBusy(ticket.id, true);
    this.api.review(ticket.id, 'REJECTED', reason.trim()).subscribe({
      next: () => {
        this.setBusy(ticket.id, false);
        this.toast.success(`${ticket.ticketNumber} rejected.`);
        this.reload();
      },
      error: (e) => { this.setBusy(ticket.id, false); this.fail(e, 'Could not reject that ticket.'); },
    });
  }

  cancel(ticket: ProjectTicket) {
    if (!window.confirm(`Withdraw ${ticket.ticketNumber}?`)) return;
    if (this.isBusy(ticket.id)) return;
    this.setBusy(ticket.id, true);
    this.api.cancel(ticket.id).subscribe({
      next: () => {
        this.setBusy(ticket.id, false);
        this.toast.success(`${ticket.ticketNumber} withdrawn.`);
        this.reload();
      },
      error: (e) => { this.setBusy(ticket.id, false); this.fail(e, 'Could not withdraw that ticket.'); },
    });
  }

  isBusy(id: number) { return this.busy().has(id); }

  private setBusy(id: number, busy: boolean) {
    const next = new Set(this.busy());
    busy ? next.add(id) : next.delete(id);
    this.busy.set(next);
  }

  // ── display ────────────────────────────────────────────────────────────

  statusLabel(status: ProjectTicketStatus): string {
    return {
      REQUESTED: 'Awaiting approval',
      APPROVED: 'To do',
      IN_PROGRESS: 'In progress',
      REJECTED: 'Rejected',
      CONVERTED: 'Converted to task',
      COMPLETED: 'Done',
      CANCELLED: 'Withdrawn',
    }[status];
  }

  // ── Point 3 (9 Dec 2026): approved tickets are worked here, not as tasks ──
  readonly WORK_STATUSES = [
    { value: 'APPROVED', label: 'To do' },
    { value: 'IN_PROGRESS', label: 'In progress' },
    { value: 'COMPLETED', label: 'Done' },
  ];
  private myEmployeeId = computed(() => (this.auth.currentUser() as any)?.employee?.id ?? null);
  /** Being worked: approved and never turned into a task by the old flow. */
  isWorkable(t: ProjectTicket) {
    return !t.convertedIssue && ['APPROVED', 'IN_PROGRESS', 'COMPLETED'].includes(t.status);
  }
  /** The server decides for project managers; admins and the assignee are known here. */
  canWork(t: ProjectTicket) {
    return this.isAdmin() || (!!this.myEmployeeId() && (t as any).proposedAssigneeId === this.myEmployeeId()
      || t.proposedAssignee?.id === this.myEmployeeId()) || this.isPmHere();
  }
  isPmHere = signal(false);
  addProofFiles(ev: Event) {
    const input = ev.target as HTMLInputElement;
    const picked = Array.from(input.files || []);
    input.value = '';
    const tooBig = picked.filter((f) => f.size > this.MAX_PROOF_BYTES);
    if (tooBig.length) this.toast.error(`${tooBig.map((f) => f.name).join(', ')}: over 10 MB`);
    const next = [...this.proofFiles(), ...picked.filter((f) => f.size <= this.MAX_PROOF_BYTES)];
    if (next.length > this.MAX_PROOF_FILES) this.toast.error(`At most ${this.MAX_PROOF_FILES} files`);
    this.proofFiles.set(next.slice(0, this.MAX_PROOF_FILES));
  }
  removeProofFile(i: number) { this.proofFiles.set(this.proofFiles().filter((_, x) => x !== i)); }
  closeProof() {
    if (this.proofSaving()) return;
    this.proofFor.set(null); this.proofFiles.set([]); this.proofRemark = '';
    this.reload(); // put the status select back to where it was
    if (this.startDone()) this.closed.emit();
  }

  // ── 14 Dec 2026: elapsed time while In progress (wall-clock; pauses when it leaves) ──
  private now = signal(Date.now());
  private ticker = setInterval(() => { if (this.openId() != null || this.onlyTicketId() != null) this.now.set(Date.now()); }, 30000);
  ngOnDestroy() { clearInterval(this.ticker); }
  /** Seconds spent In progress so far, including the running span. */
  elapsedSeconds(t: ProjectTicket): number {
    const run = t.runningSince ? Math.max(0, (this.now() - new Date(t.runningSince).getTime()) / 1000) : 0;
    return (t.workedSeconds || 0) + run;
  }
  hasClock(t: ProjectTicket) { return !!t.workStartedAt; }
  formatElapsed(sec: number): string {
    const m = Math.floor(sec / 60), d = Math.floor(m / 1440), h = Math.floor((m % 1440) / 60), mm = m % 60;
    if (d) return `${d}d ${h}h`;
    if (h) return `${h}h ${mm}m`;
    return `${Math.max(mm, sec > 0 ? 1 : 0)}m`;
  }

  // ── 14 Dec 2026: "Change status" menu on the table's status pill ──
  statusMenu = signal<{ t: ProjectTicket; x: number; y: number } | null>(null);
  openStatusMenu(t: ProjectTicket, ev: MouseEvent) {
    ev.stopPropagation();
    if (this.statusMenu()?.t.id === t.id) { this.statusMenu.set(null); return; }
    const r = (ev.currentTarget as HTMLElement).getBoundingClientRect();
    const x = Math.min(r.left, window.innerWidth - 210);
    const y = r.bottom + 170 > window.innerHeight ? r.top - 166 : r.bottom + 6;
    this.statusMenu.set({ t, x, y });
  }
  pickStatus(status: string) {
    const m = this.statusMenu();
    this.statusMenu.set(null);
    if (m && status !== m.t.status) this.setWork(m.t, { status });
  }
  @HostListener('document:click') @HostListener('window:scroll') @HostListener('document:keydown.escape')
  closeStatusMenu() { if (this.statusMenu()) this.statusMenu.set(null); }
  submitProof() {
    const t = this.proofFor();
    if (!t || this.proofSaving()) return;
    const remark = this.proofRemark.trim();
    if (!remark) { this.toast.error('Add a completion remark before moving this ticket to Done.'); return; }
    const files = this.proofFiles();
    if (!files.length) { this.toast.error('Please attach at least one proof file.'); return; }
    this.proofSaving.set(true);
    forkJoin(files.map((f) => this.api.uploadProof(f))).subscribe({
      next: (ups) => {
        const proof = ups.map((u, i) => ({ url: u.url, name: files[i].name }));
        this.api.work(t.id, { status: 'COMPLETED', remark, files: proof }).subscribe({
          next: () => {
            this.proofSaving.set(false); this.proofFor.set(null); this.proofFiles.set([]); this.proofRemark = '';
            this.toast.success(`${t.ticketNumber} marked as Done.`); this.reload();
            if (this.startDone()) this.closed.emit();
          },
          error: (e) => { this.proofSaving.set(false); this.fail(e, 'Could not mark that ticket as Done.'); },
        });
      },
      error: (e) => { this.proofSaving.set(false); this.fail(e, 'Could not upload the proof files.'); },
    });
  }

  setWork(t: ProjectTicket, body: { status?: string; assigneeId?: number | null }) {
    if (this.isBusy(t.id)) return;
    if (body.status === 'COMPLETED' && t.status !== 'COMPLETED') {
      // The select already shows "Done"; reload() puts it back if they cancel.
      this.proofFor.set(t); this.proofFiles.set([]); this.proofRemark = '';
      return;
    }
    this.setBusy(t.id, true);
    this.api.work(t.id, body).subscribe({
      next: () => { this.setBusy(t.id, false); this.toast.success(`${t.ticketNumber} updated.`); this.reload(); },
      error: (e) => { this.setBusy(t.id, false); this.fail(e, 'Could not update that ticket.'); },
    });
  }

  /** A ticket still open to editing, withdrawal or a decision. */
  isOpen(ticket: ProjectTicket) { return ticket.status === 'REQUESTED'; }

  fullName(p: { firstName?: string; lastName?: string } | null): string {
    if (!p) return 'Unassigned';
    return `${p.firstName || ''} ${p.lastName || ''}`.trim() || 'Unnamed';
  }

  initials(p: { firstName?: string; lastName?: string } | null): string {
    if (!p) return '?';
    return `${(p.firstName || '').charAt(0)}${(p.lastName || '').charAt(0)}`.toUpperCase() || '?';
  }

  getMemberColor(p: { firstName?: string; lastName?: string } | null): string {
    const name = this.fullName(p);
    const colors = [
      '#3b82f6', '#10b981', '#8b5cf6', '#6b3fd6', '#06b6d4',
      '#6b3fd6', '#6366f1', '#14b8a6', '#1373e5', '#84cc16'
    ];
    let hash = 0;
    for (let i = 0; i < name.length; i++) {
      hash = name.charCodeAt(i) + ((hash << 5) - hash);
    }
    return colors[Math.abs(hash) % colors.length];
  }

  hours(n: number | null): string {
    if (n == null) return 'Not estimated';
    return n === 1 ? '1 hour' : `${n} hours`;
  }

  trackById = (_: number, t: ProjectTicket) => t.id;

  private fail(err: any, fallback: string) {
    this.toast.error(err?.error?.message || fallback);
  }
}
