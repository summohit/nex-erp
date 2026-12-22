import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { environment } from '../../environments/environment';

/** MIRA notes (22 Dec 2026). Shapes match backend/src/team-chat/team-chat-notes.service.ts. */
export interface NoteAction { text: string; owner: string | null; ownerUserId: number | null; due?: string | null }
export interface NoteSummary { summary: string; decisions: string[]; questions: string[]; actions: NoteAction[] }
export interface NoteRow {
  id: number; meetingId: number; title: string; status: 'RECORDING' | 'PROCESSING' | 'READY' | 'FAILED';
  startedAt: string; endedAt: string | null; startedById: number; hostName: string; isHost: boolean;
  hasAudio: boolean; audioDeletedAt: string | null; summary: NoteSummary | null; error: string | null; lineCount: number; people: number;
}
export interface NoteLine { id: number; atMs: number; speakerUserId: number | null; speakerName: string; text: string }
export interface NoteDetail extends Omit<NoteRow, 'hostName' | 'lineCount' | 'people'> {
  people: { userId: number; name: string; avatarUrl: string | null }[]; lines: NoteLine[];
}

@Injectable({ providedIn: 'root' })
export class MeetingNotesService {
  private http = inject(HttpClient);
  private api = `${environment.apiUrl}/team-chat/notes`;
  list() { return this.http.get<NoteRow[]>(this.api); }
  get(id: number) { return this.http.get<NoteDetail>(`${this.api}/${id}`); }
  audio(id: number) { return this.http.get(`${this.api}/${id}/audio`, { responseType: 'blob' }); }
  ask(question: string, noteId?: number) { return this.http.post<{ answer: string; sources: { id: number; title: string; at: string }[] }>(`${this.api}/ask`, { question, noteId }); }
  share(id: number, userIds: number[]) { return this.http.post<{ added: number }>(`${this.api}/${id}/share`, { userIds }); }
}
