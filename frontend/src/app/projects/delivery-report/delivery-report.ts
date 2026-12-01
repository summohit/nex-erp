import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterModule } from '@angular/router';
import { HttpClient } from '@angular/common/http';
import { environment } from '../../../environments/environment';

/**
 * Point 22 (1 Dec 2026): delivery report — internal, Super Admin only.
 * /delivery-report            → all projects for a period
 * /delivery-report?project=ID → one project in detail
 */
type Preset = 'TODAY' | 'THIS_WEEK' | 'LAST_WEEK' | 'THIS_MONTH' | 'LAST_MONTH' | 'CUSTOM';
const HEALTH: Record<string, { label: string; cls: string }> = {
  'over-budget': { label: 'Over budget', cls: 'h-red' }, overdue: { label: 'Past deadline', cls: 'h-red' },
  'at-risk': { label: 'At risk', cls: 'h-amber' }, 'near-budget': { label: 'Near budget', cls: 'h-amber' },
  'on-track': { label: 'On track', cls: 'h-green' }, closed: { label: 'Closed', cls: 'h-grey' },
};

@Component({
  selector: 'app-delivery-report',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterModule],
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
  from = signal('');
  to = signal('');
  loading = signal(false);
  error = signal('');
  summary = signal<any>(null);
  report = signal<any>(null);
  projects = signal<{ id: number; name: string; key: string }[]>([]);
  presets: { id: Preset; label: string }[] = [
    { id: 'TODAY', label: 'Today' }, { id: 'THIS_WEEK', label: 'This week' }, { id: 'LAST_WEEK', label: 'Last week' },
    { id: 'THIS_MONTH', label: 'This month' }, { id: 'LAST_MONTH', label: 'Last month' }, { id: 'CUSTOM', label: 'Custom' },
  ];
  health(h: string) { return HEALTH[h] || { label: h, cls: 'h-grey' }; }

  private ist(d = new Date()) { return new Date(d.getTime() + 330 * 60000); }
  private ymd(d: Date) { return d.toISOString().slice(0, 10); }

  ngOnInit() {
    this.route.queryParamMap.subscribe((q) => {
      const p = Number(q.get('project')) || null;
      this.projectId.set(p);
      const f = q.get('from'), t = q.get('to');
      if (f && t) { this.from.set(f); this.to.set(t); this.preset.set((q.get('preset') as Preset) || 'CUSTOM'); }
      else this.applyPreset(this.preset(), false);
      this.load();
    });
    this.http.get<any>(`${this.api}/reports/delivery`, { params: { from: this.ymd(this.ist()), to: this.ymd(this.ist()), includeClosed: 'true' } })
      .subscribe({ next: (r) => this.projects.set((r?.rows || []).map((x: any) => ({ id: x.id, name: x.name, key: x.key })).sort((a: any, b: any) => a.name.localeCompare(b.name))), error: () => undefined });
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
    this.router.navigate([], { relativeTo: this.route, queryParams: { project: this.projectId() || null, from: this.from(), to: this.to(), preset: this.preset() }, replaceUrl: true });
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
