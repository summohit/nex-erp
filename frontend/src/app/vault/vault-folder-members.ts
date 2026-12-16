import { Component, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { LucideFolder, LucideUsers, LucideSearch, LucideInfo, LucidePencil, LucideAlertCircle } from '@lucide/angular';
import { VaultService, VaultFolderMembers, FOLDER_COLORS } from '../services/vault.service';

/** "Who can see this folder" (Super Admin, 16 Dec 2026): everyone its audience reaches through every parent folder. */
@Component({
  selector: 'app-vault-folder-members',
  standalone: true,
  imports: [CommonModule, FormsModule, LucideFolder, LucideUsers, LucideSearch, LucideInfo, LucidePencil, LucideAlertCircle],
  template: `
  <div class="v-overlay" (click)="close()">
    <div class="v-modal v-fmm" (click)="$event.stopPropagation()" role="dialog" aria-modal="true" aria-label="Who can see this folder">
      <div class="v-modal-head v-fmm-head">
        <div class="v-fmm-head-left">
          <span class="v-fmm-ico" [style.background]="colors[folder?.color || '']?.bg || '#e0efff'" aria-hidden="true">
            <svg lucideFolder size="20"
                 [style.color]="colors[folder?.color || '']?.fg || '#3b82f6'"
                 [style.fill]="colors[folder?.color || '']?.fg || '#3b82f6'"></svg>
          </span>
          <div class="v-fmm-head-copy">
            <h3>Who can see this folder</h3>
            <p class="v-fmm-path">{{ (data()?.path || [folder?.name]).join(' › ') }}</p>
          </div>
        </div>
        <button type="button" class="v-x" (click)="close()" aria-label="Close">✕</button>
      </div>

      <div class="v-modal-body v-fmm-body">
        <div class="v-fmm-warn" *ngIf="folder?.isActive === false" role="note">
          <svg lucideAlertCircle size="15" aria-hidden="true"></svg>
          <span>This folder is inactive, so right now only Super Admins can see it. These people will see it once it is active again.</span>
        </div>

        <div class="v-fmm-toolbar">
          <span class="v-fmm-count">
            <svg lucideUsers size="14" aria-hidden="true"></svg>
            <ng-container *ngIf="data() as d; else loadingCount">
              <strong>{{ d.count }} {{ d.count === 1 ? 'person' : 'people' }}</strong>
            </ng-container>
            <ng-template #loadingCount><span>Loading…</span></ng-template>
          </span>
          <div class="v-fmm-search-wrap">
            <svg lucideSearch size="14" aria-hidden="true"></svg>
            <input type="text"
                   [ngModel]="q()"
                   (ngModelChange)="q.set($event)"
                   placeholder="Search people…"
                   aria-label="Search people">
            <button type="button" *ngIf="q()" class="v-fmm-clear" (click)="q.set('')" aria-label="Clear search">✕</button>
          </div>
        </div>

        <!-- Loading Skeleton -->
        <div class="v-fmm-list" *ngIf="!data()">
          <div class="v-fmm-skel-row" *ngFor="let s of [1, 2, 3]">
            <span class="v-fmm-skel-av"></span>
            <div class="v-fmm-skel-lines">
              <span class="v-fmm-skel-line" style="width: 140px;"></span>
              <span class="v-fmm-skel-line is-sm" style="width: 200px;"></span>
            </div>
          </div>
        </div>

        <!-- Member Rows -->
        <div class="v-fmm-list" *ngIf="data()">
          <div class="v-fmm-row" *ngFor="let u of shown()">
            <img *ngIf="u.avatarUrl; else ini" [src]="u.avatarUrl" alt="" class="v-fmm-av">
            <ng-template #ini><span class="v-fmm-av v-fmm-av-ini">{{ initials(u.name) }}</span></ng-template>
            <div class="v-fmm-user">
              <strong>{{ u.name }}</strong>
              <small>{{ [u.designation, u.department].filter(isText).join(' · ') || u.code }}</small>
            </div>
            <span class="v-fmm-code" *ngIf="u.code">{{ u.code }}</span>
          </div>
          <div class="v-fmm-empty" *ngIf="!shown().length">
            <svg lucideUsers size="22" aria-hidden="true"></svg>
            <p>{{ q() ? 'No people match "' + q() + '".' : 'Nobody can see this folder yet.' }}</p>
          </div>
        </div>

        <div class="v-fmm-info">
          <svg lucideInfo size="14" aria-hidden="true"></svg>
          <span>Documents inside can narrow this further; each document's own list shows exactly who sees it.</span>
        </div>
      </div>

      <div class="v-modal-foot v-fmm-foot">
        <button type="button" class="v-btn v-fmm-manage-btn" *ngIf="folder" (click)="manageAccess()">
          <svg lucidePencil size="14" aria-hidden="true"></svg>
          <span>Manage access</span>
        </button>
        <button type="button" class="v-btn v-btn-primary" (click)="close()">Done</button>
      </div>
    </div>
  </div>`,
  styleUrls: ['./vault.css'],
  styles: [`
    .v-fmm { width: min(520px, 94vw); max-height: 86vh; display: flex; flex-direction: column; border-radius: 18px; overflow: hidden; }

    .v-fmm-head {
      display: flex; align-items: center; justify-content: space-between; gap: 12px;
      padding: 18px 22px 15px; border-bottom: 1px solid #eef2f7; background: #ffffff;
    }
    .v-fmm-head-left { display: flex; align-items: center; gap: 12px; min-width: 0; }
    .v-fmm-ico { width: 40px; height: 40px; border-radius: 11px; flex-shrink: 0; display: grid; place-items: center; }
    .v-fmm-head-copy { min-width: 0; }
    .v-fmm-head h3 { margin: 0; font: 600 17px/1.25 'Outfit', 'Inter', sans-serif; color: #0f172a; }
    .v-fmm-path { margin: 2px 0 0; font-size: 12.5px; color: #64748b; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 350px; }

    .v-fmm-body { overflow-y: auto; padding: 16px 22px 18px; display: flex; flex-direction: column; gap: 14px; }

    .v-fmm-warn {
      display: flex; align-items: flex-start; gap: 8px;
      font-size: 12.5px; line-height: 1.45; background: #fffbeb; border: 1px solid #fde68a;
      color: #92400e; border-radius: 10px; padding: 9px 12px;
    }
    .v-fmm-warn svg { flex-shrink: 0; margin-top: 1px; }

    .v-fmm-toolbar { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; }
    .v-fmm-count {
      display: inline-flex; align-items: center; gap: 6px; height: 28px; padding: 0 11px;
      border-radius: 999px; background: #eff6ff; border: 1px solid #dbeafe;
      color: #1d4ed8; font-size: 12.5px;
    }
    .v-fmm-search-wrap {
      display: inline-flex; align-items: center; gap: 7px;
      height: 34px; padding: 0 10px; border-radius: 999px;
      border: 1px solid #d0d7e2; background: #f8fafd; color: #64748b;
      flex: 1; min-width: 170px; max-width: 230px; box-sizing: border-box;
      transition: border-color 0.15s ease, background-color 0.15s ease, box-shadow 0.15s ease;
    }
    .v-fmm-search-wrap:focus-within { background: #ffffff; border-color: #0b57d0; box-shadow: 0 0 0 2px rgba(11, 87, 208, 0.14); }
    .v-fmm-search-wrap input { flex: 1; min-width: 0; border: 0; outline: none; background: transparent; font: 400 13px 'Inter', sans-serif; color: #0f172a; }
    .v-fmm-search-wrap input::placeholder { color: #94a3b8; }
    .v-fmm-clear { border: 0; background: transparent; color: #64748b; cursor: pointer; font-size: 12px; padding: 2px; line-height: 1; }

    .v-fmm-list {
      display: flex; flex-direction: column; gap: 2px;
      max-height: 290px; overflow-y: auto;
      border: 1px solid #eef2f7; border-radius: 12px; padding: 6px; background: #ffffff;
    }
    .v-fmm-row {
      display: flex; align-items: center; gap: 11px;
      padding: 8px 10px; border-radius: 10px;
      transition: background-color 0.12s ease;
    }
    .v-fmm-row:hover { background: #f8fafd; }
    .v-fmm-av { width: 36px; height: 36px; border-radius: 50%; object-fit: cover; flex-shrink: 0; }
    .v-fmm-av-ini { display: inline-grid; place-items: center; background: #d3e3fd; color: #0b57d0; font: 600 12.5px 'Inter', sans-serif; }
    .v-fmm-user { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 1px; }
    .v-fmm-user strong { font: 600 13.5px/1.3 'Inter', sans-serif; color: #0f172a; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .v-fmm-user small { font-size: 12px; color: #64748b; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .v-fmm-code {
      font: 500 11px/1 'Inter', sans-serif; color: #64748b;
      background: #f1f5f9; border: 1px solid #e2e8f0; border-radius: 999px;
      padding: 4px 8px; flex-shrink: 0;
    }

    .v-fmm-empty { display: flex; flex-direction: column; align-items: center; gap: 6px; padding: 24px 12px; color: #64748b; text-align: center; }
    .v-fmm-empty p { margin: 0; font-size: 13px; }

    .v-fmm-skel-row { display: flex; align-items: center; gap: 11px; padding: 8px 10px; }
    .v-fmm-skel-av { width: 36px; height: 36px; border-radius: 50%; background: #eef2f7; flex-shrink: 0; }
    .v-fmm-skel-lines { display: flex; flex-direction: column; gap: 6px; flex: 1; }
    .v-fmm-skel-line { height: 11px; border-radius: 6px; background: #eef2f7; display: block; }
    .v-fmm-skel-line.is-sm { height: 9px; opacity: 0.7; }

    .v-fmm-info {
      display: flex; align-items: flex-start; gap: 8px;
      font-size: 12px; line-height: 1.45; color: #475569;
      background: #f8fafd; border: 1px solid #e2e8f0; border-radius: 10px; padding: 9px 12px;
    }
    .v-fmm-info svg { color: #64748b; flex-shrink: 0; margin-top: 1px; }

    .v-fmm-foot {
      display: flex; align-items: center; justify-content: space-between; gap: 10px;
      padding: 13px 22px; border-top: 1px solid #eef2f7; background: #fafbfd;
    }
    .v-fmm-manage-btn { gap: 6px; }
  `],
})
export class VaultFolderMembersComponent {
  private vault = inject(VaultService);
  colors = FOLDER_COLORS;
  folder = this.vault.folderMembersFor();
  data = signal<VaultFolderMembers | null>(null);
  q = signal('');
  shown = computed(() => {
    const t = this.q().trim().toLowerCase();
    const us = this.data()?.users || [];
    return t ? us.filter((u) => `${u.name} ${u.designation || ''} ${u.department || ''} ${u.code || ''}`.toLowerCase().includes(t)) : us;
  });
  isText = (x: any) => !!x;
  constructor() {
    if (this.folder) this.vault.folderMembers(this.folder.id).subscribe({ next: (d) => this.data.set(d), error: () => this.data.set({ id: 0, name: '', path: [], count: 0, users: [] }) });
  }
  initials(n: string) { return String(n || '?').split(' ').filter(Boolean).map((w) => w[0]).slice(0, 2).join('').toUpperCase(); }
  manageAccess() {
    const f = this.folder;
    this.vault.folderMembersFor.set(null);
    if (f) this.vault.folderModal.set({ folder: f });
  }
  close() { this.vault.folderMembersFor.set(null); }
}
