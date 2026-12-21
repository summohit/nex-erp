import { Component, Injector, computed, effect, inject } from '@angular/core';
import { RouterOutlet, Router } from '@angular/router';
import { CommonModule } from '@angular/common';
import { accountFrozen } from './core/account-frozen';
import { AuthService } from './services/auth.service';
import { VaultNoticeModalComponent } from './vault/vault-notice-modal';
import { CallWindowComponent } from './shared/components/call-window/call-window';
import { MeetSoonComponent } from './shared/components/meet-soon/meet-soon';
import { ReminderPopupComponent } from './shared/components/reminder-popup/reminder-popup';
import { TeamChatCallsService } from './services/team-chat-calls.service';

@Component({
  selector: 'app-root',
  standalone: true,
  imports: [RouterOutlet, CommonModule, VaultNoticeModalComponent, CallWindowComponent, ReminderPopupComponent, MeetSoonComponent],
  template: `
    <router-outlet></router-outlet>
    <app-vault-notice-modal></app-vault-notice-modal>
    <!-- 21 Dec 2026: MIRA Chat calls ring and run in whichever MIRA tab is open. -->
    <app-call-window *ngIf="signedIn()"></app-call-window>
    <app-meet-soon *ngIf="signedIn()"></app-meet-soon>
    <app-reminder-popup *ngIf="signedIn()"></app-reminder-popup>
    <!-- 11 Dec 2026: account frozen — blocks everything until they sign out -->
    <div class="frz-overlay" *ngIf="frozen() as f">
      <div class="frz-box" role="alertdialog" aria-modal="true" aria-labelledby="frz-title">
        <div class="frz-top">
          <div class="frz-ring"><div class="frz-ico">
            <svg viewBox="0 0 24 24"><rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/><circle cx="12" cy="16.5" r="1.2"/></svg>
          </div></div>
          <span class="frz-badge">Access paused</span>
          <h2 id="frz-title">Your account is frozen</h2>
          <p class="frz-lead">You can't sign in or use MIRA on the web or the app right now.</p>
        </div>
        <div class="frz-rows">
          <div class="frz-row" *ngIf="f.until">
            <span class="frz-ri cal"><svg viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/></svg></span>
            <div><small>Frozen until</small><b>{{ untilLabel(f.until) }}</b></div>
          </div>
          <div class="frz-row" *ngIf="f.until">
            <span class="frz-ri back"><svg viewBox="0 0 24 24"><path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/></svg></span>
            <div><small>Access comes back</small><b>Automatically on {{ backLabel(f.until) }}</b></div>
          </div>
          <div class="frz-row">
            <span class="frz-ri help"><svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M9.1 9a3 3 0 0 1 5.8 1c0 2-3 3-3 3M12 17h.01"/></svg></span>
            <div><small>Think this is a mistake?</small><b>Contact HR or your administrator</b></div>
          </div>
        </div>
        <button type="button" (click)="close(f)">{{ f.atLogin ? 'OK, got it' : 'Sign out' }}</button>
      </div>
    </div>
  `,
  styles: [`
    .frz-overlay { position: fixed; inset: 0; z-index: 100000; background: rgba(15,23,42,.55); backdrop-filter: blur(6px); display: flex; align-items: center; justify-content: center; padding: 20px; animation: frz-fade .2s ease; }
    .frz-box { background: #fff; border-radius: 24px; max-width: 440px; width: 100%; overflow: hidden; box-shadow: 0 30px 70px rgba(15,23,42,.35); font-family: var(--font-body); animation: frz-pop .25s cubic-bezier(.2,.9,.3,1.2); }
    .frz-top { text-align: center; padding: 30px 28px 20px; background: radial-gradient(circle at 50% 0%, #fee2e2 0%, #fff 70%); }
    .frz-ring { width: 88px; height: 88px; margin: 0 auto 14px; border-radius: 50%; background: #fef2f2; display: flex; align-items: center; justify-content: center; box-shadow: 0 0 0 8px rgba(254,226,226,.5); }
    .frz-ico { width: 60px; height: 60px; border-radius: 50%; background: linear-gradient(135deg, #ef4444, #b91c1c); color: #fff; display: flex; align-items: center; justify-content: center; box-shadow: 0 8px 20px rgba(220,38,38,.35); }
    .frz-ico svg { width: 28px; height: 28px; fill: none; stroke: currentColor; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; }
    .frz-badge { display: inline-block; font-size: 11.5px; font-weight: 700; letter-spacing: .4px; text-transform: uppercase; color: #b91c1c; background: #fee2e2; border-radius: 999px; padding: 4px 12px; margin-bottom: 10px; }
    h2 { font-family: var(--font-heading); font-size: 23px; margin: 0 0 6px; color: #0f172a !important; }
    .frz-lead { margin: 0; color: #475569; font-size: 14.5px; line-height: 1.5; }
    .frz-rows { padding: 6px 24px 4px; display: flex; flex-direction: column; gap: 10px; }
    .frz-row { display: flex; align-items: center; gap: 12px; padding: 12px 14px; border-radius: 14px; background: #f8fafc; border: 1px solid #f1f5f9; }
    .frz-row div { display: flex; flex-direction: column; text-align: left; }
    .frz-row small { font-size: 12px; color: #64748b; font-weight: 600; }
    .frz-row b { font-size: 14px; color: #0f172a; }
    .frz-ri { width: 38px; height: 38px; border-radius: 11px; display: flex; align-items: center; justify-content: center; flex-shrink: 0; }
    .frz-ri svg { width: 19px; height: 19px; fill: none; stroke: currentColor; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; }
    .frz-ri.cal { background: #fee2e2; color: #b91c1c; } .frz-ri.back { background: #dcfce7; color: #15803d; } .frz-ri.help { background: #eff6ff; color: #1d4ed8; }
    button { display: block; width: calc(100% - 48px); margin: 18px 24px 24px; background: #2563eb; color: #fff; border: 0; border-radius: 12px; padding: 13px; font: inherit; font-weight: 600; font-size: 15px; cursor: pointer; box-shadow: 0 8px 18px rgba(37,99,235,.25); }
    button:hover { background: #1d4ed8; }
    @keyframes frz-fade { from { opacity: 0; } }
    @keyframes frz-pop { from { opacity: 0; transform: scale(.94) translateY(8px); } }
  `],
})
export class AppComponent {
  frozen = accountFrozen;
  private auth = inject(AuthService);
  private router = inject(Router);
  private injector = inject(Injector);
  signedIn = computed(() => !!this.auth.currentUser());
  // Calls start listening only after sign-in, so the socket connects with the person's token.
  private callsOn = effect(() => { if (this.signedIn()) this.injector.get(TeamChatCallsService).init(); });
  private day(iso: string, addDays = 0) {
    return new Date(Date.parse(iso) + 330 * 60000 + addDays * 86400000).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
  }
  untilLabel(iso: string) { return `End of ${this.day(iso)}`; }
  backLabel(iso: string) { return this.day(iso, 1); }
  close(f: { atLogin?: boolean }) {
    accountFrozen.set(null);
    if (f.atLogin) return; // on the sign-in page: just dismiss
    this.auth.logout();
    this.router.navigate(['/login']);
  }
}
