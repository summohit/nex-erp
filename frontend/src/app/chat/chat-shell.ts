import { Component, computed, DestroyRef, ElementRef, inject, OnDestroy, OnInit, signal, ViewChild } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import {
  LucideAtSign, LucideBell, LucideCheck, LucideCheckCheck, LucideChevronDown, LucideDownload, LucideEllipsis,
  LucideFileText, LucideFiles, LucideFilter, LucideImage, LucideLayoutGrid, LucideMessageCircle, LucidePaperclip,
  LucidePencil, LucidePhone, LucidePin, LucideReply, LucideSearch, LucideSendHorizontal, LucideShieldCheck,
  LucideSmile, LucideSquarePen, LucideTrash2, LucideType, LucideUserPlus, LucideUsers, LucideUsersRound,
  LucideVideo, LucideX, LucideBellOff, LucideChevronLeft, LucideChevronRight, LucideLink, LucideLogOut,
  LucidePanelRight, LucidePinOff, LucidePlus, LucideEye,
} from '@lucide/angular';
import { AuthService } from '../services/auth.service';
import { NotificationsService } from '../services/notifications.service';
import { TcConversation, TcMessage, TcPerson, TeamChatService } from '../services/team-chat.service';
import { CHAT_ICON, CHAT_TAB_ICON } from './chat-icon';

const MAX_FILE_MB = 50;
const COLORS: [string, string][] = [
  ['#dbe9fb', '#0b5cc0'], ['#fde7d2', '#8a4a0b'], ['#e6e0fa', '#4b2fb0'], ['#e3f4ea', '#0b6b3a'],
  ['#fbe3ea', '#8a1f45'], ['#e0f2f1', '#00695c'], ['#fff3c4', '#7a5b00'],
];

/** What the template draws for a person. */
export interface ViewPerson { id: number; name: string; initials: string; designation: string; presence: 'online' | 'offline'; color: [string, string]; avatarUrl: string | null }

/**
 * MIRA Chat (19 Dec 2026): Teams-style chat, its own app in its own browser
 * tab like Document Vault. Rules: active employees only, anyone can create
 * groups, Super Admin reads every chat and can delete any message, files up
 * to 50 MB, kept forever, calls in phase 2.
 */
@Component({
  selector: 'app-chat-shell',
  standalone: true,
  imports: [
    CommonModule, FormsModule,
    LucideAtSign, LucideBell, LucideCheck, LucideCheckCheck, LucideChevronDown, LucideDownload, LucideEllipsis,
    LucideFileText, LucideFiles, LucideFilter, LucideImage, LucideLayoutGrid, LucideMessageCircle, LucidePaperclip,
    LucidePencil, LucidePhone, LucidePin, LucideReply, LucideSearch, LucideSendHorizontal, LucideShieldCheck,
    LucideSmile, LucideSquarePen, LucideTrash2, LucideType, LucideUserPlus, LucideUsers, LucideUsersRound,
    LucideVideo, LucideX, LucideBellOff, LucideChevronLeft, LucideChevronRight, LucideLink, LucideLogOut,
    LucidePanelRight, LucidePinOff, LucidePlus, LucideEye,
  ],
  templateUrl: './chat-shell.html',
  styleUrl: './chat-shell.css',
})
export class ChatShellComponent implements OnInit, OnDestroy {
  private auth = inject(AuthService);
  private router = inject(Router);
  private route = inject(ActivatedRoute);
  private api = inject(TeamChatService);
  private live = inject(NotificationsService);
  private destroyRef = inject(DestroyRef);

  readonly chatIcon = CHAT_ICON;
  readonly history = window.history;
  private savedIcons: [HTMLLinkElement, string][] = [];

  @ViewChild('msgList') msgList?: ElementRef<HTMLDivElement>;
  @ViewChild('fileInput') fileInput?: ElementRef<HTMLInputElement>;

  user = this.auth.currentUser;
  meId = computed(() => Number(this.user()?.id || 0));
  isSuper = computed(() => ['SUPERADMIN', 'SUPER_ADMIN'].includes(String(this.user()?.role || '').toUpperCase()));
  myInitials = computed(() => {
    const e = this.user()?.employee;
    return this.initials(`${e?.firstName || ''} ${e?.lastName || ''}`.trim() || this.user()?.email || 'Me');
  });

  conversations = signal<TcConversation[]>([]);
  messages = signal<TcMessage[]>([]);
  hasMore = signal(false);
  loading = signal(true);
  loadingMsgs = signal(false);
  sending = signal(false);
  allPeople = signal<TcPerson[]>([]);
  onlineIds = signal<Set<number>>(new Set());
  typing = signal<Map<number, { userId: number; until: number }>>(new Map());

  currentId = signal<number | null>(null);
  filter = signal<'all' | 'unread' | 'groups'>('all');
  orgView = signal(false); // Super Admin: every chat in the company
  search = signal('');
  tab = signal<'chat' | 'files' | 'photos'>('chat');
  showSide = signal(true);
  draft = '';
  replyTo = signal<TcMessage | null>(null);
  editing = signal<TcMessage | null>(null);
  error = signal('');
  toast = signal('');

  // New chat / group / add people modal
  modalOpen = signal(false);
  modalMode = signal<'chat' | 'group' | 'add'>('chat');
  modalGroup = computed(() => this.modalMode() !== 'chat');
  groupName = '';
  pickSearch = signal('');
  picked = signal<Set<number>>(new Set());
  modalError = signal('');

  showAllPeople = signal(false);
  renaming = signal(false);
  renameText = '';

  current = computed(() => this.conversations().find(c => c.id === this.currentId()) || null);
  totalUnread = computed(() => this.conversations().reduce((s, c) => s + (c.member ? c.unread : 0), 0));
  filtered = computed(() => {
    const q = this.search().trim().toLowerCase();
    return this.conversations().filter(c =>
      (this.filter() === 'all' || (this.filter() === 'unread' && c.unread > 0) || (this.filter() === 'groups' && c.isGroup)) &&
      (!q || this.title(c).toLowerCase().includes(q) || c.members.some(m => m.name.toLowerCase().includes(q))));
  });
  pinned = computed(() => this.filtered().filter(c => c.pinned));
  recent = computed(() => this.filtered().filter(c => !c.pinned));
  members = computed(() => (this.current()?.members || []).map(m => this.view(m)));
  sharedFiles = computed(() => this.messages().filter(m => m.attachment && !m.deletedBy));
  pickable = computed(() => {
    const q = this.pickSearch().trim().toLowerCase();
    const inChat = new Set(this.modalMode() === 'add' ? (this.current()?.members || []).map(m => m.userId) : []);
    return this.allPeople().filter(p => p.userId !== this.meId() && !inChat.has(p.userId) && (!q || p.name.toLowerCase().includes(q)));
  });
  typingName = computed(() => {
    const t = this.typing().get(this.currentId() || 0);
    return t && t.until > Date.now() ? this.person(t.userId).name : '';
  });
  lastMine = computed(() => [...this.messages()].reverse().find(m => this.isMe(m) && !m.deletedBy)?.id ?? 0);

  private typingSentAt = 0;
  private typingTimer?: any;

  ngOnInit() {
    document.title = 'MIRA Chat';
    this.savedIcons = Array.from(document.querySelectorAll<HTMLLinkElement>('link[rel~="icon"]')).map(l => [l, l.href] as [HTMLLinkElement, string]);
    this.savedIcons.forEach(([l]) => { l.href = CHAT_TAB_ICON; l.type = 'image/png'; });
    if (!this.user()) this.auth.getMe().subscribe({ error: () => this.router.navigate(['/login'], { queryParams: { returnUrl: '/chat' } }) });

    this.api.people().subscribe({ next: p => { this.allPeople.set(p); this.onlineIds.set(new Set(p.filter(x => x.online).map(x => x.userId))); } });
    const wanted = Number(this.route.snapshot.queryParamMap.get('c')) || null;
    this.loadList(wanted);

    this.live.teamChat.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(e => this.onLive(e));
    this.typingTimer = setInterval(() => this.typing.set(new Map(this.typing())), 2000);
  }

  ngOnDestroy() {
    this.savedIcons.forEach(([l, href]) => { l.href = href; l.type = 'image/png'; });
    clearInterval(this.typingTimer);
  }

  // ── loading ──────────────────────────────────────────────────────────

  private loadList(openId: number | null = null) {
    this.api.list(this.orgView()).subscribe({
      next: list => {
        this.conversations.set(list);
        this.loading.set(false);
        const keep = this.currentId() && list.find(c => c.id === this.currentId()) ? this.currentId() : null;
        const target = openId && list.find(c => c.id === openId) ? openId : keep ?? list[0]?.id ?? null;
        if (target && target !== this.currentId()) this.open(list.find(c => c.id === target)!);
        if (!target) { this.currentId.set(null); this.messages.set([]); }
      },
      error: () => { this.loading.set(false); this.flash('Could not load chats. Refresh to try again.'); },
    });
  }

  private refreshConv(id: number) {
    this.api.one(id).subscribe({
      next: c => {
        const list = this.conversations();
        const next = list.some(x => x.id === id) ? list.map(x => (x.id === id ? c : x)) : [c, ...list];
        this.conversations.set(next.sort((a, b) => +new Date(b.lastMessageAt) - +new Date(a.lastMessageAt)));
      },
      error: () => this.conversations.set(this.conversations().filter(x => x.id !== id)),
    });
  }

  open(c: TcConversation) {
    this.currentId.set(c.id);
    this.tab.set('chat');
    this.replyTo.set(null);
    this.editing.set(null);
    this.renaming.set(false);
    this.messages.set([]);
    this.loadingMsgs.set(true);
    this.router.navigate([], { queryParams: { c: c.id }, replaceUrl: true });
    this.api.messages(c.id).subscribe({
      next: r => { this.messages.set(r.messages); this.hasMore.set(r.hasMore); this.loadingMsgs.set(false); this.markRead(); this.scrollDown(); },
      error: () => { this.loadingMsgs.set(false); this.flash('Could not load messages.'); },
    });
  }

  loadOlder() {
    const c = this.current(); const first = this.messages()[0];
    if (!c || !first) return;
    const el = this.msgList?.nativeElement; const h = el?.scrollHeight || 0;
    this.api.messages(c.id, first.id).subscribe(r => {
      this.messages.set([...r.messages, ...this.messages()]);
      this.hasMore.set(r.hasMore);
      setTimeout(() => { if (el) el.scrollTop = el.scrollHeight - h; });
    });
  }

  private markRead() {
    const c = this.current(); const last = this.messages()[this.messages().length - 1];
    if (!c || !c.member || !last) return;
    if (c.unread) this.conversations.set(this.conversations().map(x => (x.id === c.id ? { ...x, unread: 0 } : x)));
    this.api.read(c.id, last.id).subscribe({ error: () => {} });
  }

  // ── live events ──────────────────────────────────────────────────────

  private onLive(e: any) {
    const cur = this.currentId();
    switch (e.kind) {
      case 'presence': {
        const s = new Set(this.onlineIds()); e.online ? s.add(e.userId) : s.delete(e.userId); this.onlineIds.set(s); break;
      }
      case 'typing': {
        const m = new Map(this.typing()); m.set(e.conversationId, { userId: e.userId, until: Date.now() + 4000 }); this.typing.set(m); break;
      }
      case 'message':
        this.clearTyping(e.conversationId);
        if (e.conversationId === cur) this.fetchNew();
        this.refreshConv(e.conversationId);
        break;
      case 'message-updated':
        if (e.conversationId === cur) this.fetchNew(e.messageId);
        this.refreshConv(e.conversationId);
        break;
      case 'read':
        this.conversations.set(this.conversations().map(c => c.id !== e.conversationId ? c : {
          ...c, members: c.members.map(m => (m.userId === e.userId ? { ...m, lastReadMessageId: e.messageId } : m)),
        }));
        break;
      case 'conversation':
        this.refreshConv(e.conversationId);
        break;
    }
  }

  private clearTyping(convId: number) { const m = new Map(this.typing()); m.delete(convId); this.typing.set(m); }

  /** Newest page again, merged in; keeps the view in place and marks read. */
  private fetchNew(changedId?: number) {
    const c = this.current(); if (!c) return;
    const el = this.msgList?.nativeElement;
    const atBottom = !el || el.scrollHeight - el.scrollTop - el.clientHeight < 80;
    this.api.messages(c.id).subscribe(r => {
      const map = new Map(this.messages().map(m => [m.id, m]));
      for (const m of r.messages) map.set(m.id, m);
      this.messages.set([...map.values()].sort((a, b) => a.id - b.id));
      if (!changedId) { this.markRead(); if (atBottom) this.scrollDown(); }
    });
  }

  // ── people ───────────────────────────────────────────────────────────

  initials(n: string) { return n.split(/\s+/).filter(Boolean).map(p => p[0]).join('').slice(0, 2).toUpperCase() || '?'; }
  private colorFor(id: number): [string, string] { return COLORS[Math.abs(id) % COLORS.length]; }
  private view(p: TcPerson): ViewPerson {
    return {
      id: p.userId, name: p.userId === this.meId() ? `${p.name} (you)` : p.name, initials: this.initials(p.name),
      designation: p.designation, presence: this.onlineIds().has(p.userId) || p.userId === this.meId() ? 'online' : 'offline',
      color: this.colorFor(p.userId), avatarUrl: p.avatarUrl,
    };
  }
  person(id: number): ViewPerson {
    const p = this.current()?.members.find(m => m.userId === id) || this.allPeople().find(m => m.userId === id);
    return p ? this.view(p) : { id, name: 'Former employee', initials: '?', designation: '', presence: 'offline', color: ['#eeeeee', '#777777'], avatarUrl: null };
  }
  other(c: TcConversation): ViewPerson {
    const o = c.members.find(m => m.userId !== this.meId()) || c.members[0];
    return o ? this.view(o) : this.person(0);
  }
  title(c: TcConversation) {
    if (c.isGroup) return c.name || 'Group';
    if (!c.member) return c.members.map(m => m.name).join(' and '); // Super Admin reading someone else's 1:1
    return this.other(c).name;
  }
  trackMsg = (_: number, m: TcMessage) => m.id;
  isMe(m: TcMessage) { return m.senderId === this.meId(); }

  // ── formatting ───────────────────────────────────────────────────────

  lastPreview(c: TcConversation): string {
    const t = this.typing().get(c.id);
    if (t && t.until > Date.now()) return 'typing…';
    const m = c.lastMessage;
    if (!m) return c.isGroup ? 'Group created' : 'Say hello';
    if (m.deleted) return 'Message deleted';
    const who = m.senderId === this.meId() ? 'You: ' : (c.isGroup ? (c.members.find(x => x.userId === m.senderId)?.name.split(' ')[0] || '') + ': ' : '');
    return who + (m.text || m.attachmentName || '');
  }
  timeLabel(iso: string): string {
    const d = new Date(iso), now = new Date();
    const days = Math.floor((new Date(now.toDateString()).getTime() - new Date(d.toDateString()).getTime()) / 86400000);
    if (days === 0) return d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    if (days === 1) return 'Yesterday';
    if (days < 7) return d.toLocaleDateString([], { weekday: 'short' });
    return d.toLocaleDateString([], { day: '2-digit', month: 'short' });
  }
  clock(iso: string) { return new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }); }
  dayLabel(iso: string) {
    const t = this.timeLabel(iso);
    return /\d:\d/.test(t) ? 'Today' : t === 'Yesterday' ? t : new Date(iso).toLocaleDateString([], { weekday: 'long', day: '2-digit', month: 'short' });
  }
  newDay(i: number) { const ms = this.messages(); return i === 0 || new Date(ms[i].at).toDateString() !== new Date(ms[i - 1].at).toDateString(); }
  continued(i: number) {
    const ms = this.messages();
    if (i === 0 || this.newDay(i)) return false;
    return ms[i].senderId === ms[i - 1].senderId && +new Date(ms[i].at) - +new Date(ms[i - 1].at) < 5 * 60000;
  }
  sizeMb(b?: number) { return Math.max(0.1, Math.round(((b || 0) / 1048576) * 10) / 10); }
  isImage(m: TcMessage) { return !!m.attachment && String(m.attachment.type || '').startsWith('image/'); }
  /** Seen when every other member has read up to it. */
  seen(m: TcMessage) {
    const others = (this.current()?.members || []).filter(x => x.userId !== this.meId());
    return others.length > 0 && others.every(x => (x.lastReadMessageId ?? 0) >= m.id);
  }

  /** Text with @mentions highlighted and links clickable (escaped first — message text is user input). */
  html(text = ''): string {
    const esc = (s: string) => s.replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]!));
    let out = esc(text).replace(/@Everyone\b/g, '<span class="mention">@Everyone</span>');
    const names = (this.current()?.members || []).map(m => esc(m.name)).filter(Boolean).sort((a, b) => b.length - a.length);
    for (const n of names) out = out.split('@' + n).join(`<span class="mention">@${n}</span>`);
    return out.replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1" target="_blank" rel="noopener">$1</a>');
  }
  emojiOnly(text = '') { return /^(\p{Extended_Pictographic}|\s|\u200d|\ufe0f)+$/u.test(text) && text.trim().length <= 12; }

  // ── sending ──────────────────────────────────────────────────────────

  send() {
    const c = this.current(); const text = this.draft.trim();
    if (!c || !text || this.sending()) return;
    const ed = this.editing();
    if (ed) {
      this.api.edit(ed.id, text).subscribe({ next: m => this.upsert(m), error: e => this.fail(e) });
      this.editing.set(null); this.draft = ''; return;
    }
    this.sending.set(true);
    this.api.send(c.id, text, this.replyTo()?.id).subscribe({
      next: m => { this.sending.set(false); this.draft = ''; this.replyTo.set(null); this.upsert(m); this.scrollDown(); },
      error: e => { this.sending.set(false); this.fail(e); },
    });
  }

  onKey(e: KeyboardEvent) {
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); this.send(); return; }
    if (e.key === 'Escape') { this.editing.set(null); this.replyTo.set(null); return; }
    const c = this.current();
    if (c?.member && Date.now() - this.typingSentAt > 3000) { this.typingSentAt = Date.now(); this.api.typing(c.id).subscribe({ error: () => {} }); }
  }

  pickFile() { this.fileInput?.nativeElement.click(); }
  onFile(e: Event) {
    const input = e.target as HTMLInputElement; const f = input.files?.[0]; input.value = '';
    const c = this.current();
    if (!f || !c) return;
    const mb = f.size / 1048576;
    if (mb > MAX_FILE_MB) { this.error.set(`${f.name} is ${mb.toFixed(1)} MB. Files can be up to ${MAX_FILE_MB} MB.`); return; }
    this.error.set('');
    this.sending.set(true);
    this.toast.set(`Uploading ${f.name}…`);
    this.api.send(c.id, this.draft.trim(), this.replyTo()?.id, f).subscribe({
      next: m => { this.sending.set(false); this.draft = ''; this.replyTo.set(null); this.upsert(m); this.scrollDown(); this.toast.set(''); },
      error: err => { this.sending.set(false); this.fail(err); },
    });
  }

  insertMention() { this.draft = (this.draft ? this.draft + ' ' : '') + '@'; }
  reply(m: TcMessage) { this.editing.set(null); this.replyTo.set(m); }
  startEdit(m: TcMessage) { this.replyTo.set(null); this.editing.set(m); this.draft = m.text || ''; }

  canDelete(m: TcMessage) { return !m.deletedBy && (this.isSuper() || this.isMe(m)); }
  remove(m: TcMessage) {
    if (!confirm('Delete this message for everyone?')) return;
    this.api.remove(m.id).subscribe({ next: x => this.upsert(x), error: e => this.fail(e) });
  }
  react(m: TcMessage, emoji = '👍') { this.api.react(m.id, emoji).subscribe({ next: x => this.upsert(x), error: e => this.fail(e) }); }

  private upsert(m: TcMessage) {
    const list = this.messages();
    this.messages.set(list.some(x => x.id === m.id) ? list.map(x => (x.id === m.id ? m : x)) : [...list, m]);
    const c = this.current();
    if (c) this.refreshConv(c.id);
  }

  // ── chat options ─────────────────────────────────────────────────────

  toggleOrgView() { this.orgView.set(!this.orgView()); this.loadList(); }

  toggleMute() {
    const c = this.current(); if (!c) return;
    this.api.settings(c.id, { muted: !c.muted }).subscribe({ next: x => { this.replaceConv(x); this.flash(x.muted ? 'Chat muted' : 'Notifications on'); }, error: e => this.fail(e) });
  }
  togglePin(c: TcConversation | null = this.current()) {
    if (!c?.member) return;
    this.api.settings(c.id, { pinned: !c.pinned }).subscribe({ next: x => this.replaceConv(x), error: e => this.fail(e) });
  }
  copyLink() { navigator.clipboard?.writeText(`${location.origin}/chat?c=${this.currentId()}`); this.flash('Link copied'); }
  leave() {
    const c = this.current(); if (!c || !confirm(`Leave ${this.title(c)}?`)) return;
    this.api.leave(c.id).subscribe({
      next: () => { this.flash(`You left ${this.title(c)}`); this.conversations.set(this.conversations().filter(x => x.id !== c.id)); this.currentId.set(null); this.loadList(); },
      error: e => this.fail(e),
    });
  }
  startRename() { this.renameText = this.current()?.name || ''; this.renaming.set(true); }
  saveRename() {
    const c = this.current(); const n = this.renameText.trim();
    this.renaming.set(false);
    if (!c || !n || n === c.name) return;
    this.api.rename(c.id, n).subscribe({ next: x => this.replaceConv(x), error: e => this.fail(e) });
  }
  private replaceConv(x: TcConversation) { this.conversations.set(this.conversations().map(c => (c.id === x.id ? x : c))); }

  // ── new chat / group / add people ───────────────────────────────────

  openModal(mode: 'chat' | 'group' | 'add') {
    this.modalMode.set(mode);
    this.groupName = '';
    this.pickSearch.set('');
    this.picked.set(new Set());
    this.modalError.set('');
    this.modalOpen.set(true);
  }
  togglePick(id: number) {
    const s = new Set(this.picked());
    if (this.modalMode() === 'chat') { s.clear(); s.add(id); } else if (s.has(id)) s.delete(id); else s.add(id);
    this.picked.set(s);
  }
  startChat() {
    const ids = [...this.picked()];
    const mode = this.modalMode();
    if (!ids.length) { this.modalError.set('Pick at least one person.'); return; }
    if (mode === 'group' && !this.groupName.trim()) { this.modalError.set('Enter a group name.'); return; }
    this.modalError.set('');
    const req = mode === 'add'
      ? this.api.addMembers(this.currentId()!, ids)
      : this.api.create({ userIds: ids, isGroup: mode === 'group', name: this.groupName.trim() || undefined });
    req.subscribe({
      next: c => {
        this.modalOpen.set(false);
        const exists = this.conversations().some(x => x.id === c.id);
        this.conversations.set(exists ? this.conversations().map(x => (x.id === c.id ? c : x)) : [c, ...this.conversations()]);
        if (mode !== 'add') this.open(c);
      },
      error: e => this.modalError.set(e?.error?.message || 'Could not do that. Try again.'),
    });
  }

  backToMira() { window.location.href = '/'; }

  private fail(e: any) { this.flash(e?.error?.message || 'Something went wrong. Try again.'); }
  private flash(t: string) { this.toast.set(t); setTimeout(() => { if (this.toast() === t) this.toast.set(''); }, 2600); }
  private scrollDown() { setTimeout(() => { const el = this.msgList?.nativeElement; if (el) el.scrollTop = el.scrollHeight; }); }
}
