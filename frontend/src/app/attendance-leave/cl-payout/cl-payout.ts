import { Component, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { HotToastService } from '@ngneat/hot-toast';
import { LeavesService } from '../../services/leaves';
import { AuthService } from '../../services/auth.service';

/**
 * #23 (23 Nov 2026): December CL payout.
 * Employee: request payment for unused CL (December only).
 * HR / Super Admin: approve or reject; paid on next month's payslip.
 */
@Component({
  selector: 'app-cl-payout',
  standalone: true,
  imports: [CommonModule, FormsModule],
  template: `
  <!-- Employee card -->
  <section class="clp-card" *ngIf="mine()?.enabled && (mine()?.window || openMine())">
    <div class="clp-head">
      <div>
        <h3>Year-end CL payout {{ mine()?.year }}</h3>
        <p *ngIf="mine()?.window">Get paid for your unused Casual Leave. Approved payouts are paid with your January salary (Gross ÷ working days × days).</p>
      </div>
      <span class="clp-left"><b>{{ mine()?.clLeft }}</b> CL left</span>
    </div>

    <div class="clp-mine" *ngIf="openMine() as r">
      <span class="clp-pill" [ngClass]="r.status.toLowerCase()">{{ statusLabel(r.status) }}</span>
      <span>{{ r.days }} day(s) of CL ({{ r.year }})</span>
      <span *ngIf="r.status !== 'PAID'">· est. {{ r.estAmount | currency:'INR':'symbol':'1.0-0' }}</span>
      <span *ngIf="r.status === 'PAID'">· paid {{ r.paidAmount | currency:'INR':'symbol':'1.0-0' }} for {{ r.paidDays }} day(s)</span>
      <span *ngIf="r.status === 'APPROVED'">· with {{ monthName(r.payMonth) }} {{ r.payYear }} salary</span>
      <span *ngIf="r.status === 'REJECTED' && r.decisionNote">· {{ r.decisionNote }}</span>
      <button type="button" class="clp-btn" *ngIf="r.status === 'PENDING'" (click)="cancel(r.id)">Cancel request</button>
    </div>

    <div class="clp-form" *ngIf="mine()?.canRequest">
      <label>Days to be paid
        <input type="number" class="form-control" min="0.5" step="0.5" [max]="mine()?.clLeft" [(ngModel)]="days">
      </label>
      <label class="clp-note">Note (optional)
        <input type="text" class="form-control" maxlength="500" [(ngModel)]="note" placeholder="Anything HR should know">
      </label>
      <span class="clp-est" *ngIf="mine()?.estRatePerDay">≈ {{ (mine()!.estRatePerDay * (days || 0)) | currency:'INR':'symbol':'1.0-0' }} (estimate)</span>
      <button type="button" class="clp-btn primary" [disabled]="busy()" (click)="request()">{{ busy() ? 'Sending…' : 'Request payout' }}</button>
    </div>
  </section>

  <!-- HR panel -->
  <section class="clp-card" *ngIf="isDecider() && (hrRows().length || mine()?.window)">
    <div class="clp-head">
      <div>
        <h3>CL payout requests <span class="clp-badge" *ngIf="pendingCount()">{{ pendingCount() }} pending</span></h3>
        <p>Only HR approves. Payroll pays the approved days still unused, at Gross ÷ working days, on the pay month's payslip.</p>
      </div>
      <select class="form-control clp-filter" [ngModel]="hrStatus()" (ngModelChange)="hrStatus.set($event)">
        <option value="">All</option><option value="PENDING">Pending</option><option value="APPROVED">Approved</option>
        <option value="PAID">Paid</option><option value="REJECTED">Rejected</option><option value="CANCELLED">Cancelled</option>
      </select>
    </div>
    <div class="clp-empty" *ngIf="!hrFiltered().length">No requests{{ hrStatus() ? ' with this status' : '' }}.</div>
    <div class="clp-table-wrap" *ngIf="hrFiltered().length">
      <table class="clp-table">
        <thead><tr><th>Employee</th><th>Year</th><th>Days</th><th>Estimate</th><th>Pay month</th><th>Status</th><th>Decided by</th><th></th></tr></thead>
        <tbody>
          <tr *ngFor="let r of hrFiltered()">
            <td><b>{{ r.employee?.firstName }} {{ r.employee?.lastName }}</b><small>{{ r.employee?.employeeCode }}{{ r.employee?.department?.name ? ' · ' + r.employee.department.name : '' }}</small><small *ngIf="r.note">“{{ r.note }}”</small></td>
            <td>{{ r.year }}</td>
            <td>{{ r.days }}<small *ngIf="r.paidDays != null">paid {{ r.paidDays }}</small></td>
            <td>{{ r.estAmount | currency:'INR':'symbol':'1.0-0' }}<small *ngIf="r.paidAmount != null">paid {{ r.paidAmount | currency:'INR':'symbol':'1.0-0' }}</small></td>
            <td>{{ monthName(r.payMonth) }} {{ r.payYear }}</td>
            <td><span class="clp-pill" [ngClass]="r.status.toLowerCase()">{{ statusLabel(r.status) }}</span><small *ngIf="r.decisionNote">{{ r.decisionNote }}</small></td>
            <td>{{ r.decidedByName || '—' }}<small *ngIf="r.decidedAt">{{ r.decidedAt | date:'d MMM y, h:mm a' }}</small></td>
            <td class="clp-actions">
              <ng-container *ngIf="r.status === 'PENDING'">
                <button type="button" class="clp-btn primary" (click)="decide(r, 'APPROVE')">Approve</button>
                <button type="button" class="clp-btn danger" (click)="decide(r, 'REJECT')">Reject</button>
              </ng-container>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  </section>`,
  styles: [`
    .clp-card { border: 1px solid #E2E8F0; border-radius: 14px; background: #FFF; padding: 16px 18px; margin: 0 0 14px; display: flex; flex-direction: column; gap: 12px; }
    .clp-head { display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; flex-wrap: wrap; }
    .clp-head h3 { margin: 0; font-size: 15px; color: #0F172A; display: flex; align-items: center; gap: 8px; }
    .clp-head p { margin: 4px 0 0; color: #64748B; font-size: 12.5px; max-width: 640px; }
    .clp-left { background: #EFF6FF; color: #1D4ED8; border-radius: 999px; padding: 6px 12px; font-size: 13px; }
    .clp-badge { background: #F59E0B; color: #FFF; border-radius: 999px; padding: 1px 8px; font-size: 11px; font-weight: 700; }
    .clp-mine { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; font-size: 13px; color: #334155; }
    .clp-form { display: flex; flex-wrap: wrap; gap: 12px; align-items: flex-end; }
    .clp-form label { display: flex; flex-direction: column; gap: 4px; font-size: 12.5px; font-weight: 600; color: #334155; }
    .clp-form input[type=number] { width: 120px; height: 38px; }
    .clp-note { flex: 1; min-width: 220px; }
    .clp-note input { height: 38px; }
    .clp-est { color: #047857; font-weight: 700; font-size: 13px; padding-bottom: 9px; }
    .clp-btn { border: 1px solid #CBD5E1; background: #FFF; color: #334155; border-radius: 8px; padding: 7px 12px; font-size: 12.5px; font-weight: 600; cursor: pointer; white-space: nowrap; }
    .clp-btn.primary { background: #2563EB; border-color: #2563EB; color: #FFF; }
    .clp-btn.danger { color: #B91C1C; border-color: #FCA5A5; }
    .clp-btn:disabled { opacity: .6; }
    .clp-filter { width: 150px; height: 36px; }
    .clp-empty { color: #94A3B8; font-size: 13px; padding: 8px 0; }
    .clp-table-wrap { overflow-x: auto; }
    .clp-table { width: 100%; border-collapse: collapse; font-size: 13px; }
    .clp-table th { text-align: left; padding: 8px 10px; background: #F8FAFC; color: #64748B; font-size: 11.5px; text-transform: uppercase; white-space: nowrap; }
    .clp-table td { padding: 9px 10px; border-top: 1px solid #EEF2F7; color: #334155; vertical-align: top; }
    .clp-table td small { display: block; color: #94A3B8; font-size: 11.5px; }
    .clp-actions { display: flex; gap: 6px; }
    .clp-pill { display: inline-block; padding: 2px 9px; border-radius: 999px; font-size: 11.5px; font-weight: 700; background: #F1F5F9; color: #475569; }
    .clp-pill.pending { background: #FFFBEB; color: #B45309; }
    .clp-pill.approved { background: #EFF6FF; color: #1D4ED8; }
    .clp-pill.paid { background: #ECFDF5; color: #047857; }
    .clp-pill.rejected { background: #FEF2F2; color: #B91C1C; }
  `],
})
export class ClPayoutComponent {
  private api = inject(LeavesService);
  private auth = inject(AuthService);
  private toast = inject(HotToastService);

  mine = signal<any>(null);
  hrRows = signal<any[]>([]);
  hrStatus = signal('');
  busy = signal(false);
  days: number | null = null;
  note = '';

  isDecider = computed(() => ['HR', 'SUPERADMIN', 'SUPER_ADMIN'].includes(String(this.auth.currentUser()?.role || '').toUpperCase()));
  openMine = computed(() => (this.mine()?.requests || []).find((r: any) => r.year === this.mine()?.year && r.status !== 'CANCELLED') || null);
  pendingCount = computed(() => this.hrRows().filter(r => r.status === 'PENDING').length);
  hrFiltered = computed(() => this.hrRows().filter(r => !this.hrStatus() || r.status === this.hrStatus()));

  constructor() { this.load(); }

  load() {
    this.api.clPayoutMine().subscribe({
      next: (m) => { this.mine.set(m); if (this.days == null && m?.clLeft) this.days = m.clLeft; },
      error: () => this.mine.set(null),
    });
    // Non-HR get 403 here; that just means no HR panel.
    this.api.clPayoutList().subscribe({ next: (rows) => this.hrRows.set(rows || []), error: () => this.hrRows.set([]) });
  }

  request() {
    const d = Number(this.days);
    if (!(d > 0)) { this.toast.error('Enter the days to be paid.'); return; }
    this.busy.set(true);
    this.api.clPayoutRequest({ days: d, note: this.note.trim() || undefined }).subscribe({
      next: () => { this.busy.set(false); this.note = ''; this.toast.success('Payout request sent to HR'); this.load(); },
      error: (e) => { this.busy.set(false); this.toast.error(e?.error?.message || 'Could not send the request'); },
    });
  }

  cancel(id: number) {
    if (!confirm('Cancel this payout request?')) return;
    this.api.clPayoutCancel(id).subscribe({
      next: () => { this.toast.success('Request cancelled'); this.load(); },
      error: (e) => this.toast.error(e?.error?.message || 'Could not cancel'),
    });
  }

  decide(r: any, action: 'APPROVE' | 'REJECT') {
    let note: string | undefined;
    if (action === 'REJECT') {
      const n = prompt('Reason for rejecting this payout:');
      if (!n || !n.trim()) return;
      note = n.trim();
    } else if (!confirm(`Approve payout of ${r.days} CL day(s) for ${r.employee?.firstName}? Paid with ${this.monthName(r.payMonth)} ${r.payYear} salary.`)) {
      return;
    }
    this.api.clPayoutDecide(r.id, action, note).subscribe({
      next: () => { this.toast.success(action === 'APPROVE' ? 'Payout approved' : 'Payout rejected'); this.load(); },
      error: (e) => this.toast.error(e?.error?.message || 'Could not save the decision'),
    });
  }

  statusLabel(s: string) { return ({ PENDING: 'Pending HR', APPROVED: 'Approved', PAID: 'Paid', REJECTED: 'Rejected', CANCELLED: 'Cancelled' } as any)[s] || s; }
  monthName(m: number) { return new Date(2000, (m || 1) - 1, 1).toLocaleString('en-IN', { month: 'long' }); }
}
