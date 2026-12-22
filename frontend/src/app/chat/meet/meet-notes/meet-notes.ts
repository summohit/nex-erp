import { Component, ElementRef, Input, OnDestroy, OnInit, ViewChild, computed, effect, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { HotToastService } from '@ngneat/hot-toast';
import {
  LucideNotebookPen, LucideSearch, LucideSparkles, LucideSendHorizontal, LucideChevronLeft, LucideListChecks, LucideCheck, LucideCircleHelp,
  LucideUsers, LucideClock, LucideX, LucideShare, LucideAudioLines, LucideTriangleAlert, LucideClipboardList,
  LucideCalendar, LucideChevronDown, LucideChevronRight, LucideCopy, LucideFilter, LucideRotateCcw,
} from '@lucide/angular';
import { MeetingNotesService, NoteRow, NoteDetail, NoteAction } from '../../../services/meeting-notes.service';
import { TeamChatCallsService } from '../../../services/team-chat-calls.service';
import { TeamChatService, TcPerson } from '../../../services/team-chat.service';
import { ProjectsService } from '../../../services/projects';

type NoteContentFilter = 'all' | 'mine' | 'actions' | 'decisions' | 'questions' | 'audio';
type NoteDatePreset = 'ALL' | 'TODAY' | 'YESTERDAY' | '7D' | '30D' | 'THIS_MONTH' | 'LAST_MONTH' | 'CUSTOM';

/**
 * MIRA notes tab on the Meet page (22 Dec 2026): list of meeting notes I can see; one meeting's summary, decisions,
 * open questions, action items (one tap → Create Task form), audio (30 days), transcript, and "Ask MIRA".
 */
@Component({
  selector: 'app-meet-notes',
  standalone: true,
  imports: [CommonModule, FormsModule, LucideNotebookPen, LucideSearch, LucideSparkles, LucideSendHorizontal, LucideChevronLeft, LucideListChecks, LucideCheck,
    LucideCircleHelp, LucideUsers, LucideClock, LucideX, LucideShare, LucideAudioLines, LucideTriangleAlert, LucideClipboardList,
    LucideCalendar, LucideChevronDown, LucideChevronRight, LucideCopy, LucideFilter, LucideRotateCcw],
  templateUrl: './meet-notes.html',
  styleUrl: './meet-notes.css',
})
export class MeetNotesComponent implements OnInit, OnDestroy {
  private svc = inject(MeetingNotesService);
  private toast = inject(HotToastService);
  private calls = inject(TeamChatCallsService);
  private chat = inject(TeamChatService);
  private projectsApi = inject(ProjectsService);
  @ViewChild('player') player?: ElementRef<HTMLAudioElement>;
  @Input() set openId(id: number | null) { if (id) setTimeout(() => this.open(id)); }

  rows = signal<NoteRow[]>([]);
  loading = signal(true);
  q = signal('');
  contentFilter = signal<NoteContentFilter>('all');
  hostFilter = signal<string>('all');
  datePreset = signal<NoteDatePreset>('ALL');
  dateMenuOpen = signal(false);
  customFrom = signal('');
  customTo = signal('');
  readonly datePresets: { id: NoteDatePreset; label: string }[] = [
    { id: 'ALL', label: 'Any time' },
    { id: 'TODAY', label: 'Today' },
    { id: 'YESTERDAY', label: 'Yesterday' },
    { id: '7D', label: 'Last 7 days' },
    { id: '30D', label: 'Last 30 days' },
    { id: 'THIS_MONTH', label: 'This month' },
    { id: 'LAST_MONTH', label: 'Last month' },
    { id: 'CUSTOM', label: 'Custom date range…' },
  ];
  hosts = computed(() => Array.from(new Set(this.rows().map((r) => r.isHost ? 'You' : r.hostName).filter(Boolean))));
  filterCounts = computed(() => {
    const all = this.rows();
    return {
      all: all.length,
      mine: all.filter((r) => r.isHost).length,
      actions: all.filter((r) => (r.summary?.actions?.length || 0) > 0).length,
      decisions: all.filter((r) => (r.summary?.decisions?.length || 0) > 0).length,
      questions: all.filter((r) => (r.summary?.questions?.length || 0) > 0).length,
      audio: all.filter((r) => r.hasAudio).length,
    };
  });
  hasActiveFilters = computed(() => !!this.q().trim() || this.contentFilter() !== 'all' || this.hostFilter() !== 'all' || this.datePreset() !== 'ALL');
  dateSummary = computed(() => {
    const p = this.datePreset();
    if (p !== 'CUSTOM') return this.datePresets.find((x) => x.id === p)?.label || 'Any time';
    const fmt = (ymd: string) => {
      if (!ymd) return '';
      const d = new Date(`${ymd}T00:00:00`);
      return isNaN(+d) ? '' : d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
    };
    const f = fmt(this.customFrom()), t = fmt(this.customTo());
    if (f && t) {
      if (this.customFrom() === this.customTo()) return f;
      const fd = new Date(`${this.customFrom()}T00:00:00`), td = new Date(`${this.customTo()}T00:00:00`);
      if (fd.getFullYear() === td.getFullYear()) {
        return `${fd.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })} – ${t}`;
      }
      return `${f} – ${t}`;
    }
    if (f) return `From ${f}`;
    if (t) return `Until ${t}`;
    return 'Custom range';
  });
  private dateBounds(): { from: number; to: number } | null {
    const p = this.datePreset();
    if (p === 'ALL') return null;
    const now = new Date();
    const startOf = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, 0, 0, 0).getTime();
    const endOf = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate(), 23, 59, 59, 999).getTime();
    const shift = (days: number) => new Date(now.getFullYear(), now.getMonth(), now.getDate() + days);
    switch (p) {
      case 'TODAY': return { from: startOf(now), to: endOf(now) };
      case 'YESTERDAY': { const y = shift(-1); return { from: startOf(y), to: endOf(y) }; }
      case '7D': return { from: startOf(shift(-6)), to: endOf(now) };
      case '30D': return { from: startOf(shift(-29)), to: endOf(now) };
      case 'THIS_MONTH': return { from: new Date(now.getFullYear(), now.getMonth(), 1, 0, 0, 0, 0).getTime(), to: endOf(now) };
      case 'LAST_MONTH': return {
        from: new Date(now.getFullYear(), now.getMonth() - 1, 1, 0, 0, 0, 0).getTime(),
        to: new Date(now.getFullYear(), now.getMonth(), 0, 23, 59, 59, 999).getTime(),
      };
      case 'CUSTOM': {
        let f = this.customFrom(), t = this.customTo();
        if (f && t && f > t) { [f, t] = [t, f]; }
        const from = f ? new Date(`${f}T00:00:00`).getTime() : -Infinity;
        const to = t ? new Date(`${t}T23:59:59.999`).getTime() : Infinity;
        return (!isNaN(from) && !isNaN(to)) ? { from, to } : null;
      }
      default: return null;
    }
  }
  selectDatePreset(p: NoteDatePreset) {
    this.datePreset.set(p);
    if (p === 'CUSTOM') {
      const today = this.ymdLocal(new Date());
      if (!this.customFrom()) this.customFrom.set(today);
      if (!this.customTo()) this.customTo.set(today);
      return;
    }
    this.dateMenuOpen.set(false);
  }
  applyCustomDates() {
    const f = this.customFrom(), t = this.customTo();
    if (f && t && f > t) { this.customFrom.set(t); this.customTo.set(f); }
    this.dateMenuOpen.set(false);
  }
  clearCustomDates() {
    this.customFrom.set('');
    this.customTo.set('');
    this.datePreset.set('ALL');
    this.dateMenuOpen.set(false);
  }
  resetFilters() {
    this.q.set('');
    this.contentFilter.set('all');
    this.hostFilter.set('all');
    this.datePreset.set('ALL');
    this.customFrom.set('');
    this.customTo.set('');
    this.dateMenuOpen.set(false);
  }
  private ymdLocal(d: Date) {
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }
  private dayGroupLabel(iso: string) {
    const d = new Date(iso);
    const now = new Date();
    const yest = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
    if (d.toDateString() === now.toDateString()) return 'Today';
    if (d.toDateString() === yest.toDateString()) return 'Yesterday';
    return d.toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'short', year: 'numeric' });
  }
  shown = computed(() => {
    const q = this.q().trim().toLowerCase();
    const cf = this.contentFilter();
    const hf = this.hostFilter();
    const bounds = this.dateBounds();
    return this.rows().filter((r) => {
      if (cf === 'mine' && !r.isHost) return false;
      if (cf === 'actions' && !(r.summary?.actions?.length)) return false;
      if (cf === 'decisions' && !(r.summary?.decisions?.length)) return false;
      if (cf === 'questions' && !(r.summary?.questions?.length)) return false;
      if (cf === 'audio' && !r.hasAudio) return false;
      if (hf !== 'all' && (r.isHost ? 'You' : r.hostName) !== hf) return false;
      if (bounds) {
        const ms = new Date(r.startedAt).getTime();
        if (ms < bounds.from || ms > bounds.to) return false;
      }
      if (!q) return true;
      const hay = [
        r.title,
        r.hostName,
        r.summary?.summary || '',
        ...(r.summary?.decisions || []),
        ...(r.summary?.questions || []),
        ...(r.summary?.actions || []).map((a) => `${a.text} ${a.owner || ''} ${a.due || ''}`),
      ].join(' ').toLowerCase();
      return hay.includes(q);
    });
  });
  groupedNotes = computed(() => {
    const sorted = [...this.shown()].sort((a, b) => +new Date(b.startedAt) - +new Date(a.startedAt));
    const map = new Map<string, NoteRow[]>();
    for (const r of sorted) {
      const k = this.dayGroupLabel(r.startedAt);
      const list = map.get(k);
      if (list) list.push(r); else map.set(k, [r]);
    }
    return [...map.entries()].map(([label, items]) => ({ label, count: items.length, items }));
  });

  note = signal<NoteDetail | null>(null);
  noteLoading = signal(false);
  detailTab = signal<'summary' | 'decisions' | 'actions' | 'transcript' | 'ask'>('summary');
  readonly quickPrompts = [
    'Summarize the key takeaways in 3 bullet points',
    'Who is responsible for each action item?',
    'What deadlines or dates were mentioned?',
    'What open questions still need follow-up?',
  ];
  decQ = signal('');
  actQ = signal('');
  actOwner = signal<string>('all');
  speakerFilter = signal<string>('all');
  lineQ = signal('');
  filteredDecisions = computed(() => {
    const list = this.note()?.summary?.decisions || [];
    const q = this.decQ().trim().toLowerCase();
    return q ? list.filter((d) => d.toLowerCase().includes(q)) : list;
  });
  actionOwners = computed(() => Array.from(new Set((this.note()?.summary?.actions || []).map((a) => a.owner?.trim() || 'Unassigned'))));
  filteredActions = computed(() => {
    const list = this.note()?.summary?.actions || [];
    const owner = this.actOwner();
    const q = this.actQ().trim().toLowerCase();
    return list.filter((a) => (owner === 'all' || (a.owner?.trim() || 'Unassigned') === owner) && (!q || `${a.text} ${a.owner || ''} ${a.due || ''}`.toLowerCase().includes(q)));
  });
  speakers = computed(() => Array.from(new Set((this.note()?.lines || []).map((l) => l.speakerName).filter(Boolean))));
  lines = computed(() => {
    const n = this.note(); if (!n) return [];
    const sp = this.speakerFilter();
    const q = this.lineQ().trim().toLowerCase();
    return n.lines.filter((l) => (sp === 'all' || l.speakerName === sp) && (!q || `${l.speakerName} ${l.text}`.toLowerCase().includes(q)));
  });
  audioUrl = signal<string | null>(null);
  audioLoading = signal(false);

  // Ask MIRA (all my meetings, or this one)
  question = '';
  asking = signal(false);
  answer = signal<{ q: string; text: string; sources: { id: number; title: string; at: string }[] } | null>(null);

  // Action item → task
  taskFor = signal<NoteAction | null>(null);
  projects = signal<{ id: number; name: string; code?: string }[] | null>(null);
  projQ = '';
  done = signal<Set<string>>(new Set());

  // Share (host)
  shareOpen = signal(false);
  people = signal<TcPerson[]>([]);
  shareQ = '';
  picked = signal<Set<number>>(new Set());
  sharing = signal(false);

  private poll: any = null;
  constructor() {
    effect(() => { if (this.calls.notesReady()) { this.load(); const n = this.note(); if (n && n.status !== 'READY') this.open(n.id, true); } });
  }

  ngOnInit() { this.load(); }
  ngOnDestroy() { clearInterval(this.poll); this.dropAudio(); }

  load() {
    this.svc.list().subscribe({
      next: (r) => { this.rows.set(r || []); this.loading.set(false); this.watch(); },
      error: () => { this.loading.set(false); this.toast.error('Could not load meeting notes.'); },
    });
  }
  /** While something is still being written, check again every 15 s. */
  private watch() {
    clearInterval(this.poll); this.poll = null;
    if (this.rows().some((r) => r.status === 'RECORDING' || r.status === 'PROCESSING')) this.poll = setInterval(() => this.load(), 15000);
  }

  open(id: number, quiet = false) {
    if (!quiet) {
      this.noteLoading.set(true);
      this.detailTab.set('summary');
      this.decQ.set('');
      this.actQ.set('');
      this.actOwner.set('all');
      this.speakerFilter.set('all');
      this.dropAudio();
      this.lineQ.set('');
      this.answer.set(null);
    }
    this.svc.get(id).subscribe({
      next: (n) => { this.note.set(n); this.noteLoading.set(false); },
      error: (e) => { this.noteLoading.set(false); this.toast.error(e?.error?.message || 'Could not open these notes.'); },
    });
  }
  back() { this.note.set(null); this.dropAudio(); this.answer.set(null); }

  loadAudio() {
    const n = this.note(); if (!n || this.audioLoading()) return;
    this.audioLoading.set(true);
    this.svc.audio(n.id).subscribe({
      next: (b) => { this.audioLoading.set(false); this.audioUrl.set(URL.createObjectURL(b)); setTimeout(() => this.player?.nativeElement.play().catch(() => {})); },
      error: () => { this.audioLoading.set(false); this.toast.error('Could not load the audio.'); },
    });
  }
  private dropAudio() { const u = this.audioUrl(); if (u) URL.revokeObjectURL(u); this.audioUrl.set(null); }
  seek(ms: number) {
    const el = this.player?.nativeElement;
    if (!el) { if (this.note()?.hasAudio) { this.loadAudio(); setTimeout(() => this.seek(ms), 1200); } return; }
    el.currentTime = ms / 1000; el.play().catch(() => {});
  }

  askQuick(prompt: string) {
    this.question = prompt;
    this.ask('this');
  }
  ask(scope: 'all' | 'this') {
    const q = this.question.trim(); if (q.length < 3 || this.asking()) return;
    this.asking.set(true);
    this.svc.ask(q, scope === 'this' ? this.note()?.id : undefined).subscribe({
      next: (r) => { this.asking.set(false); this.answer.set({ q, text: r.answer, sources: r.sources || [] }); this.question = ''; },
      error: (e) => { this.asking.set(false); this.toast.error(e?.error?.message || 'Could not answer right now.'); },
    });
  }

  // ── action item → task (same hand-off as Message → Task) ──
  makeTask(a: NoteAction) {
    this.taskFor.set(a); this.projQ = '';
    if (!this.projects()) {
      this.projectsApi.getProjects().subscribe({
        next: (rows: any[]) => this.projects.set((rows || []).filter((p) => !p.archived && p.status !== 'ARCHIVED').map((p) => ({ id: p.id, name: p.name, code: p.code }))),
        error: () => { this.projects.set([]); this.toast.error('Could not load projects.'); },
      });
    }
  }
  projList() {
    const q = this.projQ.trim().toLowerCase(), all = this.projects() || [], last = Number(localStorage.getItem('miraNotesTaskProject') || 0);
    const list = q ? all.filter((p) => `${p.name} ${p.code || ''}`.toLowerCase().includes(q)) : all;
    return [...list].sort((a, b) => (b.id === last ? 1 : 0) - (a.id === last ? 1 : 0));
  }
  isLast(id: number) { return Number(localStorage.getItem('miraNotesTaskProject') || 0) === id; }
  taskIn(projectId: number) {
    const a = this.taskFor(), n = this.note(); if (!a || !n) return;
    const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));
    const link = `${location.origin}/chat?page=meet&notes=${n.id}`;
    const description = `<p>${esc(a.text)}</p>${a.owner ? `<p>Suggested owner: <b>${esc(a.owner)}</b></p>` : ''}${a.due ? `<p>Due: ${esc(a.due)}</p>` : ''}<p><br></p><p><em>From MIRA notes — ${esc(n.title)}, ${this.stamp(n.startedAt)}</em> · <a href="${link}" target="_blank">Open notes</a></p>`;
    const key = 'miraChatTask:' + Date.now().toString(36);
    localStorage.setItem(key, JSON.stringify({ title: a.text.slice(0, 120), description }));
    localStorage.setItem('miraNotesTaskProject', String(projectId));
    this.done.set(new Set([...this.done(), n.id + ':' + a.text]));
    this.taskFor.set(null);
    window.open(`/projects/${projectId}?newTask=${encodeURIComponent(key)}`, '_blank');
  }
  isDone(a: NoteAction) { return this.done().has(this.note()?.id + ':' + a.text); }

  // ── share (host) ──
  openShare() {
    this.shareOpen.set(true); this.shareQ = ''; this.picked.set(new Set());
    if (!this.people().length) this.chat.people().subscribe({ next: (r) => this.people.set(r || []), error: () => {} });
  }
  shareList() {
    const n = this.note(); const have = new Set((n?.people || []).map((p) => p.userId));
    const q = this.shareQ.trim().toLowerCase();
    return this.people().filter((p) => !have.has(p.userId) && (!q || p.name.toLowerCase().includes(q))).slice(0, 60);
  }
  togglePick(id: number) { const s = new Set(this.picked()); s.has(id) ? s.delete(id) : s.add(id); this.picked.set(s); }
  doShare() {
    const n = this.note(); if (!n || !this.picked().size) return;
    this.sharing.set(true);
    this.svc.share(n.id, [...this.picked()]).subscribe({
      next: (r) => { this.sharing.set(false); this.shareOpen.set(false); this.toast.success(r.added ? `Shared with ${r.added} ${r.added === 1 ? 'person' : 'people'}` : 'They can already see these notes.'); this.open(n.id, true); },
      error: (e) => { this.sharing.set(false); this.toast.error(e?.error?.message || 'Could not share.'); },
    });
  }

  // ── helpers ──
  /** Ask AI answers come as light markdown: show bold, bullets and tables, never raw ** or | pipes. HTML is escaped first. */
  md(text: string) {
    const esc = (x: string) => x.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
    const inline = (x: string) => esc(x).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<i>$2</i>').replace(/`([^`]+)`/g, '<code>$1</code>');
    const lines = String(text || '').replace(/\r/g, '').split('\n');
    const out: string[] = [];
    for (let i = 0; i < lines.length; i++) {
      const l = lines[i].trim();
      if (!l) continue;
      if (l.startsWith('|')) {
        const rows: string[][] = [];
        while (i < lines.length && lines[i].trim().startsWith('|')) {
          const r = lines[i].trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim());
          if (!r.every((c) => /^:?-{2,}:?$/.test(c))) rows.push(r);
          i++;
        }
        i--;
        if (rows.length) out.push(`<table><thead><tr>${rows[0].map((c) => `<th>${inline(c)}</th>`).join('')}</tr></thead><tbody>${rows.slice(1).map((r) => `<tr>${r.map((c) => `<td>${inline(c)}</td>`).join('')}</tr>`).join('')}</tbody></table>`);
        continue;
      }
      if (/^[-*•]\s+/.test(l) || /^\d+[.)]\s+/.test(l)) {
        const ordered = /^\d/.test(l); const items: string[] = [];
        while (i < lines.length && (/^\s*[-*•]\s+/.test(lines[i]) || /^\s*\d+[.)]\s+/.test(lines[i]))) { items.push(lines[i].trim().replace(/^([-*•]|\d+[.)])\s+/, '')); i++; }
        i--;
        out.push(`<${ordered ? 'ol' : 'ul'}>${items.map((x) => `<li>${inline(x)}</li>`).join('')}</${ordered ? 'ol' : 'ul'}>`);
        continue;
      }
      const h = l.match(/^#{1,4}\s+(.*)$/);
      out.push(h ? `<p><b>${inline(h[1])}</b></p>` : `<p>${inline(l)}</p>`);
    }
    return out.join('');
  }
  stamp(d: string) { return new Date(d).toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' }); }
  dur(r: { startedAt: string; endedAt: string | null }) {
    if (!r.endedAt) return '';
    const m = Math.max(1, Math.round((new Date(r.endedAt).getTime() - new Date(r.startedAt).getTime()) / 60000));
    return m >= 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m} min`;
  }
  mmss(ms: number) { const t = Math.floor(ms / 1000); return `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`; }
  initials(n: string) { return String(n || '?').split(/\s+/).filter(Boolean).slice(0, 2).map((x) => x[0]).join('').toUpperCase(); }
  color(n: string) { let h = 0; for (const c of String(n)) h = (h * 31 + c.charCodeAt(0)) % 360; return `hsl(${h} 55% 46%)`; }
  statusLabel(s: string) { return s === 'RECORDING' ? 'Taking notes' : s === 'PROCESSING' ? 'Writing summary' : s === 'FAILED' ? 'Summary failed' : 'Ready'; }
  copyText(txt: string, label = 'Copied') {
    navigator.clipboard?.writeText(txt).then(() => this.toast.success(label), () => this.toast.error('Could not copy.'));
  }
  copyFullNote(n: NoteDetail) {
    const parts = [
      `${n.title}`,
      `${this.stamp(n.startedAt)}${this.dur(n) ? ' · ' + this.dur(n) : ''}`,
    ];
    if (n.summary?.summary) parts.push('', 'Summary', n.summary.summary);
    if (n.summary?.decisions?.length) parts.push('', 'Decisions', ...n.summary.decisions.map((d) => `• ${d}`));
    if (n.summary?.actions?.length) parts.push('', 'Action items', ...n.summary.actions.map((a) => `• ${a.text}${a.owner ? ' — ' + a.owner : ''}${a.due ? ' (' + a.due + ')' : ''}`));
    if (n.summary?.questions?.length) parts.push('', 'Open questions', ...n.summary.questions.map((x) => `• ${x}`));
    this.copyText(parts.join('\n'), 'Meeting notes copied');
  }
  copyAllDecisions(list: string[]) {
    this.copyText(list.map((d, i) => `${i + 1}. ${d}`).join('\n'), 'Decisions copied');
  }
  copyAnswerText(raw: string) {
    const plain = raw.replace(/\*\*(.+?)\*\*/g, '$1').replace(/`([^`]+)`/g, '$1');
    this.copyText(plain, 'Answer copied');
  }
  audioLeft(n: NoteDetail) { const d = 30 - Math.floor((Date.now() - new Date(n.startedAt).getTime()) / 86_400_000); return Math.max(0, d); }
  trackId = (_: number, r: { id: number }) => r.id;
}
