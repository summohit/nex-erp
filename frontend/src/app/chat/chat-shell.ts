import { Component, computed, ElementRef, inject, OnDestroy, OnInit, signal, ViewChild } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import {
  LucideAtSign, LucideBell, LucideCheck, LucideCheckCheck, LucideChevronDown, LucideDownload, LucideEllipsis,
  LucideFileText, LucideFiles, LucideFilter, LucideImage, LucideLayoutGrid, LucideMessageCircle, LucidePaperclip,
  LucidePencil, LucidePhone, LucidePin, LucideReply, LucideSearch, LucideSendHorizontal, LucideShieldCheck,
  LucideSmile, LucideSquarePen, LucideTrash2, LucideType, LucideUserPlus, LucideUsers, LucideUsersRound,
  LucideVideo, LucideX, LucideBellOff, LucideChevronLeft, LucideChevronRight, LucideLink, LucideLogOut,
  LucidePanelRight, LucidePinOff, LucidePlus,
} from '@lucide/angular';
import { AuthService } from '../services/auth.service';
import { CHAT_ICON } from './chat-icon';
import { CONVERSATIONS, ChatConversation, ChatMessage, ChatPerson, ME_ID, PEOPLE } from './chat-mock-data';

const MAX_FILE_MB = 50;

/**
 * Chat (19 Dec 2026): Teams-style chat, its own app in its own browser tab
 * like Document Vault. Frontend-first: runs on dummy data until the API exists.
 * Decisions: active employees only, anyone can create groups, Super Admin
 * reads every chat and can delete any message, files up to 50 MB, kept
 * forever, calls in phase 2.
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
    LucidePanelRight, LucidePinOff, LucidePlus,
  ],
  templateUrl: './chat-shell.html',
  styleUrl: './chat-shell.css',
})
export class ChatShellComponent implements OnInit, OnDestroy {
  readonly chatIcon = CHAT_ICON;
  readonly history = window.history;
  private savedIcons: [HTMLLinkElement, string][] = [];
  private auth = inject(AuthService);
  private router = inject(Router);

  @ViewChild('msgList') msgList?: ElementRef<HTMLDivElement>;
  @ViewChild('fileInput') fileInput?: ElementRef<HTMLInputElement>;

  user = this.auth.currentUser;
  isSuper = computed(() => ['SUPERADMIN', 'SUPER_ADMIN'].includes(String(this.user()?.role || '').toUpperCase()));
  myInitials = computed(() => {
    const e = this.user()?.employee;
    const n = `${e?.firstName || ''} ${e?.lastName || ''}`.trim() || this.user()?.email || 'Me';
    return n.split(/\s+/).map((p: string) => p[0]).join('').slice(0, 2).toUpperCase();
  });

  people = PEOPLE;
  conversations = signal<ChatConversation[]>(structuredClone(CONVERSATIONS));
  currentId = signal<number>(1);
  filter = signal<'all' | 'unread' | 'groups'>('all');
  search = signal('');
  tab = signal<'chat' | 'files' | 'photos'>('chat');
  showSide = signal(true);
  draft = '';
  replyTo = signal<ChatMessage | null>(null);
  error = signal('');

  // New chat / group modal
  modalOpen = signal(false);
  modalGroup = signal(false);
  groupName = '';
  pickSearch = signal('');
  picked = signal<Set<number>>(new Set());

  current = computed(() => this.conversations().find(c => c.id === this.currentId())!);
  totalUnread = computed(() => this.conversations().reduce((s, c) => s + c.unread, 0));

  filtered = computed(() => {
    const q = this.search().trim().toLowerCase();
    return this.conversations().filter(c =>
      (this.filter() === 'all' || (this.filter() === 'unread' && c.unread > 0) || (this.filter() === 'groups' && c.isGroup)) &&
      (!q || c.name.toLowerCase().includes(q) || c.messages.some(m => (m.text || '').toLowerCase().includes(q))));
  });
  pinned = computed(() => this.filtered().filter(c => c.pinned));
  recent = computed(() => this.filtered().filter(c => !c.pinned));

  members = computed(() => this.current().memberIds.map(id => this.person(id)));
  sharedFiles = computed(() => this.current().messages.filter(m => m.attachment && !m.deletedBy));
  pickable = computed(() => {
    const q = this.pickSearch().trim().toLowerCase();
    return this.people.filter(p => p.id !== ME_ID && p.active && (!q || p.name.toLowerCase().includes(q)));
  });

  ngOnInit() {
    document.title = 'MIRA Chat';
    // Own tab icon, like Vault; MIRA's icons come back on leaving.
    this.savedIcons = Array.from(document.querySelectorAll<HTMLLinkElement>('link[rel~="icon"]')).map(l => [l, l.href] as [HTMLLinkElement, string]);
    this.savedIcons.forEach(([l]) => { l.href = CHAT_ICON; l.type = 'image/svg+xml'; });
    if (!this.user()) this.auth.getMe().subscribe({ error: () => this.router.navigate(['/login'], { queryParams: { returnUrl: '/chat' } }) });
    this.scrollDown();
  }

  ngOnDestroy() {
    this.savedIcons.forEach(([l, href]) => { l.href = href; l.type = 'image/png'; });
  }

  person(id: number): ChatPerson { return this.people.find(p => p.id === id) || this.people[0]; }
  other(c: ChatConversation): ChatPerson { return this.person(c.memberIds.find(id => id !== ME_ID) || ME_ID); }
  isMe(m: ChatMessage) { return m.senderId === ME_ID; }

  lastPreview(c: ChatConversation): string {
    if (c.typingId && c.typingId !== ME_ID) return 'typing…';
    const m = c.messages[c.messages.length - 1];
    if (!m) return '';
    if (m.deletedBy) return 'Message deleted';
    const who = c.isGroup && !this.isMe(m) ? this.person(m.senderId).name.split(' ')[0] + ': ' : (this.isMe(m) ? 'You: ' : '');
    return who + (m.text || m.attachment?.name || '');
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
  newDay(i: number): boolean {
    const ms = this.current().messages;
    return i === 0 || new Date(ms[i].at).toDateString() !== new Date(ms[i - 1].at).toDateString();
  }
  /** Same sender within 5 minutes: no avatar or name line again. */
  continued(i: number): boolean {
    const ms = this.current().messages;
    if (i === 0 || this.newDay(i)) return false;
    return ms[i].senderId === ms[i - 1].senderId && (new Date(ms[i].at).getTime() - new Date(ms[i - 1].at).getTime()) < 5 * 60000;
  }

  /** Text with @mentions highlighted (escaped first — message text is user input). */
  html(text = ''): string {
    const esc = text.replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]!));
    return esc.replace(/@(Everyone|[A-Z][a-z]+(?: [A-Za-z]+)?)/g, '<span class="mention">@$1</span>');
  }

  open(c: ChatConversation) {
    this.currentId.set(c.id);
    this.tab.set('chat');
    this.replyTo.set(null);
    this.patch(c.id, x => ({ ...x, unread: 0 }));
    this.scrollDown();
  }

  send() {
    const text = this.draft.trim();
    if (!text) return;
    this.push({ text, replyTo: this.replyRef() });
    this.draft = '';
  }

  onKey(e: KeyboardEvent) {
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); this.send(); }
  }

  pickFile() { this.fileInput?.nativeElement.click(); }
  onFile(e: Event) {
    const input = e.target as HTMLInputElement;
    const f = input.files?.[0];
    input.value = '';
    if (!f) return;
    const mb = f.size / 1048576;
    if (mb > MAX_FILE_MB) { this.error.set(`${f.name} is ${mb.toFixed(1)} MB. Files can be up to ${MAX_FILE_MB} MB.`); return; }
    this.error.set('');
    this.push({ attachment: { kind: f.type.startsWith('image/') ? 'image' : 'file', name: f.name, sizeMb: Math.round(mb * 10) / 10 }, replyTo: this.replyRef() });
  }

  insertMention() { this.draft = (this.draft ? this.draft + ' ' : '') + '@'; }

  reply(m: ChatMessage) { this.replyTo.set(m); }
  private replyRef() {
    const r = this.replyTo();
    this.replyTo.set(null);
    return r ? { name: this.person(r.senderId).name, text: (r.text || r.attachment?.name || '').slice(0, 60) } : undefined;
  }

  canDelete(m: ChatMessage) { return !m.deletedBy && (this.isSuper() || this.isMe(m)); }
  remove(m: ChatMessage) {
    if (!confirm('Delete this message for everyone?')) return;
    const by = this.isMe(m) ? 'SENDER' : 'SUPER_ADMIN';
    this.patchMsg(m.id, x => ({ ...x, deletedBy: by, text: undefined, attachment: undefined }));
  }

  react(m: ChatMessage) {
    this.patchMsg(m.id, x => {
      const r = [...(x.reactions || [])];
      const i = r.findIndex(a => a.emoji === '👍');
      if (i >= 0) r[i] = { ...r[i], count: r[i].count + 1 }; else r.push({ emoji: '👍', count: 1 });
      return { ...x, reactions: r };
    });
  }

  openModal(group: boolean) {
    this.modalGroup.set(group);
    this.groupName = '';
    this.pickSearch.set('');
    this.picked.set(new Set());
    this.error.set('');
    this.modalOpen.set(true);
  }
  togglePick(id: number) {
    const s = new Set(this.picked());
    if (!this.modalGroup()) s.clear();
    s.has(id) ? s.delete(id) : s.add(id);
    this.picked.set(s);
  }
  modalError = signal('');
  startChat() {
    const ids = [...this.picked()];
    if (!ids.length) { this.modalError.set('Pick at least one person.'); return; }
    if (this.modalGroup() && !this.groupName.trim()) { this.modalError.set('Enter a group name.'); return; }
    this.modalError.set('');
    if (!this.modalGroup()) {
      const existing = this.conversations().find(c => !c.isGroup && c.memberIds.includes(ids[0]));
      if (existing) { this.modalOpen.set(false); this.open(existing); return; }
    }
    const id = Math.max(...this.conversations().map(c => c.id)) + 1;
    const c: ChatConversation = {
      id, isGroup: this.modalGroup(), name: this.modalGroup() ? this.groupName.trim() : this.person(ids[0]).name,
      memberIds: [ME_ID, ...ids], ownerId: ME_ID, unread: 0, messages: [],
    };
    this.conversations.set([c, ...this.conversations()]);
    this.modalOpen.set(false);
    this.open(c);
  }

  // Options panel (Teams-style)
  showAllPeople = signal(false);
  renaming = signal(false);
  renameText = '';
  toast = signal('');
  private flash(t: string) { this.toast.set(t); setTimeout(() => this.toast.set(''), 2200); }
  toggleMute() {
    const c = this.current();
    this.patch(c.id, x => ({ ...x, muted: !x.muted }));
    this.flash(c.muted ? 'Notifications on' : 'Chat muted'); // c is the state before the change
  }
  copyLink() {
    navigator.clipboard?.writeText(`${location.origin}/chat?c=${this.currentId()}`);
    this.flash('Link copied');
  }
  leave() {
    const c = this.current();
    if (!confirm(`Leave ${c.name}?`)) return;
    const rest = this.conversations().filter(x => x.id !== c.id);
    this.conversations.set(rest);
    if (rest.length) this.open(rest[0]);
    this.flash(`You left ${c.name}`);
  }
  startRename() { this.renameText = this.current().name; this.renaming.set(true); }
  saveRename() {
    const n = this.renameText.trim();
    if (n) this.patch(this.currentId(), x => ({ ...x, name: n }));
    this.renaming.set(false);
  }
  togglePin(c = this.current()) { this.patch(c.id, x => ({ ...x, pinned: !x.pinned })); }

  /** A message of only emoji shows big, like Teams. */
  emojiOnly(text = '') { return /^(\p{Extended_Pictographic}|\s|\u200d|\ufe0f)+$/u.test(text) && text.trim().length <= 12; }

  backToMira() { window.location.href = '/'; }

  private push(part: Partial<ChatMessage>) {
    const c = this.current();
    const msg: ChatMessage = { id: Date.now(), senderId: ME_ID, at: new Date().toISOString(), status: 'sent', ...part };
    this.patch(c.id, x => ({ ...x, messages: [...x.messages, msg] }));
    this.scrollDown();
    // Dummy "read" after a moment, so the double tick can be seen.
    setTimeout(() => this.patchMsg(msg.id, x => ({ ...x, status: 'read' }), c.id), 1500);
  }
  private patch(id: number, fn: (c: ChatConversation) => ChatConversation) {
    this.conversations.set(this.conversations().map(c => (c.id === id ? fn(c) : c)));
  }
  private patchMsg(msgId: number, fn: (m: ChatMessage) => ChatMessage, convId = this.currentId()) {
    this.patch(convId, c => ({ ...c, messages: c.messages.map(m => (m.id === msgId ? fn(m) : m)) }));
  }
  private scrollDown() {
    setTimeout(() => { const el = this.msgList?.nativeElement; if (el) el.scrollTop = el.scrollHeight; });
  }
}
