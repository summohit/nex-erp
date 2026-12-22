import { Component, ElementRef, Input, OnDestroy, OnInit, ViewChild, computed, effect, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { HotToastService } from '@ngneat/hot-toast';
import {
  LucideNotebookPen, LucideSearch, LucideSparkles, LucideSendHorizontal, LucideChevronLeft, LucideListChecks, LucideCheck, LucideCircleHelp,
  LucideUsers, LucideClock, LucideX, LucideShare, LucideAudioLines, LucideTriangleAlert, LucideClipboardList,
} from '@lucide/angular';
import { MeetingNotesService, NoteRow, NoteDetail, NoteAction } from '../../../services/meeting-notes.service';
import { TeamChatCallsService } from '../../../services/team-chat-calls.service';
import { TeamChatService, TcPerson } from '../../../services/team-chat.service';
import { ProjectsService } from '../../../services/projects';

/**
 * MIRA notes tab on the Meet page (22 Dec 2026): list of meeting notes I can see; one meeting's summary, decisions,
 * open questions, action items (one tap → Create Task form), audio (30 days), transcript, and "Ask MIRA".
 */
@Component({
  selector: 'app-meet-notes',
  standalone: true,
  imports: [CommonModule, FormsModule, LucideNotebookPen, LucideSearch, LucideSparkles, LucideSendHorizontal, LucideChevronLeft, LucideListChecks, LucideCheck,
    LucideCircleHelp, LucideUsers, LucideClock, LucideX, LucideShare, LucideAudioLines, LucideTriangleAlert, LucideClipboardList],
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
  shown = computed(() => {
    const q = this.q().trim().toLowerCase();
    return q ? this.rows().filter((r) => `${r.title} ${r.hostName} ${r.summary?.summary || ''}`.toLowerCase().includes(q)) : this.rows();
  });

  note = signal<NoteDetail | null>(null);
  noteLoading = signal(false);
  lineQ = signal('');
  lines = computed(() => {
    const n = this.note(); if (!n) return [];
    const q = this.lineQ().trim().toLowerCase();
    return q ? n.lines.filter((l) => `${l.speakerName} ${l.text}`.toLowerCase().includes(q)) : n.lines;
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
    if (!quiet) { this.noteLoading.set(true); this.dropAudio(); this.lineQ.set(''); this.answer.set(null); }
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
  audioLeft(n: NoteDetail) { const d = 30 - Math.floor((Date.now() - new Date(n.startedAt).getTime()) / 86_400_000); return Math.max(0, d); }
  trackId = (_: number, r: { id: number }) => r.id;
}
