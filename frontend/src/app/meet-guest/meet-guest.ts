import { Component, NgZone, OnDestroy, OnInit, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { Room, RoomEvent, Track, RemoteTrack, Participant, DisconnectReason } from 'livekit-client';
import { LucideMic, LucideMicOff, LucideVideo, LucideVideoOff, LucidePhoneOff, LucideMonitorUp } from '@lucide/angular';
import { MeetingsService } from '../services/meetings.service';
import { LkTrackDirective } from '../shared/components/call-window/call-window';
import { AuthService } from '../services/auth.service';

type Step = 'loading' | 'form' | 'waiting' | 'joining' | 'in' | 'denied' | 'left' | 'error';
interface GTile { id: string; name: string; local: boolean; video: Track | null; screen: Track | null; micOn: boolean; speaking: boolean }

/**
 * MIRA Meet guest page (21 Dec 2026): people outside the company open the meeting link, type their name and the
 * passcode, wait in the lobby, and join once the host lets them in. No MIRA login; they only ever see this one meeting.
 */
@Component({
  selector: 'app-meet-guest',
  standalone: true,
  imports: [CommonModule, FormsModule, LkTrackDirective, LucideMic, LucideMicOff, LucideVideo, LucideVideoOff, LucidePhoneOff, LucideMonitorUp],
  templateUrl: './meet-guest.html',
  styleUrl: './meet-guest.css',
})
export class MeetGuestComponent implements OnInit, OnDestroy {
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private svc = inject(MeetingsService);
  private auth = inject(AuthService);
  private zone = inject(NgZone);

  code = '';
  step = signal<Step>('loading');
  info = signal<{ title: string; hostName: string; companyName: string | null; scheduled: boolean; nextAt: string | null; durationMin: number; notesOn?: boolean } | null>(null);
  /** MIRA notes (22 Dec 2026): the host is recording and transcribing; guests are told and see captions. */
  notesOn = signal(false);
  captions = signal<{ key: number; name: string; text: string }[]>([]);
  name = signal(localStorage.getItem('miraGuestName') || '');
  passcode = signal('');
  err = signal('');
  micOn = signal(true);
  camOn = signal(true);
  sharing = signal(false);
  tiles = signal<GTile[]>([]);
  cols = computed(() => { const n = this.tiles().length; return n <= 1 ? 1 : n <= 4 ? 2 : n <= 9 ? 3 : 4; });
  loggedIn = computed(() => !!this.auth.currentUser());

  private secret = '';
  private poll: any = null;
  private room: Room | null = null;
  private audioBox: HTMLDivElement | null = null;

  ngOnInit() {
    this.code = String(this.route.snapshot.paramMap.get('code') || '').replace(/\D/g, '');
    this.passcode.set(this.route.snapshot.queryParamMap.get('p') || '');
    this.svc.guestInfo(this.code).subscribe({
      next: (r) => { this.info.set(r); this.notesOn.set(!!r.notesOn); this.step.set('form'); },
      error: (e) => { this.err.set(e?.error?.message || 'This meeting link is not valid.'); this.step.set('error'); },
    });
  }
  ngOnDestroy() { this.stopPoll(); this.room?.disconnect().catch(() => {}); this.audioBox?.remove(); }

  when() {
    const i = this.info(); if (!i?.scheduled || !i.nextAt) return '';
    const d = new Date(i.nextAt);
    return `${d.toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' })} · ${d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })} · ${i.durationMin} min`;
  }

  /** Company people: open it in MIRA Chat as themselves instead of as a guest. */
  joinAsMe() {
    this.svc.lookup(this.code, this.passcode()).subscribe({
      next: (m) => this.router.navigate(['/chat'], { queryParams: { page: 'meet', join: m.id } }),
      error: (e) => this.err.set(e?.error?.message || 'Could not open the meeting.'),
    });
  }

  ask() {
    const n = this.name().trim();
    if (n.length < 2) { this.err.set('Type your name.'); return; }
    if (!this.passcode().trim()) { this.err.set('Type the passcode from your invite.'); return; }
    this.err.set(''); localStorage.setItem('miraGuestName', n);
    this.svc.knock(this.code, n, this.passcode().trim()).subscribe({
      next: (r) => { this.secret = r.secret; this.step.set('waiting'); this.check(); this.poll = setInterval(() => this.check(), 3000); },
      error: (e) => this.err.set(e?.error?.message || 'Could not reach the meeting.'),
    });
  }
  private check() {
    this.svc.guestStatus(this.secret).subscribe({
      next: (r) => {
        if (r.status === 'DENIED') { this.stopPoll(); this.step.set('denied'); }
        else if (r.status === 'ADMITTED' && r.token && r.url && this.step() === 'waiting') { this.stopPoll(); this.notesOn.set(!!r.notesOn); this.connect(r.url, r.token); }
      },
      error: (e) => { if (e?.status === 404) { this.stopPoll(); this.err.set(e?.error?.message || 'The meeting ended.'); this.step.set('error'); } },
    });
  }
  private stopPoll() { if (this.poll) clearInterval(this.poll); this.poll = null; }
  cancelWait() { this.stopPoll(); this.step.set('form'); }

  private async connect(url: string, token: string) {
    this.step.set('joining');
    const room = new Room({ adaptiveStream: true, dynacast: true });
    this.room = room;
    const r = () => this.zone.run(() => this.refresh());
    room
      .on(RoomEvent.ParticipantConnected, r).on(RoomEvent.ParticipantDisconnected, r)
      .on(RoomEvent.TrackSubscribed, (t: RemoteTrack) => { if (t.kind === Track.Kind.Audio) this.attachAudio(t); r(); })
      .on(RoomEvent.TrackUnsubscribed, (t: RemoteTrack) => { t.detach().forEach((el) => el.remove()); r(); })
      .on(RoomEvent.TrackMuted, r).on(RoomEvent.TrackUnmuted, r).on(RoomEvent.LocalTrackPublished, r).on(RoomEvent.LocalTrackUnpublished, r)
      .on(RoomEvent.ActiveSpeakersChanged, r)
      .on(RoomEvent.DataReceived, (payload: Uint8Array, p?: Participant, _k?: any, topic?: string) => this.zone.run(() => this.onData(payload, p, topic)))
      .on(RoomEvent.Disconnected, (why?: DisconnectReason) => this.zone.run(() => {
        this.room = null; this.tiles.set([]);
        this.step.set(why === DisconnectReason.PARTICIPANT_REMOVED ? 'denied' : 'left');
      }));
    try {
      await room.connect(url, token);
      await room.localParticipant.setMicrophoneEnabled(this.micOn()).catch(() => this.micOn.set(false));
      await room.localParticipant.setCameraEnabled(this.camOn()).catch(() => this.camOn.set(false));
      this.zone.run(() => { this.step.set('in'); this.refresh(); });
    } catch {
      this.zone.run(() => { this.err.set('Could not connect to the meeting. Check your internet and try again.'); this.step.set('error'); });
    }
  }
  private attachAudio(t: RemoteTrack) {
    if (!this.audioBox) { this.audioBox = document.createElement('div'); this.audioBox.hidden = true; document.body.appendChild(this.audioBox); }
    this.audioBox.appendChild(t.attach());
  }
  private refresh() {
    const room = this.room; if (!room) return;
    const all: Participant[] = [room.localParticipant, ...Array.from(room.remoteParticipants.values())];
    this.tiles.set(all.map((p) => {
      const cam = p.getTrackPublication(Track.Source.Camera);
      return { id: p.identity, name: p.name || 'Someone', local: p === room.localParticipant, micOn: p.isMicrophoneEnabled, speaking: p.isSpeaking,
        video: cam?.track && !cam.isMuted ? cam.track : null, screen: p.getTrackPublication(Track.Source.ScreenShare)?.track || null };
    }));
    this.micOn.set(room.localParticipant.isMicrophoneEnabled);
  }
  async toggleMic() { const on = !this.micOn(); this.micOn.set(on); if (this.room) await this.room.localParticipant.setMicrophoneEnabled(on).catch(() => this.micOn.set(!on)); this.refresh(); }
  async toggleCam() { const on = !this.camOn(); this.camOn.set(on); if (this.room) await this.room.localParticipant.setCameraEnabled(on).catch(() => this.camOn.set(!on)); this.refresh(); }
  async toggleShare() {
    if (!this.room) return; const on = !this.sharing();
    try { await this.room.localParticipant.setScreenShareEnabled(on); this.sharing.set(on); } catch { this.sharing.set(false); }
    this.refresh();
  }
  private onData(payload: Uint8Array, p?: Participant, topic?: string) {
    if (topic !== 'mira-notes' || !p) return;
    let d: any; try { d = JSON.parse(new TextDecoder().decode(payload)); } catch { return; }
    if (d?.t === 'state') { this.notesOn.set(!!d.on); if (!d.on) this.captions.set([]); }
    else if (d?.t === 'line' && typeof d.text === 'string') {
      const c = { key: Date.now() + Math.random(), name: String(d.name || 'Someone').slice(0, 80), text: d.text.slice(0, 600) };
      this.captions.set([...this.captions(), c].slice(-3));
      setTimeout(() => this.captions.set(this.captions().filter((x) => x.key !== c.key)), 9000);
    }
  }
  leave() { this.room?.disconnect().catch(() => {}); this.step.set('left'); }
  initials(n: string) { return n.split(/\s+/).filter(Boolean).slice(0, 2).map((x) => x[0]).join('').toUpperCase(); }
  trackTile = (_: number, t: GTile) => t.id;
}
