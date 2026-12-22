import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { AccessToken, RoomServiceClient, TrackSource } from 'livekit-server-sdk';
import { randomBytes, randomInt, randomUUID } from 'crypto';
import { PrismaService } from '../prisma/prisma.service';
import { inCallMap } from './team-chat-oncall';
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
const istYmd = (d: Date) => new Date(d.getTime() + IST).toISOString().slice(0, 10);
const istHm = (d: Date) => new Date(d.getTime() + IST).toISOString().slice(11, 16);
const hmTxt = (d: Date) => d.toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour: 'numeric', minute: '2-digit' });
const RSVPS = ['ACCEPTED', 'MAYBE', 'DECLINED'];
const WEEKDAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const isSuperUser = (u: ChatUser) => ['SUPERADMIN', 'SUPER_ADMIN'].includes(String(u.role || '').toUpperCase());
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
  private attTimer: NodeJS.Timeout | null = null;
  constructor(private prisma: PrismaService, private gateway: NotificationsGateway, private notes: NotificationsService, private mail: MailService) {}
  onModuleInit() {
    this.timer = setInterval(() => this.sweep().catch((e) => this.log.warn(e?.message)), 60_000);
    this.attTimer = setInterval(() => this.trackAttendance().catch(() => undefined), 20_000);
  }
  onModuleDestroy() { if (this.timer) clearInterval(this.timer); if (this.attTimer) clearInterval(this.attTimer); }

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
  async names(ids: number[]) {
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
      invites: m.invites.map((i: any) => ({ userId: i.userId, email: i.email, name: i.userId ? who.get(i.userId)?.name || 'Someone' : i.email, avatarUrl: i.userId ? who.get(i.userId)?.avatarUrl || null : null,
        // RSVP answers are for the host only (decided 21 Dec 2026); everyone else sees just their own.
        rsvp: m.hostId === me || i.userId === me ? i.rsvp || 'NONE' : null, rsvpNote: m.hostId === me || i.userId === me ? i.rsvpNote || null : null })),
      myRsvp: m.invites.find((i: any) => i.userId === me)?.rsvp || null,
      rsvpCounts: m.hostId === me ? this.rsvpCounts(m.invites) : null,
    };
  }
  private rsvpCounts(inv: any[]) {
    const c = { ACCEPTED: 0, MAYBE: 0, DECLINED: 0, NONE: 0 } as Record<string, number>;
    for (const i of inv) if (i.userId) c[i.rsvp && c[i.rsvp] !== undefined ? i.rsvp : 'NONE']++;
    return c;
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

  /** Add people while the meeting is on (22 Dec 2026): company people get a bell + chat message + email, guests an email. */
  async addPeople(u: ChatUser, id: number, body: any) {
    const before = await this.mine(u, id, true);
    const had = new Set(before.invites.map((i) => (i.userId ? 'u' + i.userId : 'e' + i.email)));
    const userIds = (await this.validUsers(u, body?.userIds)).filter((x) => !had.has('u' + x));
    const emails = this.validEmails(body?.emails).filter((x) => !had.has('e' + x));
    if (!userIds.length && !emails.length) throw new BadRequestException('They are already invited.');
    await this.prisma.teamChatMeetingInvite.createMany({ data: [...userIds.map((userId) => ({ meetingId: id, userId })), ...emails.map((email) => ({ meetingId: id, email }))] });
    const m = await this.prisma.teamChatMeeting.findUnique({ where: { id }, include: { invites: true } });
    await this.announce(u, m, userIds, emails, true, null, false, true);
    return { added: userIds.length + emails.length, meeting: this.out(m, u.sub) };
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
  private async announce(u: ChatUser, m: any, userIds: number[], emails: string[], sendEmail: boolean, postId: number | null, changed: boolean, liveNow = false) {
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
      // Meeting is on now (22 Dec 2026): ring them with a Join / Decline card, like a Teams meeting invite.
      let live = liveNow;
      if (!live && !changed) live = ((await this.rooms().listParticipants(m.roomName).catch(() => [])) as any[]).length > 0;
      if (live) {
        const me = (await this.names([u.sub])).get(u.sub);
        this.gateway.sendTeamChat(userIds, { kind: 'meet', what: 'invite', meetingId: m.id, title: m.title, hostName: me?.name || host, hostAvatar: me?.avatarUrl || null });
      }
    }
  }
  /** Posts in the host's 1:1 chat with that person, creating the chat if they have never talked. */
  async dm(u: ChatUser, other: number, text: string) {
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
    // Branded invite (22 Dec 2026): MIRA logo, clear details, one big Join button, a plain link as a fallback.
    const row = (label: string, value: string) => `<tr><td style="padding:9px 0;width:120px;color:#64748b;font-size:13px;vertical-align:top">${label}</td><td style="padding:9px 0;color:#0f172a;font-size:14px;font-weight:600">${value}</td></tr>`;
    const font = "font-family:'Segoe UI',Inter,Arial,sans-serif";
    const html = `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f1f5f9;padding:28px 12px;${font}"><tr><td align="center">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border:1px solid #e2e8f0;border-radius:14px;overflow:hidden">
    <tr><td style="padding:20px 28px;border-bottom:1px solid #eef2f6">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>
        <td><img src="${APP_URL}/mira-small-logo.png" alt="MIRA" height="30" style="display:block;height:30px;border:0"></td>
        <td align="right"><span style="display:inline-block;padding:4px 10px;border-radius:999px;background:#eff6ff;color:#1d4ed8;font-size:12px;font-weight:600">MIRA Meet</span></td>
      </tr></table>
    </td></tr>
    <tr><td style="height:4px;background:linear-gradient(90deg,#1373e5,#16a34a);background-color:#1373e5;font-size:0;line-height:0">&nbsp;</td></tr>
    <tr><td style="padding:28px 28px 8px">
      <p style="margin:0 0 6px;color:#2563eb;font-size:12px;font-weight:700;letter-spacing:.06em;text-transform:uppercase">${changed ? 'Meeting updated' : 'You are invited'}</p>
      <h1 style="margin:0 0 6px;color:#0f172a;font-size:24px;line-height:1.25;font-weight:700">${esc(m.title)}</h1>
      <p style="margin:0;color:#475569;font-size:14px">${esc(host)} has ${changed ? 'updated this meeting' : 'invited you to a meeting'}.</p>
    </td></tr>
    <tr><td style="padding:16px 28px 4px">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-top:1px solid #eef2f6;border-bottom:1px solid #eef2f6">
        ${row('When', esc(when))}
        ${row('Host', esc(host))}
        ${row('Meeting ID', esc(m.code))}
        ${row('Passcode', `<span style="font-family:Consolas,Menlo,monospace;letter-spacing:.04em">${esc(m.passcode)}</span>`)}
      </table>
    </td></tr>
    ${m.notes ? `<tr><td style="padding:14px 28px 0"><div style="padding:12px 14px;border-radius:10px;background:#f8fafc;color:#334155;font-size:13.5px;line-height:1.55;white-space:pre-wrap">${esc(m.notes)}</div></td></tr>` : ''}
    <tr><td align="center" style="padding:26px 28px 8px">
      <a href="${esc(link)}" style="display:inline-block;background:#1373e5;color:#ffffff;text-decoration:none;padding:13px 34px;border-radius:10px;font-size:15px;font-weight:600">Join the meeting</a>
    </td></tr>
    <tr><td align="center" style="padding:6px 28px 24px">
      <p style="margin:0;color:#94a3b8;font-size:12px">Or open this link: <a href="${esc(link)}" style="color:#2563eb;word-break:break-all">${esc(link)}</a></p>
    </td></tr>
    <tr><td style="padding:14px 28px;background:#f8fafc;border-top:1px solid #eef2f6;color:#64748b;font-size:12px;line-height:1.5">
      ${m.scheduled ? 'A calendar file is attached, so you can add this meeting to Outlook or Google Calendar. ' : ''}People outside the company wait in the lobby until the host lets them in.
    </td></tr>
  </table>
</td></tr></table>`;
    await this.mail.sendMeetingInvite({ to, subject: `${changed ? 'Updated: ' : 'Invitation: '}${m.title}${m.scheduled ? ' · ' + when.split(' · ')[0] : ''}`, html, ics: m.scheduled ? this.ics(m, host) : null });
  }

  // ── join ──
  /** Meeting ID + passcode (Join with a meeting ID). Any active person in the company may join with them. */
  // ── RSVP (21 Dec 2026) ──
  async rsvp(u: ChatUser, id: number, body: { answer?: string; note?: string }) {
    const answer = String(body?.answer || '').toUpperCase();
    if (!RSVPS.includes(answer)) throw new BadRequestException('Answer Accept, Maybe or Decline.');
    const m = await this.prisma.teamChatMeeting.findFirst({ where: { id, companyId: u.companyId }, include: { invites: true } });
    if (!m) throw new NotFoundException('Meeting not found');
    if (m.status !== 'ACTIVE') throw new BadRequestException('This meeting was cancelled.');
    const inv = m.invites.find((i) => i.userId === u.sub);
    if (!inv) throw new ForbiddenException('You are not invited to this meeting.');
    const note = answer === 'DECLINED' ? String(body?.note || '').trim().slice(0, 300) || null : null;
    await this.prisma.teamChatMeetingInvite.update({ where: { id: inv.id }, data: { rsvp: answer, rsvpNote: note, rsvpAt: new Date() } });
    if (inv.rsvp !== answer && m.hostId !== u.sub) {
      const me = (await this.names([u.sub])).get(u.sub)?.name || 'Someone';
      const word = answer === 'ACCEPTED' ? 'accepted' : answer === 'MAYBE' ? 'said maybe to' : 'declined';
      await this.notes.createNotification(m.hostId, `${me} ${word} your meeting`, `"${m.title}"${note ? ` · ${note}` : ''}`, 'MEETING', `/chat?page=meet&meet=${m.id}`, u.companyId).catch(() => undefined);
      this.gateway.sendTeamChat([m.hostId], { kind: 'meet', what: 'rsvp', meetingId: m.id });
    }
    return { ok: true, rsvp: answer };
  }
  async rsvpByCode(u: ChatUser, body: { code?: string; answer?: string; note?: string }) {
    const m = await this.prisma.teamChatMeeting.findFirst({ where: { code: String(body?.code || '').replace(/\D/g, ''), companyId: u.companyId }, select: { id: true } });
    if (!m) throw new NotFoundException('Meeting not found');
    return this.rsvp(u, m.id, body);
  }
  /** My answers by meeting ID, for the RSVP buttons on chat invite messages. */
  async myAnswers(u: ChatUser) {
    const rows = await this.prisma.teamChatMeetingInvite.findMany({ where: { userId: u.sub, meeting: { companyId: u.companyId } }, select: { rsvp: true, meeting: { select: { id: true, code: true, status: true, hostId: true } } }, take: 1000 });
    return rows.map((r) => ({ id: r.meeting.id, code: r.meeting.code, status: r.meeting.status, rsvp: r.rsvp }));
  }

  // ── Dashboard: today's meetings (21 Dec 2026) ──
  async today(u: ChatUser) {
    const now = new Date();
    const dayStart = new Date(Date.parse(`${istYmd(now)}T00:00:00.000Z`) - IST);
    const end = new Date(+dayStart + 2 * DAY);
    const rows = await this.prisma.teamChatMeeting.findMany({
      where: { companyId: u.companyId, status: 'ACTIVE', OR: [{ hostId: u.sub }, { invites: { some: { userId: u.sub } } }] }, include: { invites: true }, take: 300,
    });
    let live = new Map<string, number>();
    try { live = new Map((await this.rooms().listRooms()).filter((r) => r.name.startsWith('meet-')).map((r) => [r.name, r.numParticipants])); } catch { /* LiveKit off */ }
    const who = await this.names(Array.from(new Set(rows.map((m) => m.hostId))));
    const out: any[] = [];
    for (const m of rows) {
      const inRoom = live.get(m.roomName) || 0;
      const base = { id: m.id, title: m.title, durationMin: m.durationMin, isHost: m.hostId === u.sub, hostName: who.get(m.hostId)?.name || 'Someone',
        myRsvp: m.invites.find((i) => i.userId === u.sub)?.rsvp || null, rsvpCounts: m.hostId === u.sub ? this.rsvpCounts(m.invites) : null, liveCount: inRoom };
      const slots = m.scheduled ? this.occurrences(m, new Date(+now - 3 * 3600_000), end).filter((at) => +at + m.durationMin * MIN > +now - 15 * MIN) : [];
      if (slots.length) for (const at of slots.slice(0, 2)) out.push({ ...base, at, liveCount: +at - +now < 15 * MIN ? inRoom : 0 });
      else if (inRoom) out.push({ ...base, at: null });
    }
    return out.sort((a, b) => (b.liveCount > 0 ? 1 : 0) - (a.liveCount > 0 ? 1 : 0) || (a.at ? +new Date(a.at) : 0) - (b.at ? +new Date(b.at) : 0)).slice(0, 12);
  }

  // ── attendance (21 Dec 2026): read from LiveKit every 20 s ──
  private async trackAttendance() {
    if (!process.env.LIVEKIT_API_KEY) return;
    const rooms = (await this.rooms().listRooms()).filter((r) => r.name.startsWith('meet-') && r.numParticipants > 0);
    const now = new Date();
    if (rooms.length) {
      const meets = await this.prisma.teamChatMeeting.findMany({ where: { roomName: { in: rooms.map((r) => r.name) } }, select: { id: true, roomName: true, companyId: true } });
      for (const m of meets) this.onCallSeen.set(m.companyId, this.onCallSeen.get(m.companyId) ?? '');
      for (const m of meets) {
        const ps = await this.rooms().listParticipants(m.roomName).catch(() => []);
        const open = await this.prisma.teamChatMeetingAttendance.findMany({ where: { meetingId: m.id, leftAt: null } });
        for (const p of ps) {
          const row = open.find((o) => o.identity === p.identity);
          if (row) { await this.prisma.teamChatMeetingAttendance.update({ where: { id: row.id }, data: { lastSeenAt: now } }); continue; }
          const joined = p.joinedAt ? new Date(Number(p.joinedAt) * 1000) : now;
          const g = /^guest-(\d+)$/.exec(p.identity);
          await this.prisma.teamChatMeetingAttendance.create({ data: {
            meetingId: m.id, identity: p.identity, userId: Number(p.identity) || null, guestId: g ? Number(g[1]) : null,
            name: String(p.name || p.identity).slice(0, 120), joinedAt: +now - +joined < 5 * MIN ? joined : now, lastSeenAt: now } });
        }
      }
    }
    // Anyone not seen for 45 s has left.
    const stale = await this.prisma.teamChatMeetingAttendance.findMany({ where: { leftAt: null, lastSeenAt: { lt: new Date(+now - 45_000) } }, select: { id: true, lastSeenAt: true }, take: 500 });
    for (const r of stale) await this.prisma.teamChatMeetingAttendance.update({ where: { id: r.id }, data: { leftAt: r.lastSeenAt } });
    // "In a meeting" status in MIRA Chat (22 Dec 2026): tell the company when the list changes.
    for (const [companyId, before] of [...this.onCallSeen]) {
      const map = await inCallMap(this.prisma, companyId), key = JSON.stringify(map);
      if (key !== before) this.gateway.sendTeamChatCompany(companyId, { kind: 'oncall', inCall: map });
      if (key === '{}') this.onCallSeen.delete(companyId); else this.onCallSeen.set(companyId, key);
    }
  }
  private onCallSeen = new Map<number, string>();
  /** Who joined, when and for how long: host and Super Admin only (decided 21 Dec 2026). One block per day the meeting ran. */
  async attendance(u: ChatUser, id: number) {
    const m = await this.prisma.teamChatMeeting.findFirst({ where: { id, companyId: u.companyId }, include: { invites: true } });
    if (!m) throw new NotFoundException('Meeting not found');
    if (m.hostId !== u.sub && !isSuperUser(u)) throw new ForbiddenException('Only the host can see attendance.');
    const rows = await this.prisma.teamChatMeetingAttendance.findMany({ where: { meetingId: id }, orderBy: { joinedAt: 'asc' }, take: 5000 });
    const ids = Array.from(new Set([m.hostId, ...m.invites.map((i) => i.userId).filter(Boolean) as number[], ...rows.map((r) => r.userId).filter(Boolean) as number[]]));
    const who = await this.names(ids);
    const guestIds = rows.map((r) => r.guestId).filter(Boolean) as number[];
    const guests = guestIds.length ? await this.prisma.teamChatMeetingGuest.findMany({ where: { id: { in: guestIds } }, select: { id: true, name: true } }) : [];
    const days = new Map<string, typeof rows>();
    for (const r of rows) { const k = istYmd(r.joinedAt); if (!days.has(k)) days.set(k, []); days.get(k)!.push(r); }
    const sessions = [...days.entries()].sort((a, b) => b[0].localeCompare(a[0])).map(([day, list]) => {
      const people = new Map<string, any>();
      for (const r of list) {
        const left = r.leftAt || r.lastSeenAt;
        const p = people.get(r.identity) || { identity: r.identity, userId: r.userId, guest: !!r.guestId,
          name: r.userId ? who.get(r.userId)?.name || r.name : guests.find((g) => g.id === r.guestId)?.name || r.name.replace(/ \(guest\)$/, ''),
          avatarUrl: r.userId ? who.get(r.userId)?.avatarUrl || null : null, isHost: r.userId === m.hostId,
          firstJoin: r.joinedAt, lastLeft: left, ms: 0, stays: 0, inNow: false };
        p.ms += Math.max(0, +left - +r.joinedAt); p.stays++; if (+left > +p.lastLeft) p.lastLeft = left; if (!r.leftAt) p.inNow = true;
        people.set(r.identity, p);
      }
      const start = list[0].joinedAt;
      const end = new Date(Math.max(...list.map((r) => +(r.leftAt || r.lastSeenAt))));
      const scheduledAt = m.scheduled ? this.occurrences(m, new Date(Date.parse(`${day}T00:00:00.000Z`) - IST), new Date(Date.parse(`${day}T00:00:00.000Z`) - IST + DAY))[0] || null : null;
      const present = new Set([...people.values()].map((p) => p.userId).filter(Boolean));
      const absent = m.invites.filter((i) => i.userId && !present.has(i.userId)).map((i) => ({ userId: i.userId, name: who.get(i.userId!)?.name || 'Someone', avatarUrl: who.get(i.userId!)?.avatarUrl || null, rsvp: i.rsvp }));
      const rsvpOf = (uid: number | null) => (uid ? m.invites.find((i) => i.userId === uid)?.rsvp || null : null);
      return {
        day, start, end, scheduledAt, invited: m.invites.filter((i) => i.userId).length,
        people: [...people.values()].map((p) => ({ ...p, minutes: Math.round(p.ms / MIN), rsvp: rsvpOf(p.userId),
          lateMin: scheduledAt && +p.firstJoin - +scheduledAt > 5 * MIN ? Math.round((+p.firstJoin - +scheduledAt) / MIN) : 0 }))
          .sort((a, b) => (b.isHost ? 1 : 0) - (a.isHost ? 1 : 0) || +a.firstJoin - +b.firstJoin),
        absent,
      };
    });
    return { id: m.id, title: m.title, code: m.code, sessions };
  }

  // ── free/busy while inviting (21 Dec 2026): warns only, shows the reason ──
  private async busyContext(u: ChatUser, userIds: number[], day: string, excludeId?: number) {
    const from = new Date(Date.parse(`${day}T00:00:00.000Z`) - DAY), to = new Date(Date.parse(`${day}T00:00:00.000Z`) + 2 * DAY);
    const emps = await this.prisma.employee.findMany({ where: { userId: { in: userIds } }, select: { id: true, userId: true, shift: { select: { name: true, startTime: true, endTime: true, workingDays: true, shiftType: true } } } });
    const empIds = emps.map((e) => e.id);
    const [leaves, roster, holidays, meets] = await Promise.all([
      empIds.length ? this.prisma.leaveRequest.findMany({ where: { employeeId: { in: empIds }, status: { in: ['APPROVED', 'PENDING'] }, startDate: { lte: to }, endDate: { gte: from } }, select: { employeeId: true, startDate: true, endDate: true, status: true, isHalfDay: true, halfDayPeriod: true, leaveType: { select: { name: true } } } }) : [],
      empIds.length ? this.prisma.shiftRosterEntry.findMany({ where: { employeeId: { in: empIds }, date: { gte: from, lte: to } }, select: { employeeId: true, date: true, isDayOff: true, startTime: true, endTime: true, shift: { select: { name: true, startTime: true, endTime: true, shiftType: true } } } }) : [],
      this.prisma.holiday.findMany({ where: { companyId: u.companyId, date: { gte: from, lte: to }, isOptional: false }, select: { name: true, date: true } }),
      this.prisma.teamChatMeeting.findMany({ where: { companyId: u.companyId, status: 'ACTIVE', scheduled: true, id: excludeId ? { not: excludeId } : undefined,
        OR: [{ hostId: { in: userIds } }, { invites: { some: { userId: { in: userIds } } } }] }, include: { invites: { select: { userId: true, rsvp: true } } } }),
    ]);
    return { day, emps, leaves, roster, holiday: holidays.find((h) => istYmd(h.date) === day || h.date.toISOString().slice(0, 10) === day) || null, meets };
  }
  private busyFor(ctx: any, userId: number, start: Date, end: Date): { status: string; text: string } {
    const day = ctx.day, emp = ctx.emps.find((e: any) => e.userId === userId);
    const ymdOf = (d: Date) => d.toISOString().slice(0, 10);
    let shiftNote = '';
    if (emp) {
      const lv = ctx.leaves.find((l: any) => l.employeeId === emp.id && ymdOf(l.startDate) <= day && ymdOf(l.endDate) >= day);
      if (lv) return { status: 'LEAVE', text: `${lv.status === 'PENDING' ? 'Leave requested' : 'On leave'}${lv.isHalfDay ? ` (half day ${lv.halfDayPeriod || ''})`.replace(' )', ')') : ''}` };
    }
    if (ctx.holiday) return { status: 'HOLIDAY', text: `Holiday: ${ctx.holiday.name}` };
    if (emp) {
      const r = ctx.roster.find((x: any) => x.employeeId === emp.id && ymdOf(x.date) === day);
      if (r?.isDayOff) return { status: 'DAY_OFF', text: 'Day off (roster)' };
      const sh = r?.shift || emp.shift;
      if (!r && emp.shift?.workingDays && !emp.shift.workingDays.split(',').map((x: string) => x.trim()).includes(WEEKDAY_NAMES[istDay(start)])) return { status: 'DAY_OFF', text: 'Day off' };
      const st = r?.startTime || sh?.startTime, en = r?.endTime || sh?.endTime;
      shiftNote = st && en && sh?.shiftType !== 'FLEXIBLE' && en > st && (istHm(start) < st || istHm(new Date(+end - 1)) >= en) ? `Outside shift (${st}–${en})` : '';
    }
    for (const m of ctx.meets) {
      if (m.hostId !== userId && !m.invites.some((i: any) => i.userId === userId && i.rsvp !== 'DECLINED')) continue;
      for (const at of this.occurrences(m, new Date(+start - DAY), new Date(+end + 1))) {
        const e2 = new Date(+at + m.durationMin * MIN);
        if (+at < +end && +e2 > +start) return { status: 'MEETING', text: `In "${m.title}" ${hmTxt(at)} – ${hmTxt(e2)}` };
      }
    }
    if (shiftNote) return { status: 'OFF_SHIFT', text: shiftNote };
    return { status: 'FREE', text: 'Free' };
  }
  async availability(u: ChatUser, body: { userIds?: number[]; startAt?: string; durationMin?: number; excludeId?: number }) {
    const ids = Array.from(new Set((body?.userIds || []).map(Number).filter((x) => x > 0))).slice(0, 200);
    const start = new Date(String(body?.startAt || ''));
    if (!ids.length || isNaN(+start)) return [];
    const end = new Date(+start + Math.min(Math.max(Number(body?.durationMin) || 30, 15), 480) * MIN);
    const ctx = await this.busyContext(u, ids, istYmd(start), Number(body?.excludeId) || undefined);
    return ids.map((userId) => ({ userId, ...this.busyFor(ctx, userId, start, end) }));
  }
  /** The next 3 times (9 am – 7 pm IST, 30-min steps, today or the next 3 days) when everyone picked is free. */
  async suggest(u: ChatUser, body: { userIds?: number[]; startAt?: string; durationMin?: number; excludeId?: number }) {
    const ids = Array.from(new Set((body?.userIds || []).map(Number).filter((x) => x > 0))).slice(0, 200);
    const asked = new Date(String(body?.startAt || ''));
    if (!ids.length || isNaN(+asked)) return [];
    const dur = Math.min(Math.max(Number(body?.durationMin) || 30, 15), 480) * MIN;
    const out: string[] = [];
    const earliest = Math.max(+asked, Date.now() + 5 * MIN);
    for (let d = 0; d < 4 && out.length < 3; d++) {
      const day = istYmd(new Date(+asked + d * DAY));
      const ctx = await this.busyContext(u, ids, day, Number(body?.excludeId) || undefined);
      if (ctx.holiday) continue;
      const base = Date.parse(`${day}T00:00:00.000Z`) - IST;
      for (let t = base + 9 * 3600_000; t + dur <= base + 19 * 3600_000 && out.length < 3; t += 30 * MIN) {
        if (t < earliest) continue;
        const s = new Date(t), e = new Date(t + dur);
        if (ids.every((id) => this.busyFor(ctx, id, s, e).status === 'FREE')) out.push(s.toISOString());
      }
    }
    return out;
  }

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
      meeting: { id: m.id, title: m.title, code: m.code, passcode: m.passcode, link: this.link(m), isHost: m.hostId === u.sub, hostId: m.hostId }, waiting,
      notes: await this.prisma.teamChatMeetingNote.findFirst({ where: { meetingId: m.id, status: 'RECORDING' }, select: { id: true, startedAt: true } }).catch(() => null) };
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
    const notesOn = !!(await this.prisma.teamChatMeetingNote.findFirst({ where: { meetingId: m.id, status: 'RECORDING' }, select: { id: true } }).catch(() => null));
    return { title: m.title, hostName: host, companyName: company?.name || null, scheduled: m.scheduled, nextAt: this.nextStart(m), durationMin: m.durationMin, notesOn };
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
    const notesOn = !!(await this.prisma.teamChatMeetingNote.findFirst({ where: { meetingId: g.meetingId, status: 'RECORDING' }, select: { id: true } }).catch(() => null));
    return { status: g.status, title: g.meeting.title, url: this.publicUrl(), token: await this.token(g.meeting.roomName, `guest-${g.id}`, `${g.name} (guest)`), notesOn };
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
