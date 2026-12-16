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
      <span class="vvp-head-ico" aria-hidden="true">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/><path d="M12 7v5l3 3"/></svg>
      </span>
      <div class="vvp-head-txt">
        <h3>Version history</h3>
        <p class="vvp-sub" [title]="title">{{ title }}</p>
      </div>
      <button type="button" class="vvp-x" (click)="closed.emit()" aria-label="Close">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M18 6 6 18M6 6l12 12"/></svg>
      </button>
    </header>

    <div class="vvp-tools">
      <div class="vvp-seg" role="tablist">
        <button type="button" role="tab" [class.on]="!onlyNamed()" (click)="onlyNamed.set(false)">All <span>{{ rows().length }}</span></button>
        <button type="button" role="tab" [class.on]="onlyNamed()" (click)="onlyNamed.set(true)">Named <span>{{ namedCount() }}</span></button>
      </div>
    </div>

    <div class="vvp-list">
      <div class="vvp-skel" *ngIf="loading()"><div></div><div></div><div></div></div>
      <div class="vvp-empty" *ngIf="!loading() && !groups().length">
        <b>{{ onlyNamed() ? 'No named versions yet' : 'No versions' }}</b>
        <span *ngIf="onlyNamed()">Open a version's ⋮ menu and choose “Name this version” to keep it easy to find.</span>
      </div>
      <ng-container *ngFor="let g of groups(); let i = index">
        <div class="vvp-day" *ngIf="i === 0 || groups()[i - 1].day !== g.day">{{ g.day }}</div>
        <ng-container *ngTemplateOutlet="row; context: { $implicit: g.head, group: g }"></ng-container>
        <div class="vvp-saves" *ngIf="g.more.length && open().has(g.head.id)">
          <ng-container *ngFor="let r of g.more"><ng-container *ngTemplateOutlet="row; context: { $implicit: r, child: true }"></ng-container></ng-container>
        </div>
      </ng-container>
    </div>

    <footer class="vvp-foot">Restoring a version adds it as the newest one. Nothing is ever lost.</footer>

    <ng-template #row let-r let-g="group" let-child="child">
      <div class="vvp-row" [class.is-child]="child" [class.is-on]="isOn(r)" [class.is-cur]="r.current" (click)="view.emit(r.current ? null : r.id)" tabindex="0" (keydown.enter)="view.emit(r.current ? null : r.id)">
        <span class="vvp-rail" aria-hidden="true"><span class="vvp-dot"></span></span>
        <div class="vvp-body">
          <div class="vvp-top">
            <span class="vvp-when">{{ r.uploadedAt | date:'d MMM, h:mm a' }}</span>
            <span class="vvp-chip is-cur" *ngIf="r.current">Current</span>
            <span class="vvp-chip is-viewing" *ngIf="!r.current && r.id === viewing">Viewing</span>
          </div>
          <div class="vvp-label" *ngIf="r.label && editing() !== r.id">
            <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M20.6 13.4 13.4 20.6a2 2 0 0 1-2.8 0L3 13V3h10l7.6 7.6a2 2 0 0 1 0 2.8zM7.5 9A1.5 1.5 0 1 0 7.5 6a1.5 1.5 0 0 0 0 3z"/></svg>
            {{ r.label }}
          </div>
          <div class="vvp-edit" *ngIf="editing() === r.id" (click)="$event.stopPropagation()">
            <input class="vvp-input" [(ngModel)]="draft" (keydown.enter)="saveName(r)" (keydown.escape)="editing.set(null)" maxlength="80" placeholder="Name this version" autofocus>
            <button type="button" class="vvp-mini is-primary" (click)="saveName(r)">Save</button>
            <button type="button" class="vvp-mini" (click)="editing.set(null)">Cancel</button>
          </div>
          <div class="vvp-who">
            <span class="vvp-av" [style.background]="color(r.uploadedByName)">{{ initials(r.uploadedByName) }}</span>
            <span class="vvp-who-name">{{ r.uploadedByName || 'Unknown' }}</span>
          </div>
          <div class="vvp-meta">
            <span class="vvp-kind" [ngClass]="'k-' + kind(r)">{{ kindLabel(r) }}</span>
            <span>v{{ r.versionNo }}</span><span>·</span><span>{{ size(r.sizeBytes) }}</span>
          </div>
          <button type="button" class="vvp-more" *ngIf="g?.more.length" (click)="toggle(g.head.id, $event)">
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" [style.transform]="open().has(g.head.id) ? 'rotate(90deg)' : ''"><path d="m9 18 6-6-6-6"/></svg>
            {{ open().has(g.head.id) ? 'Hide' : 'Show' }} {{ g.more.length }} earlier {{ g.more.length === 1 ? 'save' : 'saves' }}
          </button>
        </div>
        <div class="vvp-acts" (click)="$event.stopPropagation()">
          <button type="button" class="vvp-ico" *ngIf="!r.current" (click)="restore(r)" title="Restore this version" aria-label="Restore this version">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/></svg>
          </button>
          <div class="vvp-menu-wrap">
            <button type="button" class="vvp-ico" (click)="menu.set(menu() === r.id ? null : r.id)" title="More" aria-label="Version options">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><circle cx="12" cy="5" r="1.8"/><circle cx="12" cy="12" r="1.8"/><circle cx="12" cy="19" r="1.8"/></svg>
            </button>
            <div class="vvp-menu" *ngIf="menu() === r.id">
              <button type="button" (click)="menu.set(null); view.emit(r.current ? null : r.id)">Open this version</button>
              <button type="button" *ngIf="!r.current" (click)="menu.set(null); restore(r)">Restore this version</button>
              <button type="button" (click)="menu.set(null); draft = r.label || ''; editing.set(r.id)">{{ r.label ? 'Rename version' : 'Name this version' }}</button>
              <button type="button" *ngIf="r.label" (click)="menu.set(null); draft = ''; saveName(r)">Remove name</button>
              <div class="vvp-sep"></div>
              <button type="button" (click)="menu.set(null); download(r)">Download</button>
            </div>
          </div>
        </div>
      </div>
    </ng-template>
  </aside>`,
  styles: [`
    .vvp-backdrop { position: fixed; inset: 0; z-index: 39; background: rgba(15,23,42,.28); animation: vvpFade .15s ease; }
    .vvp { position: fixed; top: 0; right: 0; bottom: 0; width: 380px; max-width: 100vw; z-index: 40; background: #fff; color: #0f172a; box-shadow: -12px 0 32px rgba(15,23,42,.16); display: flex; flex-direction: column; font-family: Inter, system-ui, sans-serif; animation: vvpIn .2s ease; }
    @keyframes vvpIn { from { transform: translateX(24px); opacity: 0; } }
    @keyframes vvpFade { from { opacity: 0; } }
    .vvp-head { display: flex; align-items: center; gap: 12px; padding: 18px 16px 14px 20px; border-bottom: 1px solid #eef2f7; }
    .vvp-head-ico { width: 36px; height: 36px; border-radius: 10px; background: #e8f0fe; color: #1a73e8; display: inline-flex; align-items: center; justify-content: center; flex: none; }
    .vvp-head-txt { flex: 1; min-width: 0; }
    .vvp-head h3 { margin: 0; font: 600 17px/1.25 Outfit, Inter, sans-serif; }
    .vvp-sub { margin: 2px 0 0; font-size: 12.5px; color: #64748b; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .vvp-x { border: 0; background: none; color: #64748b; cursor: pointer; width: 34px; height: 34px; border-radius: 50%; display: inline-flex; align-items: center; justify-content: center; flex: none; }
    .vvp-x:hover { background: #f1f5f9; color: #0f172a; }
    .vvp-tools { padding: 12px 20px; }
    .vvp-seg { display: inline-flex; padding: 3px; background: #f1f5f9; border-radius: 10px; }
    .vvp-seg button { border: 0; background: none; padding: 6px 14px; border-radius: 8px; font: 500 13px Inter, sans-serif; color: #475569; cursor: pointer; }
    .vvp-seg button span { margin-left: 4px; font-size: 11.5px; color: #94a3b8; }
    .vvp-seg button.on { background: #fff; color: #0f172a; box-shadow: 0 1px 3px rgba(15,23,42,.12); }
    .vvp-seg button.on span { color: #1a73e8; }
    .vvp-list { flex: 1; overflow: auto; padding: 0 12px 16px; }
    .vvp-day { position: sticky; top: 0; z-index: 1; background: #fff; padding: 12px 10px 6px; font-size: 11.5px; font-weight: 600; letter-spacing: .02em; color: #64748b; }
    .vvp-row { position: relative; display: flex; gap: 10px; padding: 10px 8px 10px 6px; border-radius: 12px; cursor: pointer; outline: none; }
    .vvp-row:hover, .vvp-row:focus-visible { background: #f8fafc; }
    .vvp-row.is-on { background: #e8f0fe; }
    .vvp-rail { position: relative; width: 16px; flex: none; display: flex; justify-content: center; }
    .vvp-rail::before { content: ''; position: absolute; top: -10px; bottom: -10px; width: 2px; background: #e2e8f0; }
    .vvp-dot { position: relative; margin-top: 5px; width: 10px; height: 10px; border-radius: 50%; background: #fff; border: 2px solid #94a3b8; }
    .vvp-row.is-cur .vvp-dot { background: #1a73e8; border-color: #1a73e8; box-shadow: 0 0 0 3px #d2e3fc; }
    .vvp-row.is-on .vvp-dot { border-color: #1a73e8; }
    .vvp-row.is-child .vvp-dot { width: 8px; height: 8px; margin-top: 6px; }
    .vvp-saves { margin-left: 14px; border-left: 2px dashed #e2e8f0; padding-left: 4px; }
    .vvp-body { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 4px; }
    .vvp-top { display: flex; align-items: center; gap: 8px; }
    .vvp-when { font-size: 14px; font-weight: 600; color: #0f172a; }
    .vvp-row.is-child .vvp-when { font-size: 13px; font-weight: 500; }
    .vvp-chip { font-size: 11px; font-weight: 600; padding: 1px 8px; border-radius: 999px; }
    .vvp-chip.is-cur { background: #1a73e8; color: #fff; }
    .vvp-chip.is-viewing { background: #fff; color: #1a73e8; border: 1px solid #a8c7fa; }
    .vvp-label { display: inline-flex; align-items: center; gap: 6px; align-self: flex-start; max-width: 100%; padding: 3px 10px; border-radius: 8px; background: #fef3c7; color: #92400e; font-size: 12.5px; font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .vvp-edit { display: flex; gap: 6px; align-items: center; }
    .vvp-input { flex: 1; min-width: 0; padding: 6px 10px; border: 1px solid #1a73e8; border-radius: 8px; font-size: 13px; outline: none; box-shadow: 0 0 0 3px rgba(26,115,232,.12); }
    .vvp-mini { border: 1px solid #d0d7e2; background: #fff; border-radius: 8px; padding: 5px 10px; font: 600 12px Inter, sans-serif; cursor: pointer; color: #334155; }
    .vvp-mini.is-primary { background: #1a73e8; border-color: #1a73e8; color: #fff; }
    .vvp-who { display: flex; align-items: center; gap: 7px; font-size: 12.5px; color: #334155; }
    .vvp-av { width: 20px; height: 20px; border-radius: 50%; color: #fff; font-size: 9.5px; font-weight: 700; display: inline-flex; align-items: center; justify-content: center; flex: none; }
    .vvp-meta { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; font-size: 12px; color: #64748b; }
    .vvp-kind { font-size: 11px; font-weight: 600; padding: 1px 7px; border-radius: 6px; background: #f1f5f9; color: #475569; }
    .vvp-kind.k-edit { background: #e6f4ea; color: #137333; }
    .vvp-kind.k-save { background: #e8f0fe; color: #1967d2; }
    .vvp-kind.k-restore { background: #fef7e0; color: #b06000; }
    .vvp-kind.k-upload { background: #f3e8fd; color: #7627bb; }
    .vvp-more { align-self: flex-start; display: inline-flex; align-items: center; gap: 4px; margin-top: 2px; border: 0; background: none; padding: 2px 0; color: #1a73e8; font: 600 12px Inter, sans-serif; cursor: pointer; }
    .vvp-more svg { transition: transform .15s; }
    .vvp-more:hover { text-decoration: underline; }
    .vvp-acts { display: flex; align-items: flex-start; gap: 2px; opacity: 0; transition: opacity .12s; }
    .vvp-row:hover .vvp-acts, .vvp-row.is-on .vvp-acts, .vvp-row:focus-within .vvp-acts { opacity: 1; }
    .vvp-ico { width: 30px; height: 30px; border: 0; border-radius: 8px; background: none; color: #475569; cursor: pointer; display: inline-flex; align-items: center; justify-content: center; }
    .vvp-ico:hover { background: #e2e8f0; color: #0f172a; }
    .vvp-menu-wrap { position: relative; }
    .vvp-menu { position: absolute; right: 0; top: 34px; z-index: 3; min-width: 210px; background: #fff; border: 1px solid #eef2f7; border-radius: 12px; box-shadow: 0 12px 28px rgba(15,23,42,.18); padding: 6px; }
    .vvp-menu button { display: block; width: 100%; text-align: left; padding: 8px 12px; border: 0; border-radius: 8px; background: none; font-size: 13.5px; color: #1e293b; cursor: pointer; }
    .vvp-menu button:hover { background: #f1f5f9; }
    .vvp-sep { height: 1px; background: #eef2f7; margin: 4px 6px; }
    .vvp-empty { display: flex; flex-direction: column; gap: 6px; align-items: center; text-align: center; padding: 40px 24px; color: #64748b; font-size: 13px; }
    .vvp-empty b { color: #0f172a; font-size: 14px; }
    .vvp-skel { padding: 16px 10px; display: flex; flex-direction: column; gap: 14px; }
    .vvp-skel div { height: 58px; border-radius: 12px; background: linear-gradient(90deg, #f1f5f9 25%, #e2e8f0 50%, #f1f5f9 75%); background-size: 200% 100%; animation: vvpShine 1.2s infinite; }
    @keyframes vvpShine { to { background-position: -200% 0; } }
    .vvp-foot { padding: 12px 20px; border-top: 1px solid #eef2f7; font-size: 12px; color: #64748b; background: #fafbfc; }
    @media (max-width: 480px) { .vvp-acts { opacity: 1; } }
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
  namedCount = computed(() => this.rows().filter((r) => !!r.label).length);
  isOn(r: VaultVersionRow) { return this.viewing ? r.id === this.viewing : r.current; }
  kind(r: VaultVersionRow) {
    const n = String(r.note || '');
    if (n.startsWith('Restored')) return 'restore';
    if (n.includes('saved while editing')) return 'save';
    if (n.startsWith('Edited in MIRA')) return 'edit';
    return 'upload';
  }
  kindLabel(r: VaultVersionRow) {
    return { restore: String(r.note || '').replace(/^Restored/, 'Restored'), save: 'Saved while editing', edit: 'Edited in MIRA', upload: r.versionNo === 1 ? 'Uploaded' : 'New upload' }[this.kind(r)];
  }
  size(b: number) { return b >= 1048576 ? (b / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round((b || 0) / 1024)) + ' KB'; }
  initials(n: string | null) { return String(n || '?').split(/\s+/).filter(Boolean).slice(0, 2).map((x) => x[0].toUpperCase()).join(''); }
  color(n: string | null) {
    const c = ['#1a73e8', '#188038', '#e37400', '#a142f4', '#d93025', '#007b83', '#c5221f', '#3367d6'];
    let h = 0; for (const ch of String(n || '')) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
    return c[h % c.length];
  }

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
