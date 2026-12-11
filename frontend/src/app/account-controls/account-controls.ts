import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { HttpClient } from '@angular/common/http';
import { HotToastService } from '@ngneat/hot-toast';
import { environment } from '../../environments/environment';
import { AuthService } from '../services/auth.service';
import { PageHeaderComponent } from '../shared/components/page-header/page-header';
import { SearchableSelectComponent } from '../shared/components/searchable-select/searchable-select.component';

/**
 * 10 Dec 2026: Super Admin page with two tabs —
 *  • Bank / name changes: verify and approve or reject employees' requests.
 *  • Account freeze: block a person's login between two dates (account stays Active).
 */
@Component({
  selector: 'app-account-controls',
  standalone: true,
  imports: [CommonModule, FormsModule, PageHeaderComponent, SearchableSelectComponent],
  templateUrl: './account-controls.html',
  styleUrl: './account-controls.css',
})
export class AccountControlsComponent implements OnInit {
  private http = inject(HttpClient);
  private toast = inject(HotToastService);
  private auth = inject(AuthService);
  private api = `${environment.apiUrl}/account-controls`;

  isSuper = computed(() => this.auth.currentUser()?.role === 'SUPERADMIN');
  tab = signal<'bank' | 'freeze'>('bank');

  // Bank changes
  bank = signal<any[]>([]);
  bankFilter = signal<'PENDING' | 'ALL'>('PENDING');
  bankShown = computed(() => this.bankFilter() === 'ALL' ? this.bank() : this.bank().filter((r) => r.status === 'PENDING'));
  pendingCount = computed(() => this.bank().filter((r) => r.status === 'PENDING').length);
  busy = signal<number | null>(null);

  // 11 Dec 2026 redesign: search, status filter, stat cards, freeze modal.
  q = signal('');
  freezeOpen = false;
  freezeState = signal<string | null>(null);
  bankStatus = computed(() => this.bankFilter());
  stats = computed(() => {
    const b = this.bank(), f = this.freezes();
    return {
      pending: b.filter((r) => r.status === 'PENDING').length,
      approved: b.filter((r) => r.status === 'APPROVED').length,
      frozen: f.filter((x) => x.state === 'ACTIVE').length,
      scheduled: f.filter((x) => x.state === 'SCHEDULED').length,
    };
  });
  private match(name: string, code: string) {
    const q = this.q().trim().toLowerCase();
    return !q || (name || '').toLowerCase().includes(q) || (code || '').toLowerCase().includes(q);
  }
  bankRows = computed(() => this.bankShown().filter((r) => this.match(r.employeeName, r.employeeCode)));
  freezeRows = computed(() => this.freezes().filter((f) => this.match(f.employeeName, f.employeeCode) && (!this.freezeState() || f.state === this.freezeState())));
  empOptions = computed(() => this.employees().map((e) => ({ id: e.id, name: e.name, subtitle: e.code || undefined, avatarUrl: e.avatarUrl || undefined, avatarText: this.initials(e.name), avatarColor: '#2563eb' })));
  bankLoading = signal(true);
  freezeLoading = signal(true);
  empLoading = signal(true);
  freezeStates = [{ id: 'ACTIVE', name: 'Frozen now' }, { id: 'SCHEDULED', name: 'Scheduled' }, { id: 'ENDED', name: 'Ended' }, { id: 'ENDED_EARLY', name: 'Ended early' }];
  initials(n: string) { return (n || '?').split(' ').filter(Boolean).slice(0, 2).map((x) => x[0]).join('').toUpperCase(); }
  stateLabel(s: string) { return ({ ACTIVE: 'Frozen now', SCHEDULED: 'Scheduled', ENDED: 'Ended', ENDED_EARLY: 'Ended early' } as any)[s] || s; }
  quickDays = [{ label: '1 day', days: 1 }, { label: '3 days', days: 3 }, { label: '1 week', days: 7 }, { label: '2 weeks', days: 14 }, { label: '1 month', days: 30 }];
  durationDays() {
    if (!this.form.startDate || !this.form.endDate) return 0;
    return Math.round((Date.parse(this.form.endDate) - Date.parse(this.form.startDate)) / 86400000) + 1;
  }
  setDuration(days: number) {
    const start = this.form.startDate || this.today();
    const d = new Date(Date.parse(start) + (days - 1) * 86400000);
    this.form.endDate = d.toISOString().slice(0, 10);
  }
  pickedEmp() { return this.employees().find((e) => e.id === Number(this.form.employeeId)) || null; }
  backOn() { return this.form.endDate ? new Date(Date.parse(this.form.endDate) + 86400000) : null; }
  openFreeze() { this.form = { employeeId: null, startDate: this.today(), endDate: '', reason: '' }; this.freezeOpen = true; }

  // Freezes
  freezes = signal<any[]>([]);
  employees = signal<any[]>([]);
  empSearch = '';
  form: { employeeId: number | null; startDate: string; endDate: string; reason: string } = { employeeId: null, startDate: this.today(), endDate: '', reason: '' };
  saving = false;
  empMatches = computed(() => this.employees());

  // Load straight away: on a page refresh the signed-in user arrives a moment
  // after this runs, and the server already refuses anyone but the Super Admin.
  ngOnInit() {
    this.loadBank();
    this.loadFreezes();
    // Active people only (same light list the other pickers use).
    this.http.get<any>(`${environment.apiUrl}/employees/basic-list`).subscribe({
      next: (r) => { this.employees.set((Array.isArray(r) ? r : r?.data || []).map((e: any) => ({ id: e.id, name: [e.firstName, e.lastName].filter(Boolean).join(' '), code: e.employeeCode, avatarUrl: e.avatarUrl || null }))); this.empLoading.set(false); },
      error: () => this.empLoading.set(false),
    });
  }

  today() { const d = new Date(Date.now() + 330 * 60000); return d.toISOString().slice(0, 10); }

  filteredEmployees() {
    const q = this.empSearch.trim().toLowerCase();
    const all = this.employees();
    return (q ? all.filter((e) => e.name.toLowerCase().includes(q) || String(e.code || '').toLowerCase().includes(q)) : all).slice(0, 50);
  }

  loadBank() {
    this.bankLoading.set(true);
    this.http.get<any[]>(`${this.api}/bank-changes`).subscribe({ next: (r) => { this.bank.set(r || []); this.bankLoading.set(false); }, error: () => { this.bank.set([]); this.bankLoading.set(false); } });
  }
  loadFreezes() {
    this.freezeLoading.set(true);
    this.http.get<any[]>(`${this.api}/freezes`).subscribe({ next: (r) => { this.freezes.set(r || []); this.freezeLoading.set(false); }, error: () => { this.freezes.set([]); this.freezeLoading.set(false); } });
  }

  changed(r: any, k: 'FirstName' | 'LastName' | 'BankName' | 'AccountNumber' | 'Ifsc') { return r['new' + k] !== null && r['new' + k] !== undefined; }
  mask(v: string | null) { if (!v) return '—'; const s = String(v); return s.length <= 4 ? s : '•••• ' + s.slice(-4); }

  approve(r: any) {
    if (!confirm(`Approve and save the new details for ${r.employeeName}?${r.warnings?.length ? '\n\nWarnings:\n• ' + r.warnings.join('\n• ') : ''}`)) return;
    this.busy.set(r.id);
    this.http.patch(`${this.api}/bank-changes/${r.id}/approve`, {}).subscribe({
      next: () => { this.busy.set(null); this.toast.success('Approved and saved'); this.loadBank(); },
      error: (e) => { this.busy.set(null); this.toast.error(e?.error?.message || 'Could not approve'); },
    });
  }
  reject(r: any) {
    const reason = prompt(`Reason for rejecting ${r.employeeName}'s request:`);
    if (!reason?.trim()) return;
    this.busy.set(r.id);
    this.http.patch(`${this.api}/bank-changes/${r.id}/reject`, { reason }).subscribe({
      next: () => { this.busy.set(null); this.toast.success('Rejected'); this.loadBank(); },
      error: (e) => { this.busy.set(null); this.toast.error(e?.error?.message || 'Could not reject'); },
    });
  }

  freeze() {
    const f = this.form;
    if (!f.employeeId || !f.startDate || !f.endDate || !f.reason.trim()) { this.toast.error('Pick a person, both dates and a reason.'); return; }
    const who = this.employees().find((e) => e.id === Number(f.employeeId))?.name || 'this person';
    if (!confirm(`Freeze ${who}'s login from ${f.startDate} to ${f.endDate}?\nThey will not be able to log in during these dates.`)) return;
    this.saving = true;
    this.http.post(`${this.api}/freezes`, { ...f, employeeId: Number(f.employeeId) }).subscribe({
      next: () => { this.saving = false; this.freezeOpen = false; this.toast.success('Account frozen'); this.form = { employeeId: null, startDate: this.today(), endDate: '', reason: '' }; this.empSearch = ''; this.loadFreezes(); },
      error: (e) => { this.saving = false; this.toast.error(e?.error?.message || 'Could not freeze'); },
    });
  }
  endEarly(f: any) {
    if (!confirm(`Unfreeze ${f.employeeName} now? They can log in again straight away.`)) return;
    this.busy.set(f.id);
    this.http.patch(`${this.api}/freezes/${f.id}/end`, {}).subscribe({
      next: () => { this.busy.set(null); this.toast.success('Unfrozen'); this.loadFreezes(); },
      error: (e) => { this.busy.set(null); this.toast.error(e?.error?.message || 'Could not unfreeze'); },
    });
  }
}
