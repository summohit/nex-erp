import { Component, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { Router } from '@angular/router';
import { HotToastService } from '@ngneat/hot-toast';
import { LucideAlarmClock, LucideCheck, LucideClock, LucideX } from '@lucide/angular';
import { RemindersService } from '../../../services/reminders.service';

/** Due-reminder pop-up (21 Dec 2026): Done / Snooze / Open. Shows on every page. */
@Component({
  selector: 'app-reminder-popup',
  standalone: true,
  imports: [CommonModule, LucideAlarmClock, LucideCheck, LucideClock, LucideX],
  template: `
  <div class="rp-stack" aria-live="polite">
    <div class="rp" *ngFor="let p of svc.pops(); trackBy: tk" role="alert" [class.over]="p.title.startsWith('Overdue')">
      <div class="rp-head">
        <span class="rp-ic"><svg lucideAlarmClock size="18"></svg></span>
        <b>{{ p.title }}</b>
        <button type="button" class="rp-x" aria-label="Close" (click)="svc.closePop(p.id)"><svg lucideX size="16"></svg></button>
      </div>
      <p>{{ p.message }}</p>
      <div class="rp-acts">
        <button type="button" class="rp-btn primary" (click)="done(p.id)"><svg lucideCheck size="15"></svg> Done</button>
        <div class="rp-snz">
          <button type="button" class="rp-btn" (click)="menu.set(menu() === p.id ? 0 : p.id)"><svg lucideClock size="15"></svg> Snooze</button>
          <div class="rp-menu" *ngIf="menu() === p.id">
            <button type="button" (click)="snooze(p.id, { minutes: 10 })">10 minutes</button>
            <button type="button" (click)="snooze(p.id, { minutes: 60 })">1 hour</button>
            <button type="button" (click)="snooze(p.id, { minutes: 240 })">4 hours</button>
            <button type="button" (click)="snooze(p.id, { until: 'tomorrow' })">Tomorrow 9 AM</button>
          </div>
        </div>
        <button type="button" class="rp-btn" (click)="open(p.id)">Open</button>
      </div>
    </div>
  </div>`,
  styles: [`
    .rp-stack { position: fixed; right: 20px; bottom: 20px; z-index: 2900; display: flex; flex-direction: column; gap: 10px; width: 340px; max-width: calc(100vw - 24px); }
    .rp { background: #fff; border: 1px solid #fde68a; border-left: 4px solid #f59e0b; border-radius: 12px; padding: 12px 14px; box-shadow: 0 14px 40px rgba(15, 23, 42, 0.18); font-family: Inter, system-ui, sans-serif; animation: rp-in .35s cubic-bezier(.34,1.56,.64,1); }
    .rp.over { border-color: #fecaca; border-left-color: #dc2626; }
    .rp-head { display: flex; align-items: center; gap: 8px; }
    .rp-head b { flex: 1; min-width: 0; font-size: 14px; font-weight: 600; color: #0f172a; }
    .rp-ic { width: 30px; height: 30px; flex-shrink: 0; border-radius: 50%; background: #fef3c7; color: #b45309; display: inline-flex; align-items: center; justify-content: center; animation: rp-ring 1s ease-in-out 2; }
    .rp.over .rp-ic { background: #fee2e2; color: #b91c1c; }
    .rp-x { border: 0; background: transparent; color: #94a3b8; cursor: pointer; padding: 2px; border-radius: 6px; display: inline-flex; }
    .rp-x:hover { color: #0f172a; background: #f1f5f9; }
    .rp p { margin: 6px 0 10px 38px; font-size: 12.5px; color: #475569; }
    .rp-acts { display: flex; gap: 8px; margin-left: 38px; }
    .rp-btn { display: inline-flex; align-items: center; gap: 5px; height: 30px; padding: 0 11px; border-radius: 8px; border: 1px solid #e2e8f0; background: #fff; color: #334155; font: inherit; font-size: 12.5px; cursor: pointer; }
    .rp-btn:hover { background: #f8fafc; }
    .rp-btn.primary { background: #1373e5; border-color: #1373e5; color: #fff; }
    .rp-btn.primary:hover { background: #0f62c4; }
    .rp-snz { position: relative; }
    .rp-menu { position: absolute; bottom: 36px; left: 0; z-index: 1; min-width: 150px; padding: 4px; border-radius: 10px; background: #fff; border: 1px solid #e2e8f0; box-shadow: 0 10px 30px rgba(15, 23, 42, 0.16); display: flex; flex-direction: column; }
    .rp-menu button { text-align: left; border: 0; background: transparent; padding: 7px 10px; border-radius: 6px; font: inherit; font-size: 12.5px; color: #334155; cursor: pointer; }
    .rp-menu button:hover { background: #f1f5f9; }
    :host-context(.dark) .rp, :host-context(.dark) .rp-menu, :host-context(.dark) .rp-btn { background: #1e293b; color: #e2e8f0; border-color: #334155; }
    :host-context(.dark) .rp-head b { color: #f1f5f9; }
    :host-context(.dark) .rp p { color: #94a3b8; }
    @keyframes rp-in { from { opacity: 0; transform: translateY(16px) scale(.96); } to { opacity: 1; transform: none; } }
    @keyframes rp-ring { 0%, 100% { transform: rotate(0); } 20% { transform: rotate(-16deg); } 40% { transform: rotate(14deg); } 60% { transform: rotate(-8deg); } 80% { transform: rotate(5deg); } }
    @media (prefers-reduced-motion: reduce) { .rp, .rp-ic { animation: none; } }
  `],
})
export class ReminderPopupComponent {
  svc = inject(RemindersService);
  private router = inject(Router);
  private toast = inject(HotToastService);
  menu = signal(0);
  tk = (_: number, p: { key: number }) => p.key;
  done(id: number) {
    this.svc.done(id).subscribe({
      next: (r) => { this.svc.closePop(id); this.svc.refreshCount(); this.svc.changed.update((x) => x + 1); this.toast.success(r?.status === 'ACTIVE' ? 'Done. Next one is scheduled.' : 'Marked done'); },
      error: (e) => this.toast.error(e?.error?.message || 'Could not update the reminder.'),
    });
  }
  snooze(id: number, b: { minutes?: number; until?: string }) {
    this.menu.set(0);
    this.svc.snooze(id, b).subscribe({
      next: () => { this.svc.closePop(id); this.svc.changed.update((x) => x + 1); this.toast.show('Snoozed'); },
      error: (e) => this.toast.error(e?.error?.message || 'Could not snooze.'),
    });
  }
  open(id: number) { this.svc.closePop(id); this.router.navigate(['/reminders'], { queryParams: { id } }); }
}
