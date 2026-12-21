import { Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { LucideExternalLink, LucideSend, LucideUsers, LucideX } from '@lucide/angular';
import { NotificationsService } from '../../../services/notifications.service';
import { AuthService } from '../../../services/auth.service';
import { ChatSettings, DEFAULT_CHAT_SETTINGS, TeamChatService } from '../../../services/team-chat.service';
import { CHAT_TAB_ICON } from '../../../chat/chat-icon';

interface Card {
  key: string; conversationId: number; senderId: number; name: string; avatar: string | null;
  group: string | null; lines: string[]; at: number; reply: string; sending: boolean; replyOpen: boolean;
  notice?: boolean; // membership notice: no reply box
}
const MAX_CARDS = 3;

/**
 * MIRA Chat message pop-up on every MIRA page (19 Dec 2026), like Teams.
 * Shows who wrote and what, with Open and a quick reply. Follows the person's
 * Chat Settings (mute all, Do not disturb, muted chats, banner position and time),
 * and stays quiet when the MIRA Chat tab is the one in front.
 */
@Component({
  selector: 'app-team-chat-popup',
  standalone: true,
  imports: [CommonModule, FormsModule, LucideExternalLink, LucideSend, LucideUsers, LucideX],
  templateUrl: './team-chat-popup.html',
  styleUrls: ['./team-chat-popup.css'],
})
export class TeamChatPopupComponent {
  private live = inject(NotificationsService);
  private auth = inject(AuthService);
  private api = inject(TeamChatService);
  private destroyRef = inject(DestroyRef);

  cards = signal<Card[]>([]);
  shown = computed(() => this.cards().slice(0, MAX_CARDS));
  more = computed(() => Math.max(0, this.cards().length - MAX_CARDS));
  private st = signal<ChatSettings>({ ...DEFAULT_CHAT_SETTINGS, ...this.saved() });
  position = computed(() => this.st().toastPosition);
  private dnd = false;
  private timers = new Map<string, any>();
  private audio?: AudioContext;
  private me = computed(() => Number(this.auth.currentUser()?.id || 0));

  constructor() {
    this.api.announce('mira');
    this.api.mySettings().subscribe({ next: x => this.st.set({ ...DEFAULT_CHAT_SETTINGS, ...x }), error: () => {} });
    this.api.myStatus().subscribe({ next: s => (this.dnd = s.status === 'DND'), error: () => {} });
    // The chat tab saves settings to localStorage; pick changes up straight away.
    const onStorage = (e: StorageEvent) => { if (e.key === 'miraChatSettings') this.st.set({ ...DEFAULT_CHAT_SETTINGS, ...this.saved() }); };
    window.addEventListener('storage', onStorage);
    this.destroyRef.onDestroy(() => { window.removeEventListener('storage', onStorage); for (const t of this.timers.values()) clearTimeout(t); });
    this.live.teamChat.pipe(takeUntilDestroyed()).subscribe((e: any) => this.onEvent(e));
  }

  private saved(): Partial<ChatSettings> { try { return JSON.parse(localStorage.getItem('miraChatSettings') || '{}'); } catch { return {}; } }

  private onEvent(e: any) {
    if (e?.kind === 'status' && e.userId === this.me()) { this.dnd = e.status === 'DND'; return; }
    if (e?.kind === 'read' && e.userId === this.me()) { this.drop(String(e.conversationId)); return; }
    if (e?.kind === 'membership') return this.membership(e);
    if (e?.kind !== 'message' || e.system || !e.senderName || e.senderId === this.me()) return;
    const st = this.st();
    const mentioned = (e.mentioned || []).includes(this.me());
    if (st.muteAll || this.dnd) return;
    if ((e.mutedFor || []).includes(this.me()) && !mentioned) return;
    if (st.notifyMessages !== 'banner' && !(mentioned && st.notifyMentions === 'banner')) return;
    if (document.visibilityState !== 'visible' || this.api.otherVisible('chat')) return;

    const key = String(e.conversationId);
    const list = this.cards();
    const old = list.find(c => c.key === key);
    const card: Card = old
      ? { ...old, lines: [...old.lines, e.preview].slice(-3), at: Date.now(), name: e.senderName, avatar: e.senderAvatar, senderId: e.senderId }
      : { key, conversationId: e.conversationId, senderId: e.senderId, name: e.senderName, avatar: e.senderAvatar, group: e.isGroup ? (e.groupName || 'Group chat') : null,
          lines: [e.preview], at: Date.now(), reply: '', sending: false, replyOpen: false };
    this.cards.set([card, ...list.filter(c => c.key !== key)]);
    this.arm(card);
    this.ding(st);
  }

  /** "Mohit added you to Sales Team" and the like (21 Dec 2026). */
  private membership(e: any) {
    const st = this.st();
    if (st.muteAll || this.dnd || document.visibilityState !== 'visible' || this.api.otherVisible('chat')) return;
    const key = 'm-' + e.conversationId;
    const card: Card = { key, conversationId: e.what === 'removed' ? 0 : e.conversationId, senderId: e.byId, name: e.byName, avatar: e.byAvatar,
      group: e.groupName || 'Group chat', lines: [e.text], at: Date.now(), reply: '', sending: false, replyOpen: false, notice: true };
    this.cards.set([card, ...this.cards().filter(c => c.key !== key)]);
    this.arm(card);
    this.ding(st);
  }

  /** Auto-dismiss after the chosen time, unless the person is typing a reply. */
  private arm(c: Card) {
    clearTimeout(this.timers.get(c.key));
    const secs = Number(this.st().toastSeconds);
    if (!secs) return;
    this.timers.set(c.key, setTimeout(() => { const cur = this.cards().find(x => x.key === c.key); if (cur && !cur.replyOpen && !cur.reply) this.drop(c.key); }, Math.max(secs, 8) * 1000));
  }
  hold(c: Card) { clearTimeout(this.timers.get(c.key)); }
  drop(key: string) { clearTimeout(this.timers.get(key)); this.timers.delete(key); this.cards.set(this.cards().filter(c => c.key !== key)); }
  clearAll() { for (const c of this.cards()) clearTimeout(this.timers.get(c.key)); this.cards.set([]); }

  open(c: Card) {
    this.drop(c.key);
    // A named window: reuses the MIRA Chat tab if this browser already has one open from MIRA.
    const w = window.open(c.conversationId ? `/chat?c=${c.conversationId}` : '/chat', 'mira-chat');
    w?.focus();
  }
  startReply(c: Card) { this.patch(c.key, { replyOpen: true }); this.hold(c); setTimeout(() => (document.getElementById('tcp-reply-' + c.key) as HTMLInputElement | null)?.focus()); }
  patch(key: string, p: Partial<Card>) { this.cards.set(this.cards().map(c => (c.key === key ? { ...c, ...p } : c))); }
  send(c: Card) {
    const text = c.reply.trim(); if (!text || c.sending) return;
    this.patch(c.key, { sending: true });
    this.api.send(c.conversationId, text).subscribe({
      next: () => { this.drop(c.key); },
      error: () => this.patch(c.key, { sending: false }),
    });
  }
  onKey(e: KeyboardEvent, c: Card) {
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); this.send(c); }
    if (e.key === 'Escape') this.patch(c.key, { replyOpen: false, reply: '' });
  }
  initials(n: string) { return n.split(/\s+/).filter(Boolean).map(p => p[0]).join('').slice(0, 2).toUpperCase() || '?'; }
  readonly icon = CHAT_TAB_ICON;
  trackKey = (_: number, c: Card) => c.key;

  private ding(st: ChatSettings) {
    if (!st.sound) return;
    try {
      const a = this.audio ||= new AudioContext();
      const notes: Record<string, [number, number][]> = { ding: [[880, 0], [1320, 0.09]], chime: [[660, 0], [880, 0.12], [1175, 0.24]], pop: [[520, 0], [260, 0.05]] };
      const seq = notes[st.soundName] || notes['ding'];
      const end = seq[seq.length - 1][1] + 0.25;
      const o = a.createOscillator(), g = a.createGain();
      o.type = st.soundName === 'pop' ? 'triangle' : 'sine';
      for (const [f, t] of seq) o.frequency.setValueAtTime(f, a.currentTime + t);
      g.gain.setValueAtTime(0.0001, a.currentTime); g.gain.exponentialRampToValueAtTime(0.15, a.currentTime + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, a.currentTime + end);
      o.connect(g).connect(a.destination); o.start(); o.stop(a.currentTime + end + 0.02);
    } catch { /* sound is optional */ }
  }
}
