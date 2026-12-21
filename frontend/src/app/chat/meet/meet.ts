import { Component, Input, OnInit, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { HotToastService } from '@ngneat/hot-toast';
import {
  LucideLink, LucideHash, LucideCalendar, LucideCalendarDays, LucideVideo, LucideEllipsis, LucideX, LucideCopy, LucidePencil, LucideTrash2,
  LucideRepeat, LucideUsers, LucideMail, LucideChevronLeft, LucideChevronRight, LucideClock, LucideSearch, LucideCheck, LucideDoorOpen,
} from '@lucide/angular';
import { MeetingsService, Meeting, MeetSlot } from '../../services/meetings.service';
import { TeamChatService, TcPerson, TcConversation } from '../../services/team-chat.service';
import { TeamChatCallsService } from '../../services/team-chat-calls.service';

type Tab = 'links' | 'scheduled' | 'calendar' | 'cancelled';
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/** MIRA Meet (21 Dec 2026, like Teams Meet): meeting links, schedule for later, join with ID, calendar. */
@Component({
  selector: 'app-meet',
  standalone: true,
  imports: [CommonModule, FormsModule, LucideLink, LucideHash, LucideCalendar, LucideCalendarDays, LucideVideo, LucideEllipsis, LucideX, LucideCopy, LucidePencil,
    LucideTrash2, LucideRepeat, LucideUsers, LucideMail, LucideChevronLeft, LucideChevronRight, LucideClock, LucideSearch, LucideCheck, LucideDoorOpen],
  templateUrl: './meet.html',
  styleUrl: './meet.css',
})
export class MeetComponent implements OnInit {
  private svc = inject(MeetingsService);
  private chat = inject(TeamChatService);
  private toast = inject(HotToastService);
  calls = inject(TeamChatCallsService);
  /** Meeting to open from a link (/chat?page=meet&meet=ID). */
  @Input() focusId: number | null = null;
  /** Opens on this section (the chat rail's Calendar button opens 'calendar'). */
  @Input() set startTab(t: Tab | null) { if (t) setTimeout(() => this.setTab(t)); }

  days = DAYS;
  tab = signal<Tab>('links');
  all = signal<Meeting[]>([]);
  /** Live meetings; cancelled ones are kept as a record in their own tab (21 Dec 2026). */
  rows = computed(() => this.all().filter((m) => m.status !== 'CANCELLED'));
  cancelledRows = computed(() => this.all().filter((m) => m.status === 'CANCELLED').sort((a, b) => +new Date(b.cancelledAt || b.createdAt) - +new Date(a.cancelledAt || a.createdAt)));
  loading = signal(true);
  menuFor = signal<number | null>(null);

  links = computed(() => this.rows().filter((m) => !m.scheduled || m.nextAt));
  scheduled = computed(() => this.rows().filter((m) => m.scheduled && m.nextAt).sort((a, b) => +new Date(a.nextAt!) - +new Date(b.nextAt!)));
  scheduledGroups = computed(() => {
    const g = new Map<string, Meeting[]>();
    for (const m of this.scheduled()) { const k = this.dayLabel(m.nextAt!); g.set(k, [...(g.get(k) || []), m]); }
    return [...g.entries()].map(([day, items]) => ({ day, items }));
  });

  // ── join with ID ──
  joinOpen = signal(false);
  joining = signal(false);
  jCode = signal(''); jPass = signal(''); jErr = signal('');
  // ── create / edit ──
  formOpen = signal(false);
  editId = signal<number | null>(null);
  f = signal<any>(this.blank());
  people = signal<TcPerson[]>([]);
  convs = signal<TcConversation[]>([]);
  pq = signal('');
  emailDraft = signal('');
  saving = signal(false);
  formErr = signal('');
  /** Errors shown under each field (21 Dec 2026): key = field id. */
  errs = signal<Record<string, string>>({});
  jErrs = signal<Record<string, string>>({});
  /** Shows the first error under its field and moves the cursor there. */
  private fail(which: 'f' | 'j', e: Record<string, string>) {
    (which === 'f' ? this.errs : this.jErrs).set(e);
    const first = Object.keys(e)[0];
    setTimeout(() => { const el = document.getElementById((which === 'f' ? 'mtf-' : 'mtj-') + first) as HTMLElement | null; el?.scrollIntoView({ block: 'center', behavior: 'smooth' }); el?.focus(); });
  }
  clearErr(k: string) { if (this.errs()[k]) { const e = { ...this.errs() }; delete e[k]; this.errs.set(e); } }
  clearJErr(k: string) { if (this.jErrs()[k]) { const e = { ...this.jErrs() }; delete e[k]; this.jErrs.set(e); } }
  peopleHits = computed(() => {
    const q = this.pq().trim().toLowerCase(), picked = new Set(this.f().userIds);
    if (!q) return [];
    return this.people().filter((p) => !picked.has(p.userId) && (p.name + ' ' + (p.designation || '')).toLowerCase().includes(q)).slice(0, 8);
  });
  pickedPeople = computed(() => { const ids: number[] = this.f().userIds; return ids.map((id) => this.people().find((p) => p.userId === id) || { userId: id, name: 'Someone' } as TcPerson); });
  groups = computed(() => this.convs().filter((c) => c.member).slice(0, 200));

  // ── calendar ──
  month = signal(this.monthStart(new Date()));
  slots = signal<MeetSlot[]>([]);
  calLoading = signal(false);
  calCells = computed(() => {
    const first = this.month(), start = new Date(first); start.setDate(1 - first.getDay());
    const cells: { date: Date; inMonth: boolean; today: boolean; items: MeetSlot[] }[] = [];
    const today = new Date().toDateString();
    for (let i = 0; i < 42; i++) {
      const d = new Date(start); d.setDate(start.getDate() + i);
      cells.push({ date: d, inMonth: d.getMonth() === first.getMonth(), today: d.toDateString() === today, items: this.slots().filter((s) => new Date(s.at).toDateString() === d.toDateString()) });
    }
    return cells;
  });

  ngOnInit() {
    this.load();
    this.chat.people().subscribe({ next: (r) => this.people.set(r || []), error: () => {} });
    this.chat.list().subscribe({ next: (r) => this.convs.set(r || []), error: () => {} });
  }
  load() {
    this.svc.list().subscribe({
      next: (r) => {
        this.all.set(r || []); this.loading.set(false);
        if (this.focusId) { const m = r.find((x) => x.id === this.focusId); if (m?.scheduled) this.tab.set('scheduled'); this.focusId = null; }
      },
      error: () => { this.loading.set(false); this.toast.error('Could not load meetings.'); },
    });
  }
  setTab(t: Tab) { this.tab.set(t); if (t === 'calendar') this.loadCal(); }

  // ── cards ──
  join(m: Meeting) { this.calls.joinMeeting(m.id, true); }
  share(m: Meeting) {
    const when = m.scheduled && m.nextAt ? `\n${this.when(m)}` : '';
    navigator.clipboard?.writeText(`${m.title}${when}\nJoin: ${m.link}\nMeeting ID: ${m.code} · Passcode: ${m.passcode}`)
      .then(() => this.toast.success('Link copied'), () => this.toast.error('Could not copy.'));
  }
  copyId(m: Meeting) { navigator.clipboard?.writeText(`Meeting ID: ${m.code} · Passcode: ${m.passcode}`).then(() => this.toast.success('Meeting ID copied')); this.menuFor.set(null); }
  cancel(m: Meeting) {
    this.menuFor.set(null);
    const reason = prompt(`Cancel "${m.title}"? Everyone invited is told and the link stops working.\n\nReason (optional):`, '');
    if (reason === null) return;
    this.svc.cancel(m.id, reason.trim()).subscribe({ next: () => { this.toast.success('Meeting cancelled'); this.load(); }, error: (e) => this.toast.error(e?.error?.message || 'Could not cancel.') });
  }
  when(m: Meeting) {
    if (!m.scheduled || !m.nextAt) return 'Use anytime';
    const d = new Date(m.nextAt);
    return `${d.toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' })} · ${d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })} · ${m.durationMin} min`;
  }
  repeatText(m: { repeat: string; weekDays: string | null }) {
    if (m.repeat === 'DAILY') return 'Every day';
    if (m.repeat === 'WEEKDAYS') return 'Every weekday';
    if (m.repeat === 'MONTHLY') return 'Every month';
    if (m.repeat === 'WEEKLY') return 'Every week' + (m.weekDays ? ' on ' + m.weekDays.split(',').map((x) => DAYS[+x]).join(', ') : '');
    return '';
  }
  ago(iso: string) {
    const s = (Date.now() - +new Date(iso)) / 1000;
    if (s < 90) return 'Created just now';
    if (s < 3600) return `Created ${Math.round(s / 60)} min ago`;
    if (s < 86400) return `Created ${Math.round(s / 3600)} h ago`;
    return 'Created ' + new Date(iso).toLocaleDateString([], { day: 'numeric', month: 'short' });
  }
  isLiveNow(m: Meeting) { if (!m.nextAt) return false; const t = +new Date(m.nextAt); return Date.now() >= t - 10 * 60000 && Date.now() <= t + m.durationMin * 60000; }
  dayLabel(iso: string) {
    const d = new Date(iso), t = new Date(); const tm = new Date(t); tm.setDate(t.getDate() + 1);
    if (d.toDateString() === t.toDateString()) return 'Today';
    if (d.toDateString() === tm.toDateString()) return 'Tomorrow';
    return d.toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' });
  }
  initials(n?: string | null) { return String(n || '?').split(/\s+/).filter(Boolean).slice(0, 2).map((x) => x[0]).join('').toUpperCase(); }

  // ── join with ID ──
  openJoin() { this.joinOpen.set(!this.joinOpen()); this.formOpen.set(false); this.jErr.set(''); this.jErrs.set({}); }
  joinById() {
    const code = this.jCode().replace(/\D/g, ''), pass = this.jPass().trim();
    const e: Record<string, string> = {};
    if (code.length < 9) e['code'] = code ? 'A meeting ID has 9 digits.' : 'Type the meeting ID.';
    if (!pass) e['pass'] = 'Type the passcode.';
    if (Object.keys(e).length) { this.fail('j', e); return; }
    this.jErrs.set({});
    this.joining.set(true);
    this.svc.lookup(code, pass).subscribe({
      next: (m) => { this.joining.set(false); this.joinOpen.set(false); this.jCode.set(''); this.jPass.set(''); this.calls.joinMeeting(m.id, true); },
      error: (e) => { this.joining.set(false); this.jErr.set(e?.error?.message || 'Could not find that meeting.'); },
    });
  }

  // ── create / edit ──
  private blank() {
    const s = new Date(Date.now() + 60 * 60000); s.setMinutes(s.getMinutes() < 30 ? 30 : 60, 0, 0);
    return { title: '', scheduled: false, date: this.ymd(s), time: this.hm(s), durationMin: 30, repeat: 'NONE', weekDays: [s.getDay()], repeatUntil: '', userIds: [] as number[], emails: [] as string[], postConversationId: null as number | null, sendEmail: true, lobby: true, notes: '' };
  }
  openCreate(scheduled = false) {
    this.joinOpen.set(false); this.editId.set(null); this.formErr.set(''); this.errs.set({}); this.pq.set(''); this.emailDraft.set('');
    this.f.set({ ...this.blank(), scheduled }); this.formOpen.set(true);
  }
  edit(m: Meeting) {
    this.menuFor.set(null); this.editId.set(m.id); this.formErr.set(''); this.errs.set({}); this.pq.set(''); this.emailDraft.set('');
    const s = m.startAt ? new Date(m.startAt) : new Date();
    this.f.set({ title: m.title, scheduled: m.scheduled, date: this.ymd(s), time: this.hm(s), durationMin: m.durationMin, repeat: m.repeat, weekDays: m.weekDays ? m.weekDays.split(',').map(Number) : [s.getDay()],
      repeatUntil: m.repeatUntil ? this.ymd(new Date(m.repeatUntil)) : '', userIds: m.invites.filter((i) => i.userId).map((i) => i.userId), emails: m.invites.filter((i) => i.email).map((i) => i.email),
      postConversationId: null, sendEmail: true, lobby: m.lobby, notes: m.notes || '' });
    this.formOpen.set(true);
  }
  set(k: string, v: any) { this.f.set({ ...this.f(), [k]: v }); this.formErr.set(''); this.clearErr(({ title: 'title', date: 'date', time: 'time', weekDays: 'days', repeatUntil: 'until' } as any)[k] || k); if (k === 'date') this.clearErr('time'); }
  toggleDay(d: number) { const w: number[] = this.f().weekDays; this.set('weekDays', w.includes(d) ? w.filter((x) => x !== d) : [...w, d].sort()); }
  addPerson(p: TcPerson) { this.set('userIds', [...this.f().userIds, p.userId]); this.pq.set(''); }
  dropPerson(id: number) { this.set('userIds', this.f().userIds.filter((x: number) => x !== id)); }
  addEmail() {
    const list = this.emailDraft().split(/[\s,;]+/).map((x) => x.trim().toLowerCase()).filter(Boolean);
    const bad = list.filter((e) => !/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(e));
    if (bad.length) { this.fail('f', { email: `"${bad[0]}" is not an email address.` }); return; }
    this.clearErr('email');
    this.set('emails', Array.from(new Set([...this.f().emails, ...list]))); this.emailDraft.set('');
  }
  dropEmail(e: string) { this.set('emails', this.f().emails.filter((x: string) => x !== e)); }
  save() {
    if (this.emailDraft().trim()) { this.addEmail(); if (this.errs()['email']) return; }
    const v = this.f();
    const e: Record<string, string> = {};
    let startAt: string | null = null;
    if (!v.title.trim()) e['title'] = 'Give your meeting a title.';
    if (v.scheduled) {
      if (!v.date) e['date'] = 'Pick a date.';
      else if (!this.editId() && v.date < this.todayYmd()) e['date'] = 'That date has already passed.';
      if (!v.time) e['time'] = 'Pick a start time.';
      const d = new Date(`${v.date}T${v.time}`);
      if (v.date && v.time && isNaN(+d)) e['date'] = 'Pick a valid date.';
      else if (v.date && v.time && !this.editId() && +d < Date.now() - 5 * 60000) e['time'] = 'That time has already passed.';
      if (v.repeat === 'WEEKLY' && !v.weekDays.length) e['days'] = 'Pick at least one day.';
      if (v.repeat !== 'NONE' && v.repeatUntil && v.date && v.repeatUntil < v.date) e['until'] = 'The end date is before the first meeting.';
      if (!e['date'] && !e['time']) startAt = d.toISOString();
    }
    if (Object.keys(e).length) { this.fail('f', e); return; }
    this.errs.set({});
    const body = { title: v.title.trim(), scheduled: v.scheduled, startAt, durationMin: v.durationMin, repeat: v.scheduled ? v.repeat : 'NONE', weekDays: v.weekDays,
      repeatUntil: v.repeatUntil ? new Date(`${v.repeatUntil}T23:59`).toISOString() : null, userIds: v.userIds, emails: v.emails,
      postConversationId: v.postConversationId || null, sendEmail: v.sendEmail, lobby: v.lobby, notes: v.notes };
    this.saving.set(true);
    const id = this.editId();
    (id ? this.svc.update(id, body) : this.svc.create(body)).subscribe({
      next: (m) => {
        this.saving.set(false); this.formOpen.set(false);
        if (!id) navigator.clipboard?.writeText(`${m.title}${m.scheduled ? '\n' + this.when(m) : ''}\nJoin: ${m.link}\nMeeting ID: ${m.code} · Passcode: ${m.passcode}`).catch(() => {});
        this.toast.success(id ? 'Meeting updated' : m.scheduled ? 'Meeting scheduled. Link copied.' : 'Meeting link created and copied');
        this.load(); if (this.tab() === 'calendar') this.loadCal();
      },
      error: (e) => { this.saving.set(false); this.formErr.set(e?.error?.message || 'Could not save the meeting.'); },
    });
  }

  // ── calendar ──
  private monthStart(d: Date) { return new Date(d.getFullYear(), d.getMonth(), 1); }
  moveMonth(n: number) { const m = this.month(); this.month.set(new Date(m.getFullYear(), m.getMonth() + n, 1)); this.loadCal(); }
  thisMonth() { this.month.set(this.monthStart(new Date())); this.loadCal(); }
  loadCal() {
    const cells = this.calCells(); const from = cells[0].date, to = new Date(cells[41].date); to.setHours(23, 59, 59);
    this.calLoading.set(true);
    this.svc.calendar(from, to).subscribe({
      next: (r) => { this.slots.set(r || []); this.calLoading.set(false); },
      error: () => { this.calLoading.set(false); this.toast.error('Could not load the calendar.'); },
    });
  }
  slotTime(s: MeetSlot) { return new Date(s.at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }); }
  /** Clicking a meeting in the calendar opens its details (join, copy link, edit, cancel). */
  detail = signal<{ m: Meeting; at: string } | null>(null);
  openSlot(s: MeetSlot, ev?: Event) {
    ev?.stopPropagation();
    const m = this.all().find((x) => x.id === s.id);
    if (m) this.detail.set({ m, at: s.at });
    else this.toast.error('This meeting is no longer available.');
  }
  /** Today and the chosen date as yyyy-mm-dd, so the date pickers can't go back in time. */
  todayYmd() { return this.ymd(new Date()); }
  untilMin() { const d = this.f().date; return d && d > this.todayYmd() ? d : this.todayYmd(); }
  stamp(iso?: string | null) { return iso ? new Date(iso).toLocaleString([], { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' }) : '—'; }
  slotWhen(at: string, dur: number) {
    const d = new Date(at), e = new Date(+d + dur * 60000);
    return `${d.toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' })} · ${d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })} – ${e.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`;
  }

  private ymd(d: Date) { return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; }
  private hm(d: Date) { return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; }
  trackId = (_: number, x: { id: number }) => x.id;
}
