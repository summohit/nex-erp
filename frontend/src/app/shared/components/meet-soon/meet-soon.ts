import { Component, NgZone, OnDestroy, OnInit, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { Router } from '@angular/router';
import { LucideVideo, LucideX } from '@lucide/angular';
import { MeetingsService, TodayMeet } from '../../../services/meetings.service';
import { TeamChatCallsService } from '../../../services/team-chat-calls.service';

const LEAD_MS = 2 * 60_000; // decided 21 Dec 2026: pop-up 2 minutes before; the 10-minute bell stays.
const SNOOZE_MS = 5 * 60_000;

/** "Meeting starts in 2 min" pop-up, on every MIRA page (21 Dec 2026). */
@Component({
  selector: 'app-meet-soon',
  standalone: true,
  imports: [CommonModule, LucideVideo, LucideX],
  template: `
    <div class="ms" *ngIf="shown() as m" role="alert">
      <div class="ms-top">
        <span class="ms-ic"><svg lucideVideo size="16"></svg></span>
        <b>{{ m.title }} {{ startsText(m) }}</b>
        <button type="button" class="ms-x" aria-label="Dismiss" (click)="dismiss(m)"><svg lucideX size="15"></svg></button>
      </div>
      <span class="ms-sub">{{ timeText(m) }} · {{ m.durationMin }} min · {{ m.isHost ? 'you host' : 'host: ' + m.hostName }}</span>
      <div class="ms-btns">
        <button type="button" class="ms-join" (click)="join(m)">Join</button>
        <button type="button" (click)="snooze(m)">Snooze 5 min</button>
        <button type="button" (click)="dismiss(m)">Dismiss</button>
      </div>
    </div>
  `,
  styles: [`
    .ms { position: fixed; right: 20px; bottom: 20px; z-index: 2600; width: 340px; max-width: calc(100vw - 32px); padding: 14px 16px; border-radius: 12px; background: #0f172a; color: #fff; box-shadow: 0 16px 40px rgba(0, 0, 0, .35); display: flex; flex-direction: column; gap: 6px; font-family: Inter, sans-serif; animation: ms-in .25s ease-out; }
    @keyframes ms-in { from { transform: translateY(12px); opacity: 0; } to { transform: none; opacity: 1; } }
    .ms-top { display: flex; align-items: flex-start; gap: 10px; }
    .ms-top b { flex: 1; min-width: 0; font: 600 14px Outfit, Inter, sans-serif; line-height: 1.35; }
    .ms-ic { width: 30px; height: 30px; flex: none; border-radius: 8px; display: grid; place-items: center; background: rgba(79, 156, 249, .2); color: #93c5fd; }
    .ms-x { border: 0; background: transparent; color: #94a3b8; cursor: pointer; padding: 2px; }
    .ms-sub { font-size: 12.5px; color: #94a3b8; padding-left: 40px; }
    .ms-btns { display: flex; gap: 8px; margin-top: 6px; padding-left: 40px; }
    .ms-btns button { padding: 6px 12px; border-radius: 8px; border: 1px solid #475569; background: transparent; color: #e2e8f0; font: 500 12.5px Inter, sans-serif; cursor: pointer; }
    .ms-btns .ms-join { background: #2f6fd6; border-color: #2f6fd6; color: #fff; }
  `],
})
export class MeetSoonComponent implements OnInit, OnDestroy {
  private api = inject(MeetingsService);
  private calls = inject(TeamChatCallsService);
  private router = inject(Router);
  private zone = inject(NgZone);
  private list: TodayMeet[] = [];
  private tick: any = null;
  private fetch: any = null;
  shown = signal<TodayMeet | null>(null);

  ngOnInit() {
    this.load();
    this.zone.runOutsideAngular(() => {
      this.fetch = setInterval(() => this.zone.run(() => this.load()), 2 * 60_000);
      this.tick = setInterval(() => this.zone.run(() => this.check()), 15_000);
    });
  }
  ngOnDestroy() { clearInterval(this.tick); clearInterval(this.fetch); }

  private load() { this.api.today().subscribe({ next: (r) => { this.list = (r || []).filter((m) => m.at && m.myRsvp !== 'DECLINED'); this.check(); }, error: () => undefined }); }
  private key(m: TodayMeet) { return `miraMeetSoon:${m.id}:${m.at}`; }
  private check() {
    if (this.calls.meeting()) { this.shown.set(null); return; } // already in a meeting
    const now = Date.now();
    const cur = this.shown();
    if (cur && now > +new Date(cur.at!) + 10 * 60_000) this.shown.set(null);
    if (this.shown()) return;
    for (const m of this.list) {
      const t = +new Date(m.at!);
      const left = t - now;
      if (left > LEAD_MS || left < -10 * 60_000) continue;
      const v = localStorage.getItem(this.key(m));
      if (v === 'done') continue;
      if (v && now < Number(v)) continue;
      this.shown.set(m);
      return;
    }
  }
  startsText(m: TodayMeet) {
    const left = Math.round((+new Date(m.at!) - Date.now()) / 60_000);
    return left > 0 ? `starts in ${left} min` : left === 0 ? 'is starting now' : 'has started';
  }
  timeText(m: TodayMeet) { return new Date(m.at!).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }); }
  dismiss(m: TodayMeet) { localStorage.setItem(this.key(m), 'done'); this.shown.set(null); }
  snooze(m: TodayMeet) { localStorage.setItem(this.key(m), String(Date.now() + SNOOZE_MS)); this.shown.set(null); }
  join(m: TodayMeet) {
    localStorage.setItem(this.key(m), 'done'); this.shown.set(null);
    if (this.router.url.startsWith('/chat')) this.calls.joinMeeting(m.id, true);
    else window.open(`/chat?page=meet&join=${m.id}`, 'mira-chat')?.focus();
  }
}
