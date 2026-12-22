import { Participant, Room, Track } from 'livekit-client';

/**
 * MIRA notes recorder (22 Dec 2026). Runs only in the host's browser while MIRA notes is on.
 *  - Each speaker's voice is cut into short pieces at natural pauses (6–15 s) and only sent if they spoke;
 *    the server turns each piece into text with Groq Whisper Turbo and knows who said it.
 *  - One mixed recording of everyone is sent every 15 s and appended into one file for playback (kept 30 days).
 */
export interface NotesUpload {
  segment(blob: Blob, speakerUserId: number | null, speakerName: string, atMs: number): Promise<void>;
  audio(blob: Blob): Promise<void>;
}

const MIN_MS = 6000, MAX_MS = 15000, TICK = 300;
/** Console logs for checking MIRA notes on live (22 Dec 2026). Filter the console by "MIRA notes". */
const log = (...a: any[]) => console.info('%c[MIRA notes]', 'color:#2563eb;font-weight:600', ...a);

function pickMime() {
  for (const m of ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus', 'audio/mp4']) {
    if (typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(m)) return m;
  }
  return '';
}

interface Lane { identity: string; userId: number | null; name: string; track: MediaStreamTrack; rec: MediaRecorder | null; chunks: Blob[]; startAt: number; spoke: boolean; src: MediaStreamAudioSourceNode | null }
/** Each recorder keeps its own pieces, so a new piece never mixes with the one being closed. */

export class MeetingNotesRecorder {
  private lanes = new Map<string, Lane>();
  private ctx: AudioContext | null = null;
  private dest: MediaStreamAudioDestinationNode | null = null;
  private mixRec: MediaRecorder | null = null;
  private timer: any = null;
  private queue: Promise<void> = Promise.resolve();
  private mixQueue: Promise<void> = Promise.resolve();
  private mime = pickMime();
  private stopped = false;
  readonly startedAt = Date.now();

  constructor(private room: Room, private up: NotesUpload) {}

  static supported() { return typeof MediaRecorder !== 'undefined' && !!pickMime(); }

  start() {
    try {
      this.ctx = new (window.AudioContext || (window as any).webkitAudioContext)();
      this.dest = this.ctx.createMediaStreamDestination();
      this.mixRec = new MediaRecorder(this.dest.stream, this.mime ? { mimeType: this.mime, audioBitsPerSecond: 32000 } : undefined);
      this.mixRec.ondataavailable = (e) => { if (e.data?.size) this.mixQueue = this.mixQueue.then(() => this.up.audio(e.data).catch(() => undefined)); };
      this.mixRec.start(15000);
    } catch { this.mixRec = null; }
    log('started', { mime: this.mime || 'browser default', mixRecording: !!this.mixRec });
    this.sync();
    this.timer = setInterval(() => this.tick(), TICK);
  }

  /** Called whenever people or tracks change. */
  sync() {
    if (this.stopped) return;
    const all: Participant[] = [this.room.localParticipant, ...Array.from(this.room.remoteParticipants.values())];
    const seen = new Set<string>();
    for (const p of all) {
      const pub = p.getTrackPublication(Track.Source.Microphone);
      const mst = pub?.track?.mediaStreamTrack;
      if (!mst || mst.readyState !== 'live') continue;
      seen.add(p.identity);
      const cur = this.lanes.get(p.identity);
      if (cur && cur.track === mst) continue;
      if (cur) this.closeLane(cur, true);
      this.openLane(p, mst);
    }
    for (const [id, l] of this.lanes) if (!seen.has(id)) { log('stopped listening to', l.name); this.closeLane(l, true); this.lanes.delete(id); }
  }

  private openLane(p: Participant, track: MediaStreamTrack) {
    const guest = p.identity.startsWith('guest-');
    const lane: Lane = { identity: p.identity, userId: guest ? null : Number(p.identity) || null, name: (p.name || 'Someone').replace(/\s*\(guest\)$/, '') + (guest ? ' (guest)' : ''), track, rec: null, chunks: [], startAt: Date.now(), spoke: false, src: null };
    if (this.ctx && this.dest) {
      try { lane.src = this.ctx.createMediaStreamSource(new MediaStream([track])); lane.src.connect(this.dest); } catch { lane.src = null; }
    }
    this.lanes.set(p.identity, lane);
    log('listening to', lane.name, { identity: p.identity, inMix: !!lane.src });
    this.begin(lane);
  }

  private begin(lane: Lane) {
    if (this.stopped) return;
    try {
      const rec = new MediaRecorder(new MediaStream([lane.track]), this.mime ? { mimeType: this.mime, audioBitsPerSecond: 24000 } : undefined);
      const chunks: Blob[] = [];
      lane.rec = rec; lane.chunks = chunks; lane.startAt = Date.now(); lane.spoke = false;
      rec.ondataavailable = (e) => { if (e.data?.size) chunks.push(e.data); };
      rec.start();
    } catch (e) { lane.rec = null; log('could not record', lane.name, e); }
  }

  /** Ends the current piece of this lane and sends it if they spoke. */
  private cut(lane: Lane, restart: boolean) {
    const rec = lane.rec; if (!rec) { if (restart) this.begin(lane); return; }
    const spoke = lane.spoke, startAt = lane.startAt, name = lane.name, userId = lane.userId, chunks = lane.chunks;
    rec.onstop = () => {
      if (spoke && chunks.length) {
        const blob = new Blob(chunks, { type: rec.mimeType || this.mime || 'audio/webm' });
        const secs = ((Date.now() - startAt) / 1000).toFixed(1);
        if (blob.size > 1500) { log('piece sent', name, `${secs} s`, `${Math.round(blob.size / 1024)} KB`); this.queue = this.queue.then(() => this.up.segment(blob, userId, name, startAt - this.startedAt).catch(() => undefined)); }
        else log('piece too small, skipped', name, `${blob.size} bytes`);
      } else if (!spoke) log('silent piece skipped', name);
    };
    try { rec.stop(); } catch { /* already stopped */ }
    lane.rec = null;
    if (restart) this.begin(lane);
  }

  private closeLane(lane: Lane, flush: boolean) {
    if (flush) this.cut(lane, false); else { try { lane.rec?.stop(); } catch { /* */ } }
    try { lane.src?.disconnect(); } catch { /* */ }
  }

  private tick() {
    const now = Date.now();
    const parts = new Map<string, Participant>([[this.room.localParticipant.identity, this.room.localParticipant], ...Array.from(this.room.remoteParticipants.entries())]);
    for (const lane of this.lanes.values()) {
      const p = parts.get(lane.identity);
      const speaking = !!p && (p.isSpeaking || (p.audioLevel || 0) > 0.03) && (p.isMicrophoneEnabled ?? true);
      if (speaking) lane.spoke = true;
      const age = now - lane.startAt;
      // Cut at a pause after 6 s, or anyway at 15 s; silent pieces are thrown away.
      if ((age >= MIN_MS && !speaking) || age >= MAX_MS) {
        if (!lane.spoke) { if (age >= MAX_MS) this.cut(lane, true); continue; }
        this.cut(lane, true);
      }
    }
  }

  /** Stops everything, sends the last pieces and waits for all uploads. */
  async finish() {
    if (this.stopped) return;
    this.stopped = true;
    log('stopping: sending the last pieces');
    clearInterval(this.timer);
    for (const l of this.lanes.values()) this.closeLane(l, true);
    this.lanes.clear();
    await new Promise<void>((res) => {
      if (!this.mixRec || this.mixRec.state === 'inactive') return res();
      this.mixRec.onstop = () => res();
      try { this.mixRec.stop(); } catch { res(); }
    });
    await new Promise((r) => setTimeout(r, 50));
    await Promise.all([this.queue, this.mixQueue]);
    log('stopped, all uploads done');
    this.ctx?.close().catch(() => undefined);
  }
}
