import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { HttpClient } from '@angular/common/http';
import { HotToastService } from '@ngneat/hot-toast';
import { environment } from '../../../environments/environment';
import { EmployeeService } from '../../services/employee.service';
import { SearchableSelectComponent, SearchableSelectOption } from '../../shared/components/searchable-select/searchable-select.component';
import { PageHeaderComponent } from '../../shared/components/page-header/page-header';

type Line = { key: number; employeeId: number | null; role: string; hours: number | null; split: boolean; months: Record<string, number | null> };

/**
 * Point 21 (2 Dec 2026): resource estimate — preview only, nothing is saved.
 * Super Admin and project managers; the server checks both.
 */
@Component({
  selector: 'app-resource-estimate',
  standalone: true,
  imports: [CommonModule, FormsModule, SearchableSelectComponent, PageHeaderComponent],
  templateUrl: './resource-estimate.html',
  styleUrls: ['./resource-estimate.css'],
})
export class ResourceEstimateComponent implements OnInit {
  private http = inject(HttpClient);
  private toast = inject(HotToastService);
  private employeesApi = inject(EmployeeService);
  private api = `${environment.apiUrl}/projects`;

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

  ngOnInit() {
    this.employeesApi.getEmployeesBasicList().subscribe({
      next: (list: any[]) => this.people.set((list || []).map((e: any) => ({ id: e.id, name: `${e.firstName} ${e.lastName || ''}`.trim(), subtitle: [e.employeeCode, e.designation?.name].filter(Boolean).join(' · '), avatarUrl: e.avatarUrl || undefined, avatarText: (e.firstName || '?')[0] }))),
      error: () => undefined,
    });
    this.addLine();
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
  peopleFor(l: Line) { const used = new Set(this.lines().filter((x) => x.key !== l.key).map((x) => x.employeeId)); return this.people().filter((p) => !used.has(p.id)); }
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
    if (!b.rows.length) { this.result.set(null); return; }
    this.busy.set(true);
    this.http.post<any>(`${this.api}/estimate`, b).subscribe({
      next: (r) => { this.busy.set(false); this.result.set(r); },
      error: (e) => { this.busy.set(false); if (e?.status === 403) this.denied.set(true); else this.toast.error(e?.error?.message || 'Could not work out the estimate'); },
    });
  }
  budgetPct = computed(() => { const r = this.result(); return r?.budget ? Math.min(100, (r.totalCost / r.budget) * 100) : 0; });
  budgetTone = computed(() => { const r = this.result(); if (!r?.budget) return ''; return r.totalCost > r.budget ? 'over' : r.totalCost / r.budget >= 0.8 ? 'near' : 'ok'; });
  assignedCount = computed(() => this.lines().filter((l) => l.employeeId != null).length);
  totalPlannedHours = computed(() => this.lines().reduce((sum, l) => sum + this.lineHours(l), 0));
  money(n: any) { return '₹' + Math.round(Number(n) || 0).toLocaleString('en-IN'); }

  download() {
    const b = this.body();
    if (!b.name) { this.toast.error('Give the estimate a project name first.'); return; }
    if (!b.rows.length) { this.toast.error('Add at least one person.'); return; }
    this.downloading.set(true);
    this.http.post(`${this.api}/estimate/pdf`, b, { responseType: 'blob' }).subscribe({
      next: (blob) => {
        this.downloading.set(false);
        const a = document.createElement('a'); a.href = URL.createObjectURL(blob);
        a.download = `Resource-estimate-${b.name.replace(/[^A-Za-z0-9-]+/g, '-')}.pdf`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
      },
      error: () => { this.downloading.set(false); this.toast.error('Could not build the PDF'); },
    });
  }
  trackKey(_: number, l: Line) { return l.key; }
  reset() { this.name = ''; this.startDate = ''; this.endDate = ''; this.budget = null; this.lines.set([]); this.result.set(null); this.addLine(); }
}
