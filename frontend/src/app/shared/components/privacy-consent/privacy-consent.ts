import { Component, OnInit, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { HttpClient } from '@angular/common/http';
import { environment } from '../../../../environments/environment';

/**
 * DPDP Part B (3 Dec 2026): everyone must accept the privacy notice before using
 * MIRA. Shown once per notice version. Declining keeps MIRA blocked and tells HR.
 */
@Component({
  selector: 'app-privacy-consent',
  standalone: true,
  imports: [CommonModule],
  template: `
  @if (open()) {
    <div class="pc-overlay">
      <div class="pc-card" role="dialog" aria-modal="true" aria-labelledby="pc-title">
        <!-- Header -->
        <div class="pc-head">
          <div class="pc-head-left">
            <div class="pc-head-icon" aria-hidden="true">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><path d="m9 12 2 2 4-4"/></svg>
            </div>
            <div class="pc-head-copy">
              <span class="pc-eyebrow">{{ lang() === 'hi' ? 'डेटा गोपनीयता · DPDP अधिनियम 2023' : 'Data privacy · DPDP Act 2023' }}</span>
              <div class="pc-title-row">
                <h2 id="pc-title">{{ lang() === 'hi' ? 'गोपनीयता सूचना' : 'Privacy notice' }}</h2>
                <span class="pc-ver" *ngIf="notice()?.version">v{{ notice()?.version }}</span>
              </div>
              <p>{{ lang() === 'hi' ? 'MIRA का उपयोग जारी रखने से पहले कृपया इसे ध्यान से पढ़ें।' : 'Please review how we handle your personal data before continuing to use MIRA.' }}</p>
            </div>
          </div>
          <div class="pc-lang" role="tablist" aria-label="Language">
            <button type="button" role="tab" [attr.aria-selected]="lang() === 'en'" [class.on]="lang() === 'en'" (click)="lang.set('en')">English</button>
            <button type="button" role="tab" [attr.aria-selected]="lang() === 'hi'" [class.on]="lang() === 'hi'" (click)="lang.set('hi')">हिन्दी</button>
          </div>
        </div>

        <!-- Declined Alert Banner (fixed in flex layout, never overlaps scrolled text) -->
        @if (declined()) {
          <div class="pc-declined" role="alert">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>
            <span>{{ lang() === 'hi' ? 'आपने सहमति नहीं दी। HR को सूचित कर दिया गया है और वे आपसे संपर्क करेंगे। MIRA का उपयोग करने के लिए सहमति देनी होगी।' : 'You declined. HR has been notified and will contact you. To use MIRA, you need to accept this notice.' }}</span>
          </div>
        }

        <!-- Scrollable Notice Document -->
        <div class="pc-body" tabindex="0" [innerHTML]="html()"></div>

        <!-- Consent & Actions Footer -->
        <div class="pc-footer">
          <label class="pc-check" [class.is-checked]="agree()">
            <input type="checkbox" [checked]="agree()" (change)="agree.set(!agree())">
            <span>{{ lang() === 'hi' ? 'मैंने यह गोपनीयता सूचना पढ़ ली है और मैं सहमत हूँ' : 'I have read and agree to this privacy notice' }}</span>
          </label>
          <div class="pc-foot-actions">
            <button type="button" class="pc-decline" [disabled]="busy()" (click)="answer('DECLINED')">
              {{ lang() === 'hi' ? 'अस्वीकार करें' : 'Decline' }}
            </button>
            <button type="button" class="pc-accept" [disabled]="busy() || !agree()" (click)="answer('ACCEPTED')">
              {{ busy() ? '…' : (lang() === 'hi' ? 'स्वीकार करें और जारी रखें' : 'Accept and continue') }}
            </button>
          </div>
        </div>
      </div>
    </div>
  }`,
  styles: [`
    .pc-overlay {
      position: fixed;
      inset: 0;
      z-index: 5000;
      background: rgba(15, 23, 42, 0.58);
      backdrop-filter: blur(4px);
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 16px;
    }

    .pc-card {
      background: #ffffff;
      border-radius: 18px;
      width: min(760px, 100%);
      max-height: 90vh;
      display: flex;
      flex-direction: column;
      overflow: hidden;
      box-shadow: 0 28px 72px -12px rgba(15, 23, 42, 0.36), 0 0 0 1px rgba(15, 23, 42, 0.08);
    }

    .pc-head {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      gap: 14px;
      padding: 18px 24px 16px;
      background: linear-gradient(135deg, #f4f9ff 0%, #ffffff 68%);
      border-bottom: 1px solid #e2e8f0;
      flex-shrink: 0;
    }

    .pc-head-left {
      display: flex;
      align-items: flex-start;
      gap: 13px;
      min-width: 0;
    }

    .pc-head-icon {
      width: 42px;
      height: 42px;
      border-radius: 12px;
      background: #eff6ff;
      border: 1px solid #bfdbfe;
      color: #2563eb;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
      margin-top: 2px;
    }

    .pc-head-copy {
      min-width: 0;
    }

    .pc-eyebrow {
      display: block;
      font-size: 10.5px;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.06em;
      color: #2563eb;
      margin-bottom: 3px;
    }

    .pc-title-row {
      display: flex;
      align-items: center;
      gap: 8px;
      flex-wrap: wrap;
    }

    .pc-head h2 {
      margin: 0;
      font-size: 19px;
      font-weight: 700;
      color: #0f172a;
      line-height: 1.25;
    }

    .pc-ver {
      display: inline-flex;
      align-items: center;
      padding: 2px 8px;
      border-radius: 999px;
      background: #f1f5f9;
      border: 1px solid #e2e8f0;
      color: #475569;
      font-size: 11px;
      font-weight: 700;
    }

    .pc-head p {
      margin: 4px 0 0;
      color: #64748b;
      font-size: 12.5px;
      line-height: 1.45;
    }

    .pc-lang {
      display: inline-flex;
      background: #f1f5f9;
      border: 1px solid #e2e8f0;
      border-radius: 9px;
      padding: 3px;
      flex-shrink: 0;
    }

    .pc-lang button {
      border: 0;
      background: transparent;
      padding: 5px 12px;
      border-radius: 7px;
      font-size: 12.5px;
      font-weight: 600;
      color: #475569;
      cursor: pointer;
      transition: background 0.15s ease, color 0.15s ease, box-shadow 0.15s ease;
    }

    .pc-lang button:hover:not(.on) {
      color: #0f172a;
    }

    .pc-lang button.on {
      background: #ffffff;
      color: #1d4ed8;
      box-shadow: 0 1px 2px rgba(15, 23, 42, 0.1), 0 0 0 1px rgba(37, 99, 235, 0.12);
    }

    .pc-declined {
      display: flex;
      align-items: flex-start;
      gap: 9px;
      padding: 11px 24px;
      background: #fef2f2;
      border-bottom: 1px solid #fecaca;
      color: #991b1b;
      font-size: 13px;
      font-weight: 500;
      line-height: 1.45;
      flex-shrink: 0;
    }

    .pc-declined svg {
      flex-shrink: 0;
      margin-top: 2px;
      color: #dc2626;
    }

    .pc-body {
      flex: 1 1 auto;
      min-height: 0;
      overflow-y: auto;
      padding: 20px 26px 24px;
      background: #fcfdff;
      font-size: 13.5px;
      line-height: 1.65;
      color: #334155;
    }

    .pc-body:focus-visible {
      outline: 2px solid #2563eb;
      outline-offset: -2px;
    }

    :host ::ng-deep .pc-body > h4:first-child {
      margin-top: 0;
      font-size: 15.5px;
      padding-bottom: 8px;
      border-bottom: 1px solid #e2e8f0;
    }

    :host ::ng-deep .pc-body h4 {
      margin: 18px 0 6px;
      font-size: 14px;
      font-weight: 700;
      color: #0f172a;
      line-height: 1.35;
    }

    :host ::ng-deep .pc-body p {
      margin: 0 0 10px;
      color: #334155;
    }

    :host ::ng-deep .pc-body ul {
      margin: 4px 0 12px;
      padding-left: 20px;
      display: flex;
      flex-direction: column;
      gap: 5px;
    }

    :host ::ng-deep .pc-body li {
      color: #334155;
      line-height: 1.55;
    }

    :host ::ng-deep .pc-body strong {
      color: #0f172a;
      font-weight: 600;
    }

    .pc-footer {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 14px;
      flex-wrap: wrap;
      padding: 14px 24px;
      background: #f8fafc;
      border-top: 1px solid #e2e8f0;
      flex-shrink: 0;
    }

    .pc-check {
      display: inline-flex;
      align-items: center;
      gap: 10px;
      padding: 8px 13px;
      border-radius: 10px;
      border: 1px solid #e2e8f0;
      background: #ffffff;
      font-weight: 600;
      font-size: 13.5px;
      color: #0f172a;
      cursor: pointer;
      user-select: none;
      transition: border-color 0.15s ease, background 0.15s ease;
    }

    .pc-check:hover {
      border-color: #cbd5e1;
    }

    .pc-check.is-checked {
      border-color: #93c5fd;
      background: #eff6ff;
      color: #1e3a8a;
    }

    .pc-check input {
      width: 17px;
      height: 17px;
      margin: 0;
      accent-color: #2563eb;
      cursor: pointer;
      flex-shrink: 0;
    }

    .pc-foot-actions {
      display: flex;
      align-items: center;
      gap: 10px;
      margin-left: auto;
    }

    .pc-decline {
      border: 1px solid #cbd5e1;
      background: #ffffff;
      color: #475569;
      border-radius: 10px;
      padding: 9px 16px;
      font-size: 13.5px;
      font-weight: 600;
      cursor: pointer;
      transition: background 0.15s ease, border-color 0.15s ease, color 0.15s ease;
    }

    .pc-decline:hover:not(:disabled) {
      background: #fef2f2;
      border-color: #fecaca;
      color: #b91c1c;
    }

    .pc-accept {
      border: 0;
      background: #2563eb;
      color: #ffffff;
      border-radius: 10px;
      padding: 9px 18px;
      font-size: 13.5px;
      font-weight: 600;
      cursor: pointer;
      box-shadow: 0 2px 6px rgba(37, 99, 235, 0.25);
      transition: background 0.15s ease, opacity 0.15s ease;
    }

    .pc-accept:hover:not(:disabled) {
      background: #1d4ed8;
    }

    .pc-accept:disabled,
    .pc-decline:disabled {
      opacity: 0.48;
      cursor: not-allowed;
      box-shadow: none;
    }

    @media (max-width: 640px) {
      .pc-head {
        flex-wrap: wrap;
        padding: 15px 18px;
      }
      .pc-body {
        padding: 16px 18px;
      }
      .pc-footer {
        flex-direction: column;
        align-items: stretch;
        padding: 12px 18px;
      }
      .pc-foot-actions {
        justify-content: flex-end;
      }
    }
  `],
})
export class PrivacyConsentComponent implements OnInit {
  private http = inject(HttpClient);
  private api = `${environment.apiUrl}/privacy`;
  open = signal(false);
  declined = signal(false);
  agree = signal(false);
  busy = signal(false);
  lang = signal<'en' | 'hi'>('en');
  notice = signal<{ version: string; en: string; hi: string } | null>(null);

  ngOnInit() {
    this.http.get<any>(`${this.api}/status`).subscribe({
      next: (s) => {
        if (s?.accepted) return;
        this.declined.set(!!s?.declined);
        this.http.get<any>(`${this.api}/notice`).subscribe({ next: (n) => { this.notice.set(n); this.open.set(true); }, error: () => undefined });
      },
      error: () => undefined,
    });
  }

  html(): string { return noticeToHtml(this.notice()?.[this.lang()] || ''); }

  answer(decision: 'ACCEPTED' | 'DECLINED') {
    this.busy.set(true);
    this.http.post<any>(`${this.api}/consent`, { decision, language: this.lang() }).subscribe({
      next: (s) => { this.busy.set(false); if (s?.accepted) this.open.set(false); else { this.declined.set(true); this.agree.set(false); } },
      error: () => this.busy.set(false),
    });
  }
}

/** Turn the notice text (simple markdown) into safe HTML, joining soft-wrapped lines cleanly. */
export function noticeToHtml(t: string): string {
  if (/^\s*</.test(t)) return t; // already HTML (written in the editor)
  const esc = (x: string) => x.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const fmt = (x: string) => esc(x).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
  const out: string[] = [];
  let inList = false;
  let para: string[] = [];
  let bullet: string[] | null = null;

  const flushPara = () => {
    if (para.length) {
      out.push(`<p>${fmt(para.join(' '))}</p>`);
      para = [];
    }
  };
  const flushBullet = () => {
    if (bullet && bullet.length) {
      out.push(`<li>${fmt(bullet.join(' '))}</li>`);
      bullet = null;
    }
  };
  const closeList = () => {
    flushBullet();
    if (inList) {
      out.push('</ul>');
      inList = false;
    }
  };

  for (const raw of t.split('\n')) {
    const l = raw.trim();
    if (!l) {
      flushPara();
      closeList();
      continue;
    }
    if (/^\*\*\d+\./.test(l) || /^\*\*[^*]+\*\*$/.test(l)) {
      flushPara();
      closeList();
      out.push(`<h4>${fmt(l)}</h4>`);
    } else if (l.startsWith('- ')) {
      flushPara();
      flushBullet();
      if (!inList) {
        out.push('<ul>');
        inList = true;
      }
      bullet = [l.slice(2).trim()];
    } else if (inList && bullet) {
      bullet.push(l);
    } else {
      para.push(l);
    }
  }
  flushPara();
  closeList();
  return out.join('');
}
