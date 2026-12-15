import { Component, OnDestroy, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { VaultService, VaultWhatsNewItem } from '../../services/vault.service';
import { VaultFileIconComponent } from '../../vault/vault-file-icon';

/**
 * "New in Document Vault" (15 Dec 2026): documents meant for me (by the
 * document's audience) published or updated in the last 14 days, with a dot
 * on the ones I have not opened yet. Hides itself when there is nothing new.
 * Documents open in the Vault tab, like the header button.
 */
@Component({
  selector: 'app-vault-new-card',
  standalone: true,
  imports: [CommonModule, VaultFileIconComponent],
  template: `
    <section class="vnc" *ngIf="items().length">
      <div class="vnc-head">
        <div class="vnc-title">
          <span class="vnc-ico" aria-hidden="true">
            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>
          </span>
          <div>
            <h3>New in Document Vault</h3>
            <p>{{ unopened() ? unopened() + ' not opened yet' : 'All opened' }} · last 14 days</p>
          </div>
        </div>
        <button type="button" class="vnc-all" (click)="openVault()">View all ↗</button>
      </div>
      <div class="vnc-list">
        <button type="button" class="vnc-row" *ngFor="let d of items()" [class.is-unread]="!d.opened" (click)="open(d)" [title]="'Open ' + d.title + ' in Document Vault'">
          <span class="vnc-dot" [class.on]="!d.opened" aria-hidden="true"></span>
          <app-vault-file-icon [type]="d.fileType" [size]="30"></app-vault-file-icon>
          <span class="vnc-main">
            <strong>{{ d.title }}</strong>
            <small>
              <i class="vnc-folder" [style.background]="d.folder?.color || '#94a3b8'"></i>{{ d.folder?.name || 'Vault' }}
              · {{ d.at | date:'d MMM' }}
            </small>
          </span>
          <span class="vnc-reads" *ngIf="d.audienceCount != null" [title]="'Opened by ' + (d.openedByCount || 0) + ' of ' + d.audienceCount + ' in audience'">
            Opened by {{ d.openedByCount || 0 }} of {{ d.audienceCount }}
          </span>
          <span class="vnc-tag" [class.upd]="d.kind === 'UPDATED'">{{ d.kind === 'UPDATED' ? 'Updated · v' + d.versionNo : 'New' }}</span>
          <span class="vnc-state" *ngIf="!d.opened">Not opened</span>
        </button>
      </div>
      <p class="vnc-more" *ngIf="total() > items().length">+ {{ total() - items().length }} more in Document Vault</p>
    </section>
  `,
  styles: [`
    .vnc { margin: 16px 0; background: #fff; border: 1px solid #e2e8f0; border-radius: 16px; padding: 18px 20px; box-shadow: 0 1px 2px rgba(15,23,42,.04); }
    .vnc-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-bottom: 12px; }
    .vnc-title { display: flex; align-items: center; gap: 12px; }
    .vnc-ico { width: 38px; height: 38px; border-radius: 10px; background: #eff6ff; border: 1px solid #dbeafe; color: #2563eb; display: flex; align-items: center; justify-content: center; }
    .vnc-title h3 { margin: 0; font-size: 15px; font-weight: 700; color: #0f172a; font-family: var(--font-heading, inherit); }
    .vnc-title p { margin: 2px 0 0; font-size: 12.5px; color: #64748b; }
    .vnc-all { border: 1px solid #e2e8f0; background: #fff; color: #1d4ed8; font: inherit; font-size: 13px; font-weight: 600; padding: 6px 12px; border-radius: 8px; cursor: pointer; white-space: nowrap; }
    .vnc-all:hover { border-color: #bfdbfe; background: #eff6ff; }
    .vnc-list { display: flex; flex-direction: column; }
    .vnc-row { display: flex; align-items: center; gap: 12px; width: 100%; padding: 10px 8px; border: none; border-top: 1px solid #f1f5f9; background: transparent; font: inherit; text-align: left; cursor: pointer; border-radius: 8px; }
    .vnc-row:first-child { border-top: none; }
    .vnc-row:hover { background: #f8fafc; }
    .vnc-dot { width: 8px; height: 8px; border-radius: 50%; flex-shrink: 0; background: transparent; }
    .vnc-dot.on { background: #2563eb; }
    .vnc-main { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
    .vnc-main strong { font-size: 13.5px; font-weight: 600; color: #334155; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .vnc-row.is-unread .vnc-main strong { color: #0f172a; font-weight: 700; }
    .vnc-main small { font-size: 12px; color: #64748b; display: inline-flex; align-items: center; gap: 6px; }
    .vnc-folder { width: 8px; height: 8px; border-radius: 2px; display: inline-block; }
    .vnc-reads { font-size: 11.5px; font-weight: 600; color: #475569; background: #f8fafc; border: 1px solid #e2e8f0; padding: 3px 9px; border-radius: 999px; white-space: nowrap; font-variant-numeric: tabular-nums; }
    .vnc-tag { font-size: 11.5px; font-weight: 700; padding: 3px 9px; border-radius: 999px; background: #ecfdf5; color: #047857; border: 1px solid #a7f3d0; white-space: nowrap; }
    .vnc-tag.upd { background: #f5f3ff; color: #6d28d9; border-color: #ddd6fe; }
    .vnc-state { font-size: 11.5px; font-weight: 600; color: #1d4ed8; white-space: nowrap; }
    .vnc-more { margin: 8px 0 0; font-size: 12.5px; color: #64748b; padding-left: 28px; }
    :host-context(.dark-theme) .vnc { background: #1e293b; border-color: #334155; }
    :host-context(.dark-theme) .vnc-title h3,
    :host-context(.dark-theme) .vnc-row.is-unread .vnc-main strong { color: #f8fafc; }
    :host-context(.dark-theme) .vnc-main strong { color: #cbd5e1; }
    :host-context(.dark-theme) .vnc-title p,
    :host-context(.dark-theme) .vnc-main small,
    :host-context(.dark-theme) .vnc-more { color: #94a3b8; }
    :host-context(.dark-theme) .vnc-row { border-top-color: #334155; }
    :host-context(.dark-theme) .vnc-row:hover { background: rgba(255,255,255,.04); }
    :host-context(.dark-theme) .vnc-all { background: #0f172a; border-color: #334155; color: #93c5fd; }
    :host-context(.dark-theme) .vnc-reads { background: #0f172a; border-color: #334155; color: #cbd5e1; }
    @media (max-width: 640px) { .vnc-state, .vnc-reads { display: none; } }
  `],
})
export class VaultNewCardComponent implements OnDestroy {
  private vault = inject(VaultService);
  items = signal<VaultWhatsNewItem[]>([]);
  unopened = signal(0);
  total = signal(0);

  /** Coming back from the Vault tab: refresh, so opened documents lose their dot. */
  private onFocus = () => this.load();

  constructor() {
    this.load();
    window.addEventListener('focus', this.onFocus);
  }
  ngOnDestroy() { window.removeEventListener('focus', this.onFocus); }

  private load() {
    this.vault.whatsNew().subscribe({
      next: (r) => { this.items.set(r.items || []); this.unopened.set(r.unopened || 0); this.total.set(r.total ?? (r.items || []).length); },
      error: () => this.items.set([]), // a card, never an error banner
    });
  }
  open(d: VaultWhatsNewItem) { window.open(`/vault/doc/${d.id}`, '_blank'); }
  openVault() { window.open('/vault', '_blank'); }
}
