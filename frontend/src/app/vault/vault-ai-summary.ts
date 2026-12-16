import { Component, Input, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { VaultService, VaultAiSummary } from '../services/vault.service';

/**
 * "Summarize this file" (16 Dec 2026): three key points + action items, made by AI
 * from the file's text. Saved per version on the server, so the second open is instant.
 * Used in the Details panel and the Viewer. `dark` = the viewer's dark side card.
 */
@Component({
  selector: 'app-vault-ai-summary',
  standalone: true,
  imports: [CommonModule],
  styles: [`
/* ── AI summary (Gemini-inspired highlighted UI + animations) ── */
.v-ai { display: flex; flex-direction: column; gap: 12px; }
.v-ai-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.v-ai-title-wrap { display: inline-flex; align-items: center; gap: 8px; }
.v-ai-spark-ico {
  width: 26px; height: 26px; border-radius: 9px;
  display: inline-grid; place-items: center;
  background: linear-gradient(135deg, #0b57d0, #0b78ee, #14ad78);
  color: #ffffff;
  box-shadow: 0 3px 10px rgba(11, 120, 238, 0.32);
  flex-shrink: 0;
}
.v-ai-spark-ico svg { animation: vAiSparkle 2.8s ease-in-out infinite; }
@keyframes vAiSparkle {
  0%, 100% { transform: scale(1) rotate(0deg); }
  50% { transform: scale(1.12) rotate(12deg); }
}
.v-ai-title {
  font: 700 14px/1.1 'Outfit', 'Inter', sans-serif;
  background: linear-gradient(90deg, #0d2644, #0b57d0, #14ad78);
  -webkit-background-clip: text;
  -webkit-text-fill-color: transparent;
  letter-spacing: -0.01em;
}
.v-ai-head-acts { display: inline-flex; align-items: center; gap: 4px; }
.v-ai-act-btn {
  display: inline-flex; align-items: center; gap: 4px;
  height: 26px; padding: 0 9px; border-radius: 999px;
  border: 1px solid #e2e8f0; background: #f8fafd; color: #475569;
  font: 600 11.5px/1 'Inter', sans-serif; cursor: pointer;
  transition: background-color 0.14s ease, border-color 0.14s ease, color 0.14s ease;
}
.v-ai-act-btn:hover { background: #eff6ff; border-color: #bfdbfe; color: #1d4ed8; }
.v-ai-act-btn.is-ok { background: #ecfdf5; border-color: #a7f3d0; color: #047857; }

/* Luminous Summarize CTA Button (MIRA Blue -> Emerald) */
.v-ai-cta {
  position: relative;
  overflow: hidden;
  display: inline-flex; align-items: center; justify-content: center; gap: 8px;
  height: 42px; padding: 0 18px; border-radius: 12px; border: 0;
  background: linear-gradient(135deg, #0055d4 0%, #0b78ee 55%, #14ad78 100%);
  color: #ffffff;
  font: 600 13.5px/1 'Inter', sans-serif;
  cursor: pointer;
  box-shadow: 0 6px 18px rgba(11, 120, 238, 0.32);
  transition: transform 0.15s ease, box-shadow 0.15s ease;
}
.v-ai-cta::after {
  content: '';
  position: absolute;
  inset: 0;
  background: linear-gradient(110deg, transparent 25%, rgba(255, 255, 255, 0.28) 50%, transparent 75%);
  transform: translateX(-120%);
  animation: vAiSheen 3.2s ease-in-out infinite;
}
@keyframes vAiSheen {
  0%, 55% { transform: translateX(-120%); }
  100% { transform: translateX(130%); }
}
.v-ai-cta:hover { transform: translateY(-1px); box-shadow: 0 8px 22px rgba(11, 120, 238, 0.44); }
.v-ai-cta:active { transform: translateY(0); }

/* Animated Loading Skeleton (MIRA Blue -> Emerald) */
.v-ai-skel { display: flex; flex-direction: column; gap: 9px; padding: 6px 2px; }
.v-ai-skel-bar {
  height: 11px; border-radius: 999px;
  background: linear-gradient(90deg, #dbeafe 0%, #d1fae5 45%, #bae6fd 75%, #dbeafe 100%);
  background-size: 240% 100%;
  animation: vAiShimmer 1.35s ease-in-out infinite;
}
.v-ai-skel-bar.w2 { width: 88%; animation-delay: 0.12s; }
.v-ai-skel-bar.w3 { width: 66%; animation-delay: 0.24s; }
.v-ai-skel-status {
  display: inline-flex; align-items: center; gap: 7px;
  margin-top: 2px; font: 500 12px/1 'Inter', sans-serif; color: #0b57d0;
}
.v-ai-skel-spin {
  display: inline-flex;
  animation: vAiSpin 2.2s linear infinite;
}
@keyframes vAiShimmer { 0% { background-position: 220% 0; } 100% { background-position: -220% 0; } }
@keyframes vAiSpin { to { transform: rotate(360deg); } }

.v-ai-err {
  margin: 0; font-size: 12.5px; color: #b91c1c;
  background: #fef2f2; border: 1px solid #fecaca; border-radius: 10px; padding: 9px 11px;
}

/* Section Labels */
.v-ai-sec-label {
  display: inline-flex; align-items: center; gap: 6px;
  font: 700 11px/1 'Inter', sans-serif;
  text-transform: uppercase; letter-spacing: 0.06em;
  color: #64748b;
}

/* Highlighted Key Takeaway Cards */
.v-ai-points {
  margin: 0; padding: 0; list-style: none;
  display: flex; flex-direction: column; gap: 8px;
}
.v-ai-points li {
  position: relative;
  padding: 10px 12px 10px 14px;
  border-radius: 11px;
  background: #f8fafd;
  border: 1px solid #e2e8f0;
  font: 400 13px/1.5 'Inter', sans-serif;
  color: #1e293b;
  overflow: hidden;
  opacity: 0;
  animation: vAiItemIn 0.28s cubic-bezier(0.2, 0.9, 0.3, 1.05) forwards;
}
.v-ai-points li::before {
  content: '';
  position: absolute;
  left: 0; top: 0; bottom: 0; width: 3.5px;
  background: linear-gradient(180deg, #0b78ee, #14ad78);
}
@keyframes vAiItemIn {
  from { opacity: 0; transform: translateY(8px); }
  to { opacity: 1; transform: translateY(0); }
}

/* Highlighted Interactive Action Items (MIRA Emerald -> Blue) */
.v-ai-actions {
  margin: 0; padding: 0; list-style: none;
  display: flex; flex-direction: column; gap: 7px;
}
.v-ai-action-item {
  display: flex; align-items: flex-start; gap: 9px;
  padding: 9px 11px; border-radius: 11px;
  background: linear-gradient(135deg, #eff6ff, #ecfdf5);
  border: 1px solid #bfdbfe;
  font: 500 12.75px/1.45 'Inter', sans-serif;
  color: #1e293b;
  cursor: pointer;
  opacity: 0;
  animation: vAiItemIn 0.28s cubic-bezier(0.2, 0.9, 0.3, 1.05) forwards;
  transition: background-color 0.14s ease, border-color 0.14s ease, opacity 0.14s ease;
}
.v-ai-action-item:hover { border-color: #60a5fa; }
.v-ai-action-item.is-checked { opacity: 0.62 !important; }
.v-ai-action-item.is-checked .v-ai-act-txt { text-decoration: line-through; }
.v-ai-chk {
  width: 16px; height: 16px; margin-top: 1px; border-radius: 5px;
  border: 1.75px solid #0b78ee; background: #ffffff;
  display: inline-grid; place-items: center; flex-shrink: 0;
  color: #ffffff;
  transition: background-color 0.15s ease, border-color 0.15s ease;
}
.v-ai-action-item.is-checked .v-ai-chk { background: #14ad78; border-color: #14ad78; }

.v-ai-foot {
  margin: 2px 0 0;
  padding-top: 8px;
  border-top: 1px solid #eef2f7;
  font: 400 11px/1.4 'Inter', sans-serif;
  color: #94a3b8;
}

/* ── Dark Viewer Theme (MIRA Navy + Blue + Emerald) ── */
.v-ai-dark .v-ai-head { padding-right: 28px; }
.v-ai-dark .v-ai-title {
  background: linear-gradient(90deg, #93c5fd, #38bdf8, #4ae5a8);
  -webkit-background-clip: text;
  -webkit-text-fill-color: transparent;
}
.v-ai-dark .v-ai-act-btn {
  background: rgba(255, 255, 255, 0.07);
  border-color: rgba(255, 255, 255, 0.14);
  color: #cbd5e1;
}
.v-ai-dark .v-ai-act-btn:hover {
  background: rgba(11, 120, 238, 0.24);
  border-color: rgba(56, 189, 248, 0.5);
  color: #ffffff;
}
.v-ai-dark .v-ai-act-btn.is-ok {
  background: rgba(20, 173, 120, 0.22);
  border-color: rgba(74, 229, 168, 0.45);
  color: #6ee7b7;
}
.v-ai-dark .v-ai-sec-label { color: #94a3b8; }
.v-ai-dark .v-ai-points li {
  background: rgba(255, 255, 255, 0.055);
  border-color: rgba(255, 255, 255, 0.09);
  color: #f1f5f9;
}
.v-ai-dark .v-ai-action-item {
  background: linear-gradient(135deg, rgba(11, 120, 238, 0.18), rgba(20, 173, 120, 0.16));
  border-color: rgba(56, 189, 248, 0.34);
  color: #f8fafc;
}
.v-ai-dark .v-ai-action-item:hover { border-color: rgba(74, 229, 168, 0.55); }
.v-ai-dark .v-ai-chk { background: rgba(13, 38, 68, 0.55); border-color: #38bdf8; }
.v-ai-dark .v-ai-action-item.is-checked .v-ai-chk { background: #14ad78; border-color: #14ad78; }
.v-ai-dark .v-ai-foot { border-top-color: rgba(255, 255, 255, 0.09); color: #94a3b8; }
.v-ai-dark .v-ai-err { background: rgba(239, 68, 68, 0.14); border-color: rgba(248, 113, 113, 0.35); color: #fecaca; }
.v-ai-dark .v-ai-skel-bar {
  background: linear-gradient(90deg, #162a45 0%, #1d4e7a 40%, #14534a 70%, #162a45 100%);
  background-size: 240% 100%;
}
.v-ai-dark .v-ai-skel-status { color: #7dd3fc; }
`],
  template: `
  <div class="v-ai" [class.v-ai-dark]="dark">
    <div class="v-ai-head">
      <div class="v-ai-title-wrap">
        <span class="v-ai-spark-ico" aria-hidden="true">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><path d="M12 2l1.9 5.6L19.5 9.5l-5.6 1.9L12 17l-1.9-5.6L4.5 9.5l5.6-1.9z"/><path d="M19 14l.9 2.6 2.6.9-2.6.9L19 21l-.9-2.6-2.6-.9 2.6-.9z" opacity=".8"/></svg>
        </span>
        <span class="v-ai-title">AI Summary</span>
      </div>
      <div class="v-ai-head-acts" *ngIf="data() && !busy()">
        <button type="button" class="v-ai-act-btn" [class.is-ok]="copied()" (click)="copySummary()" title="Copy summary">
          <span>{{ copied() ? 'Copied ✓' : 'Copy' }}</span>
        </button>
        <button type="button" class="v-ai-act-btn" (click)="make(true)" title="Regenerate summary">
          <span>Refresh</span>
        </button>
      </div>
    </div>

    <button type="button" class="v-ai-cta" *ngIf="!data() && !busy()" (click)="make(false)">
      <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 2l1.9 5.6L19.5 9.5l-5.6 1.9L12 17l-1.9-5.6L4.5 9.5l5.6-1.9z"/></svg>
      <span>Summarize this file</span>
    </button>

    <div class="v-ai-skel" *ngIf="busy()">
      <span class="v-ai-skel-bar"></span>
      <span class="v-ai-skel-bar w2"></span>
      <span class="v-ai-skel-bar w3"></span>
      <span class="v-ai-skel-status">
        <span class="v-ai-skel-spin" aria-hidden="true">
          <svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor"><path d="M12 2l1.9 5.6L19.5 9.5l-5.6 1.9L12 17l-1.9-5.6L4.5 9.5l5.6-1.9z"/></svg>
        </span>
        <span>Analyzing document…</span>
      </span>
    </div>

    <p class="v-ai-err" *ngIf="error() && !busy()">{{ error() }}</p>

    <ng-container *ngIf="data() as s">
      <ng-container *ngIf="!busy()">
        <span class="v-ai-sec-label">Key takeaways</span>
        <ul class="v-ai-points">
          <li *ngFor="let p of s.points; let i = index" [style.animation-delay.ms]="i * 75">{{ p }}</li>
        </ul>

        <ng-container *ngIf="s.actions?.length">
          <span class="v-ai-sec-label">Action items</span>
          <ul class="v-ai-actions">
            <li class="v-ai-action-item"
                *ngFor="let a of s.actions; let i = index"
                [class.is-checked]="checked().has(i)"
                [style.animation-delay.ms]="(s.points.length + i) * 75"
                (click)="toggleCheck(i)">
              <span class="v-ai-chk" aria-hidden="true">
                <svg *ngIf="checked().has(i)" width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"></polyline></svg>
              </span>
              <span class="v-ai-act-txt">{{ a }}</span>
            </li>
          </ul>
        </ng-container>

        <p class="v-ai-foot">
          Generated by AI from {{ s.fromImage ? 'the picture in ' : '' }}v{{ versionNo() }}{{ s.partial ? ' (first part of a long file)' : '' }}. Verify important details in the document.
        </p>
      </ng-container>
    </ng-container>
  </div>`,
})
export class VaultAiSummaryComponent {
  private vault = inject(VaultService);
  @Input() dark = false;
  @Input() set docId(id: number | null | undefined) {
    if (id === this.id) return;
    this.id = id ?? null;
    this.data.set(null);
    this.error.set('');
    this.busy.set(false);
    this.checked.set(new Set());
    this.copied.set(false);
    if (this.id) {
      const want = this.id;
      this.vault.aiSummary(want).subscribe({
        next: (r) => {
          if (this.id === want && r?.summary) {
            this.data.set(r.summary);
            this.versionNo.set(r.versionNo);
          }
        },
        error: () => {},
      });
    }
  }
  private id: number | null = null;
  data = signal<VaultAiSummary | null>(null);
  versionNo = signal(1);
  busy = signal(false);
  error = signal('');
  checked = signal<Set<number>>(new Set());
  copied = signal(false);

  toggleCheck(idx: number) {
    const next = new Set(this.checked());
    if (next.has(idx)) next.delete(idx);
    else next.add(idx);
    this.checked.set(next);
  }

  async copySummary() {
    const s = this.data();
    if (!s) return;
    const lines = [
      'Key takeaways:',
      ...(s.points || []).map((p) => `• ${p}`),
      ...(s.actions?.length ? ['', 'Action items:', ...s.actions.map((a) => `- [ ] ${a}`)] : []),
    ].join('\n');
    try {
      await navigator.clipboard.writeText(lines);
      this.copied.set(true);
      setTimeout(() => this.copied.set(false), 1800);
    } catch {}
  }

  make(refresh: boolean) {
    if (!this.id) return;
    const want = this.id;
    this.busy.set(true);
    this.error.set('');
    this.checked.set(new Set());
    this.vault.summarize(want, refresh).subscribe({
      next: (r) => {
        if (this.id !== want) return;
        this.data.set(r.summary);
        this.versionNo.set(r.versionNo);
        this.busy.set(false);
      },
      error: (e) => {
        if (this.id !== want) return;
        this.error.set(e?.error?.message || 'Could not make a summary. Please try again.');
        this.busy.set(false);
      },
    });
  }
}
