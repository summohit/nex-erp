import { inject, Injectable, signal } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable, tap } from 'rxjs';
import { environment } from '../../environments/environment';

/** MIRA Chat (19 Dec 2026) API. Shapes match backend/src/team-chat/team-chat.service.ts. */
export interface TcPerson { userId: number; name: string; designation: string; avatarUrl: string | null; online: boolean; role?: string; lastReadMessageId?: number | null }
export interface TcConversation {
  id: number; isGroup: boolean; name: string | null; avatarUrl: string | null; createdById: number; lastMessageAt: string;
  member: boolean; pinned: boolean; muted: boolean; unread: number; members: TcPerson[];
  lastMessage: { id: number; senderId: number; at: string; text: string | null; attachmentName: string | null; deleted: boolean } | null;
}
export interface TcMessage {
  id: number; conversationId: number; senderId: number; at: string; text: string | null;
  attachment: { url: string; name: string; size: number; type: string } | null;
  replyTo: { id: number; name: string; text: string } | null;
  reactions: { emoji: string; count: number; mine: boolean }[];
  editedAt: string | null; deletedBy: 'SENDER' | 'SUPER_ADMIN' | null;
}

@Injectable({ providedIn: 'root' })
export class TeamChatService {
  private http = inject(HttpClient);
  private api = `${environment.apiUrl}/team-chat`;

  /** For the header badge. */
  unread = signal(0);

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
  settings(id: number, body: { pinned?: boolean; muted?: boolean }) { return this.http.patch<TcConversation>(`${this.api}/conversations/${id}/settings`, body); }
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
  read(id: number, messageId: number) { return this.http.post(`${this.api}/conversations/${id}/read`, { messageId }).pipe(tap(() => this.refreshUnread())); }
  typing(id: number) { return this.http.post(`${this.api}/conversations/${id}/typing`, {}); }
  edit(messageId: number, text: string) { return this.http.patch<TcMessage>(`${this.api}/messages/${messageId}`, { text }); }
  remove(messageId: number) { return this.http.delete<TcMessage>(`${this.api}/messages/${messageId}`); }
  react(messageId: number, emoji: string) { return this.http.post<TcMessage>(`${this.api}/messages/${messageId}/react`, { emoji }); }
}
