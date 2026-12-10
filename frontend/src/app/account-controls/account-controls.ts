import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { HttpClient } from '@angular/common/http';
import { HotToastService } from '@ngneat/hot-toast';
import { environment } from '../../environments/environment';
import { AuthService } from '../services/auth.service';

/**
 * 10 Dec 2026: Super Admin page with two tabs —
 *  • Bank / name changes: verify and approve or reject employees' requests.
 *  • Account freeze: block a person's login between two dates (account stays Active).
 */
@Component({
  selector: 'app-account-controls',
  standalone: true,
  imports: [CommonModule, FormsModule],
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

  // Freezes
  freezes = signal<any[]>([]);
  employees = signal<any[]>([]);
  empSearch = '';
  form: { employeeId: number | null; startDate: string; endDate: string; reason: string } = { employeeId: null, startDate: this.today(), endDate: '', reason: '' };
  saving = false;
  empMatches = computed(() => this.employees());

  ngOnInit() {
    if (!this.isSuper()) return;
    this.loadBank();
    this.loadFreezes();
    this.http.get<any>(`${environment.apiUrl}/employees`, { params: { limit: '1000' } }).subscribe({
      next: (r) => this.employees.set((Array.isArray(r) ? r : r?.data || []).map((e: any) => ({ id: e.id, name: [e.firstName, e.lastName].filter(Boolean).join(' '), code: e.employeeCode }))),
    });
  }

  today() { const d = new Date(Date.now() + 330 * 60000); return d.toISOString().slice(0, 10); }

  filteredEmployees() {
    const q = this.empSearch.trim().toLowerCase();
    const all = this.employees();
    return (q ? all.filter((e) => e.name.toLowerCase().includes(q) || String(e.code || '').toLowerCase().includes(q)) : all).slice(0, 50);
  }

  loadBank() {
    this.http.get<any[]>(`${this.api}/bank-changes`).subscribe({ next: (r) => this.bank.set(r || []), error: () => this.bank.set([]) });
  }
  loadFreezes() {
    this.http.get<any[]>(`${this.api}/freezes`).subscribe({ next: (r) => this.freezes.set(r || []), error: () => this.freezes.set([]) });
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
      next: () => { this.saving = false; this.toast.success('Account frozen'); this.form = { employeeId: null, startDate: this.today(), endDate: '', reason: '' }; this.empSearch = ''; this.loadFreezes(); },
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
