import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { AccessToken, RoomServiceClient, TrackSource } from 'livekit-server-sdk';
import { randomBytes, randomInt, randomUUID } from 'crypto';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationsGateway } from '../notifications/notifications.gateway';
import { NotificationsService } from '../notifications/notifications.service';
import { MailService } from '../mail/mail.service';
import { ChatUser } from './team-chat.service';
import { MAX_GROUP } from './team-chat-calls.service';

const APP_URL = (process.env.FRONTEND_URL || 'https://mira.ces-pl.com').replace(/\/$/, '');
const MIN = 60_000, DAY = 86_400_000, IST = 330 * MIN;
const REPEATS = ['NONE', 'DAILY', 'WEEKDAYS', 'WEEKLY', 'MONTHLY'];
const REMIND_MIN = 10;
const esc = (s: any) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
const istDay = (d: Date) => new Date(d.getTime() + IST).getUTCDay();
export function fmtIst(d: Date) {
  return new Date(d.getTime()).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' });
}

/**
 * MIRA Meet (21 Dec 2026, like Teams "Meet"): meeting links that work anytime or at a scheduled time (with repeat),
 * join with meeting ID + passcode, invites (bell, email with calendar file, a card in a chat), a reminder 10 minutes
 * before, and outside guests who wait in a lobby until the host admits them. Media is the same LiveKit server as calls.
 */
@Injectable()
export class TeamChatMeetingsService implements OnModuleInit, OnModuleDestroy {
  private log = new Logger('TeamChatMeetings');
  private timer: NodeJS.Timeout | null = null;
  constructor(private prisma: PrismaService, private gateway: NotificationsGateway, private notes: NotificationsService, private mail: MailService) {}
  onModuleInit() { this.timer = setInterval(() => this.sweep().catch((e) => this.log.warn(e?.message)), 60_000); }
  onModuleDestroy() { if (this.timer) clearInterval(this.timer); }

  // ── LiveKit ──
  private cfg() {
    const url = process.env.LIVEKIT_URL, key = process.env.LIVEKIT_API_KEY, secret = process.env.LIVEKIT_API_SECRET;
    if (!url || !key || !secret) throw new BadRequestException('Meetings are not set up on this server yet.');
    return { url, key, secret };
  }
  private publicUrl() { return process.env.LIVEKIT_PUBLIC_URL || this.cfg().url; }
  private rooms() { const { url, key, secret } = this.cfg(); return new RoomServiceClient(url.replace(/^ws/, 'http'), key, secret); }
  private async token(room: string, identity: string, name: string, host = false) {
    const { key, secret } = this.cfg();
    const at = new AccessToken(key, secret, { identity, name, ttl: '3h', metadata: JSON.stringify({ host }) });
    at.addGrant({ room, roomJoin: true, canPublish: true, canSubscribe: true, canPublishData: true, canUpdateOwnMetadata: true });
    return at.toJwt();
  }

  // ── helpers ──
  private async names(ids: number[]) {
    const emps = await this.prisma.employee.findMany({ where: { userId: { in: ids } }, select: { userId: true, firstName: true, lastName: true, avatarUrl: true } });
    const m = new Map<number, { name: string; avatarUrl: string | null }>();
    for (const e of emps) if (e.userId) m.set(e.userId, { name: `${e.firstName || ''} ${e.lastName || ''}`.trim() || 'Someone', avatarUrl: e.avatarUrl || null });
    return m;
  }
  private async newCode() {
    for (let i = 0; i < 8; i++) {
      const code = String(randomInt(100_000_000, 999_999_999));
      if (!(await this.prisma.teamChatMeeting.findUnique({ where: { code } }))) return code;
    }
    throw new BadRequestException('Could not create a meeting ID. Try again.');
  }
  link(m: { code: string; passcode: string }) { return `${APP_URL}/meet/${m.code}?p=${encodeURIComponent(m.passcode)}`; }

  /** Next start of a (repeating) meeting that has not ended yet, or null when it is anytime / over. */
  nextStart(m: { scheduled: boolean; startAt: Date | null; durationMin: number; repeat: string; weekDays: string | null; repeatUntil: Date | null }, from = new Date()) {
    if (!m.scheduled || !m.startAt) return null;
    const dur = (m.durationMin || 30) * MIN, start = m.startAt.getTime();
    if (m.repeat === 'NONE' || !REPEATS.includes(m.repeat)) return start + dur > from.getTime() ? m.startAt : null;
    const days = (m.weekDays || '').split(',').map(Number).filter((x) => x >= 0 && x <= 6);
    const until = m.repeatUntil?.getTime() ?? Infinity;
    let t = start, guard = 0;
    if (m.repeat !== 'MONTHLY' && t + dur <= from.getTime()) t += Math.floor((from.getTime() - dur - t) / DAY) * DAY; // jump close to today
    while (guard++ < 800) {
      const d = new Date(t);
      const ok = m.repeat === 'DAILY' || (m.repeat === 'WEEKDAYS' && istDay(d) >= 1 && istDay(d) <= 5)
        || (m.repeat === 'WEEKLY' && (days.length ? days.includes(istDay(d)) : istDay(d) === istDay(m.startAt))) || m.repeat === 'MONTHLY';
      if (t > until) return null;
      if (ok && t >= start && t + dur > from.getTime()) return d;
      if (m.repeat === 'MONTHLY') { const n = new Date(t); n.setUTCMonth(n.getUTCMonth() + 1); t = n.getTime(); } else t += DAY;
    }
    return null;
  }
  /** Every start between two dates (for the calendar). */
  /** Calendar slots for a meeting; a cancelled one keeps the slots it lost (one-off: its time; repeating: the next 14 days after cancelling). */
  slots(m: any, from: Date, to: Date): Date[] {
    if (m.status !== 'CANCELLED') return this.occurrences(m, from, to);
    const c = m.cancelledAt ? new Date(m.cancelledAt) : new Date(m.updatedAt || Date.now());
    if (m.repeat === 'NONE') return m.startAt && +new Date(m.startAt) >= +from && +new Date(m.startAt) <= +to ? [new Date(m.startAt)] : [];
    const a = new Date(Math.max(+from, +c)), b = new Date(Math.min(+to, +c + 14 * DAY));
    return +a < +b ? this.occurrences({ ...m, status: 'ACTIVE' }, a, b) : [];
  }
  occurrences(m: any, from: Date, to: Date) {
    const out: Date[] = []; let cur = from, guard = 0;
    while (guard++ < 120) {
      const n = this.nextStart(m, cur);
      if (!n || n.getTime() > to.getTime()) break;
      out.push(n); cur = new Date(n.getTime() + (m.durationMin || 30) * MIN + 1);
    }
    return out;
  }

  private async out(m: any, me: number, names?: Map<number, { name: string; avatarUrl: string | null }>) {
    const who = names || (await this.names([m.hostId, ...m.invites.map((i: any) => i.userId).filter(Boolean)]));
    const next = this.nextStart(m);
    const waiting = m.hostId === me ? await this.prisma.teamChatMeetingGuest.count({ where: { meetingId: m.id, status: 'WAITING' } }) : 0;
    return {
      id: m.id, title: m.title, code: m.code, passcode: m.passcode, link: this.link(m), scheduled: m.scheduled, startAt: m.startAt, durationMin: m.durationMin,
      repeat: m.repeat, weekDays: m.weekDays, repeatUntil: m.repeatUntil, lobby: m.lobby, notes: m.notes, status: m.status, createdAt: m.createdAt,
      postConversationId: m.postConversationId, nextAt: m.status === 'CANCELLED' ? null : next,
      cancelledAt: m.cancelledAt || null, cancelReason: m.cancelReason || null, cancelledByName: m.cancelledById ? who.get(m.cancelledById)?.name || 'Someone' : null, isHost: m.hostId === me, hostId: m.hostId, hostName: who.get(m.hostId)?.name || 'Someone', waiting,
      invites: m.invites.map((i: any) => ({ userId: i.userId, email: i.email, name: i.userId ? who.get(i.userId)?.name || 'Someone' : i.email, avatarUrl: i.userId ? who.get(i.userId)?.avatarUrl || null : null })),
    };
  }
  private async mine(u: ChatUser, id: number, hostOnly = false) {
    const m = await this.prisma.teamChatMeeting.findFirst({ where: { id, companyId: u.companyId }, include: { invites: true } });
    if (!m) throw new NotFoundException('Meeting not found');
    if (hostOnly && m.hostId !== u.sub) throw new ForbiddenException('Only the host can do that.');
    return m;
  }

  // ── list / create / edit ──
  async list(u: ChatUser) {
    const rows = await this.prisma.teamChatMeeting.findMany({
      where: { companyId: u.companyId, status: { in: ['ACTIVE', 'CANCELLED'] }, OR: [{ hostId: u.sub }, { invites: { some: { userId: u.sub } } }] },
      include: { invites: true }, orderBy: { createdAt: 'desc' }, take: 300,
    });
    const ids = new Set<number>(); rows.forEach((m: any) => { ids.add(m.hostId); if (m.cancelledById) ids.add(m.cancelledById); m.invites.forEach((i) => i.userId && ids.add(i.userId)); });
    const who = await this.names([...ids]);
    return Promise.all(rows.map((m) => this.out(m, u.sub, who)));
  }

  async calendar(u: ChatUser, q: { from?: string; to?: string }) {
    const from = q.from ? new Date(q.from) : new Date(Date.now() - 7 * DAY), to = q.to ? new Date(q.to) : new Date(Date.now() + 35 * DAY);
    if (isNaN(+from) || isNaN(+to) || to.getTime() - from.getTime() > 100 * DAY) throw new BadRequestException('Pick a shorter date range.');
    const rows = await this.prisma.teamChatMeeting.findMany({
      where: { companyId: u.companyId, status: { in: ['ACTIVE', 'CANCELLED'] }, scheduled: true, OR: [{ hostId: u.sub }, { invites: { some: { userId: u.sub } } }] }, include: { invites: true },
    });
    const out: any[] = [];
    for (const m of rows) for (const at of this.slots(m, from, to)) out.push({ id: m.id, title: m.title, at, durationMin: m.durationMin, isHost: m.hostId === u.sub, repeat: m.repeat, cancelled: m.status === 'CANCELLED' });
    return out.sort((a, b) => +new Date(a.at) - +new Date(b.at));
  }

  private clean(body: any) {
    const title = String(body?.title || '').trim().slice(0, 150) || 'MIRA meeting';
    const scheduled = !!body?.scheduled;
    const startAt = scheduled ? new Date(body?.startAt) : null;
    if (scheduled && (!startAt || isNaN(+startAt))) throw new BadRequestException('Pick a date and time for the meeting.');
    const durationMin = Math.min(480, Math.max(15, Number(body?.durationMin) || 30));
    const repeat = scheduled && REPEATS.includes(String(body?.repeat)) ? String(body.repeat) : 'NONE';
    const weekDays = repeat === 'WEEKLY' && Array.isArray(body?.weekDays) ? body.weekDays.map(Number).filter((x: number) => x >= 0 && x <= 6).join(',') || null : null;
    const ru = body?.repeatUntil ? new Date(body.repeatUntil) : null;
    return { title, scheduled, startAt, durationMin, repeat, weekDays, repeatUntil: repeat !== 'NONE' && ru && !isNaN(+ru) ? ru : null, lobby: body?.lobby !== false, notes: body?.notes ? String(body.notes).slice(0, 2000) : null };
  }

  async create(u: ChatUser, body: any) {
    const data = this.clean(body);
    const code = await this.newCode();
    const passcode = randomBytes(4).toString('base64url').slice(0, 6);
    const userIds = await this.validUsers(u, body?.userIds);
    const emails = this.validEmails(body?.emails);
    const postId = await this.validConversation(u, body?.postConversationId);
    const m = await this.prisma.teamChatMeeting.create({
      data: { ...data, companyId: u.companyId, hostId: u.sub, code, passcode, roomName: `meet-${u.companyId}-${randomUUID()}`, postConversationId: postId,
        invites: { create: [...userIds.map((userId) => ({ userId })), ...emails.map((email) => ({ email }))] } },
      include: { invites: true },
    });
    await this.announce(u, m, userIds, emails, body?.sendEmail !== false, postId, false);
    return this.out(m, u.sub);
  }

  async update(u: ChatUser, id: number, body: any) {
    const before = await this.mine(u, id, true);
    const data = this.clean({ ...before, ...body, weekDays: body?.weekDays ?? (before.weekDays ? before.weekDays.split(',') : []) });
    const userIds = body?.userIds ? await this.validUsers(u, body.userIds) : before.invites.filter((i) => i.userId).map((i) => i.userId!);
    const emails = body?.emails ? this.validEmails(body.emails) : before.invites.filter((i) => i.email).map((i) => i.email!);
    const oldU = new Set(before.invites.map((i) => i.userId)), oldE = new Set(before.invites.map((i) => i.email));
    await this.prisma.teamChatMeetingInvite.deleteMany({ where: { meetingId: id } });
    const m = await this.prisma.teamChatMeeting.update({
      where: { id }, data: { ...data, remindedFor: null, invites: { create: [...userIds.map((userId) => ({ userId })), ...emails.map((email) => ({ email }))] } }, include: { invites: true },
    });
    const timeChanged = +(before.startAt || 0) !== +(m.startAt || 0) || before.repeat !== m.repeat || before.durationMin !== m.durationMin;
    // New people get an invite; when the time changed, everyone gets the update.
    const tellU = timeChanged ? userIds : userIds.filter((x) => !oldU.has(x));
    const tellE = timeChanged ? emails : emails.filter((x) => !oldE.has(x));
    if (tellU.length || tellE.length) await this.announce(u, m, tellU, tellE, body?.sendEmail !== false, null, timeChanged);
    return this.out(m, u.sub);
  }

  async cancel(u: ChatUser, id: number, reason?: string) {
    const m = await this.mine(u, id, true);
    const why = String(reason || '').trim().slice(0, 500) || null;
    await this.prisma.teamChatMeeting.update({ where: { id }, data: { status: 'CANCELLED', cancelledAt: new Date(), cancelledById: u.sub, cancelReason: why } });
    const host = (await this.names([u.sub])).get(u.sub)?.name || 'The host';
    for (const i of m.invites) if (i.userId && i.userId !== u.sub)
      await this.notes.createNotification(i.userId, 'Meeting cancelled', `${host} cancelled "${m.title}"${why ? ` · ${why}` : ''}`, 'MEETING', '/chat?page=meet', u.companyId).catch(() => undefined);
    // Same as the "scheduled" message: each invited company person hears it in their 1:1 chat with the host.
    const was = m.scheduled && m.startAt
      ? `\nIt was set for ${new Date(m.startAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })} IST`
      : '';
    const text = `❌ I cancelled the meeting: ${m.title}${was}${why ? `\nReason: ${why}` : ''}\nMeeting ID ${m.code} no longer works.`;
    for (const i of m.invites) if (i.userId && i.userId !== u.sub) await this.dm(u, i.userId, text).catch((e) => this.log.warn(`meeting cancel dm: ${e?.message}`));
    try { await this.rooms().deleteRoom(m.roomName); } catch { /* not running */ }
    return { ok: true };
  }

  private async validUsers(u: ChatUser, ids: any) {
    const list = Array.from(new Set((Array.isArray(ids) ? ids : []).map(Number).filter((x: number) => x > 0 && x !== u.sub))).slice(0, 200);
    if (!list.length) return [];
    const ok = await this.prisma.user.findMany({ where: { id: { in: list }, companyId: u.companyId, status: 'ACTIVE' }, select: { id: true } });
    return ok.map((x) => x.id);
  }
  private validEmails(list: any) {
    return Array.from(new Set((Array.isArray(list) ? list : []).map((e: any) => String(e || '').trim().toLowerCase())
      .filter((e: string) => /^[^\s@<>"']{1,64}@[^\s@<>"']{1,190}\.[a-z]{2,}$/i.test(e)))).slice(0, 50) as string[];
  }
  private async validConversation(u: ChatUser, id: any) {
    const cid = Number(id); if (!cid) return null;
    const c = await this.prisma.teamChatConversation.findFirst({ where: { id: cid, companyId: u.companyId, members: { some: { userId: u.sub, leftAt: null } } }, select: { id: true } });
    if (!c) throw new BadRequestException('You can only post the invite in a chat you are in.');
    return c.id;
  }

  /** Bell + email (with a calendar file) + optional card in a chat. */
  private async announce(u: ChatUser, m: any, userIds: number[], emails: string[], sendEmail: boolean, postId: number | null, changed: boolean) {
    const host = (await this.names([u.sub])).get(u.sub)?.name || 'Someone';
    const next = this.nextStart(m);
    const when = m.scheduled && next ? `${fmtIst(next)} IST · ${m.durationMin} min${m.repeat !== 'NONE' ? ' · ' + this.repeatText(m) : ''}` : 'Anytime';
    const title = changed ? 'Meeting updated' : 'Meeting invite';
    for (const id of userIds)
      await this.notes.createNotification(id, title, `${host} invited you to "${m.title}" · ${when}`, 'MEETING', `/chat?page=meet&meet=${m.id}`, u.companyId).catch(() => undefined);
    if (sendEmail) {
      const users = userIds.length ? await this.prisma.user.findMany({ where: { id: { in: userIds } }, select: { email: true } }) : [];
      const to = Array.from(new Set([...users.map((x) => x.email).filter(Boolean) as string[], ...emails]));
      for (const addr of to) this.sendInvite(addr, m, host, when, changed).catch((e) => this.log.warn(`invite mail: ${e?.message}`));
    }
    // Every invited company person gets a chat message from the host in their 1:1 chat (21 Dec 2026).
    if (userIds.length) {
      const text = `📅 ${changed ? 'Meeting updated' : 'I scheduled a meeting with you'}: ${m.title}\n${when}\nJoin: ${this.link(m)}\nMeeting ID: ${m.code} · Passcode: ${m.passcode}`;
      for (const id of userIds) await this.dm(u, id, text).catch((e) => this.log.warn(`meeting dm: ${e?.message}`));
    }
  }
  /** Posts in the host's 1:1 chat with that person, creating the chat if they have never talked. */
  private async dm(u: ChatUser, other: number, text: string) {
    let c = await this.prisma.teamChatConversation.findFirst({
      where: { companyId: u.companyId, isGroup: false, AND: [{ members: { some: { userId: u.sub } } }, { members: { some: { userId: other } } }] },
    });
    if (!c) {
      c = await this.prisma.teamChatConversation.create({
        data: { companyId: u.companyId, isGroup: false, name: null, createdById: u.sub, members: { create: [{ userId: u.sub, role: 'OWNER' }, { userId: other }] } },
      });
      this.gateway.sendTeamChat([u.sub, other], { kind: 'conversation', conversationId: c.id });
    }
    const msg = await this.prisma.teamChatMessage.create({ data: { conversationId: c.id, senderId: u.sub, text } });
    await this.prisma.teamChatConversation.update({ where: { id: c.id }, data: { lastMessageAt: msg.createdAt } });
    await this.prisma.teamChatMember.updateMany({ where: { conversationId: c.id, userId: u.sub }, data: { lastReadMessageId: msg.id } });
    this.gateway.sendTeamChat([u.sub, other], { kind: 'message', conversationId: c.id, messageId: msg.id, senderId: u.sub });
  }
  repeatText(m: any) {
    const d = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    if (m.repeat === 'DAILY') return 'every day';
    if (m.repeat === 'WEEKDAYS') return 'every weekday';
    if (m.repeat === 'MONTHLY') return 'every month';
    if (m.repeat === 'WEEKLY') return 'every week' + (m.weekDays ? ' on ' + m.weekDays.split(',').map((x: string) => d[+x]).join(', ') : '');
    return '';
  }
  private ics(m: any, host: string) {
    const f = (d: Date) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
    const s = this.nextStart(m) || m.startAt || new Date();
    const e = new Date(s.getTime() + m.durationMin * MIN);
    const rule = m.repeat === 'DAILY' ? 'FREQ=DAILY' : m.repeat === 'WEEKDAYS' ? 'FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR' : m.repeat === 'MONTHLY' ? 'FREQ=MONTHLY'
      : m.repeat === 'WEEKLY' ? 'FREQ=WEEKLY' + (m.weekDays ? ';BYDAY=' + m.weekDays.split(',').map((x: string) => ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'][+x]).join(',') : '') : '';
    const t = (x: string) => x.replace(/[\\;,]/g, (c) => '\\' + c).replace(/\r?\n/g, '\\n');
    return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//MIRA//Meet//EN', 'METHOD:REQUEST', 'BEGIN:VEVENT',
      `UID:mira-meet-${m.id}@mira.ces-pl.com`, `DTSTAMP:${f(new Date())}`, `DTSTART:${f(s)}`, `DTEND:${f(e)}`,
      ...(rule ? [`RRULE:${rule}${m.repeatUntil ? ';UNTIL=' + f(m.repeatUntil) : ''}`] : []),
      `SUMMARY:${t(m.title)}`, `DESCRIPTION:${t(`Join: ${this.link(m)}\nMeeting ID: ${m.code}\nPasscode: ${m.passcode}\nHost: ${host}`)}`,
      `LOCATION:${t(this.link(m))}`, `URL:${this.link(m)}`, 'END:VEVENT', 'END:VCALENDAR'].join('\r\n');
  }
  private async sendInvite(to: string, m: any, host: string, when: string, changed: boolean) {
    const link = this.link(m);
    const html = `<div style="font-family:Arial,sans-serif;max-width:560px;margin:0 auto;padding:24px;border:1px solid #e2e8f0;border-radius:10px">
      <p style="color:#64748b;font-size:13px;margin:0 0 6px">${changed ? 'Meeting updated' : 'You are invited'} · MIRA Meet</p>
      <h2 style="margin:0 0 6px;color:#0f172a;font-size:20px">${esc(m.title)}</h2>
      <p style="color:#334155;font-size:14px;margin:0 0 16px">${esc(when)}<br>Host: ${esc(host)}</p>
      <a href="${esc(link)}" style="display:inline-block;background:#4f52b2;color:#fff;text-decoration:none;padding:10px 20px;border-radius:8px;font-weight:600">Join the meeting</a>
      <p style="color:#475569;font-size:13px;margin:18px 0 0">Meeting ID: <b>${esc(m.code)}</b> · Passcode: <b>${esc(m.passcode)}</b></p>
      ${m.notes ? `<p style="color:#475569;font-size:13px;white-space:pre-wrap">${esc(m.notes)}</p>` : ''}
      <p style="color:#94a3b8;font-size:12px;margin-top:18px">People outside the company wait in the lobby until the host lets them in.</p></div>`;
    await this.mail.sendMeetingInvite({ to, subject: `${changed ? 'Updated: ' : 'Invitation: '}${m.title}${m.scheduled ? ' · ' + when.split(' · ')[0] : ''}`, html, ics: m.scheduled ? this.ics(m, host) : null });
  }

  // ── join ──
  /** Meeting ID + passcode (Join with a meeting ID). Any active person in the company may join with them. */
  async lookup(u: ChatUser, code: string, passcode: string) {
    const m = await this.prisma.teamChatMeeting.findFirst({ where: { code: String(code || '').replace(/\D/g, ''), status: 'ACTIVE' }, include: { invites: true } });
    if (!m || m.passcode !== String(passcode || '').trim()) throw new NotFoundException('That meeting ID and passcode do not match a meeting.');
    if (m.companyId !== u.companyId) throw new ForbiddenException('This meeting belongs to another company. Open its link to join as a guest.');
    return this.out(m, u.sub);
  }
  async join(u: ChatUser, id: number) {
    const m = await this.prisma.teamChatMeeting.findFirst({ where: { id, companyId: u.companyId, status: 'ACTIVE' } });
    if (!m) throw new NotFoundException('Meeting not found');
    await this.roomFull(m.roomName);
    const me = (await this.names([u.sub])).get(u.sub);
    if (m.hostId === u.sub) await this.prisma.teamChatMeeting.update({ where: { id }, data: { lastStartedAt: new Date() } });
    const waiting = m.hostId === u.sub ? await this.lobby(u, id) : [];
    return { token: await this.token(m.roomName, String(u.sub), me?.name || 'Me', m.hostId === u.sub), url: this.publicUrl(),
      meeting: { id: m.id, title: m.title, code: m.code, passcode: m.passcode, link: this.link(m), isHost: m.hostId === u.sub, hostId: m.hostId }, waiting };
  }
  private async roomFull(room: string) {
    try { const ps = await this.rooms().listParticipants(room); if (ps.length >= MAX_GROUP) throw new BadRequestException(`This meeting is full (${MAX_GROUP} people).`); }
    catch (e) { if (e instanceof BadRequestException) throw e; /* room not started yet */ }
  }

  // ── host controls ──
  async lobby(u: ChatUser, id: number) {
    await this.mine(u, id, true);
    const rows = await this.prisma.teamChatMeetingGuest.findMany({ where: { meetingId: id, status: 'WAITING', createdAt: { gt: new Date(Date.now() - 2 * 3600_000) } }, orderBy: { createdAt: 'asc' } });
    return rows.map((g) => ({ id: g.id, name: g.name, at: g.createdAt }));
  }
  async decide(u: ChatUser, guestId: number, admit: boolean) {
    const g = await this.prisma.teamChatMeetingGuest.findUnique({ where: { id: guestId } });
    if (!g) throw new NotFoundException('Guest not found');
    await this.mine(u, g.meetingId, true);
    if (g.status === 'WAITING') await this.prisma.teamChatMeetingGuest.update({ where: { id: guestId }, data: { status: admit ? 'ADMITTED' : 'DENIED', decidedAt: new Date() } });
    this.gateway.sendTeamChat([u.sub], { kind: 'meet', what: 'lobby', meetingId: g.meetingId, waiting: await this.lobby(u, g.meetingId) });
    return { ok: true };
  }
  async muteAll(u: ChatUser, id: number) {
    const m = await this.mine(u, id, true);
    const rs = this.rooms();
    const ps = await rs.listParticipants(m.roomName).catch(() => []);
    let n = 0;
    for (const p of ps) {
      if (p.identity === String(u.sub)) continue;
      for (const t of p.tracks) if (t.source === TrackSource.MICROPHONE && !t.muted) { await rs.mutePublishedTrack(m.roomName, p.identity, t.sid, true).catch(() => undefined); n++; }
    }
    return { muted: n };
  }
  async remove(u: ChatUser, id: number, identity: string) {
    const m = await this.mine(u, id, true);
    const who = String(identity || '');
    if (!who || who === String(u.sub)) throw new BadRequestException('Pick someone to remove.');
    await this.rooms().removeParticipant(m.roomName, who).catch(() => { throw new BadRequestException('They are not in the meeting.'); });
    const gid = /^guest-(\d+)$/.exec(who)?.[1];
    if (gid) await this.prisma.teamChatMeetingGuest.updateMany({ where: { id: Number(gid), meetingId: id }, data: { status: 'DENIED' } });
    return { ok: true };
  }

  // ── guests (no MIRA login) ──
  private async byCode(code: string) {
    const m = await this.prisma.teamChatMeeting.findFirst({ where: { code: String(code || '').replace(/\D/g, '').slice(0, 12), status: 'ACTIVE' } });
    if (!m) throw new NotFoundException('This meeting link is not valid or the meeting was cancelled.');
    return m;
  }
  /** What the guest page may show before joining: title, host, time. Nothing else about the company. */
  async guestInfo(code: string) {
    const m = await this.byCode(code);
    const host = (await this.names([m.hostId])).get(m.hostId)?.name || 'The host';
    const company = await this.prisma.company.findUnique({ where: { id: m.companyId }, select: { name: true } }).catch(() => null);
    return { title: m.title, hostName: host, companyName: company?.name || null, scheduled: m.scheduled, nextAt: this.nextStart(m), durationMin: m.durationMin };
  }
  async knock(code: string, body: { name?: string; passcode?: string }) {
    const m = await this.byCode(code);
    if (String(body?.passcode || '').trim() !== m.passcode) throw new ForbiddenException('The passcode is not right.');
    const name = String(body?.name || '').replace(/[<>]/g, '').trim().slice(0, 60);
    if (name.length < 2) throw new BadRequestException('Type your name.');
    const waiting = await this.prisma.teamChatMeetingGuest.count({ where: { meetingId: m.id, status: 'WAITING', createdAt: { gt: new Date(Date.now() - 2 * 3600_000) } } });
    if (waiting >= 30) throw new BadRequestException('Too many people are waiting. Try again in a moment.');
    const g = await this.prisma.teamChatMeetingGuest.create({ data: { meetingId: m.id, name, secret: randomBytes(24).toString('base64url'), status: m.lobby ? 'WAITING' : 'ADMITTED', decidedAt: m.lobby ? null : new Date() } });
    if (m.lobby) {
      const list = await this.prisma.teamChatMeetingGuest.findMany({ where: { meetingId: m.id, status: 'WAITING', createdAt: { gt: new Date(Date.now() - 2 * 3600_000) } }, orderBy: { createdAt: 'asc' } });
      this.gateway.sendTeamChat([m.hostId], { kind: 'meet', what: 'lobby', meetingId: m.id, title: m.title, knock: name, waiting: list.map((x) => ({ id: x.id, name: x.name, at: x.createdAt })) });
      this.notes.createNotification(m.hostId, 'Someone is waiting in the lobby', `${name} wants to join "${m.title}"`, 'MEETING', `/chat?page=meet&meet=${m.id}`, m.companyId).catch(() => undefined);
    }
    return { secret: g.secret, status: g.status };
  }
  /** The guest page polls this; once admitted it gets a LiveKit token for this one meeting only. */
  async guestStatus(secret: string) {
    const g = await this.prisma.teamChatMeetingGuest.findUnique({ where: { secret: String(secret || '') }, include: { meeting: true } });
    if (!g || g.meeting.status !== 'ACTIVE') throw new NotFoundException('This request has expired. Open the link again.');
    if (g.status !== 'ADMITTED') return { status: g.status };
    await this.roomFull(g.meeting.roomName);
    return { status: g.status, title: g.meeting.title, url: this.publicUrl(), token: await this.token(g.meeting.roomName, `guest-${g.id}`, `${g.name} (guest)`) };
  }

  // ── reminder 10 minutes before ──
  private async sweep() {
    const now = Date.now();
    const rows = await this.prisma.teamChatMeeting.findMany({ where: { status: 'ACTIVE', scheduled: true }, include: { invites: true }, take: 2000 });
    for (const m of rows) {
      const next = this.nextStart(m, new Date(now));
      if (!next) continue;
      const lead = next.getTime() - now;
      if (lead > REMIND_MIN * MIN || lead < -MIN) continue;
      if (m.remindedFor && +m.remindedFor === +next) continue;
      await this.prisma.teamChatMeeting.update({ where: { id: m.id }, data: { remindedFor: next } });
      const ids = Array.from(new Set([m.hostId, ...m.invites.map((i) => i.userId).filter(Boolean) as number[]]));
      const mins = Math.max(0, Math.round(lead / MIN));
      for (const id of ids)
        await this.notes.createNotification(id, mins ? `Meeting in ${mins} min` : 'Meeting starting now', `"${m.title}" · ${fmtIst(next)}`, 'MEETING', `/chat?page=meet&meet=${m.id}`, m.companyId).catch(() => undefined);
      this.gateway.sendTeamChat(ids, { kind: 'meet', what: 'soon', meetingId: m.id, title: m.title, at: next });
    }
  }
}

/** Meeting times without the service (Dashboard → My Calendar uses it). */
const calc = Object.create(TeamChatMeetingsService.prototype) as TeamChatMeetingsService;
export function meetingOccurrences(m: any, from: Date, to: Date): Date[] { return calc.slots(m, from, to); }
