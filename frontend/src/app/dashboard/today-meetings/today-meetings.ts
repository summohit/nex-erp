import { Component, OnDestroy, OnInit, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { LucideVideo, LucideArrowRight, LucideCalendar } from '@lucide/angular';
import { MeetingsService, TodayMeet } from '../../services/meetings.service';

/** Dashboard: today's (and tomorrow's) meetings with Join (21 Dec 2026). Hidden when there are none. */
@Component({
  selector: 'app-today-meetings',
  standalone: true,
  imports: [CommonModule, LucideVideo, LucideArrowRight, LucideCalendar],
  template: `
    <section class="tm" *ngIf="rows().length">
      <header class="tm-head">
        <span class="tm-ic"><svg lucideVideo size="18"></svg></span>
        <div class="tm-ht"><h3>Today's meetings</h3><small>Join opens the meeting in MIRA Chat</small></div>
        <button type="button" class="tm-link" (click)="openMeet()">Open Meet <svg lucideArrowRight size="14"></svg></button>
      </header>
      <div class="tm-list">
        <div class="tm-row" *ngFor="let m of rows()" [class.live]="isLive(m)">
          <span class="tm-time">{{ timeLabel(m) }}</span>
          <div class="tm-body">
            <b>{{ m.title }}</b>
            <small>
              <ng-container *ngIf="isLive(m)"><i class="tm-dot"></i>{{ m.liveCount }} in the meeting · </ng-container>
              {{ m.durationMin }} min · {{ m.isHost ? 'you host' : m.hostName + ' hosts' }}<ng-container *ngIf="m.isHost && rsvpText(m)"> · {{ rsvpText(m) }}</ng-container>
            </small>
          </div>
          <span class="tm-pill" *ngIf="!m.isHost && m.myRsvp === 'NONE'">Not answered</span>
          <span class="tm-pill no" *ngIf="!m.isHost && m.myRsvp === 'DECLINED'">Declined</span>
          <button type="button" class="tm-btn" [class.primary]="isLive(m) || soon(m)" (click)="join(m)"><svg lucideVideo size="14"></svg>{{ isLive(m) ? 'Join now' : 'Join' }}</button>
        </div>
      </div>
    </section>
  `,
  styles: [`
    :host { display: block; }
    .tm { background: var(--surface, #fff); border: 1px solid var(--border, #e2e8f0); border-radius: 16px; padding: 18px 20px; }
    .tm-head { display: flex; align-items: center; gap: 12px; margin-bottom: 12px; }
    .tm-ic { width: 38px; height: 38px; border-radius: 10px; display: grid; place-items: center; background: rgba(99, 102, 241, .12); color: #6366f1; flex: none; }
    .tm-ht { flex: 1; min-width: 0; }
    .tm-ht h3 { margin: 0; font: 700 17px Outfit, sans-serif; color: var(--text, #0f172a); }
    .tm-ht small { color: var(--muted, #64748b); font-size: 12.5px; }
    .tm-link { display: inline-flex; align-items: center; gap: 4px; border: 0; background: transparent; color: #2563eb; font: 500 13px Inter, sans-serif; cursor: pointer; }
    .tm-list { display: flex; flex-direction: column; gap: 8px; }
    .tm-row { display: flex; align-items: center; gap: 14px; padding: 10px 14px; border: 1px solid var(--border, #e2e8f0); border-radius: 12px; }
    .tm-row.live { border-color: #2563eb; background: rgba(37, 99, 235, .05); }
    .tm-time { width: 92px; flex: none; font: 600 13px Outfit, sans-serif; color: #2563eb; }
    .tm-body { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
    .tm-body b { font: 600 14px Inter, sans-serif; color: var(--text, #0f172a); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .tm-body small { color: var(--muted, #64748b); font-size: 12.5px; }
    .tm-dot { display: inline-block; width: 7px; height: 7px; border-radius: 50%; background: #16a34a; margin-right: 5px; }
    .tm-pill { font-size: 11.5px; font-weight: 600; padding: 2px 8px; border-radius: 999px; background: #eef2f7; color: #64748b; white-space: nowrap; }
    .tm-pill.no { background: #fdecec; color: #b91c1c; }
    .tm-btn { display: inline-flex; align-items: center; gap: 6px; padding: 7px 14px; border-radius: 8px; border: 1px solid var(--border, #cbd5e1); background: var(--surface, #fff); color: var(--text, #0f172a); font: 500 13px Inter, sans-serif; cursor: pointer; white-space: nowrap; }
    .tm-btn.primary { background: #2563eb; border-color: #2563eb; color: #fff; }
    :host-context(.dark) .tm { background: #111827; border-color: #1f2937; }
    :host-context(.dark) .tm-row { border-color: #1f2937; }
    :host-context(.dark) .tm-ht h3, :host-context(.dark) .tm-body b { color: #f1f5f9; }
    :host-context(.dark) .tm-btn { background: #0b1220; border-color: #334155; color: #e2e8f0; }
    :host-context(.dark) .tm-btn.primary { background: #2f6fd6; border-color: #2f6fd6; color: #fff; }
    :host-context(.dark) .tm-pill { background: #1f2937; color: #94a3b8; }
  `],
})
export class TodayMeetingsComponent implements OnInit, OnDestroy {
  private api = inject(MeetingsService);
  private timer: any = null;
  rows = signal<TodayMeet[]>([]);
  ngOnInit() { this.load(); this.timer = setInterval(() => this.load(), 60_000); }
  ngOnDestroy() { clearInterval(this.timer); }
  load() { this.api.today().subscribe({ next: (r) => this.rows.set(r || []), error: () => undefined }); }
  isLive(m: TodayMeet) { return m.liveCount > 0; }
  soon(m: TodayMeet) { return !!m.at && +new Date(m.at) - Date.now() < 10 * 60_000; }
  timeLabel(m: TodayMeet) {
    if (!m.at) return 'Now';
    const d = new Date(m.at), t = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    const today = new Date().toDateString() === d.toDateString();
    return today ? t : `Tomorrow ${t}`;
  }
  rsvpText(m: TodayMeet) { const c = m.rsvpCounts; return c ? [c['ACCEPTED'] ? `${c['ACCEPTED']} accepted` : '', c['DECLINED'] ? `${c['DECLINED']} declined` : ''].filter(Boolean).join(', ') : ''; }
  join(m: TodayMeet) { window.open(`/chat?page=meet&join=${m.id}`, 'mira-chat')?.focus(); }
  openMeet() { window.open('/chat?page=meet', 'mira-chat')?.focus(); }
}
