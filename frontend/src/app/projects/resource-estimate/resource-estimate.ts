import { Component, OnInit, computed, effect, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { HttpClient } from '@angular/common/http';
import { HotToastService } from '@ngneat/hot-toast';
import { environment } from '../../../environments/environment';
import { EmployeeService } from '../../services/employee.service';
import { SearchableSelectComponent, SearchableSelectOption } from '../../shared/components/searchable-select/searchable-select.component';
import { PageHeaderComponent } from '../../shared/components/page-header/page-header';
import { Router, ActivatedRoute, RouterModule } from '@angular/router';
import { AuthService } from '../../services/auth.service';
import { ProjectsService } from '../../services/projects';
import { AgGridAngular } from 'ag-grid-angular';
import { LucideChartPie, LucideChevronDown, LucideCircleAlert, LucideCircleCheck, LucideClock, LucideDownload, LucideFileText, LucideIndianRupee, LucideLock, LucidePlus, LucideRotateCcw, LucideSave, LucideSearch, LucideTriangleAlert, LucideUsers, LucideWallet, LucideX } from '@lucide/angular';
import { ColDef, AllCommunityModule, ModuleRegistry } from 'ag-grid-community';
import { ActionCellRendererComponent } from '../../shared/components/action-cell-renderer.component';
import { DatePresetFilterComponent, DatePreset, DateRange } from '../../shared/components/date-preset-filter/date-preset-filter';

ModuleRegistry.registerModules([AllCommunityModule]);

type Line = { key: number; employeeId: number | null; role: string; hours: number | null; split: boolean; months: Record<string, number | null> };

/**
 * Point 21 (2 Dec 2026): resource estimate — preview only, nothing is saved.
 * Super Admin and project managers; the server checks both.
 */
@Component({
  selector: 'app-resource-estimate',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterModule, SearchableSelectComponent, PageHeaderComponent, AgGridAngular, DatePresetFilterComponent, LucideChartPie, LucideChevronDown, LucideCircleAlert, LucideCircleCheck, LucideClock, LucideDownload, LucideFileText, LucideIndianRupee, LucideLock, LucidePlus, LucideRotateCcw, LucideSave, LucideSearch, LucideTriangleAlert, LucideUsers, LucideWallet, LucideX],
  templateUrl: './resource-estimate.html',
  styleUrls: ['./resource-estimate.css'],
})
export class ResourceEstimateComponent implements OnInit {
  private http = inject(HttpClient);
  private toast = inject(HotToastService);
  private employeesApi = inject(EmployeeService);
  private api = `${environment.apiUrl}/projects`;
  private auth = inject(AuthService);
  private projectsApi = inject(ProjectsService);
  private router = inject(Router);
  private route = inject(ActivatedRoute);

  // ── 12 Dec 2026: save to a project, saved estimates (Super Admin / Admin) ──
  isAdmin = computed(() => ['SUPERADMIN', 'ADMIN'].includes(String(this.auth.currentUser()?.role || '')));
  /** The saved estimate this page was opened from; a re-save becomes its revision. */
  openedId = signal<number | null>(null);
  saveOpen = signal(false);
  projectOptions = signal<SearchableSelectOption[]>([]);
  targetProjectId: number | null = null;
  nameFocus = signal(false);
  private nameTick = signal(0);
  /** Projects whose name or code matches what is typed (12 Dec 2026: search existing, else new). */
  matches = computed(() => {
    this.nameTick();
    const q = this.name.trim().toLowerCase();
    if (!q) return [] as SearchableSelectOption[];
    return this.projectOptions().filter((p) => `${p.name} ${p.subtitle || ''}`.toLowerCase().includes(q)).slice(0, 8);
  });
  onNameInput() {
    const picked = this.projectOptions().find((p) => p.id === this.targetProjectId);
    if (picked && picked.name !== this.name) { this.targetProjectId = null; this.dropExisting(); }
    // Typing an existing project's exact name counts as picking it.
    if (!this.targetProjectId) {
      const exact = this.projectOptions().find((p) => p.name.trim().toLowerCase() === this.name.trim().toLowerCase());
      if (exact) { this.targetProjectId = Number(exact.id); this.loadExisting(); }
    }
    this.nameTick.update((n) => n + 1);
  }
  pickProject(p: SearchableSelectOption) { this.name = p.name; this.targetProjectId = Number(p.id); this.nameFocus.set(false); this.loadExisting(); }
  /** 12 Dec 2026: the picked project's current team, dates and budget — shown locked; only new people are added. */
  existing = signal<any>(null);
  /** The applied version of the opened estimate: people later removed from the project are shown as a note, not re-added. */
  private appliedRecord: { projectId: number; at: string; rows: any[] } | null = null;
  removedLater = signal<{ name: string; hours: number }[]>([]);
  appliedAt = signal<string | null>(null);
  existingLoading = signal(false);
  lockStart = computed(() => !!this.existing()?.startDate);
  lockEnd = computed(() => !!this.existing()?.endDate);
  existingIds = computed(() => new Set<number>((this.existing()?.rows || []).map((r: any) => r.employeeId)));
  roleLabel(v: string) { return this.roles.find((r) => r.value === v)?.label || 'Support engineer'; }
  private loadExisting() {
    const pid = this.targetProjectId;
    if (!pid || !this.isAdmin()) { this.existing.set(null); return; }
    if (this.existing()?.project?.id === pid) return;
    this.existingLoading.set(true);
    this.projectsApi.estimateProject(pid).subscribe({
      next: (snap) => {
        if (this.targetProjectId !== pid) return;
        this.existingLoading.set(false); this.existing.set(snap);
        if (snap.startDate) this.startDate = String(snap.startDate).slice(0, 10);
        if (snap.endDate) this.endDate = String(snap.endDate).slice(0, 10);
        this.budget = null;
        // People already on the project can't be added again.
        const ids = this.existingIds();
        const rec = this.appliedRecord && this.appliedRecord.projectId === pid ? this.appliedRecord : null;
        const gone = rec ? rec.rows.filter((r: any) => !ids.has(Number(r.employeeId))) : [];
        this.removedLater.set(gone.map((r: any) => ({ name: r.name, hours: Number(r.plannedHours) || 0 })));
        const goneIds = new Set(gone.map((r: any) => Number(r.employeeId)));
        const kept = this.lines().filter((l) => !l.employeeId || (!ids.has(l.employeeId) && !goneIds.has(l.employeeId)));
        if (rec) { this.lines.set(kept); if (!this.lines().length) this.addLine(); this.changed(); return; }
        if (kept.length !== this.lines().length) this.toast.info('Removed rows for people already on this project — they are shown locked.');
        this.lines.set(kept.length ? kept : []); if (!this.lines().length) this.addLine();
        this.changed();
      },
      error: (e) => { this.existingLoading.set(false); this.toast.error(e?.error?.message || 'Could not load the project'); },
    });
  }
  private dropExisting() {
    this.appliedRecord = null; this.removedLater.set([]); this.appliedAt.set(null);
    if (!this.existing()) return;
    this.existing.set(null); this.startDate = ''; this.endDate = ''; this.budget = null; this.changed();
  }
  pickedProject() { return this.projectOptions().find((p) => p.id === this.targetProjectId) || null; }
  clearProject() { this.targetProjectId = null; this.name = ''; this.dropExisting(); this.nameTick.update((n) => n + 1); setTimeout(() => (document.querySelector('.re-proj-input input') as HTMLInputElement | null)?.focus(), 0); }
  nameBlur() { setTimeout(() => this.nameFocus.set(false), 150); }
  private projectsLoaded = false;
  ensureProjects() { if (!this.projectsLoaded) this.loadProjectOptions(); }
  private loadProjectOptions() {
    this.projectsLoaded = true;
    this.projectsApi.getProjects().subscribe({
      next: (list: any[]) => { this.projectOptions.set((list || []).filter((p: any) => !p.isArchived && !p.archivedAt).map((p: any) => ({ id: p.id, name: p.name, subtitle: p.key || p.projectCode || undefined }))); this.onNameInput(); },
      error: () => undefined,
    });
  }
  preview = signal<any>(null);
  saving = signal(false);
  savedOpen = signal(false);
  saved = signal<any[]>([]);
  savedLoading = signal(false);
  savedQuery = '';

  roles = [
    { value: 'PROJECT_MANAGER', label: 'Project manager' }, { value: 'COORDINATOR', label: 'Coordinator' },
    { value: 'TECHNICAL_ARCHITECT', label: 'Technical architect' }, { value: 'LEAD_ENGINEER', label: 'Lead engineer' },
    { value: 'SUPPORT_ENGINEER', label: 'Support engineer' },
  ];
  name = '';
  startDate = '';
  endDate = '';
  budget: number | null = null;
  lines = signal<Line[]>([]);
  people = signal<SearchableSelectOption[]>([]);
  result = signal<any>(null);
  denied = signal(false);
  busy = signal(false);
  downloading = signal(false);
  private seq = 1;
  private timer: any = null;
  private calcSeq = 0;

  ngOnInit() {
    this.employeesApi.getEmployeesBasicList().subscribe({
      next: (list: any[]) => this.people.set((list || []).map((e: any) => ({ id: e.id, name: `${e.firstName} ${e.lastName || ''}`.trim(), subtitle: [e.employeeCode, e.designation?.name].filter(Boolean).join(' · '), avatarUrl: e.avatarUrl || undefined, avatarText: (e.firstName || '?')[0] }))),
      error: () => undefined,
    });
    this.loadProjectOptions();
    const eid = Number(this.route.snapshot.queryParamMap.get('estimate'));
    if (eid > 0) { this.openSaved(eid); this.editorOpen.set(true); } else this.addLine();
  }

  // ── Save to project ──
  openSave() {
    const b = this.body();
    if (!b.rows.length) { this.toast.error(this.existing() ? 'Add at least one new person to this project.' : 'Pick at least one person.'); return; }
    const skipped = this.lines().filter((l) => !l.employeeId).length;
    if (skipped) this.toast.info(`${skipped} row${skipped === 1 ? '' : 's'} without a person will be left out.`);
    if (!b.name) { this.toast.error('Search a project or type a new project name.'); return; }
    this.preview.set(null); this.saveOpen.set(true);
  }
  // ── 12 Dec 2026: estimates table; Add/Edit opens the editor in a modal (admins) ──
  editorOpen = signal(false);
  statusFilter = signal<'' | 'applied' | 'open'>('');
  rowPdfId = signal<number | null>(null);
  private listLoadedFor = '';
  private listEffect = effect(() => { if (this.isAdmin() && !this.listLoadedFor) { this.listLoadedFor = 'yes'; this.loadList(); } });
  savedBy = '';
  datePreset: DatePreset = 'ALL';
  dateRange: DateRange = null;
  private listTick = signal(0);
  statusOptions: SearchableSelectOption[] = [{ id: 'applied', name: 'Applied to a project' }, { id: 'open', name: 'Saved only' }];
  savedByOptions = computed(() => [...new Set(this.saved().map((x) => x.createdByName).filter(Boolean))].sort().map((n) => ({ id: n, name: n }) as SearchableSelectOption));
  totalEstimated = computed(() => this.saved().reduce((t, x) => t + (Number(x.budgetAmount) || Number(x.totalCost) || 0), 0));
  refreshGrid() { this.listTick.update((n) => n + 1); }
  hasListFilters() { return !!(this.savedQuery.trim() || this.statusFilter() || this.savedBy || this.dateRange); }
  clearListFilters() { this.savedQuery = ''; this.statusFilter.set(''); this.savedBy = ''; this.datePreset = 'ALL'; this.dateRange = null; this.refreshGrid(); }
  noRowsText() { return `<span style="color:#64748b;font-size:13px">${this.saved().length ? 'No estimates match these filters.' : 'No saved estimates yet. Click <b>New estimate</b> to add one.'}</span>`; }
  onRowClicked(ev: any) { if (ev?.column?.getColDef()?.headerName === 'Actions') return; if (ev?.data) this.editEstimate(ev.data.id); }
  defaultColDef: ColDef = { sortable: true, filter: true, resizable: true };
  private esc = (v: any) => String(v ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));
  colDefs: ColDef[] = [
    { headerName: 'Estimate', field: 'name', flex: 2, minWidth: 200, tooltipField: 'name',
      cellRenderer: (p: any) => `<span style="font-weight:600;color:#0f172a">${this.esc(p.data.name)}</span> <span style="font-size:11.5px;color:#94a3b8">#${p.data.id}${p.data.revisionOfId ? ' · from #' + p.data.revisionOfId : ''}</span>` },
    { headerName: 'Project', flex: 2, minWidth: 180, valueGetter: (p: any) => p.data.project?.name || '', tooltipValueGetter: (p: any) => p.data.project?.name || '',
      cellRenderer: (p: any) => p.data.project ? `<span style="color:#2563eb;font-weight:500">${this.esc(p.data.project.name)}</span>` : '<span style="color:#94a3b8">New project</span>' },
    { headerName: 'Status', width: 135, valueGetter: (p: any) => (p.data.project ? 'Applied' : 'Saved only'),
      cellRenderer: (p: any) => p.data.project
        ? '<span style="display:inline-flex;align-items:center;gap:6px;padding:0 10px;height:22px;line-height:22px;border-radius:999px;background:#ecfdf5;color:#047857;font-size:12px;font-weight:600;vertical-align:middle"><i style="width:6px;height:6px;border-radius:50%;background:#10b981"></i>Applied</span>'
        : '<span style="display:inline-flex;align-items:center;gap:6px;padding:0 10px;height:22px;line-height:22px;border-radius:999px;background:#fffbeb;color:#b45309;font-size:12px;font-weight:600;vertical-align:middle"><i style="width:6px;height:6px;border-radius:50%;background:#f59e0b"></i>Saved only</span>' },
    { headerName: 'People', field: 'people', width: 95, type: 'numericColumn' },
    { headerName: 'Hours', field: 'totalHours', width: 95, type: 'numericColumn', valueFormatter: (p: any) => `${p.value ?? 0}h` },
    { headerName: 'Cost', width: 115, type: 'numericColumn', valueGetter: (p: any) => Number(p.data.budgetAmount) || Number(p.data.totalCost) || 0,
      cellRenderer: (p: any) => `<b style="color:#0f172a">${this.money(p.value)}</b>` },
    { headerName: 'Saved by', field: 'createdByName', flex: 1, minWidth: 140, valueFormatter: (p: any) => p.value || '—' },
    { headerName: 'Saved on', field: 'createdAt', width: 130, valueFormatter: (p: any) => new Date(p.value).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) },
    { headerName: 'Actions', width: 90, pinned: 'right', sortable: false, filter: false, resizable: false,
      cellRenderer: ActionCellRendererComponent,
      cellRendererParams: {
        onEdit: (d: any) => this.editEstimate(d.id),
        extraActions: [
          { label: 'Download PDF', onClick: (d: any) => this.rowPdf(d) },
          { label: 'History', show: (d: any) => !!d?.project, onClick: (d: any) => this.openHistory(d) },
          { label: 'Open project', show: (d: any) => !!d?.project, onClick: (d: any) => this.openProject(d.project.id) },
        ],
      } },
  ];
  countApplied() { return this.saved().filter((x) => x.project).length; }
  listShown = computed(() => {
    this.listTick();
    const f = this.statusFilter(); const q = this.savedQuery.trim().toLowerCase(); const r = this.dateRange;
    return this.saved().filter((x) =>
      (f === 'applied' ? !!x.project : f === 'open' ? !x.project : true)
      && (!q || `${x.name} ${x.project?.name || ''} ${x.createdByName || ''} #${x.id}`.toLowerCase().includes(q))
      && (!this.savedBy || x.createdByName === this.savedBy)
      && (!r || (new Date(x.createdAt) >= r.from && new Date(x.createdAt) <= r.to)));
  });
  loadList() {
    this.savedLoading.set(true);
    this.projectsApi.listEstimates().subscribe({
      next: (l) => { this.saved.set(l || []); this.savedLoading.set(false); },
      error: () => this.savedLoading.set(false),
    });
  }
  newEstimate() { this.reset(); this.lastApplied.set(null); this.editorOpen.set(true); }
  editEstimate(id: number) { this.reset(); this.lastApplied.set(null); this.openSaved(id); this.editorOpen.set(true); }
  closeEditor() { this.editorOpen.set(false); this.saveMenu.set(false); this.loadList(); }
  rowPdf(x: any) {
    this.rowPdfId.set(x.id);
    this.projectsApi.getEstimate(x.id).subscribe({
      next: (e) => {
        const body = { name: e.name, startDate: e.startDate || undefined, endDate: e.endDate || undefined, budgetAmount: Number(e.budgetAmount) || 0, projectId: e.projectId || undefined,
          rows: (Array.isArray(e.rows) ? e.rows : []).map((r: any) => ({ employeeId: r.employeeId, role: r.role, plannedHours: r.plannedHours, months: r.months })) };
        this.http.post(`${this.api}/estimate/pdf`, body, { responseType: 'blob' }).subscribe({
          next: (blob) => { this.rowPdfId.set(null); const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `Resource-estimate-${String(e.name).replace(/[^A-Za-z0-9-]+/g, '-')}.pdf`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000); },
          error: () => { this.rowPdfId.set(null); this.toast.error('Could not build the PDF'); },
        });
      },
      error: (err) => { this.rowPdfId.set(null); this.toast.error(err?.error?.message || 'Could not open the estimate'); },
    });
  }
  history = signal<any>(null);
  historyFor = signal<any>(null);
  openHistory(x: any) {
    this.historyFor.set(x); this.history.set(null);
    this.projectsApi.estimateHistory(x.id).subscribe({
      next: (h) => this.history.set(h),
      error: (e) => { this.historyFor.set(null); this.toast.error(e?.error?.message || 'Could not load the history'); },
    });
  }
  saveMenu = signal(false);
  /** Something worth saving: a name (or picked project) and at least one person with hours. */
  canSave() { return !!(this.name.trim() || this.targetProjectId) && this.lines().some((l) => l.employeeId && this.lineHours(l) > 0); }
  menuBlur() { setTimeout(() => this.saveMenu.set(false), 150); }
  /** Save only: keep the estimate in Saved estimates without touching any project. */
  saveOnly() {
    this.saveMenu.set(false);
    const b = this.body();
    if (!b.rows.length) { this.toast.error('Pick at least one person.'); return; }
    const picked = this.projectOptions().find((p) => p.id === this.targetProjectId);
    if (!b.name && !picked) { this.toast.error('Search a project or type a name first.'); return; }
    this.saving.set(true);
    this.persist(picked?.name).subscribe({
      next: (est) => { this.saving.set(false); this.openedId.set(est.id); if (!this.name.trim()) this.name = est.name; this.toast.success(`Estimate saved (#${est.id}).`); this.loadList(); },
      error: (e) => { this.saving.set(false); this.toast.error(e?.error?.message || 'Could not save the estimate'); },
    });
  }
  closeSave() { if (!this.saving()) { this.saveOpen.set(false); this.preview.set(null); } }
  /** With no name typed, an estimate saved to an existing project takes that project's name. */
  private persist(fallbackName?: string) {
    const b = this.body();
    return this.projectsApi.saveEstimate({ ...b, name: b.name || fallbackName || '', revisionOfId: this.openedId() || undefined });
  }
  /** New project: save the estimate, then open the normal Create Project form filled from it. */
  saveAsNew() {
    if (!this.name.trim()) { this.toast.error('Type a name: it becomes the new project\'s name.'); return; }
    this.saving.set(true);
    this.persist().subscribe({
      next: (est) => { this.saving.set(false); this.saveOpen.set(false); this.router.navigate(['/projects'], { queryParams: { fromEstimate: est.id } }); },
      error: (e) => { this.saving.set(false); this.toast.error(e?.error?.message || 'Could not save the estimate'); },
    });
  }
  /** Existing project, step 1: save the estimate and show what will change. */
  reviewExisting() {
    if (!this.targetProjectId) { this.toast.error('Pick a project.'); return; }
    this.saving.set(true);
    const picked = this.projectOptions().find((p) => p.id === this.targetProjectId);
    this.persist(picked?.name).subscribe({
      next: (est) => {
        this.openedId.set(est.id);
        if (!this.name.trim()) this.name = est.name;
        this.projectsApi.estimateApplyPreview(est.id, this.targetProjectId!).subscribe({
          next: (pv) => { this.saving.set(false); this.preview.set({ ...pv, estimateId: est.id }); },
          error: (e) => { this.saving.set(false); this.toast.error(e?.error?.message || 'Could not check the project'); },
        });
      },
      error: (e) => { this.saving.set(false); this.toast.error(e?.error?.message || 'Could not save the estimate'); },
    });
  }
  /** Existing project, step 2: confirmed — apply. */
  confirmApply() {
    const pv = this.preview(); if (!pv) return;
    this.saving.set(true);
    this.projectsApi.applyEstimate(pv.estimateId, pv.project.id).subscribe({
      next: () => {
        this.saving.set(false); this.saveOpen.set(false); this.preview.set(null);
        this.toast.success(`Estimate applied to ${pv.project.name}.`);
        this.lastApplied.set({ id: pv.project.id, name: pv.project.name });
        this.editorOpen.set(false); this.loadList();
      },
      error: (e) => { this.saving.set(false); this.toast.error(e?.error?.message || 'Could not apply the estimate'); },
    });
  }
  lastApplied = signal<{ id: number; name: string } | null>(null);
  openProject(id: number) { this.router.navigate(['/projects', id]); }

  // ── Saved estimates ──
  openSavedList() {
    this.savedOpen.set(true); this.savedLoading.set(true);
    this.projectsApi.listEstimates().subscribe({
      next: (l) => { this.saved.set(l || []); this.savedLoading.set(false); },
      error: (e) => { this.savedLoading.set(false); this.toast.error(e?.error?.message || 'Could not load saved estimates'); },
    });
  }
  savedShown() {
    const q = this.savedQuery.trim().toLowerCase();
    return q ? this.saved().filter((x) => `${x.name} ${x.project?.name || ''} ${x.createdByName || ''}`.toLowerCase().includes(q)) : this.saved();
  }
  /** Reopen a saved estimate into the page; saving again keeps it as a new revision. */
  openSaved(id: number) {
    this.projectsApi.getEstimate(id).subscribe({
      next: (e) => {
        this.name = e.name || '';
        this.startDate = e.startDate ? String(e.startDate).slice(0, 10) : '';
        this.endDate = e.endDate ? String(e.endDate).slice(0, 10) : '';
        this.budget = e.budgetAmount ?? null; this.budgetTick.update((n) => n + 1);
        const rows: any[] = Array.isArray(e.rows) ? e.rows : [];
        this.lines.set(rows.map((r) => {
          const split = Array.isArray(r.months) && r.months.length > 0;
          return { key: this.seq++, employeeId: Number(r.employeeId), role: r.role || 'SUPPORT_ENGINEER', hours: split ? null : Number(r.plannedHours) || 0, split, months: split ? Object.fromEntries(r.months.map((x: any) => [x.month, x.hours])) : {} };
        }));
        if (!this.lines().length) this.addLine();
        this.openedId.set(e.id); this.savedOpen.set(false);
        this.targetProjectId = e.projectId || null;
        this.appliedRecord = e.projectId && e.appliedAt ? { projectId: e.projectId, at: e.appliedAt, rows } : null; this.appliedAt.set(e.appliedAt || null);
        if (!e.projectId) this.onNameInput(); else this.loadExisting();
        this.calculate();
      },
      error: (err) => { this.toast.error(err?.error?.message || 'Could not open the estimate'); if (!this.lines().length) this.addLine(); },
    });
  }

  months(): string[] {
    if (!this.startDate || !this.endDate) return [] as string[];
    const out: string[] = []; const s = new Date(this.startDate), e = new Date(this.endDate);
    for (let y = s.getFullYear(), m = s.getMonth(); (y < e.getFullYear() || (y === e.getFullYear() && m <= e.getMonth())) && out.length < 36; m === 11 ? (y++, m = 0) : m++) out.push(`${y}-${String(m + 1).padStart(2, '0')}`);
    return out;
  }
  monthLabel(k: string) { const [y, m] = k.split('-').map(Number); return new Date(Date.UTC(y, m - 1, 1)).toLocaleString('en-IN', { month: 'short', year: '2-digit', timeZone: 'UTC' }); }

  addLine() { this.lines.update((l) => [...l, { key: this.seq++, employeeId: null, role: 'SUPPORT_ENGINEER', hours: null, split: false, months: {} }]); }
  removeLine(k: number) { this.lines.update((l) => l.filter((x) => x.key !== k)); this.changed(); }
  patch(k: number, p: Partial<Line>) { this.lines.update((l) => l.map((x) => (x.key === k ? { ...x, ...p } : x))); this.changed(); }
  setMonth(k: number, m: string, v: any) { const line = this.lines().find((x) => x.key === k); if (line) this.patch(k, { months: { ...line.months, [m]: v === '' || v == null ? null : Number(v) } }); }
  lineHours(l: Line) { return l.split ? Object.values(l.months).reduce((s: number, v) => s + (Number(v) || 0), 0) : Number(l.hours) || 0; }
  peopleFor(l: Line) { const used = new Set<any>(this.lines().filter((x) => x.key !== l.key).map((x) => x.employeeId)); const on = this.existingIds(); return this.people().filter((p) => !used.has(p.id) && !on.has(Number(p.id))); }
  person(id: number | null) { return this.result()?.people?.find((p: any) => p.employeeId === id); }
  warningsFor(id: number | null) { return (this.result()?.warnings || []).filter((w: any) => w.employeeId === id); }
  warnText(id: number | null) { return this.warningsFor(id).map((w: any) => `${this.monthLabel(w.month)}: ${w.planned}h planned incl. ${w.elsewhere}h on other projects, ~${w.available}h available`).join('\n'); }

  private body() {
    const rows = this.lines().filter((l) => l.employeeId).map((l) => ({
      employeeId: l.employeeId, role: l.role, plannedHours: this.lineHours(l),
      months: l.split ? Object.entries(l.months).filter(([, v]) => Number(v) > 0).map(([month, v]) => ({ month, hours: Number(v) })) : null,
    }));
    return { name: this.name.trim(), startDate: this.startDate || undefined, endDate: this.endDate || undefined, budgetAmount: Number(this.budget) || 0, rows };
  }
  changed() { clearTimeout(this.timer); this.timer = setTimeout(() => this.calculate(), 350); }
  calculate() {
    const b = this.body();
    const seq = ++this.calcSeq;
    if (!b.rows.length) { this.result.set(null); this.busy.set(false); return; }
    this.busy.set(true);
    this.http.post<any>(`${this.api}/estimate`, b).subscribe({
      next: (r) => { if (seq !== this.calcSeq) return; this.busy.set(false); this.result.set(r); },
      error: (e) => { this.busy.set(false); if (e?.status === 403) this.denied.set(true); else this.toast.error(e?.error?.message || 'Could not work out the estimate'); },
    });
  }
  // ── 12 Dec 2026: Buffer / additional costs — % of the project budget, several entries per category ──
  bufferCats = ['Travel', 'FE', 'Passive Materials', 'Hardware Materials', 'Other Expenses'];
  buffers = signal<{ key: number; cat: string; note: string; pct: number | null }[]>([]);
  private budgetTick = signal(0);
  /** The project's existing budget: the picked project's budget, else the one typed in. */
  baseBudget = computed(() => { this.budgetTick(); const ex = this.existing(); return ex ? Number(ex.budgetAmount) || 0 : Number(this.budget) || 0; });
  bufAmount(pct: number | null) { return Math.round(((Number(pct) || 0) / 100) * this.baseBudget()); }
  bufEntries(cat: string) { return this.buffers().filter((b) => b.cat === cat); }
  addBuffer(cat: string) { this.buffers.update((l) => [...l, { key: this.seq++, cat, note: '', pct: null }]); }
  removeBuffer(k: number) { this.buffers.update((l) => l.filter((b) => b.key !== k)); }
  setBuffer(k: number, p: Partial<{ note: string; pct: number | null }>) { this.buffers.update((l) => l.map((b) => (b.key === k ? { ...b, ...p } : b))); }
  catPct(cat: string) { return this.round1(this.bufEntries(cat).reduce((s, b) => s + (Number(b.pct) || 0), 0)); }
  catAmount(cat: string) { return this.bufEntries(cat).reduce((s, b) => s + this.bufAmount(b.pct), 0); }
  bufferPct = computed(() => this.round1(this.buffers().reduce((s, b) => s + (Number(b.pct) || 0), 0)));
  bufferTotal = computed(() => { this.baseBudget(); return this.buffers().reduce((s, b) => s + this.bufAmount(b.pct), 0); });
  /** Team cost (existing team + new people) — the team-hours calculation is unchanged. */
  resourceCost = computed(() => this.exCost() + this.newCost());
  estimatedTotal = computed(() => this.resourceCost() + this.bufferTotal());
  remainingBudget = computed(() => this.baseBudget() - this.estimatedTotal());
  budgetUsedPct = computed(() => (this.baseBudget() ? (this.estimatedTotal() / this.baseBudget()) * 100 : 0));
  budgetTyped() { this.budgetTick.update((n) => n + 1); this.changed(); }

  budgetPct = computed(() => Math.min(100, this.budgetUsedPct()));
  budgetTone = computed(() => { const b = this.baseBudget(); if (!b) return ''; const t = this.estimatedTotal(); return t > b ? 'over' : t / b >= 0.8 ? 'near' : 'ok'; });
  assignedCount = computed(() => this.lines().filter((l) => l.employeeId != null).length);
  totalPlannedHours = computed(() => this.lines().reduce((sum, l) => sum + this.lineHours(l), 0));
  /** Totals with the existing project included (existing + new). */
  exCount = computed(() => (this.existing()?.rows || []).length);
  exHours = computed(() => Number(this.existing()?.totalHours) || 0);
  exCost = computed(() => Number(this.existing()?.totalCost) || 0);
  newHours = computed(() => (this.result() ? Number(this.result().totalHours) || 0 : this.totalPlannedHours()));
  newCost = computed(() => (this.result() ? Number(this.result().totalCost) || 0 : 0));
  /** Add-on budget: the project's current budget + the new people's cost. */
  budgetAfter = computed(() => (Number(this.existing()?.budgetAmount) || 0) + this.newCost());
  round1(n: number) { return Math.round((Number(n) || 0) * 10) / 10; }
  money(n: any) { return '₹' + Math.round(Number(n) || 0).toLocaleString('en-IN'); }

  download() {
    const b = this.body();
    if (!b.name) { this.toast.error('Give the estimate a project name first.'); return; }
    this.downloading.set(true);
    this.http.post(`${this.api}/estimate/pdf`, { ...b, projectId: this.existing()?.project?.id || undefined }, { responseType: 'blob' }).subscribe({
      next: (blob) => {
        this.downloading.set(false);
        const a = document.createElement('a'); a.href = URL.createObjectURL(blob);
        a.download = `Resource-estimate-${b.name.replace(/[^A-Za-z0-9-]+/g, '-')}.pdf`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
      },
      error: () => { this.downloading.set(false); this.toast.error('Could not build the PDF'); },
    });
  }
  trackKey(_: number, l: Line) { return l.key; }
  reset() { this.openedId.set(null); this.targetProjectId = null; this.existing.set(null); this.appliedRecord = null; this.removedLater.set([]); this.appliedAt.set(null); this.name = ''; this.startDate = ''; this.endDate = ''; this.budget = null; this.buffers.set([]); this.budgetTick.update((n) => n + 1); this.lines.set([]); this.result.set(null); this.addLine(); }
}
