import { inject, Injectable, signal } from '@angular/core';
import { HttpClient, HttpEvent } from '@angular/common/http';
import { Observable, tap } from 'rxjs';
import { environment } from '../../environments/environment';

/** MIRA Chat (19 Dec 2026) API. Shapes match backend/src/team-chat/team-chat.service.ts. */
export interface TcPerson { userId: number; name: string; designation: string; avatarUrl: string | null; online: boolean; role?: string; lastReadMessageId?: number | null; status?: string; statusMessage?: string | null; statusUntil?: string | null; workState?: 'ON_LEAVE' | 'CLOCKED_IN' | 'CLOCKED_OUT' | 'ONSITE' | null; workLabel?: string | null; inCall?: 'call' | 'meeting' | null }
export interface TcConversation {
  id: number; isGroup: boolean; name: string | null; avatarUrl: string | null; createdById: number; lastMessageAt: string;
  member: boolean; pinned: boolean; muted: boolean; unread: number; members: TcPerson[];
  archived?: boolean; markedUnread?: boolean; pinnedMessageId?: number | null; onlyOwnersSend?: boolean; onlyOwnersAdd?: boolean;
  lastMessage: { id: number; senderId: number; at: string; text: string | null; attachmentName: string | null; attachmentType?: string | null; deleted: boolean } | null;
}
export interface TcMessage {
  id: number; conversationId: number; senderId: number; at: string; text: string | null;
  attachment: { url: string; name: string; size: number; type: string } | null;
  replyTo: { id: number; name: string; text: string; attachment?: { url: string; name: string; type: string } | null } | null;
  reactions: { emoji: string; count: number; mine: boolean }[];
  editedAt: string | null; deletedBy: 'SENDER' | 'SUPER_ADMIN' | null;
  kind?: 'TEXT' | 'SYSTEM' | 'CALL'; forwarded?: boolean;
}

/** How a file reads in previews and alerts (matches the server). */
export function fileLabel(type?: string | null, name?: string | null) {
  const t = String(type || '');
  if (t.startsWith('audio/')) return '🎤 Voice message';
  if (t.startsWith('image/')) return '📷 Photo';
  if (t.startsWith('video/')) return '🎬 Video';
  return `📎 ${name || 'File'}`;
}
export interface TcPin { id: number; senderId: number; name: string; at: string; text: string | null; attachment: { url: string; name: string; type: string } | null }
export interface TcInfoPerson { userId: number; name: string; avatarUrl: string | null }
export interface TcInfo { messageId: number; sentAt: string; seen: TcInfoPerson[]; notSeen: TcInfoPerson[]; hidden: TcInfoPerson[] }
export interface TcLink { url: string; title: string; description: string; image: string | null; site: string; mira?: boolean; module?: string; badge?: string | null }
export interface TcGlobalHit { id: number; conversationId: number; at: string; senderId: number; name: string; text: string; file: boolean }

export interface TcActivity {
  type: 'mention' | 'reply' | 'reaction'; at: string; conversationId: number; messageId: number;
  from: { userId: number; name: string; avatarUrl: string | null }; group: string | null; text: string; emoji?: string; photo?: string | null;
}
export interface ChatSettings {
  dateFormat: 'dmy' | 'mdy'; timeFormat: '24' | '12'; enterToSend: boolean;
  theme: 'light' | 'dark' | 'system'; railLabels: boolean;
  previews: boolean; showTimes: boolean; showFilters: boolean; density: 'comfy' | 'compact'; readReceipts: boolean;
  muteAll: boolean; sound: boolean; soundName: 'ding' | 'chime' | 'pop'; soundWhenBusy: boolean; desktop: boolean; notifyPreview: boolean;
  toastPosition: 'br' | 'tr' | 'bl' | 'tl'; toastSeconds: '5' | '10' | '20' | '0';
  notifyMessages: 'banner' | 'activity' | 'off'; notifyMentions: 'banner' | 'activity' | 'off'; notifyReactions: 'banner' | 'activity' | 'off';
  autoAway: '0' | '5' | '10' | '15';
}
export const DEFAULT_CHAT_SETTINGS: ChatSettings = {
  dateFormat: 'dmy', timeFormat: '12', enterToSend: true, theme: 'light', railLabels: false,
  previews: true, showTimes: true, showFilters: true, density: 'comfy', readReceipts: true,
  muteAll: false, sound: true, soundName: 'ding', soundWhenBusy: false, desktop: true, notifyPreview: true,
  toastPosition: 'bl', toastSeconds: '10', notifyMessages: 'banner', notifyMentions: 'banner', notifyReactions: 'banner', autoAway: '10',
};
export interface TcAdminStats { chats: number; groups: number; messages: number; messagesThisWeek: number; files: number; storageBytes: number; activePeopleThisWeek: number }
export interface TcStatus { status: string; statusMessage: string | null; statusUntil: string | null }
export interface TcProfile {
  userId: number; name: string; avatarUrl: string | null; designation: string; department: string; office: string; email: string; online: boolean;
  manager: { userId: number; name: string; avatarUrl: string | null; designation: string } | null; fullAccess: boolean;
  status?: string; statusMessage?: string | null; phone?: string; employeeCode?: string; joiningDate?: string | null; employmentType?: string;
}
export interface TcFile { id: number; conversationId: number; chat: string; at: string; from: string; mine: boolean; url: string; name: string; size: number; type: string }
export interface TcHit { id: number; at: string; senderId: number; name: string; text: string }

export interface TcScheduled {
  id: number;
  conversationId: number;
  text: string;
  replyToId: number | null;
  scheduledFor: string;
  status: string;
  createdAt: string;
}

@Injectable({ providedIn: 'root' })
export class TeamChatService {
  private http = inject(HttpClient);
  private api = `${environment.apiUrl}/team-chat`;

  /** For the header badge. */
  unread = signal(0);

  // ── one alert, not two (19 Dec 2026) ───────────────────────────────
  // Every MIRA tab and every MIRA Chat tab says whether it is visible; whichever
  // tab the person is looking at is the one that pops up and plays the sound.
  private bc = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('mira-chat-presence') : null;
  private tabId = Math.random().toString(36).slice(2);
  private seen = new Map<string, { kind: 'chat' | 'mira'; visible: boolean; at: number }>();
  private myKind: 'chat' | 'mira' | null = null;
  /** Call once per tab with what it is; starts the visibility heartbeat. */
  announce(kind: 'chat' | 'mira') {
    if (this.myKind) return;
    this.myKind = kind;
    const beat = () => this.bc?.postMessage({ id: this.tabId, kind, visible: document.visibilityState === 'visible' });
    this.bc?.addEventListener('message', (e: MessageEvent) => { const d = e.data; if (d?.id && d.id !== this.tabId) this.seen.set(d.id, { kind: d.kind, visible: !!d.visible, at: Date.now() }); });
    document.addEventListener('visibilitychange', beat);
    window.addEventListener('beforeunload', () => this.bc?.postMessage({ id: this.tabId, kind, visible: false }));
    setInterval(beat, 3000); beat();
  }
  /** Is another tab of this kind open and in front right now? */
  otherVisible(kind: 'chat' | 'mira') {
    const now = Date.now();
    for (const v of this.seen.values()) if (v.kind === kind && v.visible && now - v.at < 7000) return true;
    return false;
  }

  refreshUnread() {
    this.http.get<{ unread: number }>(`${this.api}/unread`).subscribe({ next: (r) => this.unread.set(r.unread || 0), error: () => {} });
  }

  people() { return this.http.get<TcPerson[]>(`${this.api}/people`); }
  list(all = false) { return this.http.get<TcConversation[]>(`${this.api}/conversations${all ? '?all=1' : ''}`); }
  one(id: number) { return this.http.get<TcConversation>(`${this.api}/conversations/${id}`); }
  create(body: { userIds: number[]; name?: string; isGroup?: boolean }) { return this.http.post<TcConversation>(`${this.api}/conversations`, body); }
  rename(id: number, name: string) { return this.http.patch<TcConversation>(`${this.api}/conversations/${id}`, { name }); }
  addMembers(id: number, userIds: number[]) { return this.http.post<TcConversation>(`${this.api}/conversations/${id}/members`, { userIds }); }
  leave(id: number) { return this.http.post(`${this.api}/conversations/${id}/leave`, {}); }
  settings(id: number, body: { pinned?: boolean; muted?: boolean; archived?: boolean; markedUnread?: boolean }) { return this.http.patch<TcConversation>(`${this.api}/conversations/${id}/settings`, body); }
  messages(id: number, before?: number) {
    return this.http.get<{ hasMore: boolean; messages: TcMessage[] }>(`${this.api}/conversations/${id}/messages${before ? '?before=' + before : ''}`);
  }
  send(id: number, text: string, replyToId?: number, file?: File): Observable<TcMessage> {
    const fd = new FormData();
    if (text) fd.append('text', text);
    if (replyToId) fd.append('replyToId', String(replyToId));
    if (file) fd.append('file', file);
    return this.http.post<TcMessage>(`${this.api}/conversations/${id}/messages`, fd);
  }
  /** Same as send, but reports upload progress (for the WhatsApp-style sending bubble). */
  sendWithProgress(id: number, text: string, replyToId?: number, file?: File): Observable<HttpEvent<TcMessage>> {
    const fd = new FormData();
    if (text) fd.append('text', text);
    if (replyToId) fd.append('replyToId', String(replyToId));
    if (file) fd.append('file', file);
    return this.http.post<TcMessage>(`${this.api}/conversations/${id}/messages`, fd, { reportProgress: true, observe: 'events' });
  }
  read(id: number, messageId: number) { this.closePushes(id); return this.http.post(`${this.api}/conversations/${id}/read`, { messageId }).pipe(tap(() => this.refreshUnread())); }
  /** Once a chat is read here, its system notifications are cleared too. */
  closePushes(id: number) {
    navigator.serviceWorker?.getRegistrations?.().then(rs => rs.forEach(r => r.getNotifications({ tag: `chat-${id}` }).then(ns => ns.forEach(n => n.close())))).catch(() => {});
  }
  typing(id: number) { return this.http.post(`${this.api}/conversations/${id}/typing`, {}); }
  edit(messageId: number, text: string) { return this.http.patch<TcMessage>(`${this.api}/messages/${messageId}`, { text }); }
  remove(messageId: number) { return this.http.delete<TcMessage>(`${this.api}/messages/${messageId}`); }
  profile(userId: number) { return this.http.get<TcProfile>(`${this.api}/people/${userId}`); }
  // MIRA Chat AI (21 Dec 2026)
  aiCatchUp(id: number) { return this.http.post<CatchUp>(`${this.api}/conversations/${id}/ai/catch-up`, {}); }
  aiSuggest(id: number) { return this.http.post<{ replies: string[] }>(`${this.api}/conversations/${id}/ai/suggest`, {}); }
  assistantAsk(question: string, history: { role: string; text: string }[]) { return this.http.post<{ text: string; topic: string; sources: string[]; links: { label: string; url: string }[] }>(`${this.api}/assistant/ask`, { question, history }); }
  aiRewrite(text: string, style: string) { return this.http.post<{ text: string }>(`${this.api}/ai/rewrite`, { text, style }); }
  mySettings() { return this.http.get<Partial<ChatSettings>>(`${this.api}/me/settings`); }
  saveSettings(body: Partial<ChatSettings>) { return this.http.patch<Partial<ChatSettings>>(`${this.api}/me/settings`, body); }
  adminStats() { return this.http.get<TcAdminStats>(`${this.api}/admin/stats`); }
  myStatus() { return this.http.get<TcStatus>(`${this.api}/me/status`); }
  setStatus(body: { status?: string; message?: string | null; clearAfter?: string }) { return this.http.patch<TcStatus>(`${this.api}/me/status`, body); }
  activity() { return this.http.get<TcActivity[]>(`${this.api}/activity`); }
  files() { return this.http.get<TcFile[]>(`${this.api}/files`); }
  search(id: number, q: string) { return this.http.get<TcHit[]>(`${this.api}/conversations/${id}/search`, { params: { q } }); }
  forward(messageId: number, conversationIds: number[]) { return this.http.post<{ ok: boolean; count: number }>(`${this.api}/messages/${messageId}/forward`, { conversationIds }); }
  rules(id: number, body: { onlyOwnersSend?: boolean; onlyOwnersAdd?: boolean }) { return this.http.patch<TcConversation>(`${this.api}/conversations/${id}`, body); }
  pinned(id: number) { return this.http.get<TcPin | null>(`${this.api}/conversations/${id}/pin`); }
  pin(id: number, messageId: number | null) { return this.http.post<TcPin | null>(`${this.api}/conversations/${id}/pin`, { messageId }); }
  info(messageId: number) { return this.http.get<TcInfo>(`${this.api}/messages/${messageId}/info`); }
  searchAll(q: string) { return this.http.get<TcGlobalHit[]>(`${this.api}/search`, { params: { q } }); }
  linkPreview(url: string) { return this.http.get<TcLink | null>(`${this.api}/link-preview`, { params: { url } }); }
  deleteGroup(id: number) { return this.http.delete<{ ok: boolean }>(`${this.api}/conversations/${id}`); }
  removeMember(id: number, userId: number) { return this.http.delete<TcConversation>(`${this.api}/conversations/${id}/members/${userId}`); }
  setRole(id: number, userId: number, role: 'OWNER' | 'MEMBER') { return this.http.patch<TcConversation>(`${this.api}/conversations/${id}/members/${userId}`, { role }); }
  setPhoto(id: number, file: File) { const f = new FormData(); f.append('file', file); return this.http.post<TcConversation>(`${this.api}/conversations/${id}/photo`, f); }
  react(messageId: number, emoji: string) { return this.http.post<TcMessage>(`${this.api}/messages/${messageId}/react`, { emoji }); }
  listScheduled(conversationId?: number) {
    return this.http.get<TcScheduled[]>(`${this.api}/scheduled${conversationId ? '?conversationId=' + conversationId : ''}`);
  }
  scheduleMessage(conversationId: number, body: { text: string; replyToId?: number; scheduledFor: string }) {
    return this.http.post<TcScheduled>(`${this.api}/conversations/${conversationId}/scheduled`, body);
  }
  updateScheduled(id: number, body: { text?: string; scheduledFor?: string }) {
    return this.http.patch<TcScheduled>(`${this.api}/scheduled/${id}`, body);
  }
  sendScheduledNow(id: number) {
    return this.http.post<TcMessage>(`${this.api}/scheduled/${id}/send-now`, {});
  }
  cancelScheduled(id: number) {
    return this.http.delete<{ ok: boolean }>(`${this.api}/scheduled/${id}`);
  }
}

export interface CatchUp { scope: 'unread' | 'recent'; count: number; summary: string; decisions: string[]; questions: string[]; actions: { who: string; what: string; due: string }[] }
