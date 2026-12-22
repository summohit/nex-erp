import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import * as fs from 'fs';
import * as path from 'path';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationsGateway } from '../notifications/notifications.gateway';
import { NotificationsService } from '../notifications/notifications.service';
import { AiService } from '../ai/ai.service';
import { ChatUser } from './team-chat.service';
import { TeamChatMeetingsService } from './team-chat-meetings.service';

const AUDIO_DIR = process.env.MEETING_AUDIO_DIR || path.join(process.cwd(), 'private-uploads', 'meeting-audio');
const AUDIO_DAYS = 30; // decided 22 Dec 2026: audio 30 days, notes forever
const MAX_SEGMENT = 3 * 1024 * 1024;
const MAX_AUDIO = 400 * 1024 * 1024;
const isSuper = (u: ChatUser) => ['SUPERADMIN', 'SUPER_ADMIN'].includes(String(u.role || '').toUpperCase());
/** Whisper sometimes "hears" these in silence; drop them. */
const NOISE = /^(\W*|thank you\.?|thanks for watching!?|you|bye\.?|subtitles by .*|\[.*\]|\(.*\))$/i;
const ids = (s: string) => s.split(',').filter(Boolean).map(Number);
const mmss = (ms: number) => { const t = Math.floor(ms / 1000); return `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`; };

export interface NoteSummary { summary: string; decisions: string[]; questions: string[]; actions: { text: string; owner: string | null; ownerUserId: number | null; due?: string | null }[] }

/**
 * MIRA notes (22 Dec 2026): AI notetaker for MIRA Meet, like ClickUp / monday notetakers.
 * The host's browser records the meeting: each speaker's voice in short pieces (transcribed by Groq Whisper Turbo,
 * which also gives live captions) and one mixed audio file for playback. When it stops, MIRA writes a summary,
 * decisions, open questions and action items. Notes are for people who attended (and Super Admin); audio is deleted after 30 days.
 */
@Injectable()
export class TeamChatNotesService implements OnModuleInit, OnModuleDestroy {
  private log = new Logger('MIRA notes');
  private timer: NodeJS.Timeout | null = null;
  constructor(private prisma: PrismaService, private gateway: NotificationsGateway, private bell: NotificationsService, private ai: AiService, private meet: TeamChatMeetingsService) {}

  onModuleInit() { this.timer = setInterval(() => this.sweep().catch((e) => this.log.warn(e?.message)), 10 * 60_000); }
  onModuleDestroy() { if (this.timer) clearInterval(this.timer); }

  private async meetingForHost(u: ChatUser, meetingId: number) {
    const m = await this.prisma.teamChatMeeting.findFirst({ where: { id: meetingId, companyId: u.companyId } });
    if (!m) throw new NotFoundException('Meeting not found');
    if (m.hostId !== u.sub) throw new ForbiddenException('Only the host can turn MIRA notes on or off.');
    return m;
  }
  private async hostNote(u: ChatUser, noteId: number) {
    const n = await this.prisma.teamChatMeetingNote.findFirst({ where: { id: noteId, companyId: u.companyId } });
    if (!n) throw new NotFoundException('Notes not found');
    if (n.startedById !== u.sub) throw new ForbiddenException('Only the host who started MIRA notes can send audio.');
    return n;
  }
  private canSee(u: ChatUser, n: { startedById: number; attendeeIds: string; companyId: number }) {
    return n.companyId === u.companyId && (isSuper(u) || n.startedById === u.sub || ids(n.attendeeIds).includes(u.sub));
  }

  // ── host: start / pieces / audio / stop ──
  async start(u: ChatUser, meetingId: number) {
    const m = await this.meetingForHost(u, meetingId);
    if (m.status !== 'ACTIVE') throw new BadRequestException('This meeting was cancelled.');
    const open = await this.prisma.teamChatMeetingNote.findFirst({ where: { meetingId, status: 'RECORDING' } });
    if (open) { this.log.log(`note ${open.id} RESUME meeting ${meetingId} by user ${u.sub}`); return { id: open.id, startedAt: open.startedAt }; }
    const n = await this.prisma.teamChatMeetingNote.create({ data: { meetingId, companyId: u.companyId, startedById: u.sub, attendeeIds: `,${u.sub},` } });
    this.log.log(`note ${n.id} START meeting ${meetingId} "${m.title}" by user ${u.sub}`);
    return { id: n.id, startedAt: n.startedAt };
  }

  /** One speaker's few seconds of audio → text. Also returned to the host's browser for live captions. */
  async segment(u: ChatUser, noteId: number, file: Express.Multer.File | undefined, body: any) {
    const n = await this.hostNote(u, noteId);
    if (n.status !== 'RECORDING') throw new BadRequestException('MIRA notes are off.');
    if (!file?.buffer?.length) throw new BadRequestException('No audio.');
    if (file.size > MAX_SEGMENT) throw new BadRequestException('Audio piece too large.');
    const speakerUserId = Number(body?.speakerUserId) || null;
    const speakerName = String(body?.speakerName || 'Someone').replace(/[<>]/g, '').slice(0, 80);
    const atMs = Math.max(0, Math.min(24 * 3600_000, Math.round(Number(body?.atMs) || 0)));
    // Only a fixed hint: feeding earlier lines made Whisper repeat them as if said again (test 22 Dec 2026).
    const prompt = 'Office meeting in India, English and Hindi mixed (Hinglish). Keep names and numbers exact.';
    const t0 = Date.now();
    const raw = await this.ai.transcribe(file.buffer, file.originalname || 'piece.webm', file.mimetype, prompt);
    const text = raw || '';
    const took = Date.now() - t0;
    await this.prisma.teamChatMeetingNote.update({ where: { id: noteId }, data: { updatedAt: new Date() } });
    const tag = `note ${noteId} PIECE ${speakerName} (user ${speakerUserId ?? 'guest'}) at ${mmss(atMs)} ${Math.round(file.size / 1024)} KB ${file.mimetype} groq ${took} ms`;
    if (raw === null) { this.log.warn(`${tag} -> TRANSCRIBE FAILED (see Groq transcribe error above)`); return { text: '' }; }
    if (!text || NOISE.test(text.trim())) { this.log.log(`${tag} -> dropped as silence/noise: "${text.slice(0, 60)}"`); return { text: '' }; }
    this.log.log(`${tag} -> ${text.length} chars: "${text.slice(0, 80)}"`);
    // Remember everyone who spoke as an attendee.
    if (speakerUserId && !ids(n.attendeeIds).includes(speakerUserId)) {
      await this.prisma.teamChatMeetingNote.update({ where: { id: noteId }, data: { attendeeIds: `${n.attendeeIds || ','}${speakerUserId},` } });
    }
    const line = await this.prisma.teamChatMeetingNoteLine.create({ data: { noteId, atMs, speakerUserId, speakerName, text: text.slice(0, 4000) } });
    return { id: line.id, text: line.text, speakerName, atMs };
  }

  /** Mixed audio for playback, sent in order as the meeting goes on and appended to one file. */
  async audio(u: ChatUser, noteId: number, file: Express.Multer.File | undefined) {
    const n = await this.hostNote(u, noteId);
    if (!file?.buffer?.length) return { ok: true };
    fs.mkdirSync(AUDIO_DIR, { recursive: true });
    const name = n.audioPath || `note-${n.id}-${Date.now()}.webm`;
    const full = path.join(AUDIO_DIR, path.basename(name));
    const size = fs.existsSync(full) ? fs.statSync(full).size : 0;
    if (size + file.size > MAX_AUDIO) { this.log.warn(`note ${noteId} AUDIO full at ${Math.round(size / 1048576)} MB, chunk skipped`); return { ok: false, full: true }; }
    fs.appendFileSync(full, file.buffer);
    await this.prisma.teamChatMeetingNote.update({ where: { id: noteId }, data: { audioPath: path.basename(name), audioBytes: size + file.size } });
    this.log.log(`note ${noteId} AUDIO +${Math.round(file.size / 1024)} KB, total ${Math.round((size + file.size) / 1024)} KB`);
    return { ok: true };
  }

  async stop(u: ChatUser, noteId: number) {
    const n = await this.hostNote(u, noteId);
    this.log.log(`note ${noteId} STOP asked by user ${u.sub} (status ${n.status})`);
    if (n.status !== 'RECORDING') return this.out(n);
    const done = await this.finishNote(n.id);
    return done ? this.out(done) : { id: n.id };
  }

  private async finishNote(noteId: number) {
    const n = await this.prisma.teamChatMeetingNote.findUnique({ where: { id: noteId } });
    if (!n || n.status !== 'RECORDING') return n;
    const endedAt = new Date();
    // Attendees: everyone in the meeting while notes were on, plus anyone who spoke.
    const att = await this.prisma.teamChatMeetingAttendance.findMany({
      where: { meetingId: n.meetingId, userId: { not: null }, joinedAt: { lte: endedAt }, OR: [{ leftAt: null }, { leftAt: { gte: n.startedAt } }] }, select: { userId: true } });
    const all = Array.from(new Set([...ids(n.attendeeIds), ...att.map((a) => a.userId!)]));
    const upd = await this.prisma.teamChatMeetingNote.update({ where: { id: noteId }, data: { status: 'PROCESSING', endedAt, attendeeIds: `,${all.join(',')},` } });
    this.log.log(`note ${noteId} PROCESSING: ${Math.round((endedAt.getTime() - n.startedAt.getTime()) / 1000)} s, ${all.length} attendees [${all.join(',')}], audio ${Math.round((n.audioBytes || 0) / 1024)} KB`);
    this.summarise(noteId).catch((e) => this.log.error(`note ${noteId} SUMMARY crashed: ${e?.message}`));
    return upd;
  }

  private async summarise(noteId: number) {
    const n = await this.prisma.teamChatMeetingNote.findUnique({ where: { id: noteId }, include: { meeting: true, lines: { orderBy: { atMs: 'asc' } } } });
    if (!n) return;
    const people = await this.meet.names(ids(n.attendeeIds));
    const t0 = Date.now();
    this.log.log(`note ${noteId} SUMMARY start: ${n.lines.length} lines, ${n.lines.reduce((a, l) => a + l.text.length, 0)} chars`);
    let summary: NoteSummary = { summary: '', decisions: [], questions: [], actions: [] };
    if (n.lines.length) {
      let text = n.lines.map((l) => `[${mmss(l.atMs)}] ${l.speakerName}: ${l.text}`).join('\n');
      if (text.length > 60000) text = text.slice(0, 30000) + '\n…\n' + text.slice(-30000);
      const raw = await this.ai.chatCompletion([
        { role: 'system', content: 'You write meeting notes for an Indian company. The transcript may mix English and Hindi; always write in clear, plain English. Return JSON only: {"summary": "3-6 sentences", "decisions": ["…"], "questions": ["open questions left unanswered"], "actions": [{"text": "what to do, starting with a verb", "owner": "person name from the transcript or null", "due": "due date or time if said, else null"}]}. Only include things actually said. Keep each item short.' },
        { role: 'user', content: `Meeting: ${n.meeting.title}\nPeople: ${[...people.values()].map((p) => p.name).join(', ')}\n\nTranscript:\n${text}` },
      ], { json: true, maxTokens: 1800, temperature: 0.2 });
      try {
        const j = JSON.parse(String(raw || '{}').replace(/^```json\s*|```$/g, ''));
        const list = (x: any) => (Array.isArray(x) ? x.map((s) => String(s || '').trim()).filter(Boolean).slice(0, 20) : []);
        const byName = (name: string | null) => {
          if (!name) return null;
          const q = name.toLowerCase();
          for (const [id, p] of people) { const pn = p.name.toLowerCase(); if (pn === q || pn.split(' ')[0] === q.split(' ')[0]) return id; }
          return null;
        };
        summary = {
          summary: String(j.summary || '').trim(),
          decisions: list(j.decisions), questions: list(j.questions),
          actions: (Array.isArray(j.actions) ? j.actions : []).slice(0, 25).map((a: any) => ({ text: String(a?.text || '').trim(), owner: a?.owner ? String(a.owner) : null, ownerUserId: byName(a?.owner ? String(a.owner) : null), due: a?.due ? String(a.due) : null })).filter((a: any) => a.text),
        };
      } catch (e: any) { this.log.warn(`note ${noteId} SUMMARY JSON could not be read: ${e?.message}; raw starts "${String(raw || '').slice(0, 120)}"`); }
      if (!summary.summary && !raw) {
        this.log.error(`note ${noteId} SUMMARY FAILED: no answer from the AI`);
        await this.prisma.teamChatMeetingNote.update({ where: { id: noteId }, data: { status: 'FAILED', error: 'The AI summary could not be written. The transcript is saved.' } });
        return this.tell(noteId, false);
      }
    } else summary.summary = 'Nobody spoke while MIRA notes were on.';
    await this.prisma.teamChatMeetingNote.update({ where: { id: noteId }, data: { status: 'READY', summary: summary as any, error: null } });
    this.log.log(`note ${noteId} READY in ${Date.now() - t0} ms: ${summary.decisions.length} decisions, ${summary.questions.length} questions, ${summary.actions.length} actions (${summary.actions.filter((a) => a.ownerUserId).length} owners matched)`);
    await this.tell(noteId, true);
  }

  /** Card in each attendee's chat with the host, a bell, and a live event. */
  private async tell(noteId: number, ok: boolean) {
    const n = await this.prisma.teamChatMeetingNote.findUnique({ where: { id: noteId }, include: { meeting: true } });
    if (!n) return;
    const s = (n.summary || {}) as any as NoteSummary;
    const who = ids(n.attendeeIds);
    const link = `/chat?page=meet&notes=${n.id}`;
    const host: ChatUser = { sub: n.startedById, companyId: n.companyId };
    const text = ok
      ? `📝 MIRA notes: ${n.meeting.title}\n${s.summary || ''}${s.decisions?.length ? `\n\nDecisions:\n${s.decisions.slice(0, 5).map((d) => '• ' + d).join('\n')}` : ''}${s.actions?.length ? `\n\nAction items:\n${s.actions.slice(0, 6).map((a) => '• ' + a.text + (a.owner ? ` (${a.owner})` : '')).join('\n')}` : ''}\n\nFull notes: ${(process.env.FRONTEND_URL || 'https://mira.ces-pl.com').replace(/\/$/, '')}${link}`
      : `📝 MIRA notes for "${n.meeting.title}": the transcript is saved, but the summary could not be written.`;
    for (const id of who) {
      if (id !== n.startedById) await this.meet.dm(host, id, text).catch(() => undefined);
      await this.bell.createNotification(id, 'Meeting notes ready', `${n.meeting.title}: summary, decisions and action items`, 'MEETING', link, n.companyId).catch(() => undefined);
    }
    this.gateway.sendTeamChat(who, { kind: 'meet', what: 'notes-ready', noteId: n.id, meetingId: n.meetingId });
    this.log.log(`note ${noteId} TOLD ${who.length} people (chat card + bell) [${who.join(',')}]`);
  }

  // ── reading ──
  private out(n: any) {
    return { id: n.id, meetingId: n.meetingId, status: n.status, startedAt: n.startedAt, endedAt: n.endedAt, startedById: n.startedById,
      hasAudio: !!n.audioPath && !n.audioDeletedAt, audioDeletedAt: n.audioDeletedAt, summary: n.summary || null, error: n.error || null };
  }
  async list(u: ChatUser) {
    const where: any = { companyId: u.companyId, ...(isSuper(u) ? {} : { OR: [{ startedById: u.sub }, { attendeeIds: { contains: `,${u.sub},` } }] }) };
    const rows = await this.prisma.teamChatMeetingNote.findMany({ where, orderBy: { startedAt: 'desc' }, take: 200, include: { meeting: { select: { title: true } }, _count: { select: { lines: true } } } });
    const hostNames = await this.meet.names(Array.from(new Set(rows.map((r) => r.startedById))));
    return rows.map((r) => ({ ...this.out(r), title: r.meeting.title, hostName: hostNames.get(r.startedById)?.name || 'Someone', lineCount: r._count.lines, isHost: r.startedById === u.sub,
      people: ids(r.attendeeIds).length }));
  }
  async get(u: ChatUser, id: number) {
    const n = await this.prisma.teamChatMeetingNote.findUnique({ where: { id }, include: { meeting: { select: { title: true, code: true } }, lines: { orderBy: { atMs: 'asc' } } } });
    if (!n || !this.canSee(u, n)) throw new NotFoundException('Notes not found');
    const people = await this.meet.names(ids(n.attendeeIds));
    return { ...this.out(n), title: n.meeting.title, isHost: n.startedById === u.sub,
      people: ids(n.attendeeIds).map((id) => ({ userId: id, name: people.get(id)?.name || 'Former employee', avatarUrl: people.get(id)?.avatarUrl || null })),
      lines: n.lines.map((l) => ({ id: l.id, atMs: l.atMs, speakerUserId: l.speakerUserId, speakerName: l.speakerName, text: l.text })) };
  }
  async audioFile(u: ChatUser, id: number) {
    const n = await this.prisma.teamChatMeetingNote.findUnique({ where: { id } });
    if (!n || !this.canSee(u, n)) throw new NotFoundException('Notes not found');
    if (!n.audioPath || n.audioDeletedAt) throw new NotFoundException('The audio was deleted after 30 days.');
    const full = path.join(AUDIO_DIR, path.basename(n.audioPath));
    if (!fs.existsSync(full)) throw new NotFoundException('Audio not found.');
    return full;
  }
  /** Host shares the notes with more company people. */
  async share(u: ChatUser, id: number, userIds: any) {
    const n = await this.prisma.teamChatMeetingNote.findFirst({ where: { id, companyId: u.companyId } });
    if (!n) throw new NotFoundException('Notes not found');
    if (n.startedById !== u.sub && !isSuper(u)) throw new ForbiddenException('Only the host can share these notes.');
    const list = Array.from(new Set((Array.isArray(userIds) ? userIds : []).map(Number).filter((x: number) => x > 0))).slice(0, 100);
    const ok = (await this.prisma.user.findMany({ where: { id: { in: list }, companyId: u.companyId, status: 'ACTIVE' }, select: { id: true } })).map((x) => x.id);
    const add = ok.filter((x) => !ids(n.attendeeIds).includes(x));
    if (!add.length) return { added: 0 };
    await this.prisma.teamChatMeetingNote.update({ where: { id }, data: { attendeeIds: `,${[...ids(n.attendeeIds), ...add].join(',')},` } });
    const m = await this.prisma.teamChatMeeting.findUnique({ where: { id: n.meetingId }, select: { title: true } });
    for (const x of add) await this.bell.createNotification(x, 'Meeting notes shared with you', `${m?.title || 'A meeting'}: summary and transcript`, 'MEETING', `/chat?page=meet&notes=${id}`, u.companyId).catch(() => undefined);
    return { added: add.length };
  }

  /** "What did we decide about X?" across meetings this person can see. */
  async ask(u: ChatUser, body: any) {
    const q = String(body?.question || '').trim().slice(0, 500);
    if (q.length < 3) throw new BadRequestException('Type a question.');
    const where: any = { companyId: u.companyId, status: 'READY', ...(isSuper(u) ? {} : { OR: [{ startedById: u.sub }, { attendeeIds: { contains: `,${u.sub},` } }] }), ...(body?.noteId ? { id: Number(body.noteId) } : {}) };
    const notes = await this.prisma.teamChatMeetingNote.findMany({ where, orderBy: { startedAt: 'desc' }, take: 40, include: { meeting: { select: { title: true } }, lines: { orderBy: { atMs: 'asc' }, select: { atMs: true, speakerName: true, text: true } } } });
    if (!notes.length) return { answer: 'There are no meeting notes you can see yet.', sources: [] };
    const words = q.toLowerCase().split(/\W+/).filter((w) => w.length > 2);
    const score = (t: string) => words.reduce((s, w) => s + (t.toLowerCase().includes(w) ? 1 : 0), 0);
    const blocks = notes.map((n) => {
      const s = (n.summary || {}) as any as NoteSummary;
      const head = `${n.meeting.title} (${n.startedAt.toISOString().slice(0, 10)})\nSummary: ${s.summary || ''}\nDecisions: ${(s.decisions || []).join('; ')}\nActions: ${(s.actions || []).map((a) => a.text + (a.owner ? ` [${a.owner}]` : '')).join('; ')}`;
      const hits = n.lines.filter((l) => score(l.text) > 0).slice(0, body?.noteId ? 200 : 12).map((l) => `[${mmss(l.atMs)}] ${l.speakerName}: ${l.text}`).join('\n');
      return { id: n.id, title: n.meeting.title, at: n.startedAt, text: `${head}${hits ? '\nQuotes:\n' + hits : ''}`, rank: score(head) * 2 + (hits ? hits.split('\n').length : 0) };
    }).sort((a, b) => b.rank - a.rank).slice(0, body?.noteId ? 1 : 10);
    const ctx = blocks.map((b) => b.text).join('\n\n').slice(0, 40000);
    const answer = await this.ai.chatCompletion([
      { role: 'system', content: 'Answer questions about company meetings using only the meeting notes given. Plain English, short. Mention which meeting and date by name and date only, never any ID or number like #3. You may use bullet points or a small table when listing several items. If the notes do not say, answer: "The meeting notes don\'t say." Never invent.' },
      { role: 'user', content: `Notes:\n${ctx}\n\nQuestion: ${q}` },
    ], { maxTokens: 600, temperature: 0.2 });
    this.log.log(`ASK by user ${u.sub}${body?.noteId ? ` on note ${body.noteId}` : ''}: ${notes.length} notes searched, ${blocks.filter((b) => b.rank > 0).length} matched, answer ${answer ? 'ok' : 'FAILED'}`);
    return { answer: answer || 'Could not answer right now. Try again.', sources: blocks.filter((b) => b.rank > 0).slice(0, 4).map((b) => ({ id: b.id, title: b.title, at: b.at })) };
  }

  // ── housekeeping ──
  private async sweep() {
    // Host's browser closed without stopping: stop notes after 15 quiet minutes.
    const stale = await this.prisma.teamChatMeetingNote.findMany({ where: { status: 'RECORDING', updatedAt: { lt: new Date(Date.now() - 15 * 60_000) } }, select: { id: true } });
    for (const n of stale) { this.log.warn(`note ${n.id} AUTO-STOP: no audio from the host for 15 min`); await this.finishNote(n.id).catch(() => undefined); }
    // Audio is kept 30 days.
    const old = await this.prisma.teamChatMeetingNote.findMany({ where: { audioPath: { not: null }, audioDeletedAt: null, startedAt: { lt: new Date(Date.now() - AUDIO_DAYS * 86_400_000) } }, select: { id: true, audioPath: true }, take: 200 });
    for (const n of old) {
      try { fs.unlinkSync(path.join(AUDIO_DIR, path.basename(n.audioPath!))); } catch { /* already gone */ }
      await this.prisma.teamChatMeetingNote.update({ where: { id: n.id }, data: { audioDeletedAt: new Date() } });
      this.log.log(`note ${n.id} AUDIO deleted (30 days)`);
    }
  }
}
