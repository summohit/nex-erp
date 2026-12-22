import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { environment } from '../../environments/environment';

export type Rsvp = 'NONE' | 'ACCEPTED' | 'MAYBE' | 'DECLINED';
export interface MeetInvite { userId: number | null; email: string | null; name: string; avatarUrl: string | null; rsvp?: Rsvp | null; rsvpNote?: string | null }
export interface Meeting {
  id: number; title: string; code: string; passcode: string; link: string; scheduled: boolean; startAt: string | null; durationMin: number;
  repeat: 'NONE' | 'DAILY' | 'WEEKDAYS' | 'WEEKLY' | 'MONTHLY'; weekDays: string | null; repeatUntil: string | null; lobby: boolean; notes: string | null;
  status: string; createdAt: string; postConversationId: number | null; nextAt: string | null; isHost: boolean; hostId: number; cancelledAt?: string | null; cancelReason?: string | null; cancelledByName?: string | null; hostName: string; waiting: number; invites: MeetInvite[]; myRsvp?: Rsvp | null; rsvpCounts?: Record<string, number> | null;
}
export interface Busy { userId: number; status: 'FREE' | 'LEAVE' | 'HOLIDAY' | 'DAY_OFF' | 'MEETING' | 'OFF_SHIFT'; text: string }
export interface TodayMeet { id: number; title: string; at: string | null; durationMin: number; isHost: boolean; hostName: string; myRsvp: Rsvp | null; rsvpCounts: Record<string, number> | null; liveCount: number }
export interface AttPerson { identity: string; userId: number | null; guest: boolean; name: string; avatarUrl: string | null; isHost: boolean; firstJoin: string; lastLeft: string; minutes: number; stays: number; inNow: boolean; rsvp: Rsvp | null; lateMin: number }
export interface AttSession { day: string; start: string; end: string; scheduledAt: string | null; invited: number; people: AttPerson[]; absent: { userId: number; name: string; avatarUrl: string | null; rsvp: Rsvp }[] }
export interface MeetSlot { id: number; title: string; at: string; durationMin: number; isHost: boolean; repeat: string; cancelled?: boolean }

/** MIRA Meet (21 Dec 2026). */
@Injectable({ providedIn: 'root' })
export class MeetingsService {
  private http = inject(HttpClient);
  private api = `${environment.apiUrl}/team-chat/meetings`;
  list() { return this.http.get<Meeting[]>(this.api); }
  calendar(from: Date, to: Date) { return this.http.get<MeetSlot[]>(`${this.api}/calendar`, { params: { from: from.toISOString(), to: to.toISOString() } }); }
  create(b: any) { return this.http.post<Meeting>(this.api, b); }
  update(id: number, b: any) { return this.http.patch<Meeting>(`${this.api}/${id}`, b); }
  cancel(id: number, reason = '') { return this.http.delete(`${this.api}/${id}`, { params: reason ? { reason } : {} }); }
  rsvp(id: number, answer: Rsvp, note = '') { return this.http.post<{ ok: boolean; rsvp: Rsvp }>(`${this.api}/${id}/rsvp`, { answer, note }); }
  rsvpByCode(code: string, answer: Rsvp, note = '') { return this.http.post<{ ok: boolean; rsvp: Rsvp }>(`${this.api}/rsvp`, { code, answer, note }); }
  myAnswers() { return this.http.get<{ id: number; code: string; status: string; rsvp: Rsvp }[]>(`${this.api}/my-answers`); }
  today() { return this.http.get<TodayMeet[]>(`${this.api}/today`); }
  attendance(id: number) { return this.http.get<{ id: number; title: string; code: string; sessions: AttSession[] }>(`${this.api}/${id}/attendance`); }
  availability(b: { userIds: number[]; startAt: string; durationMin: number; excludeId?: number | null }) { return this.http.post<Busy[]>(`${this.api}/availability`, b); }
  suggest(b: { userIds: number[]; startAt: string; durationMin: number; excludeId?: number | null }) { return this.http.post<string[]>(`${this.api}/suggest`, b); }
  lookup(code: string, passcode: string) { return this.http.post<Meeting>(`${this.api}/lookup`, { code, passcode }); }
  // guests (no login)
  guestInfo(code: string) { return this.http.get<{ title: string; hostName: string; companyName: string | null; scheduled: boolean; nextAt: string | null; durationMin: number; notesOn?: boolean }>(`${environment.apiUrl}/meet-guest/${encodeURIComponent(code)}`); }
  knock(code: string, name: string, passcode: string) { return this.http.post<{ secret: string; status: string }>(`${environment.apiUrl}/meet-guest/${encodeURIComponent(code)}/knock`, { name, passcode }); }
  guestStatus(secret: string) { return this.http.get<{ status: string; token?: string; url?: string; title?: string; notesOn?: boolean }>(`${environment.apiUrl}/meet-guest/status/${encodeURIComponent(secret)}`); }
}
