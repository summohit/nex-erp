import { Injectable, NgZone, computed, effect, inject, signal } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { HotToastService } from '@ngneat/hot-toast';
import { Room, RoomEvent, DisconnectReason, Track, Participant, RemoteTrack, ConnectionState, LocalParticipant, ConnectionQuality, LocalVideoTrack, LocalAudioTrack, createLocalVideoTrack, createLocalAudioTrack } from 'livekit-client';
import { BackgroundBlur, supportsBackgroundProcessors } from '@livekit/track-processors';
import { environment } from '../../environments/environment';
import { NotificationsService } from './notifications.service';
import { AuthService } from './auth.service';
import { MeetingNotesRecorder } from './meeting-notes-recorder';

/** Shapes match backend/src/team-chat/team-chat-calls.service.ts (21 Dec 2026). */
export interface CallPart { userId: number; state: string; name?: string | null; avatarUrl?: string | null; joinedAt?: string | null; leftAt?: string | null }
export interface CallInfo {
  id: number; conversationId: number; kind: 'AUDIO' | 'VIDEO'; status: string; startedById: number;
  createdAt: string; answeredAt: string | null; endedAt: string | null; durationSec: number | null;
  isGroup: boolean; groupName: string | null; groupAvatar: string | null; participants: CallPart[];
}
export interface CallHistoryRow {
  id: number; conversationId: number; kind: 'AUDIO' | 'VIDEO'; status: string; createdAt: string; durationSec: number | null;
  startedById: number; startedBy: string; outgoing?: boolean; isGroup: boolean; groupName: string | null;
  participants: { userId: number; name: string; avatarUrl: string | null; state: string }[];
}
/** One person on the call screen. */
/** A MIRA Meet meeting the call window is in (21 Dec 2026). */
export interface MeetRef { id: number; title: string; code: string; passcode: string; link: string; isHost: boolean; hostId: number }
export interface LobbyGuest { id: number; name: string; at: string }

export interface CallTile {
  id: string; userId: number; name: string; local: boolean; speaking: boolean; micOn: boolean;
  video: Track | null; screen: Track | null;
  /** 0 = unknown/lost, 1 poor, 2 good, 3 excellent. */
  quality: number; hand: boolean;
  /** Their connection is lost for now; LiveKit keeps them in the room while they reconnect. */
  lost?: boolean;
}
/** A call going on in one of my chats (group "Join" banner). */
export interface LiveCall { id: number; conversationId: number; kind: 'AUDIO' | 'VIDEO'; status: string; startedById: number; answeredAt: string | null; joined: number[] }
export interface Devices { mic: MediaDeviceInfo[]; cam: MediaDeviceInfo[]; spk: MediaDeviceInfo[] }
const DEV_KEY = 'miraCallDevices';

/** In-call chat (21 Dec 2026): only during the call, sent person-to-person over LiveKit's data channel, never saved. */
export interface CallChatMsg {
  id: string; fromId: string; name: string; local: boolean; at: number; text?: string;
  file?: { name: string; size: number; mime: string; url: string | null; progress: number };
}
export interface CallReaction { key: number; emoji: string; name: string; x: number }
export const CALL_EMOJIS = ['👍', '❤️', '😂', '👏', '🎉', '😮'];
const MAX_FILE = 10 * 1024 * 1024;
const CHUNK = 12000;
const enc = new TextEncoder(), dec = new TextDecoder();
type Phase = 'idle' | 'incoming' | 'outgoing' | 'connecting' | 'live';

/**
 * MIRA Chat calls (21 Dec 2026). One per tab (root). Ringing comes over our Socket.IO ('team-chat' kind 'call');
 * audio, video and screen share go through the self-hosted LiveKit SFU. 1:1 now; the same code handles groups.
 */
@Injectable({ providedIn: 'root' })
export class TeamChatCallsService {
  private http = inject(HttpClient);
  private zone = inject(NgZone);
  private toast = inject(HotToastService);
  private auth = inject(AuthService);
  private notes = inject(NotificationsService);
  private api = `${environment.apiUrl}/team-chat/calls`;

  phase = signal<Phase>('idle');
  call = signal<CallInfo | null>(null);
  /** The other side for the ring / calling card. */
  peer = signal<{ name: string; avatarUrl: string | null } | null>(null);
  tiles = signal<CallTile[]>([]);
  micOn = signal(true);
  camOn = signal(false);
  sharing = signal(false);
  minimised = signal(false);
  startedAt = signal<number | null>(null);
  now = signal(Date.now());
  reconnecting = signal(false);
  /** Calls going on in my chats (for "Join" banners). */
  live = signal<LiveCall[]>([]);
  handUp = signal(false);
  // MIRA Meet
  meeting = signal<MeetRef | null>(null);
  /** Someone invited me to a meeting that is on now: a ringing Join / Decline card (22 Dec 2026). */
  meetInvite = signal<{ meetingId: number; title: string; hostName: string; hostAvatar: string | null } | null>(null);
  private inviteRing: { stop: () => void } | null = null;
  private inviteTimer: any = null;
  lobby = signal<LobbyGuest[]>([]);
  /** Name of the guest who just knocked: shows a small Admit / Deny card at the top of the call. */
  knockName = signal('');
  private meetApi = `${environment.apiUrl}/team-chat/meetings`;
  private notesApi = `${environment.apiUrl}/team-chat/notes`;
  /** MIRA notes (22 Dec 2026): on for this meeting (everyone sees it), live captions, my CC choice. */
  notesOn = signal(false);
  notesBusy = signal(false);
  /** Goes up when a summary I can see is ready (Meet page reloads its list). */
  notesReady = signal(0);
  captions = signal<{ key: number; name: string; text: string }[]>([]);
  ccOn = signal(localStorage.getItem('miraCc') !== '0');
  private notesId: number | null = null;
  private recorder: MeetingNotesRecorder | null = null;
  private resumeNotes = false;
  /** "Asha added you to a call" on the ring card when you were added mid-call. */
  ringNote = signal('');
  // in-call chat
  chatMsgs = signal<CallChatMsg[]>([]);
  chatOpen = signal(false);
  chatUnread = signal(0);
  chatBubbles = signal<CallChatMsg[]>([]);
  reactions = signal<CallReaction[]>([]);
  private incomingFiles = new Map<string, { meta: any; parts: string[]; got: number }>();
  /** Pop-ups for hands just raised: "✋ Asha raised their hand". */
  handPops = signal<{ key: number; name: string }[]>([]);
  private handsBefore = new Set<string>();
  blurOn = signal(localStorage.getItem('miraCallBlur') === '1');
  readonly canBlur = supportsBackgroundProcessors();
  /** Device settings panel (in a call, or a test before one). */
  devicesOpen = signal(false);
  devices = signal<Devices>({ mic: [], cam: [], spk: [] });
  picked = signal<{ mic?: string; cam?: string; spk?: string }>(JSON.parse(localStorage.getItem(DEV_KEY) || '{}'));
  /** 0..1 microphone level, for the meter. */
  micLevel = signal(0);
  /** Camera preview track for the device test when not in a call. */
  testVideo = signal<Track | null>(null);
  elapsed = computed(() => { const s = this.startedAt(); return s ? Math.max(0, Math.floor((this.now() - s) / 1000)) : 0; });

  private room: Room | null = null;
  private tick: any = null;
  private ring: { stop: () => void } | null = null;
  private audioBox: HTMLElement | null = null;
  private started = false;

  /** Call once (app root). Listens for call events and picks up a call that is still ringing after a reload. */
  init() {
    if (this.started) return;
    this.started = true;
    this.notes.teamChat.subscribe((e: any) => { if (e?.kind === 'meet') this.zone.run(() => this.onMeet(e)); });
    this.notes.teamChat.subscribe((e: any) => { if (e?.kind === 'call') this.zone.run(() => { this.onEvent(e); this.trackLive(e); }); });
    navigator.mediaDevices?.addEventListener?.('devicechange', () => this.zone.run(() => this.loadDevices()));
  }

  /** Keeps the list of calls going on in my chats current from socket events. */
  private trackLive(e: any) {
    const c: CallInfo = e.call;
    if (!c) return;
    const rest = this.live().filter((x) => x.id !== c.id);
    if (['ENDED', 'MISSED', 'DECLINED', 'CANCELLED'].includes(c.status) || e.what === 'ended') { this.live.set(rest); return; }
    this.live.set([...rest, { id: c.id, conversationId: c.conversationId, kind: c.kind, status: c.status, startedById: c.startedById, answeredAt: c.answeredAt, joined: c.participants.filter((p) => p.state === 'JOINED').map((p) => p.userId) }]);
  }
  loadLive() { this.http.get<LiveCall[]>(`${this.api}/live`).subscribe({ next: (r) => this.live.set(r || []), error: () => {} }); }
  liveFor(conversationId: number) { return this.live().find((x) => x.conversationId === conversationId) || null; }
  /** Am I already on this call (maybe in another window)? */
  onIt(l: LiveCall) { return l.joined.includes(this.me()); }
  /** Join a group call already going on (from the banner). */
  join(l: LiveCall, peer: { name: string; avatarUrl: string | null }, withVideo = false) {
    if (this.phase() !== 'idle') { this.toast.error('You are already in a call.'); return; }
    this.call.set({ id: l.id, conversationId: l.conversationId, kind: l.kind, status: l.status, startedById: l.startedById, createdAt: '', answeredAt: l.answeredAt, endedAt: null, durationSec: null, isGroup: true, groupName: peer.name, groupAvatar: peer.avatarUrl, participants: [] });
    this.peer.set(peer);
    this.accept(withVideo);
  }
  private resumed = false;
  private resumeOnLogin = effect(() => {
    if (this.auth.currentUser() && this.started && !this.resumed) { this.resumed = true; setTimeout(() => this.resume()); }
  });

  private me() { return Number(this.auth.currentUser()?.id ?? this.auth.currentUser()?.userId ?? 0); }

  private resume() {
    this.loadLive();
    this.loadDevices();
    this.http.get<any>(`${this.api}/current`).subscribe({
      next: (r) => {
        if (!r?.call || this.phase() !== 'idle') return;
        if (r.myState === 'RINGING') { this.call.set(r.call); this.peer.set({ name: r.byName, avatarUrl: r.byAvatar }); this.phase.set('incoming'); this.startRing(); }
        // Joined in another tab or before a reload: offer to rejoin rather than connecting silently.
        else if (r.myState === 'JOINED') { this.call.set(r.call); this.peer.set({ name: r.byName, avatarUrl: r.byAvatar }); this.phase.set('incoming'); }
      },
      error: () => {},
    });
  }

  private onEvent(e: any) {
    const c: CallInfo = e.call;
    const me = this.me();
    const cur = this.call();
    if (e.what === 'ring') {
      if (c.startedById === me) return; // my own call: start() already handles it
      if (this.phase() !== 'idle') return; // busy here; the server has already checked
      this.call.set(c);
      this.peer.set({ name: e.byName || 'Someone', avatarUrl: c.isGroup ? (c.groupAvatar || null) : (e.byAvatar || null) });
      this.ringNote.set(e.added ? `${e.byName || 'Someone'} added you to a call` : '');
      this.phase.set('incoming');
      this.minimised.set(false);
      this.startRing();
      return;
    }
    if (!cur || cur.id !== c.id) return;
    this.call.set(c);
    const mine = c.participants.find((p) => p.userId === me);
    if (e.what === 'accepted') {
      if (e.userId === me && this.phase() === 'incoming') { this.stopRing(); this.reset('Answered on another device'); return; }
      if (this.phase() === 'outgoing') { this.stopRing(); this.phase.set(this.room ? 'live' : 'connecting'); this.startClock(); }
    }
    if (e.what === 'ring-ended' && this.phase() === 'incoming' && mine?.state === 'MISSED') { this.reset('Missed call'); return; }
    if (e.what === 'invited') return;
    if (e.what === 'declined') {
      if (e.userId === me && this.phase() === 'incoming') { this.stopRing(); this.reset(); }
    }
    if (e.what === 'ended') {
      const msg = e.status === 'DECLINED' ? (c.startedById === me ? 'Call declined' : '')
        : e.status === 'MISSED' ? (c.startedById === me ? 'No answer' : 'Missed call')
        : e.status === 'CANCELLED' ? (c.startedById === me ? '' : 'Missed call') : `Call ended · ${fmt(c.durationSec || 0)}`;
      this.reset(msg);
    }
    if (mine && mine.state !== 'RINGING' && mine.state !== 'JOINED' && this.phase() === 'incoming') this.reset();
  }

  // ── actions ──
  start(conversationId: number, kind: 'AUDIO' | 'VIDEO', peer: { name: string; avatarUrl: string | null }) {
    if (this.phase() !== 'idle') { this.toast.error('You are already in a call.'); return; }
    this.peer.set(peer);
    this.phase.set('outgoing');
    this.minimised.set(false);
    this.camOn.set(kind === 'VIDEO');
    this.http.post<{ call: CallInfo; token: string; url: string }>(this.api, { conversationId, kind }).subscribe({
      next: (r) => {
        this.call.set(r.call);
        if (r.call.status === 'ONGOING') { this.phase.set('connecting'); this.startClock(r.call.answeredAt); }
        else this.startRing(true);
        this.connect(r.url, r.token, kind === 'VIDEO');
      },
      error: (e) => { this.reset(); this.toast.error(e?.error?.message || 'Could not start the call.'); },
    });
  }

  accept(withVideo?: boolean) {
    const c = this.call();
    if (!c) return;
    this.stopRing();
    this.phase.set('connecting');
    const video = withVideo ?? c.kind === 'VIDEO';
    this.camOn.set(video);
    this.http.post<{ call: CallInfo; token: string; url: string }>(`${this.api}/${c.id}/accept`, {}).subscribe({
      next: (r) => { this.call.set(r.call); this.startClock(r.call.answeredAt); this.connect(r.url, r.token, video); },
      error: (e) => { this.reset(); this.toast.error(e?.error?.message || 'Could not join the call.'); },
    });
  }

  decline() {
    const c = this.call();
    this.stopRing();
    if (c) this.http.post(`${this.api}/${c.id}/decline`, {}).subscribe({ error: () => {} });
    this.reset();
  }

  /** Add people to the call that is going on (rings them). */
  invite(userIds: number[]) {
    const c = this.call();
    if (!c || !userIds.length) return;
    this.http.post<{ call: CallInfo; added: number[]; busy: number[]; already: number[] }>(`${this.api}/${c.id}/invite`, { userIds }).subscribe({
      next: (r) => {
        if (r.call) this.call.set(r.call);
        const msg = [r.added.length ? `Ringing ${r.added.length} ${r.added.length === 1 ? 'person' : 'people'}` : '', r.busy.length ? `${r.busy.length} on another call` : ''].filter(Boolean).join(' · ');
        this.toast.show(msg || 'They are already on this call.');
      },
      error: (e) => this.toast.error(e?.error?.message || 'Could not add them.'),
    });
  }

  // ── MIRA Meet ──
  /** Join a meeting (Meet page, a link or a meeting ID). */
  joinMeeting(id: number, withVideo = true) {
    if (this.phase() !== 'idle') { this.toast.error(this.meeting()?.id === id ? 'You are already in this meeting.' : 'You are already in a call.'); return; }
    this.phase.set('connecting');
    this.http.post<{ token: string; url: string; meeting: MeetRef; waiting: LobbyGuest[]; notes?: { id: number } | null }>(`${this.meetApi}/${id}/join`, {}).subscribe({
      next: (r) => {
        this.meeting.set(r.meeting); this.lobby.set(r.waiting || []);
        this.notesOn.set(!!r.notes); this.resumeNotes = !!r.notes && r.meeting.isHost;
        this.call.set({ id: 0, conversationId: 0, kind: withVideo ? 'VIDEO' : 'AUDIO', status: 'ONGOING', startedById: r.meeting.hostId, createdAt: '', answeredAt: null, endedAt: null, durationSec: null, isGroup: true, groupName: r.meeting.title, groupAvatar: null, participants: [] });
        this.peer.set({ name: r.meeting.title, avatarUrl: null });
        this.camOn.set(withVideo);
        this.startClock();
        this.connect(r.url, r.token, withVideo).catch(() => this.reset('Could not join the meeting.'));
      },
      error: (e) => { this.phase.set('idle'); this.toast.error(e?.error?.message || 'Could not join the meeting.'); },
    });
  }
  admit(g: LobbyGuest, yes = true) {
    this.lobby.set(this.lobby().filter((x) => x.id !== g.id));
    this.http.post(`${this.meetApi}/guests/${g.id}/${yes ? 'admit' : 'deny'}`, {}).subscribe({ error: (e) => this.toast.error(e?.error?.message || 'Could not update the lobby.') });
  }
  muteAll() {
    const m = this.meeting(); if (!m) return;
    this.http.post<{ muted: number }>(`${this.meetApi}/${m.id}/mute-all`, {}).subscribe({ next: (r) => this.toast.show(r.muted ? `Muted ${r.muted}` : 'Everyone is already muted.'), error: (e) => this.toast.error(e?.error?.message || 'Could not mute.') });
  }
  removeFromMeeting(t: CallTile) {
    const m = this.meeting(); if (!m || t.local) return;
    this.http.post(`${this.meetApi}/${m.id}/remove`, { identity: t.id }).subscribe({ next: () => this.toast.show(`${t.name} removed`), error: (e) => this.toast.error(e?.error?.message || 'Could not remove them.') });
  }
  /** Invite company people and guests (by email) to the meeting that is on now. */
  addToMeeting(userIds: number[], emails: string[]) {
    const m = this.meeting(); if (!m) return;
    this.http.post<{ added: number }>(`${this.meetApi}/${m.id}/add-people`, { userIds, emails }).subscribe({
      next: (r) => this.toast.success(`Invited ${r.added} ${r.added === 1 ? 'person' : 'people'}. They got a link to join.`),
      error: (e) => this.toast.error(e?.error?.message || 'Could not invite them.'),
    });
  }
  copyMeetingLink() {
    const m = this.meeting(); if (!m) return;
    navigator.clipboard?.writeText(`${m.title}\nJoin: ${m.link}\nMeeting ID: ${m.code} · Passcode: ${m.passcode}`).then(() => this.toast.success('Invite copied'), () => this.toast.error('Could not copy.'));
  }
  private onMeet(e: any) {
    if (e.what === 'notes-ready') { this.notesReady.update((n) => n + 1); this.toast.show('📝 Meeting notes are ready. Open Meet → MIRA notes.', { duration: 6000 }); return; }
    if (e.what === 'invite') {
      if (this.meeting()?.id === e.meetingId || this.phase() !== 'idle') return; // already in it, or on another call
      this.meetInvite.set({ meetingId: e.meetingId, title: e.title, hostName: e.hostName, hostAvatar: e.hostAvatar });
      this.ringInvite();
      return;
    }
    if (e.what === 'lobby') {
      if (this.meeting()?.id === e.meetingId) {
        this.lobby.set(e.waiting || []);
        if (e.knock) { this.knockName.set(e.knock); this.tone('knock'); setTimeout(() => { if (this.knockName() === e.knock) this.knockName.set(''); }, 9000); }
      } else if (e.knock) this.toast.show(`${e.knock} is waiting to join "${e.title}". Join the meeting to let them in.`, { duration: 6000 });
    }
    if (e.what === 'soon' && this.meeting()?.id !== e.meetingId) this.toast.show(`📅 "${e.title}" starts soon. Open Meet to join.`, { duration: 8000 });
  }

  hangup() {
    if (this.meeting()) { this.reset(); return; }
    const c = this.call();
    if (c) this.http.post(`${this.api}/${c.id}/leave`, {}).subscribe({ error: () => {} });
    this.reset();
  }

  async toggleMic() {
    if (!this.room) { this.micOn.set(!this.micOn()); return; }
    const on = !this.micOn();
    await this.room.localParticipant.setMicrophoneEnabled(on).catch(() => this.toast.error('Microphone is blocked. Allow it in the browser.'));
    this.micOn.set(this.room.localParticipant.isMicrophoneEnabled);
    this.refresh();
  }
  async toggleCam() {
    if (!this.room) { this.camOn.set(!this.camOn()); return; }
    const on = !this.camOn();
    await this.room.localParticipant.setCameraEnabled(on).catch(() => this.toast.error('Camera is blocked or in use by another app.'));
    this.camOn.set(this.room.localParticipant.isCameraEnabled);
    if (on && this.blurOn()) await this.applyBlur();
    this.refresh();
  }
  async toggleShare() {
    if (!this.room) return;
    const on = !this.sharing();
    try { await this.room.localParticipant.setScreenShareEnabled(on, { audio: false }); } catch { /* cancelled the picker */ }
    this.sharing.set(this.room.localParticipant.isScreenShareEnabled);
    this.refresh();
  }

  // ── in-call chat ──
  private sendData(topic: string, obj: any) {
    return this.room?.localParticipant.publishData(enc.encode(JSON.stringify(obj)), { reliable: true, topic });
  }
  private myName() { return this.room?.localParticipant.name || 'You'; }
  private uid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 8); }

  async sendChat(text: string) {
    const t = text.trim().slice(0, 2000);
    if (!t || !this.room) return;
    const m: CallChatMsg = { id: this.uid(), fromId: this.room.localParticipant.identity, name: 'You', local: true, at: Date.now(), text: t };
    this.chatMsgs.set([...this.chatMsgs(), m]);
    await this.sendData('mira-chat', { id: m.id, text: t, name: this.myName() })?.catch(() => this.toast.error('Message not sent. Check your connection.'));
  }

  async sendFile(f: File) {
    if (!this.room) return;
    if (f.size > MAX_FILE) { this.toast.error('Files up to 10 MB can be shared in a call.'); return; }
    const id = this.uid();
    const m: CallChatMsg = { id, fromId: this.room.localParticipant.identity, name: 'You', local: true, at: Date.now(), file: { name: f.name, size: f.size, mime: f.type || 'application/octet-stream', url: URL.createObjectURL(f), progress: 0 } };
    this.chatMsgs.set([...this.chatMsgs(), m]);
    const bytes = new Uint8Array(await f.arrayBuffer());
    const chunks = Math.max(1, Math.ceil(bytes.length / CHUNK));
    try {
      await this.sendData('mira-file', { t: 'meta', id, name: f.name, size: f.size, mime: m.file!.mime, chunks, from: this.myName() });
      for (let i = 0; i < chunks; i++) {
        let bin = ''; const part = bytes.subarray(i * CHUNK, (i + 1) * CHUNK);
        for (let j = 0; j < part.length; j++) bin += String.fromCharCode(part[j]);
        await this.sendData('mira-file', { t: 'part', id, i, d: btoa(bin) });
        if (i % 10 === 0 || i === chunks - 1) this.setFileProgress(id, Math.round(((i + 1) / chunks) * 100));
      }
    } catch { this.toast.error('The file could not be sent.'); }
  }
  private setFileProgress(id: string, progress: number, url?: string) {
    this.chatMsgs.set(this.chatMsgs().map((x) => x.id === id && x.file ? { ...x, file: { ...x.file, progress, url: url ?? x.file.url } } : x));
  }

  react(emoji: string) {
    if (!this.room || !CALL_EMOJIS.includes(emoji)) return;
    this.showReaction(emoji, 'You');
    this.sendData('mira-react', { e: emoji, name: this.myName() })?.catch(() => {});
  }
  private showReaction(emoji: string, name: string) {
    const r: CallReaction = { key: Date.now() + Math.random(), emoji, name, x: 8 + Math.random() * 30 };
    this.reactions.set([...this.reactions(), r].slice(-20));
    setTimeout(() => this.reactions.set(this.reactions().filter((x) => x.key !== r.key)), 3200);
  }

  toggleChat() { const o = !this.chatOpen(); this.chatOpen.set(o); if (o) { this.chatUnread.set(0); this.chatBubbles.set([]); } }

  private onData(payload: Uint8Array, p?: Participant, topic?: string) {
    if (!p || !topic?.startsWith('mira-')) return;
    let d: any; try { d = JSON.parse(dec.decode(payload)); } catch { return; }
    const name = p.name || d.name || d.from || 'Someone';
    if (topic === 'mira-notes') { this.onNotesData(d, name); return; }
    if (topic === 'mira-react') { if (CALL_EMOJIS.includes(d.e)) this.showReaction(d.e, name); return; }
    if (topic === 'mira-chat' && typeof d.text === 'string') { this.addIncoming({ id: String(d.id || this.uid()), fromId: p.identity, name, local: false, at: Date.now(), text: d.text.slice(0, 2000) }); return; }
    if (topic === 'mira-file') {
      if (d.t === 'meta') {
        if (!(d.size > 0 && d.size <= MAX_FILE && d.chunks > 0 && d.chunks <= Math.ceil(MAX_FILE / CHUNK) + 1)) return;
        this.incomingFiles.set(d.id, { meta: d, parts: new Array(d.chunks), got: 0 });
        this.addIncoming({ id: d.id, fromId: p.identity, name, local: false, at: Date.now(), file: { name: String(d.name || 'file').slice(0, 200), size: d.size, mime: String(d.mime || 'application/octet-stream'), url: null, progress: 0 } });
      } else if (d.t === 'part') {
        const f = this.incomingFiles.get(d.id);
        if (!f || f.parts[d.i] !== undefined || d.i < 0 || d.i >= f.parts.length) return;
        f.parts[d.i] = d.d; f.got++;
        if (f.got === f.parts.length) {
          const bin = f.parts.map((x) => atob(x)).join('');
          const arr = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
          // Never render received files as HTML/SVG in the page; they are offered as downloads.
          const safeMime = /^(image\/(png|jpe?g|gif|webp)|application\/pdf)$/i.test(f.meta.mime) ? f.meta.mime : 'application/octet-stream';
          this.setFileProgress(d.id, 100, URL.createObjectURL(new Blob([arr], { type: safeMime })));
          this.incomingFiles.delete(d.id);
        } else if (f.got % 10 === 0) this.setFileProgress(d.id, Math.round((f.got / f.parts.length) * 100));
      }
    }
  }
  private addIncoming(m: CallChatMsg) {
    this.chatMsgs.set([...this.chatMsgs(), m].slice(-300));
    if (!this.chatOpen() || this.minimised()) {
      this.chatUnread.update((n) => n + 1);
      this.chatBubbles.set([...this.chatBubbles(), m].slice(-3));
      setTimeout(() => this.chatBubbles.set(this.chatBubbles().filter((x) => x.id !== m.id)), 5000);
      this.blip();
    }
  }
  private blip() { this.tone('msg'); }

  // ── MIRA notes (22 Dec 2026) ──
  /** Host only. Starts recording and live transcription for this meeting; everyone is told. */
  startNotes(resume = false) {
    const m = this.meeting();
    if (!m?.isHost || !this.room || this.recorder || this.notesBusy()) return;
    if (!MeetingNotesRecorder.supported()) { this.toast.error('This browser cannot record. Use Chrome or Edge to take MIRA notes.'); return; }
    this.notesBusy.set(true);
    this.http.post<{ id: number }>(`${this.notesApi}/start/${m.id}`, {}).subscribe({
      next: (r) => {
        this.notesBusy.set(false);
        if (!this.room || this.meeting()?.id !== m.id) return;
        this.notesId = r.id;
        const id = r.id;
        this.recorder = new MeetingNotesRecorder(this.room, {
          segment: (blob, speakerUserId, speakerName, atMs) => new Promise<void>((done) => {
            const f = new FormData();
            f.append('file', blob, 'piece.webm'); f.append('speakerName', speakerName); f.append('atMs', String(Math.round(atMs)));
            if (speakerUserId) f.append('speakerUserId', String(speakerUserId));
            this.http.post<{ text: string }>(`${this.notesApi}/${id}/segment`, f).subscribe({
              next: (x) => { console.info('[MIRA notes] transcript', speakerName, x?.text ? `"${x.text.slice(0, 80)}"` : '(nothing heard)'); if (x?.text) { this.addCaption(speakerName, x.text); this.sendData('mira-notes', { t: 'line', name: speakerName, text: x.text.slice(0, 600) })?.catch(() => {}); } done(); },
              error: (e) => { console.warn('[MIRA notes] piece upload failed', e?.status, e?.error?.message || e?.message); done(); },
            });
          }),
          audio: (blob) => new Promise<void>((done) => {
            const f = new FormData(); f.append('file', blob, 'audio.webm');
            this.http.post(`${this.notesApi}/${id}/audio`, f).subscribe({ next: () => done(), error: (e) => { console.warn('[MIRA notes] audio upload failed', e?.status, e?.error?.message || e?.message); done(); } });
          }),
        });
        this.recorder.start();
        this.notesOn.set(true);
        this.sendData('mira-notes', { t: 'state', on: true })?.catch(() => {});
        if (!resume) { this.tone('join'); this.toast.show('MIRA notes is on. Everyone in the meeting can see it.', { duration: 3500 }); }
      },
      error: (e) => { this.notesBusy.set(false); this.toast.error(e?.error?.message || 'Could not start MIRA notes.'); },
    });
  }
  /** Host only. Sends the last pieces, then MIRA writes the summary and posts it in chat. */
  async stopNotes() {
    const rec = this.recorder, id = this.notesId;
    if (!rec || !id) return;
    this.recorder = null; this.notesId = null;
    this.notesOn.set(false); this.notesBusy.set(true);
    this.sendData('mira-notes', { t: 'state', on: false })?.catch(() => {});
    this.tone('leave');
    await rec.finish();
    this.http.post(`${this.notesApi}/${id}/stop`, {}).subscribe({
      next: () => { this.notesBusy.set(false); this.toast.success('MIRA notes stopped. The summary will be in chat in a minute.', { duration: 4500 }); },
      error: () => { this.notesBusy.set(false); this.toast.error('Could not stop MIRA notes. It will stop by itself in a few minutes.'); },
    });
  }
  toggleCc() { const on = !this.ccOn(); this.ccOn.set(on); localStorage.setItem('miraCc', on ? '1' : '0'); }
  private addCaption(name: string, text: string) {
    const c = { key: Date.now() + Math.random(), name, text: String(text).slice(0, 600) };
    this.captions.set([...this.captions(), c].slice(-3));
    setTimeout(() => this.captions.set(this.captions().filter((x) => x.key !== c.key)), 9000);
  }
  private onNotesData(d: any, from: string) {
    if (d?.t === 'state') {
      const on = !!d.on;
      if (on && !this.notesOn()) { this.tone('join'); this.toast.show(`${from} turned on MIRA notes. This meeting is being recorded and transcribed.`, { duration: 5000 }); }
      if (!on && this.notesOn()) this.toast.show('MIRA notes stopped.', { duration: 2500 });
      this.notesOn.set(on);
      if (!on) this.captions.set([]);
    } else if (d?.t === 'line' && typeof d.text === 'string') this.addCaption(String(d.name || 'Someone').slice(0, 80), d.text);
  }
  /** Short, quiet notification tones made with Web Audio (no sound files). */
  tone(kind: 'join' | 'leave' | 'knock' | 'hand' | 'msg' | 'drop' | 'back' | 'weak') {
    const notes: Record<string, [number, number, number][]> = {
      join: [[660, 0, 0.16], [990, 0.11, 0.26]],
      leave: [[880, 0, 0.16], [587, 0.11, 0.28]],
      knock: [[523, 0, 0.12], [523, 0.16, 0.12], [784, 0.42, 0.18], [1047, 0.56, 0.32]],
      hand: [[784, 0, 0.2], [1047, 0.12, 0.3]],
      msg: [[1175, 0, 0.14]],
      drop: [[440, 0, 0.22], [330, 0.2, 0.34]],
      back: [[523, 0, 0.14], [659, 0.1, 0.14], [784, 0.2, 0.26]],
      weak: [[392, 0, 0.18]],
    };
    try {
      const ctx = new (window.AudioContext || (window as any).webkitAudioContext)(), t = ctx.currentTime;
      let end = 0;
      for (const [f, st, d] of notes[kind]) {
        const o = ctx.createOscillator(), g = ctx.createGain();
        o.type = 'sine'; o.frequency.value = f;
        g.gain.setValueAtTime(0.0001, t + st); g.gain.exponentialRampToValueAtTime(kind === 'knock' ? 0.09 : 0.06, t + st + 0.015); g.gain.exponentialRampToValueAtTime(0.0001, t + st + d);
        o.connect(g).connect(ctx.destination); o.start(t + st); o.stop(t + st + d + 0.02); end = Math.max(end, st + d);
      }
      setTimeout(() => ctx.close().catch(() => {}), (end + 0.3) * 1000);
    } catch { /* no sound */ }
  }

  /** Raise or lower my hand (shown to everyone on the call). */
  async toggleHand() {
    if (!this.room) return;
    const up = !this.handUp();
    await this.room.localParticipant.setAttributes({ hand: up ? '1' : '' }).catch(() => {});
    this.handUp.set(up);
    this.refresh();
  }

  /** Background blur on my camera (runs in the browser; nothing is uploaded). */
  async toggleBlur() {
    const on = !this.blurOn();
    this.blurOn.set(on);
    localStorage.setItem('miraCallBlur', on ? '1' : '0');
    await this.applyBlur();
  }
  private async applyBlur() {
    const tracks: (LocalVideoTrack | null)[] = [this.room?.localParticipant.getTrackPublication(Track.Source.Camera)?.track as LocalVideoTrack | null, this.testVideo() as LocalVideoTrack | null];
    for (const t of tracks) {
      if (!t || !this.canBlur) continue;
      try {
        if (this.blurOn()) { if (!t.getProcessor()) await t.setProcessor(BackgroundBlur(12)); }
        else if (t.getProcessor()) await t.stopProcessor();
      } catch { this.toast.error('Background blur is not available on this device.'); this.blurOn.set(false); }
    }
    this.refresh();
  }

  // ── devices ──
  async loadDevices() {
    try {
      const [mic, cam, spk] = await Promise.all([Room.getLocalDevices('audioinput'), Room.getLocalDevices('videoinput'), Room.getLocalDevices('audiooutput')]);
      this.devices.set({ mic, cam, spk });
    } catch { /* no permission yet */ }
  }
  async pick(kind: 'mic' | 'cam' | 'spk', id: string) {
    const p = { ...this.picked(), [kind]: id };
    this.picked.set(p);
    localStorage.setItem(DEV_KEY, JSON.stringify(p));
    const lk = kind === 'mic' ? 'audioinput' : kind === 'cam' ? 'videoinput' : 'audiooutput';
    if (this.room) await this.room.switchActiveDevice(lk as MediaDeviceKind, id).catch(() => this.toast.error('Could not switch to that device.'));
    else if (this.devicesOpen()) await this.startTest();
    if (kind === 'mic') this.watchMic();
  }
  /** Opens device settings. When not in a call it also starts a mic + camera test. */
  async openDevices() {
    this.devicesOpen.set(true);
    if (!this.room) await this.startTest();
    await this.loadDevices();
    this.watchMic();
  }
  closeDevices() { this.devicesOpen.set(false); if (!this.room) this.stopTest(); }
  private testMic: LocalAudioTrack | null = null;
  private async startTest() {
    this.stopTest(false);
    try {
      this.testMic = await createLocalAudioTrack({ deviceId: this.picked().mic, echoCancellation: true, noiseSuppression: true });
      const v = await createLocalVideoTrack({ deviceId: this.picked().cam }).catch(() => null);
      this.testVideo.set(v);
      if (v && this.blurOn()) await this.applyBlur();
    } catch { this.toast.error('Microphone or camera is blocked. Allow it in the browser.'); }
    await this.loadDevices();
    this.watchMic();
  }
  private stopTest(clearMeter = true) {
    this.testMic?.stop(); this.testMic = null;
    (this.testVideo() as LocalVideoTrack | null)?.stop(); this.testVideo.set(null);
    if (clearMeter) this.stopMeter();
  }
  /** Plays a short tone on the chosen speaker. */
  async testSpeaker() {
    try {
      const ctx = new AudioContext();
      const dest = ctx.createMediaStreamDestination();
      const o = ctx.createOscillator(), g = ctx.createGain();
      o.frequency.value = 660; g.gain.value = 0.15; o.connect(g).connect(dest); o.start(); o.stop(ctx.currentTime + 0.6);
      const a = new Audio() as HTMLAudioElement & { setSinkId?: (id: string) => Promise<void> };
      a.srcObject = dest.stream;
      if (this.picked().spk && a.setSinkId) await a.setSinkId(this.picked().spk!).catch(() => {});
      await a.play();
      setTimeout(() => { a.pause(); ctx.close().catch(() => {}); }, 800);
    } catch { this.toast.error('Could not play a test sound.'); }
  }
  private meter: { stop: () => void } | null = null;
  private watchMic() {
    this.stopMeter();
    const track = (this.room?.localParticipant.getTrackPublication(Track.Source.Microphone)?.track as LocalAudioTrack | undefined) || this.testMic;
    const mst = track?.mediaStreamTrack;
    if (!mst) return;
    try {
      const ctx = new AudioContext();
      const src = ctx.createMediaStreamSource(new MediaStream([mst]));
      const an = ctx.createAnalyser(); an.fftSize = 512; src.connect(an);
      const buf = new Uint8Array(an.fftSize);
      const iv = setInterval(() => {
        an.getByteTimeDomainData(buf);
        let sum = 0; for (const b of buf) { const x = (b - 128) / 128; sum += x * x; }
        this.micLevel.set(Math.min(1, Math.sqrt(sum / buf.length) * 4));
      }, 80);
      this.meter = { stop: () => { clearInterval(iv); ctx.close().catch(() => {}); this.micLevel.set(0); } };
    } catch { /* no meter */ }
  }
  private stopMeter() { this.meter?.stop(); this.meter = null; }

  // ── LiveKit ──
  private async connect(url: string, token: string, video: boolean) {
    this.stopTest();
    const d = this.picked();
    const room = new Room({
      adaptiveStream: true, dynacast: true,
      audioCaptureDefaults: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, deviceId: d.mic },
      videoCaptureDefaults: { deviceId: d.cam },
      audioOutput: d.spk ? { deviceId: d.spk } : undefined,
    });
    this.room = room;
    const r = () => this.zone.run(() => this.refresh());
    room
      // Soft join / leave tones (22 Dec 2026)
      .on(RoomEvent.ParticipantConnected, () => { r(); if (this.phase() === 'live') this.tone('join'); if (this.recorder) this.sendData('mira-notes', { t: 'state', on: true })?.catch(() => {}); })
      .on(RoomEvent.ParticipantDisconnected, () => { r(); if (this.room) this.tone('leave'); })
      .on(RoomEvent.TrackSubscribed, (t: RemoteTrack) => { if (t.kind === Track.Kind.Audio) this.attachAudio(t); r(); })
      .on(RoomEvent.TrackUnsubscribed, (t: RemoteTrack) => { t.detach().forEach((el) => el.remove()); r(); })
      .on(RoomEvent.TrackMuted, r).on(RoomEvent.TrackUnmuted, r)
      .on(RoomEvent.LocalTrackPublished, r).on(RoomEvent.LocalTrackUnpublished, r)
      .on(RoomEvent.ActiveSpeakersChanged, r)
      .on(RoomEvent.ConnectionQualityChanged, r)
      .on(RoomEvent.ParticipantAttributesChanged, r)
      .on(RoomEvent.DataReceived, (payload: Uint8Array, p?: Participant, _k?: any, topic?: string) => this.zone.run(() => this.onData(payload, p, topic)))
      .on(RoomEvent.MediaDevicesChanged, () => this.zone.run(() => this.loadDevices()))
      .on(RoomEvent.ConnectionStateChanged, (s: ConnectionState) => this.zone.run(() => {
        // Like Google Meet (22 Dec 2026): warning tone when my connection drops, a soft tone when it is back.
        const was = this.reconnecting(), now = s === ConnectionState.Reconnecting || s === ConnectionState.SignalReconnecting;
        this.reconnecting.set(now);
        if (now && !was) this.tone('drop');
        if (!now && was && s === ConnectionState.Connected) { this.tone('back'); this.toast.show('You are back online', { duration: 2500 }); }
      }))
      .on(RoomEvent.Reconnecting, () => this.zone.run(() => { if (!this.reconnecting()) { this.reconnecting.set(true); this.tone('drop'); } }))
      .on(RoomEvent.Reconnected, () => this.zone.run(() => { if (this.reconnecting()) { this.reconnecting.set(false); this.tone('back'); this.toast.show('You are back online', { duration: 2500 }); } }))
      .on(RoomEvent.Disconnected, (why?: DisconnectReason) => this.zone.run(() => {
        if (this.room !== room || this.phase() === 'idle') return;
        // Joined from another window or device: only this window steps out; the call keeps going.
        if (why === DisconnectReason.DUPLICATE_IDENTITY) { this.reset('You joined this call in another window.'); return; }
        this.hangup();
      }));
    try {
      await room.connect(url, token);
      if (this.room !== room) { room.disconnect(); return; }
      await room.localParticipant.setMicrophoneEnabled(this.micOn()).catch(() => { this.micOn.set(false); this.toast.error('Microphone is blocked. Allow it in the browser to talk.'); });
      if (video) await room.localParticipant.setCameraEnabled(true).catch(() => { this.camOn.set(false); this.toast.error('Camera is blocked or in use by another app.'); });
      if (video && this.blurOn()) await this.applyBlur();
      this.loadDevices();
      if (this.devicesOpen()) this.watchMic();
      this.zone.run(() => { if (this.phase() === 'connecting') this.phase.set('live'); this.refresh(); });
      // The host reloaded or rejoined while MIRA notes was on: carry on taking notes.
      if (this.resumeNotes) { this.resumeNotes = false; this.zone.run(() => this.startNotes(true)); }
    } catch (e: any) {
      this.zone.run(() => { this.toast.error('Could not connect the call. Check your internet and try again.'); this.hangup(); });
    }
  }

  private attachAudio(t: RemoteTrack) {
    if (!this.audioBox) { this.audioBox = document.createElement('div'); this.audioBox.style.display = 'none'; document.body.appendChild(this.audioBox); }
    const el = t.attach();
    this.audioBox.appendChild(el);
  }

  private refresh() {
    const room = this.room;
    if (!room) { this.tiles.set([]); return; }
    const all: Participant[] = [room.localParticipant as LocalParticipant, ...Array.from(room.remoteParticipants.values())];
    this.tiles.set(all.map((p) => ({
      id: p.identity, userId: Number(p.identity) || 0, name: p.name || 'Someone', local: p === room.localParticipant,
      speaking: p.isSpeaking, micOn: p.isMicrophoneEnabled,
      video: p.getTrackPublication(Track.Source.Camera)?.track && !p.getTrackPublication(Track.Source.Camera)?.isMuted ? p.getTrackPublication(Track.Source.Camera)!.track! : null,
      screen: p.getTrackPublication(Track.Source.ScreenShare)?.track || null,
      lost: p.connectionQuality === ConnectionQuality.Lost,
      quality: p.connectionQuality === ConnectionQuality.Excellent ? 3 : p.connectionQuality === ConnectionQuality.Good ? 2 : p.connectionQuality === ConnectionQuality.Poor ? 1 : 0,
      hand: p.attributes?.['hand'] === '1',
    })));
    // The camera button always shows the real camera state (22 Dec 2026: a meeting showed it as off while it was on).
    this.camOn.set(room.localParticipant.isCameraEnabled);
    this.noticeHands();
    this.noticeLost();

    this.recorder?.sync();
    if (this.phase() === 'outgoing' && room.remoteParticipants.size) { this.stopRing(); this.phase.set('live'); this.startClock(); }
  }

  /** A teammate's connection dropped: one low tone and a note; nothing when it comes back on its own. */
  private lostBefore = new Set<string>();
  private noticeLost() {
    const now = new Set(this.tiles().filter((t) => t.lost && !t.local).map((t) => t.id));
    for (const t of this.tiles()) if (t.lost && !t.local && !this.lostBefore.has(t.id)) { this.tone('weak'); this.toast.show(`${t.name}'s connection dropped. Reconnecting…`, { duration: 3000 }); }
    this.lostBefore = now;
  }
  /** Shows a pop-up and a soft chime when someone else raises a hand. */
  private noticeHands() {
    const now = new Set(this.tiles().filter((t) => t.hand).map((t) => t.id));
    for (const t of this.tiles()) {
      if (!t.hand || t.local || this.handsBefore.has(t.id)) continue;
      const key = Date.now() + Math.random();
      this.handPops.set([...this.handPops(), { key, name: t.name }].slice(-3));
      setTimeout(() => this.handPops.set(this.handPops().filter((x) => x.key !== key)), 4000);
      this.chime();
    }
    this.handsBefore = now;
  }
  private chime() { this.tone('hand'); }

  private startClock(at?: string | null) {
    if (!this.startedAt()) this.startedAt.set(at ? new Date(at).getTime() : Date.now());
    if (!this.tick) this.tick = setInterval(() => this.now.set(Date.now()), 1000);
  }

  private reset(message?: string) {
    this.stopRing();
    const room = this.room;
    this.room = null;
    room?.disconnect().catch(() => {});
    this.audioBox?.remove(); this.audioBox = null;
    clearInterval(this.tick); this.tick = null;
    this.phase.set('idle'); this.call.set(null); this.peer.set(null); this.tiles.set([]);
    this.micOn.set(true); this.camOn.set(false); this.sharing.set(false); this.minimised.set(false);
    this.startedAt.set(null); this.reconnecting.set(false); this.handUp.set(false); this.handPops.set([]); this.ringNote.set(''); this.meeting.set(null); this.lobby.set([]); this.knockName.set('');
    // In-call chat ends with the call: nothing is kept.
    for (const m of this.chatMsgs()) if (m.file?.url) URL.revokeObjectURL(m.file.url);
    this.chatMsgs.set([]); this.chatOpen.set(false); this.chatUnread.set(0); this.chatBubbles.set([]); this.reactions.set([]); this.incomingFiles.clear(); this.handsBefore = new Set(); this.lostBefore = new Set();
    this.stopMeter(); this.devicesOpen.set(false);
    // Leaving ends MIRA notes: the last pieces are sent, then the summary is written.
    const rec = this.recorder, nid = this.notesId;
    this.recorder = null; this.notesId = null; this.resumeNotes = false;
    this.notesOn.set(false); this.notesBusy.set(false); this.captions.set([]);
    if (rec && nid) rec.finish().finally(() => this.http.post(`${this.notesApi}/${nid}/stop`, {}).subscribe({ error: () => {} }));
    if (message) this.toast.show(message, { duration: 3500 });
  }

  // ── ringtone (Web Audio, no file) ──
  private startRing(outgoing = false) {
    this.stopRing();
    try {
      const ctx = new (window.AudioContext || (window as any).webkitAudioContext)();
      let alive = true;
      const beep = () => {
        if (!alive) return;
        const t = ctx.currentTime;
        const tones = outgoing ? [[440, 0, 0.9]] : [[880, 0, 0.18], [660, 0.22, 0.18], [880, 0.6, 0.18], [660, 0.82, 0.18]];
        for (const [f, s, d] of tones) {
          const o = ctx.createOscillator(), g = ctx.createGain();
          o.frequency.value = f; o.type = 'sine';
          g.gain.setValueAtTime(0.0001, t + s); g.gain.exponentialRampToValueAtTime(outgoing ? 0.05 : 0.18, t + s + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + s + d);
          o.connect(g).connect(ctx.destination); o.start(t + s); o.stop(t + s + d + 0.05);
        }
      };
      beep();
      const iv = setInterval(beep, outgoing ? 3000 : 2200);
      this.ring = { stop: () => { alive = false; clearInterval(iv); ctx.close().catch(() => {}); } };
    } catch { this.ring = null; }
  }
  private stopRing() { this.ring?.stop(); this.ring = null; }
  /** Soft meeting-invite ring: rings for 30 s, the card stays until answered or closed. */
  private ringInvite() {
    this.stopInviteRing();
    try {
      const ctx = new (window.AudioContext || (window as any).webkitAudioContext)();
      let alive = true;
      const beep = () => {
        if (!alive) return;
        const t = ctx.currentTime;
        for (const [f, s, d] of [[659, 0, 0.22], [784, 0.18, 0.22], [988, 0.36, 0.4]]) {
          const o = ctx.createOscillator(), g = ctx.createGain();
          o.type = 'sine'; o.frequency.value = f;
          g.gain.setValueAtTime(0.0001, t + s); g.gain.exponentialRampToValueAtTime(0.12, t + s + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + s + d);
          o.connect(g).connect(ctx.destination); o.start(t + s); o.stop(t + s + d + 0.05);
        }
      };
      beep();
      const iv = setInterval(beep, 2600);
      this.inviteRing = { stop: () => { alive = false; clearInterval(iv); ctx.close().catch(() => {}); } };
    } catch { this.inviteRing = null; }
    this.inviteTimer = setTimeout(() => this.stopInviteRing(), 30_000);
  }
  stopInviteRing() { this.inviteRing?.stop(); this.inviteRing = null; clearTimeout(this.inviteTimer); this.inviteTimer = null; }
  closeInvite() { this.stopInviteRing(); this.meetInvite.set(null); }

  // ── history ──
  history() { return this.http.get<CallHistoryRow[]>(`${this.api}/history`); }
  adminLog() { return this.http.get<CallHistoryRow[]>(`${this.api}/admin-log`); }
}

export function fmt(s: number) {
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60;
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(x).padStart(2, '0')}` : `${m}:${String(x).padStart(2, '0')}`;
}
