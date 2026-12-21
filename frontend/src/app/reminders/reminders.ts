import { Component, OnInit, computed, effect, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute } from '@angular/router';
import { HotToastService } from '@ngneat/hot-toast';
import { Subject, debounceTime, distinctUntilChanged, switchMap, of, catchError } from 'rxjs';
import {
  LucideAlarmClock, LucidePlus, LucideRefreshCw, LucideSparkles, LucideCheck, LucideClock, LucidePencil, LucideTrash2,
  LucideServer, LucideGlobe, LucideShieldCheck, LucideKeyRound, LucideUmbrella, LucideBell, LucideRepeat, LucideMail,
  LucideSearch, LucideX, LucideRotateCcw, LucideCircle, LucideCircleCheck, LucideBriefcase, LucideCalendar,
  LucideExternalLink, LucideMessageCircle, LucideFileText, LucideImage,
} from '@lucide/angular';
import { PageHeaderComponent } from '../shared/components/page-header/page-header';
import { CATEGORIES, ParsedReminder, RCategory, RRepeat, Reminder, RemindersService } from '../services/reminders.service';

type Tab = 'upcoming' | 'overdue' | 'done';
interface Form {
  id?: number; title: string; notes: string; category: RCategory; date: string; time: string; repeat: RRepeat; repeatEvery: number | null;
  weekDays: number[]; warnDays: number[]; workdaysOnly: boolean; emailOn: boolean;
}
const IST = 330 * 60000;
const DAY = 86400000;

/** Personal reminders page (21 Dec 2026). Private: only your own reminders. */
@Component({
  selector: 'app-reminders',
  standalone: true,
  host: { '(document:keydown.escape)': 'onEsc()' },
  imports: [
    CommonModule, FormsModule, PageHeaderComponent,
    LucideAlarmClock, LucidePlus, LucideRefreshCw, LucideSparkles, LucideCheck, LucideClock, LucidePencil, LucideTrash2,
    LucideServer, LucideGlobe, LucideShieldCheck, LucideKeyRound, LucideUmbrella, LucideBell, LucideRepeat, LucideMail,
    LucideSearch, LucideX, LucideRotateCcw, LucideCircle, LucideCircleCheck, LucideBriefcase, LucideCalendar,
    LucideExternalLink, LucideMessageCircle, LucideFileText, LucideImage,
  ],
  templateUrl: './reminders.html',
  styleUrl: './reminders.css',
})
export class RemindersComponent implements OnInit {
  svc = inject(RemindersService);
  private toast = inject(HotToastService);
  private route = inject(ActivatedRoute);
  readonly cats = CATEGORIES;
  readonly quickHints = [
    'kal 11 baje call vendor',
    'in 2 hours check backup',
    'every monday 10am backup check',
    'SSL renewal every 90 days warn 7 1 days before',
  ];
  readonly dayNames = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  readonly warnChoices = [60, 30, 15, 7, 3, 1];
  readonly repeats: { key: RRepeat; label: string }[] = [
    { key: 'NONE', label: 'Does not repeat' }, { key: 'DAILY', label: 'Every day' }, { key: 'WEEKDAYS', label: 'Every weekday (Mon–Fri)' },
    { key: 'WEEKLY', label: 'Every week' }, { key: 'MONTHLY', label: 'Every month' }, { key: 'YEARLY', label: 'Every year' }, { key: 'EVERY_N_DAYS', label: 'Every N days' },
  ];

  rows = signal<Reminder[]>([]);
  loading = signal(false);
  tab = signal<Tab>('upcoming');
  cat = signal<RCategory | ''>('');
  q = signal('');
  focusId = signal(0);
  now = signal(Date.now());

  // quick add
  quick = signal('');
  parsed = signal<ParsedReminder | null>(null);
  parsing = signal(false);
  private quick$ = new Subject<string>();

  // drawer
  form = signal<Form | null>(null);
  saving = signal(false);
  customWarn = signal('');
  snoozeFor = signal(0);
  lightboxUrl = signal<string | null>(null);

  private reload = effect(() => { if (this.svc.changed()) this.load(); });

  active = computed(() => this.rows().filter((r) => r.status === 'ACTIVE'));
  overdueRows = computed(() => this.active().filter((r) => new Date(r.dueAt).getTime() < this.now()));
  upcomingCount = computed(() => this.active().filter((r) => new Date(r.dueAt).getTime() >= this.now()).length);
  doneCount = computed(() => this.rows().filter((r) => r.status === 'DONE').length);
  onEsc() {
    if (this.lightboxUrl()) { this.lightboxUrl.set(null); return; }
    if (this.snoozeFor()) { this.snoozeFor.set(0); return; }
    if (this.form()) this.form.set(null);
  }
  applyHint(text: string) { this.onQuick(text); }
  openChatLink(e: Event, url: string) {
    e.preventDefault();
    try {
      const u = new URL(url, location.origin);
      const c = Number(u.searchParams.get('c') || 0);
      const m = Number(u.searchParams.get('m') || 0);
      if (c && typeof BroadcastChannel !== 'undefined') {
        const nav = new BroadcastChannel('mira-chat-nav');
        nav.postMessage({ c, m });
        setTimeout(() => nav.close(), 200);
      }
    } catch {}
    const w = window.open(url, 'mira-chat');
    if (w) w.focus();
  }

  private noteCache = new Map<string, { source: string | null; text: string; mediaUrl: string | null; fileName: string | null; fileUrl: string | null; chatUrl: string | null }>();
  parseNotes(notes: string | null | undefined) {
    const raw = (notes || '').trim();
    if (!raw) return null;
    const cached = this.noteCache.get(raw);
    if (cached) return cached;
    let source: string | null = null;
    let mediaUrl: string | null = null;
    let fileName: string | null = null;
    let fileUrl: string | null = null;
    let chatUrl: string | null = null;
    const rest: string[] = [];
    for (const line of raw.split('\n')) {
      const t = line.trim();
      if (!t) continue;
      if (/^From MIRA Chat\b/i.test(t)) { source = t.replace(/^From MIRA Chat\s*/i, '').replace(/^\(|\)$/g, '').trim() || 'MIRA Chat'; continue; }
      const mMedia = t.match(/^Media:\s*(.+)$/i);
      if (mMedia) { mediaUrl = mMedia[1].trim(); continue; }
      const mFile = t.match(/^File:\s*(.+?)\s*\((https?:\/\/[^)]+|\/[^)]+)\)$/i);
      if (mFile) { fileName = mFile[1].trim(); fileUrl = mFile[2].trim(); continue; }
      if (/^https?:\/\/\S+\/chat\b/i.test(t)) { chatUrl = t; continue; }
      rest.push(t);
    }
    const parsed = { source, text: rest.join('\n'), mediaUrl, fileName, fileUrl, chatUrl };
    this.noteCache.set(raw, parsed);
    return parsed;
  }
  shown = computed(() => {
    const t = this.tab(), c = this.cat(), q = this.q().trim().toLowerCase(), now = this.now();
    return this.rows().filter((r) => (t === 'done' ? r.status === 'DONE' : r.status === 'ACTIVE' && (t === 'overdue' ? new Date(r.dueAt).getTime() < now : new Date(r.dueAt).getTime() >= now)))
      .filter((r) => !c || r.category === c)
      .filter((r) => !q || (r.title + ' ' + (r.notes || '')).toLowerCase().includes(q))
      .sort((a, b) => t === 'done' ? new Date(b.lastDoneAt || b.dueAt).getTime() - new Date(a.lastDoneAt || a.dueAt).getTime() : new Date(a.dueAt).getTime() - new Date(b.dueAt).getTime());
  });
  stats = computed(() => {
    const now = this.now(), a = this.active();
    const endToday = this.istDayStart(now) + DAY, endWeek = endToday + 6 * DAY, in30 = now + 30 * DAY;
    return {
      today: a.filter((r) => { const t = new Date(r.dueAt).getTime(); return t >= now && t < endToday; }).length,
      week: a.filter((r) => { const t = new Date(r.dueAt).getTime(); return t >= now && t < endWeek; }).length,
      renew: a.filter((r) => r.category !== 'OTHER' && new Date(r.dueAt).getTime() >= now && new Date(r.dueAt).getTime() < in30).length,
      overdue: this.overdueRows().length,
    };
  });
  catCount = (k: RCategory) => this.active().filter((r) => r.category === k).length;

  ngOnInit() {
    this.load();
    setInterval(() => this.now.set(Date.now()), 30000);
    this.route.queryParamMap.subscribe((p) => { const id = Number(p.get('id') || 0); if (id) { this.focusId.set(id); setTimeout(() => this.focusId.set(0), 4000); } });
    this.quick$.pipe(debounceTime(350), distinctUntilChanged(), switchMap((t) => {
      if (t.trim().length < 3) { this.parsing.set(false); return of(null); }
      this.parsing.set(true);
      return this.svc.parse(t).pipe(catchError(() => of(null)));
    })).subscribe((p) => { this.parsing.set(false); this.parsed.set(p); });
  }

  load() {
    this.loading.set(true);
    this.svc.list().subscribe({
      next: (r) => {
        this.rows.set(r || []); this.loading.set(false); this.svc.refreshCount();
        const id = this.focusId(); if (id) { const x = this.rows().find((z) => z.id === id); if (x) this.tab.set(x.status === 'DONE' ? 'done' : new Date(x.dueAt).getTime() < Date.now() ? 'overdue' : 'upcoming'); }
      },
      error: () => { this.loading.set(false); this.toast.error('Could not load your reminders.'); },
    });
  }

  // ── quick add ──
  onQuick(v: string) { this.quick.set(v); this.quick$.next(v); }
  addQuick() {
    const p = this.parsed();
    if (!this.quick().trim()) return;
    if (!p?.dueAt || !p.title) { this.openForm(p || undefined); return; } // not enough understood: finish in the form
    this.saving.set(true);
    this.svc.create({ title: p.title, category: p.category, dueAt: p.dueAt, repeat: p.repeat, repeatEvery: p.repeatEvery, weekDays: p.weekDays, warnDays: p.warnDays, workdaysOnly: p.workdaysOnly, emailOn: true }).subscribe({
      next: () => { this.saving.set(false); this.quick.set(''); this.parsed.set(null); this.toast.success('Reminder added'); this.load(); },
      error: (e) => { this.saving.set(false); this.toast.error(e?.error?.message || 'Could not add the reminder.'); },
    });
  }

  // ── form ──
  openForm(p?: Partial<ParsedReminder>, r?: Reminder) {
    const due = r ? new Date(r.dueAt) : p?.dueAt ? new Date(p.dueAt) : new Date(this.istDayStart(Date.now()) + DAY + 10 * 3600000);
    const { date, time } = this.split(due);
    this.customWarn.set('');
    this.form.set({
      id: r?.id, title: r?.title ?? p?.title ?? '', notes: r?.notes ?? '', category: r?.category ?? p?.category ?? 'OTHER', date, time,
      repeat: r?.repeat ?? p?.repeat ?? 'NONE', repeatEvery: r?.repeatEvery ?? p?.repeatEvery ?? 90, weekDays: r?.weekDays ?? p?.weekDays ?? [],
      warnDays: r?.warnDays ?? p?.warnDays ?? [], workdaysOnly: r?.workdaysOnly ?? p?.workdaysOnly ?? false, emailOn: r?.emailOn ?? true,
    });
  }
  setF<K extends keyof Form>(k: K, v: Form[K]) { const f = this.form(); if (f) this.form.set({ ...f, [k]: v }); }
  toggleDay(d: number) { const f = this.form()!; this.setF('weekDays', f.weekDays.includes(d) ? f.weekDays.filter((x) => x !== d) : [...f.weekDays, d].sort()); }
  toggleWarn(d: number) { const f = this.form()!; this.setF('warnDays', f.warnDays.includes(d) ? f.warnDays.filter((x) => x !== d) : [...f.warnDays, d].sort((a, b) => b - a)); }
  addCustomWarn() { const n = Math.round(Number(this.customWarn())); if (n > 0 && n <= 365 && !this.form()!.warnDays.includes(n)) this.toggleWarn(n); this.customWarn.set(''); }
  save() {
    const f = this.form();
    if (!f) return;
    if (!f.title.trim()) { this.toast.error('Add a title.'); return; }
    if (!f.date || !f.time) { this.toast.error('Pick a date and time.'); return; }
    const [y, m, d] = f.date.split('-').map(Number), [h, mi] = f.time.split(':').map(Number);
    const dueAt = new Date(Date.UTC(y, m - 1, d, h, mi) - IST).toISOString();
    const body = { title: f.title, notes: f.notes, category: f.category, dueAt, repeat: f.repeat, repeatEvery: f.repeat === 'EVERY_N_DAYS' ? f.repeatEvery : null, weekDays: f.weekDays, warnDays: f.warnDays, workdaysOnly: f.workdaysOnly, emailOn: f.emailOn };
    this.saving.set(true);
    (f.id ? this.svc.update(f.id, body) : this.svc.create(body)).subscribe({
      next: () => { this.saving.set(false); this.form.set(null); this.toast.success(f.id ? 'Reminder updated' : 'Reminder added'); this.load(); },
      error: (e) => { this.saving.set(false); this.toast.error(e?.error?.message || 'Could not save the reminder.'); },
    });
  }

  // ── row actions ──
  done(r: Reminder) { this.svc.done(r.id).subscribe({ next: (x) => { this.toast.success(x?.status === 'ACTIVE' ? 'Done. Next one is scheduled.' : 'Marked done'); this.svc.closePop(r.id); this.load(); }, error: (e) => this.toast.error(e?.error?.message || 'Could not update.') }); }
  reopen(r: Reminder) { this.svc.reopen(r.id).subscribe({ next: () => { this.toast.success('Reopened'); this.load(); }, error: () => this.toast.error('Could not reopen.') }); }
  snooze(r: Reminder, b: { minutes?: number; until?: string }) { this.snoozeFor.set(0); this.svc.snooze(r.id, b).subscribe({ next: () => { this.toast.show('Snoozed'); this.load(); }, error: (e) => this.toast.error(e?.error?.message || 'Could not snooze.') }); }
  remove(r: Reminder) {
    if (!confirm(`Delete "${r.title}"?`)) return;
    this.svc.remove(r.id).subscribe({ next: () => { this.toast.success('Reminder deleted'); this.load(); }, error: () => this.toast.error('Could not delete.') });
  }

  // ── display helpers ──
  catOf(k: string) { return this.cats.find((c) => c.key === k) || this.cats[this.cats.length - 1]; }
  when(r: Reminder) {
    const t = new Date(r.dueAt).getTime(), now = this.now();
    const s = this.istDayStart(now), dayIdx = Math.floor((this.istDayStart(t) - s) / DAY);
    const clock = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', hour: 'numeric', minute: '2-digit' }).format(t);
    const date = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: new Date(t).getFullYear() !== new Date(now).getFullYear() ? 'numeric' : undefined }).format(t);
    if (r.status === 'DONE') return `Done ${r.lastDoneAt ? new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short' }).format(new Date(r.lastDoneAt)) : ''}`;
    if (t < now) { const d = Math.floor((now - t) / DAY); return d >= 1 ? `Overdue ${d} day${d > 1 ? 's' : ''}` : `Overdue since ${clock}`; }
    if (dayIdx === 0) return `Today ${clock}`;
    if (dayIdx === 1) return `Tomorrow ${clock}`;
    if (dayIdx < 7) return `In ${dayIdx} days · ${date}`;
    return `${date} · ${clock}`;
  }
  tone(r: Reminder) {
    if (r.status === 'DONE') return 'done';
    const t = new Date(r.dueAt).getTime() - this.now();
    return t < 0 ? 'over' : t < 7 * DAY ? 'soon' : 'later';
  }
  snoozed(r: Reminder) { return r.snoozedUntil && new Date(r.snoozedUntil).getTime() > this.now(); }
  fmtTime(s: string) { return new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }).format(new Date(s)); }
  formPreview = computed(() => {
    const f = this.form(); if (!f?.date || !f.time) return '';
    const [y, m, d] = f.date.split('-').map(Number), [h, mi] = f.time.split(':').map(Number);
    const due = Date.UTC(y, m - 1, d, h, mi) - IST;
    const parts = f.warnDays.map((w) => new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short' }).format(due - w * DAY));
    return parts.length ? `Alerts on ${parts.join(', ')} and on the day` : 'One alert on the day';
  });
  private istDayStart(t: number) { const x = new Date(t + IST); return Date.UTC(x.getUTCFullYear(), x.getUTCMonth(), x.getUTCDate()) - IST; }
  private split(d: Date) { const x = new Date(d.getTime() + IST); const p = (n: number) => String(n).padStart(2, '0'); return { date: `${x.getUTCFullYear()}-${p(x.getUTCMonth() + 1)}-${p(x.getUTCDate())}`, time: `${p(x.getUTCHours())}:${p(x.getUTCMinutes())}` }; }
  trackId = (_: number, r: Reminder) => r.id;
}
