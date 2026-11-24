import { HotToastService } from '@ngneat/hot-toast';
import { Component, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { LifecycleService, ProbationHistoryRow } from '../../services/lifecycle.service';
import { SearchableSelectComponent } from '../../shared/components/searchable-select/searchable-select.component';
import { DatePresetFilterComponent, DatePreset, DateRange, inDateRange } from '../../shared/components/date-preset-filter/date-preset-filter';

/** #21 (23 Nov 2026): who was confirmed, not confirmed or extended — and by whom, when, why. */
@Component({
  selector: 'app-probation-history',
  standalone: true,
  imports: [CommonModule, FormsModule, SearchableSelectComponent, DatePresetFilterComponent],
  template: `
  <section class="ph-wrap">
    <div class="ph-stats">
      <button type="button" class="ph-stat" [class.on]="outcome() === ''" (click)="outcome.set('')"><b>{{ rows().length }}</b><span>All decisions</span></button>
      <button type="button" class="ph-stat ok" [class.on]="outcome() === 'CONFIRMED'" (click)="outcome.set('CONFIRMED')"><b>{{ count('CONFIRMED') }}</b><span>Confirmed</span></button>
      <button type="button" class="ph-stat bad" [class.on]="outcome() === 'NOT_CONFIRMED'" (click)="outcome.set('NOT_CONFIRMED')"><b>{{ count('NOT_CONFIRMED') }}</b><span>Not confirmed</span></button>
      <button type="button" class="ph-stat warn" [class.on]="outcome() === 'EXTENDED'" (click)="outcome.set('EXTENDED')"><b>{{ count('EXTENDED') }}</b><span>Extended</span></button>
      <button type="button" class="ph-stat info" [class.on]="outcome() === 'REVERTED'" (click)="outcome.set('REVERTED')"><b>{{ count('REVERTED') }}</b><span>Reverted</span></button>
    </div>

    <div class="ph-filters">
      <input class="form-control ph-search" type="search" placeholder="Search name, code, reason…" [ngModel]="q()" (ngModelChange)="q.set($event)">
      <app-searchable-select [options]="outcomeOptions" placeholder="All outcomes" [clearable]="true" [value]="outcome() || null" (valueChange)="outcome.set($event || '')"></app-searchable-select>
      <app-searchable-select [options]="deptOptions()" placeholder="All departments" [clearable]="true" [value]="dept() || null" (valueChange)="dept.set($event || '')"></app-searchable-select>
      <app-searchable-select [options]="deciderOptions()" placeholder="Decided by anyone" [clearable]="true" [value]="decider() || null" (valueChange)="decider.set($event || '')"></app-searchable-select>
      <app-date-preset-filter label="Decided" [preset]="preset" (presetChange)="preset = $event" (rangeChange)="range.set($event)"></app-date-preset-filter>
      <button type="button" class="ph-clear" *ngIf="q() || outcome() || dept() || decider() || range()" (click)="clear()">Clear</button>
      <span class="ph-count">{{ filtered().length }} shown</span>
    </div>

    <div class="ph-empty" *ngIf="loading()">Loading history…</div>
    <div class="ph-empty" *ngIf="!loading() && !filtered().length">{{ rows().length ? 'No decisions match these filters.' : 'No probation decisions recorded yet.' }}</div>

    <div class="ph-table-wrap" *ngIf="!loading() && filtered().length">
      <table class="ph-table">
        <thead><tr>
          <th>Employee</th><th>Outcome</th><th>Decided by</th><th>Date &amp; time</th><th>Probation</th><th>Reason / notes</th><th></th>
        </tr></thead>
        <tbody>
          <tr *ngFor="let r of filtered()">
            <td>
              <b>{{ r.employee.firstName }} {{ r.employee.lastName }}</b>
              <small>{{ r.employee.employeeCode || '' }}{{ r.employee.department?.name ? ' · ' + r.employee.department?.name : '' }}{{ r.employee.designation?.name ? ' · ' + r.employee.designation?.name : '' }}</small>
            </td>
            <td>
              <span class="ph-pill" [ngClass]="pillClass(r.outcome)">{{ outcomeLabel(r.outcome) }}</span>
              <small *ngIf="r.details?.madePermanent">and made permanent</small>
              <small *ngIf="r.outcome === 'NOT_CONFIRMED' && r.details?.lastWorkingDay">Last day {{ r.details.lastWorkingDay | date:'d MMM y' }}</small>
            </td>
            <td>{{ r.by || 'Not recorded' }}<small *ngIf="!r.recorded">from earlier data</small></td>
            <td class="nowrap">{{ r.at | date:'d MMM y' }}<small>{{ r.recorded ? (r.at | date:'h:mm a') : 'time not recorded' }}</small></td>
            <td class="nowrap">
              <span *ngIf="r.details?.joiningDate || r.employee.joiningDate">Joined {{ (r.details?.joiningDate || r.employee.joiningDate) | date:'d MMM y' }}</span>
              <small *ngIf="r.details?.probationEndDate">Ended {{ r.details.probationEndDate | date:'d MMM y' }}</small>
              <small *ngIf="r.details?.newEndDate">{{ r.outcome === 'REVERTED' ? 'Reopened until' : 'Extended to' }} {{ r.details.newEndDate | date:'d MMM y' }}</small>
              <small *ngIf="r.outcome === 'REVERTED' && r.details?.before">Was {{ outcomeLabel(r.details.before!) | lowercase }}</small>
              <small *ngIf="r.details?.extensions">{{ r.details.extensions }} extension(s)</small>
            </td>
            <td class="ph-reason">
              {{ r.reason || '—' }}
              <small *ngIf="r.details?.review?.recommendation">Manager ({{ r.details.review?.reviewerName || 'reviewer' }}): {{ r.details.review?.rating | titlecase }} · recommended {{ (r.details.review?.recommendation || '').replace('_', ' ') | titlecase }}</small>
            </td>
            <td class="nowrap"><button type="button" class="ph-revert" *ngIf="r.canRevert" (click)="openRevert(r)">↺ Revert to probation</button></td>
          </tr>
        </tbody>
      </table>
    </div>

    <!-- #22 Revert to probation -->
    <div class="ph-modal-overlay" *ngIf="revertRow() as rr" (click)="revertRow.set(null)">
      <div class="ph-modal" (click)="$event.stopPropagation()" role="dialog" aria-label="Revert to probation">
        <h3>Revert to probation</h3>
        <p class="ph-modal-sub"><b>{{ rr.employee.firstName }} {{ rr.employee.lastName }}</b> is currently <b>{{ outcomeLabel(rr.outcome) | lowercase }}</b>.
          <ng-container *ngIf="rr.outcome === 'NOT_CONFIRMED'"> Their separation will be withdrawn and they stay employed.</ng-container>
          <ng-container *ngIf="rr.outcome === 'CONFIRMED'"> Their confirmation is undone. Leave already credited and their employment category are not changed.</ng-container>
        </p>
        <label class="ph-label">New probation end date <span class="req">*</span></label>
        <input type="date" class="form-control" [(ngModel)]="revertEnd" [min]="today">
        <label class="ph-label">Reason <span class="req">*</span></label>
        <textarea class="form-control" rows="3" [(ngModel)]="revertReason" maxlength="500" placeholder="e.g. Confirmed by mistake — review not done yet"></textarea>
        <small class="ph-err" *ngIf="revertError()">{{ revertError() }}</small>
        <div class="ph-modal-foot">
          <button type="button" class="ph-btn" (click)="revertRow.set(null)">Cancel</button>
          <button type="button" class="ph-btn primary" [disabled]="reverting()" (click)="submitRevert()">{{ reverting() ? 'Reverting…' : 'Revert to probation' }}</button>
        </div>
      </div>
    </div>
  </section>`,
  styles: [`
    .ph-wrap { display: flex; flex-direction: column; gap: 14px; }
    .ph-stats { display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); gap: 10px; }
    @media (max-width: 900px) { .ph-stats { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
    .ph-stat { display: flex; flex-direction: column; align-items: flex-start; gap: 2px; padding: 12px 14px; border: 1px solid #E2E8F0; border-radius: 12px; background: #FFF; cursor: pointer; text-align: left; }
    .ph-stat b { font-size: 20px; color: #0F172A; }
    .ph-stat span { font-size: 12.5px; color: #64748B; font-weight: 600; }
    .ph-stat.on { border-color: #2563EB; box-shadow: 0 0 0 2px #DBEAFE; }
    .ph-stat.ok b { color: #047857; } .ph-stat.bad b { color: #B91C1C; } .ph-stat.warn b { color: #B45309; } .ph-stat.info b { color: #4338CA; }
    .ph-filters { display: flex; flex-wrap: wrap; gap: 10px; align-items: center; }
    .ph-filters app-searchable-select { min-width: 180px; }
    .ph-search { width: 240px; height: 40px; }
    .ph-clear { border: 0; background: transparent; color: #2563EB; font-weight: 600; cursor: pointer; }
    .ph-count { margin-left: auto; color: #64748B; font-size: 12.5px; font-weight: 600; }
    .ph-empty { padding: 28px; text-align: center; color: #94A3B8; border: 1px dashed #E2E8F0; border-radius: 12px; }
    .ph-table-wrap { overflow-x: auto; border: 1px solid #E2E8F0; border-radius: 12px; background: #FFF; }
    .ph-table { width: 100%; border-collapse: collapse; font-size: 13px; }
    .ph-table th { text-align: left; padding: 10px 12px; background: #F8FAFC; color: #64748B; font-size: 11.5px; text-transform: uppercase; letter-spacing: .03em; white-space: nowrap; }
    .ph-table td { padding: 10px 12px; border-top: 1px solid #EEF2F7; color: #334155; vertical-align: top; }
    .ph-table td small { display: block; color: #94A3B8; font-size: 11.5px; margin-top: 2px; }
    .ph-table .nowrap { white-space: nowrap; }
    .ph-reason { max-width: 340px; }
    .ph-pill { display: inline-block; padding: 3px 9px; border-radius: 999px; font-size: 11.5px; font-weight: 700; }
    .ph-pill.ok { background: #ECFDF5; color: #047857; }
    .ph-pill.bad { background: #FEF2F2; color: #B91C1C; }
    .ph-pill.warn { background: #FFFBEB; color: #B45309; }
    .ph-pill.info { background: #EEF2FF; color: #4338CA; }
    .ph-revert { border: 1px solid #C7D2FE; background: #EEF2FF; color: #4338CA; border-radius: 8px; padding: 5px 10px; font-size: 12px; font-weight: 700; cursor: pointer; }
    .ph-revert:hover { background: #E0E7FF; }
    .ph-modal-overlay { position: fixed; inset: 0; z-index: 1500; background: rgba(15, 23, 42, .5); display: flex; align-items: center; justify-content: center; padding: 16px; }
    .ph-modal { background: #FFF; border-radius: 14px; width: min(460px, 100%); padding: 20px; display: flex; flex-direction: column; gap: 8px; box-shadow: 0 24px 60px rgba(15, 23, 42, .3); }
    .ph-modal h3 { margin: 0; font-size: 17px; color: #0F172A; }
    .ph-modal-sub { margin: 0 0 6px; color: #475569; font-size: 13px; line-height: 1.5; }
    .ph-label { font-size: 13px; font-weight: 600; color: #334155; margin-top: 4px; }
    .ph-label .req { color: #DC2626; }
    .ph-err { color: #DC2626; font-size: 12.5px; }
    .ph-modal-foot { display: flex; justify-content: flex-end; gap: 8px; margin-top: 8px; }
    .ph-btn { border: 1px solid #CBD5E1; background: #FFF; color: #334155; border-radius: 8px; padding: 8px 14px; font-size: 13px; font-weight: 600; cursor: pointer; }
    .ph-btn.primary { background: #2563EB; border-color: #2563EB; color: #FFF; }
    .ph-btn:disabled { opacity: .6; }
  `],
})
export class ProbationHistoryComponent {
  private api = inject(LifecycleService);
  rows = signal<ProbationHistoryRow[]>([]);
  loading = signal(true);

  q = signal('');
  outcome = signal('');
  dept = signal('');
  decider = signal('');
  preset: DatePreset = 'ALL';
  range = signal<DateRange>(null);

  readonly outcomeOptions = [
    { id: 'CONFIRMED', name: 'Confirmed' }, { id: 'NOT_CONFIRMED', name: 'Not confirmed' },
    { id: 'EXTENDED', name: 'Extended' }, { id: 'REVERTED', name: 'Reverted to probation' },
  ];
  deptOptions = computed(() => [...new Set(this.rows().map(r => r.employee.department?.name).filter(Boolean) as string[])].sort().map(n => ({ id: n, name: n })));
  deciderOptions = computed(() => [...new Set(this.rows().map(r => r.by).filter(Boolean) as string[])].sort().map(n => ({ id: n, name: n })));

  filtered = computed(() => {
    const q = this.q().trim().toLowerCase();
    return this.rows().filter(r =>
      (!this.outcome() || r.outcome === this.outcome()) &&
      (!this.dept() || r.employee.department?.name === this.dept()) &&
      (!this.decider() || r.by === this.decider()) &&
      inDateRange(r.at, this.range()) &&
      (!q || `${r.employee.firstName} ${r.employee.lastName || ''} ${r.employee.employeeCode || ''} ${r.reason || ''} ${r.by || ''}`.toLowerCase().includes(q)));
  });

  constructor() { this.load(); }

  // #22 revert
  private toast = inject(HotToastService);
  revertRow = signal<ProbationHistoryRow | null>(null);
  revertEnd = '';
  revertReason = '';
  revertError = signal('');
  reverting = signal(false);
  readonly today = new Date().toISOString().slice(0, 10);

  openRevert(r: ProbationHistoryRow) {
    // Default: the original end date if still ahead, else one month from today.
    const orig = (r.details?.probationEndDate || '').slice(0, 10);
    const month = new Date(); month.setMonth(month.getMonth() + 1);
    this.revertEnd = orig && orig >= this.today ? orig : month.toISOString().slice(0, 10);
    this.revertReason = '';
    this.revertError.set('');
    this.revertRow.set(r);
  }

  submitRevert() {
    const r = this.revertRow();
    if (!r) return;
    if (!this.revertEnd) { this.revertError.set('Pick the new probation end date.'); return; }
    if (this.revertReason.trim().length < 10) { this.revertError.set('Give the reason (at least 10 characters).'); return; }
    this.reverting.set(true);
    this.api.revertToProbation(r.employeeId, { endDate: this.revertEnd, reason: this.revertReason.trim() }).subscribe({
      next: () => {
        this.reverting.set(false);
        this.revertRow.set(null);
        this.toast.success(`${r.employee.firstName} is back on probation`);
        this.load();
      },
      error: (e) => { this.reverting.set(false); this.revertError.set(e?.error?.message || 'Could not revert.'); },
    });
  }

  load() {
    this.loading.set(true);
    this.api.probationHistory().subscribe({
      next: (rows) => { this.rows.set(rows || []); this.loading.set(false); },
      error: () => { this.rows.set([]); this.loading.set(false); },
    });
  }

  count(o: string) { return this.rows().filter(r => r.outcome === o).length; }
  outcomeLabel(o: string) { return ({ CONFIRMED: 'Confirmed', NOT_CONFIRMED: 'Not confirmed', EXTENDED: 'Extended', REVERTED: 'Reverted to probation' } as any)[o] || o; }
  pillClass(o: string) { return ({ CONFIRMED: 'ok', NOT_CONFIRMED: 'bad', EXTENDED: 'warn', REVERTED: 'info' } as any)[o] || 'info'; }
  clear() { this.q.set(''); this.outcome.set(''); this.dept.set(''); this.decider.set(''); this.preset = 'ALL'; this.range.set(null); }
}
