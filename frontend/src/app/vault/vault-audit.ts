import { Component, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { HotToastService } from '@ngneat/hot-toast';
import { Subject, debounceTime } from 'rxjs';
import {
  LucideSearch, LucideDownload, LucideRefreshCw, LucideHistory, LucideEye, LucideUsers,
  LucideFileText, LucideFolder, LucideInfo, LucideChevronLeft, LucideChevronRight,
} from '@lucide/angular';
import { VaultService, VaultAuditRow, VaultAuditResult } from '../services/vault.service';
import { SearchableSelectComponent } from '../shared/components/searchable-select/searchable-select.component';
import { DatePresetFilterComponent, DatePreset, DateRange } from '../shared/components/date-preset-filter/date-preset-filter';

/** What each action is called on screen, and its group for the filter. */
const ACTIONS: Record<string, { label: string; group: 'Reading' | 'Sharing' | 'Documents' | 'Folders'; tone: string }> = {
  OPEN: { label: 'Opened', group: 'Reading', tone: 'read' },
  DOWNLOAD: { label: 'Downloaded', group: 'Reading', tone: 'read' },
  ZIP_DOWNLOAD: { label: 'ZIP download', group: 'Reading', tone: 'read' },
  ACKNOWLEDGE: { label: 'Acknowledged', group: 'Reading', tone: 'doc' },
  REMIND_UNREAD: { label: 'Reminded unread', group: 'Sharing', tone: 'share' },
  PUBLISH: { label: 'Published', group: 'Sharing', tone: 'share' },
  UNPUBLISH: { label: 'Unpublished', group: 'Sharing', tone: 'warn' },
  AUDIENCE: { label: 'Audience changed', group: 'Sharing', tone: 'share' },
  ACCESS: { label: 'Access changed', group: 'Sharing', tone: 'share' },
  UPLOAD: { label: 'Uploaded', group: 'Documents', tone: 'doc' },
  NEW_VERSION: { label: 'New version', group: 'Documents', tone: 'doc' },
  EDIT: { label: 'Details edited', group: 'Documents', tone: 'doc' },
  MOVE: { label: 'Moved', group: 'Documents', tone: 'doc' },
  PIN: { label: 'Pinned', group: 'Documents', tone: 'doc' },
  UNPIN: { label: 'Unpinned', group: 'Documents', tone: 'doc' },
  DELETE: { label: 'Deleted', group: 'Documents', tone: 'danger' },
  FOLDER_CREATE: { label: 'Folder created', group: 'Folders', tone: 'folder' },
  FOLDER_RENAME: { label: 'Folder renamed', group: 'Folders', tone: 'folder' },
  FOLDER_MOVE: { label: 'Folder moved', group: 'Folders', tone: 'folder' },
  FOLDER_AUDIENCE: { label: 'Folder audience changed', group: 'Folders', tone: 'share' },
  FOLDER_ACTIVE: { label: 'Folder activated', group: 'Folders', tone: 'folder' },
  FOLDER_INACTIVE: { label: 'Folder deactivated', group: 'Folders', tone: 'warn' },
  FOLDER_DELETE: { label: 'Folder deleted', group: 'Folders', tone: 'danger' },
};

/**
 * Vault Audit (Super Admin, 16 Dec 2026): who opened, downloaded, shared,
 * changed, moved or deleted which document or folder. The last 30 days;
 * older entries are removed automatically.
 */
@Component({
  selector: 'app-vault-audit',
  standalone: true,
  imports: [
    CommonModule, FormsModule, RouterLink, SearchableSelectComponent, DatePresetFilterComponent,
    LucideSearch, LucideDownload, LucideRefreshCw, LucideHistory, LucideEye, LucideUsers,
    LucideFileText, LucideFolder, LucideInfo, LucideChevronLeft, LucideChevronRight,
  ],
  template: `
  <div class="v-page va-page">
    <!-- Page Header -->
    <div class="va-head">
      <div class="va-head-copy">
        <div class="va-title-row">
          <h1 class="va-title">Audit Log</h1>
          <span class="va-retention-pill" role="note" [title]="'Entries older than ' + keptDays() + ' days are removed automatically'">
            <svg lucideInfo size="13" aria-hidden="true"></svg>
            <span>Retained for {{ keptDays() }} days</span>
          </span>
        </div>
        <p class="va-sub">Track who opened, downloaded, shared, or modified documents and folders across Vault.</p>
      </div>
      <div class="va-head-actions">
        <button type="button" class="v-icon-btn va-refresh-btn" (click)="reload()" [disabled]="loading()" title="Refresh audit log" aria-label="Refresh audit log">
          <svg lucideRefreshCw size="16" [class.is-spin]="loading()" aria-hidden="true"></svg>
        </button>
        <button type="button" class="v-btn va-export-btn" (click)="exportExcel()" [disabled]="exporting() || !total()">
          <svg lucideDownload size="15" aria-hidden="true"></svg>
          <span>{{ exporting() ? 'Exporting…' : 'Export to Excel' }}</span>
        </button>
      </div>
    </div>

    <!-- Category Pills + Live Entry Count -->
    <div class="va-tabs-bar">
      <div class="va-kpis" role="tablist" aria-label="Activity category">
        <button type="button" class="va-kpi" *ngFor="let g of groups"
                role="tab"
                [attr.aria-selected]="group() === g"
                [class.on]="group() === g"
                (click)="setGroup(g)">
          <svg *ngIf="g === ''" lucideHistory size="14" aria-hidden="true"></svg>
          <svg *ngIf="g === 'Reading'" lucideEye size="14" aria-hidden="true"></svg>
          <svg *ngIf="g === 'Sharing'" lucideUsers size="14" aria-hidden="true"></svg>
          <svg *ngIf="g === 'Documents'" lucideFileText size="14" aria-hidden="true"></svg>
          <svg *ngIf="g === 'Folders'" lucideFolder size="14" aria-hidden="true"></svg>
          <span>{{ g === '' ? 'All activity' : g }}</span>
        </button>
      </div>
      <span class="va-total-meta" *ngIf="!loading()">
        <strong>{{ total() }}</strong> {{ total() === 1 ? 'entry' : 'entries' }}
      </span>
    </div>

    <!-- Filter Chips Bar -->
    <div class="va-filters">
      <div class="va-search-box" [class.has-val]="!!search()">
        <svg lucideSearch size="15" aria-hidden="true"></svg>
        <input type="text"
               [ngModel]="search()"
               (ngModelChange)="onSearch($event)"
               placeholder="Search document, folder, person or details…"
               aria-label="Search audit log">
        <button type="button" *ngIf="search()" class="v-clear" (click)="onSearch('')" aria-label="Clear search">✕</button>
      </div>
      <app-date-preset-filter [preset]="preset()" label="When" (presetChange)="preset.set($event)" (rangeChange)="onRange($event)"></app-date-preset-filter>
      <div class="va-sel">
        <app-searchable-select [options]="peopleOptions()" [value]="actorId()" placeholder="Anyone" [clearable]="true" (valueChange)="actorId.set($event ?? null); reload()"></app-searchable-select>
      </div>
      <div class="va-sel">
        <app-searchable-select [options]="actionOptions()" [value]="action()" placeholder="Any action" [clearable]="true" (valueChange)="action.set($event ?? null); reload()"></app-searchable-select>
      </div>
      <button type="button" class="v-drive-clear-chips" *ngIf="hasFilters()" (click)="clear()">Clear filters</button>
    </div>

    <!-- Audit Table Card -->
    <div class="v-card va-card">
      <table class="v-table va-table">
        <thead>
          <tr>
            <th scope="col">When</th>
            <th scope="col">Who</th>
            <th scope="col">Action</th>
            <th scope="col">Document / folder</th>
            <th scope="col">Details</th>
          </tr>
        </thead>
        <tbody>
          <!-- Loading Skeletons -->
          <ng-container *ngIf="loading() && !rows().length">
            <tr class="va-skel-row" *ngFor="let s of [1, 2, 3, 4, 5]">
              <td><span class="va-skel" style="width: 112px;"></span></td>
              <td><span class="va-skel" style="width: 130px;"></span></td>
              <td><span class="va-skel va-skel-pill" style="width: 78px;"></span></td>
              <td><span class="va-skel" style="width: 190px;"></span></td>
              <td><span class="va-skel" style="width: 220px;"></span></td>
            </tr>
          </ng-container>

          <!-- Audit Rows -->
          <tr *ngFor="let r of rows(); trackBy: byId" class="va-row">
            <td class="va-when">
              <span class="va-when-date">{{ r.at | date:'d MMM y':'+0530' }}</span>
              <small class="va-when-time">{{ r.at | date:'h:mm a':'+0530' }}</small>
            </td>
            <td>
              <span class="va-who">
                <img *ngIf="r.actorAvatarUrl; else ini" [src]="r.actorAvatarUrl" alt="" class="v-pick-avatar">
                <ng-template #ini><span class="v-pick-avatar v-pick-avatar-ini">{{ initials(r.actorName) }}</span></ng-template>
                <span class="va-who-name">{{ r.actorName || '—' }}</span>
              </span>
            </td>
            <td>
              <span class="va-act" [ngClass]="'t-' + tone(r.action)">
                <span class="va-act-dot" aria-hidden="true"></span>
                <span>{{ label(r.action) }}</span>
              </span>
            </td>
            <td class="va-target">
              <div class="va-target-wrap">
                <span class="va-target-ico" [class.is-folder]="r.targetType === 'FOLDER'" aria-hidden="true">
                  <svg *ngIf="r.targetType === 'FOLDER'; else docIco" lucideFolder size="15"></svg>
                  <ng-template #docIco><svg lucideFileText size="15"></svg></ng-template>
                </span>
                <div class="va-target-copy">
                  <a *ngIf="r.targetType === 'DOCUMENT' && r.targetId && r.action !== 'DELETE'; else plainName"
                     [routerLink]="['/vault/doc', r.targetId]"
                     class="va-target-name">{{ cleanText(r.targetName) }}</a>
                  <ng-template #plainName>
                    <a *ngIf="r.targetType === 'FOLDER' && r.targetId && r.action !== 'FOLDER_DELETE'; else justText"
                       [routerLink]="['/vault/folder', r.targetId]"
                       class="va-target-name">{{ cleanText(r.targetName) }}</a>
                  </ng-template>
                  <ng-template #justText>
                    <span class="va-target-name is-deleted">{{ cleanText(r.targetName) || '—' }}</span>
                  </ng-template>
                  <small class="va-target-path" *ngIf="r.path && r.targetType === 'DOCUMENT'">{{ r.path }}</small>
                  <small class="va-target-path" *ngIf="r.path && r.targetType === 'FOLDER' && r.path !== r.targetName">in {{ r.path }}</small>
                </div>
              </div>
            </td>
            <td class="va-details">
              <span *ngIf="r.details; else noDet" class="va-details-text">{{ cleanText(r.details) }}</span>
              <ng-template #noDet><span class="v-muted">—</span></ng-template>
            </td>
          </tr>

          <!-- Empty State -->
          <tr *ngIf="!loading() && !rows().length">
            <td colspan="5" class="va-empty-cell">
              <div class="va-empty-box">
                <span class="va-empty-ico" aria-hidden="true"><svg lucideHistory size="24"></svg></span>
                <strong>{{ hasFilters() ? 'No matching activity' : 'No audit activity yet' }}</strong>
                <p>{{ hasFilters() ? 'Try adjusting your search query, date range, or filters.' : 'Document opens, downloads, uploads, and folder changes will appear here.' }}</p>
                <button type="button" class="v-btn" *ngIf="hasFilters()" (click)="clear()">Clear filters</button>
              </div>
            </td>
          </tr>
        </tbody>
      </table>

      <!-- Pagination -->
      <div class="va-pager" *ngIf="total() > size">
        <span class="va-pager-info">Showing <strong>{{ (page() - 1) * size + 1 }}–{{ min(page() * size, total()) }}</strong> of <strong>{{ total() }}</strong></span>
        <div class="va-pager-btns">
          <button type="button" class="v-btn va-pg-btn" [disabled]="page() === 1" (click)="go(-1)">
            <svg lucideChevronLeft size="15" aria-hidden="true"></svg> Previous
          </button>
          <button type="button" class="v-btn va-pg-btn" [disabled]="page() * size >= total()" (click)="go(1)">
            Next <svg lucideChevronRight size="15" aria-hidden="true"></svg>
          </button>
        </div>
      </div>
    </div>
  </div>`,
  styleUrls: ['./vault.css'],
  styles: [`
    .va-page { padding: 22px 28px 36px; max-width: 1440px; }

    /* Header */
    .va-head { display: flex; justify-content: space-between; align-items: flex-start; gap: 16px; margin-bottom: 18px; }
    .va-head-copy { min-width: 0; }
    .va-title-row { display: flex; align-items: center; flex-wrap: wrap; gap: 10px; }
    .va-title { margin: 0; font: 600 23px/1.2 'Outfit', 'Inter', sans-serif; color: #1f1f1f; letter-spacing: -0.015em; }
    .va-retention-pill {
      display: inline-flex; align-items: center; gap: 5px; height: 24px; padding: 0 10px;
      border-radius: 999px; background: #f0f4f9; border: 1px solid #e2e8f0;
      color: #475569; font: 500 11.5px/1 'Inter', sans-serif;
    }
    .va-retention-pill svg { color: #64748b; flex-shrink: 0; }
    .va-sub { margin: 5px 0 0; color: #5f6368; font-size: 13.5px; }
    .va-head-actions { display: flex; align-items: center; gap: 8px; flex-shrink: 0; }
    .va-refresh-btn { border: 1px solid #dde3ea; background: #ffffff; }
    .va-refresh-btn:hover { background: #f0f4f9; border-color: #cbd5e1; }
    .va-refresh-btn svg.is-spin { animation: vaSpin 0.7s linear infinite; }
    @keyframes vaSpin { to { transform: rotate(360deg); } }
    .va-export-btn { gap: 7px; }

    /* Category Tabs Row */
    .va-tabs-bar { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; margin-bottom: 12px; }
    .va-kpis { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
    .va-kpi {
      display: inline-flex; align-items: center; gap: 6px;
      height: 32px; padding: 0 13px; border-radius: 999px;
      border: 1px solid #e2e8f0; background: #ffffff;
      color: #444746; font: 500 13px/1 'Inter', sans-serif;
      cursor: pointer; transition: background-color 0.14s ease, border-color 0.14s ease, color 0.14s ease;
    }
    .va-kpi:hover { background: #f0f4f9; border-color: #cbd5e1; color: #1f1f1f; }
    .va-kpi.on { background: #c2e7ff; border-color: #a8d8ff; color: #001d35; font-weight: 600; }
    .va-kpi svg { opacity: 0.8; flex-shrink: 0; }
    .va-kpi.on svg { opacity: 1; }
    .va-total-meta { font-size: 12.5px; color: #5f6368; white-space: nowrap; }
    .va-total-meta strong { color: #1f1f1f; font-weight: 600; }

    /* Filters Row */
    .va-filters { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin-bottom: 16px; }
    .va-search-box {
      flex: 1; min-width: 240px; max-width: 420px;
      display: inline-flex; align-items: center; gap: 8px;
      height: 34px; padding: 0 11px; border-radius: 8px;
      border: 1px solid #c7c7c7; background: #ffffff; color: #5f6368;
      box-sizing: border-box; transition: border-color 0.15s ease, box-shadow 0.15s ease, background-color 0.15s ease;
    }
    .va-search-box:hover { background: #f8fafd; }
    .va-search-box:focus-within { background: #ffffff; border-color: #0b57d0; box-shadow: 0 0 0 2px rgba(11, 87, 208, 0.14); }
    .va-search-box.has-val { background: #eef4fe; border-color: #a8c7fa; }
    .va-search-box input { flex: 1; min-width: 0; border: 0; outline: none; background: transparent; font: 400 13px 'Inter', sans-serif; color: #1f1f1f; }
    .va-search-box input::placeholder { color: #747775; }
    .va-sel { width: 185px; flex-shrink: 0; }

    /* Table Card */
    .va-card { overflow-x: auto; border-radius: 14px; border: 1px solid #e3e8ef; background: #ffffff; }
    .va-table { width: 100%; border-collapse: collapse; }
    .va-table thead th {
      background: #f8fafd; color: #5f6368; font: 600 11.5px/1 'Inter', sans-serif;
      text-transform: uppercase; letter-spacing: 0.04em;
      padding: 11px 16px; border-bottom: 1px solid #e3e8ef; white-space: nowrap;
    }
    .va-table tbody td { padding: 13px 16px; vertical-align: middle; border-bottom: 1px solid #f1f5f9; }
    .va-row { transition: background-color 0.12s ease; }
    .va-row:hover { background: #f8fafd; }
    .va-row:last-child td { border-bottom: 0; }

    /* Columns */
    .va-when { white-space: nowrap; font-variant-numeric: tabular-nums; }
    .va-when-date { display: block; font: 500 13px/1.3 'Inter', sans-serif; color: #1f1f1f; }
    .va-when-time { display: block; font: 400 11.5px/1.25 'Inter', sans-serif; color: #64748b; margin-top: 1px; }

    .va-who { display: inline-flex; align-items: center; gap: 9px; white-space: nowrap; }
    .va-who-name { font: 500 13.25px/1.3 'Inter', sans-serif; color: #1f1f1f; }

    .va-act {
      display: inline-flex; align-items: center; gap: 6px;
      font: 600 12px/1 'Inter', sans-serif; padding: 5px 10px;
      border-radius: 999px; white-space: nowrap; border: 1px solid transparent;
    }
    .va-act-dot { width: 6px; height: 6px; border-radius: 50%; flex-shrink: 0; }
    .va-act.t-read { background: #f1f5f9; color: #334155; border-color: #e2e8f0; }
    .va-act.t-read .va-act-dot { background: #64748b; }
    .va-act.t-share { background: #eff6ff; color: #1d4ed8; border-color: #bfdbfe; }
    .va-act.t-share .va-act-dot { background: #2563eb; }
    .va-act.t-doc { background: #ecfdf5; color: #047857; border-color: #a7f3d0; }
    .va-act.t-doc .va-act-dot { background: #10b981; }
    .va-act.t-folder { background: #f5f3ff; color: #6d28d9; border-color: #ddd6fe; }
    .va-act.t-folder .va-act-dot { background: #7c3aed; }
    .va-act.t-warn { background: #fffbeb; color: #b45309; border-color: #fde68a; }
    .va-act.t-warn .va-act-dot { background: #f59e0b; }
    .va-act.t-danger { background: #fef2f2; color: #b91c1c; border-color: #fecaca; }
    .va-act.t-danger .va-act-dot { background: #ef4444; }

    .va-target-wrap { display: flex; align-items: center; gap: 10px; min-width: 0; }
    .va-target-ico {
      width: 32px; height: 32px; border-radius: 8px; flex-shrink: 0;
      display: grid; place-items: center;
      background: #f1f5f9; color: #475569;
    }
    .va-target-ico.is-folder { background: #eff6ff; color: #2563eb; }
    .va-target-copy { min-width: 0; }
    .va-target-name {
      display: block; font: 600 13.5px/1.3 'Inter', sans-serif; color: #0f172a;
      text-decoration: none; max-width: 300px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
    }
    a.va-target-name:hover { color: #0b57d0; text-decoration: underline; }
    .va-target-name.is-deleted { color: #64748b; }
    .va-target-path { display: block; color: #64748b; font-size: 11.5px; margin-top: 2px; }

    .va-details { max-width: 380px; }
    .va-details-text { display: block; color: #475569; font: 400 12.75px/1.45 'Inter', sans-serif; word-break: break-word; }

    /* Loading Skeleton */
    .va-skel-row td { padding: 14px 16px; }
    .va-skel {
      display: inline-block; height: 12px; border-radius: 6px;
      background: linear-gradient(90deg, #f1f5f9 25%, #e2e8f0 50%, #f1f5f9 75%);
      background-size: 200% 100%; animation: vaShimmer 1.3s ease-in-out infinite;
    }
    .va-skel-pill { height: 22px; border-radius: 999px; }
    @keyframes vaShimmer { 0% { background-position: 200% 0; } 100% { background-position: -200% 0; } }

    /* Empty State */
    .va-empty-cell { padding: 44px 20px !important; text-align: center; }
    .va-empty-box { display: flex; flex-direction: column; align-items: center; gap: 8px; max-width: 360px; margin: 0 auto; }
    .va-empty-ico { width: 48px; height: 48px; border-radius: 50%; background: #f0f4f9; color: #64748b; display: grid; place-items: center; margin-bottom: 2px; }
    .va-empty-box strong { font: 600 15px 'Inter', sans-serif; color: #1f1f1f; }
    .va-empty-box p { margin: 0 0 6px; font-size: 13px; color: #5f6368; line-height: 1.45; }

    /* Pager */
    .va-pager { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 12px 16px; border-top: 1px solid #f1f5f9; background: #fafbfd; font-size: 13px; color: #5f6368; }
    .va-pager-info strong { color: #1f1f1f; font-weight: 600; }
    .va-pager-btns { display: flex; align-items: center; gap: 8px; }
    .va-pg-btn { height: 32px; padding: 0 12px; font-size: 12.5px; }

    @media (max-width: 900px) {
      .va-page { padding: 10px 14px 24px !important; }
      .va-head { flex-direction: row; align-items: center; justify-content: space-between; gap: 10px; margin-bottom: 12px; }
      .va-title { font-size: 19px; }
      .va-sub { display: none; }
      .va-head-actions { justify-content: flex-end; }
      .va-kpis { flex-wrap: nowrap; overflow-x: auto; scrollbar-width: none; padding-bottom: 2px; max-width: 100%; }
      .va-kpis::-webkit-scrollbar { display: none; }
      .va-kpi { flex-shrink: 0; }
      .va-search-box { max-width: none; min-width: 0; width: 100%; flex: 1 1 100%; }
      .va-sel { flex: 1 1 140px; width: auto; }
      .va-pager { flex-direction: column; align-items: stretch; gap: 8px; }
      .va-pager-btns { justify-content: flex-end; }
    }
  `],
})
export class VaultAuditComponent {
  private vault = inject(VaultService);
  private toast = inject(HotToastService);
  readonly size = 50;
  groups: ('' | 'Reading' | 'Sharing' | 'Documents' | 'Folders')[] = ['', 'Reading', 'Sharing', 'Documents', 'Folders'];

  rows = signal<VaultAuditRow[]>([]);
  total = signal(0);
  keptDays = signal(30);
  people = signal<{ id: number; name: string }[]>([]);
  loading = signal(false);
  exporting = signal(false);
  page = signal(1);
  search = signal('');
  preset = signal<DatePreset>('ALL');
  range = signal<DateRange>(null);
  actorId = signal<number | null>(null);
  action = signal<string | null>(null);
  group = signal<'' | 'Reading' | 'Sharing' | 'Documents' | 'Folders'>('');
  private search$ = new Subject<void>();

  peopleOptions = computed(() => this.people().map((p) => ({ id: p.id, name: p.name })));
  actionOptions = computed(() => Object.entries(ACTIONS)
    .filter(([, a]) => !this.group() || a.group === this.group())
    .map(([k, a]) => ({ id: k, name: a.label })));
  hasFilters = computed(() => !!(this.search() || this.range() || this.actorId() || this.action() || this.group()));

  constructor() {
    this.search$.pipe(debounceTime(300)).subscribe(() => this.reload());
    this.load();
  }

  label(a: string) { return ACTIONS[a]?.label || a; }
  tone(a: string) { return ACTIONS[a]?.tone || 'read'; }
  initials(n: string | null) { return String(n || '?').split(' ').filter(Boolean).map((w) => w[0]).slice(0, 2).join('').toUpperCase(); }
  cleanText(s?: string | null) { return String(s || '').replace(/\u00e2\u0080\u00af|\u202f/g, ' '); }
  byId = (_: number, r: VaultAuditRow) => r.id;
  min(a: number, b: number) { return Math.min(a, b); }

  onSearch(v: string) { this.search.set(v); this.search$.next(); }
  onRange(r: DateRange) { this.range.set(r); this.reload(); }
  setGroup(g: '' | 'Reading' | 'Sharing' | 'Documents' | 'Folders') {
    this.group.set(this.group() === g ? '' : g);
    if (this.action() && this.group() && ACTIONS[this.action()!]?.group !== this.group()) this.action.set(null);
    this.reload();
  }
  clear() { this.search.set(''); this.range.set(null); this.preset.set('ALL'); this.actorId.set(null); this.action.set(null); this.group.set(''); this.reload(); }
  go(d: number) { this.page.set(this.page() + d); this.load(); }
  reload() { this.page.set(1); this.load(); }

  private query(page: number, size: number) {
    const r = this.range();
    const actions = this.action() || (this.group() ? Object.entries(ACTIONS).filter(([, a]) => a.group === this.group()).map(([k]) => k).join(',') : undefined);
    return {
      from: r?.from ? r.from.toISOString() : undefined,
      to: r?.to ? new Date(r.to.getTime() + (r.to.getHours() === 0 && r.to.getMinutes() === 0 ? 86400000 - 1 : 0)).toISOString() : undefined,
      actorId: this.actorId(), action: actions, search: this.search().trim() || undefined, page, size,
    };
  }

  private load() {
    this.loading.set(true);
    this.vault.audit(this.query(this.page(), this.size)).subscribe({
      next: (r: VaultAuditResult) => {
        this.rows.set(r.rows || []); this.total.set(r.total || 0); this.keptDays.set(r.keptDays || 30);
        if (r.people?.length) this.people.set(r.people);
        this.loading.set(false);
      },
      error: (e) => { this.loading.set(false); this.toast.error(e?.error?.message || 'Could not load the audit'); },
    });
  }

  /** Everything matching the filters (up to 5,000 rows) as a real .xlsx. */
  exportExcel() {
    this.exporting.set(true);
    this.vault.audit(this.query(1, 5000)).subscribe({
      next: async (r) => {
        try {
          const mod: any = await import('exceljs');
          const ExcelJS: any = mod.default ?? mod;
          const wb = new ExcelJS.Workbook();
          const ws = wb.addWorksheet('Vault audit');
          ws.columns = [
            { header: 'When (IST)', key: 'at', width: 20 }, { header: 'Who', key: 'who', width: 24 },
            { header: 'Action', key: 'action', width: 22 }, { header: 'Type', key: 'type', width: 11 },
            { header: 'Document / folder', key: 'name', width: 36 }, { header: 'Folder path', key: 'path', width: 32 },
            { header: 'Details', key: 'details', width: 60 },
          ];
          ws.getRow(1).font = { bold: true };
          const ist = (d: string) => new Date(new Date(d).getTime() + 330 * 60000).toISOString().replace('T', ' ').slice(0, 16);
          (r.rows || []).forEach((x) => ws.addRow({
            at: ist(x.at), who: x.actorName || '', action: this.label(x.action), type: x.targetType === 'FOLDER' ? 'Folder' : 'Document',
            name: this.cleanText(x.targetName), path: x.path || '', details: this.cleanText(x.details),
          }));
          const buf = await wb.xlsx.writeBuffer();
          const a = document.createElement('a');
          a.href = URL.createObjectURL(new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
          a.download = `vault-audit-${new Date().toISOString().slice(0, 10)}.xlsx`;
          a.click();
          setTimeout(() => URL.revokeObjectURL(a.href), 2000);
          if ((r.total || 0) > 5000) this.toast.info('Exported the newest 5,000 rows. Narrow the filters for the rest.');
        } catch {
          this.toast.error('Could not build the Excel file');
        }
        this.exporting.set(false);
      },
      error: () => { this.exporting.set(false); this.toast.error('Could not export'); },
    });
  }
}
