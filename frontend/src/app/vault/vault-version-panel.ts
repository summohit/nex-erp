import { Component, EventEmitter, Input, Output, computed, inject, signal } from '@angular/core';
import { CommonModule, DatePipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { VaultService } from '../services/vault.service';

export interface VaultVersionRow {
  id: number; versionNo: number; fileName: string; sizeBytes: number; uploadedAt: string;
  uploadedByName: string | null; note: string | null; label: string | null; current: boolean;
}
interface Group { head: VaultVersionRow; more: VaultVersionRow[]; day: string; }

/**
 * Version history (16 Dec 2026), Super Admin, Google Drive style: versions by day,
 * Ctrl+S saves from one editing session grouped, named versions, open, restore, name, download.
 */
@Component({
  selector: 'app-vault-version-panel',
  standalone: true,
  imports: [CommonModule, DatePipe, FormsModule],
  template: `
  <div class="vvp-backdrop" (click)="closed.emit()"></div>
  <aside class="vvp" role="dialog" aria-label="Version history">
    <header class="vvp-head">
      <div><h3>Version history</h3><p class="vvp-sub" *ngIf="title">{{ title }}</p></div>
      <button type="button" class="vvp-x" (click)="closed.emit()" aria-label="Close">×</button>
    </header>
    <label class="vvp-only"><input type="checkbox" [ngModel]="onlyNamed()" (ngModelChange)="onlyNamed.set($event)"> Only show named versions</label>
    <div class="vvp-msg" *ngIf="loading()">Loading versions…</div>
    <div class="vvp-msg" *ngIf="!loading() && !groups().length">{{ onlyNamed() ? 'No named versions yet.' : 'No versions.' }}</div>
    <div class="vvp-list">
      <ng-container *ngFor="let g of groups(); let i = index">
        <div class="vvp-day" *ngIf="i === 0 || groups()[i - 1].day !== g.day">{{ g.day }}</div>
        <ng-container *ngTemplateOutlet="row; context: { $implicit: g.head, group: g }"></ng-container>
        <ng-container *ngIf="g.more.length && open().has(g.head.id)">
          <ng-container *ngFor="let r of g.more"><ng-container *ngTemplateOutlet="row; context: { $implicit: r, child: true }"></ng-container></ng-container>
        </ng-container>
      </ng-container>
    </div>

    <ng-template #row let-r let-g="group" let-child="child">
      <div class="vvp-row" [class.is-child]="child" [class.is-on]="r.id === viewing" (click)="view.emit(r.current ? null : r.id)">
        <button type="button" class="vvp-caret" *ngIf="g?.more.length" (click)="toggle(g.head.id, $event)" [attr.aria-label]="open().has(g.head.id) ? 'Hide saves' : 'Show saves'">{{ open().has(g.head.id) ? '▾' : '▸' }}</button>
        <div class="vvp-body">
          <div class="vvp-when">{{ r.uploadedAt | date:'d MMM, h:mm a' }}</div>
          <div class="vvp-name" *ngIf="r.label && editing() !== r.id">{{ r.label }}</div>
          <input class="vvp-input" *ngIf="editing() === r.id" [(ngModel)]="draft" (click)="$event.stopPropagation()" (keydown.enter)="saveName(r)" (keydown.escape)="editing.set(null)" maxlength="80" placeholder="Name this version" autofocus>
          <div class="vvp-meta">
            <span class="vvp-cur" *ngIf="r.current">Current version</span>
            v{{ r.versionNo }} · {{ r.uploadedByName || '—' }}
            <span *ngIf="g?.more.length"> · {{ g.more.length + 1 }} saves</span>
          </div>
          <div class="vvp-note" *ngIf="r.note">{{ r.note }}</div>
        </div>
        <div class="vvp-menu-wrap" (click)="$event.stopPropagation()">
          <button type="button" class="vvp-dots" (click)="menu.set(menu() === r.id ? null : r.id)" aria-label="Version options">⋮</button>
          <div class="vvp-menu" *ngIf="menu() === r.id">
            <button type="button" (click)="menu.set(null); view.emit(r.current ? null : r.id)">Open this version</button>
            <button type="button" *ngIf="!r.current" (click)="menu.set(null); restore(r)">Restore this version</button>
            <button type="button" (click)="menu.set(null); draft = r.label || ''; editing.set(r.id)">{{ r.label ? 'Rename version' : 'Name this version' }}</button>
            <button type="button" *ngIf="r.label" (click)="menu.set(null); draft = ''; saveName(r)">Remove name</button>
            <button type="button" (click)="menu.set(null); download(r)">Download</button>
          </div>
        </div>
      </div>
    </ng-template>
  </aside>`,
  styles: [`
    .vvp { position: fixed; top: 0; right: 0; bottom: 0; width: 340px; z-index: 40; background: #fff; color: #0f172a; box-shadow: -8px 0 28px rgba(15,23,42,.18); display: flex; flex-direction: column; font-family: Inter, system-ui, sans-serif; }
    .vvp-head { display: flex; align-items: center; justify-content: space-between; padding: 16px 16px 8px 20px; }
    .vvp-backdrop { position: fixed; inset: 0; z-index: 39; background: rgba(15,23,42,.25); }
    .vvp-sub { margin: 2px 0 0; font-size: 13px; color: #64748b; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 250px; }
    .vvp-head h3 { margin: 0; font: 600 18px Outfit, Inter, sans-serif; }
    .vvp-x { border: 0; background: none; font-size: 24px; color: #64748b; cursor: pointer; width: 36px; height: 36px; border-radius: 50%; }
    .vvp-x:hover { background: #f1f5f9; }
    .vvp-only { display: flex; align-items: center; gap: 8px; padding: 4px 20px 12px; font-size: 13px; color: #475569; border-bottom: 1px solid #eef2f7; cursor: pointer; }
    .vvp-msg { padding: 24px 20px; font-size: 13px; color: #64748b; }
    .vvp-list { flex: 1; overflow: auto; padding-bottom: 24px; }
    .vvp-day { padding: 14px 20px 6px; font-size: 12px; font-weight: 600; color: #64748b; }
    .vvp-row { position: relative; display: flex; align-items: flex-start; gap: 6px; padding: 10px 12px 10px 20px; cursor: pointer; border-left: 3px solid transparent; }
    .vvp-row:hover { background: #f8fafc; }
    .vvp-row.is-on { background: #e8f0fe; border-left-color: #1a73e8; }
    .vvp-row.is-child { padding-left: 44px; }
    .vvp-caret { border: 0; background: none; color: #64748b; cursor: pointer; width: 18px; margin-left: -18px; font-size: 13px; line-height: 20px; }
    .vvp-body { flex: 1; min-width: 0; }
    .vvp-when { font-size: 14px; font-weight: 600; }
    .vvp-name { font-size: 13px; font-weight: 600; color: #1a73e8; margin-top: 1px; }
    .vvp-input { width: 100%; margin-top: 4px; padding: 6px 8px; border: 1px solid #1a73e8; border-radius: 6px; font-size: 13px; outline: none; }
    .vvp-meta { font-size: 12.5px; color: #475569; margin-top: 2px; }
    .vvp-cur { display: block; font-style: italic; color: #64748b; }
    .vvp-note { font-size: 12px; color: #94a3b8; margin-top: 2px; }
    .vvp-menu-wrap { position: relative; }
    .vvp-dots { border: 0; background: none; width: 30px; height: 30px; border-radius: 50%; color: #475569; cursor: pointer; font-size: 18px; opacity: 0; }
    .vvp-row:hover .vvp-dots, .vvp-row.is-on .vvp-dots, .vvp-dots:focus-visible { opacity: 1; }
    .vvp-dots:hover { background: #e2e8f0; }
    .vvp-menu { position: absolute; right: 0; top: 32px; z-index: 2; min-width: 200px; background: #fff; border-radius: 10px; box-shadow: 0 8px 24px rgba(15,23,42,.18); padding: 6px 0; }
    .vvp-menu button { display: block; width: 100%; text-align: left; padding: 9px 16px; border: 0; background: none; font-size: 13.5px; color: #1e293b; cursor: pointer; }
    .vvp-menu button:hover { background: #f1f5f9; }
  `],
})
export class VaultVersionPanelComponent {
  private vault = inject(VaultService);
  @Input() set docId(id: number) { this.id = id; this.reload(); }
  @Input() viewing: number | null = null;
  @Input() title = '';
  @Output() view = new EventEmitter<number | null>();
  @Output() restored = new EventEmitter<number>();
  @Output() closed = new EventEmitter<void>();
  private id = 0;
  rows = signal<VaultVersionRow[]>([]);
  loading = signal(true);
  onlyNamed = signal(false);
  open = signal<Set<number>>(new Set());
  menu = signal<number | null>(null);
  editing = signal<number | null>(null);
  draft = '';

  /** Ctrl+S saves from one editing session (same person, under 30 minutes apart) form one group. */
  groups = computed<Group[]>(() => {
    const rows = this.rows().filter((r) => !this.onlyNamed() || !!r.label);
    const out: Group[] = [];
    const day = (d: string) => new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' });
    const isEdit = (r: VaultVersionRow) => String(r.note || '').startsWith('Edited in MIRA') && !r.label;
    for (const r of rows) {
      const g = out[out.length - 1];
      const prev = g ? (g.more[g.more.length - 1] || g.head) : null;
      if (g && !this.onlyNamed() && isEdit(r) && isEdit(prev!) && prev!.uploadedByName === r.uploadedByName
        && new Date(prev!.uploadedAt).getTime() - new Date(r.uploadedAt).getTime() < 30 * 60000 && !r.current) {
        g.more.push(r);
      } else out.push({ head: r, more: [], day: day(r.uploadedAt) });
    }
    return out;
  });

  reload() {
    if (!this.id) return;
    this.loading.set(true);
    this.vault.versions(this.id).subscribe({
      next: (r) => { this.rows.set((r || []) as VaultVersionRow[]); this.loading.set(false); },
      error: () => { this.rows.set([]); this.loading.set(false); },
    });
  }
  toggle(id: number, ev: Event) { ev.stopPropagation(); const s = new Set(this.open()); s.has(id) ? s.delete(id) : s.add(id); this.open.set(s); }
  restore(r: VaultVersionRow) {
    if (!confirm(`Restore v${r.versionNo}? It becomes the newest version; nothing is deleted.`)) return;
    this.vault.restoreVersion(this.id, r.id).subscribe({
      next: () => { this.reload(); this.restored.emit(r.id); },
      error: (e) => alert(e?.error?.message || 'Could not restore this version.'),
    });
  }
  saveName(r: VaultVersionRow) {
    const label = this.draft.trim();
    this.editing.set(null);
    this.vault.nameVersion(this.id, r.id, label).subscribe({
      next: () => this.rows.update((all) => all.map((x) => (x.id === r.id ? { ...x, label: label || null } : x))),
      error: (e) => alert(e?.error?.message || 'Could not save the name.'),
    });
  }
  download(r: VaultVersionRow) {
    this.vault.file(this.id, true, r.id).subscribe((blob) => {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob); a.download = r.fileName; a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    });
  }
}
