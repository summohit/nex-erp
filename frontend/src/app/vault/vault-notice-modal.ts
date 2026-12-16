import { Component, computed, effect, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { NavigationEnd, Router } from '@angular/router';
import { filter } from 'rxjs';
import { HotToastService } from '@ngneat/hot-toast';
import { AuthService } from '../services/auth.service';
import { VaultService, VaultDoc } from '../services/vault.service';
import { VaultFileIconComponent } from './vault-file-icon';

const SNOOZE_KEY = 'vault_notice_snoozed_v1';

/**
 * Global Important Notice & Read Acknowledgment popup modal.
 * Mounted in AppComponent so it appears anywhere in MIRA ERP & Vault until the
 * employee acknowledges ("I have read & understood") or clicks "Remind me later".
 */
@Component({
  selector: 'app-vault-notice-modal',
  standalone: true,
  imports: [CommonModule, VaultFileIconComponent],
  template: `
    <div class="vnm-overlay" *ngIf="activeNotice() as n" role="dialog" aria-modal="true" aria-labelledby="vnm-title">
      <div class="vnm-card">
        <div class="vnm-top">
          <div class="vnm-top-meta">
            <span class="vnm-badge">
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"></path><path d="M13.73 21a2 2 0 0 1-3.46 0"></path></svg>
              <span>{{ n.isNotice ? 'Important Notice' : 'Action Required' }}</span>
            </span>
            <span class="vnm-counter" *ngIf="visibleQueue().length > 1">1 of {{ visibleQueue().length }}</span>
          </div>
          <h2 id="vnm-title" class="vnm-title">{{ n.title }}</h2>
          <p class="vnm-sub">
            <span *ngIf="n.folder">{{ n.folder.name }} · </span>
            <span>Version {{ n.version?.no || 1 }}</span>
            <span *ngIf="n.updatedAt"> · {{ n.updatedAt | date:'d MMM y':'+0530' }}</span>
          </p>
        </div>

        <div class="vnm-body">
          <div class="vnm-doc-card" (click)="openAndRead(n)">
            <app-vault-file-icon [type]="n.fileType" [fileName]="n.version?.fileName" [size]="36"></app-vault-file-icon>
            <div class="vnm-doc-copy">
              <strong>{{ n.version?.fileName || n.title }}</strong>
              <small>Click to open &amp; read the full document in Vault</small>
            </div>
            <span class="vnm-open-pill">Open</span>
          </div>

          <div class="vnm-msg" *ngIf="n.noticeMessage || n.description">
            <p>{{ n.noticeMessage || n.description }}</p>
          </div>
        </div>

        <div class="vnm-foot">
          <button type="button" class="vnm-btn-later" (click)="remindLater(n)" [disabled]="busy()">
            Remind me later
          </button>
          <div class="vnm-foot-right">
            <button type="button" class="vnm-btn-read" (click)="openAndRead(n)" [disabled]="busy()">
              Open &amp; Read
            </button>
            <button type="button" class="vnm-btn-ack" (click)="acknowledge(n)" [disabled]="busy()">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"></polyline></svg>
              <span>{{ busy() ? 'Saving…' : 'I have read & understood' }}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  `,
  styles: [`
    .vnm-overlay {
      position: fixed;
      inset: 0;
      z-index: 95000;
      background: rgba(15, 23, 42, 0.52);
      backdrop-filter: blur(4px);
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 18px;
      animation: vnmFade 0.18s ease;
    }
    @keyframes vnmFade { from { opacity: 0; } to { opacity: 1; } }
    .vnm-card {
      width: min(520px, 100%);
      background: #ffffff;
      border-radius: 20px;
      overflow: hidden;
      box-shadow: 0 24px 60px rgba(15, 23, 42, 0.28), 0 4px 14px rgba(15, 23, 42, 0.1);
      animation: vnmPop 0.22s cubic-bezier(0.2, 0.9, 0.3, 1.15);
    }
    @keyframes vnmPop {
      from { opacity: 0; transform: scale(0.94) translateY(10px); }
      to { opacity: 1; transform: scale(1) translateY(0); }
    }
    .vnm-top {
      padding: 22px 24px 16px;
      background: linear-gradient(180deg, #eff6ff 0%, #ffffff 100%);
      border-bottom: 1px solid #eef2f7;
    }
    .vnm-top-meta {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      margin-bottom: 10px;
    }
    .vnm-badge {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      height: 26px;
      padding: 0 11px;
      border-radius: 999px;
      background: #dbeafe;
      color: #1d4ed8;
      font: 700 11.5px/1 'Inter', sans-serif;
      letter-spacing: 0.02em;
      text-transform: uppercase;
    }
    .vnm-counter {
      font: 600 12px/1 'Inter', sans-serif;
      color: #64748b;
      background: #f1f5f9;
      padding: 5px 10px;
      border-radius: 999px;
    }
    .vnm-title {
      margin: 0;
      font: 600 20px/1.25 'Outfit', 'Inter', sans-serif;
      color: #0f172a;
    }
    .vnm-sub {
      margin: 5px 0 0;
      font-size: 12.5px;
      color: #64748b;
    }
    .vnm-body {
      padding: 18px 24px 20px;
      display: flex;
      flex-direction: column;
      gap: 14px;
    }
    .vnm-doc-card {
      display: flex;
      align-items: center;
      gap: 13px;
      padding: 13px 14px;
      border-radius: 14px;
      border: 1px solid #e2e8f0;
      background: #f8fafd;
      cursor: pointer;
      transition: background-color 0.14s ease, border-color 0.14s ease, transform 0.14s ease;
    }
    .vnm-doc-card:hover {
      background: #eff6ff;
      border-color: #93c5fd;
      transform: translateY(-1px);
    }
    .vnm-doc-copy {
      flex: 1;
      min-width: 0;
      display: flex;
      flex-direction: column;
      gap: 2px;
    }
    .vnm-doc-copy strong {
      font: 600 13.5px/1.3 'Inter', sans-serif;
      color: #0f172a;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .vnm-doc-copy small {
      font-size: 12px;
      color: #64748b;
    }
    .vnm-open-pill {
      padding: 5px 12px;
      border-radius: 999px;
      background: #ffffff;
      border: 1px solid #cbd5e1;
      color: #0b57d0;
      font: 600 12px/1 'Inter', sans-serif;
      flex-shrink: 0;
    }
    .vnm-msg {
      padding: 12px 14px;
      border-radius: 12px;
      background: #f8fafc;
      border-left: 3px solid #2563eb;
    }
    .vnm-msg p {
      margin: 0;
      font: 400 13.5px/1.55 'Inter', sans-serif;
      color: #334155;
      white-space: pre-wrap;
    }
    .vnm-foot {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      flex-wrap: wrap;
      padding: 14px 24px;
      border-top: 1px solid #eef2f7;
      background: #fafbfd;
    }
    .vnm-foot-right {
      display: flex;
      align-items: center;
      gap: 8px;
    }
    .vnm-btn-later {
      border: 0;
      background: transparent;
      color: #64748b;
      font: 500 13px/1 'Inter', sans-serif;
      padding: 8px 6px;
      cursor: pointer;
    }
    .vnm-btn-later:hover { color: #0f172a; }
    .vnm-btn-read {
      height: 36px;
      padding: 0 14px;
      border-radius: 999px;
      border: 1px solid #cbd5e1;
      background: #ffffff;
      color: #1f1f1f;
      font: 500 13px/1 'Inter', sans-serif;
      cursor: pointer;
    }
    .vnm-btn-read:hover { background: #f1f5f9; }
    .vnm-btn-ack {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      height: 36px;
      padding: 0 16px;
      border-radius: 999px;
      border: 0;
      background: #0b57d0;
      color: #ffffff;
      font: 600 13px/1 'Inter', sans-serif;
      cursor: pointer;
      box-shadow: 0 2px 8px rgba(11, 87, 208, 0.25);
    }
    .vnm-btn-ack:hover { background: #0842a0; }
    .vnm-btn-ack:disabled, .vnm-btn-read:disabled, .vnm-btn-later:disabled { opacity: 0.6; cursor: default; }
    @media (max-width: 520px) {
      .vnm-foot { flex-direction: column-reverse; align-items: stretch; }
      .vnm-foot-right { flex-direction: column; }
      .vnm-btn-read, .vnm-btn-ack, .vnm-btn-later { width: 100%; justify-content: center; }
    }
  `],
})
export class VaultNoticeModalComponent {
  private auth = inject(AuthService);
  private vault = inject(VaultService);
  private router = inject(Router);
  private toast = inject(HotToastService);

  private notices = signal<VaultDoc[]>([]);
  private snoozed = signal<Set<string>>(this.readSnoozed());
  private currentUrl = signal(this.router.url);
  busy = signal(false);

  private isSuppressedRoute = computed(() => {
    const u = this.currentUrl();
    return u.startsWith('/login') || u.startsWith('/reset-password') || u.startsWith('/vault/doc/');
  });

  visibleQueue = computed(() => {
    if (this.isSuppressedRoute() || !this.auth.currentUser()) return [];
    const sn = this.snoozed();
    return this.notices().filter((n) => !sn.has(this.keyFor(n)));
  });

  activeNotice = computed(() => this.visibleQueue()[0] || null);

  constructor() {
    this.router.events.pipe(filter((e) => e instanceof NavigationEnd)).subscribe((e: any) => {
      this.currentUrl.set(e?.urlAfterRedirects || this.router.url);
    });

    effect(() => {
      const user = this.auth.currentUser();
      this.vault.changed();
      if (user?.employee?.id) {
        this.fetchPending();
      } else {
        this.notices.set([]);
      }
    });
  }

  private keyFor(n: VaultDoc): string {
    const uid = this.auth.currentUser()?.id || 0;
    return `${uid}:${n.id}:${n.version?.no || 1}`;
  }

  private readSnoozed(): Set<string> {
    try {
      const raw = sessionStorage.getItem(SNOOZE_KEY);
      return new Set(raw ? JSON.parse(raw) : []);
    } catch {
      return new Set();
    }
  }

  private writeSnoozed(set: Set<string>) {
    try { sessionStorage.setItem(SNOOZE_KEY, JSON.stringify([...set])); } catch {}
  }

  private fetchPending() {
    this.vault.pendingNotices().subscribe({
      next: (list) => this.notices.set(list || []),
      error: () => {},
    });
  }

  remindLater(n: VaultDoc) {
    const next = new Set(this.snoozed());
    next.add(this.keyFor(n));
    this.snoozed.set(next);
    this.writeSnoozed(next);
  }

  openAndRead(n: VaultDoc) {
    this.remindLater(n);
    this.router.navigate(['/vault/doc', n.id]);
  }

  acknowledge(n: VaultDoc) {
    if (this.busy()) return;
    this.busy.set(true);
    this.vault.acknowledge(n.id).subscribe({
      next: () => {
        this.busy.set(false);
        this.notices.update((list) => list.filter((x) => x.id !== n.id));
        this.toast.success(`Acknowledged "${n.title}"`);
        this.vault.changed.update((c) => c + 1);
      },
      error: (e) => {
        this.busy.set(false);
        this.toast.error(e?.error?.message || 'Could not record acknowledgment');
      },
    });
  }
}
