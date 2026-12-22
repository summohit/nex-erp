import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException, OnModuleDestroy } from '@nestjs/common';
import { AccessToken, RoomServiceClient } from 'livekit-server-sdk';
import { randomUUID } from 'crypto';
import { PrismaService } from '../prisma/prisma.service';
import { inCallMap } from './team-chat-oncall';
import { NotificationsGateway } from '../notifications/notifications.gateway';
import { PushService } from '../notifications/push/push.service';
import { ChatUser } from './team-chat.service';

const isSuper = (u: ChatUser) => ['SUPERADMIN', 'SUPER_ADMIN'].includes(String(u.role || '').toUpperCase());
/** How long a call rings before it counts as missed. */
const RING_MS = 35_000;
const LIVE = ['RINGING', 'ONGOING'];
/** Biggest group call (decided 21 Dec 2026). */
export const MAX_GROUP = 25;

/** The chat line for a call, stored as JSON in TeamChatMessage.text (kind CALL). */
export function callLabel(text?: string | null) {
  try {
    const j = JSON.parse(String(text || '{}'));
    const what = j.kind === 'VIDEO' ? 'Video call' : 'Call';
    if (j.status === 'ENDED') return `📞 ${what} · ${fmtDur(j.durationSec || 0)}`;
    if (j.status === 'MISSED') return `📞 Missed ${what.toLowerCase()}`;
    if (j.status === 'DECLINED') return `📞 ${what} declined`;
    if (j.status === 'CANCELLED') return `📞 ${what} cancelled`;
    return `📞 ${what} in progress`;
  } catch { return '📞 Call'; }
}
export function fmtDur(s: number) {
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60;
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(x).padStart(2, '0')}` : `${m}:${String(x).padStart(2, '0')}`;
}

/**
 * MIRA Chat calls (21 Dec 2026). Media goes through a self-hosted LiveKit SFU (1:1 now, groups up to 25 later,
 * same code). This service only rings people, hands out short-lived LiveKit join tokens and keeps the history.
 */
@Injectable()
export class TeamChatCallsService implements OnModuleDestroy {
  private log = new Logger('TeamChatCalls');
  private timers = new Map<number, NodeJS.Timeout>();
  constructor(private prisma: PrismaService, private gateway: NotificationsGateway, private push: PushService) {}
  onModuleDestroy() { this.timers.forEach((t) => clearTimeout(t)); }

  private cfg() {
    const url = process.env.LIVEKIT_URL, key = process.env.LIVEKIT_API_KEY, secret = process.env.LIVEKIT_API_SECRET;
    if (!url || !key || !secret) throw new BadRequestException('Calls are not set up on this server yet.');
    return { url, key, secret };
  }
  /** Browsers connect to LIVEKIT_PUBLIC_URL when set (e.g. wss://rtc.ces-pl.com), else LIVEKIT_URL. */
  private publicUrl() { return process.env.LIVEKIT_PUBLIC_URL || this.cfg().url; }

  private async token(room: string, userId: number, name: string) {
    const { key, secret } = this.cfg();
    const at = new AccessToken(key, secret, { identity: String(userId), name, ttl: '2h' });
    at.addGrant({ room, roomJoin: true, canPublish: true, canSubscribe: true, canPublishData: true, canUpdateOwnMetadata: true });
    return at.toJwt();
  }

  private async names(userIds: number[]) {
    const emps = await this.prisma.employee.findMany({ where: { userId: { in: userIds } }, select: { userId: true, firstName: true, lastName: true, avatarUrl: true } });
    const m = new Map<number, { name: string; avatarUrl: string | null }>();
    for (const e of emps) m.set(e.userId, { name: `${e.firstName || ''} ${e.lastName || ''}`.trim() || 'Someone', avatarUrl: e.avatarUrl || null });
    return m;
  }

  private async callOut(id: number) {
    const c = await this.prisma.teamChatCall.findUnique({ where: { id }, include: { participants: true, conversation: { select: { isGroup: true, name: true, avatarUrl: true } } } });
    const who = c ? await this.names(c.participants.map((p) => p.userId)) : new Map<number, { name: string; avatarUrl: string | null }>();
    if (!c) throw new NotFoundException('Call not found');
    return {
      id: c.id, conversationId: c.conversationId, kind: c.kind, status: c.status, startedById: c.startedById,
      createdAt: c.createdAt, answeredAt: c.answeredAt, endedAt: c.endedAt, durationSec: c.durationSec,
      isGroup: c.conversation.isGroup, groupName: c.conversation.name, groupAvatar: c.conversation.avatarUrl,
      participants: c.participants.map((p) => ({ userId: p.userId, state: p.state, joinedAt: p.joinedAt, leftAt: p.leftAt, name: who.get(p.userId)?.name || null, avatarUrl: who.get(p.userId)?.avatarUrl || null })),
    };
  }

  private async emit(callId: number, what: string, extra: any = {}) {
    const c = await this.callOut(callId);
    let ids = c.participants.map((p) => p.userId);
    // Group calls: tell every member, so the "Join" banner shows and hides for people who are not on the call.
    if (c.isGroup) {
      const mem = await this.prisma.teamChatMember.findMany({ where: { conversationId: c.conversationId, leftAt: null }, select: { userId: true } });
      ids = Array.from(new Set([...ids, ...mem.map((m) => m.userId)]));
    }
    this.gateway.sendTeamChat(ids, { kind: 'call', what, call: c, ...extra });
    this.broadcastOnCall(callId).catch(() => undefined);
    return c;
  }
  /** Tell the whole company who is on a call now, so MIRA Chat shows "On a call" (22 Dec 2026). */
  private async broadcastOnCall(callId: number) {
    const call = await this.prisma.teamChatCall.findUnique({ where: { id: callId }, select: { companyId: true } });
    if (call) this.gateway.sendTeamChatCompany(call.companyId, { kind: 'oncall', inCall: await inCallMap(this.prisma, call.companyId) });
  }

  /** Updates the call line in the chat so everyone sees "Call · 4:12" / "Missed call". */
  private async syncMessage(callId: number) {
    const c = await this.prisma.teamChatCall.findUnique({ where: { id: callId }, include: { conversation: { include: { members: true } } } });
    if (!c?.messageId) return;
    await this.prisma.teamChatMessage.update({ where: { id: c.messageId }, data: { text: JSON.stringify({ callId: c.id, kind: c.kind, status: c.status, durationSec: c.durationSec, startedById: c.startedById }) } });
    const ids = c.conversation.members.filter((m) => !m.leftAt).map((m) => m.userId);
    this.gateway.sendTeamChat(ids, { kind: 'message-updated', conversationId: c.conversationId, messageId: c.messageId });
  }

  private async busy(userIds: number[], exceptCall?: number) {
    const rows = await this.prisma.teamChatCallParticipant.findMany({
      where: { userId: { in: userIds }, state: { in: ['RINGING', 'JOINED'] }, call: { status: { in: LIVE }, ...(exceptCall ? { id: { not: exceptCall } } : {}) } },
      select: { userId: true },
    });
    return new Set(rows.map((r) => r.userId));
  }

  async start(u: ChatUser, body: { conversationId?: number; kind?: string }) {
    this.cfg();
    const conversationId = Number(body?.conversationId);
    const kind = String(body?.kind).toUpperCase() === 'VIDEO' ? 'VIDEO' : 'AUDIO';
    const conv = await this.prisma.teamChatConversation.findFirst({ where: { id: conversationId, companyId: u.companyId }, include: { members: true } });
    if (!conv) throw new NotFoundException('Chat not found');
    const active = conv.members.filter((m) => !m.leftAt).map((m) => m.userId);
    if (!active.includes(u.sub)) throw new ForbiddenException('Only people in this chat can call.');
    const others = active.filter((x) => x !== u.sub);
    if (!others.length) throw new BadRequestException('There is nobody else in this chat.');
    if (conv.isGroup && active.length > MAX_GROUP) throw new BadRequestException(`Group calls are for up to ${MAX_GROUP} people. This group has ${active.length}.`);
    // A call already going on in this chat: join it instead of starting a second one.
    const existing = await this.prisma.teamChatCall.findFirst({ where: { conversationId, status: { in: LIVE } } });
    if (existing) return this.accept(u, existing.id);
    if ((await this.busy([u.sub])).size) throw new ConflictException('You are already in a call.');
    const busy = await this.busy(others);
    if (others.every((x) => busy.has(x))) throw new ConflictException(conv.isGroup ? 'Everyone is on another call.' : 'Busy: they are on another call right now.');

    const call = await this.prisma.teamChatCall.create({
      data: {
        companyId: u.companyId, conversationId, startedById: u.sub, kind, roomName: `mira-${u.companyId}-${conversationId}-${randomUUID()}`,
        participants: { create: [{ userId: u.sub, state: 'JOINED', joinedAt: new Date() }, ...others.filter((x) => !busy.has(x)).map((userId) => ({ userId, state: 'RINGING' }))] },
      },
    });
    const msg = await this.prisma.teamChatMessage.create({ data: { conversationId, senderId: u.sub, kind: 'CALL', text: JSON.stringify({ callId: call.id, kind, status: 'RINGING', startedById: u.sub }) } });
    await this.prisma.teamChatCall.update({ where: { id: call.id }, data: { messageId: msg.id } });
    await this.prisma.teamChatConversation.update({ where: { id: conversationId }, data: { lastMessageAt: msg.createdAt } });
    await this.prisma.teamChatMember.updateMany({ where: { conversationId, userId: u.sub }, data: { lastReadMessageId: msg.id } });
    this.gateway.sendTeamChat(active, { kind: 'message', conversationId, messageId: msg.id, senderId: u.sub, system: true });

    const people = await this.names(active);
    const me = people.get(u.sub);
    const out = await this.emit(call.id, 'ring', { byId: u.sub, byName: me?.name, byAvatar: me?.avatarUrl || null });
    for (const userId of others.filter((x) => !busy.has(x))) {
      this.push.sendToUser(userId, {
        title: conv.isGroup ? `${me?.name || 'Someone'} · ${conv.name || 'Group'}` : `${me?.name || 'Someone'}`,
        message: conv.isGroup ? (kind === 'VIDEO' ? '🎥 Group video call' : '📞 Group call') : (kind === 'VIDEO' ? '🎥 Incoming video call' : '📞 Incoming call'),
        type: 'TEAM_CHAT', linkUrl: `/chat?c=${conversationId}&call=${call.id}`,
        data: { conversationId: String(conversationId), callId: String(call.id), callKind: kind, call: 'ring', icon: [me?.avatarUrl].find((x) => typeof x === 'string' && /^https?:\/\//.test(x!)) || '' },
      }).catch(() => undefined);
    }
    this.timers.set(call.id, setTimeout(() => this.timeout(call.id).catch((e) => this.log.warn(e?.message)), RING_MS));
    return { call: out, token: await this.token(call.roomName, u.sub, me?.name || 'Me'), url: this.publicUrl() };
  }

  /**
   * Add people to a call that is going on (21 Dec 2026, like Teams). Anyone on the call can add anyone active in the
   * company, up to 25 on the call. They are rung like a normal call; in a 1:1 chat the call simply gets more people
   * (the chat itself does not change). Unanswered invites stop ringing after the usual ring time.
   */
  async invite(u: ChatUser, callId: number, body: { userIds?: number[] }) {
    const { call, me } = await this.mine(u, callId);
    if (!LIVE.includes(call.status)) throw new BadRequestException('This call has ended.');
    if (me.state !== 'JOINED') throw new ForbiddenException('Join the call first to add people.');
    const ids = Array.from(new Set((body?.userIds || []).map(Number).filter((x) => x > 0 && x !== u.sub))).slice(0, MAX_GROUP);
    if (!ids.length) throw new BadRequestException('Pick someone to add.');
    const valid = await this.prisma.user.findMany({ where: { id: { in: ids }, companyId: u.companyId, status: 'ACTIVE' }, select: { id: true } });
    const ok = valid.map((x) => x.id);
    const current = new Map(call.participants.map((p) => [p.userId, p]));
    const onCall = call.participants.filter((p) => p.state === 'JOINED' || p.state === 'RINGING').length;
    const fresh = ok.filter((x) => !['JOINED', 'RINGING'].includes(current.get(x)?.state || ''));
    if (onCall + fresh.length > MAX_GROUP) throw new BadRequestException(`A call can have up to ${MAX_GROUP} people.`);
    const busy = await this.busy(fresh, callId);
    const ring = fresh.filter((x) => !busy.has(x));
    for (const userId of ring) {
      const row = current.get(userId);
      if (row) await this.prisma.teamChatCallParticipant.update({ where: { id: row.id }, data: { state: 'RINGING', leftAt: null } });
      else await this.prisma.teamChatCallParticipant.create({ data: { callId, userId, state: 'RINGING' } });
    }
    const people = await this.names([u.sub]);
    const by = people.get(u.sub);
    const out = await this.callOut(callId);
    const conv = await this.prisma.teamChatConversation.findUnique({ where: { id: call.conversationId }, select: { isGroup: true, name: true } });
    // Ring only the new people; tell everyone else who was added.
    if (ring.length) this.gateway.sendTeamChat(ring, { kind: 'call', what: 'ring', call: out, byId: u.sub, byName: by?.name, byAvatar: by?.avatarUrl || null, added: true });
    const others = out.participants.map((p) => p.userId).filter((x) => !ring.includes(x));
    this.gateway.sendTeamChat(others, { kind: 'call', what: 'invited', call: out, userIds: ring, byId: u.sub });
    for (const userId of ring) {
      this.push.sendToUser(userId, {
        title: `${by?.name || 'Someone'}${conv?.isGroup ? ` · ${conv.name || 'Group'}` : ''}`,
        message: `${call.kind === 'VIDEO' ? '🎥' : '📞'} ${by?.name || 'Someone'} added you to a call`,
        type: 'TEAM_CHAT', linkUrl: `/chat?call=${callId}`,
        data: { callId: String(callId), callKind: call.kind, call: 'ring', icon: [by?.avatarUrl].find((x) => typeof x === 'string' && /^https?:\/\//.test(x!)) || '' },
      }).catch(() => undefined);
    }
    if (ring.length) setTimeout(() => this.inviteTimeout(callId, ring).catch((e) => this.log.warn(e?.message)), RING_MS);
    return { call: out, added: ring, busy: fresh.filter((x) => busy.has(x)), already: ok.filter((x) => !fresh.includes(x)) };
  }

  private async inviteTimeout(callId: number, userIds: number[]) {
    const n = await this.prisma.teamChatCallParticipant.updateMany({ where: { callId, userId: { in: userIds }, state: 'RINGING' }, data: { state: 'MISSED', leftAt: new Date() } });
    if (n.count) await this.emit(callId, 'ring-ended');
  }

  /** Group calls: anyone in the group may join late, even if they missed or declined the ring. */
  private async ensureMember(u: ChatUser, callId: number) {
    const call = await this.prisma.teamChatCall.findFirst({ where: { id: callId, companyId: u.companyId }, include: { conversation: { include: { members: true } }, participants: true } });
    if (!call || !call.conversation.isGroup) return;
    if (!call.conversation.members.some((m) => m.userId === u.sub && !m.leftAt)) return;
    if (call.participants.some((p) => p.userId === u.sub)) return;
    if (call.participants.filter((p) => p.state === 'JOINED').length >= MAX_GROUP) throw new BadRequestException(`This call is full (${MAX_GROUP} people).`);
    await this.prisma.teamChatCallParticipant.create({ data: { callId, userId: u.sub, state: 'RINGING' } });
  }

  private async mine(u: ChatUser, callId: number) {
    const call = await this.prisma.teamChatCall.findFirst({ where: { id: callId, companyId: u.companyId }, include: { participants: true } });
    if (!call) throw new NotFoundException('Call not found');
    const me = call.participants.find((p) => p.userId === u.sub);
    if (!me) throw new ForbiddenException('This call is not for you.');
    return { call, me };
  }

  async accept(u: ChatUser, callId: number) {
    await this.ensureMember(u, callId);
    const { call, me } = await this.mine(u, callId);
    if (!LIVE.includes(call.status)) throw new BadRequestException('This call has ended.');
    if ((await this.busy([u.sub], callId)).size) throw new ConflictException('You are already in another call.');
    await this.prisma.teamChatCallParticipant.update({ where: { id: me.id }, data: { state: 'JOINED', joinedAt: me.joinedAt || new Date(), leftAt: null } });
    // Only someone other than the caller answering makes it ONGOING (the caller rejoining from another window does not).
    if (call.status === 'RINGING' && u.sub !== call.startedById) {
      await this.prisma.teamChatCall.update({ where: { id: callId }, data: { status: 'ONGOING', answeredAt: new Date() } });
      const isGroup = (await this.prisma.teamChatConversation.findUnique({ where: { id: call.conversationId }, select: { isGroup: true } }))?.isGroup;
      if (!isGroup) { clearTimeout(this.timers.get(callId)); this.timers.delete(callId); }
      await this.syncMessage(callId);
    }
    const name = (await this.names([u.sub])).get(u.sub)?.name || 'Me';
    const out = await this.emit(callId, 'accepted', { userId: u.sub });
    return { call: out, token: await this.token(call.roomName, u.sub, name), url: this.publicUrl() };
  }

  async decline(u: ChatUser, callId: number) {
    const { call, me } = await this.mine(u, callId);
    if (!LIVE.includes(call.status) || me.state !== 'RINGING') return this.callOut(callId);
    await this.prisma.teamChatCallParticipant.update({ where: { id: me.id }, data: { state: 'DECLINED', leftAt: new Date() } });
    const ringing = await this.prisma.teamChatCallParticipant.count({ where: { callId, state: { in: ['RINGING', 'JOINED'] }, userId: { not: call.startedById } } });
    if (call.status === 'RINGING' && !ringing) return this.finish(callId, 'DECLINED');
    // A group call someone already answered keeps going.
    return this.emit(callId, 'declined', { userId: u.sub });
  }

  /** Hang up. In a 1:1 call one person leaving ends it; a group call ends when the last two become one. */
  async leave(u: ChatUser, callId: number) {
    const { call, me } = await this.mine(u, callId);
    if (!LIVE.includes(call.status)) return this.callOut(callId);
    await this.prisma.teamChatCallParticipant.update({ where: { id: me.id }, data: { state: 'LEFT', leftAt: new Date() } });
    if (call.status === 'RINGING' && u.sub === call.startedById) return this.finish(callId, 'CANCELLED');
    const left = await this.prisma.teamChatCallParticipant.count({ where: { callId, state: 'JOINED' } });
    const group = (await this.prisma.teamChatConversation.findUnique({ where: { id: call.conversationId }, select: { isGroup: true } }))?.isGroup;
    // 1:1: one person hanging up ends it. Group: it ends when the last person leaves.
    if (group ? left === 0 : left <= 1) return this.finish(callId, call.status === 'RINGING' ? 'CANCELLED' : 'ENDED');
    return this.emit(callId, 'left', { userId: u.sub });
  }

  private async timeout(callId: number) {
    this.timers.delete(callId);
    const call = await this.prisma.teamChatCall.findUnique({ where: { id: callId } });
    if (call?.status === 'RINGING') await this.finish(callId, 'MISSED');
    else if (call?.status === 'ONGOING') {
      // Group call going on: people who never picked up stop ringing; they can still Join from the chat.
      const n = await this.prisma.teamChatCallParticipant.updateMany({ where: { callId, state: 'RINGING' }, data: { state: 'MISSED', leftAt: new Date() } });
      if (n.count) await this.emit(callId, 'ring-ended');
    }
  }

  private async finish(callId: number, status: 'ENDED' | 'MISSED' | 'DECLINED' | 'CANCELLED') {
    clearTimeout(this.timers.get(callId)); this.timers.delete(callId);
    const call = await this.prisma.teamChatCall.findUnique({ where: { id: callId } });
    if (!call || !LIVE.includes(call.status)) return this.callOut(callId);
    const now = new Date();
    const durationSec = call.answeredAt ? Math.max(0, Math.round((+now - +call.answeredAt) / 1000)) : 0;
    await this.prisma.teamChatCall.update({ where: { id: callId }, data: { status, endedAt: now, durationSec } });
    await this.prisma.teamChatCallParticipant.updateMany({ where: { callId, state: 'RINGING' }, data: { state: status === 'DECLINED' ? 'DECLINED' : 'MISSED', leftAt: now } });
    await this.prisma.teamChatCallParticipant.updateMany({ where: { callId, state: 'JOINED' }, data: { state: 'LEFT', leftAt: now } });
    await this.syncMessage(callId);
    // Close the LiveKit room so nobody stays connected to an ended call.
    try { const { url, key, secret } = this.cfg(); await new RoomServiceClient(url.replace(/^ws/, 'http'), key, secret).deleteRoom(call.roomName); } catch { /* room may not exist yet */ }
    const out = await this.emit(callId, 'ended', { status });
    if (status === 'MISSED' || status === 'CANCELLED') {
      const by = (await this.names([call.startedById])).get(call.startedById)?.name || 'Someone';
      for (const p of out.participants.filter((x) => x.userId !== call.startedById && x.state === 'MISSED')) {
        this.push.sendToUser(p.userId, {
          title: by, message: call.kind === 'VIDEO' ? '🎥 Missed video call' : '📞 Missed call', type: 'TEAM_CHAT',
          linkUrl: `/chat?c=${call.conversationId}`, data: { conversationId: String(call.conversationId), callId: String(callId), call: 'missed' },
        }).catch(() => undefined);
      }
    }
    return out;
  }

  /** A call I'm ringing for or in, e.g. after a page reload or opening from the push. */
  async current(u: ChatUser) {
    const p = await this.prisma.teamChatCallParticipant.findFirst({
      where: { userId: u.sub, state: { in: ['RINGING', 'JOINED'] }, call: { companyId: u.companyId, status: { in: LIVE } } },
      orderBy: { id: 'desc' },
    });
    if (!p) return null;
    const c = await this.callOut(p.callId);
    const by = (await this.names([c.startedById])).get(c.startedById);
    return { call: c, byName: by?.name || 'Someone', byAvatar: by?.avatarUrl || null, myState: p.state };
  }

  /** Calls going on in my chats, for the "Join" banner (group calls). */
  async live(u: ChatUser) {
    const rows = await this.prisma.teamChatCall.findMany({
      where: { companyId: u.companyId, status: { in: LIVE }, conversation: { members: { some: { userId: u.sub, leftAt: null } } } },
      include: { participants: true },
    });
    return rows.map((r) => ({ id: r.id, conversationId: r.conversationId, kind: r.kind, status: r.status, startedById: r.startedById, answeredAt: r.answeredAt, joined: r.participants.filter((p) => p.state === 'JOINED').map((p) => p.userId) }));
  }

  /** My call history, newest first (Calls tab). */
  async history(u: ChatUser) {
    const rows = await this.prisma.teamChatCall.findMany({
      where: { companyId: u.companyId, participants: { some: { userId: u.sub } } },
      orderBy: { id: 'desc' }, take: 200, include: { participants: true, conversation: { select: { isGroup: true, name: true } } },
    });
    return this.historyOut(rows, u.sub);
  }

  /** Super Admin call log: who called whom, when, how long. No audio is stored. */
  async adminLog(u: ChatUser) {
    if (!isSuper(u)) throw new ForbiddenException('Only Super Admin can see the call log.');
    const rows = await this.prisma.teamChatCall.findMany({
      where: { companyId: u.companyId }, orderBy: { id: 'desc' }, take: 500,
      include: { participants: true, conversation: { select: { isGroup: true, name: true } } },
    });
    return this.historyOut(rows, null);
  }

  private async historyOut(rows: any[], me: number | null) {
    const people = await this.names([...new Set(rows.flatMap((r) => r.participants.map((p: any) => p.userId)))] as number[]);
    return rows.map((r) => ({
      id: r.id, conversationId: r.conversationId, kind: r.kind, status: r.status, createdAt: r.createdAt, answeredAt: r.answeredAt, endedAt: r.endedAt,
      durationSec: r.durationSec, startedById: r.startedById, startedBy: people.get(r.startedById)?.name || '',
      outgoing: me != null ? r.startedById === me : undefined,
      isGroup: r.conversation?.isGroup, groupName: r.conversation?.name || null,
      participants: r.participants.map((p: any) => ({ userId: p.userId, name: people.get(p.userId)?.name || '', avatarUrl: people.get(p.userId)?.avatarUrl || null, state: p.state })),
    }));
  }
}
