import { Injectable, effect, inject, signal } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { environment } from '../../environments/environment';
import { NotificationsService } from './notifications.service';
import { AuthService } from './auth.service';

export type RCategory = 'SERVER' | 'DOMAIN' | 'SSL' | 'LICENCE' | 'INSURANCE' | 'OTHER';
export type RRepeat = 'NONE' | 'DAILY' | 'WEEKDAYS' | 'WEEKLY' | 'MONTHLY' | 'YEARLY' | 'EVERY_N_DAYS';
export interface Reminder {
  id: number; title: string; notes: string | null; category: RCategory; dueAt: string; repeat: RRepeat; repeatEvery: number | null;
  weekDays: number[]; warnDays: number[]; workdaysOnly: boolean; emailOn: boolean; status: 'ACTIVE' | 'DONE';
  nextAlertAt: string | null; snoozedUntil: string | null; lastDoneAt: string | null; doneCount: number; repeatText: string; createdAt: string;
}
export interface ParsedReminder {
  title: string; category: RCategory; dueAt: string | null; repeat: RRepeat; repeatEvery: number | null;
  weekDays: number[]; warnDays: number[]; workdaysOnly: boolean; understood: string[];
}
export interface ReminderPop { id: number; notificationId?: number; title: string; message: string; key: number }

export const CATEGORIES: { key: RCategory; label: string; icon: string }[] = [
  { key: 'SERVER', label: 'Server', icon: 'server' }, { key: 'DOMAIN', label: 'Domain', icon: 'globe' },
  { key: 'SSL', label: 'SSL', icon: 'shield' }, { key: 'LICENCE', label: 'Software licence', icon: 'key' },
  { key: 'INSURANCE', label: 'Insurance', icon: 'umbrella' }, { key: 'OTHER', label: 'Other', icon: 'bell' },
];

/** Personal reminders (21 Dec 2026): private to each person. */
@Injectable({ providedIn: 'root' })
export class RemindersService {
  private http = inject(HttpClient);
  private notes = inject(NotificationsService);
  private auth = inject(AuthService);
  private api = `${environment.apiUrl}/reminders`;

  /** Header badge: due today + overdue. */
  count = signal(0);
  /** Pop-ups on screen. */
  pops = signal<ReminderPop[]>([]);
  /** Bumped when a reminder changes, so an open Reminders page reloads. */
  changed = signal(0);
  private started = false;

  private boot = effect(() => { if (this.auth.currentUser() && !this.started) { this.started = true; this.start(); } });

  private start() {
    this.refreshCount();
    setInterval(() => this.refreshCount(), 5 * 60000);
    this.notes.incoming.subscribe((n: any) => {
      if (n?.type !== 'REMINDER') return;
      const id = Number(String(n.linkUrl || '').match(/id=(\d+)/)?.[1] || 0);
      if (!id) return;
      this.pops.set([...this.pops().filter((p) => p.id !== id), { id, notificationId: n.id, title: n.title, message: n.message, key: Date.now() }].slice(-4));
      this.chime();
      this.refreshCount();
      this.changed.update((x) => x + 1);
    });
  }
  refreshCount() { this.http.get<{ count: number }>(`${this.api}/count`).subscribe({ next: (r) => this.count.set(r?.count || 0), error: () => {} }); }
  closePop(id: number) { this.pops.set(this.pops().filter((p) => p.id !== id)); }

  list() { return this.http.get<Reminder[]>(this.api); }
  parse(text: string) { return this.http.post<ParsedReminder>(`${this.api}/parse`, { text }); }
  create(b: Partial<Reminder>) { return this.http.post<Reminder>(this.api, b); }
  update(id: number, b: Partial<Reminder>) { return this.http.patch<Reminder>(`${this.api}/${id}`, b); }
  remove(id: number) { return this.http.delete(`${this.api}/${id}`); }
  done(id: number) { return this.http.post<Reminder>(`${this.api}/${id}/done`, {}); }
  reopen(id: number) { return this.http.post<Reminder>(`${this.api}/${id}/reopen`, {}); }
  snooze(id: number, b: { minutes?: number; until?: string }) { return this.http.post<Reminder>(`${this.api}/${id}/snooze`, b); }

  private chime() {
    try {
      const ctx = new AudioContext(), t = ctx.currentTime;
      [[660, 0], [880, 0.16], [990, 0.32]].forEach(([f, s]) => {
        const o = ctx.createOscillator(), g = ctx.createGain();
        o.frequency.value = f; g.gain.setValueAtTime(0.0001, t + s); g.gain.exponentialRampToValueAtTime(0.09, t + s + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + s + 0.4);
        o.connect(g).connect(ctx.destination); o.start(t + s); o.stop(t + s + 0.45);
      });
      setTimeout(() => ctx.close().catch(() => {}), 1200);
    } catch { /* no sound */ }
  }
}
