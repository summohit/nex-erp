import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterModule } from '@angular/router';
import { HttpClient } from '@angular/common/http';
import { SearchableSelectComponent, SearchableSelectOption } from '../../shared/components/searchable-select/searchable-select.component';
import { PageHeaderComponent } from '../../shared/components/page-header/page-header';
import {
  LucideAlertTriangle,
  LucideArrowLeft,
  LucideCheckCircle,
  LucideClock,
  LucideExternalLink,
  LucideIndianRupee,
  LucidePrinter,
  LucideSearch,
  LucideX,
} from '@lucide/angular';
import { environment } from '../../../environments/environment';

/**
 * Point 22 (1 Dec 2026): delivery report — internal, Super Admin only.
 * /delivery-report            → all projects for a period
 * /delivery-report?project=ID → one project in detail
 */
type Preset = 'TODAY' | 'THIS_WEEK' | 'LAST_WEEK' | 'THIS_MONTH' | 'LAST_MONTH' | 'CUSTOM';
type CardFilter = 'hours' | 'cost' | 'done' | 'overdue';
const HEALTH: Record<string, { label: string; cls: string }> = {
  'over-budget': { label: 'Over budget', cls: 'h-red' }, overdue: { label: 'Past deadline', cls: 'h-red' },
  'at-risk': { label: 'At risk', cls: 'h-amber' }, 'near-budget': { label: 'Near budget', cls: 'h-amber' },
  'on-track': { label: 'On track', cls: 'h-green' }, closed: { label: 'Closed', cls: 'h-grey' },
};

/** #15: problem projects first in the picker. */
const RANK: Record<string, number> = { 'over-budget': 0, overdue: 1, 'at-risk': 2, 'near-budget': 3, 'on-track': 4, closed: 5 };
const BADGE: Record<string, SearchableSelectOption['badgeType']> = { 'h-red': 'danger', 'h-amber': 'warning', 'h-green': 'success', 'h-grey': 'neutral' };

@Component({
  selector: 'app-delivery-report',
  standalone: true,
  imports: [
    CommonModule,
    FormsModule,
    RouterModule,
    SearchableSelectComponent,
    PageHeaderComponent,
    LucideClock,
    LucideIndianRupee,
    LucideCheckCircle,
    LucideAlertTriangle,
    LucidePrinter,
    LucideArrowLeft,
    LucideExternalLink,
    LucideSearch,
    LucideX,
  ],
  templateUrl: './delivery-report.html',
  styleUrls: ['./delivery-report.css'],
})
export class DeliveryReportComponent implements OnInit {
  private http = inject(HttpClient);
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private api = `${environment.apiUrl}/projects`;

  projectId = signal<number | null>(null);
  preset = signal<Preset>('THIS_WEEK');
  dateMenuOpen = signal(false);
  from = signal('');
  to = signal('');
  loading = signal(false);
  error = signal('');
  summary = signal<any>(null);
  report = signal<any>(null);
  projects = signal<{ id: number; name: string; key: string; health: string }[]>([]);
  presets: { id: Preset; label: string }[] = [
    { id: 'TODAY', label: 'Today' },
    { id: 'THIS_WEEK', label: 'This week' },
    { id: 'LAST_WEEK', label: 'Last week' },
    { id: 'THIS_MONTH', label: 'This month' },
    { id: 'LAST_MONTH', label: 'Last month' },
    { id: 'CUSTOM', label: 'Custom range…' },
  ];
  presetSummary = computed(() => {
    const p = this.preset();
    if (p === 'CUSTOM') {
      const fmt = (ymd: string) => ymd ? new Date(ymd + 'T00:00:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '';
      const a = fmt(this.from()), b = fmt(this.to());
      return a && b && a !== b ? `${a} – ${b}` : (a || b || 'Custom range');
    }
    return this.presets.find(x => x.id === p)?.label ?? 'This week';
  });
  selectPreset(p: Preset) {
    if (p === 'CUSTOM') {
      this.preset.set('CUSTOM');
      return;
    }
    this.applyPreset(p, true);
    this.dateMenuOpen.set(false);
  }
  applyCustomRange() {
    this.dateMenuOpen.set(false);
    this.go();
  }
  /** #15: searchable picker options — All projects on top, then each project with its health. */
  pickerOptions = computed<SearchableSelectOption[]>(() => [
    { id: 0, name: 'All projects', subtitle: 'Every project for the period' },
    ...this.projects().map((p) => { const h = this.health(p.health); return { id: p.id, name: p.name, subtitle: p.key, badge: h.label, badgeType: BADGE[h.cls] || 'neutral' }; }),
  ]);
  health(h: string) { return HEALTH[h] || { label: h, cls: 'h-grey' }; }

  private ist(d = new Date()) { return new Date(d.getTime() + 330 * 60000); }
  private ymd(d: Date) { return d.toISOString().slice(0, 10); }

  ngOnInit() {
    this.route.queryParamMap.subscribe((q) => {
      const p = Number(q.get('project')) || null;
      const tb = q.get('tab') as any; this.tab.set(['over', 'late', 'risk', 'ok'].includes(tb) ? tb : 'all');
      const rawCd = q.get('card') as string | null;
      const cd = rawCd === 'active' ? 'hours' : rawCd;
      this.card.set(['hours', 'cost', 'done', 'overdue'].includes(cd || '') ? (cd as CardFilter) : null);
      this.projectId.set(p);
      const f = q.get('from'), t = q.get('to');
      if (f && t) { this.from.set(f); this.to.set(t); this.preset.set((q.get('preset') as Preset) || 'CUSTOM'); }
      else this.applyPreset(this.preset(), false);
      this.load();
    });
    this.http.get<any>(`${this.api}/reports/delivery`, { params: { from: this.ymd(this.ist()), to: this.ymd(this.ist()), includeClosed: 'true' } })
      .subscribe({ next: (r) => this.projects.set((r?.rows || []).map((x: any) => ({ id: x.id, name: x.name, key: x.key, health: x.health })).sort((a: any, b: any) => (RANK[a.health] ?? 9) - (RANK[b.health] ?? 9) || a.name.localeCompare(b.name))), error: () => undefined });
  }

  applyPreset(p: Preset, navigate = true) {
    this.preset.set(p);
    if (p !== 'CUSTOM') {
      const now = this.ist(); const day = (now.getUTCDay() + 6) % 7; // Monday = 0
      const d = (n: number) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + n));
      let f: Date, t: Date;
      if (p === 'TODAY') { f = d(0); t = d(0); }
      else if (p === 'THIS_WEEK') { f = d(-day); t = d(0); }
      else if (p === 'LAST_WEEK') { f = d(-day - 7); t = d(-day - 1); }
      else if (p === 'THIS_MONTH') { f = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)); t = d(0); }
      else { f = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1)); t = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 0)); }
      this.from.set(this.ymd(f)); this.to.set(this.ymd(t));
    }
    if (navigate) this.go();
  }

  go() {
    this.router.navigate([], { relativeTo: this.route, queryParams: { project: this.projectId() || null, from: this.from(), to: this.to(), preset: this.preset(), tab: this.tab() === 'all' ? null : this.tab(), card: this.card() }, replaceUrl: true });
  }
  pickProject(id: any) { this.projectId.set(Number(id) || null); this.go(); }
  openProject(id: number) { this.projectId.set(id); this.go(); }

  load() {
    if (!this.from() || !this.to()) return;
    this.loading.set(true); this.error.set('');
    const params = { from: this.from(), to: this.to() };
    const id = this.projectId();
    const req = id ? this.http.get<any>(`${this.api}/${id}/report`, { params }) : this.http.get<any>(`${this.api}/reports/delivery`, { params });
    req.subscribe({
      next: (r) => { this.loading.set(false); if (id) { this.report.set(r); this.summary.set(null); } else { this.summary.set(r); this.report.set(null); } },
      error: (e) => { this.loading.set(false); this.error.set(e?.error?.message || 'Could not load the report'); },
    });
  }

  // ── 1 Dec 2026 (#13): health tabs, sorting, gauge, charts ──
  tab = signal<'all' | 'over' | 'late' | 'risk' | 'ok'>('all');
  sortKey = signal<string>('');
  sortDir = signal<1 | -1>(1);
  collapsed = signal<Record<string, boolean>>({});
  private tabOf(h: string) { return h === 'over-budget' ? 'over' : h === 'overdue' ? 'late' : (h === 'at-risk' || h === 'near-budget') ? 'risk' : h === 'on-track' ? 'ok' : 'other'; }
  /** #14: top KPI cards as distinct interactive filters (one at a time). */
  card = signal<CardFilter | null>(null);
  searchQuery = signal('');
  private matchesCard(r: any, c: CardFilter) {
    if (c === 'hours') return (Number(r.hoursInPeriod) || 0) > 0;
    if (c === 'cost') return (Number(r.spentInPeriod) || 0) > 0;
    if (c === 'done') return (Number(r.doneInPeriod) || 0) > 0;
    return (Number(r.overdue) || 0) > 0;
  }
  cardCount(c: CardFilter) {
    return (this.summary()?.rows || []).filter((r: any) => this.matchesCard(r, c)).length;
  }
  private cardRows() {
    const rows = this.summary()?.rows || [];
    const c = this.card();
    const q = this.searchQuery().trim().toLowerCase();
    return rows.filter((r: any) =>
      (!c || this.matchesCard(r, c)) &&
      (!q || `${r.name || ''} ${r.key || ''} ${r.lead || ''}`.toLowerCase().includes(q))
    );
  }
  setCard(c: CardFilter) { this.card.set(this.card() === c ? null : c); this.go(); }
  setTab(k: any) { this.tab.set(k); this.go(); }
  clearFilters() { this.tab.set('all'); this.card.set(null); this.searchQuery.set(''); this.go(); }
  tabLabel: Record<string, string> = { over: 'Over budget', late: 'Past deadline', risk: 'At risk', ok: 'On track' };
  cardLabel: Record<CardFilter, string> = {
    hours: 'with hours logged in period',
    cost: 'with cost in period',
    done: 'with tasks done in period',
    overdue: 'with overdue tasks',
  };
  jumpToSection(sectionId: string, foldKey?: string) {
    if (foldKey && !this.isOpen(foldKey)) this.toggle(foldKey);
    setTimeout(() => document.getElementById(sectionId)?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 30);
  }
  tabCount(k: string) { const rows = this.cardRows(); return k === 'all' ? rows.length : rows.filter((r: any) => this.tabOf(r.health) === k).length; }
  shownRows = computed(() => {
    let rows = [...this.cardRows()];
    const k = this.tab(); if (k !== 'all') rows = rows.filter((r: any) => this.tabOf(r.health) === k);
    const sk = this.sortKey(), d = this.sortDir();
    if (sk) rows.sort((a: any, b: any) => { const x = sk === 'used' ? (a.budget ? a.spent / a.budget : -1) : a[sk], y = sk === 'used' ? (b.budget ? b.spent / b.budget : -1) : b[sk];
      return (typeof x === 'string' ? String(x).localeCompare(String(y)) : (Number(x ?? -Infinity) - Number(y ?? -Infinity))) * d; });
    return rows;
  });
  shownTotals = computed(() => {
    const r = this.shownRows(); const s = (k: string) => r.reduce((t: number, x: any) => t + (Number(x[k]) || 0), 0);
    return { budget: s('budget'), spent: s('spent'), hours: s('hoursInPeriod'), cost: s('spentInPeriod'), done: s('doneInPeriod'), tasksDone: s('tasksDone'), tasks: s('tasksTotal'), overdue: s('overdue') };
  });
  sortBy(k: string) { if (this.sortKey() === k) this.sortDir.set(this.sortDir() === 1 ? -1 : 1); else { this.sortKey.set(k); this.sortDir.set(k === 'name' || k === 'lead' ? 1 : -1); } }
  arrow(k: string) { return this.sortKey() === k ? (this.sortDir() === 1 ? '▲' : '▼') : ''; }
  usedTone(spent: number, budget: number) { const p = budget ? spent / budget : 0; return p > 1 ? 'over' : p >= 0.8 ? 'near' : 'ok'; }
  toggle(k: string) { this.collapsed.update((m) => ({ ...m, [k]: !m[k] })); }
  isOpen(k: string) { return !this.collapsed()[k]; }
  /** Half-circle gauge: CSS conic gradient over 180°. */
  gauge(spent: number, budget: number) {
    const p = budget ? Math.min(1, spent / budget) : 0; const c = spent > budget ? '#ef4444' : p >= 0.8 ? '#f59e0b' : '#22c55e';
    return `conic-gradient(from -90deg at 50% 100%, ${c} 0deg ${p * 180}deg, #e2e8f0 ${p * 180}deg 180deg, transparent 180deg)`;
  }
  donut(done: number, total: number) { const p = total ? done / total : 0; return `conic-gradient(#2563eb 0 ${p * 360}deg, #e2e8f0 ${p * 360}deg 360deg)`; }
  maxHours = computed(() => Math.max(1, ...((this.report()?.hours || []).map((h: any) => Math.max(h.planned || 0, h.loggedAll || 0)))));
  initials(n?: string | null) { return (n || '?').split(' ').filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase(); }
  unratedPeopleNames() { return this.unratedPeople().map((h: any) => h.name).join(', '); }
  unratedPeople = computed(() => (this.report()?.hours || []).filter((h: any) => h.unratedInPeriod > 0 || h.unratedAll > 0));

  print() { window.print(); }
  money(n: any) { const v = Number(n) || 0; return (v < 0 ? '−₹' : '₹') + Math.round(Math.abs(v)).toLocaleString('en-IN'); }
  hrs(n: any) { const v = Number(n) || 0; return `${Math.round(v * 10) / 10}h`; }
  pct(a: number, b: number) { return b > 0 ? Math.min(100, Math.round((a / b) * 100)) : 0; }
  periodLabel = computed(() => this.from() === this.to() ? this.from() : `${this.from()} → ${this.to()}`);
  /** Group done tasks by phase (or milestone). */
  groupBy(list: any[], key: 'phase' | 'milestone') {
    const m = new Map<string, any[]>();
    for (const t of list || []) { const k = t[key] || (key === 'phase' ? 'No phase' : 'No milestone'); m.set(k, [...(m.get(k) || []), t]); }
    return [...m.entries()].map(([name, items]) => ({ name, items }));
  }
}
