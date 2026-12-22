import { Component, Directive, ElementRef, HostListener, Input, ViewChild, OnChanges, OnDestroy, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Track } from 'livekit-client';
import {
  LucideMic, LucideMicOff, LucideVideo, LucideVideoOff, LucidePhone, LucidePhoneOff, LucideMonitorUp,
  LucideMinimize2, LucideMaximize2, LucideHand, LucideSettings, LucideUsers, LucideX, LucidePictureInPicture2, LucideSparkles, LucideVolume2, LucideMessageSquare, LucideSmilePlus, LucidePaperclip, LucideSendHorizontal, LucideDownload, LucideFile, LucideUserPlus, LucideSearch, LucideCheck, LucideSmile, LucideEllipsis, LucideArrowUp, LucideMaximize, LucideMinimize, LucideLink, LucideUserX, LucideMail, LucideShare, LucideChevronDown, LucideNotebookPen, LucideCaptions, LucideCaptionsOff,
} from '@lucide/angular';
import { TeamChatService, TcPerson } from '../../../services/team-chat.service';
import { TeamChatCallsService, fmt, CALL_EMOJIS, CallChatMsg } from '../../../services/team-chat-calls.service';

/** Shows a LiveKit video track in a <video> element and detaches it when it goes away. */
@Directive({ selector: 'video[lkTrack]', standalone: true })
export class LkTrackDirective implements OnChanges, OnDestroy {
  @Input() lkTrack: Track | null = null;
  private el = inject(ElementRef<HTMLVideoElement>);
  private cur: Track | null = null;
  ngOnChanges() {
    if (this.cur === this.lkTrack) return;
    this.cur?.detach(this.el.nativeElement);
    this.cur = this.lkTrack;
    this.cur?.attach(this.el.nativeElement);
  }
  ngOnDestroy() { this.cur?.detach(this.el.nativeElement); }
}

/** MIRA Chat call window (21 Dec 2026): ring card, calling screen, in-call grid, minimised pill. Lives in every tab. */
@Component({
  selector: 'app-call-window',
  standalone: true,
  imports: [CommonModule, LkTrackDirective, LucideMic, LucideMicOff, LucideVideo, LucideVideoOff, LucidePhone, LucidePhoneOff, LucideMonitorUp, LucideMinimize2, LucideMaximize2, LucideHand, LucideSettings, LucideUsers, LucideX, LucidePictureInPicture2, LucideSparkles, LucideVolume2, LucideMessageSquare, LucideSmilePlus, LucidePaperclip, LucideSendHorizontal, LucideDownload, LucideFile, LucideUserPlus, LucideSearch, LucideCheck, LucideSmile, LucideEllipsis, LucideArrowUp, LucideMaximize, LucideMinimize, LucideLink, LucideUserX, LucideMail, LucideShare, LucideChevronDown, LucideNotebookPen, LucideCaptions, LucideCaptionsOff, FormsModule],
  templateUrl: './call-window.html',
  styleUrl: './call-window.css',
})
export class CallWindowComponent {
  calls = inject(TeamChatCallsService);
  fmt = fmt;
  /** Screen share fills the stage; otherwise the remote person does, with me in a corner. */
  stage = computed(() => {
    const t = this.calls.tiles();
    const share = t.find((x) => x.screen);
    if (share) return { kind: 'screen' as const, tile: share };
    const remote = t.filter((x) => !x.local);
    return { kind: 'people' as const, tile: remote[0] || null };
  });
  meTile = computed(() => this.calls.tiles().find((t) => t.local) || null);
  remotes = computed(() => this.calls.tiles().filter((t) => !t.local));
  /** Group calls (or more than two people): a grid instead of one big person. */
  /** People being rung right now: shown as "Calling…" tiles in the grid, like Meet/Teams. */
  ringTiles = computed(() => (this.calls.call()?.participants || []).filter((p: any) => p.state === 'RINGING'));
  grid = computed(() => !!this.calls.call()?.isGroup || this.calls.tiles().length + this.ringTiles().length > 2);
  /** Grid columns for 1..25 people. */
  cols = computed(() => { const n = this.calls.tiles().length + this.ringTiles().length; return n <= 1 ? 1 : n <= 4 ? 2 : n <= 9 ? 3 : n <= 16 ? 4 : 5; });
  showPeople = signal(false);
  peopleQ = signal('');
  lobbyOpen = signal(true);
  inOpen = signal(true);
  shownTiles = computed(() => { const q = this.peopleQ().trim().toLowerCase(); return this.calls.tiles().filter((t) => !q || t.name.toLowerCase().includes(q)); });
  /** "Organiser" for the meeting host, "Guest" for people from outside, else nothing special. */
  roleOf(t: { userId: number; id: string }) {
    const m = this.calls.meeting();
    if (m && t.userId === m.hostId) return 'Organiser';
    if (/^guest-/.test(t.id) || !t.userId) return 'Guest';
    return m ? 'Attendee' : 'In the call';
  }
  /** The guest who just knocked, while still waiting. */
  knockGuest = computed(() => { const n = this.calls.knockName(); return n ? this.calls.lobby().find((g) => g.name === n) || null : null; });
  hands = computed(() => this.calls.tiles().filter((t) => t.hand).length);
  bars = [1, 2, 3];
  trackTile = (_: number, t: { id: string }) => t.id;
  trackPop = (_: number, h: { key: number }) => h.key;
  trackRing = (_: number, p: { userId: number }) => p.userId;
  // ── add people (21 Dec 2026, like Teams) ──
  private chatApi = inject(TeamChatService);
  addOpen = signal(false);
  moreOpen = signal(false);
  // Full screen (21 Dec 2026): the call window fills the screen; Esc or the button exits.
  @ViewChild('win') winEl?: ElementRef<HTMLElement>;
  isFull = signal(false);
  @HostListener('document:fullscreenchange') onFs() { this.isFull.set(!!document.fullscreenElement); }
  toggleFull() {
    if (document.fullscreenElement) { document.exitFullscreen().catch(() => {}); return; }
    this.winEl?.nativeElement.requestFullscreen?.().catch(() => {});
  }
  people = signal<TcPerson[]>([]);
  addQ = signal('');
  picked = signal<number[]>([]);
  /** userIds on the call or being rung. */
  onCallIds = computed(() => new Set((this.calls.call()?.participants || []).filter((p) => p.state === 'JOINED' || p.state === 'RINGING').map((p) => p.userId)));
  ringing = computed(() => (this.calls.call()?.participants || []).filter((p) => p.state === 'RINGING').map((p: any) => p.name || this.people().find((x) => x.userId === p.userId)?.name || 'Someone'));
  addList = computed(() => {
    const q = this.addQ().trim().toLowerCase(), on = this.onCallIds();
    return this.people().filter((p) => !on.has(p.userId) && (!q || (p.name + ' ' + (p.designation || '')).toLowerCase().includes(q))).slice(0, 60);
  });
  togglePeoplePanel() {
    const next = !this.showPeople();
    if (next) {
      this.addOpen.set(false);
      if (this.calls.chatOpen()) this.calls.toggleChat();
    }
    this.showPeople.set(next);
  }
  toggleChatPanel() {
    const next = !this.calls.chatOpen();
    if (next) {
      this.showPeople.set(false);
      this.addOpen.set(false);
    }
    this.calls.toggleChat();
  }
  openAdd() {
    const next = !this.addOpen();
    if (next) {
      this.showPeople.set(false);
      if (this.calls.chatOpen()) this.calls.toggleChat();
    }
    this.addOpen.set(next); this.picked.set([]); this.addQ.set(''); this.guestEmails.set([]); this.emailDraft.set('');
    if (this.addOpen() && !this.people().length) this.chatApi.people().subscribe({ next: (r) => this.people.set(r || []), error: () => {} });
  }
  togglePick(id: number) { const p = this.picked(); this.picked.set(p.includes(id) ? p.filter((x) => x !== id) : [...p, id]); }
  ringPicked() {
    if (this.calls.meeting()) { this.calls.addToMeeting(this.picked(), this.guestEmails()); this.guestEmails.set([]); }
    else this.calls.invite(this.picked());
    this.picked.set([]); this.addOpen.set(false);
  }
  // Guests by email, for meetings (22 Dec 2026)
  guestEmails = signal<string[]>([]);
  emailDraft = signal('');
  emailOk = (e: string) => /^[^\s@<>"']{1,64}@[^\s@<>"']{1,190}\.[a-z]{2,}$/i.test(e.trim());
  addEmail() {
    const parts = this.emailDraft().split(/[\s,;]+/).map((x) => x.trim().toLowerCase()).filter(Boolean);
    const good = parts.filter(this.emailOk), cur = this.guestEmails();
    if (good.length) this.guestEmails.set([...cur, ...good.filter((x) => !cur.includes(x))].slice(0, 50));
    this.emailDraft.set(parts.filter((x) => !this.emailOk(x)).join(' '));
  }
  dropEmail(e: string) { this.guestEmails.set(this.guestEmails().filter((x) => x !== e)); }
  addCount() { return this.picked().length + (this.calls.meeting() ? this.guestEmails().length : 0); }
  avatarOf(p: TcPerson) { return p.avatarUrl; }

  // ── in-call chat ──
  emojis = CALL_EMOJIS;
  draft = signal('');
  emojiOpen = signal(false);
  chatEmoji = signal(false);
  trackMsg = (_: number, m: CallChatMsg) => m.id;
  send() { const t = this.draft(); if (!t.trim()) return; this.calls.sendChat(t); this.draft.set(''); }
  pickFile(ev: Event) { const i = ev.target as HTMLInputElement; const f = i.files?.[0]; if (f) this.calls.sendFile(f); i.value = ''; }
  reactWith(e: string) { this.calls.react(e); this.emojiOpen.set(false); }
  openChatFromBubble() {
    if (this.calls.minimised()) this.calls.minimised.set(false);
    if (!this.calls.chatOpen()) this.toggleChatPanel();
  }
  /** Splits text into plain parts and links (rendered as text nodes, never HTML). */
  parts(t: string) {
    const out: { t: string; url?: string }[] = [];
    const re = /\bhttps?:\/\/[^\s<>"']+/gi; let last = 0, m: RegExpExecArray | null;
    while ((m = re.exec(t))) { if (m.index > last) out.push({ t: t.slice(last, m.index) }); out.push({ t: m[0], url: m[0] }); last = m.index + m[0].length; }
    if (last < t.length) out.push({ t: t.slice(last) });
    return out;
  }
  size(b: number) { return b >= 1048576 ? (b / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(b / 1024)) + ' KB'; }
  time(at: number) { return new Date(at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }); }
  isImg(m: CallChatMsg) { return !!m.file?.url && /^image\/(png|jpe?g|gif|webp)$/i.test(m.file.mime); }
  qualityLabel(q: number) { return q === 3 ? 'Excellent connection' : q === 2 ? 'Good connection' : q === 1 ? 'Poor connection' : 'Connection unknown'; }

  /** Picture-in-picture: keeps the main video on top when you switch tabs or apps. */
  async pip() {
    const v = document.querySelector<HTMLVideoElement>('.cw-win video.cw-pip-src') || document.querySelector<HTMLVideoElement>('.cw-win video');
    try {
      if ((document as any).pictureInPictureElement) await (document as any).exitPictureInPicture();
      else if (v) await (v as any).requestPictureInPicture();
      else this.calls['toast'].show('Picture-in-picture needs someone\'s video on screen.');
    } catch { this.calls['toast'].show('Picture-in-picture is not available in this browser.'); }
  }
  pipOk = 'pictureInPictureEnabled' in document && (document as any).pictureInPictureEnabled;
  initials(n?: string | null) { return String(n || '?').split(/\s+/).filter(Boolean).slice(0, 2).map((x) => x[0]).join('').toUpperCase(); }
  title() { const c = this.calls.call(); return c?.isGroup ? (c.groupName || 'Group call') : (this.calls.peer()?.name || 'Call'); }
  isVideo() { return this.calls.call()?.kind === 'VIDEO'; }
}
