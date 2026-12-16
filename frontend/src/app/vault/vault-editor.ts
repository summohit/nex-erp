import { Component, OnDestroy, OnInit, inject, signal } from '@angular/core';
import { CommonModule, DatePipe } from '@angular/common';
import { ActivatedRoute } from '@angular/router';
import { VaultService, VaultDoc } from '../services/vault.service';
import { VaultFileIconComponent } from './vault-file-icon';

declare const DocsAPI: any;

/**
 * Edit a Vault file in OnlyOffice (16 Dec 2026), full page in its own tab, with a
 * Google Docs-style header: title, folder, version, live save status, Save version.
 * Ctrl+S / Save version = new version now; closing saves the rest.
 * /vault/edit/:id  (Super Admin)   ·   /vault/edit/:id?mode=view  (read-only)
 */
@Component({
  selector: 'app-vault-editor',
  standalone: true,
  imports: [CommonModule, DatePipe, VaultFileIconComponent],
  template: `
  <div class="vde">
    <header class="vde-top">
      <button type="button" class="vde-ico-btn" (click)="close()" title="Back to the document" aria-label="Back">
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M19 12H5"/><path d="m12 19-7-7 7-7"/></svg>
      </button>
      <span class="vde-file"><app-vault-file-icon [type]="doc()?.fileType || 'file'" [fileName]="fileName()" [size]="30"></app-vault-file-icon></span>
      <div class="vde-head">
        <div class="vde-title-row">
          <input *ngIf="mode === 'edit'; else plainTitle" class="vde-title vde-title-input" [value]="doc()?.title || ''" (focus)="titleBefore = $any($event.target).value" (keydown.enter)="$any($event.target).blur()" (keydown.escape)="$any($event.target).value = titleBefore; $any($event.target).blur()" (blur)="rename($any($event.target))" [style.width.ch]="Math.max(8, (doc()?.title || '').length + 2)" maxlength="200" title="Rename" aria-label="Document title">
          <ng-template #plainTitle><h1 class="vde-title" [title]="doc()?.title || fileName()">{{ doc()?.title || fileName() || 'Document' }}</h1></ng-template>
          <span class="vde-pill" *ngIf="doc()?.version">v{{ doc()!.version!.no }}</span>
          <span class="vde-pill is-draft" *ngIf="isDraft()">Draft</span>
          <span class="vde-pill is-view" *ngIf="mode === 'view'">View only</span>
        </div>
        <div class="vde-sub">
          <span class="vde-folder" *ngIf="doc()?.folder as f">
            <svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M10 4H4a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-8z"/></svg>
            {{ f.name }}
          </span>
          <ng-container *ngIf="mode === 'edit' && !error()">
            <span class="vde-dot" aria-hidden="true"></span>
            <span class="vde-state" [class.is-dirty]="dirty()" [class.is-saving]="saving()">
              <ng-container *ngIf="saving()">Saving a new version…</ng-container>
              <ng-container *ngIf="note()">{{ note() }}</ng-container>
              <ng-container *ngIf="!note() && !saving() && dirty()">Unsaved changes</ng-container>
              <ng-container *ngIf="!note() && !saving() && !dirty() && savedAt()">Saved as v{{ doc()?.version?.no }} · {{ savedAt() | date:'h:mm a' }}</ng-container>
              <ng-container *ngIf="!note() && !saving() && !dirty() && !savedAt()">All changes saved</ng-container>
            </span>
          </ng-container>
        </div>
      </div>
      <div class="vde-actions" *ngIf="mode === 'edit' && !error()">
        <span class="vde-hint">Ctrl+S saves a version</span>
        <button type="button" class="vde-btn is-primary" (click)="saveNow()" [disabled]="!ready() || saving()" title="Save a new version now (Ctrl+S)">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z"/><path d="M17 21v-8H7v8"/><path d="M7 3v5h8"/></svg>
          Save version
        </button>
      </div>
      <button type="button" class="vde-btn" (click)="close()">Close</button>
    </header>
    <div class="vde-msg" *ngIf="!ready() && !error()"><span class="vde-spin" aria-hidden="true"></span>Opening the editor…</div>
    <div class="vde-msg vde-err" *ngIf="error()">{{ error() }}</div>
    <div class="vde-host"><div id="vde-frame"></div></div>
  </div>`,
  styles: [`
    :host { display: block; height: 100vh; }
    .vde { display: flex; flex-direction: column; height: 100vh; background: #f8fafc; font-family: Inter, system-ui, sans-serif; }
    .vde-top { display: flex; align-items: center; gap: 12px; min-height: 60px; padding: 8px 16px 8px 10px; background: #fff; border-bottom: 1px solid #e5e7eb; flex: none; }
    .vde-ico-btn { width: 38px; height: 38px; border-radius: 50%; border: 0; background: none; color: #475569; display: inline-flex; align-items: center; justify-content: center; cursor: pointer; flex: none; }
    .vde-ico-btn:hover { background: #f1f5f9; color: #0f172a; }
    .vde-file { display: inline-flex; flex: none; }
    .vde-head { min-width: 0; display: flex; flex-direction: column; gap: 2px; }
    .vde-title-row { display: flex; align-items: center; gap: 8px; min-width: 0; }
    .vde-title { margin: 0; font: 600 17px/1.3 Outfit, Inter, sans-serif; color: #0f172a; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .vde-title-input { border: 1px solid transparent; border-radius: 6px; padding: 2px 6px; margin-left: -7px; background: transparent; max-width: 46vw; min-width: 8ch; outline: none; }
    .vde-title-input:hover { border-color: #cbd5e1; }
    .vde-title-input:focus { border-color: #1a73e8; box-shadow: 0 0 0 2px rgba(26,115,232,.15); background: #fff; }
    .vde-pill { flex: none; font-size: 11.5px; font-weight: 600; padding: 2px 8px; border-radius: 999px; background: #eef2ff; color: #4338ca; }
    .vde-pill.is-draft { background: #fef3c7; color: #b45309; }
    .vde-pill.is-view { background: #f1f5f9; color: #475569; }
    .vde-sub { display: flex; align-items: center; gap: 8px; font-size: 12.5px; color: #64748b; min-width: 0; }
    .vde-folder { display: inline-flex; align-items: center; gap: 5px; white-space: nowrap; }
    .vde-dot { width: 3px; height: 3px; border-radius: 50%; background: #cbd5e1; }
    .vde-state { white-space: nowrap; }
    .vde-state.is-dirty { color: #b45309; }
    .vde-state.is-saving { color: #2563eb; }
    .vde-actions { margin-left: auto; display: flex; align-items: center; gap: 12px; }
    .vde-hint { font-size: 12px; color: #94a3b8; }
    .vde-btn { display: inline-flex; align-items: center; gap: 7px; height: 38px; padding: 0 16px; border-radius: 999px; border: 1px solid #d0d7e2; background: #fff; color: #1e293b; font: 600 13.5px Inter, sans-serif; cursor: pointer; flex: none; }
    .vde-btn:hover { background: #f8fafc; }
    .vde-top > .vde-btn:last-child { margin-left: 0; }
    .vde-actions + .vde-btn { margin-left: 0; }
    .vde-top > .vde-btn:only-of-type { margin-left: auto; }
    .vde-btn.is-primary { background: #1a73e8; border-color: #1a73e8; color: #fff; }
    .vde-btn.is-primary:hover { background: #1765cc; }
    .vde-btn:disabled { opacity: .55; cursor: default; }
    .vde-msg { display: flex; align-items: center; justify-content: center; gap: 10px; padding: 40px; color: #475569; font-size: 14px; }
    .vde-err { color: #b91c1c; }
    .vde-spin { width: 18px; height: 18px; border-radius: 50%; border: 2px solid #c7d2fe; border-top-color: #2563eb; animation: vdeSpin .8s linear infinite; }
    @keyframes vdeSpin { to { transform: rotate(360deg); } }
    .vde-host { flex: 1; min-height: 0; }
    .vde-host > div, .vde-host iframe { width: 100%; height: 100%; border: 0; }
    @media (max-width: 760px) { .vde-hint, .vde-sub { display: none; } }
  `],
})
export class VaultEditorComponent implements OnInit, OnDestroy {
  private route = inject(ActivatedRoute);
  private vault = inject(VaultService);
  id = Number(this.route.snapshot.paramMap.get('id'));
  mode: 'edit' | 'view' = this.route.snapshot.queryParamMap.get('mode') === 'view' ? 'view' : 'edit';
  doc = signal<(VaultDoc & { status?: string }) | null>(null);
  fileName = signal('');
  ready = signal(false);
  error = signal('');
  dirty = signal(false);
  saving = signal(false);
  savedAt = signal<Date | null>(null);
  note = signal('');
  Math = Math;
  titleBefore = '';

  /** Click the title to rename the document (like Google Docs). */
  rename(el: HTMLInputElement) {
    const t = el.value.trim();
    const d = this.doc();
    if (!d || !t || t === d.title) { el.value = d?.title || ''; return; }
    this.vault.update(this.id, { title: t }).subscribe({
      next: () => { this.doc.set({ ...d, title: t }); document.title = `${t} · Editing`; this.note.set('Renamed'); setTimeout(() => this.note.set(''), 2000); },
      error: (e) => { el.value = d.title; this.note.set(e?.error?.message || 'Could not rename'); setTimeout(() => this.note.set(''), 3500); },
    });
  }
  isDraft = () => this.doc()?.status === 'DRAFT' || (!!this.doc() && !(this.doc() as any).publishedAt);
  private editor: any;
  private poll: any;

  private tick: any;

  ngOnInit() {
    this.loadDoc();
    // Ctrl+S inside the editor makes a version without telling this page: re-check quietly.
    if (this.mode === 'edit') this.tick = setInterval(() => this.loadDoc(), 6000);
    this.vault.ooConfig(this.id, this.mode).subscribe({
      next: async (r) => {
        this.fileName.set(r.config?.document?.title || '');
        try {
          await this.loadScript(`${String(r.url).replace(/\/$/, '')}/web-apps/apps/api/documents/api.js`);
          this.editor = new DocsAPI.DocEditor('vde-frame', {
            ...r.config, width: '100%', height: '100%', type: 'desktop',
            events: {
              onAppReady: () => this.ready.set(true),
              onDocumentStateChange: (e: any) => this.dirty.set(!!e?.data),
              onRequestClose: () => this.close(),
              onError: (e: any) => this.error.set(`Editor error: ${e?.data?.errorDescription || 'unknown'}`),
            },
          });
        } catch { this.error.set("Can't reach the document editor. Check that it is running."); }
      },
      error: (e) => this.error.set(e?.error?.message || 'Could not open the editor.'),
    });
  }

  private loadDoc() {
    this.vault.document(this.id).subscribe({
      next: (d) => {
        const before = this.doc()?.version?.no;
        this.doc.set(d as any);
        document.title = `${d.title} · ${this.mode === 'edit' ? 'Editing' : 'Vault'}`;
        if (before && d.version?.no && d.version.no > before) { this.saving.set(false); this.savedAt.set(new Date()); }
      },
      error: () => {},
    });
  }

  /** Same as Ctrl+S: ask the editor to save now; MIRA stores it as a new version. */
  saveNow() {
    if (!this.editor) return;
    this.saving.set(true);
    this.vault.ooForceSave(this.id).subscribe({
      next: (r) => { if (!r.saved) { this.saving.set(false); this.note.set(r.message || ''); setTimeout(() => this.note.set(''), 3000); } },
      error: (e) => { this.saving.set(false); this.error.set(e?.error?.message || 'Could not save.'); },
    });
    this.watchVersion();
  }

  /** Poll for the new version after a save (about 2–5 seconds). */
  private watchVersion() {
    let tries = 0;
    clearInterval(this.poll);
    this.poll = setInterval(() => {
      tries++;
      this.loadDoc();
      if (!this.saving() || tries > 8) { clearInterval(this.poll); this.saving.set(false); }
    }, 1500);
  }

  close() {
    try { this.editor?.destroyEditor(); } catch { /* gone */ }
    this.editor = null;
    window.location.href = `/vault/doc/${this.id}`;
  }

  private loadScript(src: string) {
    return new Promise<void>((ok, fail) => {
      if ((window as any).DocsAPI) return ok();
      const s = document.createElement('script');
      s.src = src; s.onload = () => ok(); s.onerror = () => fail();
      document.head.appendChild(s);
    });
  }

  ngOnDestroy() { clearInterval(this.poll); clearInterval(this.tick); try { this.editor?.destroyEditor(); } catch { /* already gone */ } }
}
