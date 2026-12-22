import { Component, Input, OnInit, computed, effect, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { HotToastService } from '@ngneat/hot-toast';
import {
  LucideLink, LucideHash, LucideCalendar, LucideCalendarDays, LucideVideo, LucideEllipsis, LucideX, LucideCopy, LucidePencil, LucideTrash2,
  LucideRepeat, LucideUsers, LucideMail, LucideChevronLeft, LucideChevronRight, LucideClock, LucideSearch, LucideCheck, LucideDoorOpen,
  LucideLayoutGrid, LucideList, LucideClipboardList, LucideDownload, LucideCircleHelp, LucideTriangleAlert, LucideSparkles, LucideNotebookPen,
} from '@lucide/angular';
import { MeetNotesComponent } from './meet-notes/meet-notes';
import { AgGridAngular } from 'ag-grid-angular';
import { AllCommunityModule, ModuleRegistry, ColDef, CellClickedEvent } from 'ag-grid-community';
ModuleRegistry.registerModules([AllCommunityModule]);
import { MeetingsService, Meeting, MeetSlot, Rsvp, Busy, AttSession } from '../../services/meetings.service';
import { TeamChatService, TcPerson, TcConversation } from '../../services/team-chat.service';
import { TeamChatCallsService } from '../../services/team-chat-calls.service';

type Tab = 'links' | 'scheduled' | 'calendar' | 'cancelled' | 'notes';
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/** MIRA Meet (21 Dec 2026, like Teams Meet): meeting links, schedule for later, join with ID, calendar. */
@Component({
  selector: 'app-meet',
  standalone: true,
  imports: [CommonModule, FormsModule, MeetNotesComponent, LucideNotebookPen, LucideLink, LucideHash, LucideCalendar, LucideCalendarDays, LucideVideo, LucideEllipsis, LucideX, LucideCopy, LucidePencil,
    LucideTrash2, LucideRepeat, LucideUsers, LucideMail, LucideChevronLeft, LucideChevronRight, LucideClock, LucideSearch, LucideCheck, LucideDoorOpen,
    LucideLayoutGrid, LucideList, AgGridAngular, LucideClipboardList, LucideDownload, LucideCircleHelp, LucideTriangleAlert, LucideSparkles],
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
  /** Chat's dark mode: the tables switch to AG Grid's own dark theme (the app's light table style forces white). */
  @Input() dark = false;
  /** MIRA notes to open from a link (/chat?page=meet&notes=ID). */
  notesId: number | null = null;
  @Input() set openNotes(id: number | null) { if (id) { this.notesId = id; setTimeout(() => this.setTab('notes')); } }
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
  /** A guest's readable name: "priya.sharma@acme.com" → "Priya Sharma". */
  guestName(n?: string | null) {
    const v = String(n || '').trim();
    if (!v.includes('@')) return v || 'Guest';
    return v.split('@')[0].split(/[._\-+]+/).filter(Boolean).map((w) => w[0].toUpperCase() + w.slice(1)).join(' ') || 'Guest';
  }
  /** Two letters for a guest: "Priya Sharma" → PS, "pritishagnihotriwork@…" → PR. */
  guestInitials(n?: string | null) {
    const g = this.guestName(n), w = g.split(/\s+/).filter(Boolean);
    return (w.length > 1 ? w[0][0] + w[1][0] : g.slice(0, 2)).toUpperCase();
  }
  guestBg(n?: string | null) { return this.guestColor(n); }
  private guestColor(n?: string | null) {
    const c = ['#0ea5e9', '#8b5cf6', '#f59e0b', '#10b981', '#ec4899', '#6366f1'];
    let h = 0; for (const ch of String(n || '')) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
    return c[h % c.length];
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
  // ── RSVP (21 Dec 2026): only the host sees others' answers ──
  // ── Cards | Table (21 Dec 2026): same AG Grid as the rest of MIRA; the choice is remembered ──
  /** Phones default to Cards and remember their own choice apart from the computer's. */
  private viewKey = window.matchMedia?.('(max-width: 768px)').matches ? 'miraMeetViewPhone' : 'miraMeetView';
  view = signal<'cards' | 'table'>((localStorage.getItem(this.viewKey) as any) || (this.viewKey === 'miraMeetViewPhone' ? 'cards' : 'table'));
  setView(v: 'cards' | 'table') { this.view.set(v); localStorage.setItem(this.viewKey, v); }
  defaultColDef: ColDef = { sortable: true, filter: true, resizable: true };
  rowId = (p: any) => String(p.data.id);
  private esc(s: any) { return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!)); }
  private avHtml(i: { name: string; avatarUrl: string | null; userId: number | null }) {
    return i.avatarUrl ? `<img class="mt-gav" src="${this.esc(i.avatarUrl)}" alt="" title="${this.esc(i.name)}">`
      : i.userId ? `<span class="mt-gav" title="${this.esc(i.name)}">${this.esc(this.initials(i.name))}</span>`
      // Guest from outside the company (22 Dec 2026): initials from the name or email, a colour of their own and a "Guest" tag.
      : `<span class="mt-gav guest" style="background:${this.guestColor(i.name)}" title="${this.esc(this.guestName(i.name))} · Guest">${this.esc(this.guestInitials(i.name))}</span>`;
  }
  private pill(text: string, tone: string) { return `<span class="mt-gpill t-${tone}"><i></i>${this.esc(text)}</span>`; }
  private ico(act: string, label: string, svg: string, tone = '') {
    return `<button type="button" class="mt-gbtn ${tone}" data-act="${act}" title="${label}" aria-label="${label}">${svg}</button>`;
  }
  private svg(d: string) { return `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`; }
  meetCols: ColDef[] = [
    { headerName: 'Meeting', field: 'title', minWidth: 220, flex: 1.3, wrapText: true, autoHeight: true,
      cellRenderer: (p: any) => `<div class="mt-gcell"><b class="mt-glink">${this.esc(p.data.title)}</b><small>#${this.esc(p.data.code)}${this.isLiveNow(p.data) ? ' · <span class="mt-glive">Starting now</span>' : ''}</small></div>` },
    { headerName: 'When', colId: 'when', minWidth: 190, flex: 1, valueGetter: (p: any) => (p.data.scheduled ? p.data.nextAt : p.data.createdAt),
      cellRenderer: (p: any) => `<div class="mt-gcell"><span>${this.esc(p.data.scheduled ? this.when(p.data) : 'Anytime link')}</span><small>${this.esc(p.data.scheduled ? (p.data.repeat !== 'NONE' ? this.repeatText(p.data) : 'One time') : 'Created ' + this.ago(p.data.createdAt))}</small></div>` },
    { headerName: 'Invited', colId: 'invited', minWidth: 200, flex: 1.1, valueGetter: (p: any) => p.data.invites.length,
      cellRenderer: (p: any) => p.data.invites.length ? `<div class="mt-gppl">${p.data.invites.slice(0, 4).map((i: any) => this.avHtml(i)).join('')}<small>${this.esc(this.inviteNames(p.data))}</small></div>` : '<span class="mt-gmuted">Nobody yet</span>' },
    { headerName: 'Answers', colId: 'rsvp', minWidth: 170, flex: 0.9, sortable: false, filter: false,
      cellRenderer: (p: any) => p.data.isHost ? (this.rsvpLine(p.data) ? `<span class="mt-gmuted">${this.esc(this.rsvpLine(p.data))}</span>` : '<span class="mt-gmuted">—</span>')
        : this.pill(this.rsvpWord(p.data.myRsvp), p.data.myRsvp === 'ACCEPTED' ? 'ok' : p.data.myRsvp === 'DECLINED' ? 'no' : p.data.myRsvp === 'MAYBE' ? 'mb' : 'grey') },
    { headerName: 'Host', colId: 'host', minWidth: 140, flex: 0.7, valueGetter: (p: any) => (p.data.isHost ? 'You' : p.data.hostName) },
    { headerName: 'Actions', colId: 'act', minWidth: 210, maxWidth: 230, sortable: false, filter: false, pinned: 'right',
      cellRenderer: (p: any) => `<div class="mt-gacts">${this.ico('join', 'Join', this.svg('<path d="m22 8-6 4 6 4V8Z"/><rect x="2" y="6" width="14" height="12" rx="2"/>'), 'primary')}${this.ico('share', 'Copy link', this.svg('<rect x="8" y="8" width="14" height="14" rx="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/>'))}${p.data.isHost ? this.ico('att', 'Attendance', this.svg('<rect x="8" y="2" width="8" height="4" rx="1"/><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/><path d="M12 11h4M12 16h4M8 11h.01M8 16h.01"/>')) + this.ico('edit', 'Edit', this.svg('<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/>')) + this.ico('cancel', 'Cancel meeting', this.svg('<path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6"/>'), 'danger') : ''}</div>` },
  ];
  cancelCols: ColDef[] = [
    { headerName: 'Meeting', field: 'title', minWidth: 220, flex: 1.3, wrapText: true, autoHeight: true,
      cellRenderer: (p: any) => `<div class="mt-gcell"><b class="mt-gstrike">${this.esc(p.data.title)}</b><small>#${this.esc(p.data.code)}</small></div>` },
    { headerName: 'Was set for', colId: 'was', minWidth: 170, flex: 1, valueGetter: (p: any) => (p.data.scheduled && p.data.startAt ? this.stamp(p.data.startAt) : 'Meeting link') },
    { headerName: 'Host', colId: 'host', minWidth: 130, flex: 0.7, valueGetter: (p: any) => (p.data.isHost ? 'You' : p.data.hostName) },
    { headerName: 'Reason', field: 'cancelReason', minWidth: 180, flex: 1.2, wrapText: true, autoHeight: true, valueFormatter: (p: any) => p.value || '—' },
    { headerName: 'Cancelled on', colId: 'cat', minWidth: 170, flex: 1, valueGetter: (p: any) => p.data.cancelledAt || '',
      cellRenderer: (p: any) => p.data.cancelledAt ? this.pill(this.stamp(p.data.cancelledAt), 'no') : '<span class="mt-gmuted">Not recorded</span>' },
    { headerName: 'Cancelled by', colId: 'by', minWidth: 150, flex: 0.8, valueGetter: (p: any) => p.data.cancelledByName || p.data.hostName },
  ];
  onCell(e: CellClickedEvent) {
    const m = e.data as Meeting; if (!m) return;
    const act = (e.event?.target as HTMLElement | null)?.closest?.('[data-act]')?.getAttribute('data-act');
    if (act === 'join') return this.join(m);
    if (act === 'share') return this.share(m);
    if (act === 'att') return this.openAttendance(m);
    if (act === 'edit') return this.edit(m);
    if (act === 'cancel') return this.cancel(m);
    if (e.column.getColId() === 'act') return;
    this.detail.set({ m, at: m.nextAt || m.startAt || m.createdAt });
  }
  inviteNames(m: Meeting) { const n = m.invites.map((i) => (i.userId ? (i.name || '') : this.guestName(i.name)).split(' ')[0]); return n.length > 3 ? `${n.slice(0, 3).join(', ')} +${n.length - 3}` : n.join(', '); }
  rsvpWord(r?: string | null) { return r === 'ACCEPTED' ? 'Accepted' : r === 'MAYBE' ? 'Maybe' : r === 'DECLINED' ? 'Declined' : 'No answer'; }
  rsvpLine(m: Meeting) {
    const c = m.rsvpCounts; if (!c) return '';
    const parts = [c['ACCEPTED'] ? `${c['ACCEPTED']} accepted` : '', c['MAYBE'] ? `${c['MAYBE']} maybe` : '', c['DECLINED'] ? `${c['DECLINED']} declined` : '', c['NONE'] ? `${c['NONE']} no answer` : ''].filter(Boolean);
    return parts.join(' · ');
  }
  answer(m: Meeting, a: Rsvp) {
    let note = '';
    if (a === 'DECLINED') { const n = prompt(`Decline "${m.title}"?\n\nNote for the host (optional):`, ''); if (n === null) return; note = n.trim(); }
    this.svc.rsvp(m.id, a, note).subscribe({
      next: () => { this.all.set(this.all().map((x) => (x.id === m.id ? { ...x, myRsvp: a } : x))); const d = this.detail(); if (d?.m.id === m.id) this.detail.set({ ...d, m: { ...d.m, myRsvp: a } }); this.toast.success(a === 'ACCEPTED' ? 'Accepted' : a === 'MAYBE' ? 'Marked as maybe' : 'Declined'); },
      error: (e) => this.toast.error(e?.error?.message || 'Could not save your answer.'),
    });
  }

  // ── attendance report: host and Super Admin ──
  att = signal<{ title: string; code: string; sessions: AttSession[] } | null>(null);
  attDay = signal(0);
  openAttendance(m: Meeting) {
    this.menuFor.set(null); this.detail.set(null);
    this.svc.attendance(m.id).subscribe({ next: (r) => { this.att.set(r); this.attDay.set(0); }, error: (e) => this.toast.error(e?.error?.message || 'Could not load attendance.') });
  }
  hm12(iso?: string | null) { return iso ? new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : '—'; }
  dayTitle(ymd: string) { return new Date(`${ymd}T12:00:00`).toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }); }
  spanMin(s: AttSession) { return Math.max(1, Math.round((+new Date(s.end) - +new Date(s.start)) / 60000)); }
  attPct(p: { minutes: number }, s: AttSession) { return Math.min(100, Math.round((p.minutes / this.spanMin(s)) * 100)); }
  downloadAttendance() {
    const a = this.att(); if (!a) return;
    const q = (v: any) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const lines = [['Date', 'Person', 'Type', 'RSVP', 'Joined', 'Left', 'Minutes', 'Late (min)', 'Times joined'].map(q).join(',')];
    for (const s of a.sessions) {
      for (const p of s.people) lines.push([s.day, p.name, p.guest ? 'Guest' : p.isHost ? 'Host' : 'Company', p.isHost || p.guest ? '' : this.rsvpWord(p.rsvp), this.hm12(p.firstJoin), p.inNow ? 'Still in' : this.hm12(p.lastLeft), p.minutes, p.lateMin || '', p.stays].map(q).join(','));
      for (const x of s.absent) lines.push([s.day, x.name, 'Company', this.rsvpWord(x.rsvp), 'Did not join', '', 0, '', 0].map(q).join(','));
    }
    const blob = new Blob(['\ufeff' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob); const el = document.createElement('a');
    el.href = url; el.download = `Attendance - ${a.title.replace(/[\\/:*?"<>|]/g, '')}.csv`; el.click(); setTimeout(() => URL.revokeObjectURL(url), 2000);
  }

  // ── free/busy while inviting: warns only, shows the reason ──
  busy = signal<Record<number, Busy>>({});
  suggestions = signal<string[]>([]);
  suggesting = signal(false);
  private busyTimer: any = null;
  private busyKey = '';
  private busyWatch = effect(() => {
    const v = this.f(); const open = this.formOpen();
    // Scheduled: check the chosen time. "Use anytime" links: check right now (21 Dec 2026).
    const key = open && v.userIds.length && (!v.scheduled || (v.date && v.time)) ? `${v.userIds.join(',')}|${v.scheduled ? v.date + 'T' + v.time : 'now'}|${v.durationMin}` : '';
    if (key === this.busyKey) return;
    this.busyKey = key; this.suggestions.set([]);
    clearTimeout(this.busyTimer);
    if (!key) { this.busy.set({}); return; }
    this.busyTimer = setTimeout(() => {
      const d = v.scheduled ? new Date(`${v.date}T${v.time}`) : new Date(); if (isNaN(+d)) return;
      this.svc.availability({ userIds: v.userIds, startAt: d.toISOString(), durationMin: v.durationMin, excludeId: this.editId() }).subscribe({
        next: (r) => { if (this.busyKey === key) { const m: Record<number, Busy> = {}; for (const b of r) m[b.userId] = b; this.busy.set(m); } },
        error: () => this.busy.set({}),
      });
    }, 350);
  });
  busyOf(id: number) { return this.busy()[id] || null; }
  busySummary = computed(() => {
    const list = Object.values(this.busy()).filter((b) => this.f().userIds.includes(b.userId));
    const notFree = list.filter((b) => b.status !== 'FREE');
    if (!notFree.length) return null;
    const n = (s: string) => notFree.filter((b) => b.status === s).length;
    const bits = [n('LEAVE') ? `${n('LEAVE')} on leave` : '', n('HOLIDAY') ? 'holiday' : '', n('MEETING') ? `${n('MEETING')} in another meeting` : '', n('DAY_OFF') ? `${n('DAY_OFF')} day off` : '', n('OFF_SHIFT') ? `${n('OFF_SHIFT')} outside shift` : ''].filter(Boolean);
    return { count: notFree.length, total: list.length, text: bits.join(' · ') };
  });
  findTime() {
    const v = this.f(); const d = new Date(`${v.date}T${v.time}`); if (isNaN(+d)) return;
    this.suggesting.set(true);
    this.svc.suggest({ userIds: v.userIds, startAt: d.toISOString(), durationMin: v.durationMin, excludeId: this.editId() }).subscribe({
      next: (r) => { this.suggesting.set(false); this.suggestions.set(r); if (!r.length) this.toast.info('No time found when everyone is free in the next few days.'); },
      error: () => { this.suggesting.set(false); this.toast.error('Could not find a time.'); },
    });
  }
  pickTime(iso: string) { const d = new Date(iso); this.f.set({ ...this.f(), date: this.ymd(d), time: this.hm(d) }); this.clearErr('date'); this.clearErr('time'); this.suggestions.set([]); }
  sugLabel(iso: string) { const d = new Date(iso); return `${d.toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' })} · ${d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`; }

  slotWhen(at: string, dur: number) {
    const d = new Date(at), e = new Date(+d + dur * 60000);
    return `${d.toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' })} · ${d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })} – ${e.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`;
  }

  private ymd(d: Date) { return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; }
  private hm(d: Date) { return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; }
  trackId = (_: number, x: { id: number }) => x.id;
}
