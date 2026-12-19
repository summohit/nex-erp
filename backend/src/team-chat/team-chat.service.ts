import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationsGateway } from '../notifications/notifications.gateway';
import { PushService } from '../notifications/push/push.service';
import { storeUploadedFile } from '../upload/store-uploaded-file';

/** 50 MB, decided 19 Dec 2026. */
export const TEAM_CHAT_MAX_BYTES = 50 * 1024 * 1024;
export const teamChatUpload = { limits: { fileSize: TEAM_CHAT_MAX_BYTES, files: 1 } };

export interface ChatUser { sub: number; companyId: number; role?: string }

const isSuper = (u: ChatUser) => ['SUPERADMIN', 'SUPER_ADMIN'].includes(String(u.role || '').toUpperCase());
const PAGE = 50;

/**
 * MIRA Chat (19 Dec 2026). Rules decided by Mohit:
 * - any ACTIVE employee can chat with any other, in the same company;
 * - anyone can create a group;
 * - Super Admin can read every chat and delete any message (official use);
 * - messages are kept forever; files up to 50 MB; calls come later.
 */
@Injectable()
export class TeamChatService {
  constructor(
    private prisma: PrismaService,
    private gateway: NotificationsGateway,
    private push: PushService,
  ) {}

  // ── people ──────────────────────────────────────────────────────────

  /** Active employees who can be added to a chat. */
  async people(companyId: number) {
    const rows = await this.prisma.employee.findMany({
      where: { companyId, isCompanyAccount: false, offboardingStatus: { not: 'SEPARATED' }, user: { status: 'ACTIVE' } },
      select: { userId: true, firstName: true, lastName: true, avatarUrl: true, designation: { select: { name: true } } },
      orderBy: { firstName: 'asc' },
    });
    return rows.map((e) => this.personOut(e));
  }

  private personOut(e: any) {
    return {
      userId: e.userId,
      name: `${e.firstName || ''} ${e.lastName || ''}`.trim(),
      designation: e.designation?.name || '',
      avatarUrl: e.avatarUrl || null,
      online: this.gateway.isOnline(e.userId),
    };
  }

  private async peopleById(userIds: number[]) {
    const rows = await this.prisma.employee.findMany({
      where: { userId: { in: [...new Set(userIds)] } },
      select: { userId: true, firstName: true, lastName: true, avatarUrl: true, designation: { select: { name: true } } },
    });
    const map = new Map<number, any>();
    for (const r of rows) map.set(r.userId, this.personOut(r));
    return map;
  }

  private async assertActive(companyId: number, userIds: number[]) {
    const ok = await this.prisma.employee.count({
      where: { companyId, userId: { in: userIds }, isCompanyAccount: false, offboardingStatus: { not: 'SEPARATED' }, user: { status: 'ACTIVE' } },
    });
    if (ok !== new Set(userIds).size) throw new BadRequestException('Only active employees can be added to a chat.');
  }

  // ── access ──────────────────────────────────────────────────────────

  private async conv(u: ChatUser, id: number) {
    const c = await this.prisma.teamChatConversation.findFirst({ where: { id, companyId: u.companyId }, include: { members: true } });
    if (!c) throw new NotFoundException('Chat not found');
    const me = c.members.find((m) => m.userId === u.sub && !m.leftAt) || null;
    if (!me && !isSuper(u)) throw new ForbiddenException('You are not in this chat');
    return { c, me };
  }

  private async member(u: ChatUser, id: number) {
    const r = await this.conv(u, id);
    if (!r.me) throw new ForbiddenException('Only members can do this. Super Admin can read and delete.');
    return r as { c: typeof r.c; me: NonNullable<typeof r.me> };
  }

  private activeIds(c: { members: { userId: number; leftAt: Date | null }[] }) {
    return c.members.filter((m) => !m.leftAt).map((m) => m.userId);
  }

  // ── conversations ───────────────────────────────────────────────────

  /** My chats, newest first. Super Admin with all=true sees every chat in the company. */
  async list(u: ChatUser, all = false) {
    const where: any = { companyId: u.companyId };
    if (!(all && isSuper(u))) where.members = { some: { userId: u.sub, leftAt: null } };
    const convs = await this.prisma.teamChatConversation.findMany({
      where, orderBy: { lastMessageAt: 'desc' }, take: 300,
      include: { members: true, messages: { orderBy: { id: 'desc' }, take: 1 } },
    });
    const people = await this.peopleById(convs.flatMap((c) => c.members.map((m) => m.userId)));
    const out: any[] = [];
    for (const c of convs) {
      const me = c.members.find((m) => m.userId === u.sub && !m.leftAt);
      const unread = me
        ? await this.prisma.teamChatMessage.count({
            where: { conversationId: c.id, id: { gt: me.lastReadMessageId ?? 0 }, senderId: { not: u.sub }, deletedAt: null },
          })
        : 0;
      out.push(this.convOut(c, me, people, unread));
    }
    return out;
  }

  private convOut(c: any, me: any, people: Map<number, any>, unread: number) {
    const last = c.messages?.[0];
    return {
      id: c.id,
      isGroup: c.isGroup,
      name: c.name,
      avatarUrl: c.avatarUrl,
      createdById: c.createdById,
      lastMessageAt: c.lastMessageAt,
      member: !!me,
      pinned: !!me?.pinned,
      muted: !!me?.muted,
      unread,
      members: c.members.filter((m: any) => !m.leftAt).map((m: any) => ({
        ...(people.get(m.userId) || { userId: m.userId, name: 'Former employee', designation: '', avatarUrl: null, online: false }),
        role: m.role,
        lastReadMessageId: m.lastReadMessageId,
      })),
      lastMessage: last ? this.previewOf(last) : null,
    };
  }

  private previewOf(m: any) {
    return { id: m.id, senderId: m.senderId, at: m.createdAt, text: m.deletedAt ? null : m.text, attachmentName: m.deletedAt ? null : m.attachmentName, deleted: !!m.deletedAt };
  }

  async getOne(u: ChatUser, id: number) {
    const { c, me } = await this.conv(u, id);
    const full = await this.prisma.teamChatConversation.findUnique({ where: { id }, include: { members: true, messages: { orderBy: { id: 'desc' }, take: 1 } } });
    const people = await this.peopleById(c.members.map((m) => m.userId));
    const unread = me
      ? await this.prisma.teamChatMessage.count({ where: { conversationId: id, id: { gt: me.lastReadMessageId ?? 0 }, senderId: { not: u.sub }, deletedAt: null } })
      : 0;
    return this.convOut(full, me, people, unread);
  }

  /** A 1:1 chat is reused if it exists; a group needs a name. */
  async create(u: ChatUser, body: { userIds?: number[]; name?: string; isGroup?: boolean }) {
    const others = [...new Set((body.userIds || []).map(Number).filter((id) => id && id !== u.sub))];
    if (!others.length) throw new BadRequestException('Pick at least one person.');
    const isGroup = !!body.isGroup || others.length > 1;
    const name = (body.name || '').trim();
    if (isGroup && !name) throw new BadRequestException('Enter a group name.');
    await this.assertActive(u.companyId, [u.sub, ...others]);

    if (!isGroup) {
      const existing = await this.prisma.teamChatConversation.findFirst({
        where: {
          companyId: u.companyId, isGroup: false,
          AND: [{ members: { some: { userId: u.sub } } }, { members: { some: { userId: others[0] } } }],
        },
      });
      if (existing) {
        await this.prisma.teamChatMember.updateMany({ where: { conversationId: existing.id, userId: u.sub }, data: { leftAt: null } });
        return this.getOne(u, existing.id);
      }
    }

    const c = await this.prisma.teamChatConversation.create({
      data: {
        companyId: u.companyId, isGroup, name: isGroup ? name.slice(0, 120) : null, createdById: u.sub,
        members: { create: [{ userId: u.sub, role: 'OWNER' }, ...others.map((id) => ({ userId: id }))] },
      },
    });
    this.gateway.sendTeamChat([u.sub, ...others], { kind: 'conversation', conversationId: c.id });
    return this.getOne(u, c.id);
  }

  async update(u: ChatUser, id: number, body: { name?: string; avatarUrl?: string }) {
    const { c } = await this.member(u, id);
    if (!c.isGroup) throw new BadRequestException('Only groups can be renamed.');
    const data: any = {};
    if (body.name !== undefined) {
      const n = String(body.name).trim();
      if (!n) throw new BadRequestException('Enter a group name.');
      data.name = n.slice(0, 120);
    }
    if (body.avatarUrl !== undefined) data.avatarUrl = body.avatarUrl || null;
    await this.prisma.teamChatConversation.update({ where: { id }, data });
    this.gateway.sendTeamChat(this.activeIds(c), { kind: 'conversation', conversationId: id });
    return this.getOne(u, id);
  }

  async addMembers(u: ChatUser, id: number, userIds: number[]) {
    const { c } = await this.member(u, id);
    if (!c.isGroup) throw new BadRequestException('Start a group to add more people.');
    const ids = [...new Set((userIds || []).map(Number).filter(Boolean))];
    if (!ids.length) throw new BadRequestException('Pick at least one person.');
    await this.assertActive(u.companyId, ids);
    for (const userId of ids) {
      await this.prisma.teamChatMember.upsert({
        where: { conversationId_userId: { conversationId: id, userId } },
        create: { conversationId: id, userId },
        update: { leftAt: null, joinedAt: new Date() },
      });
    }
    this.gateway.sendTeamChat([...this.activeIds(c), ...ids], { kind: 'conversation', conversationId: id });
    return this.getOne(u, id);
  }

  async leave(u: ChatUser, id: number) {
    const { c } = await this.member(u, id);
    if (!c.isGroup) throw new BadRequestException('You can only leave a group.');
    await this.prisma.teamChatMember.update({ where: { conversationId_userId: { conversationId: id, userId: u.sub } }, data: { leftAt: new Date(), pinned: false } });
    this.gateway.sendTeamChat(this.activeIds(c), { kind: 'conversation', conversationId: id });
    return { ok: true };
  }

  /** My own settings for a chat: pin and mute. */
  async settings(u: ChatUser, id: number, body: { pinned?: boolean; muted?: boolean }) {
    await this.member(u, id);
    const data: any = {};
    if (body.pinned !== undefined) data.pinned = !!body.pinned;
    if (body.muted !== undefined) data.muted = !!body.muted;
    await this.prisma.teamChatMember.update({ where: { conversationId_userId: { conversationId: id, userId: u.sub } }, data });
    return this.getOne(u, id);
  }

  // ── messages ────────────────────────────────────────────────────────

  async messages(u: ChatUser, id: number, before?: number) {
    await this.conv(u, id);
    const rows = await this.prisma.teamChatMessage.findMany({
      where: { conversationId: id, ...(before ? { id: { lt: before } } : {}) },
      orderBy: { id: 'desc' }, take: PAGE + 1, include: { reactions: true },
    });
    const hasMore = rows.length > PAGE;
    const page = rows.slice(0, PAGE).reverse();
    const replyIds = page.map((m) => m.replyToId).filter((x): x is number => !!x);
    const replies = replyIds.length ? await this.prisma.teamChatMessage.findMany({ where: { id: { in: replyIds } } }) : [];
    const people = await this.peopleById([...page.map((m) => m.senderId), ...replies.map((r) => r.senderId)]);
    return { hasMore, messages: page.map((m) => this.msgOut(m, u, replies, people)) };
  }

  private msgOut(m: any, u: ChatUser, replies: any[], people: Map<number, any>) {
    const deleted = !!m.deletedAt;
    const reactions = new Map<string, { emoji: string; count: number; mine: boolean }>();
    for (const r of m.reactions || []) {
      const x = reactions.get(r.emoji) || { emoji: r.emoji, count: 0, mine: false };
      x.count++; if (r.userId === u.sub) x.mine = true;
      reactions.set(r.emoji, x);
    }
    const rep = m.replyToId ? replies.find((r) => r.id === m.replyToId) : null;
    return {
      id: m.id, conversationId: m.conversationId, senderId: m.senderId, at: m.createdAt,
      text: deleted ? null : m.text,
      attachment: !deleted && m.attachmentUrl ? { url: m.attachmentUrl, name: m.attachmentName, size: m.attachmentSize, type: m.attachmentType } : null,
      replyTo: rep ? { id: rep.id, name: people.get(rep.senderId)?.name || '', text: rep.deletedAt ? 'Message deleted' : (rep.text || rep.attachmentName || '').slice(0, 120) } : null,
      reactions: deleted ? [] : [...reactions.values()],
      editedAt: m.editedAt,
      deletedBy: deleted ? (m.deletedByRole === 'SUPER_ADMIN' ? 'SUPER_ADMIN' : 'SENDER') : null,
    };
  }

  private async one(u: ChatUser, id: number) {
    const m = await this.prisma.teamChatMessage.findUnique({ where: { id }, include: { reactions: true } });
    if (!m) throw new NotFoundException('Message not found');
    const replies = m.replyToId ? await this.prisma.teamChatMessage.findMany({ where: { id: m.replyToId } }) : [];
    const people = await this.peopleById([m.senderId, ...replies.map((r) => r.senderId)]);
    return this.msgOut(m, u, replies, people);
  }

  async send(u: ChatUser, id: number, body: { text?: string; replyToId?: number }, file?: Express.Multer.File, req?: any) {
    const { c } = await this.member(u, id);
    const text = (body.text || '').trim();
    if (!text && !file) throw new BadRequestException('Type a message or attach a file.');
    if (text.length > 10000) throw new BadRequestException('That message is too long.');
    if (file && file.size > TEAM_CHAT_MAX_BYTES) throw new BadRequestException('Files can be up to 50 MB.');
    let replyToId: number | null = null;
    if (body.replyToId) {
      const r = await this.prisma.teamChatMessage.findFirst({ where: { id: Number(body.replyToId), conversationId: id } });
      replyToId = r?.id ?? null;
    }
    const stored = file ? await storeUploadedFile(file, 'team-chat', req, { private: true }) : null;
    const m = await this.prisma.teamChatMessage.create({
      data: {
        conversationId: id, senderId: u.sub, text: text || null, replyToId,
        ...(file && stored ? { attachmentUrl: stored.url, attachmentName: file.originalname.slice(0, 200), attachmentSize: file.size, attachmentType: file.mimetype } : {}),
      },
    });
    await this.prisma.teamChatConversation.update({ where: { id }, data: { lastMessageAt: m.createdAt } });
    await this.prisma.teamChatMember.update({ where: { conversationId_userId: { conversationId: id, userId: u.sub } }, data: { lastReadMessageId: m.id } });

    const members = this.activeIds(c);
    this.gateway.sendTeamChat(members, { kind: 'message', conversationId: id, messageId: m.id, senderId: u.sub });
    this.notify(u, c, m, text, file?.originalname).catch(() => { /* push is best effort */ });
    return this.one(u, m.id);
  }

  /** Push to members who aren't the sender and haven't muted the chat (a @mention gets through a mute). */
  private async notify(u: ChatUser, c: any, m: any, text: string, fileName?: string) {
    const people = await this.peopleById(c.members.map((x: any) => x.userId));
    const sender = people.get(u.sub)?.name || 'Someone';
    const body = text ? text.slice(0, 140) : `Sent a file: ${fileName}`;
    for (const mem of c.members) {
      if (mem.leftAt || mem.userId === u.sub) continue;
      const name = people.get(mem.userId)?.name || '';
      const mentioned = !!name && (text.includes(`@${name}`) || text.includes('@Everyone'));
      if (mem.muted && !mentioned) continue;
      await this.push.sendToUser(mem.userId, {
        title: c.isGroup ? `${sender} in ${c.name}` : sender,
        message: body,
        type: 'TEAM_CHAT',
        linkUrl: `/chat?c=${c.id}`,
        data: { conversationId: String(c.id), messageId: String(m.id) },
      });
    }
  }

  async edit(u: ChatUser, messageId: number, text: string) {
    const m = await this.prisma.teamChatMessage.findUnique({ where: { id: messageId } });
    if (!m) throw new NotFoundException('Message not found');
    const { c } = await this.member(u, m.conversationId);
    if (m.senderId !== u.sub) throw new ForbiddenException('You can only edit your own messages.');
    if (m.deletedAt) throw new BadRequestException('This message was deleted.');
    const t = (text || '').trim();
    if (!t) throw new BadRequestException('Type a message.');
    await this.prisma.teamChatMessage.update({ where: { id: messageId }, data: { text: t.slice(0, 10000), editedAt: new Date() } });
    this.gateway.sendTeamChat(this.activeIds(c), { kind: 'message-updated', conversationId: c.id, messageId });
    return this.one(u, messageId);
  }

  /** The sender, or a Super Admin, deletes a message for everyone. */
  async remove(u: ChatUser, messageId: number) {
    const m = await this.prisma.teamChatMessage.findUnique({ where: { id: messageId } });
    if (!m) throw new NotFoundException('Message not found');
    const { c } = await this.conv(u, m.conversationId);
    const own = m.senderId === u.sub;
    if (!own && !isSuper(u)) throw new ForbiddenException('Only the sender or a Super Admin can delete this.');
    await this.prisma.teamChatMessage.update({
      where: { id: messageId },
      data: { deletedAt: new Date(), deletedById: u.sub, deletedByRole: own ? 'SENDER' : 'SUPER_ADMIN' },
    });
    this.gateway.sendTeamChat(this.activeIds(c), { kind: 'message-updated', conversationId: c.id, messageId });
    return this.one(u, messageId);
  }

  async react(u: ChatUser, messageId: number, emoji: string) {
    const e = String(emoji || '').slice(0, 16);
    if (!e) throw new BadRequestException('Pick a reaction.');
    const m = await this.prisma.teamChatMessage.findUnique({ where: { id: messageId } });
    if (!m || m.deletedAt) throw new NotFoundException('Message not found');
    const { c } = await this.member(u, m.conversationId);
    const key = { messageId_userId_emoji: { messageId, userId: u.sub, emoji: e } };
    const had = await this.prisma.teamChatReaction.findUnique({ where: key });
    if (had) await this.prisma.teamChatReaction.delete({ where: key });
    else await this.prisma.teamChatReaction.create({ data: { messageId, userId: u.sub, emoji: e } });
    this.gateway.sendTeamChat(this.activeIds(c), { kind: 'message-updated', conversationId: c.id, messageId });
    return this.one(u, messageId);
  }

  async read(u: ChatUser, id: number, messageId: number) {
    const { c, me } = await this.member(u, id);
    if ((me.lastReadMessageId ?? 0) >= messageId) return { ok: true };
    await this.prisma.teamChatMember.update({ where: { id: me.id }, data: { lastReadMessageId: messageId } });
    this.gateway.sendTeamChat(this.activeIds(c), { kind: 'read', conversationId: id, userId: u.sub, messageId });
    return { ok: true };
  }

  async typing(u: ChatUser, id: number) {
    const { c } = await this.member(u, id);
    this.gateway.sendTeamChat(this.activeIds(c).filter((x) => x !== u.sub), { kind: 'typing', conversationId: id, userId: u.sub });
    return { ok: true };
  }

  /** For the header badge. */
  async unreadTotal(u: ChatUser) {
    const mine = await this.prisma.teamChatMember.findMany({ where: { userId: u.sub, leftAt: null, conversation: { companyId: u.companyId } } });
    let total = 0;
    for (const me of mine) {
      total += await this.prisma.teamChatMessage.count({
        where: { conversationId: me.conversationId, id: { gt: me.lastReadMessageId ?? 0 }, senderId: { not: u.sub }, deletedAt: null },
      });
    }
    return { unread: total };
  }
}
