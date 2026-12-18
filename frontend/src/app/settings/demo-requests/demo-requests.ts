import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { HttpClient } from '@angular/common/http';
import { HotToastService } from '@ngneat/hot-toast';
import { AgGridAngular } from 'ag-grid-angular';
import { AllCommunityModule, ColDef, GridOptions, ModuleRegistry } from 'ag-grid-community';
import { PageHeaderComponent } from '../../shared/components/page-header/page-header';
import { environment } from '../../../environments/environment';

ModuleRegistry.registerModules([AllCommunityModule]);

interface DemoRequest {
  id: number;
  companyName: string;
  contactName: string;
  email: string;
  phone: string;
  requirement: string | null;
  sourcePage: string | null;
  status: 'NEW' | 'CONTACTED' | 'CLOSED';
  notes: string | null;
  createdAt: string;
}

const LABEL: Record<string, string> = { NEW: 'New', CONTACTED: 'Contacted', CLOSED: 'Closed' };

/** Settings › Demo requests (18 Dec 2026): "Book a demo" leads from the website. Super Admin only. */
@Component({
  selector: 'app-demo-requests',
  standalone: true,
  imports: [CommonModule, FormsModule, AgGridAngular, PageHeaderComponent],
  templateUrl: './demo-requests.html',
  styleUrls: ['./demo-requests.css'],
})
export class DemoRequestsComponent implements OnInit {
  private http = inject(HttpClient);
  private toast = inject(HotToastService);
  private base = `${environment.apiUrl}/demo-requests`;

  rows = signal<DemoRequest[]>([]);
  loading = signal(true);
  status = signal<'' | 'NEW' | 'CONTACTED' | 'CLOSED'>('');
  search = signal('');
  selected = signal<DemoRequest | null>(null);
  draftNotes = '';
  saving = signal(false);

  counts = computed(() => {
    const r = this.rows();
    return { all: r.length, NEW: r.filter(x => x.status === 'NEW').length, CONTACTED: r.filter(x => x.status === 'CONTACTED').length, CLOSED: r.filter(x => x.status === 'CLOSED').length };
  });

  filtered = computed(() => {
    const q = this.search().trim().toLowerCase();
    const st = this.status();
    return this.rows().filter(r =>
      (!st || r.status === st) &&
      (!q || [r.companyName, r.contactName, r.email, r.phone].some(v => v?.toLowerCase().includes(q))));
  });

  readonly colDefs: ColDef<DemoRequest>[] = [
    { headerName: 'Received', field: 'createdAt', width: 150, sort: 'desc', valueFormatter: p => this.when(p.value) },
    { headerName: 'Company', field: 'companyName', flex: 1.2, minWidth: 160, cellClass: 'dr-strong' },
    { headerName: 'Contact person', field: 'contactName', flex: 1, minWidth: 140 },
    { headerName: 'Email', field: 'email', flex: 1.3, minWidth: 190 },
    { headerName: 'Phone', field: 'phone', width: 140 },
    { headerName: 'Requirement', field: 'requirement', flex: 1.6, minWidth: 200, valueFormatter: p => p.value || '—', tooltipField: 'requirement' },
    {
      headerName: 'Status', field: 'status', width: 130,
      cellRenderer: (p: any) => `<span class="dr-pill dr-${String(p.value).toLowerCase()}">${LABEL[p.value] ?? p.value}</span>`,
    },
  ];

  readonly defaultColDef: ColDef = { sortable: true, resizable: true };
  readonly gridOptions: GridOptions<DemoRequest> = {
    headerHeight: 44,
    rowHeight: 52,
    suppressCellFocus: true,
    enableCellTextSelection: true,
    tooltipShowDelay: 300,
    onRowClicked: e => this.open(e.data ?? null),
    getRowClass: p => (p.data?.status === 'NEW' ? 'dr-row-new' : ''),
  };

  ngOnInit() { this.load(); }

  load() {
    this.loading.set(true);
    this.http.get<DemoRequest[]>(this.base).subscribe({
      next: r => { this.rows.set(r); this.loading.set(false); },
      error: e => { this.loading.set(false); this.toast.error(e?.error?.message || 'Could not load demo requests'); },
    });
  }

  open(r: DemoRequest | null) {
    this.selected.set(r);
    this.draftNotes = r?.notes ?? '';
  }

  save(patch: Partial<Pick<DemoRequest, 'status' | 'notes'>>) {
    const r = this.selected();
    if (!r) return;
    this.saving.set(true);
    this.http.patch<DemoRequest>(`${this.base}/${r.id}`, patch).subscribe({
      next: u => {
        this.rows.update(list => list.map(x => (x.id === u.id ? u : x)));
        this.selected.set(u);
        this.saving.set(false);
        this.toast.success('Saved');
      },
      error: e => { this.saving.set(false); this.toast.error(e?.error?.message || 'Could not save'); },
    });
  }

  label(s: string) { return LABEL[s] ?? s; }

  when(v?: string) {
    if (!v) return '—';
    const d = new Date(v);
    return d.toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  }
}
