import { Component, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { HttpClient } from '@angular/common/http';
import { HotToastService } from '@ngneat/hot-toast';
import { environment } from '../../../environments/environment';

/** Biometric attendance (24 Nov 2026): pull eSSL punches, link device codes. */
@Component({
  selector: 'app-biometric',
  standalone: true,
  imports: [CommonModule, FormsModule],
  template: `
  <div class="bio page-container">
    <h2>Biometric attendance</h2>
    <p class="sub">Pulls punches from the eSSL device. First punch of the day = clock-in, last punch = clock-out. Punches only widen a day; leave days are not touched.</p>

    <section class="card" *ngIf="status() as s">
      <div class="row">
        <span class="pill" [class.on]="s.enabled">{{ s.enabled ? 'Auto-sync on (every 15 min)' : 'Auto-sync off' }}</span>
        <span>Device: <b>{{ s.serials?.join(', ') || 'not set' }}</b></span>
        <span *ngIf="s.lastRun">Last sync: {{ s.lastRun.at | date:'d MMM, h:mm a' }} · {{ s.lastRun.created }} new, {{ s.lastRun.updated }} updated</span>
      </div>
      <div class="row" *ngIf="!s.configured" style="color:#B91C1C">The device is not set up. Add the ESSL_* settings to the backend .env.</div>
    </section>

    <section class="card">
      <div class="row">
        <label>From <input type="date" class="form-control" [(ngModel)]="from"></label>
        <label>To <input type="date" class="form-control" [(ngModel)]="to"></label>
        <button class="btn" [disabled]="busy()" (click)="run(true)">Preview</button>
        <button class="btn primary" [disabled]="busy()" (click)="run(false)">{{ busy() ? 'Working…' : 'Sync now' }}</button>
      </div>
      <div *ngIf="result() as r" class="res">
        <b>{{ r.dryRun ? 'Preview' : 'Synced' }}:</b> {{ r.punches }} punches · {{ r.employeeDays }} person-days ·
        {{ r.created }} new · {{ r.updated }} updated · {{ r.unchanged }} unchanged · {{ r.skippedLeave }} on leave (skipped)
        <table *ngIf="r.changes?.length" class="tbl">
          <thead><tr><th>Code</th><th>Day</th><th>In</th><th>Out</th><th>Status</th><th></th></tr></thead>
          <tbody><tr *ngFor="let c of r.changes"><td>{{ c.code }}</td><td>{{ c.day }}</td><td>{{ c.clockIn | date:'h:mm a' }}</td><td>{{ c.clockOut ? (c.clockOut | date:'h:mm a') : '—' }}</td><td>{{ c.status }}</td><td>{{ c.action }}</td></tr></tbody>
        </table>
      </div>
    </section>

    <section class="card" *ngIf="result()?.unmatched?.length">
      <h3>Device codes not linked to anyone ({{ result()!.unmatched.length }})</h3>
      <table class="tbl">
        <thead><tr><th>Device code</th><th>Punches</th><th>Last seen</th><th>Link to employee</th></tr></thead>
        <tbody><tr *ngFor="let u of result()!.unmatched">
          <td><b>{{ u.code }}</b></td><td>{{ u.punches }}</td><td>{{ u.lastSeen | date:'d MMM, h:mm a' }}</td>
          <td><select class="form-control" (change)="link($any($event.target).value, u.code)">
            <option value="">Choose…</option>
            <option *ngFor="let e of people()" [value]="e.id">{{ e.firstName }} {{ e.lastName }} ({{ e.employeeCode }})</option>
          </select></td>
        </tr></tbody>
      </table>
    </section>

    <section class="card">
      <h3>Device codes</h3>
      <p class="sub">Leave blank to match on the employee code.</p>
      <table class="tbl">
        <thead><tr><th>Employee</th><th>Employee code</th><th>Device code</th></tr></thead>
        <tbody><tr *ngFor="let e of people()">
          <td>{{ e.firstName }} {{ e.lastName }}</td><td>{{ e.employeeCode }}</td>
          <td><input class="form-control code" [value]="e.biometricCode || ''" (change)="link(e.id, $any($event.target).value)"></td>
        </tr></tbody>
      </table>
    </section>
  </div>`,
  styles: [`
    .bio { padding: 20px; display: flex; flex-direction: column; gap: 14px; }
    h2 { margin: 0; font-size: 20px; } h3 { margin: 0 0 8px; font-size: 15px; }
    .sub { color: #64748B; font-size: 13px; margin: 0; }
    .card { background: #FFF; border: 1px solid #E2E8F0; border-radius: 12px; padding: 14px 16px; }
    .row { display: flex; gap: 12px; align-items: flex-end; flex-wrap: wrap; font-size: 13px; }
    .row label { display: flex; flex-direction: column; gap: 4px; font-size: 12.5px; font-weight: 600; }
    .pill { background: #F1F5F9; border-radius: 999px; padding: 3px 10px; font-weight: 600; } .pill.on { background: #ECFDF5; color: #047857; }
    .btn { border: 1px solid #CBD5E1; background: #FFF; border-radius: 8px; padding: 8px 14px; font-weight: 600; cursor: pointer; }
    .btn.primary { background: #2563EB; border-color: #2563EB; color: #FFF; } .btn:disabled { opacity: .6; }
    .res { margin-top: 12px; font-size: 13px; }
    .tbl { width: 100%; border-collapse: collapse; font-size: 13px; margin-top: 8px; }
    .tbl th { text-align: left; background: #F8FAFC; color: #64748B; padding: 7px 10px; font-size: 11.5px; text-transform: uppercase; }
    .tbl td { padding: 7px 10px; border-top: 1px solid #EEF2F7; }
    .code { max-width: 160px; height: 32px; }
  `],
})
export class BiometricComponent {
  private http = inject(HttpClient);
  private toast = inject(HotToastService);
  private api = `${environment.apiUrl}/attendance/biometric`;

  status = signal<any>(null);
  result = signal<any>(null);
  people = signal<any[]>([]);
  busy = signal(false);
  from = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
  to = new Date().toISOString().slice(0, 10);

  constructor() { this.load(); }

  load() {
    this.http.get(`${this.api}/status`).subscribe({ next: (s) => this.status.set(s), error: (e) => this.toast.error(e?.error?.message || 'No access') });
    this.http.get<any[]>(`${this.api}/mappings`).subscribe({ next: (p) => this.people.set(p || []) });
  }

  run(dryRun: boolean) {
    if (!dryRun && !confirm(`Write biometric punches into attendance for ${this.from} to ${this.to}?`)) return;
    this.busy.set(true);
    this.http.post(`${this.api}/sync`, { from: this.from, to: this.to, dryRun }).subscribe({
      next: (r) => { this.busy.set(false); this.result.set(r); if (!dryRun) { this.toast.success('Attendance updated'); this.load(); } },
      error: (e) => { this.busy.set(false); this.toast.error(e?.error?.message || 'Sync failed'); },
    });
  }

  link(employeeId: any, code: string) {
    if (!employeeId) return;
    this.http.post(`${this.api}/map`, { employeeId: Number(employeeId), code }).subscribe({
      next: () => { this.toast.success(code ? `Linked ${code}` : 'Device code cleared'); this.load(); },
      error: (e) => this.toast.error(e?.error?.message || 'Could not save'),
    });
  }
}
