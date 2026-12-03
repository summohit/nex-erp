import { getAccessToken } from '../../core/token-storage';
import { QuillModule } from 'ngx-quill';
import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { RouterModule } from '@angular/router';
import { HttpClient } from '@angular/common/http';
import {
  LucideAlertTriangle,
  LucideCheckCircle,
  LucideClock,
  LucideDownload,
  LucideSearch,
  LucideShieldCheck,
  LucideUsers,
  LucideX,
} from '@lucide/angular';
import { environment } from '../../../environments/environment';
import { noticeToHtml } from '../../shared/components/privacy-consent/privacy-consent';
import {
  DatePreset,
  DatePresetFilterComponent,
  DateRange,
  inDateRange,
} from '../../shared/components/date-preset-filter/date-preset-filter';

/** DPDP Part B (3 Dec 2026): the privacy notice, readable any time. */
@Component({
  selector: 'app-privacy-notice-page',
  standalone: true,
  imports: [CommonModule],
  template: `
  <div class="pn-page">
    <div class="pn-top">
      <div>
        <h1>{{ lang() === 'hi' ? 'गोपनीयता सूचना' : 'Privacy notice' }} <small>v{{ notice()?.version }}</small></h1>
      </div>
      <div class="pn-lang">
        <button type="button" [class.on]="lang() === 'en'" (click)="lang.set('en')">English</button>
        <button type="button" [class.on]="lang() === 'hi'" (click)="lang.set('hi')">हिन्दी</button>
      </div>
    </div>
    <div class="pn-body" [innerHTML]="html()"></div>
  </div>`,
  styles: [`
    .pn-page { max-width: 840px; margin: 0 auto; padding: 24px 20px 40px; }
    .pn-top { display: flex; justify-content: space-between; align-items: center; gap: 12px; }
    .pn-top h1 { font-size: 22px; margin: 0; color: #0f172a; }
    .pn-top small { color: #64748b; font-size: 13px; font-weight: 600; margin-left: 6px; }
    .pn-lang { display: inline-flex; background: #f1f5f9; border: 1px solid #e2e8f0; border-radius: 9px; padding: 3px; }
    .pn-lang button { border: 0; background: none; padding: 6px 12px; border-radius: 7px; font-weight: 600; font-size: 13px; color: #475569; cursor: pointer; }
    .pn-lang button.on { background: #fff; color: #1d4ed8; box-shadow: 0 1px 2px rgba(15,23,42,.1); }
    .pn-body { background: #fff; border: 1px solid #e2e8f0; border-radius: 14px; padding: 22px 26px; margin-top: 14px; line-height: 1.65; color: #334155; font-size: 14px; }
    :host ::ng-deep .pn-body h4 { margin: 18px 0 6px; font-size: 14.5px; color: #0f172a; }
    :host ::ng-deep .pn-body p { margin: 0 0 10px; }
    :host ::ng-deep .pn-body ul { margin: 4px 0 12px; padding-left: 20px; display: flex; flex-direction: column; gap: 5px; }
  `],
})
export class PrivacyNoticePageComponent implements OnInit {
  private http = inject(HttpClient);
  notice = signal<any>(null);
  lang = signal<'en' | 'hi'>('en');
  ngOnInit() { this.http.get<any>(`${environment.apiUrl}/privacy/notice`).subscribe((n) => this.notice.set(n)); }
  html() { return noticeToHtml(this.notice()?.[this.lang()] || ''); }
}

/** DPDP Part B (3 Dec 2026): who accepted the current notice — HR and Super Admin. */
@Component({
  selector: 'app-privacy-consents-page',
  standalone: true,
  imports: [
    CommonModule,
    FormsModule,
    RouterModule,
    DatePresetFilterComponent,
    LucideShieldCheck,
    LucideDownload,
    LucideSearch,
    LucideX,
    LucideUsers,
    LucideCheckCircle,
    LucideClock,
    LucideAlertTriangle,
  ],
  template: `
  <div class="pc-page">
    <!-- Page Header Card -->
    <div class="pc-header-card">
      <div class="pc-header-left">
        <div class="pc-header-icon" aria-hidden="true">
          <svg lucideShieldCheck size="20"></svg>
        </div>
        <div class="pc-header-copy">
          <span class="pc-eyebrow">Settings › Data Privacy</span>
          <div class="pc-title-row">
            <h1>Privacy consents</h1>
            <span class="pc-ver-pill" *ngIf="data()?.version">Notice v{{ data()?.version }}</span>
          </div>
          <p>Track who has accepted, declined, or not yet answered the current privacy notice.</p>
        </div>
      </div>
      <div class="pc-header-actions">
        <select class="pc-ver-select" *ngIf="(data()?.versions?.length || 0) > 1" [ngModel]="data()?.version" (ngModelChange)="loadVersion($event)" title="Show answers for another notice version">
          <option *ngFor="let v of data()?.versions" [value]="v">Notice v{{ v }}{{ v === data()?.current ? ' (current)' : '' }}</option>
        </select>
        <button type="button" class="pc-export-btn" (click)="exportCsv()" [disabled]="!rows().length">
          <svg lucideDownload size="15"></svg>
          <span>Export CSV</span>
        </button>
      </div>
    </div>

    <!-- Interactive KPI Filter Cards -->
    <div class="pc-kpis" role="group" aria-label="Filter consents by status">
      <button type="button" class="pc-kpi" [class.is-on]="filter() === 'ALL'" [attr.aria-pressed]="filter() === 'ALL'" (click)="filter.set('ALL')">
        <span class="pc-kpi-icon is-indigo" aria-hidden="true"><svg lucideUsers size="17"></svg></span>
        <div class="pc-kpi-copy">
          <span class="pc-kpi-label">Total users</span>
          <b>{{ count('ALL') }}</b>
        </div>
      </button>

      <button type="button" class="pc-kpi" [class.is-on]="filter() === 'ACCEPTED'" [attr.aria-pressed]="filter() === 'ACCEPTED'" (click)="filter.set('ACCEPTED')">
        <span class="pc-kpi-icon is-green" aria-hidden="true"><svg lucideCheckCircle size="17"></svg></span>
        <div class="pc-kpi-copy">
          <span class="pc-kpi-label">Accepted</span>
          <b class="t-green">{{ count('ACCEPTED') }}</b>
        </div>
      </button>

      <button type="button" class="pc-kpi" [class.is-on]="filter() === 'PENDING'" [attr.aria-pressed]="filter() === 'PENDING'" (click)="filter.set('PENDING')">
        <span class="pc-kpi-icon is-amber" aria-hidden="true"><svg lucideClock size="17"></svg></span>
        <div class="pc-kpi-copy">
          <span class="pc-kpi-label">Not yet</span>
          <b>{{ count('PENDING') }}</b>
        </div>
      </button>

      <button type="button" class="pc-kpi" [class.is-alert]="count('DECLINED') > 0" [class.is-on]="filter() === 'DECLINED'" [attr.aria-pressed]="filter() === 'DECLINED'" (click)="filter.set('DECLINED')">
        <span class="pc-kpi-icon" [class.is-red]="count('DECLINED') > 0" [class.is-slate]="!count('DECLINED')" aria-hidden="true"><svg lucideAlertTriangle size="17"></svg></span>
        <div class="pc-kpi-copy">
          <span class="pc-kpi-label">Declined</span>
          <b [class.t-red]="count('DECLINED') > 0">{{ count('DECLINED') }}</b>
        </div>
      </button>
    </div>

    <!-- MIRA Filter Toolbar -->
    <div class="pc-filter-bar">
      <div class="pc-search-wrap">
        <svg lucideSearch size="14" class="pc-search-icon" aria-hidden="true"></svg>
        <input
          type="search"
          class="pc-search-input"
          placeholder="Search name, employee ID, department or IP…"
          aria-label="Search name, employee ID, department or IP"
          [ngModel]="q()"
          (ngModelChange)="q.set($event)">
        <button *ngIf="q()" type="button" class="pc-search-clear" (click)="q.set('')" aria-label="Clear search">
          <svg lucideX size="12"></svg>
        </button>
      </div>

      <app-date-preset-filter
        label="Answered"
        [preset]="datePreset()"
        (presetChange)="datePreset.set($event)"
        (rangeChange)="dateRange.set($event)">
      </app-date-preset-filter>

      <select class="pc-select" aria-label="Filter by role" [ngModel]="roleFilter()" (ngModelChange)="roleFilter.set($event)">
        <option value="">All roles</option>
        <option *ngFor="let rl of roleOptions()" [value]="rl">{{ formatRole(rl) }}</option>
      </select>

      <select class="pc-select" aria-label="Filter by language" [ngModel]="langFilter()" (ngModelChange)="langFilter.set($event)">
        <option value="">All languages</option>
        <option value="en">English</option>
        <option value="hi">हिन्दी</option>
      </select>

      <button type="button" class="pc-clear-btn" *ngIf="hasActiveFilters()" (click)="clearFilters()">
        Clear all
      </button>

      <span class="pc-showing">Showing <b>{{ rows().length }}</b> of {{ count('ALL') }}</span>
    </div>

    <div class="pc-err" *ngIf="error()" role="alert">
      <svg lucideAlertTriangle size="16" aria-hidden="true"></svg>
      <span>{{ error() }}</span>
    </div>

    <!-- MIRA Data Table Card -->
    <div class="pc-table-card" *ngIf="!error()">
      <div tabindex="0" role="region" aria-label="Privacy consents table" class="pc-table-wrap">
        <table class="pc-table">
          <thead>
            <tr>
              <th>Person</th>
              <th>Role</th>
              <th>Status</th>
              <th>When</th>
              <th>Language</th>
              <th>IP</th>
            </tr>
          </thead>
          <tbody>
            <tr *ngFor="let r of rows()">
              <th scope="row">
                <div class="pc-person">
                  <img *ngIf="r.avatarUrl" [src]="r.avatarUrl" alt="" class="pc-av-img" (error)="r.avatarUrl = null">
                  <span *ngIf="!r.avatarUrl" class="pc-av">{{ initials(r.name) }}</span>
                  <div class="pc-person-copy">
                    <div class="pc-person-top">
                      <a *ngIf="r.employeeId" class="pc-person-link" [routerLink]="['/employees', r.employeeId, 'profile']">{{ r.name }}</a>
                      <b *ngIf="!r.employeeId" class="pc-person-name">{{ r.name }}</b>
                      <code class="pc-code" *ngIf="r.code">{{ r.code }}</code>
                    </div>
                    <small class="pc-person-sub" *ngIf="personSubtitle(r) as sub">
                      {{ sub }}
                    </small>
                  </div>
                </div>
              </th>
              <td><span class="pc-role-pill">{{ formatRole(r.role) }}</span></td>
              <td>
                <span class="pc-st pc-st-{{ r.status }}">
                  <i class="pc-st-dot" aria-hidden="true"></i>
                  {{ r.status === 'PENDING' ? 'Not yet' : (r.status === 'ACCEPTED' ? 'Accepted' : 'Declined') }}
                </span>
              </td>
              <td class="nowrap">{{ r.at ? (r.at | date:'d MMM y, h:mm a') : '—' }}</td>
              <td>
                <span class="pc-lang-pill" *ngIf="r.language">{{ r.language === 'hi' ? 'हिन्दी' : 'English' }}</span>
                <span class="pc-muted" *ngIf="!r.language">—</span>
              </td>
              <td>
                <code class="pc-ip" *ngIf="r.ip">{{ r.ip }}</code>
                <span class="pc-muted" *ngIf="!r.ip">—</span>
              </td>
            </tr>
            <tr *ngIf="!rows().length">
              <td colspan="6" class="pc-empty">No consent records match the current filters.</td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  </div>`,
  styles: [`
    .pc-page {
      padding: 20px 24px 40px;
      max-width: 1360px;
      margin: 0 auto;
      display: flex;
      flex-direction: column;
      gap: 14px;
    }

    /* Header Card */
    .pc-header-card {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 16px;
      flex-wrap: wrap;
      padding: 16px 20px;
      border-radius: 14px;
      border: 1px solid #e2e8f0;
      background: linear-gradient(135deg, #f4f9ff 0%, #ffffff 70%);
      box-shadow: 0 1px 2px rgba(15, 23, 42, 0.03);
    }

    .pc-header-left {
      display: flex;
      align-items: center;
      gap: 14px;
      min-width: 0;
    }

    .pc-header-icon {
      width: 44px;
      height: 44px;
      border-radius: 12px;
      background: #eff6ff;
      border: 1px solid #bfdbfe;
      color: #2563eb;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
    }

    .pc-header-copy {
      min-width: 0;
    }

    .pc-eyebrow {
      display: block;
      font-size: 11px;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.05em;
      color: #2563eb;
      margin-bottom: 2px;
    }

    .pc-title-row {
      display: flex;
      align-items: center;
      gap: 8px;
      flex-wrap: wrap;
    }

    .pc-header-copy h1 {
      margin: 0;
      font-size: 20px;
      font-weight: 700;
      color: #0f172a;
      line-height: 1.25;
    }

    .pc-ver-pill {
      padding: 2px 9px;
      border-radius: 999px;
      background: #eff6ff;
      border: 1px solid #bfdbfe;
      color: #1d4ed8;
      font-size: 11.5px;
      font-weight: 700;
    }

    .pc-header-copy p {
      margin: 3px 0 0;
      font-size: 13px;
      color: #64748b;
    }

    .pc-ver-select { height: 38px; border: 1px solid #cbd5e1; border-radius: 10px; padding: 0 10px; font-size: 13px; font-weight: 600; color: #334155; background: #fff; margin-right: 8px; }
    .pc-export-btn {
      display: inline-flex;
      align-items: center;
      gap: 7px;
      height: 38px;
      padding: 0 14px;
      border: 1px solid #cbd5e1;
      border-radius: 10px;
      background: #ffffff;
      color: #0f172a;
      font: inherit;
      font-size: 13px;
      font-weight: 600;
      cursor: pointer;
      transition: background 0.15s ease, border-color 0.15s ease;
    }

    .pc-export-btn:hover:not(:disabled) {
      background: #f8fafc;
      border-color: #94a3b8;
    }

    .pc-export-btn:disabled {
      opacity: 0.5;
      cursor: not-allowed;
    }

    /* Interactive KPI Cards */
    .pc-kpis {
      display: grid;
      grid-template-columns: repeat(4, minmax(0, 1fr));
      gap: 12px;
    }

    .pc-kpi {
      display: flex;
      align-items: center;
      gap: 13px;
      padding: 14px 16px;
      border-radius: 13px;
      border: 1px solid #e2e8f0;
      background: #ffffff;
      text-align: left;
      font: inherit;
      cursor: pointer;
      box-shadow: 0 1px 2px rgba(15, 23, 42, 0.03);
      transition: border-color 0.15s ease, box-shadow 0.15s ease, transform 0.12s ease;
    }

    .pc-kpi:hover {
      border-color: #93c5fd;
      transform: translateY(-1px);
      box-shadow: 0 4px 12px rgba(37, 99, 235, 0.08);
    }

    .pc-kpi.is-on {
      border-color: #2563eb;
      background: #f8fbff;
      box-shadow: 0 0 0 3px rgba(37, 99, 235, 0.13);
    }

    .pc-kpi.is-alert {
      border-color: #fecaca;
      background: #fef2f2;
    }

    .pc-kpi.is-alert.is-on {
      border-color: #dc2626;
      box-shadow: 0 0 0 3px rgba(220, 38, 38, 0.14);
    }

    .pc-kpi-icon {
      width: 38px;
      height: 38px;
      border-radius: 10px;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
    }

    .pc-kpi-icon.is-indigo { background: #eef2ff; color: #4338ca; border: 1px solid #e0e7ff; }
    .pc-kpi-icon.is-green { background: #ecfdf5; color: #047857; border: 1px solid #a7f3d0; }
    .pc-kpi-icon.is-amber { background: #fffbeb; color: #b45309; border: 1px solid #fde68a; }
    .pc-kpi-icon.is-red { background: #fee2e2; color: #b91c1c; border: 1px solid #fecaca; }
    .pc-kpi-icon.is-slate { background: #f1f5f9; color: #64748b; border: 1px solid #e2e8f0; }

    .pc-kpi-copy {
      display: flex;
      flex-direction: column;
      gap: 2px;
    }

    .pc-kpi-label {
      font-size: 11.5px;
      font-weight: 600;
      color: #64748b;
    }

    .pc-kpi-copy b {
      font-size: 21px;
      font-weight: 700;
      color: #0f172a;
      font-variant-numeric: tabular-nums;
      line-height: 1.2;
    }

    .t-green { color: #15803d !important; }
    .t-red { color: #b91c1c !important; }

    /* Filter Toolbar */
    .pc-filter-bar {
      display: flex;
      align-items: center;
      flex-wrap: wrap;
      gap: 10px;
      padding: 10px 12px;
      background: #ffffff;
      border: 1px solid #e2e8f0;
      border-radius: 12px;
      box-shadow: 0 1px 2px rgba(15, 23, 42, 0.03);
    }

    .pc-search-wrap {
      position: relative;
      display: flex;
      align-items: center;
      flex: 1 1 240px;
      min-width: 200px;
    }

    .pc-search-icon {
      position: absolute;
      left: 11px;
      color: #94a3b8;
      pointer-events: none;
    }

    .pc-search-input {
      width: 100%;
      height: 38px;
      padding: 0 28px 0 33px;
      border: 1px solid #e2e8f0;
      border-radius: 8px;
      background: #f8fafc;
      color: #0f172a;
      font: inherit;
      font-size: 13px;
      box-sizing: border-box;
      transition: background 0.15s ease, border-color 0.15s ease, box-shadow 0.15s ease;
    }

    .pc-search-input:focus {
      outline: none;
      background: #ffffff;
      border-color: #2563eb;
      box-shadow: 0 0 0 3px rgba(37, 99, 235, 0.12);
    }

    .pc-search-clear {
      position: absolute;
      right: 8px;
      width: 18px;
      height: 18px;
      border: 0;
      border-radius: 999px;
      background: #e2e8f0;
      color: #475569;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      cursor: pointer;
      padding: 0;
    }

    .pc-select {
      height: 38px;
      padding: 0 11px;
      border: 1px solid #e2e8f0;
      border-radius: 8px;
      background: #ffffff;
      color: #334155;
      font: inherit;
      font-size: 13px;
      font-weight: 500;
      cursor: pointer;
    }

    .pc-select:focus {
      outline: none;
      border-color: #2563eb;
      box-shadow: 0 0 0 3px rgba(37, 99, 235, 0.12);
    }

    .pc-clear-btn {
      border: 0;
      background: none;
      color: #2563eb;
      font-size: 12.5px;
      font-weight: 600;
      cursor: pointer;
      padding: 4px 6px;
    }

    .pc-clear-btn:hover {
      text-decoration: underline;
    }

    .pc-showing {
      margin-left: auto;
      font-size: 12.5px;
      color: #64748b;
      white-space: nowrap;
    }

    .pc-showing b {
      color: #0f172a;
    }

    /* Data Table Card */
    .pc-table-card {
      background: #ffffff;
      border: 1px solid #e2e8f0;
      border-radius: 14px;
      overflow: hidden;
      box-shadow: 0 1px 2px rgba(15, 23, 42, 0.03);
    }

    .pc-table-wrap {
      overflow: auto;
      max-height: 68vh;
      container-type: inline-size;
    }

    .pc-table {
      width: 100%;
      border-collapse: separate;
      border-spacing: 0;
      font-size: 13px;
      color: #334155;
      --label-2: "Role";
      --label-3: "Status";
      --label-4: "When";
      --label-5: "Language";
      --label-6: "IP";
    }

    .pc-table thead th {
      position: sticky;
      top: 0;
      z-index: 2;
      text-align: left;
      background: #f8fafc;
      padding: 11px 16px;
      color: #64748b;
      font-size: 11px;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      border-bottom: 1px solid #e2e8f0;
      white-space: nowrap;
    }

    .pc-table tbody th,
    .pc-table tbody td {
      padding: 12px 16px;
      border-bottom: 1px solid #f1f5f9;
      vertical-align: middle;
      text-align: left;
      font-weight: 400;
      background: #ffffff;
    }

    .pc-table tbody tr:last-child th,
    .pc-table tbody tr:last-child td {
      border-bottom: 0;
    }

    .pc-table tbody tr:hover th,
    .pc-table tbody tr:hover td {
      background: #f8fbff;
    }

    .pc-person {
      display: flex;
      align-items: center;
      gap: 11px;
    }

    .pc-av,
    .pc-av-img {
      width: 36px;
      height: 36px;
      border-radius: 10px;
      flex-shrink: 0;
    }

    .pc-av {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      background: #eff6ff;
      border: 1px solid #bfdbfe;
      color: #1d4ed8;
      font-size: 12px;
      font-weight: 700;
    }

    .pc-av-img {
      object-fit: cover;
      border: 1px solid #e2e8f0;
    }

    .pc-person-copy {
      display: flex;
      flex-direction: column;
      gap: 2px;
      min-width: 0;
    }

    .pc-person-top {
      display: flex;
      align-items: center;
      gap: 7px;
      flex-wrap: wrap;
    }

    .pc-person-link {
      font-size: 13.5px;
      font-weight: 600;
      color: #0f172a;
      text-decoration: none;
    }

    .pc-person-link:hover {
      color: #2563eb;
      text-decoration: underline;
    }

    .pc-person-name {
      font-size: 13.5px;
      font-weight: 600;
      color: #0f172a;
    }

    .pc-code {
      font-family: ui-monospace, Menlo, monospace;
      font-size: 11px;
      font-weight: 600;
      color: #475569;
      background: #f1f5f9;
      border: 1px solid #e2e8f0;
      border-radius: 5px;
      padding: 1px 6px;
    }

    .pc-person-sub {
      font-size: 11.5px;
      color: #64748b;
    }

    .pc-role-pill {
      display: inline-block;
      padding: 3px 9px;
      border-radius: 7px;
      background: #f8fafc;
      border: 1px solid #e2e8f0;
      color: #334155;
      font-size: 12px;
      font-weight: 600;
      white-space: nowrap;
    }

    .pc-st {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      border-radius: 999px;
      padding: 3px 10px;
      font-size: 11.5px;
      font-weight: 700;
      white-space: nowrap;
    }

    .pc-st-dot {
      width: 6px;
      height: 6px;
      border-radius: 50%;
      background: currentColor;
      display: inline-block;
    }

    .pc-st-ACCEPTED { background: #ecfdf5; color: #047857; border: 1px solid #a7f3d0; }
    .pc-st-PENDING { background: #f1f5f9; color: #475569; border: 1px solid #e2e8f0; }
    .pc-st-DECLINED { background: #fef2f2; color: #b91c1c; border: 1px solid #fecaca; }

    .pc-lang-pill {
      display: inline-block;
      padding: 2px 8px;
      border-radius: 6px;
      background: #eff6ff;
      color: #1d4ed8;
      font-size: 12px;
      font-weight: 600;
    }

    .pc-ip {
      font-family: ui-monospace, Menlo, monospace;
      font-size: 12px;
      color: #475569;
    }

    .pc-muted { color: #94a3b8; }
    .nowrap { white-space: nowrap; }
    .pc-empty { text-align: center !important; padding: 32px 16px !important; color: #64748b; }

    .pc-err {
      display: flex;
      align-items: center;
      gap: 8px;
      background: #fef2f2;
      border: 1px solid #fecaca;
      color: #991b1b;
      border-radius: 10px;
      padding: 12px 14px;
      font-size: 13px;
      font-weight: 600;
    }

    @container (width < 680px) {
      .pc-table, .pc-table thead, .pc-table tbody, .pc-table tr, .pc-table th, .pc-table td { display: block; }
      .pc-table thead { display: none; }
      .pc-table tbody tr { margin: 10px 12px; border: 1px solid #e2e8f0; border-radius: 10px; overflow: hidden; }
      .pc-table tbody th { background: #f8fafc; border-bottom: 1px solid #e2e8f0; }
      .pc-table tbody td { display: flex; align-items: center; justify-content: space-between; gap: 12px; text-align: right; }
      .pc-table tbody td::before { font-size: 11.5px; font-weight: 600; color: #64748b; text-align: left; }
      .pc-table td:nth-child(2)::before { content: var(--label-2); }
      .pc-table td:nth-child(3)::before { content: var(--label-3); }
      .pc-table td:nth-child(4)::before { content: var(--label-4); }
      .pc-table td:nth-child(5)::before { content: var(--label-5); }
      .pc-table td:nth-child(6)::before { content: var(--label-6); }
    }

    @media (max-width: 900px) {
      .pc-kpis { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    }

    @media (max-width: 560px) {
      .pc-kpis { grid-template-columns: minmax(0, 1fr); }
    }
  `],
})
export class PrivacyConsentsPageComponent implements OnInit {
  private http = inject(HttpClient);
  data = signal<any>(null);
  error = signal('');
  filter = signal<'ALL' | 'ACCEPTED' | 'PENDING' | 'DECLINED'>('ALL');
  q = signal('');
  roleFilter = signal('');
  langFilter = signal('');
  datePreset = signal<DatePreset>('ALL');
  dateRange = signal<DateRange>(null);

  roleOptions = computed(() => {
    const set = new Set<string>();
    for (const r of this.data()?.people || []) if (r.role) set.add(r.role);
    return [...set].sort();
  });

  hasActiveFilters = computed(() =>
    this.filter() !== 'ALL' || !!this.q().trim() || !!this.roleFilter() || !!this.langFilter() || this.datePreset() !== 'ALL'
  );

  rows = computed(() => {
    const f = this.filter();
    const q = this.q().trim().toLowerCase();
    const role = this.roleFilter();
    const lang = this.langFilter();
    const range = this.dateRange();
    return (this.data()?.people || []).filter((r: any) =>
      (f === 'ALL' || r.status === f) &&
      (!role || r.role === role) &&
      (!lang || r.language === lang) &&
      (!range || (r.at && inDateRange(r.at, range))) &&
      (!q || `${r.name || ''} ${r.code || ''} ${r.department || ''} ${r.designation || ''} ${r.ip || ''}`.toLowerCase().includes(q))
    );
  });

  count(s: string) {
    const p = this.data()?.people || [];
    return s === 'ALL' ? p.length : p.filter((r: any) => r.status === s).length;
  }

  clearFilters() {
    this.filter.set('ALL');
    this.q.set('');
    this.roleFilter.set('');
    this.langFilter.set('');
    this.datePreset.set('ALL');
    this.dateRange.set(null);
  }

  initials(name?: string) {
    return (name || '?').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase();
  }

  personSubtitle(r: any) {
    return [r?.designation, r?.department].filter(Boolean).join(' · ');
  }

  formatRole(role?: string) {
    if (!role) return '—';
    if (role === 'SUPERADMIN') return 'Super Admin';
    if (role === 'HR') return 'HR';
    return role.toLowerCase().replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
  }

  loadVersion(v: string) {
    this.http.get<any>(`${environment.apiUrl}/privacy/report`, { params: { version: v } }).subscribe({ next: (d) => this.data.set(d), error: (e) => this.error.set(e?.error?.message || 'Could not load consents') });
  }

  ngOnInit() {
    this.http.get<any>(`${environment.apiUrl}/privacy/report`).subscribe({
      next: (d) => this.data.set(d),
      error: (e) => this.error.set(e?.error?.message || 'Could not load consents'),
    });
  }

  exportCsv() {
    const head = ['Name', 'Employee ID', 'Role', 'Status', 'When', 'Language', 'IP'];
    const lines = this.rows().map((r: any) => [r.name, r.code || '', r.role, r.status, r.at || '', r.language || '', r.ip || ''].map((v) => `"${String(v).replace(/"/g, '""')}"`).join(','));
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([[head.join(','), ...lines].join('\n')], { type: 'text/csv' }));
    a.download = `privacy-consents-v${this.data()?.version}.csv`;
    a.click();
  }
}


/** DPDP Part B (3 Dec 2026): Super Admin edits and publishes the privacy notice. */
@Component({
  selector: 'app-privacy-notice-editor',
  standalone: true,
  imports: [CommonModule, FormsModule, QuillModule, LucideShieldCheck, LucideAlertTriangle],
  template: `
  <div class="ne-page">
    <!-- Header Card -->
    <div class="ne-header-card">
      <div class="ne-header-left">
        <div class="ne-header-icon" aria-hidden="true">
          <svg lucideShieldCheck size="20"></svg>
        </div>
        <div class="ne-header-copy">
          <span class="ne-eyebrow">Settings › Data Privacy</span>
          <div class="ne-title-row">
            <h1>Privacy notice</h1>
            <span class="ne-ver-pill" *ngIf="cur()?.version">v{{ cur()?.version }}</span>
            <span class="ne-dirty-pill" *ngIf="changed()">Unsaved changes</span>
          </div>
          <p>
            Current version: <b>v{{ cur()?.version }}</b>
            <ng-container *ngIf="cur()?.publishedAt"> · Published {{ cur()?.publishedAt | date:'d MMM y, h:mm a' }}{{ cur()?.publishedByName ? ' by ' + cur()?.publishedByName : '' }}</ng-container>
          </p>
        </div>
      </div>
      <div class="ne-header-actions">
        <a class="ne-btn" href="/privacy-notice" target="_blank" rel="noopener">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/><polyline points="15 3 21 3 21 9"/><line x1="10" y1="14" x2="21" y2="3"/></svg>
          <span>View as employees see it</span>
        </a>
      </div>
    </div>

    <div class="ne-err" *ngIf="error()" role="alert">
      <svg lucideAlertTriangle size="16" aria-hidden="true"></svg>
      <span>{{ error() }}</span>
    </div>

    <!-- Dual Language Editors -->
    <div class="ne-grid">
      <div class="ne-editor-card">
        <div class="ne-editor-head">
          <div class="ne-editor-title">
            <span class="ne-lang-badge">EN</span>
            <span>English</span>
          </div>
          <small>Primary notice</small>
        </div>
        <quill-editor class="ne-quill" [(ngModel)]="en" [modules]="quillModules" [styles]="{ 'min-height': '430px' }" placeholder="Privacy notice in English"></quill-editor>
      </div>

      <div class="ne-editor-card">
        <div class="ne-editor-head">
          <div class="ne-editor-title">
            <span class="ne-lang-badge is-hi">HI</span>
            <span>हिन्दी</span>
          </div>
          <small>Hindi translation</small>
        </div>
        <quill-editor class="ne-quill" [(ngModel)]="hi" [modules]="quillModules" [styles]="{ 'min-height': '430px' }" placeholder="हिन्दी में गोपनीयता सूचना"></quill-editor>
      </div>
    </div>

    <p class="ne-hint">Use the toolbar for headings, bold text, lists, and links — employees see the notice formatted exactly as shown here.</p>

    <!-- Publish Card -->
    <div class="ne-publish-card">
      <div class="ne-publish-head">
        <h2>Publish changes</h2>
        <span class="ne-next-badge" [class.is-major]="!minor">
          {{ minor ? 'Keeping v' + cur()?.version : 'Will publish v' + nextVersion() }}
        </span>
      </div>
      <div class="ne-publish-body">
        <div class="ne-field wide">
          <label for="ne-reason">What changed? <b>*</b></label>
          <input id="ne-reason" [(ngModel)]="reason" placeholder="e.g. Added WhatsApp as a service provider or updated grievance officer">
        </div>

        <label class="ne-minor" [class.is-checked]="minor">
          <input type="checkbox" [(ngModel)]="minor">
          <span>Small wording / typo fix — keep v{{ cur()?.version }} and don't ask employees to accept again</span>
        </label>

        <div class="ne-what" [class.is-warn]="!minor">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="12" cy="12" r="10"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/></svg>
          <span>{{ minor ? 'Saves the updated wording under v' + cur()?.version + '. People who already accepted will not be prompted again.' : 'Publishes v' + nextVersion() + '. Every active employee will be asked to review and accept again on their next visit.' }}</span>
        </div>
      </div>
      <div class="ne-publish-foot">
        <span class="ne-publish-note" *ngIf="!changed()">Edit English or Hindi text above to enable publishing.</span>
        <span class="ne-publish-note" *ngIf="changed() && !reason.trim()">Enter a short summary of what changed to publish.</span>
        <button type="button" class="ne-btn primary" [disabled]="saving() || !reason.trim() || !changed()" (click)="publish()">
          {{ saving() ? 'Publishing…' : (minor ? 'Save wording fix' : 'Publish v' + nextVersion()) }}
        </button>
      </div>
    </div>

    <!-- Version History Card -->
    <div class="ne-hist-card">
      <div class="ne-hist-head">
        <h2>Version history</h2>
        <span class="ne-hist-count">{{ history().length }}</span>
      </div>
      <div class="ne-hist">
        <div class="ne-h" *ngFor="let h of history()">
          <div class="ne-h-main">
            <div class="ne-h-top">
              <code class="ne-h-ver">v{{ h.version }}</code>
              <span class="ne-tag" *ngIf="h.minor">Wording fix</span>
              <span class="ne-h-reason">{{ h.reason }}</span>
            </div>
            <small>{{ h.createdAt ? (h.createdAt | date:'d MMM y, h:mm a') : 'Built-in default' }}{{ h.publishedByName ? ' · Published by ' + h.publishedByName : '' }}</small>
          </div>
          <button type="button" class="ne-load-btn" (click)="load(h)">Load this text</button>
        </div>
      </div>
    </div>
  </div>`,
  styles: [`
    .ne-page {
      padding: 20px 24px 44px;
      max-width: 1360px;
      margin: 0 auto;
      display: flex;
      flex-direction: column;
      gap: 14px;
    }

    /* Header Card */
    .ne-header-card {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 16px;
      flex-wrap: wrap;
      padding: 16px 20px;
      border-radius: 14px;
      border: 1px solid #e2e8f0;
      background: linear-gradient(135deg, #f4f9ff 0%, #ffffff 70%);
      box-shadow: 0 1px 2px rgba(15, 23, 42, 0.03);
    }

    .ne-header-left {
      display: flex;
      align-items: center;
      gap: 14px;
      min-width: 0;
    }

    .ne-header-icon {
      width: 44px;
      height: 44px;
      border-radius: 12px;
      background: #eff6ff;
      border: 1px solid #bfdbfe;
      color: #2563eb;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
    }

    .ne-header-copy {
      min-width: 0;
    }

    .ne-eyebrow {
      display: block;
      font-size: 11px;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.05em;
      color: #2563eb;
      margin-bottom: 2px;
    }

    .ne-title-row {
      display: flex;
      align-items: center;
      gap: 8px;
      flex-wrap: wrap;
    }

    .ne-header-copy h1 {
      margin: 0;
      font-size: 20px;
      font-weight: 700;
      color: #0f172a;
      line-height: 1.25;
    }

    .ne-ver-pill {
      padding: 2px 9px;
      border-radius: 999px;
      background: #eff6ff;
      border: 1px solid #bfdbfe;
      color: #1d4ed8;
      font-size: 11.5px;
      font-weight: 700;
    }

    .ne-dirty-pill {
      padding: 2px 9px;
      border-radius: 999px;
      background: #fffbeb;
      border: 1px solid #fde68a;
      color: #b45309;
      font-size: 11.5px;
      font-weight: 700;
    }

    .ne-header-copy p {
      margin: 3px 0 0;
      font-size: 13px;
      color: #64748b;
    }

    .ne-header-copy p b {
      color: #334155;
    }

    .ne-btn {
      display: inline-flex;
      align-items: center;
      gap: 7px;
      height: 38px;
      border: 1px solid #cbd5e1;
      background: #ffffff;
      border-radius: 10px;
      padding: 0 15px;
      font: inherit;
      font-size: 13px;
      font-weight: 600;
      cursor: pointer;
      color: #0f172a;
      text-decoration: none;
      transition: background 0.15s ease, border-color 0.15s ease;
    }

    .ne-btn:hover:not(:disabled) {
      background: #f8fafc;
      border-color: #94a3b8;
    }

    .ne-btn.primary {
      background: #2563eb;
      border-color: #2563eb;
      color: #ffffff;
      box-shadow: 0 2px 6px rgba(37, 99, 235, 0.22);
    }

    .ne-btn.primary:hover:not(:disabled) {
      background: #1d4ed8;
      border-color: #1d4ed8;
    }

    .ne-btn:disabled {
      opacity: 0.48;
      cursor: not-allowed;
      box-shadow: none;
    }

    .ne-err {
      display: flex;
      align-items: center;
      gap: 8px;
      background: #fef2f2;
      border: 1px solid #fecaca;
      color: #991b1b;
      border-radius: 10px;
      padding: 11px 14px;
      font-size: 13px;
      font-weight: 600;
    }

    /* Dual Language Editor Cards */
    .ne-grid {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 14px;
    }

    .ne-editor-card {
      background: #ffffff;
      border: 1px solid #e2e8f0;
      border-radius: 14px;
      overflow: hidden;
      display: flex;
      flex-direction: column;
      box-shadow: 0 1px 2px rgba(15, 23, 42, 0.03);
    }

    .ne-editor-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding: 10px 14px;
      background: #f8fafc;
      border-bottom: 1px solid #e2e8f0;
    }

    .ne-editor-title {
      display: flex;
      align-items: center;
      gap: 8px;
      font-size: 13.5px;
      font-weight: 700;
      color: #0f172a;
    }

    .ne-lang-badge {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      padding: 2px 7px;
      border-radius: 6px;
      background: #eff6ff;
      border: 1px solid #bfdbfe;
      color: #1d4ed8;
      font-size: 11px;
      font-weight: 700;
    }

    .ne-lang-badge.is-hi {
      background: #fef3c7;
      border-color: #fde68a;
      color: #b45309;
    }

    .ne-editor-head small {
      font-size: 11.5px;
      color: #64748b;
    }

    .ne-quill {
      display: block;
      background: #ffffff;
    }

    :host ::ng-deep .ne-editor-card .ql-toolbar.ql-snow {
      border: 0;
      border-bottom: 1px solid #f1f5f9;
      background: #ffffff;
      padding: 8px 12px;
    }

    :host ::ng-deep .ne-editor-card .ql-container.ql-snow {
      border: 0;
      font-family: inherit;
      font-size: 13.5px;
      line-height: 1.6;
      color: #334155;
    }

    :host ::ng-deep .ne-editor-card .ql-editor {
      padding: 14px 16px;
    }

    :host ::ng-deep .ne-editor-card .ql-editor p {
      margin-bottom: 8px;
    }

    .ne-hint {
      margin: -4px 0 0;
      color: #64748b;
      font-size: 12px;
    }

    /* Publish Card */
    .ne-publish-card {
      background: #ffffff;
      border: 1px solid #e2e8f0;
      border-radius: 14px;
      overflow: hidden;
      box-shadow: 0 1px 2px rgba(15, 23, 42, 0.03);
    }

    .ne-publish-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      padding: 12px 18px;
      background: #f8fafc;
      border-bottom: 1px solid #e2e8f0;
    }

    .ne-publish-head h2,
    .ne-hist-head h2 {
      margin: 0;
      font-size: 14.5px;
      font-weight: 700;
      color: #0f172a;
    }

    .ne-next-badge {
      padding: 3px 10px;
      border-radius: 999px;
      background: #eff6ff;
      border: 1px solid #bfdbfe;
      color: #1d4ed8;
      font-size: 11.5px;
      font-weight: 700;
    }

    .ne-next-badge.is-major {
      background: #fffbeb;
      border-color: #fde68a;
      color: #b45309;
    }

    .ne-publish-body {
      padding: 16px 18px;
      display: flex;
      flex-direction: column;
      gap: 12px;
    }

    .ne-field {
      display: flex;
      flex-direction: column;
      gap: 6px;
      font-size: 12.5px;
      font-weight: 600;
      color: #334155;
    }

    .ne-field b { color: #ef4444; }

    .ne-field input {
      height: 40px;
      border: 1px solid #cbd5e1;
      border-radius: 10px;
      padding: 0 12px;
      font: 13.5px/1.4 inherit;
      color: #0f172a;
      background: #ffffff;
      transition: border-color 0.15s ease, box-shadow 0.15s ease;
    }

    .ne-field input:focus {
      outline: none;
      border-color: #2563eb;
      box-shadow: 0 0 0 3px rgba(37, 99, 235, 0.12);
    }

    .ne-minor {
      display: inline-flex;
      align-items: center;
      gap: 9px;
      width: fit-content;
      padding: 8px 12px;
      border-radius: 9px;
      border: 1px solid #e2e8f0;
      background: #f8fafc;
      font-size: 13px;
      font-weight: 500;
      color: #334155;
      cursor: pointer;
      transition: border-color 0.15s ease, background 0.15s ease;
    }

    .ne-minor.is-checked {
      border-color: #93c5fd;
      background: #eff6ff;
      color: #1e3a8a;
    }

    .ne-minor input {
      width: 16px;
      height: 16px;
      margin: 0;
      accent-color: #2563eb;
      cursor: pointer;
    }

    .ne-what {
      display: flex;
      align-items: flex-start;
      gap: 8px;
      padding: 10px 12px;
      border-radius: 9px;
      background: #eff6ff;
      border: 1px solid #bfdbfe;
      color: #1d4ed8;
      font-size: 12.5px;
      line-height: 1.45;
    }

    .ne-what.is-warn {
      background: #fffbeb;
      border-color: #fde68a;
      color: #92400e;
    }

    .ne-what svg {
      flex-shrink: 0;
      margin-top: 2px;
    }

    .ne-publish-foot {
      display: flex;
      align-items: center;
      justify-content: flex-end;
      gap: 12px;
      flex-wrap: wrap;
      padding: 12px 18px;
      background: #f8fafc;
      border-top: 1px solid #e2e8f0;
    }

    .ne-publish-note {
      margin-right: auto;
      font-size: 12px;
      color: #64748b;
    }

    /* Version History Card */
    .ne-hist-card {
      background: #ffffff;
      border: 1px solid #e2e8f0;
      border-radius: 14px;
      overflow: hidden;
      box-shadow: 0 1px 2px rgba(15, 23, 42, 0.03);
    }

    .ne-hist-head {
      display: flex;
      align-items: center;
      gap: 8px;
      padding: 12px 18px;
      background: #f8fafc;
      border-bottom: 1px solid #e2e8f0;
    }

    .ne-hist-count {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      min-width: 22px;
      height: 20px;
      padding: 0 6px;
      border-radius: 999px;
      background: #e2e8f0;
      color: #334155;
      font-size: 11px;
      font-weight: 700;
    }

    .ne-hist {
      display: flex;
      flex-direction: column;
    }

    .ne-h {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 14px;
      flex-wrap: wrap;
      padding: 12px 18px;
      border-bottom: 1px solid #f1f5f9;
      font-size: 13px;
    }

    .ne-h:last-child {
      border-bottom: 0;
    }

    .ne-h:hover {
      background: #f8fbff;
    }

    .ne-h-main {
      display: flex;
      flex-direction: column;
      gap: 3px;
      min-width: 0;
    }

    .ne-h-top {
      display: flex;
      align-items: center;
      gap: 8px;
      flex-wrap: wrap;
    }

    .ne-h-ver {
      font-family: ui-monospace, Menlo, monospace;
      font-size: 11.5px;
      font-weight: 700;
      color: #1d4ed8;
      background: #eff6ff;
      border: 1px solid #bfdbfe;
      border-radius: 6px;
      padding: 1px 7px;
    }

    .ne-h-reason {
      font-weight: 600;
      color: #0f172a;
    }

    .ne-h small {
      color: #64748b;
      font-size: 12px;
    }

    .ne-tag {
      background: #f1f5f9;
      border: 1px solid #e2e8f0;
      border-radius: 999px;
      padding: 1px 8px;
      font-size: 11px;
      font-weight: 600;
      color: #475569;
    }

    .ne-load-btn {
      border: 1px solid #dbeafe;
      background: #eff6ff;
      color: #1d4ed8;
      border-radius: 8px;
      padding: 6px 12px;
      font: inherit;
      font-size: 12px;
      font-weight: 600;
      cursor: pointer;
      white-space: nowrap;
      transition: background 0.15s ease, border-color 0.15s ease;
    }

    .ne-load-btn:hover {
      background: #dbeafe;
      border-color: #93c5fd;
    }

    @media (max-width: 960px) {
      .ne-grid { grid-template-columns: 1fr; }
    }
  `],
})
export class PrivacyNoticeEditorComponent implements OnInit {
  private http = inject(HttpClient);
  cur = signal<any>(null);
  history = signal<any[]>([]);
  error = signal('');
  saving = signal(false);
  en = ''; hi = ''; reason = ''; minor = false;
  readonly quillModules = { toolbar: [[{ header: [2, 3, false] }], ['bold', 'italic', 'underline'], [{ list: 'ordered' }, { list: 'bullet' }], ['link'], ['clean']] };
  /** Older notices are plain marked-up text; turn them into HTML for the editor. */
  private asHtml(t: string) { return noticeToHtml(t || ''); }
  ngOnInit() { this.refresh(); }
  private refresh() {
    this.http.get<any>(`${environment.apiUrl}/privacy/versions`).subscribe({
      next: (d) => { this.cur.set(d.current); this.history.set(d.history || []); this.en = this.asHtml(d.current?.en); this.hi = this.asHtml(d.current?.hi); this.reason = ''; this.minor = false; },
      error: (e) => this.error.set(e?.error?.message || 'Could not load the notice'),
    });
  }
  nextVersion() { const [a, b] = String(this.cur()?.version || '1.0').split('.').map((n) => Number(n) || 0); return `${a}.${b + 1}`; }
  changed() { return (this.en || '').trim() !== this.asHtml(this.cur()?.en).trim() || (this.hi || '').trim() !== this.asHtml(this.cur()?.hi).trim(); }
  load(h: any) { this.en = this.asHtml(h.en); this.hi = this.asHtml(h.hi); }
  publish() {
    this.saving.set(true);
    this.http.post<any>(`${environment.apiUrl}/privacy/versions`, { en: this.en, hi: this.hi, reason: this.reason, minor: this.minor }).subscribe({
      next: () => { this.saving.set(false); this.refresh(); },
      error: (e) => { this.saving.set(false); this.error.set(e?.error?.message || 'Could not publish'); },
    });
  }
}

/** DPDP Part D (3 Dec 2026): who opened, downloaded or unmasked whose data — Super Admin only. */
@Component({
  selector: 'app-data-access-log',
  standalone: true,
  imports: [
    CommonModule,
    FormsModule,
    DatePresetFilterComponent,
    LucideShieldCheck,
    LucideDownload,
    LucideSearch,
    LucideX,
    LucideClock,
    LucideAlertTriangle,
  ],
  template: `
  <div class="al-page">
    <!-- Header Card -->
    <div class="al-header-card">
      <div class="al-header-left">
        <div class="al-header-icon" aria-hidden="true">
          <svg lucideShieldCheck size="20"></svg>
        </div>
        <div class="al-header-copy">
          <span class="al-eyebrow">Settings › Data Privacy</span>
          <div class="al-title-row">
            <h1>Data access log</h1>
            <span class="al-total-pill">{{ rows().length }} {{ rows().length === 1 ? 'event' : 'events' }}</span>
          </div>
          <p>Audit trail of every document view, download, or masked-number reveal. Newest first (last 1,000).</p>
        </div>
      </div>
      <button type="button" class="al-export-btn" (click)="exportCsv()" [disabled]="!shown().length">
        <svg lucideDownload size="15"></svg>
        <span>Export CSV</span>
      </button>
    </div>

    <!-- Interactive KPI Filter Cards -->
    <div class="al-kpis" role="group" aria-label="Filter log by action">
      <button type="button" class="al-kpi" [class.is-on]="action() === ''" [attr.aria-pressed]="action() === ''" (click)="setAction('')">
        <span class="al-kpi-icon is-slate" aria-hidden="true"><svg lucideClock size="17"></svg></span>
        <div class="al-kpi-copy">
          <span class="al-kpi-label">All events</span>
          <b>{{ countAction('') }}</b>
        </div>
      </button>

      <button type="button" class="al-kpi" [class.is-on]="action() === 'DOWNLOAD_DOCUMENT'" [attr.aria-pressed]="action() === 'DOWNLOAD_DOCUMENT'" (click)="setAction('DOWNLOAD_DOCUMENT')">
        <span class="al-kpi-icon is-blue" aria-hidden="true"><svg lucideDownload size="17"></svg></span>
        <div class="al-kpi-copy">
          <span class="al-kpi-label">Downloaded document</span>
          <b class="t-blue">{{ countAction('DOWNLOAD_DOCUMENT') }}</b>
        </div>
      </button>

      <button type="button" class="al-kpi" [class.is-on]="action() === 'VIEW_DOCUMENT'" [attr.aria-pressed]="action() === 'VIEW_DOCUMENT'" (click)="setAction('VIEW_DOCUMENT')">
        <span class="al-kpi-icon is-indigo" aria-hidden="true"><svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg></span>
        <div class="al-kpi-copy">
          <span class="al-kpi-label">Opened document</span>
          <b class="t-indigo">{{ countAction('VIEW_DOCUMENT') }}</b>
        </div>
      </button>

      <button type="button" class="al-kpi" [class.is-on]="action() === 'UNMASK'" [attr.aria-pressed]="action() === 'UNMASK'" (click)="setAction('UNMASK')">
        <span class="al-kpi-icon is-amber" aria-hidden="true"><svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 9.9-1"/></svg></span>
        <div class="al-kpi-copy">
          <span class="al-kpi-label">Revealed number</span>
          <b class="t-amber">{{ countAction('UNMASK') }}</b>
        </div>
      </button>
    </div>

    <!-- MIRA Single-Row Filter Toolbar -->
    <div class="al-filter-bar">
      <div class="al-search-wrap">
        <svg lucideSearch size="14" class="al-search-icon" aria-hidden="true"></svg>
        <input
          type="search"
          class="al-search-input"
          placeholder="Search person, viewer, document or IP…"
          aria-label="Search person, viewer, document or IP"
          [ngModel]="q()"
          (ngModelChange)="q.set($event)">
        <button *ngIf="q()" type="button" class="al-search-clear" (click)="q.set('')" aria-label="Clear search">
          <svg lucideX size="12"></svg>
        </button>
      </div>

      <app-date-preset-filter
        label="When"
        [preset]="datePreset()"
        (presetChange)="datePreset.set($event)"
        (rangeChange)="dateRange.set($event)">
      </app-date-preset-filter>

      <select class="al-select" aria-label="Filter by action" [ngModel]="action()" (ngModelChange)="setAction($event)">
        <option value="">All actions</option>
        <option value="VIEW_DOCUMENT">Opened a document</option>
        <option value="DOWNLOAD_DOCUMENT">Downloaded a document</option>
        <option value="UNMASK">Revealed a number</option>
      </select>

      <button type="button" class="al-clear-btn" *ngIf="hasActiveFilters()" (click)="clearFilters()">Clear all</button>
      <span class="al-showing">Showing <b>{{ shown().length }}</b> of {{ rows().length }}</span>
    </div>

    <div class="al-err" *ngIf="error()" role="alert">
      <svg lucideAlertTriangle size="16" aria-hidden="true"></svg>
      <span>{{ error() }}</span>
    </div>

    <!-- MIRA Data Table Card -->
    <div class="al-table-card" *ngIf="!error()">
      <div tabindex="0" role="region" aria-label="Data access log table" class="al-table-wrap">
        <table class="al-table">
          <thead>
            <tr>
              <th>When</th>
              <th>Who</th>
              <th>Action</th>
              <th>Whose data</th>
              <th>What</th>
              <th>IP</th>
            </tr>
          </thead>
          <tbody>
            <tr *ngFor="let r of shown()">
              <td class="nowrap al-when">{{ r.createdAt | date:'d MMM y, h:mm a' }}</td>
              <td>
                <div class="al-who">
                  <span class="al-av">{{ initials(r.actorName || ('U' + r.userId)) }}</span>
                  <b>{{ r.actorName || ('User #' + r.userId) }}</b>
                </div>
              </td>
              <td>
                <span class="al-act act-{{ r.action }}">
                  <i class="al-act-dot" aria-hidden="true"></i>
                  {{ label(r.action) }}
                </span>
              </td>
              <td class="nowrap">
                <span class="al-subj" *ngIf="r.subject; else noSubj">{{ r.subject }}</span>
                <ng-template #noSubj><span class="al-muted">—</span></ng-template>
              </td>
              <td class="al-detail">{{ r.detail || '—' }}</td>
              <td>
                <code class="al-ip" *ngIf="r.ip">{{ r.ip }}</code>
                <span class="al-muted" *ngIf="!r.ip">—</span>
              </td>
            </tr>
            <tr *ngIf="!shown().length">
              <td colspan="6" class="al-empty">No data access events match the current filters.</td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  </div>`,
  styles: [`
    .al-page {
      padding: 20px 24px 44px;
      max-width: 1360px;
      margin: 0 auto;
      display: flex;
      flex-direction: column;
      gap: 14px;
    }

    /* Header Card */
    .al-header-card {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 16px;
      flex-wrap: wrap;
      padding: 16px 20px;
      border-radius: 14px;
      border: 1px solid #e2e8f0;
      background: linear-gradient(135deg, #f4f9ff 0%, #ffffff 70%);
      box-shadow: 0 1px 2px rgba(15, 23, 42, 0.03);
    }

    .al-header-left {
      display: flex;
      align-items: center;
      gap: 14px;
      min-width: 0;
    }

    .al-header-icon {
      width: 44px;
      height: 44px;
      border-radius: 12px;
      background: #eff6ff;
      border: 1px solid #bfdbfe;
      color: #2563eb;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
    }

    .al-eyebrow {
      display: block;
      font-size: 11px;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.05em;
      color: #2563eb;
      margin-bottom: 2px;
    }

    .al-title-row {
      display: flex;
      align-items: center;
      gap: 8px;
      flex-wrap: wrap;
    }

    .al-header-copy h1 {
      margin: 0;
      font-size: 20px;
      font-weight: 700;
      color: #0f172a;
      line-height: 1.25;
    }

    .al-total-pill {
      padding: 2px 9px;
      border-radius: 999px;
      background: #eff6ff;
      border: 1px solid #bfdbfe;
      color: #1d4ed8;
      font-size: 11.5px;
      font-weight: 700;
    }

    .al-header-copy p {
      margin: 3px 0 0;
      font-size: 13px;
      color: #64748b;
    }

    .al-export-btn {
      display: inline-flex;
      align-items: center;
      gap: 7px;
      height: 38px;
      padding: 0 14px;
      border: 1px solid #cbd5e1;
      border-radius: 10px;
      background: #ffffff;
      color: #0f172a;
      font: inherit;
      font-size: 13px;
      font-weight: 600;
      cursor: pointer;
      transition: background 0.15s ease, border-color 0.15s ease;
    }

    .al-export-btn:hover:not(:disabled) {
      background: #f8fafc;
      border-color: #94a3b8;
    }

    .al-export-btn:disabled {
      opacity: 0.5;
      cursor: not-allowed;
    }

    /* KPI Filter Cards */
    .al-kpis {
      display: grid;
      grid-template-columns: repeat(4, minmax(0, 1fr));
      gap: 12px;
    }

    .al-kpi {
      display: flex;
      align-items: center;
      gap: 13px;
      padding: 13px 16px;
      border-radius: 13px;
      border: 1px solid #e2e8f0;
      background: #ffffff;
      text-align: left;
      font: inherit;
      cursor: pointer;
      box-shadow: 0 1px 2px rgba(15, 23, 42, 0.03);
      transition: border-color 0.15s ease, box-shadow 0.15s ease, transform 0.12s ease;
    }

    .al-kpi:hover {
      border-color: #93c5fd;
      transform: translateY(-1px);
      box-shadow: 0 4px 12px rgba(37, 99, 235, 0.08);
    }

    .al-kpi.is-on {
      border-color: #2563eb;
      background: #f8fbff;
      box-shadow: 0 0 0 3px rgba(37, 99, 235, 0.13);
    }

    .al-kpi-icon {
      width: 38px;
      height: 38px;
      border-radius: 10px;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
    }

    .al-kpi-icon.is-slate { background: #f1f5f9; color: #475569; border: 1px solid #e2e8f0; }
    .al-kpi-icon.is-blue { background: #eff6ff; color: #1d4ed8; border: 1px solid #bfdbfe; }
    .al-kpi-icon.is-indigo { background: #eef2ff; color: #4338ca; border: 1px solid #e0e7ff; }
    .al-kpi-icon.is-amber { background: #fffbeb; color: #b45309; border: 1px solid #fde68a; }

    .al-kpi-copy { display: flex; flex-direction: column; gap: 2px; }
    .al-kpi-label { font-size: 11.5px; font-weight: 600; color: #64748b; }
    .al-kpi-copy b { font-size: 21px; font-weight: 700; color: #0f172a; font-variant-numeric: tabular-nums; line-height: 1.2; }
    .t-blue { color: #1d4ed8 !important; }
    .t-indigo { color: #4338ca !important; }
    .t-amber { color: #b45309 !important; }

    /* Filter Toolbar */
    .al-filter-bar {
      display: flex;
      align-items: center;
      flex-wrap: wrap;
      gap: 10px;
      padding: 10px 12px;
      background: #ffffff;
      border: 1px solid #e2e8f0;
      border-radius: 12px;
      box-shadow: 0 1px 2px rgba(15, 23, 42, 0.03);
    }

    .al-search-wrap {
      position: relative;
      display: flex;
      align-items: center;
      flex: 1 1 240px;
      min-width: 200px;
    }

    .al-search-icon {
      position: absolute;
      left: 11px;
      color: #94a3b8;
      pointer-events: none;
    }

    .al-search-input {
      width: 100%;
      height: 38px;
      padding: 0 28px 0 33px;
      border: 1px solid #e2e8f0;
      border-radius: 8px;
      background: #f8fafc;
      color: #0f172a;
      font: inherit;
      font-size: 13px;
      box-sizing: border-box;
      transition: background 0.15s ease, border-color 0.15s ease, box-shadow 0.15s ease;
    }

    .al-search-input:focus {
      outline: none;
      background: #ffffff;
      border-color: #2563eb;
      box-shadow: 0 0 0 3px rgba(37, 99, 235, 0.12);
    }

    .al-search-clear {
      position: absolute;
      right: 8px;
      width: 18px;
      height: 18px;
      border: 0;
      border-radius: 999px;
      background: #e2e8f0;
      color: #475569;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      cursor: pointer;
      padding: 0;
    }

    .al-select {
      height: 38px;
      padding: 0 11px;
      border: 1px solid #e2e8f0;
      border-radius: 8px;
      background: #ffffff;
      color: #334155;
      font: inherit;
      font-size: 13px;
      font-weight: 500;
      cursor: pointer;
    }

    .al-clear-btn {
      border: 0;
      background: none;
      color: #2563eb;
      font-size: 12.5px;
      font-weight: 600;
      cursor: pointer;
      padding: 4px 6px;
    }

    .al-clear-btn:hover { text-decoration: underline; }
    .al-showing { margin-left: auto; font-size: 12.5px; color: #64748b; white-space: nowrap; }
    .al-showing b { color: #0f172a; }

    /* Table Card */
    .al-table-card {
      background: #ffffff;
      border: 1px solid #e2e8f0;
      border-radius: 14px;
      overflow: hidden;
      box-shadow: 0 1px 2px rgba(15, 23, 42, 0.03);
    }

    .al-table-wrap {
      overflow: auto;
      max-height: 68vh;
    }

    .al-table {
      width: 100%;
      border-collapse: separate;
      border-spacing: 0;
      font-size: 13px;
      color: #334155;
    }

    .al-table thead th {
      position: sticky;
      top: 0;
      z-index: 2;
      text-align: left;
      background: #f8fafc;
      padding: 11px 16px;
      color: #64748b;
      font-size: 11px;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      border-bottom: 1px solid #e2e8f0;
      white-space: nowrap;
    }

    .al-table tbody td {
      padding: 12px 16px;
      border-bottom: 1px solid #f1f5f9;
      vertical-align: middle;
      background: #ffffff;
    }

    .al-table tbody tr:last-child td { border-bottom: 0; }
    .al-table tbody tr:hover td { background: #f8fbff; }

    .al-when { color: #475569; font-variant-numeric: tabular-nums; }
    .nowrap { white-space: nowrap; }

    .al-who {
      display: inline-flex;
      align-items: center;
      gap: 9px;
      white-space: nowrap;
    }

    .al-who b { font-weight: 600; color: #0f172a; }

    .al-av {
      width: 28px;
      height: 28px;
      border-radius: 8px;
      background: #eff6ff;
      border: 1px solid #bfdbfe;
      color: #1d4ed8;
      font-size: 11px;
      font-weight: 700;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
    }

    .al-act {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      border-radius: 999px;
      padding: 3px 10px;
      font-size: 11.5px;
      font-weight: 700;
      background: #f1f5f9;
      color: #475569;
      border: 1px solid #e2e8f0;
      white-space: nowrap;
    }

    .al-act-dot { width: 6px; height: 6px; border-radius: 50%; background: currentColor; display: inline-block; }
    .act-DOWNLOAD_DOCUMENT { background: #eff6ff; color: #1d4ed8; border-color: #bfdbfe; }
    .act-VIEW_DOCUMENT { background: #eef2ff; color: #4338ca; border-color: #c7d2fe; }
    .act-UNMASK { background: #fffbeb; color: #b45309; border-color: #fde68a; }

    .al-subj { font-weight: 600; color: #0f172a; }
    .al-detail { color: #334155; }
    .al-ip { font-family: ui-monospace, Menlo, monospace; font-size: 12px; color: #475569; background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 6px; padding: 2px 7px; }
    .al-muted { color: #94a3b8; }
    .al-empty { text-align: center; color: #64748b; padding: 32px 16px !important; }
    .al-err { display: flex; align-items: center; gap: 8px; background: #fef2f2; border: 1px solid #fecaca; color: #991b1b; border-radius: 10px; padding: 12px 14px; font-size: 13px; font-weight: 600; }

    @media (max-width: 900px) { .al-kpis { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
    @media (max-width: 560px) { .al-kpis { grid-template-columns: minmax(0, 1fr); } }
  `],
})
export class DataAccessLogComponent implements OnInit {
  private http = inject(HttpClient);
  rows = signal<any[]>([]);
  error = signal('');
  q = signal('');
  action = signal('');
  datePreset = signal<DatePreset>('ALL');
  dateRange = signal<DateRange>(null);

  hasActiveFilters = computed(() => !!this.action() || !!this.q().trim() || this.datePreset() !== 'ALL');

  shown = computed(() => {
    const q = this.q().trim().toLowerCase();
    const act = this.action();
    const range = this.dateRange();
    return this.rows().filter((r) =>
      (!act || r.action === act) &&
      (!range || (r.createdAt && inDateRange(r.createdAt, range))) &&
      (!q || `${r.actorName || ''} ${r.subject || ''} ${r.detail || ''} ${r.ip || ''}`.toLowerCase().includes(q))
    );
  });

  countAction(a: string) {
    const all = this.rows();
    return !a ? all.length : all.filter((r) => r.action === a).length;
  }

  setAction(a: string) {
    this.action.set(a);
  }

  clearFilters() {
    this.action.set('');
    this.q.set('');
    this.datePreset.set('ALL');
    this.dateRange.set(null);
  }

  initials(name?: string) {
    return (name || '?').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase();
  }

  label(a: string) {
    return ({ VIEW_DOCUMENT: 'Opened document', DOWNLOAD_DOCUMENT: 'Downloaded document', UNMASK: 'Revealed number' } as any)[a] || a;
  }

  ngOnInit() { this.load(); }

  load() {
    this.http.get<any[]>(`${environment.apiUrl}/privacy/access-log`).subscribe({
      next: (r) => this.rows.set(r || []),
      error: (e) => this.error.set(e?.error?.message || 'Could not load the log'),
    });
  }

  exportCsv() {
    const lines = this.shown().map((r) => [r.createdAt, r.actorName || r.userId, this.label(r.action), r.subject || '', r.detail || '', r.ip || ''].map((v) => `"${String(v).replace(/"/g, '""')}"`).join(','));
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([['When,Who,Action,Whose data,What,IP', ...lines].join('\n')], { type: 'text/csv' }));
    a.download = 'data-access-log.csv';
    a.click();
  }
}

/** DPDP Part E (3 Dec 2026): leavers' data kept 8 years, then HR / Super Admin approve erasure. */
@Component({
  selector: 'app-data-retention',
  standalone: true,
  imports: [
    CommonModule,
    FormsModule,
    LucideShieldCheck,
    LucideClock,
    LucideAlertTriangle,
    LucideCheckCircle,
    LucideSearch,
    LucideX,
  ],
  template: `
  <div class="dr2-page">
    <!-- Header Card -->
    <div class="dr2-header-card">
      <div class="dr2-header-left">
        <div class="dr2-header-icon" aria-hidden="true">
          <svg lucideClock size="20"></svg>
        </div>
        <div class="dr2-header-copy">
          <span class="dr2-eyebrow">Settings › Data Privacy</span>
          <div class="dr2-title-row">
            <h1>Data retention</h1>
            <span class="dr2-total-pill">{{ rows().length }} {{ rows().length === 1 ? 'record' : 'records' }}</span>
          </div>
          <p>Former employees' personal data is kept for 8 years after their last working day (tax and PF records), then reviewed and erased. Payroll records stay, linked only to the employee ID.</p>
        </div>
      </div>
      <div class="dr2-policy-pill" title="Statutory retention period for tax and PF records">
        <svg lucideShieldCheck size="14" aria-hidden="true"></svg>
        <span>8-year retention policy</span>
      </div>
    </div>

    <!-- Interactive KPI Filter Cards -->
    <div class="dr2-kpis" role="group" aria-label="Filter retention records by status">
      <button type="button" class="dr2-kpi is-red" [class.is-on]="f() === 'DUE'" [attr.aria-pressed]="f() === 'DUE'" (click)="f.set('DUE')">
        <span class="dr2-kpi-icon is-red" aria-hidden="true"><svg lucideAlertTriangle size="17"></svg></span>
        <div class="dr2-kpi-copy">
          <span class="dr2-kpi-label">Due now</span>
          <b class="t-red">{{ count('DUE') }}</b>
        </div>
      </button>

      <button type="button" class="dr2-kpi is-amber" [class.is-on]="f() === 'SOON'" [attr.aria-pressed]="f() === 'SOON'" (click)="f.set('SOON')">
        <span class="dr2-kpi-icon is-amber" aria-hidden="true"><svg lucideClock size="17"></svg></span>
        <div class="dr2-kpi-copy">
          <span class="dr2-kpi-label">Due within a year</span>
          <b class="t-amber">{{ count('SOON') }}</b>
        </div>
      </button>

      <button type="button" class="dr2-kpi is-blue" [class.is-on]="f() === 'KEEP'" [attr.aria-pressed]="f() === 'KEEP'" (click)="f.set('KEEP')">
        <span class="dr2-kpi-icon is-blue" aria-hidden="true"><svg lucideShieldCheck size="17"></svg></span>
        <div class="dr2-kpi-copy">
          <span class="dr2-kpi-label">Keeping</span>
          <b class="t-blue">{{ count('KEEP') }}</b>
        </div>
      </button>

      <button type="button" class="dr2-kpi is-green" [class.is-on]="f() === 'ERASED'" [attr.aria-pressed]="f() === 'ERASED'" (click)="f.set('ERASED')">
        <span class="dr2-kpi-icon is-green" aria-hidden="true"><svg lucideCheckCircle size="17"></svg></span>
        <div class="dr2-kpi-copy">
          <span class="dr2-kpi-label">Erased</span>
          <b class="t-green">{{ count('ERASED') }}</b>
        </div>
      </button>
    </div>

    <!-- Filter Toolbar -->
    <div class="dr2-filter-bar">
      <div class="dr2-search-wrap">
        <svg lucideSearch size="14" class="dr2-search-icon" aria-hidden="true"></svg>
        <input
          type="search"
          class="dr2-search-input"
          placeholder="Search former employee name or ID…"
          aria-label="Search former employee name or ID"
          [ngModel]="q()"
          (ngModelChange)="q.set($event)">
        <button *ngIf="q()" type="button" class="dr2-search-clear" (click)="q.set('')" aria-label="Clear search">
          <svg lucideX size="12"></svg>
        </button>
      </div>
      <div class="dr2-filter-meta">
        <span class="dr2-group-pill">{{ label(f()) }}</span>
        <span class="dr2-showing">Showing <b>{{ shown().length }}</b> of {{ count(f()) }}</span>
      </div>
    </div>

    <div class="dr2-err" *ngIf="error()" role="alert">
      <svg lucideAlertTriangle size="16" aria-hidden="true"></svg>
      <span>{{ error() }}</span>
    </div>

    <!-- Table Card -->
    <div class="dr2-table-card" *ngIf="!error()">
      <div class="dr2-table-scroll">
        <table class="dr2-table">
          <thead>
            <tr>
              <th>Person</th>
              <th>Documents</th>
              <th>Last working day</th>
              <th>Keep until</th>
              <th>Status</th>
              <th *ngIf="f() === 'DUE'" class="th-right">Erasure approval</th>
            </tr>
          </thead>
          <tbody>
            <ng-container *ngFor="let r of shown()">
              <tr class="dr2-main-row" [class.is-expanded]="open() === r.employeeId">
                <td>
                  <div class="dr2-person">
                    <img class="dr2-photo" *ngIf="r.avatarUrl; else noPhoto" [src]="r.avatarUrl" alt="">
                    <ng-template #noPhoto><span class="dr2-avatar" aria-hidden="true">{{ initials(r.name) }}</span></ng-template>
                    <div class="dr2-person-copy">
                      <b>{{ r.name }}</b>
                      <span class="dr2-code" *ngIf="r.code">{{ r.code }}</span>
                    </div>
                  </div>
                </td>
                <td>
                  <button
                    type="button"
                    class="dr2-docs-btn"
                    [class.has-docs]="r.documents?.length"
                    [class.is-open]="open() === r.employeeId"
                    (click)="toggleDocs(r.employeeId)"
                    [attr.aria-expanded]="open() === r.employeeId"
                    [disabled]="!r.documents?.length">
                    <svg class="dr2-docs-ico" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
                      <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/>
                    </svg>
                    <span>{{ r.documents?.length || 0 }} {{ r.documents?.length === 1 ? 'document' : 'documents' }}</span>
                    <svg *ngIf="r.documents?.length" class="dr2-chevron" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" aria-hidden="true">
                      <polyline points="6 9 12 15 18 9"/>
                    </svg>
                  </button>
                </td>
                <td class="dr2-date">
                  <span>{{ r.lastDay | date:'d MMM y' }}</span>
                  <span class="dr2-est-pill" *ngIf="r.lastDayEstimated" title="No exit record — date the login was switched off">Estimated</span>
                </td>
                <td class="dr2-date">{{ r.eraseOn | date:'d MMM y' }}</td>
                <td>
                  <div class="dr2-status-cell">
                    <span class="dr2-st st-{{ r.status }}"><span class="dr2-dot"></span>{{ label(r.status) }}</span>
                    <small *ngIf="r.erasedAt">{{ r.erasedAt | date:'d MMM y' }} · by {{ r.erasedBy }}</small>
                  </div>
                </td>
                <td *ngIf="f() === 'DUE'" class="td-right">
                  <div class="dr2-act">
                    <input
                      class="dr2-confirm-input"
                      placeholder="Type {{ r.code || r.employeeId }} to confirm"
                      [(ngModel)]="confirm[r.employeeId]">
                    <button
                      type="button"
                      class="dr2-danger"
                      [disabled]="busy() === r.employeeId || !confirm[r.employeeId]"
                      (click)="erase(r)">
                      {{ busy() === r.employeeId ? 'Erasing…' : 'Approve erasure' }}
                    </button>
                  </div>
                </td>
              </tr>

              <!-- Full-Width Expandable Documents Drawer Row -->
              <tr class="dr2-expand-row" *ngIf="open() === r.employeeId && r.documents?.length">
                <td [attr.colspan]="f() === 'DUE' ? 6 : 5" class="dr2-expand-cell">
                  <div class="dr2-drawer">
                    <div class="dr2-drawer-head">
                      <div class="dr2-drawer-title">
                        <span>Stored documents for <b>{{ r.name }}</b></span>
                        <span class="dr2-drawer-count">{{ r.documents.length }} {{ r.documents.length === 1 ? 'file' : 'files' }}</span>
                        <span class="dr2-drawer-audit">Views &amp; downloads are logged</span>
                      </div>
                      <button type="button" class="dr2-drawer-close" (click)="toggleDocs(r.employeeId)">
                        <span>Collapse</span>
                        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" aria-hidden="true">
                          <polyline points="18 15 12 9 6 15"/>
                        </svg>
                      </button>
                    </div>
                    <div class="dr2-docs-grid">
                      <div class="dr2-doc-card" *ngFor="let d of r.documents">
                        <div class="dr2-doc-icon" [class.is-pdf]="(d.name || '').toLowerCase().endsWith('.pdf')" aria-hidden="true">
                          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                            <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/>
                          </svg>
                        </div>
                        <div class="dr2-doc-copy">
                          <b>{{ d.type || 'Document' }}</b>
                          <span [title]="d.name">{{ d.name }}</span>
                          <small>Uploaded {{ d.uploaded | date:'d MMM y' }}</small>
                        </div>
                        <div class="dr2-doc-actions">
                          <button type="button" class="dr2-doc-btn is-view" (click)="openDoc(d, false)" title="Preview document">
                            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
                              <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/>
                            </svg>
                            <span>View</span>
                          </button>
                          <button type="button" class="dr2-doc-btn is-dl" (click)="openDoc(d, true)" title="Download document">
                            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
                              <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/>
                            </svg>
                            <span>Download</span>
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>
                </td>
              </tr>
            </ng-container>
            <tr *ngIf="!shown().length">
              <td [attr.colspan]="f() === 'DUE' ? 6 : 5" class="dr2-empty-cell">
                <div class="dr2-empty-state">
                  <div class="dr2-empty-icon" aria-hidden="true">
                    <svg lucideCheckCircle size="22"></svg>
                  </div>
                  <strong>{{ q() ? 'No matching records' : emptyTitle() }}</strong>
                  <span>{{ q() ? 'Try a different name or employee ID, or clear the search.' : emptySubtitle() }}</span>
                  <button *ngIf="q()" type="button" class="dr2-empty-btn" (click)="q.set('')">Clear search</button>
                </div>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>

    <!-- Policy Footnote Banner -->
    <div class="dr2-note-card">
      <span class="dr2-note-icon" aria-hidden="true"><svg lucideAlertTriangle size="15"></svg></span>
      <p><b>Permanent action:</b> Erasure deletes the person's uploaded documents and clears personal fields (contact details, address, ID and bank numbers, photo). Payroll records remain linked only to the employee ID. This cannot be undone.</p>
    </div>
  </div>`,
  styles: [`
    .dr2-page {
      padding: 20px 28px 40px;
      max-width: 1220px;
      margin: 0 auto;
      display: flex;
      flex-direction: column;
      gap: 16px;
    }

    /* Header Card */
    .dr2-header-card {
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 16px;
      flex-wrap: wrap;
      padding: 18px 22px;
      border-radius: 16px;
      background: linear-gradient(135deg, #f8fafc 0%, #eff6ff 100%);
      border: 1px solid #dbeafe;
      box-shadow: 0 1px 2px rgba(15, 23, 42, .04);
    }
    .dr2-header-left { display: flex; align-items: flex-start; gap: 14px; min-width: 0; flex: 1; }
    .dr2-header-icon {
      width: 42px;
      height: 42px;
      border-radius: 12px;
      background: #2563eb;
      color: #fff;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
      box-shadow: 0 6px 14px rgba(37, 99, 235, .22);
    }
    .dr2-header-copy { min-width: 0; }
    .dr2-eyebrow {
      display: inline-block;
      font-size: 11px;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: .06em;
      color: #2563eb;
      margin-bottom: 2px;
    }
    .dr2-title-row { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
    .dr2-title-row h1 { margin: 0; font-size: 21px; font-weight: 700; color: #0f172a; letter-spacing: -.015em; }
    .dr2-total-pill {
      display: inline-flex;
      align-items: center;
      padding: 2px 9px;
      border-radius: 999px;
      background: #fff;
      border: 1px solid #bfdbfe;
      color: #1d4ed8;
      font-size: 11.5px;
      font-weight: 700;
    }
    .dr2-header-copy p { margin: 4px 0 0; color: #475569; font-size: 13px; line-height: 1.5; max-width: 780px; }
    .dr2-policy-pill {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      padding: 7px 12px;
      border-radius: 10px;
      background: #fff;
      border: 1px solid #cbd5e1;
      color: #334155;
      font-size: 12.5px;
      font-weight: 600;
      white-space: nowrap;
      flex-shrink: 0;
    }
    .dr2-policy-pill svg { color: #2563eb; }

    /* Interactive KPI Filter Cards */
    .dr2-kpis {
      display: grid;
      grid-template-columns: repeat(4, minmax(0, 1fr));
      gap: 12px;
    }
    .dr2-kpi {
      display: flex;
      align-items: center;
      gap: 12px;
      padding: 14px 16px;
      border-radius: 14px;
      background: #fff;
      border: 1px solid #e2e8f0;
      cursor: pointer;
      text-align: left;
      transition: border-color .15s ease, box-shadow .15s ease, transform .12s ease;
    }
    .dr2-kpi:hover { border-color: #cbd5e1; box-shadow: 0 4px 12px rgba(15, 23, 42, .05); transform: translateY(-1px); }
    .dr2-kpi.is-on { border-color: #2563eb; box-shadow: 0 0 0 3px rgba(37, 99, 235, .11); }
    .dr2-kpi.is-red.is-on { border-color: #dc2626; box-shadow: 0 0 0 3px rgba(220, 38, 38, .11); }
    .dr2-kpi.is-amber.is-on { border-color: #d97706; box-shadow: 0 0 0 3px rgba(217, 119, 6, .12); }
    .dr2-kpi.is-green.is-on { border-color: #059669; box-shadow: 0 0 0 3px rgba(5, 150, 105, .12); }
    .dr2-kpi-icon {
      width: 38px;
      height: 38px;
      border-radius: 10px;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
    }
    .dr2-kpi-icon.is-red { background: #fef2f2; color: #dc2626; }
    .dr2-kpi-icon.is-amber { background: #fffbeb; color: #d97706; }
    .dr2-kpi-icon.is-blue { background: #eff6ff; color: #2563eb; }
    .dr2-kpi-icon.is-green { background: #ecfdf5; color: #059669; }
    .dr2-kpi-copy { display: flex; flex-direction: column; min-width: 0; }
    .dr2-kpi-label { font-size: 12px; font-weight: 600; color: #64748b; }
    .dr2-kpi-copy b { font-size: 22px; font-weight: 700; line-height: 1.2; color: #0f172a; font-variant-numeric: tabular-nums; margin-top: 2px; }
    .dr2-kpi-copy b.t-red { color: #b91c1c; }
    .dr2-kpi-copy b.t-amber { color: #b45309; }
    .dr2-kpi-copy b.t-blue { color: #1d4ed8; }
    .dr2-kpi-copy b.t-green { color: #047857; }

    /* Filter Toolbar */
    .dr2-filter-bar {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      flex-wrap: wrap;
      padding: 10px 14px;
      background: #fff;
      border: 1px solid #e2e8f0;
      border-radius: 12px;
    }
    .dr2-search-wrap { position: relative; flex: 1; min-width: 240px; max-width: 380px; }
    .dr2-search-icon {
      position: absolute;
      left: 11px;
      top: 50%;
      transform: translateY(-50%);
      color: #94a3b8;
      pointer-events: none;
    }
    .dr2-search-input {
      width: 100%;
      height: 36px;
      padding: 0 30px 0 34px;
      border: 1px solid #cbd5e1;
      border-radius: 9px;
      font-size: 13px;
      color: #0f172a;
      background: #f8fafc;
      outline: none;
      transition: border-color .15s, background .15s, box-shadow .15s;
    }
    .dr2-search-input:focus { background: #fff; border-color: #2563eb; box-shadow: 0 0 0 3px rgba(37, 99, 235, .12); }
    .dr2-search-clear {
      position: absolute;
      right: 8px;
      top: 50%;
      transform: translateY(-50%);
      border: 0;
      background: #e2e8f0;
      color: #475569;
      width: 18px;
      height: 18px;
      border-radius: 999px;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      cursor: pointer;
    }
    .dr2-filter-meta { display: flex; align-items: center; gap: 10px; }
    .dr2-group-pill {
      padding: 3px 10px;
      border-radius: 999px;
      background: #f1f5f9;
      color: #334155;
      font-size: 12px;
      font-weight: 600;
    }
    .dr2-showing { font-size: 12.5px; color: #64748b; }
    .dr2-showing b { color: #0f172a; }

    /* Table Card */
    .dr2-table-card {
      background: #fff;
      border: 1px solid #e2e8f0;
      border-radius: 14px;
      overflow: hidden;
      box-shadow: 0 1px 3px rgba(15, 23, 42, .04);
    }
    .dr2-table-scroll { overflow-x: auto; }
    .dr2-table { width: 100%; border-collapse: collapse; font-size: 13px; }
    .dr2-table th {
      text-align: left;
      background: #f8fafc;
      padding: 11px 16px;
      color: #64748b;
      font-size: 11px;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: .05em;
      border-bottom: 1px solid #e2e8f0;
      white-space: nowrap;
    }
    .dr2-table th.th-right, .dr2-table td.td-right { text-align: right; }
    .dr2-table td {
      padding: 12px 16px;
      border-top: 1px solid #f1f5f9;
      color: #1e293b;
      vertical-align: middle;
    }
    .dr2-table tbody tr.dr2-main-row:hover td { background: #f8fafc; }
    .dr2-table tbody tr.dr2-main-row.is-expanded td { background: #f8fbff; border-bottom-color: transparent; }

    .dr2-person { display: flex; align-items: center; gap: 10px; }
    .dr2-photo { width: 34px; height: 34px; border-radius: 50%; object-fit: cover; flex-shrink: 0; border: 1px solid #e2e8f0; }

    /* Documents Toggle Pill */
    .dr2-docs-btn {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      height: 30px;
      padding: 0 11px;
      border-radius: 999px;
      border: 1px solid #e2e8f0;
      background: #f8fafc;
      color: #64748b;
      font-size: 12px;
      font-weight: 600;
      cursor: default;
      white-space: nowrap;
      transition: background .15s, border-color .15s, color .15s, box-shadow .15s;
    }
    .dr2-docs-btn.has-docs {
      background: #fff;
      border-color: #cbd5e1;
      color: #1e293b;
      cursor: pointer;
    }
    .dr2-docs-btn.has-docs:hover {
      background: #eff6ff;
      border-color: #93c5fd;
      color: #1d4ed8;
    }
    .dr2-docs-btn.is-open {
      background: #eff6ff;
      border-color: #3b82f6;
      color: #1d4ed8;
      box-shadow: 0 0 0 3px rgba(37, 99, 235, .1);
    }
    .dr2-docs-btn .dr2-docs-ico { opacity: .75; flex-shrink: 0; }
    .dr2-docs-btn .dr2-chevron { transition: transform .18s ease; flex-shrink: 0; }
    .dr2-docs-btn.is-open .dr2-chevron { transform: rotate(180deg); }

    /* Full-Width Expandable Drawer */
    .dr2-expand-row td.dr2-expand-cell {
      padding: 0 16px 16px !important;
      border-top: 0 !important;
      background: #f8fbff !important;
    }
    .dr2-drawer {
      background: #f1f5f9;
      border: 1px solid #dbeafe;
      border-radius: 12px;
      padding: 14px 16px 16px;
      display: flex;
      flex-direction: column;
      gap: 12px;
    }
    .dr2-drawer-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      flex-wrap: wrap;
    }
    .dr2-drawer-title {
      display: flex;
      align-items: center;
      gap: 8px;
      flex-wrap: wrap;
      font-size: 12.5px;
      color: #475569;
    }
    .dr2-drawer-title b { color: #0f172a; font-weight: 700; }
    .dr2-drawer-count {
      padding: 2px 8px;
      border-radius: 999px;
      background: #dbeafe;
      color: #1d4ed8;
      font-size: 11px;
      font-weight: 700;
    }
    .dr2-drawer-audit {
      font-size: 11.5px;
      color: #64748b;
    }
    .dr2-drawer-close {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      padding: 4px 10px;
      border-radius: 8px;
      border: 1px solid #cbd5e1;
      background: #fff;
      color: #475569;
      font-size: 12px;
      font-weight: 600;
      cursor: pointer;
    }
    .dr2-drawer-close:hover { background: #f8fafc; color: #0f172a; }

    .dr2-docs-grid {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(330px, 1fr));
      gap: 10px;
    }
    .dr2-doc-card {
      display: flex;
      align-items: center;
      gap: 11px;
      background: #fff;
      border: 1px solid #e2e8f0;
      border-radius: 11px;
      padding: 11px 12px;
      transition: border-color .15s, box-shadow .15s;
    }
    .dr2-doc-card:hover {
      border-color: #bfdbfe;
      box-shadow: 0 3px 10px rgba(15, 23, 42, .05);
    }
    .dr2-doc-icon {
      width: 36px;
      height: 36px;
      border-radius: 9px;
      background: #eff6ff;
      color: #2563eb;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
    }
    .dr2-doc-icon.is-pdf {
      background: #fef2f2;
      color: #dc2626;
    }
    .dr2-doc-copy {
      flex: 1;
      min-width: 0;
      display: flex;
      flex-direction: column;
      gap: 2px;
    }
    .dr2-doc-copy b {
      font-size: 13px;
      font-weight: 600;
      color: #0f172a;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .dr2-doc-copy span {
      font-size: 12px;
      color: #475569;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .dr2-doc-copy small {
      font-size: 11px;
      color: #94a3b8;
    }
    .dr2-doc-actions {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      flex-shrink: 0;
    }
    .dr2-doc-btn {
      display: inline-flex;
      align-items: center;
      gap: 5px;
      height: 30px;
      padding: 0 10px;
      border-radius: 8px;
      font-size: 12px;
      font-weight: 600;
      cursor: pointer;
      white-space: nowrap;
      transition: background .15s, border-color .15s, color .15s;
    }
    .dr2-doc-btn.is-view {
      border: 1px solid #cbd5e1;
      background: #fff;
      color: #334155;
    }
    .dr2-doc-btn.is-view:hover {
      background: #f8fafc;
      border-color: #94a3b8;
      color: #0f172a;
    }
    .dr2-doc-btn.is-dl {
      border: 1px solid #bfdbfe;
      background: #eff6ff;
      color: #1d4ed8;
    }
    .dr2-doc-btn.is-dl:hover {
      background: #dbeafe;
      border-color: #93c5fd;
    }
    .dr2-avatar {
      width: 32px;
      height: 32px;
      border-radius: 999px;
      background: #eff6ff;
      color: #1d4ed8;
      border: 1px solid #dbeafe;
      font-size: 11.5px;
      font-weight: 700;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
    }
    .dr2-person-copy { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
    .dr2-person-copy b { font-size: 13.5px; font-weight: 600; color: #0f172a; }
    .dr2-code {
      display: inline-block;
      width: fit-content;
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 11px;
      color: #64748b;
      background: #f1f5f9;
      padding: 1px 6px;
      border-radius: 5px;
    }

    .dr2-date { font-variant-numeric: tabular-nums; white-space: nowrap; color: #334155; }
    .dr2-est-pill {
      display: inline-block;
      margin-left: 6px;
      padding: 1px 6px;
      border-radius: 999px;
      background: #fef3c7;
      color: #92400e;
      font-size: 10.5px;
      font-weight: 600;
    }

    .dr2-status-cell { display: flex; flex-direction: column; gap: 3px; align-items: flex-start; }
    .dr2-status-cell small { color: #64748b; font-size: 11.5px; }
    .dr2-st {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      border-radius: 999px;
      padding: 3px 10px;
      font-size: 11.5px;
      font-weight: 700;
      white-space: nowrap;
    }
    .dr2-dot { width: 6px; height: 6px; border-radius: 999px; background: currentColor; }
    .st-DUE { background: #fef2f2; color: #b91c1c; border: 1px solid #fecaca; }
    .st-SOON { background: #fffbeb; color: #b45309; border: 1px solid #fde68a; }
    .st-KEEP { background: #eff6ff; color: #1d4ed8; border: 1px solid #bfdbfe; }
    .st-ERASED { background: #ecfdf5; color: #047857; border: 1px solid #a7f3d0; }

    .dr2-act { display: inline-flex; align-items: center; justify-content: flex-end; gap: 8px; }
    .dr2-confirm-input {
      height: 34px;
      border: 1px solid #cbd5e1;
      border-radius: 8px;
      padding: 0 10px;
      width: 185px;
      font-size: 12.5px;
      color: #0f172a;
      outline: none;
    }
    .dr2-confirm-input:focus { border-color: #dc2626; box-shadow: 0 0 0 3px rgba(220, 38, 38, .1); }
    .dr2-danger {
      height: 34px;
      border: 0;
      background: #dc2626;
      color: #fff;
      border-radius: 8px;
      padding: 0 13px;
      font-size: 12.5px;
      font-weight: 600;
      cursor: pointer;
      white-space: nowrap;
      transition: background .15s;
    }
    .dr2-danger:hover:not(:disabled) { background: #b91c1c; }
    .dr2-danger:disabled { opacity: .45; cursor: not-allowed; }

    /* Empty State */
    .dr2-empty-cell { padding: 44px 20px !important; background: #fff !important; }
    .dr2-empty-state {
      display: flex;
      flex-direction: column;
      align-items: center;
      text-align: center;
      gap: 6px;
      max-width: 420px;
      margin: 0 auto;
    }
    .dr2-empty-icon {
      width: 46px;
      height: 46px;
      border-radius: 14px;
      background: #ecfdf5;
      color: #059669;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      margin-bottom: 4px;
    }
    .dr2-empty-state strong { font-size: 15px; font-weight: 700; color: #0f172a; }
    .dr2-empty-state span { font-size: 13px; color: #64748b; line-height: 1.5; }
    .dr2-empty-btn {
      margin-top: 8px;
      padding: 6px 14px;
      border-radius: 8px;
      border: 1px solid #cbd5e1;
      background: #fff;
      color: #334155;
      font-size: 12.5px;
      font-weight: 600;
      cursor: pointer;
    }
    .dr2-empty-btn:hover { background: #f8fafc; }

    /* Policy Note */
    .dr2-note-card {
      display: flex;
      align-items: flex-start;
      gap: 10px;
      padding: 12px 15px;
      border-radius: 12px;
      background: #fffbeb;
      border: 1px solid #fde68a;
      color: #78350f;
      font-size: 12.5px;
      line-height: 1.5;
    }
    .dr2-note-icon { color: #d97706; flex-shrink: 0; margin-top: 1px; }
    .dr2-note-card p { margin: 0; }
    .dr2-err {
      display: flex;
      align-items: center;
      gap: 8px;
      background: #fef2f2;
      border: 1px solid #fecaca;
      color: #991b1b;
      border-radius: 12px;
      padding: 12px 16px;
      font-size: 13px;
      font-weight: 500;
    }

    @media (max-width: 900px) {
      .dr2-page { padding: 16px; }
      .dr2-kpis { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    }
  `],
})
export class DataRetentionComponent implements OnInit {
  private http = inject(HttpClient);
  /** Which person's documents are expanded. */
  open = signal<number | null>(null);
  toggleDocs(id: number) { this.open.set(this.open() === id ? null : id); }
  /** Open / download through MIRA — logged and watermarked (DPDP Part D). */
  async openDoc(d: any, download: boolean) {
    const win = download ? null : window.open('', '_blank');
    try {
      const res = await fetch(`${environment.apiUrl}/privacy/documents/${d.id}/file?download=${download ? 1 : 0}`, { headers: { Authorization: `Bearer ${getAccessToken() || ''}` } });
      if (!res.ok) throw new Error(String(res.status));
      const url = URL.createObjectURL(await res.blob());
      if (download) { const a = document.createElement('a'); a.href = url; a.download = d.name || 'document'; a.click(); }
      else if (win) win.location.href = url; else window.open(url, '_blank');
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    } catch { win?.close(); alert('Could not open the document'); }
  }
  rows = signal<any[]>([]);
  error = signal('');
  busy = signal<number | null>(null);
  f = signal<'DUE' | 'SOON' | 'KEEP' | 'ERASED'>('DUE');
  q = signal('');
  confirm: Record<number, string> = {};

  shown = computed(() => {
    const query = this.q().trim().toLowerCase();
    return this.rows().filter((r) => {
      if (r.status !== this.f()) return false;
      if (!query) return true;
      return `${r.name || ''} ${r.code || ''}`.toLowerCase().includes(query);
    });
  });

  count(s: string) { return this.rows().filter((r) => r.status === s).length; }
  label(s: string) { return ({ DUE: 'Due for erasure', SOON: 'Due within a year', KEEP: 'Keeping', ERASED: 'Erased' } as any)[s] || s; }

  initials(name?: string) {
    const parts = (name || '?').trim().split(/\s+/);
    return ((parts[0]?.[0] || '') + (parts[1]?.[0] || parts[0]?.[1] || '')).toUpperCase() || '?';
  }

  emptyTitle() {
    switch (this.f()) {
      case 'DUE': return 'No records due for erasure';
      case 'SOON': return 'Nothing due within the next year';
      case 'KEEP': return 'No former employee records in retention';
      case 'ERASED': return 'No erased records yet';
    }
  }

  emptySubtitle() {
    switch (this.f()) {
      case 'DUE': return 'All former employee records are within their 8-year statutory retention window.';
      case 'SOON': return 'No former employee records will cross the 8-year retention threshold in the next 12 months.';
      case 'KEEP': return 'Former employees within their 8-year retention period will appear here.';
      case 'ERASED': return 'Records whose personal data has been permanently erased will be logged here.';
    }
  }

  ngOnInit() {
    this.http.get<any[]>(`${environment.apiUrl}/privacy/retention`).subscribe({
      next: (r) => this.rows.set(r || []),
      error: (e) => this.error.set(e?.error?.message || 'Could not load'),
    });
  }

  erase(r: any) {
    if (!confirm(`Erase ${r.name}'s personal data and documents? This cannot be undone.`)) return;
    this.busy.set(r.employeeId);
    this.http.post<any[]>(`${environment.apiUrl}/privacy/retention/${r.employeeId}/erase`, { confirm: this.confirm[r.employeeId] }).subscribe({
      next: (rows) => { this.busy.set(null); this.rows.set(rows || []); },
      error: (e) => { this.busy.set(null); alert(e?.error?.message || 'Could not erase'); },
    });
  }
}

/** DPDP Part E (3 Dec 2026): suspected data breaches — Super Admin. */
@Component({
  selector: 'app-data-breaches',
  standalone: true,
  imports: [
    CommonModule,
    FormsModule,
    RouterModule,
    LucideShieldCheck,
    LucideAlertTriangle,
    LucideClock,
    LucideCheckCircle,
    LucideSearch,
    LucideX,
  ],
  template: `
  <div class="db-page">
    <!-- Header Card -->
    <div class="db-header-card">
      <div class="db-header-left">
        <div class="db-header-icon" aria-hidden="true">
          <svg lucideAlertTriangle size="20"></svg>
        </div>
        <div class="db-header-copy">
          <span class="db-eyebrow">Settings › Data Privacy</span>
          <div class="db-title-row">
            <h1>Data breach reports</h1>
            <span class="db-total-pill">{{ rows().length }} {{ rows().length === 1 ? 'report' : 'reports' }}</span>
          </div>
          <p>Suspected leaks or losses of personal data. Under the DPDP Act, notify the Data Protection Board and affected individuals without delay — aim for 72 hours.</p>
        </div>
      </div>
      <div class="db-header-actions">
        <span class="db-sla-pill">
          <svg lucideClock size="14" aria-hidden="true"></svg>
          <span>72h DPDP SLA</span>
        </span>
        <a routerLink="/my-data" class="db-link-btn">Open My data &amp; privacy</a>
      </div>
    </div>

    <!-- Interactive KPI Filter Cards -->
    <div class="db-kpis" role="group" aria-label="Filter breach reports by status">
      <button type="button" class="db-kpi" [class.is-on]="statusFilter() === ''" [attr.aria-pressed]="statusFilter() === ''" (click)="statusFilter.set('')">
        <span class="db-kpi-icon is-slate" aria-hidden="true"><svg lucideShieldCheck size="17"></svg></span>
        <div class="db-kpi-copy">
          <span class="db-kpi-label">All reports</span>
          <b>{{ rows().length }}</b>
        </div>
      </button>

      <button type="button" class="db-kpi is-red" [class.is-on]="statusFilter() === 'ACTIVE'" [attr.aria-pressed]="statusFilter() === 'ACTIVE'" (click)="statusFilter.set('ACTIVE')">
        <span class="db-kpi-icon is-red" aria-hidden="true"><svg lucideAlertTriangle size="17"></svg></span>
        <div class="db-kpi-copy">
          <span class="db-kpi-label">Open / Investigating</span>
          <b class="t-red">{{ countActive() }}</b>
        </div>
      </button>

      <button type="button" class="db-kpi is-blue" [class.is-on]="statusFilter() === 'NOTIFIED'" [attr.aria-pressed]="statusFilter() === 'NOTIFIED'" (click)="statusFilter.set('NOTIFIED')">
        <span class="db-kpi-icon is-blue" aria-hidden="true"><svg lucideClock size="17"></svg></span>
        <div class="db-kpi-copy">
          <span class="db-kpi-label">Board &amp; people informed</span>
          <b class="t-blue">{{ countStatus('NOTIFIED') }}</b>
        </div>
      </button>

      <button type="button" class="db-kpi is-green" [class.is-on]="statusFilter() === 'CLOSED'" [attr.aria-pressed]="statusFilter() === 'CLOSED'" (click)="statusFilter.set('CLOSED')">
        <span class="db-kpi-icon is-green" aria-hidden="true"><svg lucideCheckCircle size="17"></svg></span>
        <div class="db-kpi-copy">
          <span class="db-kpi-label">Closed</span>
          <b class="t-green">{{ countStatus('CLOSED') }}</b>
        </div>
      </button>
    </div>

    <!-- Filter Bar (when reports exist) -->
    <div class="db-filter-bar" *ngIf="rows().length">
      <div class="db-search-wrap">
        <svg lucideSearch size="14" class="db-search-icon" aria-hidden="true"></svg>
        <input
          type="search"
          class="db-search-input"
          placeholder="Search title, reporter, affected data or notes…"
          aria-label="Search breach reports"
          [ngModel]="q()"
          (ngModelChange)="q.set($event)">
        <button *ngIf="q()" type="button" class="db-search-clear" (click)="q.set('')" aria-label="Clear search">
          <svg lucideX size="12"></svg>
        </button>
      </div>
      <div class="db-filter-right">
        <button *ngIf="q() || statusFilter()" type="button" class="db-clear-btn" (click)="clearFilters()">Clear filters</button>
        <span class="db-showing">Showing <b>{{ shown().length }}</b> of {{ rows().length }}</span>
      </div>
    </div>

    <div class="db-err" *ngIf="error()" role="alert">
      <svg lucideAlertTriangle size="16" aria-hidden="true"></svg>
      <span>{{ error() }}</span>
    </div>

    <!-- Rich Empty State (No Reports) -->
    <div class="db-empty-card" *ngIf="!error() && !rows().length">
      <div class="db-empty-hero">
        <div class="db-empty-icon" aria-hidden="true">
          <svg lucideShieldCheck size="26"></svg>
        </div>
        <h2>No data breach reports</h2>
        <p>All clear — no suspected personal data leaks or security incidents have been reported. Any employee can report a suspected breach directly from <b>My data &amp; privacy</b>.</p>
        <a routerLink="/my-data" class="db-empty-cta">Go to My data &amp; privacy</a>
      </div>

      <div class="db-protocol">
        <div class="db-protocol-title">72-hour DPDP incident response checklist</div>
        <div class="db-protocol-grid">
          <div class="db-step-card">
            <span class="db-step-num">1</span>
            <div>
              <b>Contain &amp; assess</b>
              <span>Stop the leak, identify exposed data categories, and count affected individuals.</span>
            </div>
          </div>
          <div class="db-step-card">
            <span class="db-step-num">2</span>
            <div>
              <b>Notify Board &amp; people</b>
              <span>Inform the Data Protection Board of India and every affected person within 72 hours.</span>
            </div>
          </div>
          <div class="db-step-card">
            <span class="db-step-num">3</span>
            <div>
              <b>Remediate &amp; close</b>
              <span>Document root cause, preventive controls, and notification timestamps for audit.</span>
            </div>
          </div>
        </div>
      </div>
    </div>

    <!-- Filtered Empty State -->
    <div class="db-filtered-empty" *ngIf="!error() && rows().length && !shown().length">
      <strong>No matching breach reports</strong>
      <span>Try clearing your search or switching the status filter.</span>
      <button type="button" class="db-clear-btn" (click)="clearFilters()">Reset filters</button>
    </div>

    <!-- Incident Cards -->
    <div class="db-list" *ngIf="!error() && shown().length">
      <article class="db-card st-border-{{ r.status }}" *ngFor="let r of shown()">
        <div class="db-head">
          <div class="db-head-copy">
            <div class="db-card-title-row">
              <span class="db-status-pill st-{{ r.status }}"><span class="db-dot"></span>{{ statusLabel(r.status) }}</span>
              <h3>{{ r.title }}</h3>
            </div>
            <div class="db-subline">
              <span>Reported by <b>{{ r.reportedByName }}</b></span>
              <span>·</span>
              <span>Logged {{ r.createdAt | date:'d MMM y, h:mm a' }}</span>
              <span>·</span>
              <span>Discovered {{ r.discoveredAt | date:'d MMM y, h:mm a' }}</span>
            </div>
          </div>
          <div class="db-head-controls">
            <span class="db-clock" [class.late]="hoursLeft(r) < 0" *ngIf="r.status !== 'CLOSED' && r.status !== 'NOTIFIED'">
              <svg lucideClock size="13" aria-hidden="true"></svg>
              <span>{{ hoursLeft(r) >= 0 ? hoursLeft(r) + 'h left of 72h' : 'Past 72 hours' }}</span>
            </span>
            <select class="db-status-select" aria-label="Incident status" [ngModel]="r.status" (ngModelChange)="save(r, { status: $event })">
              <option value="OPEN">Open</option>
              <option value="INVESTIGATING">Investigating</option>
              <option value="NOTIFIED">Board &amp; people informed</option>
              <option value="CLOSED">Closed</option>
            </select>
          </div>
        </div>

        <p class="db-desc">{{ r.description }}</p>

        <div class="db-meta" *ngIf="r.dataAffected || r.peopleAffected">
          <div class="db-meta-pill" *ngIf="r.dataAffected">
            <span class="db-meta-label">Data affected</span>
            <b>{{ r.dataAffected }}</b>
          </div>
          <div class="db-meta-pill" *ngIf="r.peopleAffected">
            <span class="db-meta-label">People affected</span>
            <b>{{ r.peopleAffected }}</b>
          </div>
        </div>

        <div class="db-check-section">
          <div class="db-check-header">
            <span>Response checklist</span>
            <b>{{ completedSteps(r) }} / {{ steps.length }} completed</b>
          </div>
          <div class="db-check">
            <label class="db-check-item" [class.is-checked]="r.checklist?.[c.key]" *ngFor="let c of steps">
              <input type="checkbox" [checked]="r.checklist?.[c.key]" (change)="toggle(r, c.key)">
              <span>{{ c.label }}</span>
            </label>
          </div>
        </div>

        <div class="db-notes-wrap">
          <div class="db-notes-head">
            <label [attr.for]="'db-notes-' + r.id">Resolution &amp; notification notes</label>
            <span>Auto-saves when you click outside</span>
          </div>
          <textarea
            [id]="'db-notes-' + r.id"
            rows="2"
            placeholder="Notes — what was done, who was told, and when…"
            [(ngModel)]="r.notes"
            (blur)="save(r, { notes: r.notes })"></textarea>
        </div>
      </article>
    </div>
  </div>`,
  styles: [`
    .db-page {
      padding: 20px 28px 40px;
      max-width: 1220px;
      margin: 0 auto;
      display: flex;
      flex-direction: column;
      gap: 16px;
    }

    /* Header Card */
    .db-header-card {
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 16px;
      flex-wrap: wrap;
      padding: 18px 22px;
      border-radius: 16px;
      background: linear-gradient(135deg, #fffafb 0%, #fef2f2 100%);
      border: 1px solid #fecaca;
      box-shadow: 0 1px 2px rgba(15, 23, 42, .04);
    }
    .db-header-left { display: flex; align-items: flex-start; gap: 14px; min-width: 0; flex: 1; }
    .db-header-icon {
      width: 42px;
      height: 42px;
      border-radius: 12px;
      background: #dc2626;
      color: #fff;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
      box-shadow: 0 6px 14px rgba(220, 38, 38, .22);
    }
    .db-header-copy { min-width: 0; }
    .db-eyebrow {
      display: inline-block;
      font-size: 11px;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: .06em;
      color: #dc2626;
      margin-bottom: 2px;
    }
    .db-title-row { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
    .db-title-row h1 { margin: 0; font-size: 21px; font-weight: 700; color: #0f172a; letter-spacing: -.015em; }
    .db-total-pill {
      display: inline-flex;
      align-items: center;
      padding: 2px 9px;
      border-radius: 999px;
      background: #fff;
      border: 1px solid #fecaca;
      color: #b91c1c;
      font-size: 11.5px;
      font-weight: 700;
    }
    .db-header-copy p { margin: 4px 0 0; color: #475569; font-size: 13px; line-height: 1.5; max-width: 740px; }
    .db-header-actions { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; flex-shrink: 0; }
    .db-sla-pill {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      padding: 7px 11px;
      border-radius: 10px;
      background: #fffbeb;
      border: 1px solid #fde68a;
      color: #92400e;
      font-size: 12px;
      font-weight: 700;
      white-space: nowrap;
    }
    .db-link-btn {
      display: inline-flex;
      align-items: center;
      height: 34px;
      padding: 0 13px;
      border-radius: 10px;
      background: #fff;
      border: 1px solid #cbd5e1;
      color: #0f172a;
      font-size: 12.5px;
      font-weight: 600;
      text-decoration: none;
      white-space: nowrap;
      transition: background .15s, border-color .15s;
    }
    .db-link-btn:hover { background: #f8fafc; border-color: #94a3b8; }

    /* KPI Cards */
    .db-kpis {
      display: grid;
      grid-template-columns: repeat(4, minmax(0, 1fr));
      gap: 12px;
    }
    .db-kpi {
      display: flex;
      align-items: center;
      gap: 12px;
      padding: 14px 16px;
      border-radius: 14px;
      background: #fff;
      border: 1px solid #e2e8f0;
      cursor: pointer;
      text-align: left;
      transition: border-color .15s ease, box-shadow .15s ease, transform .12s ease;
    }
    .db-kpi:hover { border-color: #cbd5e1; box-shadow: 0 4px 12px rgba(15, 23, 42, .05); transform: translateY(-1px); }
    .db-kpi.is-on { border-color: #2563eb; box-shadow: 0 0 0 3px rgba(37, 99, 235, .11); }
    .db-kpi.is-red.is-on { border-color: #dc2626; box-shadow: 0 0 0 3px rgba(220, 38, 38, .11); }
    .db-kpi.is-green.is-on { border-color: #059669; box-shadow: 0 0 0 3px rgba(5, 150, 105, .12); }
    .db-kpi-icon {
      width: 38px;
      height: 38px;
      border-radius: 10px;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
    }
    .db-kpi-icon.is-slate { background: #f1f5f9; color: #475569; }
    .db-kpi-icon.is-red { background: #fef2f2; color: #dc2626; }
    .db-kpi-icon.is-blue { background: #eff6ff; color: #2563eb; }
    .db-kpi-icon.is-green { background: #ecfdf5; color: #059669; }
    .db-kpi-copy { display: flex; flex-direction: column; min-width: 0; }
    .db-kpi-label { font-size: 12px; font-weight: 600; color: #64748b; }
    .db-kpi-copy b { font-size: 22px; font-weight: 700; line-height: 1.2; color: #0f172a; font-variant-numeric: tabular-nums; margin-top: 2px; }
    .db-kpi-copy b.t-red { color: #b91c1c; }
    .db-kpi-copy b.t-blue { color: #1d4ed8; }
    .db-kpi-copy b.t-green { color: #047857; }

    /* Filter Bar */
    .db-filter-bar {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      flex-wrap: wrap;
      padding: 10px 14px;
      background: #fff;
      border: 1px solid #e2e8f0;
      border-radius: 12px;
    }
    .db-search-wrap { position: relative; flex: 1; min-width: 240px; max-width: 400px; }
    .db-search-icon { position: absolute; left: 11px; top: 50%; transform: translateY(-50%); color: #94a3b8; pointer-events: none; }
    .db-search-input {
      width: 100%;
      height: 36px;
      padding: 0 30px 0 34px;
      border: 1px solid #cbd5e1;
      border-radius: 9px;
      font-size: 13px;
      color: #0f172a;
      background: #f8fafc;
      outline: none;
    }
    .db-search-input:focus { background: #fff; border-color: #2563eb; box-shadow: 0 0 0 3px rgba(37, 99, 235, .12); }
    .db-search-clear {
      position: absolute;
      right: 8px;
      top: 50%;
      transform: translateY(-50%);
      border: 0;
      background: #e2e8f0;
      color: #475569;
      width: 18px;
      height: 18px;
      border-radius: 999px;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      cursor: pointer;
    }
    .db-filter-right { display: flex; align-items: center; gap: 10px; }
    .db-clear-btn {
      border: 1px solid #cbd5e1;
      background: #fff;
      color: #334155;
      border-radius: 8px;
      padding: 5px 11px;
      font-size: 12.5px;
      font-weight: 600;
      cursor: pointer;
    }
    .db-clear-btn:hover { background: #f8fafc; }
    .db-showing { font-size: 12.5px; color: #64748b; }
    .db-showing b { color: #0f172a; }

    /* Rich Empty State Card */
    .db-empty-card {
      background: #fff;
      border: 1px solid #e2e8f0;
      border-radius: 16px;
      overflow: hidden;
      box-shadow: 0 1px 3px rgba(15, 23, 42, .04);
    }
    .db-empty-hero {
      padding: 40px 24px 32px;
      display: flex;
      flex-direction: column;
      align-items: center;
      text-align: center;
      gap: 8px;
    }
    .db-empty-icon {
      width: 56px;
      height: 56px;
      border-radius: 16px;
      background: #ecfdf5;
      color: #059669;
      border: 1px solid #a7f3d0;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      margin-bottom: 4px;
    }
    .db-empty-hero h2 { margin: 0; font-size: 17px; font-weight: 700; color: #0f172a; }
    .db-empty-hero p { margin: 0; max-width: 520px; font-size: 13.5px; color: #64748b; line-height: 1.55; }
    .db-empty-cta {
      margin-top: 8px;
      display: inline-flex;
      align-items: center;
      height: 36px;
      padding: 0 16px;
      border-radius: 10px;
      background: #2563eb;
      color: #fff;
      font-size: 13px;
      font-weight: 600;
      text-decoration: none;
      box-shadow: 0 4px 10px rgba(37, 99, 235, .2);
      transition: background .15s;
    }
    .db-empty-cta:hover { background: #1d4ed8; }

    .db-protocol {
      background: #f8fafc;
      border-top: 1px solid #e2e8f0;
      padding: 18px 22px 22px;
    }
    .db-protocol-title {
      font-size: 11.5px;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: .05em;
      color: #64748b;
      margin-bottom: 12px;
    }
    .db-protocol-grid {
      display: grid;
      grid-template-columns: repeat(3, minmax(0, 1fr));
      gap: 12px;
    }
    .db-step-card {
      display: flex;
      align-items: flex-start;
      gap: 10px;
      background: #fff;
      border: 1px solid #e2e8f0;
      border-radius: 12px;
      padding: 13px 14px;
    }
    .db-step-num {
      width: 24px;
      height: 24px;
      border-radius: 999px;
      background: #eff6ff;
      color: #1d4ed8;
      font-size: 12px;
      font-weight: 700;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
    }
    .db-step-card b { display: block; font-size: 13px; color: #0f172a; margin-bottom: 3px; }
    .db-step-card span { display: block; font-size: 12px; color: #64748b; line-height: 1.45; }

    .db-filtered-empty {
      background: #fff;
      border: 1px solid #e2e8f0;
      border-radius: 14px;
      padding: 36px 20px;
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 6px;
      text-align: center;
    }
    .db-filtered-empty strong { font-size: 15px; color: #0f172a; }
    .db-filtered-empty span { font-size: 13px; color: #64748b; margin-bottom: 6px; }

    /* Incident Cards */
    .db-list { display: flex; flex-direction: column; gap: 14px; }
    .db-card {
      background: #fff;
      border: 1px solid #e2e8f0;
      border-left: 4px solid #cbd5e1;
      border-radius: 14px;
      padding: 18px 20px;
      display: flex;
      flex-direction: column;
      gap: 12px;
      font-size: 13px;
      box-shadow: 0 1px 3px rgba(15, 23, 42, .04);
    }
    .db-card.st-border-OPEN { border-left-color: #dc2626; }
    .db-card.st-border-INVESTIGATING { border-left-color: #d97706; }
    .db-card.st-border-NOTIFIED { border-left-color: #2563eb; }
    .db-card.st-border-CLOSED { border-left-color: #059669; }

    .db-head { display: flex; justify-content: space-between; align-items: flex-start; gap: 14px; flex-wrap: wrap; }
    .db-head-copy { flex: 1; min-width: 240px; display: flex; flex-direction: column; gap: 4px; }
    .db-card-title-row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
    .db-card-title-row h3 { margin: 0; font-size: 15.5px; font-weight: 700; color: #0f172a; }
    .db-subline { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; font-size: 12px; color: #64748b; }
    .db-subline b { color: #334155; font-weight: 600; }

    .db-status-pill {
      display: inline-flex;
      align-items: center;
      gap: 5px;
      padding: 2px 9px;
      border-radius: 999px;
      font-size: 11px;
      font-weight: 700;
      white-space: nowrap;
    }
    .db-dot { width: 6px; height: 6px; border-radius: 999px; background: currentColor; }
    .st-OPEN { background: #fef2f2; color: #b91c1c; border: 1px solid #fecaca; }
    .st-INVESTIGATING { background: #fffbeb; color: #b45309; border: 1px solid #fde68a; }
    .st-NOTIFIED { background: #eff6ff; color: #1d4ed8; border: 1px solid #bfdbfe; }
    .st-CLOSED { background: #ecfdf5; color: #047857; border: 1px solid #a7f3d0; }

    .db-head-controls { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
    .db-clock {
      display: inline-flex;
      align-items: center;
      gap: 5px;
      background: #fffbeb;
      color: #92400e;
      border: 1px solid #fde68a;
      border-radius: 999px;
      padding: 4px 10px;
      font-weight: 700;
      font-size: 12px;
      white-space: nowrap;
    }
    .db-clock.late { background: #fef2f2; color: #b91c1c; border-color: #fecaca; }
    .db-status-select {
      height: 34px;
      border: 1px solid #cbd5e1;
      border-radius: 9px;
      padding: 0 10px;
      background: #fff;
      font-size: 12.5px;
      font-weight: 600;
      color: #0f172a;
      cursor: pointer;
    }

    .db-desc { margin: 0; color: #334155; line-height: 1.55; white-space: pre-line; }

    .db-meta { display: flex; gap: 10px; flex-wrap: wrap; }
    .db-meta-pill {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      padding: 5px 11px;
      border-radius: 8px;
      background: #f8fafc;
      border: 1px solid #e2e8f0;
      font-size: 12px;
    }
    .db-meta-label { color: #64748b; font-weight: 600; }
    .db-meta-pill b { color: #0f172a; font-weight: 600; }

    .db-check-section {
      padding: 12px 14px;
      border-radius: 10px;
      background: #f8fafc;
      border: 1px solid #e2e8f0;
      display: flex;
      flex-direction: column;
      gap: 9px;
    }
    .db-check-header { display: flex; justify-content: space-between; align-items: center; font-size: 12px; color: #475569; font-weight: 600; }
    .db-check-header b { color: #0f172a; }
    .db-check { display: flex; flex-wrap: wrap; gap: 8px; }
    .db-check-item {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      padding: 5px 10px;
      border-radius: 8px;
      background: #fff;
      border: 1px solid #cbd5e1;
      font-size: 12.5px;
      color: #334155;
      cursor: pointer;
      transition: background .15s, border-color .15s;
    }
    .db-check-item.is-checked { background: #ecfdf5; border-color: #a7f3d0; color: #065f46; }
    .db-check-item input { accent-color: #059669; margin: 0; }

    .db-notes-wrap { display: flex; flex-direction: column; gap: 5px; }
    .db-notes-head { display: flex; justify-content: space-between; align-items: center; font-size: 12px; }
    .db-notes-head label { font-weight: 600; color: #334155; }
    .db-notes-head span { color: #94a3b8; font-size: 11.5px; }
    .db-card textarea {
      border: 1px solid #cbd5e1;
      border-radius: 9px;
      padding: 9px 11px;
      font: inherit;
      font-size: 13px;
      color: #0f172a;
      resize: vertical;
      outline: none;
    }
    .db-card textarea:focus { border-color: #2563eb; box-shadow: 0 0 0 3px rgba(37, 99, 235, .12); }

    .db-err {
      display: flex;
      align-items: center;
      gap: 8px;
      background: #fef2f2;
      border: 1px solid #fecaca;
      color: #991b1b;
      border-radius: 12px;
      padding: 12px 16px;
      font-size: 13px;
      font-weight: 500;
    }

    @media (max-width: 900px) {
      .db-page { padding: 16px; }
      .db-kpis { grid-template-columns: repeat(2, minmax(0, 1fr)); }
      .db-protocol-grid { grid-template-columns: 1fr; }
    }
  `],
})
export class DataBreachesComponent implements OnInit {
  private http = inject(HttpClient);
  rows = signal<any[]>([]);
  error = signal('');
  statusFilter = signal<'' | 'ACTIVE' | 'NOTIFIED' | 'CLOSED'>('');
  q = signal('');

  steps = [
    { key: 'contained', label: 'Contained / stopped' },
    { key: 'assessed', label: 'Impact assessed' },
    { key: 'boardInformed', label: 'Data Protection Board told' },
    { key: 'peopleInformed', label: 'Affected people told' },
    { key: 'lessons', label: 'Steps taken so it can\'t recur' },
  ];

  shown = computed(() => {
    const sf = this.statusFilter();
    const query = this.q().trim().toLowerCase();
    return this.rows().filter((r) => {
      if (sf === 'ACTIVE' && r.status !== 'OPEN' && r.status !== 'INVESTIGATING') return false;
      if ((sf === 'NOTIFIED' || sf === 'CLOSED') && r.status !== sf) return false;
      if (!query) return true;
      const hay = `${r.title || ''} ${r.reportedByName || ''} ${r.description || ''} ${r.dataAffected || ''} ${r.peopleAffected || ''} ${r.notes || ''}`.toLowerCase();
      return hay.includes(query);
    });
  });

  ngOnInit() { this.load(); }

  load() {
    this.http.get<any[]>(`${environment.apiUrl}/privacy/breach`).subscribe({
      next: (r) => this.rows.set(r || []),
      error: (e) => this.error.set(e?.error?.message || 'Could not load'),
    });
  }

  countActive() { return this.rows().filter((r) => r.status === 'OPEN' || r.status === 'INVESTIGATING').length; }
  countStatus(s: string) { return this.rows().filter((r) => r.status === s).length; }
  completedSteps(r: any) { return this.steps.filter((s) => !!r.checklist?.[s.key]).length; }
  statusLabel(s: string) {
    return ({ OPEN: 'Open', INVESTIGATING: 'Investigating', NOTIFIED: 'Board & people informed', CLOSED: 'Closed' } as any)[s] || s;
  }
  clearFilters() { this.statusFilter.set(''); this.q.set(''); }

  hoursLeft(r: any) { return Math.floor((new Date(r.discoveredAt).getTime() + 72 * 3600000 - Date.now()) / 3600000); }
  toggle(r: any, k: string) { const c = { ...(r.checklist || {}), [k]: !r.checklist?.[k] }; r.checklist = c; this.save(r, { checklist: c }); }
  save(r: any, body: any) { this.http.post<any>(`${environment.apiUrl}/privacy/breach/${r.id}`, body).subscribe({ next: (u) => Object.assign(r, u), error: () => undefined }); }
}
