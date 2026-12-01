import { Component, HostListener, Input, OnChanges, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { HttpClient } from '@angular/common/http';
import {
  LucideAlertTriangle,
  LucideIndianRupee,
  LucideLaptop,
  LucidePackage,
  LucideSearch,
  LucideX,
} from '@lucide/angular';
import { environment } from '../../../../environments/environment';

/** 1 Dec 2026: Assets tab on the employee profile — devices and items given to them. */
@Component({
  selector: 'app-employee-assets-tab',
  standalone: true,
  imports: [
    CommonModule,
    FormsModule,
    LucideLaptop,
    LucidePackage,
    LucideIndianRupee,
    LucideAlertTriangle,
    LucideSearch,
    LucideX,
  ],
  templateUrl: './assets-tab.html',
  styleUrls: ['./assets-tab.css'],
})
export class EmployeeAssetsTabComponent implements OnChanges {
  @Input() employeeId: number | null = null;
  private http = inject(HttpClient);
  loading = signal(false);
  error = signal('');
  data = signal<any>(null);
  filter = signal<'HELD' | 'ALL' | 'RETURNED' | 'OVERDUE'>('HELD');
  query = signal('');
  viewer = signal<string | null>(null);

  @HostListener('document:keydown.escape')
  onEscape() {
    if (this.viewer()) this.viewer.set(null);
  }

  ngOnChanges() { this.load(); }
  load() {
    if (!this.employeeId) return;
    this.loading.set(true); this.error.set('');
    this.http.get<any>(`${environment.apiUrl}/assets/employee/${this.employeeId}`).subscribe({
      next: (d) => { this.data.set(d); this.loading.set(false); },
      error: (e) => { this.error.set(e?.error?.message || 'Could not load assets'); this.loading.set(false); },
    });
  }

  private matchesFilter(status: string, f: 'HELD' | 'ALL' | 'RETURNED' | 'OVERDUE') {
    return f === 'ALL' || (f === 'HELD' && status !== 'Returned') || (f === 'RETURNED' && status === 'Returned') || (f === 'OVERDUE' && status === 'Overdue');
  }

  private matchesQuery(row: any, q: string) {
    if (!q) return true;
    const hay = `${row.name || ''} ${row.code || ''} ${row.category || ''} ${row.brand || ''} ${row.serial || ''} ${row.location || ''} ${row.notes || ''}`.toLowerCase();
    return hay.includes(q);
  }

  filterCounts = computed(() => {
    const all = [...(this.data()?.devices || []), ...(this.data()?.items || [])];
    return {
      HELD: all.filter(r => this.matchesFilter(r.status, 'HELD')).length,
      OVERDUE: all.filter(r => this.matchesFilter(r.status, 'OVERDUE')).length,
      RETURNED: all.filter(r => this.matchesFilter(r.status, 'RETURNED')).length,
      ALL: all.length,
    };
  });

  devices = computed(() => {
    const f = this.filter();
    const q = this.query().trim().toLowerCase();
    return (this.data()?.devices || []).filter((d: any) => this.matchesFilter(d.status, f) && this.matchesQuery(d, q));
  });

  items = computed(() => {
    const f = this.filter();
    const q = this.query().trim().toLowerCase();
    return (this.data()?.items || []).filter((i: any) => this.matchesFilter(i.status, f) && this.matchesQuery(i, q));
  });

  money(n: any) { return '₹' + Math.round(Number(n) || 0).toLocaleString('en-IN'); }
  statusClass(s: string) { return s === 'Overdue' ? 'st-red' : s === 'Returned' ? 'st-grey' : s === 'Part returned' ? 'st-amber' : 'st-green'; }
  metaLine(x: any): string { return [x.brand, x.serial ? 'S/N ' + x.serial : null, x.specs].filter(Boolean).join(' · ') || x.category || ''; }
}
