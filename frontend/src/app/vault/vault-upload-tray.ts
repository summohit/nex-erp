import { Component, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { Router } from '@angular/router';
import { HotToastService } from '@ngneat/hot-toast';
import { LucideChevronDown, LucideChevronUp, LucideCheck, LucideAlertCircle, LucideX, LucideSlidersHorizontal } from '@lucide/angular';
import { VaultService, VaultUploadTask, fileSize } from '../services/vault.service';
import { VaultFileIconComponent } from './vault-file-icon';

/** Google Drive-style floating bottom-right live upload progress tray with real progress bars. */
@Component({
  selector: 'app-vault-upload-tray',
  standalone: true,
  imports: [CommonModule, VaultFileIconComponent, LucideChevronDown, LucideChevronUp, LucideCheck, LucideAlertCircle, LucideX, LucideSlidersHorizontal],
  template: `
    <aside class="vut-tray" *ngIf="tasks().length" aria-live="polite" aria-label="File uploads">
      <div class="vut-head" (click)="toggleMinimize()">
        <div class="vut-head-left">
          <span class="vut-head-spin" *ngIf="activeCount() > 0" aria-hidden="true"></span>
          <span class="vut-head-done" *ngIf="activeCount() === 0 && errorCount() === 0" aria-hidden="true">
            <svg lucideCheck size="13"></svg>
          </span>
          <strong class="vut-head-title">{{ headerTitle() }}</strong>
        </div>
        <div class="vut-head-btns" (click)="$event.stopPropagation()">
          <span class="vut-head-pct" *ngIf="activeCount() > 0">{{ overallPercent() }}%</span>
          <button type="button" class="vut-ico-btn" (click)="toggleMinimize()"
                  [attr.aria-label]="minimized() ? 'Expand upload list' : 'Minimize upload list'"
                  [title]="minimized() ? 'Expand' : 'Minimize'">
            <svg *ngIf="!minimized()" lucideChevronDown size="17" aria-hidden="true"></svg>
            <svg *ngIf="minimized()" lucideChevronUp size="17" aria-hidden="true"></svg>
          </button>
          <button type="button" class="vut-ico-btn" *ngIf="activeCount() === 0" (click)="close()" aria-label="Close upload tray" title="Close">
            <svg lucideX size="16" aria-hidden="true"></svg>
          </button>
        </div>
      </div>

      <!-- Overall Tray Progress Bar -->
      <div class="vut-overall-bar" *ngIf="activeCount() > 0" role="progressbar" [attr.aria-valuenow]="overallPercent()" aria-valuemin="0" aria-valuemax="100">
        <div class="vut-overall-fill" [style.width.%]="overallPercent()"></div>
      </div>

      <div class="vut-body" *ngIf="!minimized()">
        <div class="vut-row"
             *ngFor="let t of tasks(); trackBy: byUid"
             [class.is-done]="t.status === 'done'"
             [class.is-err]="t.status === 'error'"
             (click)="openIfDone(t)">
          <app-vault-file-icon type="file" [fileName]="t.fileName" [size]="24"></app-vault-file-icon>

          <div class="vut-copy">
            <div class="vut-top-line">
              <span class="vut-name" [title]="t.fileName">{{ t.title }}</span>
              <span class="vut-pct" *ngIf="t.status === 'uploading'">{{ t.progress }}%</span>
              <span class="vut-saving" *ngIf="t.status === 'saving'">Saving…</span>
              <span class="vut-queued" *ngIf="t.status === 'queued'">Queued</span>
            </div>

            <!-- Real Per-File Progress Bar -->
            <div class="vut-prog-wrap" *ngIf="t.status === 'uploading' || t.status === 'saving' || t.status === 'queued'">
              <div class="vut-prog-track" role="progressbar" [attr.aria-valuenow]="t.progress" aria-valuemin="0" aria-valuemax="100">
                <div class="vut-prog-fill"
                     [class.is-saving]="t.status === 'saving'"
                     [class.is-queued]="t.status === 'queued'"
                     [style.width.%]="t.status === 'queued' ? 0 : t.progress"></div>
              </div>
              <small class="vut-bytes" *ngIf="t.totalBytes > 0">
                <ng-container *ngIf="t.status === 'uploading'">{{ fileSize(t.loadedBytes) }} / {{ fileSize(t.totalBytes) }}</ng-container>
                <ng-container *ngIf="t.status === 'saving'">Finalizing in {{ t.folderName }}…</ng-container>
                <ng-container *ngIf="t.status === 'queued'">{{ fileSize(t.totalBytes) }} · Waiting</ng-container>
              </small>
            </div>

            <small class="vut-sub" *ngIf="t.status === 'done'">
              in {{ t.folderName }} · Private · Click to open
            </small>
            <small class="vut-sub is-err" *ngIf="t.status === 'error'" [title]="t.error || 'Upload failed'">
              {{ t.error || 'Upload failed' }}
            </small>
          </div>

          <div class="vut-state" *ngIf="t.status === 'done' || t.status === 'error'">
            <button type="button"
                    class="vut-edit-btn"
                    *ngIf="t.status === 'done' && t.docId"
                    (click)="editUploadedDoc(t, $event)"
                    [disabled]="loadingEditId() === t.docId"
                    title="Set audience, notice popup & read acknowledgment">
              <svg lucideSlidersHorizontal size="12" aria-hidden="true"></svg>
              <span>{{ loadingEditId() === t.docId ? '…' : 'Access & Notice' }}</span>
            </button>
            <span class="vut-badge is-ok" *ngIf="t.status === 'done'" title="Upload complete">
              <svg lucideCheck size="13" aria-hidden="true"></svg>
            </span>
            <span class="vut-badge is-err" *ngIf="t.status === 'error'" [title]="t.error || 'Upload failed'">
              <svg lucideAlertCircle size="14" aria-hidden="true"></svg>
            </span>
          </div>
        </div>
      </div>
    </aside>
  `,
  styles: [`
    .vut-tray {
      position: fixed;
      right: 24px;
      bottom: 0;
      z-index: 85;
      width: 384px;
      max-width: calc(100vw - 24px);
      background: #ffffff;
      border: 1px solid #d8e1ec;
      border-bottom: 0;
      border-radius: 14px 14px 0 0;
      box-shadow: 0 12px 32px rgba(15, 23, 42, 0.18), 0 2px 8px rgba(15, 23, 42, 0.08);
      overflow: hidden;
      animation: vutSlideUp 0.22s cubic-bezier(0.2, 0, 0, 1);
    }
    @keyframes vutSlideUp {
      from { transform: translateY(100%); opacity: 0.4; }
      to { transform: translateY(0); opacity: 1; }
    }
    .vut-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      padding: 12px 12px 12px 16px;
      background: #f0f4f9;
      border-bottom: 1px solid #e2e8f0;
      cursor: pointer;
      user-select: none;
    }
    .vut-head-left { display: flex; align-items: center; gap: 9px; min-width: 0; }
    .vut-head-title { font: 600 13.5px/1.2 'Inter', sans-serif; color: #1f1f1f; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .vut-head-spin {
      width: 15px;
      height: 15px;
      border-radius: 50%;
      border: 2px solid #bfdbfe;
      border-top-color: #0b57d0;
      animation: vutSpin 0.7s linear infinite;
      flex-shrink: 0;
    }
    .vut-head-done {
      width: 18px;
      height: 18px;
      border-radius: 50%;
      background: #16a34a;
      color: #ffffff;
      display: grid;
      place-items: center;
      flex-shrink: 0;
      animation: vutCheckPop 0.24s cubic-bezier(0.34, 1.56, 0.64, 1);
    }
    @keyframes vutSpin { to { transform: rotate(360deg); } }
    @keyframes vutCheckPop {
      0% { transform: scale(0.4); opacity: 0; }
      100% { transform: scale(1); opacity: 1; }
    }
    .vut-head-btns { display: flex; align-items: center; gap: 4px; flex-shrink: 0; }
    .vut-head-pct {
      font: 700 11.5px/1 'Inter', sans-serif;
      color: #0b57d0;
      background: #dbeafe;
      padding: 4px 8px;
      border-radius: 999px;
      font-variant-numeric: tabular-nums;
    }
    .vut-ico-btn {
      width: 28px;
      height: 28px;
      border-radius: 50%;
      border: 0;
      background: transparent;
      color: #444746;
      display: grid;
      place-items: center;
      cursor: pointer;
    }
    .vut-ico-btn:hover { background: rgba(31, 31, 31, 0.08); color: #1f1f1f; }

    /* Overall Tray Progress Bar */
    .vut-overall-bar {
      width: 100%;
      height: 4px;
      background: #dbeafe;
      overflow: hidden;
    }
    .vut-overall-fill {
      height: 100%;
      background: linear-gradient(90deg, #0b57d0, #3b82f6);
      transition: width 0.22s ease-out;
    }

    .vut-body {
      max-height: 290px;
      overflow-y: auto;
      background: #ffffff;
    }
    .vut-row {
      display: flex;
      align-items: center;
      gap: 11px;
      padding: 12px 14px;
      border-bottom: 1px solid #f1f5f9;
      transition: background-color 0.14s ease;
      animation: vutRowIn 0.2s cubic-bezier(0.2, 0, 0, 1);
    }
    @keyframes vutRowIn {
      from { opacity: 0; transform: translateY(6px); }
      to { opacity: 1; transform: translateY(0); }
    }
    .vut-row:last-child { border-bottom: 0; }
    .vut-row.is-done { cursor: pointer; }
    .vut-row.is-done:hover { background: #f8fafd; }

    .vut-copy { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 4px; }
    .vut-top-line { display: flex; align-items: center; justify-content: space-between; gap: 8px; min-width: 0; }
    .vut-name { font: 500 13px/1.25 'Inter', sans-serif; color: #1f1f1f; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }

    /* Visible Per-File Progress Bar */
    .vut-prog-wrap { display: flex; flex-direction: column; gap: 3px; }
    .vut-prog-track {
      width: 100%;
      height: 6px;
      border-radius: 999px;
      background: #e8eef7;
      overflow: hidden;
    }
    .vut-prog-fill {
      height: 100%;
      border-radius: 999px;
      background: linear-gradient(90deg, #0b57d0 0%, #2563eb 50%, #3b82f6 100%);
      background-size: 200% 100%;
      animation: vutBarShimmer 1.4s linear infinite;
      transition: width 0.18s ease-out;
    }
    .vut-prog-fill.is-saving {
      background: linear-gradient(90deg, #0b57d0 0%, #60a5fa 50%, #0b57d0 100%);
      background-size: 200% 100%;
      animation: vutBarShimmer 0.9s linear infinite;
    }
    @keyframes vutBarShimmer {
      0% { background-position: 200% 0; }
      100% { background-position: -200% 0; }
    }
    .vut-bytes { font: 400 11px/1.2 'Inter', sans-serif; color: #64748b; font-variant-numeric: tabular-nums; }

    .vut-sub { font-size: 11.5px; color: #64748b; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .vut-sub.is-err { color: #dc2626; }
    .vut-pct { font: 700 11.5px/1 'Inter', sans-serif; color: #0b57d0; font-variant-numeric: tabular-nums; flex-shrink: 0; }
    .vut-saving { font: 600 11px/1 'Inter', sans-serif; color: #2563eb; flex-shrink: 0; }
    .vut-queued { font: 500 11px/1 'Inter', sans-serif; color: #94a3b8; flex-shrink: 0; }

    .vut-state { flex-shrink: 0; display: flex; align-items: center; gap: 6px; }
    .vut-edit-btn {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      height: 25px;
      padding: 0 9px;
      border-radius: 999px;
      border: 1px solid #bfdbfe;
      background: #eff6ff;
      color: #1d4ed8;
      font: 600 11px/1 'Inter', sans-serif;
      cursor: pointer;
      white-space: nowrap;
      transition: background-color 0.14s ease, border-color 0.14s ease;
    }
    .vut-edit-btn:hover { background: #dbeafe; border-color: #93c5fd; }
    .vut-edit-btn:disabled { opacity: 0.6; cursor: default; }
    .vut-badge {
      width: 24px;
      height: 24px;
      border-radius: 50%;
      display: grid;
      place-items: center;
      animation: vutCheckPop 0.24s cubic-bezier(0.34, 1.56, 0.64, 1);
    }
    .vut-badge.is-ok { background: #dcfce7; color: #15803d; }
    .vut-badge.is-err { background: #fee2e2; color: #dc2626; }

    @media (max-width: 900px) {
      .vut-tray {
        right: 12px;
        left: 12px;
        bottom: calc(68px + env(safe-area-inset-bottom));
        width: auto;
        max-width: none;
        border-radius: 14px;
        border-bottom: 1px solid #d8e1ec;
      }
    }
  `],
})
export class VaultUploadTrayComponent {
  private vault = inject(VaultService);
  private router = inject(Router);
  private toast = inject(HotToastService);
  fileSize = fileSize;
  loadingEditId = signal<number | null>(null);

  tasks = this.vault.uploadTasks;
  minimized = this.vault.uploadTrayMinimized;

  activeCount = computed(() => this.tasks().filter((t) => t.status === 'queued' || t.status === 'uploading' || t.status === 'saving').length);
  doneCount = computed(() => this.tasks().filter((t) => t.status === 'done').length);
  errorCount = computed(() => this.tasks().filter((t) => t.status === 'error').length);

  overallPercent = computed(() => {
    const list = this.tasks();
    if (!list.length) return 0;
    const sum = list.reduce((acc, t) => acc + (t.status === 'done' ? 100 : t.status === 'error' ? 100 : t.progress), 0);
    return Math.round(sum / list.length);
  });

  headerTitle = computed(() => {
    const active = this.activeCount();
    const done = this.doneCount();
    const err = this.errorCount();
    if (active > 0) return `Uploading ${active} ${active === 1 ? 'item' : 'items'}…`;
    if (err > 0 && done > 0) return `${done} uploaded · ${err} failed`;
    if (err > 0) return `${err} ${err === 1 ? 'upload' : 'uploads'} failed`;
    return `${done} ${done === 1 ? 'upload' : 'uploads'} complete`;
  });

  byUid = (_: number, t: VaultUploadTask) => t.uid;
  toggleMinimize() { this.minimized.set(!this.minimized()); }
  close() { this.vault.clearUploadTray(); }
  openIfDone(t: VaultUploadTask) {
    if (t.status === 'done' && t.docId) this.router.navigate(['/vault/doc', t.docId]);
  }
  editUploadedDoc(t: VaultUploadTask, ev: Event) {
    ev.stopPropagation();
    if (!t.docId || this.loadingEditId()) return;
    this.loadingEditId.set(t.docId);
    this.vault.manage().subscribe({
      next: (res) => {
        this.loadingEditId.set(null);
        const row = (res.rows || []).find((r) => r.id === t.docId);
        if (row) this.vault.uploadModal.set({ mode: 'edit', doc: row });
        else this.toast.error('Could not load document settings');
      },
      error: () => {
        this.loadingEditId.set(null);
        this.toast.error('Could not load document settings');
      },
    });
  }
}
