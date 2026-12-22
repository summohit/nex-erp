import { ProjectsService } from '../services/projects';
import { finalize } from 'rxjs';
import type { CatchUp } from '../services/team-chat.service';
import { MeetComponent } from './meet/meet';
import { MeetingsService, Rsvp } from '../services/meetings.service';
import { ChangeDetectorRef, Component, DoCheck, computed, effect, DestroyRef, ElementRef, inject, OnDestroy, OnInit, signal, ViewChild } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { HttpEventType } from '@angular/common/http';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { DomSanitizer, SafeResourceUrl } from '@angular/platform-browser';
import {
  LucideAtSign, LucideUser, LucideSettings, LucidePalette, LucideCircleDot, LucideInfo, LucideListPlus, LucideCalendar, LucideKeyboard, LucidePanelLeft, LucideList, LucideMonitor, LucideChartColumn, LucideArrowLeft, LucideRotateCcw, LucideExternalLink, LucideVolume2, LucideVolumeX, LucideBell, LucideCheck, LucideCheckCheck, LucideChevronDown, LucideDownload, LucideEllipsis,
  LucideFileText, LucideFiles, LucideFilter, LucideImage, LucideLayoutGrid, LucideMessageCircle, LucidePaperclip,
  LucidePencil, LucidePhone, LucidePin, LucideReply, LucideSearch, LucideSendHorizontal, LucideShieldCheck,
  LucideSmile, LucideSquarePen, LucideTrash2, LucideType, LucideUserPlus, LucideUsers, LucideUsersRound,
  LucideLock, LucideSparkles, LucideWandSparkles, LucideRefreshCw, LucideHeartHandshake, LucideScissors, LucideSpellCheck, LucideLanguages, LucideSun, LucideMoon, LucideCircleHelp, LucideVideo, LucideX, LucideBellOff, LucideChevronLeft, LucideChevronRight, LucideLink, LucideLogOut,
  LucidePanelRight, LucidePinOff, LucidePlus, LucideEye,
  LucideMic, LucideSquare, LucideArchive, LucideArchiveRestore, LucideMailOpen, LucideMegaphone, LucideCircleCheck,
  LucideBuilding2, LucideMapPin, LucideMail, LucideIdCard, LucideBriefcase, LucideCopy,
  LucidePhoneIncoming, LucidePhoneOutgoing, LucidePhoneMissed, LucidePhoneOff,
  LucideBookmark, LucideAlarmClock, LucideCalendarClock, LucideCalendarDays,
} from '@lucide/angular';
import { AuthService } from '../services/auth.service';
import { NotificationsService } from '../services/notifications.service';
import { Reminder, RRepeat, RemindersService } from '../services/reminders.service';
import { TeamChatCallsService, LiveCall, CallHistoryRow, fmt as fmtCall } from '../services/team-chat-calls.service';
import { PushNotificationsService } from '../services/push-notifications.service';
import { ChatSettings, DEFAULT_CHAT_SETTINGS, fileLabel, TcActivity, TcAdminStats, TcConversation, TcFile, TcGlobalHit, TcHit, TcInfo, TcLink, TcMessage, TcPerson, TcPin, TcProfile, TcScheduled, TcStatus, TeamChatService } from '../services/team-chat.service';
import { CHAT_ICON, CHAT_TAB_ICON } from './chat-icon';
import { DatePreset, DatePresetFilterComponent, DateRange } from '../shared/components/date-preset-filter/date-preset-filter';

const MAX_FILE_MB = 50;
/** Emoji picker (19 Dec 2026): a fixed set, grouped like Teams. */
export const EMOJI_GROUPS: { name: string; list: string[] }[] = [
  { name: 'Smileys', list: ['😀','😃','😄','😁','😆','😅','🤣','😂','🙂','😉','😊','😇','🥰','😍','🤩','😘','😋','😛','😜','🤪','🤗','🤭','🤔','🤐','😐','😑','😶','😏','😒','🙄','😬','😌','😔','😪','😴','😷','🤒','🤕','🥵','🥶','😵','🤯','🥳','😎','🤓','🧐','😕','😟','🙁','😮','😯','😲','😳','🥺','😦','😧','😨','😰','😥','😢','😭','😱','😖','😣','😞','😓','😩','😫','😤','😡','😠','🤬'] },
  { name: 'Gestures', list: ['👍','👎','👌','✌️','🤞','🤟','🤘','🤙','👈','👉','👆','👇','☝️','✋','🤚','🖐️','🖖','👋','🤝','🙏','👏','🙌','👐','💪','✍️','🫡','🫶'] },
  { name: 'Hearts', list: ['❤️','🧡','💛','💚','💙','💜','🖤','🤍','💔','❣️','💕','💞','💓','💗','💖','💘','💝'] },
  { name: 'Work', list: ['✅','❌','⚠️','❓','❗','💯','🔥','⭐','🎉','🎊','🚀','💡','📌','📎','📅','⏰','📞','💻','📊','📈','📝','📁','🔒','☕','🍵','🍕','🎂','🏆'] },
];
/** Reactions shown on hover; the + opens the full picker. */
export const QUICK_REACTIONS = ['👍', '❤️', '😂', '😮', '😢', '🙏'];
const COLORS: [string, string][] = [
  ['#dbe9fb', '#0b5cc0'], ['#fde7d2', '#8a4a0b'], ['#e6e0fa', '#4b2fb0'], ['#e3f4ea', '#0b6b3a'],
  ['#fbe3ea', '#8a1f45'], ['#e0f2f1', '#00695c'], ['#fff3c4', '#7a5b00'],
];

/** What the template draws for a person. */
export interface Pending {
  tempId: number; conversationId: number; text: string; replyToId?: number;
  file?: File; fileName?: string; fileSize?: number; preview?: string | null;
  progress: number; status: 'sending' | 'failed';
}
let tempSeq = 0;

export type Presence = 'online' | 'busy' | 'dnd' | 'away' | 'offline';
export const STATUS_OPTIONS: { key: string; label: string; cls: Presence }[] = [
  { key: 'AVAILABLE', label: 'Available', cls: 'online' },
  { key: 'BUSY', label: 'Busy', cls: 'busy' },
  { key: 'DND', label: 'Do not disturb', cls: 'dnd' },
  { key: 'BRB', label: 'Be right back', cls: 'away' },
  { key: 'AWAY', label: 'Appear away', cls: 'away' },
  { key: 'OFFLINE', label: 'Appear offline', cls: 'offline' },
];
export interface ViewPerson { id: number; name: string; initials: string; designation: string; presence: Presence; statusMessage: string | null; color: [string, string]; avatarUrl: string | null; owner: boolean }

/**
 * MIRA Chat (19 Dec 2026): Teams-style chat, its own app in its own browser
 * tab like Document Vault. Rules: active employees only, anyone can create
 * groups, Super Admin reads every chat and can delete any message, files up
 * to 50 MB, kept forever, calls in phase 2.
 */
@Component({
  selector: 'app-chat-shell',
  standalone: true,
  host: { '[class.dark]': 'isDark()', '(document:keydown.escape)': 'onDocEsc()', '(document:keydown)': 'onDocKey($event)' },
  imports: [
MeetComponent,     CommonModule, FormsModule, DatePresetFilterComponent,
    LucideAtSign, LucideUser, LucideSettings, LucidePalette, LucideCircleDot, LucideInfo, LucideListPlus, LucideCalendar, LucideKeyboard, LucidePanelLeft, LucideList, LucideMonitor, LucideChartColumn, LucideArrowLeft, LucideRotateCcw, LucideExternalLink, LucideVolume2, LucideVolumeX, LucideBell, LucideCheck, LucideCheckCheck, LucideChevronDown, LucideDownload, LucideEllipsis,
    LucideFileText, LucideFiles, LucideFilter, LucideImage, LucideLayoutGrid, LucideMessageCircle, LucidePaperclip,
    LucidePencil, LucidePhone, LucidePin, LucideReply, LucideSearch, LucideSendHorizontal, LucideShieldCheck,
    LucideSmile, LucideSquarePen, LucideTrash2, LucideType, LucideUserPlus, LucideUsers, LucideUsersRound,
    LucideLock, LucideSparkles, LucideWandSparkles, LucideRefreshCw, LucideHeartHandshake, LucideScissors, LucideSpellCheck, LucideLanguages, LucideSun, LucideMoon, LucideCircleHelp, LucideVideo, LucideX, LucideBellOff, LucideChevronLeft, LucideChevronRight, LucideLink, LucideLogOut,
    LucidePanelRight, LucidePinOff, LucidePlus, LucideEye,
    LucideMic, LucideSquare, LucideArchive, LucideArchiveRestore, LucideMailOpen, LucideMegaphone, LucideCircleCheck,
    LucideBuilding2, LucideMapPin, LucideMail, LucideIdCard, LucideBriefcase, LucideCopy,
    LucidePhoneIncoming, LucidePhoneOutgoing, LucidePhoneMissed, LucidePhoneOff,
    LucideBookmark, LucideAlarmClock, LucideCalendarClock, LucideCalendarDays,
  ],
  templateUrl: './chat-shell.html',
  styleUrl: './chat-shell.css',
})
export class ChatShellComponent implements OnInit, OnDestroy, DoCheck {
  private auth = inject(AuthService);
  private sanitizer = inject(DomSanitizer);
  private reminders = inject(RemindersService);
  /** Due today + overdue, for the Reminders rail button. */
  remCount = computed(() => this.reminders.count());
  private router = inject(Router);
  private route = inject(ActivatedRoute);
  private api = inject(TeamChatService);
  private projectsApi = inject(ProjectsService);
  private live = inject(NotificationsService);
  private destroyRef = inject(DestroyRef);

  readonly chatIcon = CHAT_ICON;
  readonly history = window.history;
  private savedIcons: [HTMLLinkElement, string][] = [];

  @ViewChild('msgList') msgList?: ElementRef<HTMLDivElement>;
  @ViewChild('fileInput') fileInput?: ElementRef<HTMLInputElement>;
  @ViewChild('box') box?: ElementRef<HTMLTextAreaElement>;

  readonly emojiGroups = EMOJI_GROUPS;
  readonly quickReactions = QUICK_REACTIONS;
  /** 'compose' = picker for the message box; a number = picker reacting to that message. */
  emojiFor = signal<'compose' | number | null>(null);
  mentionQuery = signal<string | null>(null);
  mentionIndex = signal(0);
  dragging = signal(false);
  mentionList = computed(() => {
    const q = this.mentionQuery(); const c = this.current();
    if (q === null || !c) return [];
    const ql = q.toLowerCase();
    const ppl = c.members.filter(m => m.userId !== this.meId() && m.name.toLowerCase().includes(ql)).slice(0, 6)
      .map(m => ({ key: String(m.userId), name: m.name, sub: m.designation, person: m as TcPerson | null }));
    const all = c.isGroup && 'everyone'.includes(ql) ? [{ key: 'all', name: 'Everyone', sub: 'Notify everyone in this chat', person: null }] : [];
    return [...all, ...ppl];
  });

  user = this.auth.currentUser;
  meId = computed(() => Number(this.user()?.id || 0));
  isSuper = computed(() => ['SUPERADMIN', 'SUPER_ADMIN'].includes(String(this.user()?.role || '').toUpperCase()));
  myInitials = computed(() => {
    const e = this.user()?.employee;
    return this.initials(`${e?.firstName || ''} ${e?.lastName || ''}`.trim() || this.user()?.email || 'Me');
  });

  myAvatar = computed(() => this.allPeople().find(p => p.userId === this.meId())?.avatarUrl || null);
  /** Chats that just got a message: the row flashes blue for a few seconds. */
  fresh = signal<Set<number>>(new Set());
  /** Messages on their way: shown at once with a clock and upload progress, like WhatsApp. */
  pending = signal<Pending[]>([]);
  /** WhatsApp-style preview before sending: picked files wait here with a caption box. */
  staged = signal<{
    file: File;
    kind: 'image' | 'pdf' | 'video' | 'audio' | 'text' | 'doc';
    url: string | null;
    safeUrl?: SafeResourceUrl | null;
    textPreview?: string | null;
    ext: string;
  }[]>([]);
  stagedIndex = signal(0);
  caption = '';
  /** Full-screen photo viewer. */
  viewer = signal<{ url: string; name: string; senderId: number; at: string } | null>(null);
  /**
   * WhatsApp-style albums: back-to-back photos (or files) from one person within 3 minutes
   * show as one grid (or one stacked card). Key = index of the first message; value = the group.
   */
  albums = computed(() => {
    const ms = this.messages(); const map = new Map<number, TcMessage[]>(); const inside = new Set<number>();
    const kindOf = (m: TcMessage) => (m.deletedBy || !m.attachment || m.kind === 'SYSTEM' || this.isAudio(m) ? null : this.isImage(m) ? 'img' : 'file');
    for (let i = 0; i < ms.length; i++) {
      const k = kindOf(ms[i]); if (!k) continue;
      const g = [ms[i]]; let j = i + 1;
      while (j < ms.length && kindOf(ms[j]) === k && ms[j].senderId === ms[i].senderId && !ms[j].text && !ms[j].replyTo &&
        +new Date(ms[j].at) - +new Date(ms[j - 1].at) < 3 * 60000) { g.push(ms[j]); j++; }
      if (g.length > 1) { map.set(i, g); for (let x = i + 1; x < j; x++) inside.add(x); i = j - 1; }
    }
    return { map, inside };
  });
  tabDatePreset = signal<DatePreset>('ALL');
  tabDateRange = signal<DateRange>(null);
  private inTabDateRange(iso: string): boolean {
    const r = this.tabDateRange();
    if (!r) return true;
    const t = new Date(iso).getTime();
    return t >= r.from.getTime() && t <= r.to.getTime();
  }
  resetTabDateFilter() {
    this.tabDatePreset.set('ALL');
    this.tabDateRange.set(null);
  }
  sharedPhotos = computed(() => this.messages().filter(m => !m.deletedBy && this.isImage(m)).reverse());
  filteredPhotos = computed(() => this.sharedPhotos().filter(m => this.inTabDateRange(m.at)));
  sharedDocs = computed(() => this.messages().filter(m => !m.deletedBy && m.attachment && !this.isImage(m)).reverse());
  filteredDocs = computed(() => this.sharedDocs().filter(m => this.inTabDateRange(m.at)));
  chatImages = computed(() => this.messages().filter(m => !m.deletedBy && this.isImage(m)));
  /** "N unread messages" line: the first message I hadn't read when I opened the chat. */
  unreadFrom = signal<number | null>(null);
  unreadCount = signal(0);
  /** New messages that arrived while I was scrolled up: the round ↓ button with a count. */
  newBelow = signal(0);
  firstNewId = signal<number | null>(null);
  atBottom = signal(true);
  /** Small card at the bottom-left: "Mohit reacted 👍 to your photo". Click opens that message. */
  notice = signal<{ conversationId: number; messageId: number; userId: number; text: string } | null>(null);
  private noticeTimer?: any;
  pendingHere = computed(() => this.pending().filter(p => p.conversationId === this.currentId()));

  conversations = signal<TcConversation[]>([]);
  messages = signal<TcMessage[]>([]);
  hasMore = signal(false);
  loading = signal(true);
  /** Full-page splash while chat first loads; fades out, shown at least 700 ms so it doesn't flicker. */
  booting = signal(true);
  bootFade = signal(false);
  private bootStart = Date.now();
  private bootFx = effect(() => {
    if (this.loading() || !this.booting() || this.bootFade()) return;
    setTimeout(() => { this.bootFade.set(true); setTimeout(() => this.booting.set(false), 350); }, Math.max(0, 700 - (Date.now() - this.bootStart)));
  });
  loadingMsgs = signal(false);
  sending = signal(false);
  allPeople = signal<TcPerson[]>([]);
  onlineIds = signal<Set<number>>(new Set());
  /** Who is on a call or in a meeting now (22 Dec 2026): shown as "On a call", like Teams. */
  inCallMap = signal<Record<number, 'call' | 'meeting'>>({});
  typing = signal<Map<number, { userId: number; until: number }>>(new Map());

  currentId = signal<number | null>(null);
  filter = signal<'all' | 'unread' | 'groups' | 'unmuted' | 'archived'>('all');
  searchOpen = signal(false);
  searchIndex = signal(0);
  collapsed = signal<Set<string>>(new Set());
  orgView = signal(false); // Super Admin: every chat in the company
  search = signal('');
  tab = signal<'chat' | 'files' | 'photos' | 'links' | 'reminders'>('chat');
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

  // Inline new chat, Teams style (19 Dec 2026): "New message" row + To: field.
  composing = signal(false);
  toQuery = signal('');
  toPicked = signal<TcPerson[]>([]);
  toOpen = signal(false);
  toIndex = signal(0);
  newGroupName = '';
  newGroupPhoto = signal<{ file: File; url: string } | null>(null);
  @ViewChild('newPhotoInput') newPhotoInput?: ElementRef<HTMLInputElement>;
  /** Profile card (modal) and the delete-group warning. */
  profileCard = signal<TcProfile | null>(null);
  mobileDetail = signal(false);
  profileLoading = signal(false);
  confirmDelete = signal(false);
  /** Group photo upload in progress: preview with a spinner on top. */
  photoUploading = signal<string | null>(null);
  toMatches = computed(() => {
    const q = this.toQuery().trim().toLowerCase();
    const taken = new Set(this.toPicked().map(p => p.userId));
    return this.allPeople().filter(p => p.userId !== this.meId() && !taken.has(p.userId) &&
      (!q || p.name.toLowerCase().includes(q) || (p.designation || '').toLowerCase().includes(q))).slice(0, 8);
  });

  showAllPeople = signal(false);
  renaming = signal(false);
  renameText = '';

  current = computed(() => this.conversations().find(c => c.id === this.currentId()) || null);
  totalUnread = computed(() => this.conversations().reduce((s, c) => s + (c.member ? c.unread : 0), 0));
  filtered = computed(() => this.conversations().filter(c =>
    this.filter() === 'archived' ? !!c.archived : !c.archived && (
    this.filter() === 'all' || (this.filter() === 'unread' && (c.unread > 0 || !!c.markedUnread)) ||
    (this.filter() === 'groups' && c.isGroup) || (this.filter() === 'unmuted' && !c.muted))));
  archivedCount = computed(() => this.conversations().filter(c => c.archived).length);
  /** Chats with unread messages (shown on the Unread chip). */
  unreadChats = computed(() => this.conversations().filter(c => c.member && !c.archived && (c.unread > 0 || (c as any).markedUnread)).length);
  /** Announcement groups: only owners (and Super Admin) can write. */
  canSend = computed(() => { const c = this.current(); return !this.orgView() && !!c?.member && (!c.isGroup || !c.onlyOwnersSend || this.amOwner() || this.isSuper()); });
  canAdd = computed(() => { const c = this.current(); return !!c?.member && c.isGroup && (!c.onlyOwnersAdd || this.amOwner() || this.isSuper()); });

  /** Top search (19 Dec 2026): people from our org (active employees) and group chats. */
  searchPeople = computed(() => {
    const q = this.search().trim().toLowerCase();
    if (!q) return [];
    return this.allPeople().filter(p => p.userId !== this.meId() &&
      (p.name.toLowerCase().includes(q) || (p.designation || '').toLowerCase().includes(q))).slice(0, 8);
  });
  searchGroups = computed(() => {
    const q = this.search().trim().toLowerCase();
    if (!q) return [];
    return this.conversations().filter(c => c.isGroup && (c.name || '').toLowerCase().includes(q)).slice(0, 5);
  });
  searchCount = computed(() => this.searchPeople().length + this.searchGroups().length);
  pinned = computed(() => this.filtered().filter(c => c.pinned));
  recent = computed(() => this.filtered().filter(c => !c.pinned));
  members = computed(() => (this.current()?.members || []).map(m => this.view(m)));
  sharedFiles = computed(() => this.messages().filter(m => m.attachment && !m.deletedBy));
  sharedLinks = computed(() => {
    const out: { url: string; host: string; msg: TcMessage }[] = [];
    const re = /https?:\/\/[^\s<>"')]+/gi;
    for (const m of [...this.messages()].reverse()) {
      if (m.deletedBy || !m.text || m.kind === 'SYSTEM' || m.kind === 'CALL') continue;
      const matches = m.text.match(re);
      if (!matches) continue;
      const seenInMsg = new Set<string>();
      for (const raw of matches) {
        const url = raw.replace(/[.,;:!?]+$/, '');
        if (!url || seenInMsg.has(url)) continue;
        seenInMsg.add(url);
        let host = url;
        try { host = new URL(url).hostname.replace(/^www\./, ''); } catch {}
        out.push({ url, host, msg: m });
      }
    }
    return out;
  });
  filteredLinks = computed(() => this.sharedLinks().filter(item => this.inTabDateRange(item.msg.at)));
  copyRawLink(url: string, e?: Event) {
    e?.stopPropagation();
    e?.preventDefault();
    navigator.clipboard?.writeText(url).then(() => this.flash('Link copied'), () => this.flash('Could not copy link'));
  }
  jumpToTabMsg(convId: number, msgId: number, e?: Event) {
    e?.stopPropagation();
    e?.preventDefault();
    this.tab.set('chat');
    this.resetTabDateFilter();
    this.jumpTo(convId, msgId);
  }
  pickable = computed(() => {
    const q = this.pickSearch().trim().toLowerCase();
    const inChat = new Set(this.modalMode() === 'add' ? (this.current()?.members || []).map(m => m.userId) : []);
    return this.allPeople().filter(p => p.userId !== this.meId() && !inChat.has(p.userId) && (!q || p.name.toLowerCase().includes(q)));
  });
  typingName = computed(() => {
    const t = this.typing().get(this.currentId() || 0);
    return t && t.until > Date.now() ? this.person(t.userId).name : '';
  });
  lastMine = computed(() => [...this.messages()].reverse().find(m => this.isMe(m) && !m.deletedBy && m.kind !== 'SYSTEM' && m.kind !== 'CALL')?.id ?? 0);

  // Activity and Files pages (rail), 19 Dec 2026
  page = signal<'chats' | 'activity' | 'files' | 'settings' | 'calls' | 'saved' | 'meet'>('chats');
  /** Meeting to show from a link (/chat?page=meet&meet=ID). */
  meetFocus = signal<number | null>(null);
  /** MIRA notes to open from a link (/chat?page=meet&notes=ID). */
  meetNotes = signal<number | null>(null);
  /** Which Meet section the rail opened: Meet → links, Calendar → calendar view. */
  meetTab = signal<'links' | 'calendar'>('links');
  // ── Everyday Messaging Power-Ups (21 Dec 2026): Quick Switcher, Saved Messages, Markdown, Drafts ──
  quickOpen = signal(false);
  quickQuery = signal('');
  quickIdx = signal(0);
  savedQuery = signal('');
  savedKind = signal<'all' | 'photo' | 'file' | 'text'>('all');
  savedMsgs = signal<{
    id: number; conversationId: number; chatTitle: string; senderId: number; senderName: string;
    text: string; at: string; savedAt: string;
    kind?: 'photo' | 'file' | 'audio' | 'text';
    photoUrl?: string | null; fileUrl?: string | null; fileName?: string | null;
  }[]>([]);
  private savedKey() { return `miraChatSaved:${this.meId() || 'me'}`; }
  private loadSaved() {
    try {
      const raw = localStorage.getItem(this.savedKey());
      this.savedMsgs.set(raw ? JSON.parse(raw) : []);
    } catch { this.savedMsgs.set([]); }
  }
  isSaved(id: number) { return this.savedMsgs().some(x => x.id === id); }
  toggleSave(m: TcMessage) {
    const cur = this.savedMsgs();
    const exists = cur.some(x => x.id === m.id);
    const c = this.current();
    const isImg = this.isImage(m);
    const isAud = this.isAudio(m);
    const kind: 'photo' | 'file' | 'audio' | 'text' = isImg ? 'photo' : isAud ? 'audio' : m.attachment ? 'file' : 'text';
    const next = exists
      ? cur.filter(x => x.id !== m.id)
      : [{
          id: m.id,
          conversationId: m.conversationId,
          chatTitle: c ? this.title(c) : this.convTitle(m.conversationId),
          senderId: m.senderId,
          senderName: m.senderId === this.meId() ? 'You' : this.person(m.senderId).name,
          text: m.text || '',
          at: m.at,
          savedAt: new Date().toISOString(),
          kind,
          photoUrl: isImg ? m.attachment!.url : null,
          fileUrl: m.attachment ? m.attachment.url : null,
          fileName: m.attachment ? m.attachment.name : null,
        }, ...cur].slice(0, 200);
    this.savedMsgs.set(next);
    try { localStorage.setItem(this.savedKey(), JSON.stringify(next)); } catch {}
    this.flash(exists ? 'Removed from saved' : 'Saved to bookmarks');
  }
  savedPhotoOf(s: { id: number; photoUrl?: string | null }): string | null {
    if (s.photoUrl) return s.photoUrl;
    const hit = this.messages().find(m => m.id === s.id);
    return hit && this.isImage(hit) ? hit.attachment!.url : null;
  }
  openSavedPhoto(s: { id: number; senderId: number; at: string; fileName?: string | null; photoUrl?: string | null }, e: Event) {
    const url = this.savedPhotoOf(s);
    if (!url) return;
    e.stopPropagation();
    this.viewer.set({ url, name: s.fileName || 'Photo', senderId: s.senderId, at: s.at });
  }
  unsaveById(id: number, e?: Event) {
    e?.stopPropagation();
    const next = this.savedMsgs().filter(x => x.id !== id);
    this.savedMsgs.set(next);
    try { localStorage.setItem(this.savedKey(), JSON.stringify(next)); } catch {}
    this.flash('Removed from saved');
  }
  savedShown = computed(() => {
    const q = this.savedQuery().trim().toLowerCase();
    const k = this.savedKind();
    return this.savedMsgs().filter(s => {
      const kind = s.kind || (s.photoUrl ? 'photo' : s.fileName ? 'file' : 'text');
      if (k !== 'all' && kind !== k) return false;
      if (!q) return true;
      return (s.text || '').toLowerCase().includes(q)
        || (s.fileName || '').toLowerCase().includes(q)
        || s.senderName.toLowerCase().includes(q)
        || s.chatTitle.toLowerCase().includes(q);
    });
  });
  savedSections = computed(() => this.byDay(this.savedShown(), s => s.savedAt));
  openQuickSwitcher() {
    this.quickOpen.set(true);
    this.quickQuery.set('');
    this.quickIdx.set(0);
    setTimeout(() => (document.querySelector('.qs-input') as HTMLInputElement | null)?.focus());
  }
  quickResults = computed(() => {
    const q = this.quickQuery().trim().toLowerCase();
    const out: { kind: 'conv' | 'person'; id: number; name: string; sub: string; unread?: number; isGroup?: boolean; userId?: number; conv?: TcConversation; person?: TcPerson }[] = [];
    const seenUsers = new Set<number>();
    for (const c of this.conversations()) {
      const name = this.title(c);
      if (q && !name.toLowerCase().includes(q)) continue;
      if (!c.isGroup) seenUsers.add(this.other(c).id);
      out.push({ kind: 'conv', id: c.id, name, sub: c.isGroup ? `${c.members.length} members` : (this.other(c).designation || 'Direct message'), unread: c.unread, isGroup: c.isGroup, userId: c.isGroup ? undefined : this.other(c).id, conv: c });
    }
    if (q) {
      for (const p of this.allPeople()) {
        if (p.userId === this.meId() || seenUsers.has(p.userId)) continue;
        if (p.name.toLowerCase().includes(q) || (p.designation || '').toLowerCase().includes(q)) {
          out.push({ kind: 'person', id: p.userId, name: p.name, sub: p.designation || 'Start new chat', userId: p.userId, person: p });
        }
      }
    }
    return out.slice(0, 12);
  });
  pickQuick(item: { kind: 'conv' | 'person'; conv?: TcConversation; person?: TcPerson }) {
    this.quickOpen.set(false);
    this.showPage('chats');
    if (item.kind === 'conv' && item.conv) this.open(item.conv);
    else if (item.person) this.chatWith(item.person.userId);
  }
  onQuickKey(e: KeyboardEvent) {
    const list = this.quickResults();
    if (e.key === 'ArrowDown') { e.preventDefault(); if (list.length) this.quickIdx.set((this.quickIdx() + 1) % list.length); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); if (list.length) this.quickIdx.set((this.quickIdx() - 1 + list.length) % list.length); }
    else if (e.key === 'Enter' && list[this.quickIdx()]) { e.preventDefault(); this.pickQuick(list[this.quickIdx()]); }
    else if (e.key === 'Escape') { e.preventDefault(); this.quickOpen.set(false); }
  }
  // ── Shift-Aware Smart Send & Active Reminder Indicators (21 Dec 2026) ──
  activeReminders = signal<Reminder[]>([]);
  dismissedShiftBanner = signal<Set<number>>(new Set());
  private loadMyReminders() {
    this.reminders.list().subscribe({
      next: (list) => this.activeReminders.set((list || []).filter(r => r.status === 'ACTIVE')),
      error: () => {},
    });
  }
  chatRemindersFor(convId: number): Reminder[] {
    const re = new RegExp(`[?&]c=${convId}(?:&|\\s|$)`);
    return this.activeReminders().filter(r => !!r.notes && re.test(r.notes));
  }
  msgReminder(msgId: number): Reminder | null {
    const re = new RegExp(`[?&]m=${msgId}(?:&|\\s|$)`);
    return this.activeReminders().find(r => !!r.notes && re.test(r.notes)) || null;
  }
  fmtRemWhen(iso: string): string {
    const d = new Date(iso);
    const h24 = this.st().timeFormat === '24';
    const t = d.toLocaleTimeString(h24 ? 'en-GB' : 'en-US', { hour: h24 ? '2-digit' : 'numeric', minute: '2-digit', hour12: !h24 });
    const now = new Date();
    const days = Math.round((new Date(d.toDateString()).getTime() - new Date(now.toDateString()).getTime()) / 86400000);
    if (days === 0) return `Today, ${t}`;
    if (days === 1) return `Tomorrow, ${t}`;
    return `${d.toLocaleDateString([], { day: 'numeric', month: 'short' })}, ${t}`;
  }
  shiftAwayFor(c: TcConversation): { state: 'ON_LEAVE' | 'CLOCKED_OUT'; label: string; name: string } | null {
    if (!c || c.isGroup || !c.member || this.dismissedShiftBanner().has(c.id)) return null;
    if (this.chatRemindersFor(c.id).length) return null;
    const o = this.other(c);
    const w = this.workMap().get(o.id);
    if (!w || (w.state !== 'ON_LEAVE' && w.state !== 'CLOCKED_OUT')) return null;
    return { state: w.state as 'ON_LEAVE' | 'CLOCKED_OUT', label: w.label, name: o.name };
  }
  dismissShiftBanner(convId: number) {
    const next = new Set(this.dismissedShiftBanner());
    next.add(convId);
    this.dismissedShiftBanner.set(next);
  }
  openChatRemind(c: TcConversation) {
    const draftText = this.draft.trim();
    let title: string;
    let workdaysOnly = false;
    if (c.isGroup) {
      title = draftText ? `${this.title(c)}: ${draftText.slice(0, 120)}` : `Follow up in ${this.title(c)}`;
    } else {
      const o = this.other(c);
      const st = this.workMap().get(o.id)?.state;
      const away = st === 'ON_LEAVE' || st === 'CLOCKED_OUT';
      workdaysOnly = away;
      title = draftText
        ? `Message ${o.name.split(' ')[0]}: ${draftText.slice(0, 120)}`
        : (away ? `Message ${o.name} when back on shift` : `Follow up with ${o.name}`);
    }
    this.initRemindModal({ kind: 'conv', conv: c, editId: null, title, repeat: 'NONE', workdaysOnly });
  }
  reminderMsgId(r: Reminder): number | null {
    const m = r.notes?.match(/[?&]m=(\d+)(?:&|\s|$)/);
    return m ? Number(m[1]) : null;
  }
  reminderRepeatLabel(r: Reminder): string {
    if (!r.repeat || r.repeat === 'NONE') return '';
    if (r.repeat === 'EVERY_N_DAYS') return `Every ${r.repeatEvery || 7} days`;
    const found = this.remindRepeats.find(o => o.key === r.repeat);
    return found ? found.label : '';
  }
  jumpToReminderMsg(convId: number, r: Reminder) {
    const mid = this.reminderMsgId(r);
    this.tab.set('chat');
    this.resetTabDateFilter();
    if (mid) this.jumpTo(convId, mid);
  }
  openEditReminder(r: Reminder) {
    const d = new Date(r.dueAt);
    const pad = (n: number) => String(n).padStart(2, '0');
    this.initRemindModal({
      kind: 'edit', editId: r.id, existing: r, title: r.title,
      repeat: r.repeat || 'NONE', repeatEvery: r.repeatEvery || 7,
      date: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`,
      time: `${pad(d.getHours())}:${pad(d.getMinutes())}`,
      workdaysOnly: r.workdaysOnly,
    });
  }
  cancelChatReminder(r: Reminder, e?: Event) {
    e?.stopPropagation();
    this.reminders.remove(r.id).subscribe({
      next: () => { this.activeReminders.set(this.activeReminders().filter(x => x.id !== r.id)); this.reminders.refreshCount(); this.flash('Reminder removed'); },
      error: (err) => this.fail(err),
    });
  }

  // ── Scheduled Send (Send Later, 21 Dec 2026) ─────────────────────────
  scheduledMsgs = signal<TcScheduled[]>([]);
  schedOpen = signal(false);
  schedModal = signal<{ conv: TcConversation; edit: TcScheduled | null } | null>(null);
  schedText = signal('');
  schedDate = signal('');
  schedTime = signal('09:00');
  schedPicked = signal('');
  schedSaving = signal(false);
  schedPresetItems = signal<{ key: string; label: string; sub: string; at: Date }[]>([]);

  private loadScheduled() {
    this.api.listScheduled().subscribe({
      next: list => this.scheduledMsgs.set(list || []),
      error: () => {},
    });
  }
  scheduledForConv(convId: number): TcScheduled[] {
    return this.scheduledMsgs().filter(s => s.conversationId === convId);
  }
  private buildTimePresets(): { key: string; label: string; sub: string; at: Date }[] {
    const now = new Date();
    const in1h = new Date(now.getTime() + 3600000);
    const in4h = new Date(now.getTime() + 4 * 3600000);
    const tom = new Date(now); tom.setDate(tom.getDate() + 1); tom.setHours(9, 0, 0, 0);
    const mon = new Date(now);
    const add = ((8 - mon.getDay()) % 7) || 7;
    mon.setDate(mon.getDate() + add); mon.setHours(9, 0, 0, 0);
    const h24 = this.st().timeFormat === '24';
    const fmtT = (d: Date) => d.toLocaleTimeString(h24 ? 'en-GB' : 'en-US', { hour: h24 ? '2-digit' : 'numeric', minute: '2-digit', hour12: !h24 });
    const fmtD = (d: Date) => d.toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' });
    return [
      { key: '1h', label: 'In 1 hour', sub: fmtT(in1h), at: in1h },
      { key: '4h', label: 'In 4 hours', sub: fmtT(in4h), at: in4h },
      { key: 'tom9', label: 'Tomorrow', sub: `${fmtD(tom)} · ${fmtT(tom)}`, at: tom },
      { key: 'mon9', label: 'Next Monday', sub: `${fmtD(mon)} · ${fmtT(mon)}`, at: mon },
    ];
  }
  openScheduleModal(c: TcConversation, edit: TcScheduled | null = null) {
    const presets = this.buildTimePresets();
    this.schedPresetItems.set(presets);
    const pad = (n: number) => String(n).padStart(2, '0');
    const setFromDate = (d: Date) => {
      this.schedDate.set(`${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`);
      this.schedTime.set(`${pad(d.getHours())}:${pad(d.getMinutes())}`);
    };
    this.schedText.set(edit ? edit.text : this.draft.trim());
    if (edit) {
      this.schedPicked.set('');
      setFromDate(new Date(edit.scheduledFor));
    } else {
      const def = presets.find(p => p.key === 'tom9') || presets[0];
      this.schedPicked.set(def.key);
      setFromDate(def.at);
    }
    this.schedModal.set({ conv: c, edit });
  }
  selectSchedPreset(p: { key: string; at: Date }) {
    const pad = (n: number) => String(n).padStart(2, '0');
    this.schedPicked.set(p.key);
    this.schedDate.set(`${p.at.getFullYear()}-${pad(p.at.getMonth() + 1)}-${pad(p.at.getDate())}`);
    this.schedTime.set(`${pad(p.at.getHours())}:${pad(p.at.getMinutes())}`);
  }
  saveScheduled() {
    const ctx = this.schedModal();
    if (!ctx || this.schedSaving()) return;
    const text = this.schedText().trim();
    if (!text) { this.flash('Type a message to schedule.'); return; }
    const due = new Date(`${this.schedDate()}T${this.schedTime() || '09:00'}:00`);
    if (isNaN(due.getTime()) || due.getTime() < Date.now() + 30_000) {
      this.flash('Pick a future date and time.');
      return;
    }
    this.schedSaving.set(true);
    if (ctx.edit) {
      this.api.updateScheduled(ctx.edit.id, { text, scheduledFor: due.toISOString() }).subscribe({
        next: updated => {
          this.schedSaving.set(false);
          this.schedModal.set(null);
          this.scheduledMsgs.set(this.scheduledMsgs().map(s => s.id === updated.id ? updated : s).sort((a, b) => +new Date(a.scheduledFor) - +new Date(b.scheduledFor)));
          this.flash(`Rescheduled for ${this.fmtRemWhen(updated.scheduledFor)}`);
        },
        error: err => { this.schedSaving.set(false); this.fail(err); },
      });
      return;
    }
    this.api.scheduleMessage(ctx.conv.id, {
      text,
      replyToId: this.replyTo()?.id,
      scheduledFor: due.toISOString(),
    }).subscribe({
      next: created => {
        this.schedSaving.set(false);
        this.schedModal.set(null);
        if (this.draft.trim() === text || !ctx.edit) {
          this.draft = '';
          this.saveDraft();
        }
        this.replyTo.set(null);
        this.scheduledMsgs.set([...this.scheduledMsgs(), created].sort((a, b) => +new Date(a.scheduledFor) - +new Date(b.scheduledFor)));
        this.flash(`Scheduled for ${this.fmtRemWhen(created.scheduledFor)}`);
      },
      error: err => { this.schedSaving.set(false); this.fail(err); },
    });
  }
  sendScheduledNow(s: TcScheduled, e?: Event) {
    e?.stopPropagation();
    this.api.sendScheduledNow(s.id).subscribe({
      next: () => {
        this.scheduledMsgs.set(this.scheduledMsgs().filter(x => x.id !== s.id));
        if (this.currentId() === s.conversationId) this.fetchNew();
        this.refreshConv(s.conversationId);
        this.flash('Scheduled message sent');
      },
      error: err => this.fail(err),
    });
  }
  cancelScheduled(s: TcScheduled, e?: Event) {
    e?.stopPropagation();
    this.api.cancelScheduled(s.id).subscribe({
      next: () => {
        this.scheduledMsgs.set(this.scheduledMsgs().filter(x => x.id !== s.id));
        this.flash('Scheduled message cancelled');
      },
      error: err => this.fail(err),
    });
  }

  // ── Workplace communication & privacy notice (one-time per user) ──
  showPolicyNotice = signal(false);
  private policyKey() { return `miraChatPolicyAck:${this.meId() || 'me'}`; }
  private checkPolicyNotice() {
    try {
      if (localStorage.getItem('miraChatPolicyAck') === '1' || localStorage.getItem(this.policyKey()) === '1') return;
      this.showPolicyNotice.set(true);
    } catch {}
  }
  ackPolicyNotice() {
    this.showPolicyNotice.set(false);
    try {
      localStorage.setItem('miraChatPolicyAck', '1');
      localStorage.setItem(this.policyKey(), '1');
    } catch {}
  }
  openPolicySettings() {
    this.ackPolicyNotice();
    this.openSettings('about');
  }

  // ── In-app PDF preview modal (21 Dec 2026) ──
  pdfViewer = signal<{ url: string; safeUrl: SafeResourceUrl; name: string; sender: string; at: string } | null>(null);
  isPdf(att?: { name?: string | null; type?: string | null; url?: string | null } | null): boolean {
    if (!att) return false;
    const t = String(att.type || '').toLowerCase();
    const n = String(att.name || att.url || '').toLowerCase();
    return t === 'application/pdf' || /\.pdf(\?|$)/i.test(n);
  }
  openPdf(url: string, name: string, sender: string, at: string, e?: Event) {
    e?.preventDefault();
    e?.stopPropagation();
    const safeUrl = this.sanitizer.bypassSecurityTrustResourceUrl(url);
    this.pdfViewer.set({ url, safeUrl, name, sender, at });
  }

  // ── Message / Chat → Reminder (21 Dec 2026) ──
  remindModal = signal<{ kind: 'msg' | 'conv' | 'edit'; msg?: TcMessage; conv?: TcConversation; editId: number | null; existing?: Reminder; workdaysOnly?: boolean } | null>(null);
  remindTitle = signal('');
  remindDate = signal('');
  remindTime = signal('09:00');
  remindRepeat = signal<RRepeat>('NONE');
  remindEvery = signal(7);
  remindPicked = signal<string>('tomorrow');
  remindPresetItems = signal<{ key: string; label: string; sub: string; due: Date }[]>([]);
  remindSaving = signal(false);
  readonly remindRepeats: { key: RRepeat; label: string }[] = [
    { key: 'NONE', label: 'Does not repeat' },
    { key: 'DAILY', label: 'Every day' },
    { key: 'WEEKDAYS', label: 'Every weekday (Mon–Fri)' },
    { key: 'WEEKLY', label: 'Every week' },
    { key: 'MONTHLY', label: 'Every month' },
    { key: 'YEARLY', label: 'Every year' },
    { key: 'EVERY_N_DAYS', label: 'Every N days' },
  ];

  /** Message → Task (22 Dec 2026): pick a project here, then the project page opens with its full Create Task form filled in. */
  taskFor = signal<TcMessage | null>(null);
  taskProjects = signal<{ id: number; name: string; code?: string }[] | null>(null);
  taskQuery = '';
  taskLastProject = computed(() => Number(localStorage.getItem('miraChatTaskProject:' + (this.current()?.id ?? '')) || 0));
  taskProjectList() {
    const q = this.taskQuery.trim().toLowerCase(), all = this.taskProjects() || [], last = this.taskLastProject();
    const list = q ? all.filter(p => `${p.name} ${p.code || ''}`.toLowerCase().includes(q)) : all;
    return [...list].sort((a, b) => (b.id === last ? 1 : 0) - (a.id === last ? 1 : 0));
  }
  openMakeTask(m: TcMessage) {
    this.taskFor.set(m); this.taskQuery = '';
    if (!this.taskProjects()) {
      this.projectsApi.getProjects().subscribe({
        next: (rows: any[]) => this.taskProjects.set((rows || []).filter(p => !p.archived && p.status !== 'ARCHIVED').map(p => ({ id: p.id, name: p.name, code: p.code }))),
        error: (e) => { this.taskProjects.set([]); this.fail(e); },
      });
    }
  }
  makeTaskIn(projectId: number) {
    const m = this.taskFor(), c = this.current();
    if (!m || !c) return;
    const plain = String(m.text || '').replace(/[*_~`#>]/g, '').trim();
    const first = plain.split('\n').find(l => l.trim()) || 'Task from chat';
    const who = this.isMe(m) ? 'me' : this.person(m.senderId).name;
    const link = `${location.origin}/chat?c=${c.id}&m=${m.id}`;
    const description = `${this.html(m.text || '')}<p><br></p><p><em>From MIRA Chat — ${who}, ${new Date(m.at).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}</em> · <a href="${link}" target="_blank">Open message</a></p>`;
    const key = 'miraChatTask:' + Date.now().toString(36);
    localStorage.setItem(key, JSON.stringify({ title: first.slice(0, 120), description, convId: c.id, msgId: m.id }));
    localStorage.setItem('miraChatTaskProject:' + c.id, String(projectId));
    this.taskFor.set(null);
    window.open(`/projects/${projectId}?newTask=${encodeURIComponent(key)}`, '_blank');
  }
  openRemind(m: TcMessage) {
    const existing = this.msgReminder(m.id);
    if (existing) { this.openEditReminder(existing); return; }
    const raw = (m.text || '').replace(/\s+/g, ' ').trim();
    const attach = m.attachment ? (this.isImage(m) ? 'photo' : this.isAudio(m) ? 'voice message' : m.attachment.name) : '';
    const who = m.senderId === this.meId() ? '' : this.person(m.senderId).name.split(' ')[0];
    const title = raw
      ? (who ? `${who}: ${raw.slice(0, 140)}` : raw.slice(0, 140))
      : (who ? `Review ${attach} from ${who}` : `Review ${attach || 'message'}`);
    this.initRemindModal({ kind: 'msg', msg: m, editId: null, title, repeat: 'NONE', workdaysOnly: false });
  }
  private initRemindModal(opts: {
    kind: 'msg' | 'conv' | 'edit'; msg?: TcMessage; conv?: TcConversation; editId: number | null; existing?: Reminder;
    title: string; repeat: RRepeat; repeatEvery?: number; date?: string; time?: string; workdaysOnly?: boolean;
  }) {
    this.remindTitle.set(opts.title);
    const now = new Date();
    const in1h = new Date(now.getTime() + 3600000);
    const in4h = new Date(now.getTime() + 4 * 3600000);
    const tom = new Date(now); tom.setDate(tom.getDate() + 1); tom.setHours(9, 0, 0, 0);
    const mon = new Date(now);
    const add = ((8 - mon.getDay()) % 7) || 7;
    mon.setDate(mon.getDate() + add); mon.setHours(9, 0, 0, 0);
    const h24 = this.st().timeFormat === '24';
    const fmtT = (d: Date) => d.toLocaleTimeString(h24 ? 'en-GB' : 'en-US', { hour: h24 ? '2-digit' : 'numeric', minute: '2-digit', hour12: !h24 });
    const fmtD = (d: Date) => d.toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' });
    const presets = [
      { key: '1h', label: 'In 1 hour', sub: fmtT(in1h), due: in1h },
      { key: '4h', label: 'In 4 hours', sub: fmtT(in4h), due: in4h },
      { key: 'tomorrow', label: 'Tomorrow', sub: `${fmtD(tom)} · ${fmtT(tom)}`, due: tom },
      { key: 'monday', label: 'Next Monday', sub: `${fmtD(mon)} · ${fmtT(mon)}`, due: mon },
    ];
    this.remindPresetItems.set(presets);
    this.remindRepeat.set(opts.repeat || 'NONE');
    this.remindEvery.set(opts.repeatEvery || 7);
    if (opts.date && opts.time) {
      this.remindPicked.set('');
      this.remindDate.set(opts.date);
      this.remindTime.set(opts.time);
    } else {
      this.selectRemindPreset(presets[2]);
    }
    this.remindModal.set({ kind: opts.kind, msg: opts.msg, conv: opts.conv, editId: opts.editId, existing: opts.existing, workdaysOnly: opts.workdaysOnly });
  }
  selectRemindPreset(p: { key: string; due: Date }) {
    const pad = (n: number) => String(n).padStart(2, '0');
    const d = p.due;
    this.remindPicked.set(p.key);
    this.remindDate.set(`${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`);
    this.remindTime.set(`${pad(d.getHours())}:${pad(d.getMinutes())}`);
  }
  saveMessageReminder(customDue?: Date) {
    const ctx = this.remindModal();
    if (!ctx || this.remindSaving()) return;
    let due = customDue;
    if (!due) {
      const d = this.remindDate(), t = this.remindTime();
      if (!d || !t) { this.flash('Pick a date and time.'); return; }
      const [y, mo, da] = d.split('-').map(Number);
      const [h, mi] = t.split(':').map(Number);
      due = new Date(y, mo - 1, da, h, mi);
    }
    const title = this.remindTitle().trim() || 'Follow up on chat';
    const repeat = this.remindRepeat();
    const repeatEvery = repeat === 'EVERY_N_DAYS' ? Math.max(1, Number(this.remindEvery()) || 7) : null;
    this.remindSaving.set(true);

    if (ctx.kind === 'edit' && ctx.editId) {
      this.reminders.update(ctx.editId, {
        title, dueAt: due.toISOString(), repeat, repeatEvery,
        notes: ctx.existing?.notes ?? undefined,
        category: ctx.existing?.category || 'OTHER',
        warnDays: ctx.existing?.warnDays || [],
        workdaysOnly: ctx.existing?.workdaysOnly ?? false,
        emailOn: ctx.existing?.emailOn ?? true,
      }).subscribe({
        next: () => {
          this.remindSaving.set(false);
          this.remindModal.set(null);
          this.reminders.refreshCount();
          this.loadMyReminders();
          this.flash(`Reminder updated to ${this.fmtRemWhen(due!.toISOString())}`);
        },
        error: (e) => { this.remindSaving.set(false); this.fail(e); },
      });
      return;
    }

    let notes = '';
    if (ctx.kind === 'msg' && ctx.msg) {
      const m = ctx.msg;
      const c = this.current();
      const chatName = c ? this.title(c) : this.convTitle(m.conversationId);
      const sender = m.senderId === this.meId() ? 'You' : this.person(m.senderId).name;
      const link = `${location.origin}/chat?c=${m.conversationId}&m=${m.id}`;
      const excerpt = (m.text || '').replace(/\s+/g, ' ').trim().slice(0, 300);
      const lines = [`From MIRA Chat (${chatName} · ${sender})`];
      if (excerpt) lines.push(`"${excerpt}"`);
      if (m.attachment) {
        if (this.isImage(m)) lines.push(`Media: ${m.attachment.url}`);
        else lines.push(`File: ${m.attachment.name} (${m.attachment.url})`);
      }
      lines.push(link);
      notes = lines.join('\n');
    } else if (ctx.kind === 'conv' && ctx.conv) {
      const o = this.other(ctx.conv);
      const draftText = this.draft.trim();
      const link = `${location.origin}/chat?c=${ctx.conv.id}`;
      notes = `From MIRA Chat (${o.name})\n${draftText ? `"${draftText.slice(0, 300)}"\n` : ''}${link}`;
    }

    this.reminders.create({
      title, notes, category: 'OTHER', dueAt: due.toISOString(),
      repeat, repeatEvery, warnDays: [], workdaysOnly: !!ctx.workdaysOnly, emailOn: true,
    }).subscribe({
      next: () => {
        this.remindSaving.set(false);
        this.remindModal.set(null);
        this.reminders.refreshCount();
        this.loadMyReminders();
        this.flash(`Reminder set for ${this.fmtRemWhen(due!.toISOString())}`);
      },
      error: (e) => { this.remindSaving.set(false); this.fail(e); },
    });
  }

  onDocKey(e: KeyboardEvent) {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      if (this.quickOpen()) this.quickOpen.set(false); else this.openQuickSwitcher();
    }
  }
  draftOf(c: TcConversation): string {
    return c.id !== this.currentId() ? (this.drafts.get(c.id) || '') : '';
  }

  // ── Settings page (19 Dec 2026), saved per person on the server ───
  st = signal<ChatSettings>({ ...DEFAULT_CHAT_SETTINGS, ...JSON.parse(localStorage.getItem('miraChatSettings') || '{}') });
  settingsSection = signal<'general' | 'appearance' | 'chats' | 'notifications' | 'status' | 'admin' | 'about'>('general');
  settingsFind = signal('');
  adminStats = signal<TcAdminStats | null>(null);
  private systemDark = signal(window.matchMedia?.('(prefers-color-scheme: dark)').matches ?? false);
  isDark = computed(() => this.st().theme === 'dark' || (this.st().theme === 'system' && this.systemDark()));
  readonly settingsNav: { key: 'general' | 'appearance' | 'chats' | 'notifications' | 'status' | 'admin' | 'about'; label: string; words: string }[] = [
    { key: 'general', label: 'General', words: 'date time format enter send keyboard' },
    { key: 'appearance', label: 'Appearance', words: 'theme dark light system rail labels' },
    { key: 'chats', label: 'Chats', words: 'preview time stamps filters density compact read receipts seen' },
    { key: 'notifications', label: 'Notifications and activity', words: 'mute sound desktop banner mentions reactions position test' },
    { key: 'status', label: 'Status', words: 'presence away busy status message idle' },
    { key: 'admin', label: 'Super Admin', words: 'all company chats usage storage' },
    { key: 'about', label: 'About MIRA Chat', words: 'version help' },
  ];
  settingsNavShown = computed(() => {
    const q = this.settingsFind().trim().toLowerCase();
    return this.settingsNav.filter(n => (n.key !== 'admin' || this.isSuper()) && (!q || (n.label + ' ' + n.words).toLowerCase().includes(q)));
  });
  private saveTimer?: any;
  private pendingSave: Partial<ChatSettings> = {};
  setSetting<K extends keyof ChatSettings>(k: K, v: ChatSettings[K]) {
    const next = { ...this.st(), [k]: v };
    this.st.set(next); localStorage.setItem('miraChatSettings', JSON.stringify(next));
    this.pendingSave[k] = v;
    clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => {
      const body = this.pendingSave; this.pendingSave = {};
      this.api.saveSettings(body).subscribe({
        next: () => { if ('readReceipts' in body) this.loadList(); },
        error: e => this.fail(e),
      });
    }, 400);
    if (k === 'sound') this.soundOn.set(!!v);
    if (k === 'desktop' && v && this.notifPerm() === 'default') this.askNotifications();
  }
  openSettings(section?: 'general' | 'appearance' | 'chats' | 'notifications' | 'status' | 'admin' | 'about') {
    this.menuOpen.set(false); this.meMenu.set(null);
    if (section) this.settingsSection.set(section);
    this.page.set('settings');
    if (this.settingsSection() === 'admin') this.loadAdminStats();
  }
  private cdr = inject(ChangeDetectorRef);
  private hostEl = inject(ElementRef);
  /** Phones: the "More" sheet holds Calendar, Groups, Files, Saved and Reminders (21 Dec 2026). */
  moreOpen = signal(false);
  /** Message hover bar: the ⋯ menu that holds Forward, Pin, Save, Remind, Copy, Info and Delete. */
  toolMenu = signal<number | null>(null);
  isExtraPage = computed(() => (this.page() === 'meet' && this.meetTab() === 'calendar') || (this.page() === 'chats' && this.filter() === 'groups') || this.page() === 'files' || this.page() === 'saved');
  /** Header switch (21 Dec 2026): flips light/dark with a circle that grows from the button (View Transitions), plain switch where not supported. */
  // ── MIRA Assistant (21 Dec 2026): read-only, private; history stays on this device only ──
  asstOpen = signal(false);
  asstBusy = signal(false);
  asstDraft = '';
  asstMsgs = signal<{ role: 'user' | 'assistant'; text: string; sources?: string[]; links?: { label: string; url: string }[]; warn?: boolean }[]>([]);
  readonly asstChips = ['My leave balance', 'Holidays this month', 'My shift', 'My attendance this month', 'WFH rule', "Who's on leave in my team"];
  @ViewChild('asstList') asstList?: ElementRef<HTMLDivElement>;
  meFirstName() { return (this.person(this.meId())?.name || '').split(' ')[0] || 'there'; }
  private asstKey() { return 'miraAssistant:' + this.meId(); }
  openAssistant() {
    this.composing.set(false); this.asstOpen.set(true); this.mobileDetail.set(true);
    if (!this.asstMsgs().length) { try { this.asstMsgs.set(JSON.parse(localStorage.getItem(this.asstKey()) || '[]')); } catch { this.asstMsgs.set([]); } }
    this.asstScroll();
  }
  clearAssistant() { this.asstMsgs.set([]); localStorage.removeItem(this.asstKey()); }
  private asstSave() { localStorage.setItem(this.asstKey(), JSON.stringify(this.asstMsgs().slice(-40))); }
  private asstScroll() { setTimeout(() => { const el = this.asstList?.nativeElement; if (el) el.scrollTop = el.scrollHeight; }, 30); }
  askAssistant(text?: string) {
    const q = (text ?? this.asstDraft).trim(); if (!q || this.asstBusy()) return;
    const history = this.asstMsgs().slice(-6).map((m) => ({ role: m.role, text: m.text }));
    this.asstDraft = ''; this.asstMsgs.set([...this.asstMsgs(), { role: 'user', text: q }]); this.asstBusy.set(true); this.asstScroll();
    this.api.assistantAsk(q, history).subscribe({
      next: (r) => { this.asstMsgs.set([...this.asstMsgs(), { role: 'assistant', text: r.text, sources: r.sources, links: r.links, warn: r.topic === 'other_person' }]); this.asstBusy.set(false); this.asstSave(); this.asstScroll(); },
      error: (e) => { this.asstMsgs.set([...this.asstMsgs(), { role: 'assistant', text: e?.error?.message || 'MIRA Assistant could not answer right now. Please try again.', warn: true }]); this.asstBusy.set(false); this.asstScroll(); },
    });
  }

  // ── MIRA AI in chat (21 Dec 2026): Catch me up, reply ideas, rewrite ──
  catchUp = signal<{ loading: boolean; data: CatchUp | null; error: string } | null>(null);
  runCatchUp() {
    const id = this.currentId(); if (!id) return;
    this.catchUp.set({ loading: true, data: null, error: '' });
    this.api.aiCatchUp(id).subscribe({
      next: (d) => { if (this.currentId() === id) this.catchUp.set({ loading: false, data: d, error: '' }); },
      error: (e) => this.catchUp.set({ loading: false, data: null, error: e?.error?.message || 'MIRA AI could not summarise this chat. Please try again.' }),
    });
  }
  copyCatchUp() {
    const d = this.catchUp()?.data; if (!d) return;
    const t = [d.summary, d.decisions.length ? '\nDecisions:\n' + d.decisions.map((x) => '• ' + x).join('\n') : '', d.questions.length ? '\nOpen questions:\n' + d.questions.map((x) => '• ' + x).join('\n') : '', d.actions.length ? '\nWho owes what:\n' + d.actions.map((a) => `• ${a.who}: ${a.what}${a.due ? ' (' + a.due + ')' : ''}`).join('\n') : ''].join('');
    navigator.clipboard?.writeText(t); this.flash('Summary copied');
  }
  private cuWatch = effect(() => { this.currentId(); this.catchUp.set(null); this.rewriteOpen?.set(false); }, { allowSignalWrites: true } as any);
  aiReplies = signal<string[]>([]);
  /** Reply ideas only on tap (21 Dec 2026), to save the shared AI limit. canSuggest = the last message is someone else's text. */
  aiReplyBusy = signal(false);
  canSuggest = computed(() => {
    const id = this.currentId(); const list = this.messages(); const me = this.meId();
    const last = [...list].reverse().find((m: any) => !m.deleted && (m.kind || 'TEXT') === 'TEXT');
    return !!id && !!last && last.senderId !== me && !!last.text;
  });
  private aiReplyWatch = effect(() => { this.currentId(); this.messages(); this.aiReplies.set([]); }, { allowSignalWrites: true } as any);
  suggestReplies() {
    const id = this.currentId(); if (!id || this.aiReplyBusy()) return;
    this.aiReplyBusy.set(true);
    this.api.aiSuggest(id).subscribe({
      next: (r) => { this.aiReplyBusy.set(false); if (this.currentId() === id) { this.aiReplies.set(r.replies || []); if (!(r.replies || []).length) this.flash('No reply ideas for this message'); } },
      error: (e) => { this.aiReplyBusy.set(false); this.flash(e?.error?.message || 'MIRA AI is busy. Please try again in a minute.'); },
    });
  }
  useReply(t: string) { this.draft = t; this.growSoon(); this.aiReplies.set([]); setTimeout(() => this.box?.nativeElement?.focus()); }
  hideReplies() { this.aiReplies.set([]); }
  readonly rewriteStyles = [
    { key: 'polite', label: 'Make it polite', hint: 'Kind and professional', group: 'tone' },
    { key: 'friendly', label: 'Make it friendly', hint: 'Warm and casual', group: 'tone' },
    { key: 'formal', label: 'Make it formal', hint: 'For a manager or client', group: 'tone' },
    { key: 'shorter', label: 'Make it shorter', hint: 'Same meaning, fewer words', group: 'edit' },
    { key: 'fix', label: 'Fix spelling & grammar', hint: 'Only the mistakes', group: 'edit' },
    { key: 'hindi', label: 'Translate to Hindi', hint: 'हिंदी में', group: 'lang' },
    { key: 'english', label: 'Translate to English', hint: 'In simple English', group: 'lang' },
  ];
  rewriteOpen = signal(false);
  rewriting = signal(false);
  private beforeRewrite: string | null = null;
  rewrite(style: string) {
    const t = this.draft.trim(); this.rewriteOpen.set(false); this.rewriteLabel.set(this.rewriteStyles.find((x) => x.key === style)?.label || 'Rewriting');
    if (!t) { this.flash('Type a message first, then MIRA AI can rewrite it'); return; }
    this.rewriting.set(true);
    this.api.aiRewrite(t, style).subscribe({
      next: (r) => { this.beforeRewrite = this.draft; this.draft = r.text; this.growSoon(); this.rewriting.set(false); this.canUndoRewrite.set(true); setTimeout(() => this.box?.nativeElement?.focus()); },
      error: (e) => { this.rewriting.set(false); this.flash(e?.error?.message || 'MIRA AI could not rewrite it. Please try again.'); },
    });
  }
  canUndoRewrite = signal(false);
  rewriteLabel = signal('');
  undoRewrite() { this.growSoon(); if (this.beforeRewrite !== null) this.draft = this.beforeRewrite; this.beforeRewrite = null; this.canUndoRewrite.set(false); }
  toggleTheme(ev: MouseEvent) {
    const next = this.isDark() ? 'light' : 'dark';
    const doc: any = document;
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (!doc.startViewTransition || reduce) { this.setSetting('theme', next); return; }
    const r = (ev.currentTarget as HTMLElement).getBoundingClientRect();
    const x = r.left + r.width / 2, y = r.top + r.height / 2;
    const end = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));
    const root = document.documentElement;
    root.style.setProperty('--vt-x', `${x}px`); root.style.setProperty('--vt-y', `${y}px`); root.style.setProperty('--vt-r', `${end}px`);
    root.classList.add('theme-vt');
    const t = doc.startViewTransition(() => { this.setSetting('theme', next); this.cdr.detectChanges(); });
    t.finished.finally(() => root.classList.remove('theme-vt'));
  }
  readonly themes: { key: 'light' | 'dark' | 'system'; label: string }[] = [{ key: 'light', label: 'Light' }, { key: 'dark', label: 'Dark' }, { key: 'system', label: 'Same as computer' }];
  readonly positions: { key: 'br' | 'tr' | 'bl' | 'tl'; label: string }[] = [{ key: 'tl', label: 'Top left' }, { key: 'tr', label: 'Top right' }, { key: 'bl', label: 'Bottom left' }, { key: 'br', label: 'Bottom right' }];
  sectionLabel() { return this.settingsNav.find(n => n.key === this.settingsSection())?.label || 'Settings'; }
  pickSection(k: 'general' | 'appearance' | 'chats' | 'notifications' | 'status' | 'admin' | 'about') { this.settingsSection.set(k); this.mobileDetail.set(true); if (k === 'admin') this.loadAdminStats(); }
  loadAdminStats() {
    if (!this.isSuper()) return;
    this.api.adminStats().subscribe({ next: x => this.adminStats.set(x), error: () => {} });
    this.calls.adminLog().subscribe({ next: (r) => this.callLog.set(r), error: () => this.callLog.set([]) });
  }
  // ── Super Admin call log (21 Dec 2026) ──
  callLog = signal<CallHistoryRow[] | null>(null);
  logQuery = signal('');
  logFilter = signal<'all' | 'answered' | 'missed' | 'video'>('all');
  readonly logFilters: { key: 'all' | 'answered' | 'missed' | 'video'; label: string }[] = [
    { key: 'all', label: 'All' }, { key: 'answered', label: 'Answered' }, { key: 'missed', label: 'Missed / declined' }, { key: 'video', label: 'Video' },
  ];
  fmtCall = fmtCall;
  logTo(r: CallHistoryRow) { return r.participants.filter((p) => p.userId !== r.startedById).map((p) => p.name).join(', ') || '—'; }
  logStatus(s: string) { return ({ ENDED: 'Answered', MISSED: 'Missed', DECLINED: 'Declined', CANCELLED: 'Cancelled', ONGOING: 'On call', RINGING: 'Ringing' } as any)[s] || s; }
  logShown = computed(() => {
    const q = this.logQuery().trim().toLowerCase(), f = this.logFilter();
    return (this.callLog() || []).filter((r) => (f === 'all' || (f === 'answered' && r.status === 'ENDED') || (f === 'missed' && ['MISSED', 'DECLINED', 'CANCELLED'].includes(r.status)) || (f === 'video' && r.kind === 'VIDEO'))
      && (!q || r.participants.some((p) => p.name.toLowerCase().includes(q))));
  });
  logStats = computed(() => {
    const rows = this.callLog();
    if (!rows) return null;
    const answered = rows.filter((r) => r.status === 'ENDED');
    const missed = rows.filter((r) => ['MISSED', 'DECLINED', 'CANCELLED'].includes(r.status));
    const video = rows.filter((r) => r.kind === 'VIDEO');
    return {
      total: rows.length,
      answered: answered.length,
      missed: missed.length,
      video: video.length,
      talk: fmtCall(answered.reduce((a, r) => a + (r.durationSec || 0), 0)),
    };
  });
  logFilterCount(key: 'all' | 'answered' | 'missed' | 'video'): number {
    const st = this.logStats();
    if (!st) return 0;
    return key === 'all' ? st.total : key === 'answered' ? st.answered : key === 'missed' ? st.missed : st.video;
  }
  openAllChats() { this.page.set('chats'); if (!this.orgView()) this.toggleOrgView(); }
  mb(bytes: number) { return bytes >= 1073741824 ? (bytes / 1073741824).toFixed(2) + ' GB' : (bytes / 1048576).toFixed(1) + ' MB'; }
  testNotification() {
    this.playSound(true);
    this.notice.set({ conversationId: 0, messageId: 0, userId: this.meId(), text: 'This is how new chat alerts look' });
    clearTimeout(this.noticeTimer);
    const secs = Number(this.st().toastSeconds); if (secs) this.noticeTimer = setTimeout(() => this.notice.set(null), secs * 1000);
    if (this.st().desktop && 'Notification' in window && Notification.permission === 'granted') new Notification('MIRA Chat', { body: 'Desktop notifications are working', icon: CHAT_TAB_ICON });
  }
  /** Shows the small bottom card, honouring the position and how long it stays. */
  private showNotice(n: { conversationId: number; messageId: number; userId: number; text: string }) {
    clearTimeout(this.noticeTimer);
    this.notice.set(n);
    const secs = Number(this.st().toastSeconds);
    if (secs) this.noticeTimer = setTimeout(() => this.notice.set(null), secs * 1000);
  }
  private quiet() { return this.st().muteAll || this.myStatus().status === 'DND'; }
  private desktopNote(title: string, body: string, onClick: () => void, tag: string) {
    if (!this.st().desktop || !document.hidden || !('Notification' in window) || Notification.permission !== 'granted') return;
    // This browser already gets MIRA push notifications for chat; don't show a second one.
    if (localStorage.getItem('miraPushOn') === '1' && !tag.startsWith('react-') && !tag.startsWith('act-')) return;
    const n = new Notification(title, { body: this.st().notifyPreview ? body : 'New activity in MIRA Chat', icon: CHAT_TAB_ICON, tag });
    n.onclick = () => { window.focus(); onClick(); n.close(); };
  }
  // Auto "Away" after the chosen idle time (only while your status is automatic).
  private lastActive = Date.now();
  private autoAwayOn = false;
  private idleTimer = setInterval(() => this.checkIdle(), 30000);
  private markActive = () => {
    this.lastActive = Date.now();
    if (this.autoAwayOn) { this.autoAwayOn = false; this.api.setStatus({ status: 'AUTO' }).subscribe({ next: st => this.myStatus.set(st), error: () => {} }); }
  };
  private checkIdle() {
    const mins = Number(this.st().autoAway);
    if (!mins || this.autoAwayOn || this.myStatus().status !== 'AUTO') return;
    if (Date.now() - this.lastActive > mins * 60000) {
      this.autoAwayOn = true;
      this.api.setStatus({ status: 'AWAY' }).subscribe({ next: st => this.myStatus.set(st), error: () => { this.autoAwayOn = false; } });
    }
  }
  private seenActivity = new Set<string>();
  activity = signal<TcActivity[]>([]);
  activitySeen = signal<number>(Number(localStorage.getItem('miraChatActivitySeen') || 0));
  /** What counted as "new" when Activity was opened, so new items stay highlighted while you look. */
  activitySeenAtOpen = signal(0);
  activityKind = signal<'all' | 'mention' | 'reply' | 'reaction'>('all');
  activityShown = computed(() => this.activity().filter(a => this.activityKind() === 'all' || a.type === this.activityKind()));
  activitySections = computed(() => this.byDay(this.activityShown(), a => a.at));
  filesSections = computed(() => this.byDay(this.filesShown(), f => f.at));
  // Top bar: back/forward between the chats you opened, and the ⋯ menu.
  private visited: number[] = [];
  private visitPos = -1;
  private navigating = false;
  canBack = signal(false);
  canForward = signal(false);
  menuOpen = signal(false);
  soundOn = signal(localStorage.getItem('miraChatSound') !== 'off');
  notifPerm = signal<string>('Notification' in window ? Notification.permission : 'unsupported');
  activityNew = computed(() => this.activity().filter(a => +new Date(a.at) > this.activitySeen()).length);
  allFiles = signal<TcFile[]>([]);
  filesQuery = signal('');
  filesKind = signal<'all' | 'docs' | 'photos' | 'links'>('all');
  filesShown = computed(() => {
    const q = this.filesQuery().trim().toLowerCase();
    const k = this.filesKind(), kindOf = (f: TcFile) => f.type === 'link' ? 'links' : String(f.type || '').startsWith('image/') ? 'photos' : 'docs';
    return this.allFiles().filter(f => (k === 'all' || kindOf(f) === k) &&
      (!q || f.name.toLowerCase().includes(q) || f.chat.toLowerCase().includes(q) || f.from.toLowerCase().includes(q)));
  });
  loadingPage = signal(false);
  loadingActivity = signal(false);
  highlightId = signal<number | null>(null);

  // Search inside the open chat
  findOpen = signal(false);
  findQuery = signal('');
  findHits = signal<TcHit[]>([]);
  private findTimer?: any;

  // Forward
  forwardMsg = signal<TcMessage | null>(null);
  forwardPick = signal<Set<number>>(new Set());
  forwardQuery = signal('');
  forwardList = computed(() => {
    const q = this.forwardQuery().trim().toLowerCase();
    return this.conversations().filter(c => c.member && (!q || this.title(c).toLowerCase().includes(q)));
  });

  // Groups
  amOwner = computed(() => !!this.current()?.members.find(m => m.userId === this.meId())?.role?.toUpperCase().includes('OWNER'));
  canManage = computed(() => !!this.current()?.isGroup && (this.amOwner() || this.isSuper()));
  @ViewChild('photoInput') photoInput?: ElementRef<HTMLInputElement>;

  private typingSentAt = 0;
  private typingTimer?: any;

  private titleFx = effect(() => { const n = this.totalUnread(); document.title = n ? `(${n}) MIRA Chat` : 'MIRA Chat'; });

  private push = inject(PushNotificationsService);
  ngOnInit() {
    this.loadCalls();
    this.loadMeetAnswers();
    // The chat tab has no MIRA header, which is where push is normally kept registered (21 Dec 2026).
    void this.push.resumeIfAlreadyGranted();
    document.title = 'MIRA Chat';
    if ('Notification' in window && Notification.permission === 'default') Notification.requestPermission().catch(() => {});
    this.savedIcons = Array.from(document.querySelectorAll<HTMLLinkElement>('link[rel~="icon"]')).map(l => [l, l.href] as [HTMLLinkElement, string]);
    this.savedIcons.forEach(([l]) => { l.href = CHAT_TAB_ICON; l.type = 'image/png'; });
    if (!this.user()) this.auth.getMe().subscribe({ error: () => this.router.navigate(['/login'], { queryParams: { returnUrl: '/chat' } }) });

    const syncPeople = () => this.api.people().subscribe({ next: p => {
      this.allPeople.set(p); this.onlineIds.set(new Set(p.filter(x => x.online).map(x => x.userId)));
      this.inCallMap.set(Object.fromEntries(p.filter(x => x.inCall).map(x => [x.userId, x.inCall!])));
      this.statusMap.set(new Map(p.map(x => [x.userId, { status: x.status || 'AUTO', statusMessage: x.statusMessage || null, statusUntil: x.statusUntil || null }])));
      const wm = new Map<number, { state: string; label: string }>();
      for (const x of p) if (x.workState && x.workLabel) wm.set(x.userId, { state: x.workState, label: x.workLabel });
      this.workMap.set(wm);
    } });
    syncPeople();
    const workSyncTimer = setInterval(syncPeople, 180000);
    this.destroyRef.onDestroy(() => clearInterval(workSyncTimer));
    this.api.myStatus().subscribe({ next: st => this.myStatus.set(st), error: () => {} });
    this.api.announce('chat');
    window.name = 'mira-chat';
    // Broken pictures anywhere in chat (21 Dec 2026): swap the torn icon for a grey picture placeholder
    const host = this.hostEl.nativeElement as HTMLElement;
    const onImgErr = (ev: Event) => {
      const img = ev.target as HTMLImageElement;
      if (!(img instanceof HTMLImageElement) || img.dataset['broken']) return;
      img.dataset['broken'] = '1'; img.alt = ''; img.title = 'Picture could not load';
      img.classList.add('img-broken');
      img.src = 'data:image/svg+xml;utf8,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="96" height="72" viewBox="0 0 96 72"><rect width="96" height="72" rx="8" fill="#e2e8f0"/><g fill="none" stroke="#94a3b8" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><rect x="32" y="22" width="32" height="28" rx="3"/><circle cx="41" cy="31" r="3"/><path d="m64 44-9-9-17 15"/></g></svg>');
    };
    host.addEventListener('error', onImgErr, true);
    this.destroyRef.onDestroy(() => host.removeEventListener('error', onImgErr, true));
    this.api.mySettings().subscribe({ next: x => { const v = { ...DEFAULT_CHAT_SETTINGS, ...x }; this.st.set(v); this.soundOn.set(v.sound); localStorage.setItem('miraChatSettings', JSON.stringify(v)); }, error: () => {} });
    window.matchMedia?.('(prefers-color-scheme: dark)').addEventListener?.('change', e => this.systemDark.set(e.matches));
    for (const ev of ['mousemove', 'keydown', 'mousedown', 'touchstart', 'focus']) window.addEventListener(ev, this.markActive, { passive: true });
    this.destroyRef.onDestroy(() => { clearInterval(this.idleTimer); for (const ev of ['mousemove', 'keydown', 'mousedown', 'touchstart', 'focus']) window.removeEventListener(ev, this.markActive); });
    const wantedMsg = Number(this.route.snapshot.queryParamMap.get('m')) || null;
    // Phones (21 Dec 2026): a reload opens the Chat list, not the last chat left in the address; message links still jump
    const phone = window.matchMedia?.('(max-width: 768px)').matches;
    const wanted = phone && !wantedMsg ? null : Number(this.route.snapshot.queryParamMap.get('c')) || null;
    // MIRA Meet (21 Dec 2026): /chat?page=meet[&meet=ID][&join=ID]
    if (this.route.snapshot.queryParamMap.get('page') === 'meet') {
      this.meetFocus.set(Number(this.route.snapshot.queryParamMap.get('meet')) || null);
      this.meetNotes.set(Number(this.route.snapshot.queryParamMap.get('notes')) || null);
      setTimeout(() => this.showPage('meet'));
      const j = Number(this.route.snapshot.queryParamMap.get('join'));
      if (j) setTimeout(() => this.calls.joinMeeting(j, true), 600);
    }
    if (wanted && wantedMsg) this.pendingJump = { c: wanted, m: wantedMsg };
    this.loadList(wanted);
    if (typeof BroadcastChannel !== 'undefined') {
      const nav = new BroadcastChannel('mira-chat-nav');
      nav.onmessage = (ev) => {
        const d = ev.data;
        if (d?.c && d?.m) { this.showPage('chats'); this.jumpTo(Number(d.c), Number(d.m)); }
        else if (d?.c) { const conv = this.conversations().find(x => x.id === Number(d.c)); this.showPage('chats'); if (conv) this.open(conv); }
      };
      this.destroyRef.onDestroy(() => nav.close());
    }

    this.live.teamChat.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(e => this.onLive(e));
    this.loadActivity();
    this.loadSaved();
    this.loadMyReminders();
    this.loadScheduled();
    setTimeout(() => this.checkPolicyNotice(), 900);
    this.typingTimer = setInterval(() => this.typing.set(new Map(this.typing())), 2000);
  }

  ngOnDestroy() {
    this.saveDraft();
    this.cancelRecord();
    this.savedIcons.forEach(([l, href]) => { l.href = href; l.type = 'image/png'; });
    clearInterval(this.typingTimer);
  }

  // ── loading ──────────────────────────────────────────────────────────

  private pendingJump: { c: number; m: number } | null = null;
  private loadList(openId: number | null = null) {
    this.api.list(this.orgView()).subscribe({
      next: list => {
        this.conversations.set(list);
        this.loading.set(false);
        const keep = this.currentId() && list.find(c => c.id === this.currentId()) ? this.currentId() : null;
        const target = openId && list.find(c => c.id === openId) ? openId : keep ?? list[0]?.id ?? null;
        if (target && target !== this.currentId()) this.open(list.find(c => c.id === target)!, !!openId);
        if (!target) { this.currentId.set(null); this.messages.set([]); }
      },
      error: () => { this.loading.set(false); this.flash('Could not load chats. Refresh to try again.'); },
    });
  }

  private refreshConv(id: number) {
    this.api.one(id).subscribe({
      next: fresh => {
        const list = this.conversations();
        // Read positions only move forward: a refresh that started before a live "read" event must not undo it.
        const c = this.keepReads(fresh);
        const next = list.some(x => x.id === id) ? list.map(x => (x.id === id ? c : x)) : [c, ...list];
        this.conversations.set(next.sort((a, b) => +new Date(b.lastMessageAt) - +new Date(a.lastMessageAt)));
      },
      error: () => this.conversations.set(this.conversations().filter(x => x.id !== id)),
    });
  }

  open(c: TcConversation, focusMobile = true) {
    this.asstOpen.set(false);
    if (focusMobile) this.mobileDetail.set(true);
    this.saveDraft();
    this.composing.set(false);
    this.trackVisit(c.id);
    this.currentId.set(c.id);
    this.tab.set('chat');
    this.resetTabDateFilter();
    this.replyTo.set(null);
    this.editing.set(null);
    this.renaming.set(false);
    this.messages.set([]);
    this.draft = this.drafts.get(c.id) || '';
    this.pinnedMsg.set(null);
    this.api.pinned(c.id).subscribe({ next: p => { if (this.currentId() === c.id) this.pinnedMsg.set(p); }, error: () => {} });
    this.cancelRecord();
    this.loadingMsgs.set(true);
    this.stickBound = false;
    this.newBelow.set(0); this.firstNewId.set(null); this.unreadFrom.set(null); this.unreadCount.set(0); this.atBottom.set(true);
    const lastRead = c.members.find(m => m.userId === this.meId())?.lastReadMessageId ?? 0;
    this.router.navigate([], { queryParams: { c: c.id }, replaceUrl: true });
    this.api.messages(c.id).subscribe({
      next: r => {
        this.messages.set(r.messages); this.hasMore.set(r.hasMore); this.loadingMsgs.set(false);
        // Open at the first unread message (like WhatsApp), not at the bottom.
        const unread = c.member && c.unread > 0 ? r.messages.filter(m => m.id > lastRead && m.senderId !== this.meId()) : [];
        this.markRead();
        if (this.pendingJump && this.pendingJump.c === c.id) {
          const j = this.pendingJump;
          this.pendingJump = null;
          this.stickUntil = 0;
          setTimeout(() => this.jumpTo(j.c, j.m), 80);
        } else if (unread.length) {
          this.unreadFrom.set(unread[0].id); this.unreadCount.set(c.unread);
          this.stickUntil = 0; setTimeout(() => { document.getElementById('unread-line')?.scrollIntoView({ block: 'start' }); this.onMsgScroll(); this.watchUnreadLine(); });
        } else this.scrollDown();
      },
      error: () => { this.loadingMsgs.set(false); this.flash('Could not load messages.'); },
    });
  }

  /** The unread pill fades away once it has been on screen for a few seconds (WhatsApp-like). */
  private unreadObs?: IntersectionObserver;
  private watchUnreadLine() {
    this.unreadObs?.disconnect();
    const el = document.getElementById('unread-line'); const id = this.unreadFrom();
    if (!el || !id) return;
    let t: any;
    this.unreadObs = new IntersectionObserver(([en]) => {
      clearTimeout(t);
      if (en.isIntersecting) t = setTimeout(() => { if (this.unreadFrom() === id) this.unreadFrom.set(null); this.unreadObs?.disconnect(); }, 4000);
    }, { root: this.msgList?.nativeElement || null });
    this.unreadObs.observe(el);
  }

  onMsgScroll() {
    const el = this.msgList?.nativeElement; if (!el) return;
    const bottom = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
    this.atBottom.set(bottom);
    if (bottom) { this.newBelow.set(0); this.firstNewId.set(null); }
  }
  /** ↓ button: go to the first new message, or to the bottom if there is none. */
  goDown() {
    const id = this.firstNewId();
    const el = id ? document.getElementById('msg-' + id) : null;
    if (el) { el.scrollIntoView({ block: 'start', behavior: 'smooth' }); this.highlightId.set(id); setTimeout(() => this.highlightId.set(null), 2000); }
    else { const box = this.msgList?.nativeElement; box?.scrollTo({ top: box.scrollHeight, behavior: 'smooth' }); }
    this.newBelow.set(0); this.firstNewId.set(null);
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
    if (c.unread || c.markedUnread) this.conversations.set(this.conversations().map(x => (x.id === c.id ? { ...x, unread: 0, markedUnread: false } : x)));
    this.api.read(c.id, last.id).subscribe({ error: () => {} });
  }

  // ── live events ──────────────────────────────────────────────────────

  private onLive(e: any) {
    const cur = this.currentId();
    // Calls list stays current when a call ends.
    if (e.kind === 'call' && e.what === 'ended') this.loadCalls();
    switch (e.kind) {
      case 'oncall': this.inCallMap.set(e.inCall || {}); break;
      case 'presence': {
        const s = new Set(this.onlineIds()); e.online ? s.add(e.userId) : s.delete(e.userId); this.onlineIds.set(s); break;
      }
      case 'status': {
        const st = { status: e.status, statusMessage: e.statusMessage, statusUntil: e.statusUntil };
        if (e.userId === this.meId()) this.myStatus.set(st);
        const m = new Map(this.statusMap()); m.set(e.userId, st); this.statusMap.set(m); break;
      }
      case 'receipts': this.loadList(); if (this.current()) this.refreshConv(this.current()!.id); break;
      case 'scheduled-updated': this.loadScheduled(); break;
      case 'typing': {
        const m = new Map(this.typing()); m.set(e.conversationId, { userId: e.userId, until: Date.now() + 4000 }); this.typing.set(m); break;
      }
      case 'message':
        this.clearTyping(e.conversationId);
        if (e.senderId && e.senderId !== this.meId() && !e.system) this.alertNew(e.conversationId, e.senderId);
        if (e.senderId !== this.meId()) this.loadActivity();
        if (e.conversationId === cur) this.fetchNew();
        this.refreshConv(e.conversationId);
        break;
      case 'message-updated':
        if (e.conversationId === cur) this.fetchNew(e.messageId);
        this.refreshConv(e.conversationId);
        break;
      case 'read':
        this.conversations.set(this.conversations().map(c => c.id !== e.conversationId ? c : {
          ...c, members: c.members.map(m => (m.userId === e.userId ? { ...m, lastReadMessageId: Math.max(m.lastReadMessageId ?? 0, e.messageId) } : m)),
        }));
        break;
      case 'reaction': {
        if (e.conversationId === cur && !document.hidden) { /* already visible on screen; still show the card */ }
        this.seenActivity.add(`reaction-${e.messageId}-${e.userId}`);
        this.loadActivity();
        if (this.quiet() || this.st().notifyReactions !== 'banner') break;
        this.showNotice({ conversationId: e.conversationId, messageId: e.messageId, userId: e.userId, text: `${e.name} reacted ${e.emoji} to ${e.what}` });
        this.ding();
        this.desktopNote(`${e.name} reacted ${e.emoji}`, `to ${e.what}`, () => this.jumpTo(e.conversationId, e.messageId), `react-${e.messageId}`);
        break;
      }
      case 'conversation':
        this.refreshConv(e.conversationId);
        break;
      case 'membership':
        // "Mohit added you to Sales Team", removed, made owner (21 Dec 2026).
        this.loadList(cur);
        if (this.quiet()) break;
        this.showNotice({ conversationId: e.what === 'removed' ? 0 : e.conversationId, messageId: 0, userId: e.byId, text: e.text });
        this.ding();
        break;
      case 'pin':
        if (e.conversationId === cur) this.api.pinned(e.conversationId).subscribe({ next: p => this.pinnedMsg.set(p), error: () => {} });
        this.refreshConv(e.conversationId);
        break;
    }
  }

  /** New message from someone else: sound, row flash, and a desktop notice when this tab is in the background. */
  private alertNew(convId: number, senderId: number) {
    const c = this.conversations().find(x => x.id === convId);
    if (c?.muted || this.quiet() || this.st().notifyMessages === 'off') return;
    const looking = convId === this.currentId() && !document.hidden;
    if (!looking) {
      const f = new Set(this.fresh()); f.add(convId); this.fresh.set(f);
      setTimeout(() => { const g = new Set(this.fresh()); g.delete(convId); this.fresh.set(g); }, 6000);
    }
    if (this.st().notifyMessages !== 'banner') return;
    // A MIRA tab in front already pops up and chimes; don't alert twice.
    if (document.hidden && this.api.otherVisible('mira')) return;
    this.ding();
    const who = this.person(senderId).name;
    const prev = c?.lastMessage?.senderId === senderId ? (c.lastMessage.text || fileLabel(c.lastMessage.attachmentType, c.lastMessage.attachmentName)) : 'New message';
    this.desktopNote(c?.isGroup ? `${who} in ${c.name}` : who, prev, () => { const x = this.conversations().find(y => y.id === convId); if (x) this.open(x); }, `chat-${convId}`);
  }
  private audio?: AudioContext;
  private ding() {
    if (this.quiet() || !this.st().sound) return;
    const st = this.myStatus().status;
    if ((st === 'BUSY') && !this.st().soundWhenBusy) return;
    this.playSound();
  }
  /** Three short tones made in the browser (no sound files). */
  playSound(force = false) {
    if (!force && !this.st().sound) return;
    try {
      const a = this.audio ||= new AudioContext();
      const notes: Record<string, [number, number][]> = { ding: [[880, 0], [1320, 0.09]], chime: [[660, 0], [880, 0.12], [1175, 0.24]], pop: [[520, 0], [260, 0.05]] };
      const seq = notes[this.st().soundName] || notes['ding'];
      const end = seq[seq.length - 1][1] + 0.25;
      const o = a.createOscillator(), g = a.createGain();
      o.type = this.st().soundName === 'pop' ? 'triangle' : 'sine';
      for (const [f, t] of seq) o.frequency.setValueAtTime(f, a.currentTime + t);
      g.gain.setValueAtTime(0.0001, a.currentTime); g.gain.exponentialRampToValueAtTime(0.15, a.currentTime + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, a.currentTime + end);
      o.connect(g).connect(a.destination); o.start(); o.stop(a.currentTime + end + 0.02);
    } catch { /* sound is optional */ }
  }

  private clearTyping(convId: number) { const m = new Map(this.typing()); m.delete(convId); this.typing.set(m); }

  /** Newest page again, merged in; keeps the view in place and marks read. */
  private fetchNew(changedId?: number) {
    const c = this.current(); if (!c) return;
    const el = this.msgList?.nativeElement;
    const atBottom = !el || el.scrollHeight - el.scrollTop - el.clientHeight < 80;
    const before = new Set(this.messages().map(m => m.id));
    this.api.messages(c.id).subscribe(r => {
      const map = new Map(this.messages().map(m => [m.id, m]));
      for (const m of r.messages) map.set(m.id, m);
      this.messages.set([...map.values()].sort((a, b) => a.id - b.id));
      if (!changedId) {
        this.markRead();
        if (atBottom) this.scrollDown();
        else {
          // Scrolled up: don't jump; count what arrived and offer the ↓ button.
          const fresh = r.messages.filter(m => !before.has(m.id) && m.senderId !== this.meId() && m.kind !== 'SYSTEM');
          if (fresh.length) { this.newBelow.set(this.newBelow() + fresh.length); if (!this.firstNewId()) this.firstNewId.set(fresh[0].id); }
        }
      }
    });
  }

  // ── people ───────────────────────────────────────────────────────────

  initials(n: string) { return n.split(/\s+/).filter(Boolean).map(p => p[0]).join('').slice(0, 2).toUpperCase() || '?'; }
  private colorFor(id: number): [string, string] { return COLORS[Math.abs(id) % COLORS.length]; }
  private view(p: TcPerson): ViewPerson {
    return {
      id: p.userId, name: p.userId === this.meId() ? `${p.name} (you)` : p.name, initials: this.initials(p.name),
      designation: p.designation, presence: this.presenceOf(p.userId), statusMessage: this.statusFor(p.userId).statusMessage,
      color: this.colorFor(p.userId), avatarUrl: p.avatarUrl, owner: p.role === 'OWNER',
    };
  }
  /** Chosen status overrides "online"; Attendance & Leave auto-enrich AUTO status. */
  presenceOf(userId: number): Presence {
    const me = userId === this.meId();
    const st = me ? this.myStatus().status : this.statusFor(userId).status;
    if (this.inCallMap()[userId]) return 'busy';
    if (!me && !this.onlineIds().has(userId)) return 'offline';
    if (st === 'AUTO' && this.workMap().get(userId)?.state === 'ON_LEAVE') return 'away';
    return STATUS_OPTIONS.find(o => o.key === st)?.cls || 'online';
  }
  statusFor(userId: number) {
    if (userId === this.meId()) return this.myStatus();
    return this.statusMap().get(userId) || { status: 'AUTO', statusMessage: null, statusUntil: null };
  }
  presenceLabel(userId: number) {
    const st = this.statusFor(userId).status;
    const w = this.workMap().get(userId);
    const p = this.presenceOf(userId);
    if (this.inCallMap()[userId]) return this.inCallMap()[userId] === 'meeting' ? 'In a meeting' : 'On a call';
    if (st === 'AUTO' && w?.state === 'ON_LEAVE') return w.label;
    if (p === 'offline') return st === 'AUTO' && w?.state === 'CLOCKED_OUT' ? 'Clocked out' : 'Offline';
    if (st === 'AUTO' && w?.state === 'ONSITE') return 'Available · On-site';
    return STATUS_OPTIONS.find(o => o.key === st)?.label || 'Available';
  }
  workBadgeOf(userId: number): { state: string; label: string } | null {
    return this.workMap().get(userId) || null;
  }

  // ── my status menu (avatar, top right) ─────────────────────────────
  readonly statusOptions = STATUS_OPTIONS;
  myStatus = signal<TcStatus>({ status: 'AUTO', statusMessage: null, statusUntil: null });
  statusMap = signal<Map<number, TcStatus>>(new Map());
  workMap = signal<Map<number, { state: string; label: string }>>(new Map());
  meMenu = signal<null | 'main' | 'status' | 'message'>(null);
  statusDraft = '';
  clearAfter = 'never';
  readonly clearOptions = [
    { key: 'never', label: 'Never' }, { key: 'today', label: 'Today' }, { key: '1h', label: '1 hour' },
    { key: '4h', label: '4 hours' }, { key: 'week', label: 'This week' },
  ];
  myEmail = computed(() => (this.user() as any)?.email || '');
  myName = computed(() => { const u: any = this.user(); return u?.name || [u?.firstName, u?.lastName].filter(Boolean).join(' ') || this.allPeople().find(p => p.userId === this.meId())?.name || ''; });
  myLabel = computed(() => this.presenceLabel(this.meId()));
  openMeMenu() { this.meMenu.set(this.meMenu() ? null : 'main'); }
  openMessageEditor() { this.statusDraft = this.myStatus().statusMessage || ''; this.clearAfter = 'never'; this.meMenu.set('message'); }
  pickStatus(key: string) {
    this.meMenu.set('main');
    this.saveStatus({ status: key }, key === 'AUTO' ? 'Status reset' : `Status set to ${STATUS_OPTIONS.find(o => o.key === key)?.label}`);
  }
  saveMessage() { this.saveStatus({ message: this.statusDraft.trim() || null, clearAfter: this.clearAfter }, this.statusDraft.trim() ? 'Status message saved' : 'Status message cleared'); this.meMenu.set('main'); }
  clearMessage() { this.statusDraft = ''; this.saveStatus({ message: null }, 'Status message cleared'); }
  private saveStatus(body: { status?: string; message?: string | null; clearAfter?: string }, ok: string) {
    const before = this.myStatus();
    if (body.status) this.myStatus.set({ ...before, status: body.status });
    this.api.setStatus(body).subscribe({
      next: st => { this.myStatus.set(st); this.flash(ok); },
      error: e => { this.myStatus.set(before); this.fail(e); },
    });
  }
  signOut() { this.meMenu.set(null); this.auth.logout(); this.router.navigate(['/login']); }
  openMyProfile() { this.meMenu.set(null); this.openProfile(this.meId()); }
  untilLabel(s: TcStatus) { return s.statusUntil ? 'until ' + new Date(s.statusUntil).toLocaleString([], { weekday: 'short', hour: '2-digit', minute: '2-digit' }) : ''; }

  person(id: number): ViewPerson {
    const p = this.current()?.members.find(m => m.userId === id) || this.allPeople().find(m => m.userId === id);
    return p ? this.view(p) : { id, name: 'Former employee', initials: '?', designation: '', presence: 'offline', statusMessage: null, color: ['#eeeeee', '#777777'], avatarUrl: null, owner: false };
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
  // ── calls (21 Dec 2026) ──
  calls = inject(TeamChatCallsService);
  startCall(c: TcConversation, kind: 'AUDIO' | 'VIDEO') {
    if (c.isGroup) { this.calls.start(c.id, kind, { name: this.title(c), avatarUrl: c.avatarUrl || null }); return; }
    const o = this.other(c);
    this.calls.start(c.id, kind, { name: o?.name || this.title(c), avatarUrl: o?.avatarUrl || null });
  }
  joinCall(c: TcConversation, l: LiveCall, video = false) { this.calls.join(l, { name: this.title(c), avatarUrl: c.avatarUrl || null }, video); }
  callRows = signal<CallHistoryRow[]>([]);
  callsFilter = signal<'all' | 'missed' | 'incoming' | 'outgoing'>('all');
  callsQuery = signal('');
  loadingCalls = signal(false);
  private callsSeenAt = signal(Number(localStorage.getItem('miraCallsSeen') || 0));
  callMissed(r: CallHistoryRow) { return !r.outgoing && (r.status === 'MISSED' || r.status === 'CANCELLED'); }
  callDeclined(r: CallHistoryRow) { return r.status === 'DECLINED' || (r.outgoing && (r.status === 'CANCELLED' || r.status === 'MISSED')); }
  missedTotal = computed(() => this.callRows().filter((r) => this.callMissed(r)).length);
  callsShown = computed(() => {
    const f = this.callsFilter();
    const q = this.callsQuery().trim().toLowerCase();
    return this.callRows().filter((r) => {
      if (f === 'missed' && !this.callMissed(r)) return false;
      if (f === 'incoming' && r.outgoing) return false;
      if (f === 'outgoing' && !r.outgoing) return false;
      if (q) {
        const who = (r.isGroup ? (r.groupName || 'Group') : this.callOther(r).name).toLowerCase();
        const sub = this.callRowLabel(r).toLowerCase();
        if (!who.includes(q) && !sub.includes(q)) return false;
      }
      return true;
    });
  });
  callSections = computed(() => this.byDay(this.callsShown(), (r) => r.createdAt));
  missedCalls = computed(() => this.callRows().filter((r) => this.callMissed(r) && new Date(r.createdAt).getTime() > this.callsSeenAt()).length);
  loadCalls() {
    if (!this.callRows().length) this.loadingCalls.set(true);
    this.calls.history().subscribe({ next: (r) => {
      this.callRows.set(r);
      this.loadingCalls.set(false);
      if (this.page() === 'calls') { const t = Date.now(); localStorage.setItem('miraCallsSeen', String(t)); this.callsSeenAt.set(t); }
    }, error: () => this.loadingCalls.set(false) });
  }
  callDuration(r: CallHistoryRow) { return r.status === 'ENDED' ? fmtCall(r.durationSec || 0) : ''; }
  callKindStatus(r: CallHistoryRow): 'missed' | 'declined' | 'outgoing' | 'incoming' {
    if (this.callMissed(r)) return 'missed';
    if (this.callDeclined(r)) return 'declined';
    return r.outgoing ? 'outgoing' : 'incoming';
  }
  callOther(r: CallHistoryRow) {
    const me = this.meId();
    return r.participants.find((p) => p.userId !== me) || r.participants[0] || { userId: 0, name: 'Someone', avatarUrl: null, state: '' };
  }
  callRowLabel(r: CallHistoryRow) {
    const what = r.kind === 'VIDEO' ? 'Video' : 'Audio';
    if (r.status === 'ENDED') return r.outgoing ? `Outgoing ${what.toLowerCase()}` : `Incoming ${what.toLowerCase()}`;
    if (this.callMissed(r)) return `Missed ${what.toLowerCase()} call`;
    if (r.status === 'MISSED') return 'No answer';
    if (r.status === 'DECLINED') return 'Declined';
    if (r.status === 'CANCELLED') return 'Cancelled';
    return 'In progress';
  }
  initialsOf(n: string) { return String(n || '?').split(/\s+/).filter(Boolean).slice(0, 2).map((x) => x[0]).join('').toUpperCase(); }
  personColor(userId: number) { return this.person(userId).color; }
  openCallChat(r: CallHistoryRow) {
    const c = this.conversations().find((x) => x.id === r.conversationId);
    this.showPage('chats');
    if (c) this.open(c); else this.flash('That chat is no longer available.');
  }
  callBack(r: CallHistoryRow, kind?: 'AUDIO' | 'VIDEO') {
    const o = this.callOther(r);
    this.calls.start(r.conversationId, kind || r.kind, { name: o.name, avatarUrl: o.avatarUrl });
  }

  private callCache = new Map<string, { label: string; video: boolean; missed: boolean; done: boolean }>();
  callOf(m: TcMessage) {
    const key = m.id + ':' + (m.text || '');
    let v = this.callCache.get(key);
    if (v) return v;
    let j: any = {};
    try { j = JSON.parse(m.text || '{}'); } catch { /* old text */ }
    const video = j.kind === 'VIDEO', what = video ? 'Video call' : 'Call';
    const mine = m.senderId === this.meId();
    const label = j.status === 'ENDED' ? `${what} · ${fmtCall(j.durationSec || 0)}`
      : j.status === 'MISSED' ? (mine ? `${what} · no answer` : `Missed ${what.toLowerCase()}`)
      : j.status === 'DECLINED' ? `${what} declined`
      : j.status === 'CANCELLED' ? (mine ? `${what} cancelled` : `Missed ${what.toLowerCase()}`)
      : `${what} in progress`;
    v = { label, video, missed: !mine && (j.status === 'MISSED' || j.status === 'CANCELLED'), done: !['RINGING', 'ONGOING'].includes(j.status) };
    this.callCache.set(key, v);
    return v;
  }

  isMe(m: TcMessage) { return m.senderId === this.meId(); }

  // ── formatting ───────────────────────────────────────────────────────

  lastPreview(c: TcConversation): string {
    const t = this.typing().get(c.id);
    if (t && t.until > Date.now()) return 'typing…';
    const d = c.id !== this.currentId() ? this.drafts.get(c.id) : '';
    if (d) return 'Draft: ' + d;
    const m = c.lastMessage;
    if (!m) return c.isGroup ? 'Group created' : 'Say hello';
    if (m.deleted) return 'Message deleted';
    const who = m.senderId === this.meId() ? 'You: ' : (c.isGroup ? (c.members.find(x => x.userId === m.senderId)?.name.split(' ')[0] || '') + ': ' : '');
    return who + (m.text || fileLabel(m.attachmentType, m.attachmentName));
  }
  timeLabel(iso: string): string {
    const d = new Date(iso), now = new Date();
    const days = Math.floor((new Date(now.toDateString()).getTime() - new Date(d.toDateString()).getTime()) / 86400000);
    if (days === 0) return this.clock(iso);
    if (days === 1) return 'Yesterday';
    if (days < 7) return d.toLocaleDateString([], { weekday: 'short' });
    return this.st().dateFormat === 'mdy' ? d.toLocaleDateString('en-US', { month: 'short', day: '2-digit' }) : d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short' });
  }
  clock(iso: string) { return new Date(iso).toLocaleTimeString(this.st().timeFormat === '24' ? 'en-GB' : 'en-US', { hour: this.st().timeFormat === '24' ? '2-digit' : 'numeric', minute: '2-digit', hour12: this.st().timeFormat !== '24' }); }
  shortDate(iso: string) { const d = new Date(iso); return this.st().dateFormat === 'mdy' ? d.toLocaleDateString('en-US') : d.toLocaleDateString('en-GB'); }
  dayLabel(iso: string) {
    const t = this.timeLabel(iso);
    return /\d:\d/.test(t) ? 'Today' : t === 'Yesterday' ? t : new Date(iso).toLocaleDateString([], { weekday: 'long', day: '2-digit', month: 'short' });
  }
  newDay(i: number) { const ms = this.messages(); return i === 0 || new Date(ms[i].at).toDateString() !== new Date(ms[i - 1].at).toDateString(); }
  continued(i: number) {
    const ms = this.messages();
    if (i === 0 || this.newDay(i) || ms[i].kind === 'SYSTEM' || ms[i - 1].kind === 'SYSTEM' || ms[i].kind === 'CALL' || ms[i - 1].kind === 'CALL') return false;
    return ms[i].senderId === ms[i - 1].senderId && +new Date(ms[i].at) - +new Date(ms[i - 1].at) < 5 * 60000;
  }
  sizeMb(b?: number) { return Math.max(0.1, Math.round(((b || 0) / 1048576) * 10) / 10); }
  isImage(m: TcMessage) { return !!m.attachment && String(m.attachment.type || '').startsWith('image/'); }
  /** Seen when every other member has read up to it. */
  seen(m: TcMessage) {
    const others = (this.current()?.members || []).filter(x => x.userId !== this.meId());
    return others.length > 0 && others.every(x => (x.lastReadMessageId ?? 0) >= m.id);
  }

  /** Text with @mentions, safe inline Markdown (code blocks, inline code, bold, italic, strike), and clickable links. */
  html(text = ''): string {
    const esc = (s: string) => s.replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]!));
    const slots: string[] = [];
    const hold = (h: string) => { const idx = slots.push(h) - 1; return `\u0000SLOT${idx}\u0000`; };
    let out = esc(text);
    // 1. Fenced code blocks ```...```
    out = out.replace(/```(?:\w+\n)?([\s\S]*?)```/g, (_, code) => hold(`<pre class="md-pre"><code>${code.replace(/^\n|\n$/g, '')}</code></pre>`));
    // 2. Inline code `...`
    out = out.replace(/`([^`\n]+)`/g, (_, code) => hold(`<code class="md-code">${code}</code>`));
    // 3. Links (hold so * or _ inside URLs aren't formatted)
    out = out.replace(/(https?:\/\/[^\s<]+)/g, (u) => hold(`<a href="${u}" target="_blank" rel="noopener">${u}</a>`));
    // 4. @mentions
    out = out.replace(/@Everyone\b/g, '<span class="mention">@Everyone</span>');
    const names = (this.current()?.members || []).map(m => esc(m.name)).filter(Boolean).sort((a, b) => b.length - a.length);
    for (const n of names) out = out.split('@' + n).join(`<span class="mention">@${n}</span>`);
    // 5. Bold, italic, strikethrough
    out = out.replace(/\*\*([^\n*]+?)\*\*/g, '<strong>$1</strong>');
    out = out.replace(/(^|[\s(])\*([^\s*\n][^*\n]*?)\*(?=[\s).,!?]|$)/g, '$1<em>$2</em>');
    out = out.replace(/~~([^\n~]+?)~~/g, '<del>$1</del>');
    out = this.mdBlocks(out);
    return out.replace(/\u0000SLOT(\d+)\u0000/g, (_, i) => slots[Number(i)]);
  }
  /** Lines → paragraphs, bullet and numbered lists (nested by indent) and headings, like Teams (21 Dec 2026). */
  private mdBlocks(src: string): string {
    const lines = src.replace(/\r/g, '').split('\n');
    let html = ''; const stack: { tag: 'ul' | 'ol'; ind: number }[] = []; let para: string[] = [];
    const flushPara = () => { if (para.length) { html += `<p>${para.join('<br>')}</p>`; para = []; } };
    const closeTo = (ind: number) => { while (stack.length && stack[stack.length - 1].ind >= ind) { html += `</li></${stack.pop()!.tag}>`; } };
    for (const raw of lines) {
      const li = raw.match(/^(\s*)(?:[-*•◦▪]|(\d{1,3})[.)])\s+(.*)$/);
      if (li) {
        flushPara();
        const ind = li[1].replace(/\t/g, '    ').length; const tag: 'ul' | 'ol' = li[2] ? 'ol' : 'ul';
        const top = stack[stack.length - 1];
        if (!top || ind > top.ind) { html += `<${tag}${tag === 'ol' && li[2] !== '1' ? ` start="${li[2]}"` : ''}><li>`; stack.push({ tag, ind }); }
        else {
          closeTo(ind + 1);
          const t2 = stack[stack.length - 1];
          if (t2 && t2.ind === ind && t2.tag === tag) html += '</li><li>';
          else { if (t2 && t2.ind === ind) html += `</li></${stack.pop()!.tag}>`; html += `<${tag}><li>`; stack.push({ tag, ind }); }
        }
        html += li[3]; continue;
      }
      if (stack.length && /^\s{2,}\S/.test(raw)) { html += '<br>' + raw.trim(); continue; }
      closeTo(-1);
      const h = raw.match(/^(#{1,3})\s+(.*)$/);
      if (h) { flushPara(); html += `<h${h[1].length + 2} class="md-h">${h[2]}</h${h[1].length + 2}>`; continue; }
      if (!raw.trim()) { flushPara(); continue; }
      para.push(raw);
    }
    closeTo(-1); flushPara();
    return html;
  }
  /** Paste from Teams, Word, Outlook or a web page: keep bold, italic, lists and headings as MIRA markdown. */
  private htmlToMd(h: string): string {
    const doc = new DOMParser().parseFromString(h, 'text/html');
    const walk = (n: Node, depth: number): string => {
      if (n.nodeType === 3) return (n.textContent || '').replace(/\s+/g, ' ');
      if (n.nodeType !== 1) return '';
      const el = n as HTMLElement; const tag = el.tagName.toLowerCase();
      if (['style', 'script', 'head', 'meta', 'title'].includes(tag)) return '';
      const kids = (d = depth) => Array.from(el.childNodes).map((c) => walk(c, d)).join('');
      const st = (el.getAttribute('style') || '').toLowerCase();
      if (tag === 'br') return '\n';
      if (/^h[1-6]$/.test(tag)) return `\n\n**${kids().trim()}**\n`;
      if (tag === 'strong' || tag === 'b' || /font-weight:\s*(bold|[6-9]00)/.test(st)) { const t = kids(); return t.trim() ? `**${t.trim()}**${/\s$/.test(t) ? ' ' : ''}` : t; }
      if (tag === 'em' || tag === 'i') { const t = kids(); return t.trim() ? `*${t.trim()}*` : t; }
      if (tag === 'ul' || tag === 'ol') {
        let k = 0;
        return '\n' + Array.from(el.children).filter((c) => c.tagName.toLowerCase() === 'li').map((li) => {
          k++;
          const inner = Array.from(li.childNodes).map((c) => walk(c, depth + 1)).join('');
          const [first, ...rest] = inner.replace(/^\n+/, '').split('\n');
          return '  '.repeat(depth) + (tag === 'ol' ? `${k}. ` : '- ') + first.trim() + (rest.length ? '\n' + rest.filter((r) => r.trim()).join('\n') : '');
        }).join('\n') + '\n';
      }
      if (tag === 'p' || tag === 'div') return `\n${kids()}\n`;
      if (tag === 'a') { const href = el.getAttribute('href') || ''; const t = kids().trim(); return /^https?:/.test(href) && href !== t ? `${t} ${href}` : t; }
      return kids();
    };
    return walk(doc.body, 0).replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  }
  emojiOnly(text = '') { return /^(\p{Extended_Pictographic}|\s|\u200d|\ufe0f)+$/u.test(text) && text.trim().length <= 12; }

  // ── sending ──────────────────────────────────────────────────────────

  send() {
    this.growSoon();
    this.canUndoRewrite.set(false); this.beforeRewrite = null;
    const c = this.current(); const text = this.draft.trim();
    if (!c || !text || this.sending()) return;
    const ed = this.editing();
    if (ed) {
      this.api.edit(ed.id, text).subscribe({ next: m => this.upsert(m), error: e => this.fail(e) });
      this.editing.set(null); this.draft = ''; return;
    }
    this.queue({ conversationId: c.id, text, replyToId: this.replyTo()?.id });
    this.draft = ''; this.replyTo.set(null); this.mentionQuery.set(null);
    this.drafts.delete(c.id); this.storeDrafts();
  }

  /** Adds a bubble right away, then sends it; files report upload progress. */
  private queue(p: { conversationId: number; text: string; replyToId?: number; file?: File }) {
    const item: Pending = {
      tempId: ++tempSeq, conversationId: p.conversationId, text: p.text, replyToId: p.replyToId, file: p.file,
      fileName: p.file?.name, fileSize: p.file?.size,
      preview: p.file && p.file.type.startsWith('image/') ? URL.createObjectURL(p.file) : null,
      progress: 0, status: 'sending',
    };
    this.pending.set([...this.pending(), item]);
    this.scrollDown();
    this.runPending(item);
  }
  private patchPending(tempId: number, patch: Partial<Pending>) { this.pending.set(this.pending().map(x => (x.tempId === tempId ? { ...x, ...patch } : x))); }
  private dropPending(p: Pending) { if (p.preview) URL.revokeObjectURL(p.preview); this.pending.set(this.pending().filter(x => x.tempId !== p.tempId)); }
  private runPending(p: Pending) {
    this.patchPending(p.tempId, { status: 'sending', progress: 0 });
    this.api.sendWithProgress(p.conversationId, p.text, p.replyToId, p.file).subscribe({
      next: ev => {
        if (ev.type === HttpEventType.UploadProgress && ev.total) this.patchPending(p.tempId, { progress: Math.round((ev.loaded / ev.total) * 100) });
        if (ev.type === HttpEventType.Response && ev.body) {
          this.dropPending(p);
          if (p.conversationId === this.currentId()) this.upsert(ev.body); else this.refreshConv(p.conversationId);
        }
      },
      error: e => { this.patchPending(p.tempId, { status: 'failed' }); this.fail(e); },
    });
  }
  retryPending(p: Pending) { this.runPending(p); }
  cancelPending(p: Pending) { this.dropPending(p); }

  onKey(e: KeyboardEvent) {
    const ml = this.mentionList();
    if (ml.length) {
      if (e.key === 'ArrowDown') { e.preventDefault(); this.mentionIndex.set((this.mentionIndex() + 1) % ml.length); return; }
      if (e.key === 'ArrowUp') { e.preventDefault(); this.mentionIndex.set((this.mentionIndex() - 1 + ml.length) % ml.length); return; }
      if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); this.pickMention(ml[this.mentionIndex()].name); return; }
      if (e.key === 'Escape') { this.mentionQuery.set(null); return; }
    }
    if ((e.metaKey || e.ctrlKey) && ['b', 'i', 'e'].includes(e.key.toLowerCase())) {
      const el = e.target as HTMLTextAreaElement | null;
      if (el) {
        e.preventDefault();
        const wrap = e.key.toLowerCase() === 'b' ? '**' : e.key.toLowerCase() === 'i' ? '*' : '`';
        const s = el.selectionStart ?? this.draft.length, en = el.selectionEnd ?? this.draft.length;
        const sel = this.draft.slice(s, en);
        this.draft = this.draft.slice(0, s) + wrap + sel + wrap + this.draft.slice(en);
        setTimeout(() => { el.focus(); el.setSelectionRange(s + wrap.length, en + wrap.length); });
        return;
      }
    }
    if (e.key === 'Enter' && (this.st().enterToSend ? !e.shiftKey : (e.ctrlKey || e.metaKey))) { e.preventDefault(); this.send(); return; }
    if (e.key === 'Escape') { this.editing.set(null); this.replyTo.set(null); return; }
    const c = this.current();
    if (c?.member && Date.now() - this.typingSentAt > 3000) { this.typingSentAt = Date.now(); this.api.typing(c.id).subscribe({ error: () => {} }); }
  }

  pickFile() { this.fileInput?.nativeElement.click(); }
  onFile(e: Event) {
    const input = e.target as HTMLInputElement; const fs = Array.from(input.files || []); input.value = '';
    this.uploadAll(fs);
  }
  /** Paste a screenshot or file straight into the message box. */
  onPaste(e: ClipboardEvent) {
    const fs = Array.from(e.clipboardData?.files || []);
    if (fs.length) { e.preventDefault(); this.uploadAll(fs); return; }
    const h = e.clipboardData?.getData('text/html') || '';
    if (h && /<(b|strong|li|h[1-6]|em|i)\b|font-weight/i.test(h)) {
      const md = this.htmlToMd(h); if (!md) return;
      e.preventDefault();
      const el = e.target as HTMLTextAreaElement; const a = el.selectionStart ?? this.draft.length, b = el.selectionEnd ?? a;
      this.draft = this.draft.slice(0, a) + md + this.draft.slice(b);
      setTimeout(() => { el.selectionStart = el.selectionEnd = a + md.length; this.onDraftInput(); });
    }
  }
  onDragOver(e: DragEvent) { if (this.current()?.member && e.dataTransfer?.types.includes('Files')) { e.preventDefault(); this.dragging.set(true); } }
  onDragLeave(e: DragEvent) { if (!(e.currentTarget as HTMLElement).contains(e.relatedTarget as Node)) this.dragging.set(false); }
  onDrop(e: DragEvent) {
    e.preventDefault(); this.dragging.set(false);
    if (this.current()?.member) this.uploadAll(Array.from(e.dataTransfer?.files || []));
  }
  /** Picked, pasted or dropped files open the preview first (like WhatsApp). */
  private uploadAll(files: File[]) {
    if (!this.current() || !files.length) return;
    const big = files.filter(f => f.size / 1048576 > MAX_FILE_MB);
    this.error.set(big.length ? `${big.map(f => f.name).join(', ')} ${big.length > 1 ? 'are' : 'is'} over ${MAX_FILE_MB} MB and can't be sent.` : '');
    const textExt = /\.(txt|md|csv|json|xml|yaml|yml|log|js|ts|tsx|jsx|html|css|scss|py|sql|sh|env)$/i;
    const add = files.filter(f => f.size / 1048576 <= MAX_FILE_MB).map(f => {
      const ext = (f.name.split('.').pop() || 'FILE').toUpperCase().slice(0, 5);
      const isImg = f.type.startsWith('image/');
      const isPdf = f.type === 'application/pdf' || /\.pdf$/i.test(f.name);
      const isVid = f.type.startsWith('video/');
      const isAud = f.type.startsWith('audio/');
      const isTxt = f.type.startsWith('text/') || textExt.test(f.name);
      const kind: 'image' | 'pdf' | 'video' | 'audio' | 'text' | 'doc' = isImg ? 'image' : isPdf ? 'pdf' : isVid ? 'video' : isAud ? 'audio' : isTxt ? 'text' : 'doc';
      const url = (isImg || isPdf || isVid || isAud) ? URL.createObjectURL(f) : null;
      const safeUrl = isPdf && url ? this.sanitizer.bypassSecurityTrustResourceUrl(`${url}#toolbar=0&navpanes=0&view=FitH`) : null;
      const item: { file: File; kind: 'image' | 'pdf' | 'video' | 'audio' | 'text' | 'doc'; url: string | null; safeUrl?: SafeResourceUrl | null; textPreview?: string | null; ext: string } = { file: f, kind, url, safeUrl, textPreview: null, ext };
      if (isTxt) {
        f.slice(0, 8192).text().then(t => {
          item.textPreview = t;
          this.staged.set([...this.staged()]);
        }).catch(() => {});
      }
      return item;
    });
    if (!add.length) return;
    const all = [...this.staged(), ...add].slice(0, 10);
    if (this.staged().length + add.length > 10) this.flash('Up to 10 files at a time.');
    if (!this.staged().length) { this.caption = this.draft.trim(); this.draft = ''; }
    this.staged.set(all);
    this.stagedIndex.set(Math.min(this.staged().length - 1, all.length - add.length));
  }
  removeStaged(i: number) {
    const list = [...this.staged()]; const [x] = list.splice(i, 1);
    if (x?.url) URL.revokeObjectURL(x.url);
    this.staged.set(list); this.stagedIndex.set(Math.max(0, Math.min(this.stagedIndex(), list.length - 1)));
    if (!list.length) this.cancelStaged();
  }
  cancelStaged() {
    this.staged().forEach(x => x.url && URL.revokeObjectURL(x.url));
    if (this.caption && !this.draft) this.draft = this.caption;
    this.staged.set([]); this.caption = '';
  }
  sendStaged() {
    const list = this.staged(); if (!list.length) return;
    const caption = this.caption.trim();
    list.forEach(x => x.url && URL.revokeObjectURL(x.url));
    this.staged.set([]); this.caption = '';
    this.sendFiles(list.map(x => x.file), caption);
  }
  onCaptionKey(e: KeyboardEvent) { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); this.sendStaged(); } if (e.key === 'Escape') this.cancelStaged(); }

  // ── photo viewer ────────────────────────────────────────────────────

  openViewer(m: TcMessage, e?: Event) {
    if (!m.attachment) return;
    e?.preventDefault();
    this.viewer.set({ url: m.attachment.url, name: m.attachment.name, senderId: m.senderId, at: m.at });
  }
  stepViewer(d: number) {
    const v = this.viewer(); const imgs = this.chatImages(); if (!v || !imgs.length) return;
    const i = imgs.findIndex(m => m.attachment!.url === v.url);
    const n = imgs[(i + d + imgs.length) % imgs.length];
    this.openViewer(n);
  }
  viewerPos = computed(() => { const v = this.viewer(); const imgs = this.chatImages(); const i = imgs.findIndex(m => m.attachment!.url === v?.url); return i < 0 ? '' : `${i + 1} of ${imgs.length}`; });
  onViewerKey(e: KeyboardEvent) {
    if (!this.viewer()) return;
    if (e.key === 'Escape') this.viewer.set(null);
    if (e.key === 'ArrowRight') this.stepViewer(1);
    if (e.key === 'ArrowLeft') this.stepViewer(-1);
  }

  /** Up to 10 files at once, each its own message; the caption goes with the first. */
  private sendFiles(files: File[], caption: string) {
    const c = this.current();
    if (!c || !files.length) return;
    const replyToId = this.replyTo()?.id;
    files.slice(0, 10).forEach((f, i) => this.queue({ conversationId: c.id, text: i === 0 ? caption : '', replyToId: i === 0 ? replyToId : undefined, file: f }));
    this.replyTo.set(null);
  }

  insertMention() { this.insertText((this.draft && !this.draft.endsWith(' ') ? ' ' : '') + '@'); this.onDraftInput(); }
  /** Watches the text before the cursor for "@name" to show suggestions. */
  /** Message box grows with the text like Teams (up to about half the screen); long text puts the buttons on their own row. */
  composeTall = signal(false);
  autoGrow() {
    const el = this.box?.nativeElement; if (!el) return;
    el.style.height = 'auto';
    const max = Math.round(window.innerHeight * 0.45);
    el.style.height = Math.min(el.scrollHeight, max) + 'px';
    el.style.overflowY = el.scrollHeight > max ? 'auto' : 'hidden';
    const tall = !!(this.draft || '').trim() && (el.scrollHeight > 46 || (this.draft || '').includes('\n'));
    if (tall !== this.composeTall()) { this.composeTall.set(tall); setTimeout(() => this.autoGrow()); }
  }
  private growSoon() { setTimeout(() => this.autoGrow()); }
  /** Any change to the draft (edit, cancel edit, send, rewrite, paste) resizes the box. */
  private grownFor: string | null = null;
  ngDoCheck() { if (this.draft !== this.grownFor) { this.grownFor = this.draft; this.growSoon(); } }
  onDraftInput() {
    this.growSoon();
    if (!this.draft.trim() && this.canUndoRewrite()) this.canUndoRewrite.set(false);
    const el = this.box?.nativeElement; const pos = el?.selectionStart ?? this.draft.length;
    const m = /(?:^|\s)@([^\s@]{0,30})$/.exec(this.draft.slice(0, pos));
    this.mentionQuery.set(m ? m[1] : null); this.mentionIndex.set(0);
  }
  pickMention(name: string) {
    const el = this.box?.nativeElement; const pos = el?.selectionStart ?? this.draft.length;
    const before = this.draft.slice(0, pos).replace(/@([^\s@]{0,30})$/, '@' + name + ' ');
    this.draft = before + this.draft.slice(pos);
    this.mentionQuery.set(null);
    setTimeout(() => { el?.focus(); el?.setSelectionRange(before.length, before.length); });
  }
  private insertText(t: string) {
    const el = this.box?.nativeElement;
    const a = el?.selectionStart ?? this.draft.length, b = el?.selectionEnd ?? a;
    this.draft = this.draft.slice(0, a) + t + this.draft.slice(b);
    setTimeout(() => { el?.focus(); el?.setSelectionRange(a + t.length, a + t.length); });
  }
  toggleEmoji(target: 'compose' | number) { this.emojiFor.set(this.emojiFor() === target ? null : target); }
  pickEmoji(e: string) {
    const t = this.emojiFor();
    if (typeof t === 'number') { const m = this.messages().find(x => x.id === t); if (m) this.react(m, e); this.emojiFor.set(null); }
    else this.insertText(e);
  }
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

  exitOrgView() { if (this.orgView()) this.toggleOrgView(); this.page.set('chats'); this.filter.set('all'); }
  toggleOrgView() { this.orgView.set(!this.orgView()); this.loadList(); }

  /** Chats with a mute / favourite / archive / read change on its way: their row shows a spinner (21 Dec 2026). */
  busyConvs = signal<Set<number>>(new Set());
  private busy(id: number, on: boolean) { const s = new Set(this.busyConvs()); on ? s.add(id) : s.delete(id); this.busyConvs.set(s); }
  private track<T>(id: number, obs: import('rxjs').Observable<T>) { this.busy(id, true); return obs.pipe(finalize(() => this.busy(id, false))); }
  toggleMute() { this.muteChat(this.current()); }
  muteChat(c: TcConversation | null) {
    if (!c) return;
    this.track(c.id, this.api.settings(c.id, { muted: !c.muted })).subscribe({ next: x => { this.replaceConv(x); this.flash(x.muted ? 'Chat muted' : 'Notifications on'); }, error: e => this.fail(e) });
  }
  togglePin(c: TcConversation | null = this.current()) {
    if (!c?.member) return;
    this.track(c.id, this.api.settings(c.id, { pinned: !c.pinned })).subscribe({ next: x => this.replaceConv(x), error: e => this.fail(e) });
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
  private replaceConv(x: TcConversation) { const y = this.keepReads(x); this.conversations.set(this.conversations().map(c => (c.id === x.id ? y : c))); }
  /** Read positions only move forward: an older server reply must not undo a live "read" event. */
  private keepReads(fresh: TcConversation): TcConversation {
    const old = this.conversations().find(x => x.id === fresh.id);
    if (!old) return fresh;
    return { ...fresh, members: fresh.members.map(m => {
      const prev = old.members.find(o => o.userId === m.userId)?.lastReadMessageId ?? 0;
      return { ...m, lastReadMessageId: Math.max(prev, m.lastReadMessageId ?? 0) };
    }) };
  }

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

  // ── top search ───────────────────────────────────────────────────────

  onSearchInput(v: string) {
    this.search.set(v); this.searchOpen.set(!!v.trim()); this.searchIndex.set(0);
    clearTimeout(this.msgSearchT);
    const q = v.trim();
    if (q.length < 2) { this.msgHits.set([]); return; }
    this.msgSearchT = setTimeout(() => this.api.searchAll(q).subscribe({ next: r => { if (this.search().trim() === q) this.msgHits.set(r); }, error: () => {} }), 300);
  }
  msgHits = signal<TcGlobalHit[]>([]);
  private msgSearchT: any;
  convTitle(id: number) { const c = this.conversations().find(x => x.id === id); return c ? this.title(c) : 'Chat'; }
  openHit(h: TcGlobalHit) { this.clearSearch(); this.jumpTo(h.conversationId, h.id); }
  closeSearch() { this.searchOpen.set(false); }
  clearSearch() { this.search.set(''); this.searchOpen.set(false); }
  onSearchKey(e: KeyboardEvent) {
    const n = this.searchCount();
    if (e.key === 'Escape') { this.clearSearch(); (e.target as HTMLElement).blur(); return; }
    if (!n) return;
    if (e.key === 'ArrowDown') { e.preventDefault(); this.searchIndex.set((this.searchIndex() + 1) % n); }
    if (e.key === 'ArrowUp') { e.preventDefault(); this.searchIndex.set((this.searchIndex() - 1 + n) % n); }
    if (e.key === 'Enter') {
      e.preventDefault();
      const i = this.searchIndex(); const ppl = this.searchPeople();
      if (i < ppl.length) this.chatWith(ppl[i].userId); else this.pickGroup(this.searchGroups()[i - ppl.length]);
    }
  }
  /** Open the 1:1 chat with this person, starting it if needed. */
  chatWith(userId: number) {
    this.clearSearch();
    const existing = this.conversations().find(c => !c.isGroup && c.member && c.members.some(m => m.userId === userId));
    if (existing) { this.open(existing); return; }
    this.api.create({ userIds: [userId] }).subscribe({
      next: c => { this.conversations.set([c, ...this.conversations().filter(x => x.id !== c.id)]); this.open(c); },
      error: e => this.fail(e),
    });
  }
  pickGroup(c?: TcConversation) { if (!c) return; this.clearSearch(); this.open(c); }
  highlight(name: string): string {
    const esc = (t: string) => t.replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]!));
    const q = this.search().trim(); const i = name.toLowerCase().indexOf(q.toLowerCase());
    if (!q || i < 0) return esc(name);
    return esc(name.slice(0, i)) + '<b>' + esc(name.slice(i, i + q.length)) + '</b>' + esc(name.slice(i + q.length));
  }
  toggleSection(k: string) { const s = new Set(this.collapsed()); if (s.has(k)) s.delete(k); else s.add(k); this.collapsed.set(s); }
  personView(p: TcPerson) { return this.view(p); }

  focusSearch() { (document.querySelector('.search-wrap input') as HTMLInputElement | null)?.focus(); }

  // ── inline new chat ──────────────────────────────────────────────────

  startCompose() {
    this.emojiFor.set(null);
    this.composing.set(true); this.mobileDetail.set(true); this.currentId.set(null); this.messages.set([]);
    this.toPicked.set([]); this.toQuery.set(''); this.newGroupName = ''; this.clearNewPhoto(); this.draft = ''; this.toOpen.set(true);
    setTimeout(() => (document.querySelector('.to-input') as HTMLInputElement | null)?.focus());
  }
  cancelCompose() { this.composing.set(false); this.mobileDetail.set(false); const f = this.conversations()[0]; if (f) this.open(f, false); }
  backToList() {
    this.mobileDetail.set(false);
    this.showSide.set(false);
    if (this.composing()) { this.composing.set(false); const f = this.conversations()[0]; if (f) this.open(f, false); }
  }
  addTo(p: TcPerson) { this.toPicked.set([...this.toPicked(), p]); this.toQuery.set(''); this.toIndex.set(0); }
  removeTo(id: number) { this.toPicked.set(this.toPicked().filter(p => p.userId !== id)); }
  onToKey(e: KeyboardEvent) {
    const list = this.toMatches();
    if (e.key === 'ArrowDown') { e.preventDefault(); this.toIndex.set(Math.min(this.toIndex() + 1, list.length - 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); this.toIndex.set(Math.max(this.toIndex() - 1, 0)); }
    else if (e.key === 'Enter' && list[this.toIndex()]) { e.preventDefault(); this.addTo(list[this.toIndex()]); }
    else if (e.key === 'Backspace' && !this.toQuery() && this.toPicked().length) this.toPicked.set(this.toPicked().slice(0, -1));
    else if (e.key === 'Escape') this.toOpen.set(false);
  }
  /** First message: reuse the 1:1 if it exists, else create the chat or group, then send. */
  createGroupOnly() {
    const ppl = this.toPicked();
    if (ppl.length < 2 || this.sending()) return;
    const text = this.draft.trim();
    if (text) { this.sendFirst(); return; }
    this.sending.set(true);
    const name = this.newGroupName.trim() || ppl.map(p => p.name.split(' ')[0]).join(', ');
    const photo = this.newGroupPhoto();
    const finish = (c: TcConversation) => {
      this.sending.set(false);
      this.composing.set(false);
      this.conversations.set([c, ...this.conversations().filter(x => x.id !== c.id)]);
      this.open(c);
      this.flash(`Created "${this.title(c)}"`);
    };
    this.api.create({ userIds: ppl.map(p => p.userId), isGroup: true, name }).subscribe({
      next: c => {
        if (!photo) { finish(c); return; }
        this.photoUploading.set(photo.url);
        this.api.setPhoto(c.id, photo.file).subscribe({
          next: x => { this.photoUploading.set(null); this.clearNewPhoto(); finish(x); },
          error: () => { this.photoUploading.set(null); this.clearNewPhoto(); this.flash('Group created, but the photo did not upload.'); finish(c); },
        });
      },
      error: e => { this.sending.set(false); this.fail(e); },
    });
  }
  sendFirst() {
    const ppl = this.toPicked(); const text = this.draft.trim();
    if (!ppl.length) { this.flash('Add at least one person in To.'); return; }
    if (!text || this.sending()) return;
    const isGroup = ppl.length > 1;
    const existing = !isGroup && this.conversations().find(c => !c.isGroup && c.member && c.members.some(m => m.userId === ppl[0].userId));
    const go = (c: TcConversation) => {
      this.api.send(c.id, text).subscribe({
        next: () => { this.sending.set(false); this.draft = ''; this.composing.set(false);
          this.conversations.set([c, ...this.conversations().filter(x => x.id !== c.id)]); this.open(c); },
        error: e => { this.sending.set(false); this.fail(e); },
      });
    };
    this.sending.set(true);
    if (existing) { go(existing); return; }
    const name = this.newGroupName.trim() || (isGroup ? ppl.map(p => p.name.split(' ')[0]).join(', ') : undefined);
    const photo = isGroup ? this.newGroupPhoto() : null;
    this.api.create({ userIds: ppl.map(p => p.userId), isGroup, name }).subscribe({
      next: c => {
        if (!photo) { go(c); return; }
        this.photoUploading.set(photo.url);
        this.api.setPhoto(c.id, photo.file).subscribe({
          next: x => { this.photoUploading.set(null); this.clearNewPhoto(); go(x); },
          error: () => { this.photoUploading.set(null); this.clearNewPhoto(); this.flash('Group created, but the photo did not upload. Try again from the side panel.'); go(c); },
        });
      },
      error: e => { this.sending.set(false); this.fail(e); },
    });
  }
  pickNewPhoto() { this.newPhotoInput?.nativeElement.click(); }
  onNewPhoto(e: Event) {
    const input = e.target as HTMLInputElement; const f = input.files?.[0]; input.value = '';
    if (!f) return;
    if (!f.type.startsWith('image/')) { this.flash('Pick an image file.'); return; }
    if (f.size > 5 * 1048576) { this.flash('Group photos can be up to 5 MB.'); return; }
    this.clearNewPhoto(); this.newGroupPhoto.set({ file: f, url: URL.createObjectURL(f) });
  }
  clearNewPhoto() { const p = this.newGroupPhoto(); if (p) URL.revokeObjectURL(p.url); this.newGroupPhoto.set(null); }

  // ── profiles ────────────────────────────────────────────────────────

  /** Click a person: in a 1:1 with them, open the side panel; otherwise show their profile card. */
  clickPerson(userId: number, e?: Event) {
    e?.stopPropagation();
    const c = this.current();
    if (c && !c.isGroup && this.other(c).id === userId && !this.showSide()) { this.showSide.set(true); return; }
    this.openProfile(userId);
  }
  openProfile(userId: number) {
    this.profileLoading.set(true);
    this.profileCard.set({ userId, name: this.person(userId).name.replace(' (you)', ''), avatarUrl: this.person(userId).avatarUrl, designation: this.person(userId).designation,
      department: '', office: '', email: '', online: this.person(userId).presence === 'online', manager: null, fullAccess: false });
    this.api.profile(userId).subscribe({
      next: p => { this.profileCard.set(p); this.profileLoading.set(false); },
      error: e => { this.profileLoading.set(false); this.profileCard.set(null); this.fail(e); },
    });
  }
  messageFromProfile(p: TcProfile) { this.profileCard.set(null); if (p.userId !== this.meId()) this.chatWith(p.userId); }
  copyProfileField(value: string, label: string) {
    navigator.clipboard?.writeText(value);
    this.flash(`${label} copied`);
  }
  onDocEsc() {
    if (this.pdfViewer()) { this.pdfViewer.set(null); return; }
    if (this.schedModal()) { this.schedModal.set(null); return; }
    if (this.remindModal()) { this.remindModal.set(null); return; }
    if (this.quickOpen()) { this.quickOpen.set(false); return; }
    if (this.profileCard()) this.profileCard.set(null);
  }

  // ── delete group ────────────────────────────────────────────────────

  deleteGroup() {
    const c = this.current(); if (!c) return;
    this.api.deleteGroup(c.id).subscribe({
      next: () => { this.confirmDelete.set(false); this.flash(`${this.title(c)} was deleted`); this.conversations.set(this.conversations().filter(x => x.id !== c.id)); this.currentId.set(null); this.loadList(); },
      error: e => { this.confirmDelete.set(false); this.fail(e); },
    });
  }

  onComposeFirstKey(e: KeyboardEvent) { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); this.sendFirst(); } }

  // ── Activity / Files pages ───────────────────────────────────────────

  showPage(p: 'chats' | 'activity' | 'files' | 'settings' | 'calls' | 'saved' | 'meet') {
    this.page.set(p);
    this.mobileDetail.set(false);
    this.showSide.set(false);
    if (p === 'chats' && this.orgView()) this.toggleOrgView();
    if (p === 'activity') { this.activitySeenAtOpen.set(this.activitySeen()); this.loadActivity(); this.markActivitySeen(); }
    if (p === 'files') this.loadFiles();
    if (p === 'calls') this.loadCalls();
  }
  private activityPrimed = false;
  loadActivity() {
    if (!this.activity().length) this.loadingActivity.set(true);
    this.api.activity().subscribe({ next: a => {
      const first = !this.activityPrimed; this.activityPrimed = true;
      for (const x of a) {
        const key = `${x.type}-${x.messageId}-${x.from.userId}`;
        if (this.seenActivity.has(key)) continue;
        this.seenActivity.add(key);
        if (first || x.type === 'reaction' || this.quiet()) continue;
        const mode = this.st().notifyMentions;
        if (mode !== 'banner') continue;
        const what = x.type === 'mention' ? 'mentioned you' : 'replied to you';
        this.showNotice({ conversationId: x.conversationId, messageId: x.messageId, userId: x.from.userId, text: `${x.from.name} ${what}${x.text ? ': ' + x.text.slice(0, 60) : ''}` });
        this.desktopNote(`${x.from.name} ${what}`, x.text || '', () => this.jumpTo(x.conversationId, x.messageId), `act-${x.messageId}`);
      }
      this.activity.set(a); this.loadingActivity.set(false); if (this.page() === 'activity') this.markActivitySeen();
    }, error: () => this.loadingActivity.set(false) });
  }
  private markActivitySeen() { const t = Date.now(); this.activitySeen.set(t); localStorage.setItem('miraChatActivitySeen', String(t)); }
  loadFiles() {
    this.loadingPage.set(true);
    this.api.files().subscribe({ next: f => { this.allFiles.set(f); this.loadingPage.set(false); }, error: () => { this.loadingPage.set(false); this.flash('Could not load files.'); } });
  }
  activityLabel(a: TcActivity) {
    const where = a.group ? ` in ${a.group}` : '';
    return a.type === 'mention' ? `mentioned you${where}` : a.type === 'reply' ? `replied to you${where}` : `reacted ${a.emoji} to your message${where}`;
  }
  isNewActivity(a: TcActivity) { return +new Date(a.at) > this.activitySeenAtOpen(); }
  activityCount(k: 'mention' | 'reply' | 'reaction') { return this.activity().filter(a => a.type === k).length; }
  /** Groups a list into Today / Yesterday / weekday / date sections, newest first. */
  private byDay<T>(list: T[], at: (x: T) => string) {
    const out: { label: string; items: T[] }[] = [];
    for (const x of list) {
      const t = this.timeLabel(at(x)); const label = /\d:\d/.test(t) ? 'Today' : t === 'Yesterday' ? t : new Date(at(x)).toLocaleDateString([], { weekday: 'long', day: '2-digit', month: 'short' });
      const last = out[out.length - 1];
      if (last?.label === label) last.items.push(x); else out.push({ label, items: [x] });
    }
    return out;
  }
  fileExt(f: { name: string }) { const m = /\.([a-z0-9]{1,5})$/i.exec(f.name || ''); return m ? m[1].toUpperCase() : 'FILE'; }

  // ── top bar ─────────────────────────────────────────────────────────

  private trackVisit(id: number) {
    if (this.navigating) { this.navigating = false; return; }
    if (this.visited[this.visitPos] === id) return;
    this.visited = [...this.visited.slice(0, this.visitPos + 1), id].slice(-50);
    this.visitPos = this.visited.length - 1;
    this.syncNav();
  }
  private syncNav() { this.canBack.set(this.visitPos > 0); this.canForward.set(this.visitPos < this.visited.length - 1); }
  goVisit(d: number) {
    let pos = this.visitPos + d;
    while (pos >= 0 && pos < this.visited.length && !this.conversations().some(c => c.id === this.visited[pos])) pos += d;
    const c = this.conversations().find(x => x.id === this.visited[pos]);
    if (!c) return;
    this.visitPos = pos; this.navigating = true; this.page.set('chats'); this.open(c); this.syncNav();
  }
  markAllRead() {
    this.menuOpen.set(false);
    const list = this.conversations().filter(c => c.member && c.unread > 0);
    for (const c of list) { const id = c.lastMessage?.id; if (id) this.api.read(c.id, id).subscribe({ error: () => {} }); }
    this.conversations.set(this.conversations().map(c => (c.member ? { ...c, unread: 0 } : c)));
    this.flash(list.length ? `Marked ${list.length} chat${list.length > 1 ? 's' : ''} as read` : 'Nothing unread');
  }
  toggleSound() { const on = !this.st().sound; this.setSetting('sound', on); if (on) this.playSound(true); }
  askNotifications() {
    if (!('Notification' in window)) return;
    Notification.requestPermission().then(p => { this.notifPerm.set(p); this.flash(p === 'granted' ? 'Desktop notifications are on' : 'Notifications are blocked. Allow them from the lock icon in the address bar.'); });
  }

  isImageFile(f: TcFile) { return String(f.type || '').startsWith('image/'); }

  /** Opens a chat and scrolls to one message, loading older pages if needed. */
  // ── drafts kept per chat (21 Dec 2026) ───────────────────────────────

  private drafts = new Map<number, string>(Object.entries(JSON.parse(localStorage.getItem('miraChatDrafts') || '{}')).map(([k, v]) => [Number(k), String(v)]));
  private saveDraft() {
    const id = this.currentId(); if (!id || this.editing()) return;
    const t = this.draft.trim();
    if (t) this.drafts.set(id, this.draft); else this.drafts.delete(id);
    this.storeDrafts();
  }
  private storeDrafts() { localStorage.setItem('miraChatDrafts', JSON.stringify(Object.fromEntries(this.drafts))); }

  // ── voice notes (21 Dec 2026) ───────────────────────────────────────

  recording = signal(false);
  recSeconds = signal(0);
  private recorder?: MediaRecorder;
  private recChunks: Blob[] = [];
  private recTimer: any;
  private recStream?: MediaStream;
  private recSend = false;
  isAudio(m: { attachment?: { type: string } | null }) { return !!m.attachment && String(m.attachment.type || '').startsWith('audio/'); }
  recClock() { const s = this.recSeconds(); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; }
  async startRecord() {
    const c = this.current(); if (!c || this.recording()) return;
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') { this.flash('This browser cannot record audio.'); return; }
    try { this.recStream = await navigator.mediaDevices.getUserMedia({ audio: true }); }
    catch { this.flash('Allow the microphone for MIRA to send voice messages.'); return; }
    const type = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg'].find(t => MediaRecorder.isTypeSupported(t)) || '';
    this.recorder = new MediaRecorder(this.recStream, type ? { mimeType: type } : undefined);
    this.recChunks = []; this.recSend = false;
    const convId = c.id;
    this.recorder.ondataavailable = ev => { if (ev.data.size) this.recChunks.push(ev.data); };
    this.recorder.onstop = () => {
      this.recStream?.getTracks().forEach(t => t.stop()); this.recStream = undefined;
      clearInterval(this.recTimer); this.recording.set(false);
      if (!this.recSend || !this.recChunks.length || this.recSeconds() < 1) return;
      const mime = (this.recorder?.mimeType || 'audio/webm').split(';')[0];
      const ext = mime.includes('mp4') ? 'm4a' : mime.includes('ogg') ? 'ogg' : 'webm';
      const stamp = new Date().toTimeString().slice(0, 5).replace(':', '.');
      const file = new File(this.recChunks, `Voice message ${stamp}.${ext}`, { type: mime });
      this.queue({ conversationId: convId, text: '', file });
    };
    this.recSeconds.set(0); this.recording.set(true);
    this.recorder.start(250);
    this.recTimer = setInterval(() => { this.recSeconds.set(this.recSeconds() + 1); if (this.recSeconds() >= 300) this.stopRecord(true); }, 1000);
  }
  /** Browser recordings (webm) carry no length, so the player shows 0:00. Seeking to the end once makes it read the real length. */
  fixDuration(e: Event) {
    const a = e.target as HTMLAudioElement;
    if (a.duration !== Infinity && !isNaN(a.duration)) return;
    const back = () => { a.removeEventListener('timeupdate', back); a.currentTime = 0; };
    a.addEventListener('timeupdate', back);
    a.currentTime = 1e101;
  }
  stopRecord(send: boolean) { this.recSend = send; if (this.recorder?.state === 'recording') this.recorder.stop(); }
  cancelRecord() { if (this.recording()) this.stopRecord(false); }

  // ── pinned message (21 Dec 2026) ─────────────────────────────────────

  pinnedMsg = signal<TcPin | null>(null);
  canPin = computed(() => { const c = this.current(); return !!c?.member && (!c.isGroup || !c.onlyOwnersSend || this.amOwner() || this.isSuper()); });
  pinMessage(m: TcMessage | null) {
    const c = this.current(); if (!c) return;
    this.api.pin(c.id, m ? m.id : null).subscribe({ next: p => { this.pinnedMsg.set(p); this.flash(m ? 'Message pinned' : 'Message unpinned'); }, error: e => this.fail(e) });
  }
  pinLabel(p: TcPin) { return p.text || (p.attachment ? (String(p.attachment.type).startsWith('image/') ? 'Photo' : String(p.attachment.type).startsWith('audio/') ? 'Voice message' : p.attachment.name) : ''); }

  // ── message info: who has seen it (21 Dec 2026) ───────────────────────

  info = signal<TcInfo | null>(null);
  infoMsg = signal<TcMessage | null>(null);
  openInfo(m: TcMessage) {
    this.infoMsg.set(m); this.info.set(null);
    this.api.info(m.id).subscribe({ next: r => this.info.set(r), error: e => { this.infoMsg.set(null); this.fail(e); } });
  }
  closeInfo() { this.infoMsg.set(null); this.info.set(null); }
  infoPerson(p: { userId: number; name: string; avatarUrl: string | null }) { return { ...p, color: this.colorFor(p.userId), initials: this.initials(p.name) }; }

  // ── link previews (21 Dec 2026) ─────────────────────────────────────

  private links = signal(new Map<string, TcLink | null>());
  private asked = new Set<string>();
  // ── Meeting invites in chat (21 Dec 2026): Accept / Maybe / Decline + Open on the host's invite message ──
  private meetApi = inject(MeetingsService);
  private meetAsked = new Set<string>();
  private meetAnswers = signal(new Map<string, { id: number; status: string; rsvp: Rsvp }>());
  loadMeetAnswers() {
    this.meetApi.myAnswers().subscribe({ next: (r) => this.meetAnswers.set(new Map((r || []).map((x) => [x.code, x]))), error: () => undefined });
  }
  meetInvite(m: TcMessage): { code: string; id: number | null; rsvp: Rsvp | null; mine: boolean; cancelled: boolean } | null {
    if (!m.text || m.deletedBy || !m.text.startsWith('📅')) return null;
    const code = /Meeting ID: (\d{9})/.exec(m.text)?.[1];
    if (!code) return null;
    const a = this.meetAnswers().get(code);
    const mine = m.senderId === this.meId();
    if (!mine && !a) {
      // A new invite since the answers were loaded: fetch once for this meeting ID.
      if (!this.meetAsked.has(code)) { this.meetAsked.add(code); setTimeout(() => this.loadMeetAnswers(), 300); }
      return null;
    }
    return { code, id: a?.id ?? null, rsvp: a?.rsvp ?? null, mine, cancelled: a?.status === 'CANCELLED' };
  }
  answerInvite(code: string, answer: Rsvp, ev?: Event) {
    ev?.stopPropagation();
    let note = '';
    if (answer === 'DECLINED') { const n = prompt('Decline this meeting?\n\nNote for the host (optional):', ''); if (n === null) return; note = n.trim(); }
    this.meetApi.rsvpByCode(code, answer, note).subscribe({
      next: () => { const map = new Map(this.meetAnswers()); const a = map.get(code); if (a) map.set(code, { ...a, rsvp: answer }); this.meetAnswers.set(map); this.flash(answer === 'ACCEPTED' ? 'Accepted' : answer === 'MAYBE' ? 'Marked as maybe' : 'Declined'); },
      error: (e) => this.flash(e?.error?.message || 'Could not save your answer.'),
    });
  }
  openInvite(inv: { id: number | null }, ev?: Event) {
    ev?.stopPropagation();
    if (inv.id) this.meetFocus.set(inv.id);
    this.showPage('meet');
  }
  linkFor(m: TcMessage): TcLink | null {
    if (!m.text || m.attachment || m.deletedBy) return null;
    if (m.text.startsWith('📅') && /Meeting ID: \d{9}/.test(m.text)) return null;
    const url = /(https?:\/\/[^\s<]+)/.exec(m.text)?.[1]?.replace(/[).,!?]+$/, '');
    if (!url) return null;
    if (!this.asked.has(url)) {
      this.asked.add(url);
      this.api.linkPreview(url).subscribe({ next: r => { if (r) { const n = new Map(this.links()); n.set(url, r); this.links.set(n); } }, error: () => {} });
    }
    return this.links().get(url) || this.miraFallbackLink(url);
  }
  private miraFallbackLink(url: string): TcLink | null {
    let u: URL;
    try { u = new URL(url); } catch { return null; }
    if (u.origin !== location.origin) return null;
    const p = u.pathname.replace(/\/+$/, '') || '/';
    const routes: [RegExp, string, string, string, string][] = [
      [/^\/crm\/tickets/, 'MIRA · Helpdesk', 'Support Tickets', 'View and manage helpdesk tickets', 'ticket'],
      [/^\/crm\/leads/, 'MIRA · CRM', 'Leads Pipeline', 'View leads and customer inquiries', 'crm'],
      [/^\/projects/, 'MIRA · Projects', 'Project Workspace', 'Tasks, timelines, and deliverables', 'project'],
      [/^\/vault/, 'MIRA · Document Vault', 'Document Vault', 'Official policies, folders, and files', 'vault'],
      [/^\/employees\/letterhead/, 'MIRA · Employees', 'Letterhead', 'Official letters on company letterhead', 'doc'],
      [/^\/employees\/onboarding/, 'MIRA · Employees', 'Onboarding', 'New hires and onboarding checklists', 'employee'],
      [/^\/employees/, 'MIRA · Employees', 'Employee Directory', 'Profiles, org chart, and employee records', 'employee'],
      [/^\/reminders/, 'MIRA · Reminders', 'Personal Reminders', 'Renewals and scheduled alerts', 'reminder'],
      [/^\/approvals/, 'MIRA · Approvals', 'Approvals', 'Pending leave and request approvals', 'approval'],
      [/^\/attendance/, 'MIRA · Attendance', 'Attendance', 'Shifts, clock-ins, and logs', 'attendance'],
      [/^\/payroll/, 'MIRA · Payroll', 'Payroll', 'Salary runs and payslips', 'payroll'],
      [/^\/chat/, 'MIRA · Chat', 'MIRA Chat Conversation', 'Jump to this conversation in MIRA Chat', 'chat'],
      [/^\/dashboard/, 'MIRA · Workspace', 'Dashboard', 'Company overview and daily summary', 'mira'],
    ];
    for (const [re, site, title, description, module] of routes) {
      if (re.test(p)) return { url, site, title, description, image: null, mira: true, module };
    }
    return null;
  }

  // ── chat row menu: mark unread, archive (21 Dec 2026) ─────────────────

  rowMenu = signal<{ c: TcConversation; x: number; y: number } | null>(null);
  openRowMenu(c: TcConversation, e: MouseEvent) {
    e.preventDefault(); e.stopPropagation();
    if (!c.member || this.orgView()) return;
    this.rowMenu.set({ c, x: Math.min(e.clientX, window.innerWidth - 230), y: Math.min(e.clientY, window.innerHeight - 220) });
  }
  setUnread(c: TcConversation, on: boolean) {
    this.rowMenu.set(null);
    this.conversations.set(this.conversations().map(x => (x.id === c.id ? { ...x, markedUnread: on, ...(on ? {} : { unread: 0 }) } : x)));
    if (on && c.id === this.currentId()) { this.currentId.set(null); this.messages.set([]); this.router.navigate([], { queryParams: {}, replaceUrl: true }); }
    this.track(c.id, this.api.settings(c.id, { markedUnread: on })).subscribe({ next: x => this.replaceConv(x), error: e => this.fail(e) });
    if (!on) { const last = c.lastMessage?.id; if (last) this.api.read(c.id, last).subscribe({ error: () => {} }); }
  }
  setArchived(c: TcConversation, on: boolean) {
    this.rowMenu.set(null);
    this.track(c.id, this.api.settings(c.id, { archived: on })).subscribe({
      next: x => { this.replaceConv(x); this.flash(on ? 'Chat archived. It comes back when a new message arrives.' : 'Chat moved back to your list'); if (!this.archivedCount() && this.filter() === 'archived') this.filter.set('all'); },
      error: e => this.fail(e),
    });
  }
  setRule(key: 'onlyOwnersSend' | 'onlyOwnersAdd', on: boolean) {
    const c = this.current(); if (!c) return;
    this.api.rules(c.id, { [key]: on }).subscribe({ next: x => this.replaceConv(x), error: e => this.fail(e) });
  }

  jumpTo(conversationId: number, messageId: number) {
    this.findOpen.set(false);
    this.stickUntil = 0;
    const go = (tries: number) => {
      this.stickUntil = 0;
      const el = document.getElementById('msg-' + messageId);
      if (el) {
        el.scrollIntoView({ block: 'center', behavior: 'smooth' });
        this.highlightId.set(messageId);
        setTimeout(() => this.highlightId.set(null), 3500);
        return;
      }
      if (tries > 0 && this.hasMore() && !this.loadingMsgs()) { this.loadOlder(); setTimeout(() => go(tries - 1), 500); }
      else if (tries > 0 && this.loadingMsgs()) setTimeout(() => go(tries), 250);
      else if (tries > 0) setTimeout(() => go(tries - 1), 200);
    };
    if (this.currentId() !== conversationId) {
      const c = this.conversations().find(x => x.id === conversationId);
      if (!c) { this.flash('That chat is no longer available.'); return; }
      this.pendingJump = { c: conversationId, m: messageId };
      this.open(c);
      return;
    }
    this.tab.set('chat');
    this.resetTabDateFilter();
    setTimeout(() => go(10), 120);
  }

  // ── search inside a chat ────────────────────────────────────────────

  toggleFind() { this.findOpen.set(!this.findOpen()); this.findQuery.set(''); this.findHits.set([]); if (this.findOpen()) setTimeout(() => (document.querySelector('.find-bar input') as HTMLInputElement | null)?.focus()); }
  onFind(q: string) {
    this.findQuery.set(q); clearTimeout(this.findTimer);
    const c = this.current();
    if (!c || q.trim().length < 2) { this.findHits.set([]); return; }
    this.findTimer = setTimeout(() => this.api.search(c.id, q.trim()).subscribe({ next: h => this.findHits.set(h), error: () => {} }), 250);
  }

  // ── copy / forward ──────────────────────────────────────────────────

  copyText(m: TcMessage) { navigator.clipboard?.writeText(m.text || m.attachment?.url || ''); this.flash('Copied'); }
  startForward(m: TcMessage) { this.forwardMsg.set(m); this.forwardPick.set(new Set()); this.forwardQuery.set(''); }
  toggleForward(id: number) { const s = new Set(this.forwardPick()); if (s.has(id)) s.delete(id); else s.add(id); this.forwardPick.set(s); }
  doForward() {
    const m = this.forwardMsg(); const ids = [...this.forwardPick()];
    if (!m || !ids.length) return;
    this.api.forward(m.id, ids).subscribe({
      next: r => { this.forwardMsg.set(null); this.flash(r.count > 1 ? `Forwarded to ${r.count} chats` : 'Forwarded'); },
      error: e => this.fail(e),
    });
  }

  // ── group management ────────────────────────────────────────────────

  pickPhoto() { this.photoInput?.nativeElement.click(); }
  onPhoto(e: Event) {
    const input = e.target as HTMLInputElement; const f = input.files?.[0]; input.value = '';
    const c = this.current(); if (!f || !c) return;
    if (!f.type.startsWith('image/')) { this.flash('Pick an image file.'); return; }
    if (f.size > 5 * 1048576) { this.flash('Group photos can be up to 5 MB.'); return; }
    const url = URL.createObjectURL(f);
    this.photoUploading.set(url);
    const done = () => { URL.revokeObjectURL(url); this.photoUploading.set(null); };
    this.api.setPhoto(c.id, f).subscribe({ next: x => { done(); this.replaceConv(x); this.flash('Group photo updated'); }, error: err => { done(); this.fail(err); } });
  }
  removePerson(p: ViewPerson) {
    const c = this.current(); if (!c || !confirm(`Remove ${p.name} from ${this.title(c)}?`)) return;
    this.api.removeMember(c.id, p.id).subscribe({ next: x => this.replaceConv(x), error: e => this.fail(e) });
  }
  toggleOwner(p: ViewPerson) {
    const c = this.current(); if (!c) return;
    this.api.setRole(c.id, p.id, p.owner ? 'MEMBER' : 'OWNER').subscribe({ next: x => this.replaceConv(x), error: e => this.fail(e) });
  }

  openNotice() { const n = this.notice(); if (!n) return; this.notice.set(null); if (!n.conversationId) return; this.showPage('chats'); if (!n.messageId) { const c = this.conversations().find(x => x.id === n.conversationId); if (c) this.open(c); return; } this.jumpTo(n.conversationId, n.messageId); }
  /** Clicking a reply's quote: go to the original; a photo opens in the viewer as well. */
  openQuote(m: TcMessage, e: Event) {
    e.stopPropagation();
    const q = m.replyTo; if (!q) return;
    const orig = this.messages().find(x => x.id === q.id);
    if (orig && this.isImage(orig)) this.openViewer(orig);
    else if (!orig && q.attachment && String(q.attachment.type || '').startsWith('image/')) this.viewer.set({ url: q.attachment.url, name: q.attachment.name, senderId: m.senderId, at: m.at });
    this.jumpTo(m.conversationId, q.id);
  }
  quoteIsImage(q: { attachment?: { type: string } | null } | null) { return !!q?.attachment && String(q.attachment.type || '').startsWith('image/'); }

  backToMira() { this.router.navigateByUrl('/dashboard'); }

  private fail(e: any) { this.flash(e?.error?.message || 'Something went wrong. Try again.'); }
  private flash(t: string) { this.toast.set(t); setTimeout(() => { if (this.toast() === t) this.toast.set(''); }, 2600); }
  /**
   * Scroll to the newest message and stay there while photos finish loading
   * (they grow the list after the first scroll). Stops as soon as the user scrolls up.
   */
  private stickUntil = 0;
  private stickBound = false;
  private scrollDown() {
    this.stickUntil = Date.now() + 4000;
    const pin = () => { const el = this.msgList?.nativeElement; if (el && Date.now() < this.stickUntil) el.scrollTop = el.scrollHeight; };
    setTimeout(() => {
      const el = this.msgList?.nativeElement; if (!el) return;
      if (!this.stickBound) {
        this.stickBound = true;
        el.addEventListener('load', pin, true); // img load events don't bubble; capture catches them
        el.addEventListener('wheel', (e: WheelEvent) => { if (e.deltaY < 0) this.stickUntil = 0; }, { passive: true });
        el.addEventListener('touchmove', () => { this.stickUntil = 0; }, { passive: true });
      }
      pin(); requestAnimationFrame(pin);
    });
  }
}
