import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { inCallMap } from './team-chat-oncall';
import { NotificationsGateway } from '../notifications/notifications.gateway';
import { PushService } from '../notifications/push/push.service';
import { storeUploadedFile } from '../upload/store-uploaded-file';
import { lookup } from 'dns/promises';
import { isIP } from 'net';
import { createHmac, timingSafeEqual } from 'crypto';
import { callLabel } from './team-chat-calls.service';

/** 50 MB, decided 19 Dec 2026. */
export const TEAM_CHAT_MAX_BYTES = 50 * 1024 * 1024;
export const teamChatUpload = { limits: { fileSize: TEAM_CHAT_MAX_BYTES, files: 1 } };

export interface ChatUser { sub: number; companyId: number; role?: string }

/** How a file reads in previews, pop-ups and pushes (21 Dec 2026). */
export function fileLabel(type?: string | null, name?: string | null) {
  const t = String(type || '');
  if (t.startsWith('audio/')) return '🎤 Voice message';
  if (t.startsWith('image/')) return '📷 Photo';
  if (t.startsWith('video/')) return '🎬 Video';
  return `📎 ${fixName(name) || 'File'}`;
}

const isSuper = (u: ChatUser) => ['SUPERADMIN', 'SUPER_ADMIN'].includes(String(u.role || '').toUpperCase());
const PAGE = 50;

/** Multer reads file names as latin1, so "12.33 PM" (narrow space) arrives as "12.33â€¯PM". Re-read as UTF-8. */
export function fixName(n?: string | null) {
  if (!n || !/[\u00c0-\u00ff]/.test(n)) return n ?? null;
  const u = Buffer.from(n, 'latin1').toString('utf8');
  return u.includes('\ufffd') ? n : u;
}

/**
 * MIRA Chat (19 Dec 2026). Rules decided by Mohit:
 * - any ACTIVE employee can chat with any other, in the same company;
 * - anyone can create a group;
 * - Super Admin can read every chat and delete any message (official use);
 * - messages are kept forever; files up to 50 MB; calls come later.
 */
@Injectable()
export class TeamChatService implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger(TeamChatService.name);
  private schedTimer?: NodeJS.Timeout;

  constructor(
    private prisma: PrismaService,
    private gateway: NotificationsGateway,
    private push: PushService,
  ) {}

  onModuleInit() {
    if (process.env.NODE_ENV !== 'test') {
      this.schedTimer = setInterval(() => {
        this.sweepScheduled().catch((e) => this.log.error(`Scheduled sweep error: ${e?.message}`));
      }, 15000);
    }
  }

  onModuleDestroy() {
    if (this.schedTimer) clearInterval(this.schedTimer);
  }

  // ── people ──────────────────────────────────────────────────────────

  /** Active employees who can be added to a chat. */
  async people(companyId: number) {
    await this.loadStatuses();
    const [rows, work, inCall] = await Promise.all([
      this.prisma.employee.findMany({
        where: { companyId, isCompanyAccount: false, offboardingStatus: { not: 'SEPARATED' }, user: { status: 'ACTIVE' } },
        select: { id: true, userId: true, firstName: true, lastName: true, avatarUrl: true, designation: { select: { name: true } } },
        orderBy: { firstName: 'asc' },
      }),
      this.loadWorkState(companyId),
      inCallMap(this.prisma, companyId).catch(() => ({} as Record<number, 'call' | 'meeting'>)),
    ]);
    return rows.map((e) => ({ ...this.personOut(e, work.get(e.id)), inCall: inCall[e.userId] || null }));
  }

  /** Today's live Attendance & approved Leave state per employee (IST) for auto-presence. */
  private async loadWorkState(companyId: number): Promise<Map<number, { workState: string; workLabel: string }>> {
    const map = new Map<number, { workState: string; workLabel: string }>();
    try {
      const ist = new Date(Date.now() + 330 * 60000);
      const y = ist.getUTCFullYear(), m = ist.getUTCMonth(), d = ist.getUTCDate();
      const dateOnly = new Date(Date.UTC(y, m, d));
      const dayStart = new Date(Date.UTC(y, m, d, 0, 0, 0) - 330 * 60000);
      const dayEnd = new Date(Date.UTC(y, m, d, 23, 59, 59, 999) - 330 * 60000);
      const [leaves, atts] = await Promise.all([
        this.prisma.leaveRequest.findMany({
          where: { status: 'APPROVED', deletedAt: null, startDate: { lte: dayEnd }, endDate: { gte: dayStart }, employee: { companyId } },
          select: { employeeId: true, isHalfDay: true, halfDayPeriod: true },
        }),
        this.prisma.attendance.findMany({
          where: { date: dateOnly, employee: { companyId } },
          select: { employeeId: true, clockIn: true, clockOut: true, isOnsite: true },
        }),
      ]);
      for (const a of atts) {
        if (a.clockIn && !a.clockOut) {
          map.set(a.employeeId, a.isOnsite ? { workState: 'ONSITE', workLabel: 'On-site' } : { workState: 'CLOCKED_IN', workLabel: 'Clocked in' });
        } else if (a.clockIn && a.clockOut) {
          map.set(a.employeeId, { workState: 'CLOCKED_OUT', workLabel: 'Clocked out' });
        }
      }
      for (const l of leaves) {
        if (!l.isHalfDay) {
          map.set(l.employeeId, { workState: 'ON_LEAVE', workLabel: 'On Leave' });
        } else if (!map.has(l.employeeId)) {
          map.set(l.employeeId, { workState: 'ON_LEAVE', workLabel: l.halfDayPeriod ? `On Leave (${l.halfDayPeriod})` : 'Half-day Leave' });
        }
      }
    } catch { /* non-fatal: fall back to online/offline */ }
    return map;
  }

  private personOut(e: any, work?: { workState: string; workLabel: string }) {
    return {
      userId: e.userId,
      name: `${e.firstName || ''} ${e.lastName || ''}`.trim(),
      designation: e.designation?.name || '',
      avatarUrl: e.avatarUrl || null,
      online: this.gateway.isOnline(e.userId),
      ...this.statusOf(e.userId),
      workState: work?.workState || null,
      workLabel: work?.workLabel || null,
    };
  }

  // ── status (Available, Busy, Do not disturb…) and status message ───────

  static readonly STATUSES = ['AUTO', 'AVAILABLE', 'BUSY', 'DND', 'BRB', 'AWAY', 'OFFLINE'];
  /** Kept in memory so every people list can show it without another query; loaded once from the table. */
  private statuses = new Map<number, { status: string; message: string | null; messageUntil: Date | null; settings?: any }>();
  private statusLoaded = false;
  private async loadStatuses() {
    if (this.statusLoaded) return;
    try {
      const rows = await (this.prisma as any).teamChatStatus.findMany();
      for (const r of rows) this.statuses.set(r.userId, { status: r.status, message: r.message, messageUntil: r.messageUntil, settings: r.settings || {} });
      this.statusLoaded = true;
    } catch { /* table not created yet: everyone is AUTO */ }
  }
  private statusOf(userId: number) {
    const s = this.statuses.get(userId);
    const live = !!s?.message && (!s.messageUntil || s.messageUntil > new Date());
    return { status: s?.status || 'AUTO', statusMessage: live ? s!.message : null, statusUntil: live ? s!.messageUntil : null };
  }
  async myStatus(u: ChatUser) { await this.loadStatuses(); return this.statusOf(u.sub); }
  async setStatus(u: ChatUser, body: { status?: string; message?: string | null; clearAfter?: string }) {
    await this.loadStatuses();
    const cur = this.statuses.get(u.sub) || { status: 'AUTO', message: null, messageUntil: null };
    const next: any = { ...cur };
    if (body.status !== undefined) {
      const st = String(body.status).toUpperCase();
      if (!TeamChatService.STATUSES.includes(st)) throw new BadRequestException('Unknown status');
      next.status = st;
    }
    if (body.message !== undefined) {
      const msg = (body.message || '').trim().slice(0, 280);
      next.message = msg || null;
      next.messageUntil = msg ? this.until(body.clearAfter) : null;
    }
    await (this.prisma as any).teamChatStatus.upsert({
      where: { userId: u.sub },
      create: { userId: u.sub, companyId: u.companyId, status: next.status, message: next.message, messageUntil: next.messageUntil },
      update: { status: next.status, message: next.message, messageUntil: next.messageUntil },
    });
    this.statuses.set(u.sub, next);
    const out = this.statusOf(u.sub);
    this.gateway.sendTeamChatCompany(u.companyId, { kind: 'status', userId: u.sub, ...out });
    return out;
  }
  /** Read receipts are on unless the person switched them off. */
  private receiptsOn(userId: number) { return this.statuses.get(userId)?.settings?.readReceipts !== false; }

  async mySettings(u: ChatUser) { await this.loadStatuses(); return this.statuses.get(u.sub)?.settings || {}; }
  /** Saves the person's chat settings. Only known keys with the right type are kept. */
  async saveSettings(u: ChatUser, body: any) {
    await this.loadStatuses();
    const allowed: Record<string, 'b' | string[]> = {
      dateFormat: ['dmy', 'mdy'], timeFormat: ['24', '12'], enterToSend: 'b',
      theme: ['light', 'dark', 'system'], railLabels: 'b',
      previews: 'b', showTimes: 'b', showFilters: 'b', density: ['comfy', 'compact'], readReceipts: 'b',
      muteAll: 'b', sound: 'b', soundName: ['ding', 'chime', 'pop'], soundWhenBusy: 'b', desktop: 'b', notifyPreview: 'b',
      toastPosition: ['br', 'tr', 'bl', 'tl'], toastSeconds: ['5', '10', '20', '0'],
      notifyMessages: ['banner', 'activity', 'off'], notifyMentions: ['banner', 'activity', 'off'], notifyReactions: ['banner', 'activity', 'off'],
      autoAway: ['0', '5', '10', '15'],
    };
    const cur = this.statuses.get(u.sub) || { status: 'AUTO', message: null, messageUntil: null, settings: {} };
    const settings = { ...(cur.settings || {}) };
    for (const [k, v] of Object.entries(body || {})) {
      const rule = allowed[k]; if (!rule) continue;
      if (rule === 'b') { if (typeof v === 'boolean') settings[k] = v; }
      else if (rule.includes(String(v))) settings[k] = String(v);
    }
    const receiptsChanged = (cur.settings?.readReceipts !== false) !== (settings.readReceipts !== false);
    await (this.prisma as any).teamChatStatus.upsert({
      where: { userId: u.sub },
      create: { userId: u.sub, companyId: u.companyId, status: cur.status, message: cur.message, messageUntil: cur.messageUntil, settings },
      update: { settings },
    });
    this.statuses.set(u.sub, { ...cur, settings });
    // Others' chats show/hide this person's "Seen" after a refresh of their list.
    if (receiptsChanged) this.gateway.sendTeamChatCompany(u.companyId, { kind: 'receipts', userId: u.sub });
    return settings;
  }

  /** Super Admin: chat usage across the company. */
  async adminStats(u: ChatUser) {
    if (!isSuper(u)) throw new ForbiddenException('Super Admin only');
    const week = new Date(Date.now() - 7 * 86400e3);
    const conv = { companyId: u.companyId };
    const [chats, groups, messages, week7, files, size, senders] = await Promise.all([
      this.prisma.teamChatConversation.count({ where: conv }),
      this.prisma.teamChatConversation.count({ where: { ...conv, isGroup: true } }),
      this.prisma.teamChatMessage.count({ where: { conversation: conv, kind: { not: 'SYSTEM' } } as any }),
      this.prisma.teamChatMessage.count({ where: { conversation: conv, kind: { not: 'SYSTEM' }, createdAt: { gte: week } } as any }),
      this.prisma.teamChatMessage.count({ where: { conversation: conv, attachmentUrl: { not: null }, deletedAt: null } }),
      this.prisma.teamChatMessage.aggregate({ where: { conversation: conv, attachmentUrl: { not: null }, deletedAt: null }, _sum: { attachmentSize: true } }),
      this.prisma.teamChatMessage.findMany({ where: { conversation: conv, createdAt: { gte: week }, kind: { not: 'SYSTEM' } } as any, distinct: ['senderId'], select: { senderId: true } }),
    ]);
    return { chats, groups, messages, messagesThisWeek: week7, files, storageBytes: size._sum.attachmentSize || 0, activePeopleThisWeek: senders.length };
  }

  private until(clearAfter?: string): Date | null {
    const now = new Date();
    switch (clearAfter) {
      case '1h': return new Date(now.getTime() + 3600e3);
      case '4h': return new Date(now.getTime() + 4 * 3600e3);
      case 'today': { const d = new Date(now); d.setHours(23, 59, 59, 999); return d; }
      case 'week': { const d = new Date(now); d.setDate(d.getDate() + ((7 - d.getDay()) % 7)); d.setHours(23, 59, 59, 999); return d; }
      default: return null;
    }
  }

  private async peopleById(userIds: number[]) {
    await this.loadStatuses();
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

  /**
   * Profile card in chat (19 Dec 2026). Everyone sees work details (name, role, department,
   * office, work email, manager). HR, Admin and Super Admin also see employee code, phone,
   * joining date and employment type; a person's own manager sees their phone too.
   */
  async profile(u: ChatUser, userId: number) {
    const e: any = await this.prisma.employee.findFirst({
      where: { companyId: u.companyId, userId, isCompanyAccount: false },
      include: {
        designation: { select: { name: true } }, department: { select: { name: true } }, branch: { select: { name: true } },
        user: { select: { email: true, status: true } },
        manager: { select: { userId: true, firstName: true, lastName: true, avatarUrl: true, designation: { select: { name: true } } } },
      },
    });
    if (!e) throw new NotFoundException('Person not found');
    const role = String(u.role || '').toUpperCase().replace(/[\s-]/g, '_');
    const elevated = isSuper(u) || ['ADMIN', 'HR', 'HR_ADMIN', 'HR_MANAGER'].includes(role);
    const isManager = e.manager?.userId === u.sub;
    const self = userId === u.sub;
    const out: any = {
      userId, name: `${e.firstName || ''} ${e.lastName || ''}`.trim(), avatarUrl: e.avatarUrl || null,
      designation: e.designation?.name || '', department: e.department?.name || '', office: e.branch?.name || '',
      email: e.user?.email || '', online: this.gateway.isOnline(userId), ...(await this.myStatus({ ...u, sub: userId } as ChatUser)),
      manager: e.manager ? { userId: e.manager.userId, name: `${e.manager.firstName || ''} ${e.manager.lastName || ''}`.trim(), avatarUrl: e.manager.avatarUrl || null, designation: e.manager.designation?.name || '' } : null,
      fullAccess: elevated || self,
    };
    if (elevated || self || isManager) out.phone = e.phone || '';
    if (elevated || self) {
      out.employeeCode = e.employeeCode || '';
      out.joiningDate = e.joiningDate || null;
      out.employmentType = e.employmentType || '';
    }
    return out;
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
      archived: !!me?.archived,
      markedUnread: !!me?.markedUnread,
      pinnedMessageId: c.pinnedMessageId ?? null,
      onlyOwnersSend: !!c.onlyOwnersSend,
      onlyOwnersAdd: !!c.onlyOwnersAdd,
      unread,
      members: c.members.filter((m: any) => !m.leftAt).map((m: any) => ({
        ...(people.get(m.userId) || { userId: m.userId, name: 'Former employee', designation: '', avatarUrl: null, online: false }),
        role: m.role,
        // Read receipts: hidden if either side turned them off (your own position is always kept).
        lastReadMessageId: m.userId === me?.userId || ((!me || this.receiptsOn(me.userId)) && this.receiptsOn(m.userId)) ? m.lastReadMessageId : null,
      })),
      lastMessage: last ? this.previewOf(last) : null,
    };
  }

  private previewOf(m: any) {
    return { id: m.id, senderId: m.senderId, at: m.createdAt, text: m.deletedAt ? null : (m.kind === 'CALL' ? callLabel(m.text) : m.text), attachmentName: m.deletedAt ? null : fixName(m.attachmentName), attachmentType: m.deletedAt ? null : m.attachmentType, deleted: !!m.deletedAt };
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
    if (isGroup) await this.system(u, c.id, `{me} created the group "${c.name}"`);
    return this.getOne(u, c.id);
  }

  async update(u: ChatUser, id: number, body: { name?: string; avatarUrl?: string; onlyOwnersSend?: boolean; onlyOwnersAdd?: boolean }) {
    const { c, me } = await this.member(u, id);
    if (!c.isGroup) throw new BadRequestException('Only groups can be renamed.');
    const data: any = {};
    if (body.name !== undefined) {
      const n = String(body.name).trim();
      if (!n) throw new BadRequestException('Enter a group name.');
      data.name = n.slice(0, 120);
    }
    if (body.avatarUrl !== undefined) data.avatarUrl = body.avatarUrl || null;
    // Group rules are the owners' call (Super Admin too).
    if (body.onlyOwnersSend !== undefined || body.onlyOwnersAdd !== undefined) {
      if (!(me.role === 'OWNER' || isSuper(u))) throw new ForbiddenException('Only a group owner can change group rules.');
      if (body.onlyOwnersSend !== undefined) data.onlyOwnersSend = !!body.onlyOwnersSend;
      if (body.onlyOwnersAdd !== undefined) data.onlyOwnersAdd = !!body.onlyOwnersAdd;
    }
    if (c.isGroup && (body.name !== undefined || body.avatarUrl !== undefined) && c.onlyOwnersAdd && me.role !== 'OWNER' && !isSuper(u)) {
      throw new ForbiddenException('Only group owners can change the group name or photo.');
    }
    await this.prisma.teamChatConversation.update({ where: { id }, data });
    this.gateway.sendTeamChat(this.activeIds(c), { kind: 'conversation', conversationId: id });
    if (data.name && data.name !== c.name) await this.system(u, id, `{me} renamed the group to "${data.name}"`);
    if (data.onlyOwnersSend !== undefined && data.onlyOwnersSend !== c.onlyOwnersSend) await this.system(u, id, data.onlyOwnersSend ? '{me} allowed only owners to send messages' : '{me} allowed everyone to send messages');
    if (data.onlyOwnersAdd !== undefined && data.onlyOwnersAdd !== c.onlyOwnersAdd) await this.system(u, id, data.onlyOwnersAdd ? '{me} allowed only owners to add people and edit the group' : '{me} allowed everyone to add people and edit the group');
    return this.getOne(u, id);
  }

  async addMembers(u: ChatUser, id: number, userIds: number[]) {
    const { c } = await this.member(u, id);
    if (!c.isGroup) throw new BadRequestException('Start a group to add more people.');
    const meRow = c.members.find((m) => m.userId === u.sub && !m.leftAt);
    if (c.onlyOwnersAdd && meRow?.role !== 'OWNER' && !isSuper(u)) throw new ForbiddenException('Only group owners can add people to this group.');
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
    const added = await this.peopleById(ids);
    await this.system(u, id, `{me} added ${ids.map((x) => added.get(x)?.name || 'someone').join(', ')}`);
    this.membership(u, c, ids.filter((x) => x !== u.sub), 'added').catch(() => {});
    return this.getOne(u, id);
  }

  async leave(u: ChatUser, id: number) {
    const { c } = await this.member(u, id);
    if (!c.isGroup) throw new BadRequestException('You can only leave a group.');
    const me = c.members.find((m) => m.userId === u.sub);
    await this.prisma.teamChatMember.update({ where: { conversationId_userId: { conversationId: id, userId: u.sub } }, data: { leftAt: new Date(), pinned: false, role: 'MEMBER' } });
    // An owner leaving hands the group to the longest-standing member, so it is never ownerless.
    const rest = c.members.filter((m) => !m.leftAt && m.userId !== u.sub);
    if (me?.role === 'OWNER' && rest.length && !rest.some((m) => m.role === 'OWNER')) {
      const next = [...rest].sort((a, b) => +a.joinedAt - +b.joinedAt)[0];
      await this.prisma.teamChatMember.update({ where: { id: next.id }, data: { role: 'OWNER' } });
    }
    this.gateway.sendTeamChat(this.activeIds(c), { kind: 'conversation', conversationId: id });
    await this.system(u, id, '{me} left the group');
    return { ok: true };
  }

  /** My own settings for a chat: pin and mute. */
  async settings(u: ChatUser, id: number, body: { pinned?: boolean; muted?: boolean; archived?: boolean; markedUnread?: boolean }) {
    await this.member(u, id);
    const data: any = {};
    if (body.pinned !== undefined) data.pinned = !!body.pinned;
    if (body.muted !== undefined) data.muted = !!body.muted;
    if (body.archived !== undefined) data.archived = !!body.archived;
    if (body.markedUnread !== undefined) data.markedUnread = !!body.markedUnread;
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
      attachment: !deleted && m.attachmentUrl ? { url: m.attachmentUrl, name: fixName(m.attachmentName), size: m.attachmentSize, type: m.attachmentType } : null,
      replyTo: rep ? {
        id: rep.id, name: people.get(rep.senderId)?.name || '',
        text: rep.deletedAt ? 'Message deleted' : (rep.text || fixName(rep.attachmentName) || '').slice(0, 120),
        attachment: !rep.deletedAt && rep.attachmentUrl ? { url: rep.attachmentUrl, name: fixName(rep.attachmentName), type: rep.attachmentType } : null,
      } : null,
      reactions: deleted ? [] : [...reactions.values()],
      editedAt: m.editedAt,
      kind: m.kind || 'TEXT',
      forwarded: !!m.forwarded,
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
    const { c, me } = await this.member(u, id);
    if (c.isGroup && c.onlyOwnersSend && me.role !== 'OWNER' && !isSuper(u)) throw new ForbiddenException('Only group owners can send messages in this group.');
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
        ...(file && stored ? { attachmentUrl: stored.url, attachmentName: (fixName(file.originalname) || 'file').slice(0, 200), attachmentSize: file.size, attachmentType: file.mimetype } : {}),
      },
    });
    await this.prisma.teamChatConversation.update({ where: { id }, data: { lastMessageAt: m.createdAt } });
    await this.prisma.teamChatMember.update({ where: { conversationId_userId: { conversationId: id, userId: u.sub } }, data: { lastReadMessageId: m.id, markedUnread: false } });
    // A new message brings an archived chat back into everyone's list (like Teams' hidden chats).
    await this.prisma.teamChatMember.updateMany({ where: { conversationId: id, archived: true }, data: { archived: false } });

    const members = this.activeIds(c);
    // Enough for a pop-up anywhere in MIRA (19 Dec 2026): who, where, what, and who muted / was mentioned.
    const people = await this.peopleById(members);
    const sender = people.get(u.sub);
    const isImg = !!file?.mimetype?.startsWith('image/');
    const preview = text ? text.slice(0, 200) : fileLabel(file?.mimetype, file?.originalname);
    void isImg;
    const live = c.members.filter((x: any) => !x.leftAt);
    const mentioned = live.filter((x: any) => { const n = people.get(x.userId)?.name; return text.includes('@Everyone') || (!!n && text.includes(`@${n}`)); }).map((x: any) => x.userId);
    this.gateway.sendTeamChat(members, {
      kind: 'message', conversationId: id, messageId: m.id, senderId: u.sub,
      senderName: sender?.name || 'Someone', senderAvatar: sender?.avatarUrl || null,
      isGroup: c.isGroup, groupName: c.isGroup ? c.name || null : null, preview,
      mutedFor: live.filter((x: any) => x.muted).map((x: any) => x.userId), mentioned,
    });
    this.notify(u, c, m, text, preview, sender?.avatarUrl || null).catch(() => { /* push is best effort */ });
    return this.one(u, m.id);
  }

  /** Push to members who aren't the sender and haven't muted the chat (a @mention gets through a mute). */
  private async notify(u: ChatUser, c: any, m: any, text: string, preview: string, senderAvatar: string | null) {
    const people = await this.peopleById(c.members.map((x: any) => x.userId));
    const sender = people.get(u.sub)?.name || 'Someone';
    const body = preview.slice(0, 140);
    for (const mem of c.members) {
      if (mem.leftAt || mem.userId === u.sub) continue;
      const name = people.get(mem.userId)?.name || '';
      const mentioned = !!name && (text.includes(`@${name}`) || text.includes('@Everyone'));
      if (mem.muted && !mentioned) continue;
      // Chat Settings: "Mute all" and Do not disturb stop pushes too; "Chat messages: Off" lets only @mentions through.
      const pref = this.statuses.get(mem.userId);
      if (pref?.settings?.muteAll || pref?.status === 'DND') continue;
      if (pref?.settings?.notifyMessages === 'off' && !mentioned) continue;
      await this.push.sendToUser(mem.userId, {
        title: c.isGroup ? `${sender} in ${c.name || 'a group'}` : sender,
        message: mentioned && c.isGroup ? `@ ${body}` : body,
        type: 'TEAM_CHAT',
        linkUrl: `/chat?c=${c.id}`,
        data: {
          conversationId: String(c.id), messageId: String(m.id), isGroup: c.isGroup ? '1' : '0',
          // Group photo for groups, the sender's photo for 1:1 (only public web addresses).
          icon: [c.isGroup ? c.avatarUrl : senderAvatar].find((x) => typeof x === 'string' && /^https?:\/\//.test(x)) || '',
          // Lets the notification's Reply / Mark as read buttons act without a login (valid 3 days, this chat only).
          actionToken: this.actionToken(mem.userId, u.companyId, c.id),
        },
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
    // Tell the author someone reacted (not for removing a reaction, and not for reacting to yourself).
    if (!had && m.senderId !== u.sub && this.activeIds(c).includes(m.senderId)) {
      const who = (await this.peopleById([u.sub])).get(u.sub)?.name || 'Someone';
      const what = m.attachmentType?.startsWith('image/') ? 'your photo' : m.attachmentUrl ? 'your file' : 'your message';
      this.gateway.sendTeamChat([m.senderId], { kind: 'reaction', conversationId: c.id, messageId, userId: u.sub, emoji: e, name: who, what });
      const mine = c.members.find((x) => x.userId === m.senderId);
      if (!mine?.muted) {
        this.push.sendToUser(m.senderId, {
          title: `${who} reacted ${e}`, message: `to ${what}${m.text ? ': ' + m.text.slice(0, 80) : ''}`,
          type: 'TEAM_CHAT', linkUrl: `/chat?c=${c.id}&m=${messageId}`, data: { conversationId: String(c.id), messageId: String(messageId) },
        }).catch(() => {});
      }
    }
    return this.one(u, messageId);
  }

  async read(u: ChatUser, id: number, messageId: number) {
    const { c, me } = await this.member(u, id);
    if (me.markedUnread) await this.prisma.teamChatMember.update({ where: { id: me.id }, data: { markedUnread: false } });
    if ((me.lastReadMessageId ?? 0) >= messageId) return { ok: true };
    await this.prisma.teamChatMember.update({ where: { id: me.id }, data: { lastReadMessageId: messageId } });
    await this.loadStatuses();
    const to = this.receiptsOn(u.sub) ? this.activeIds(c).filter((x) => x === u.sub || this.receiptsOn(x)) : [u.sub];
    this.gateway.sendTeamChat(to, { kind: 'read', conversationId: id, userId: u.sub, messageId });
    return { ok: true };
  }

  async typing(u: ChatUser, id: number) {
    const { c } = await this.member(u, id);
    this.gateway.sendTeamChat(this.activeIds(c).filter((x) => x !== u.sub), { kind: 'typing', conversationId: id, userId: u.sub });
    return { ok: true };
  }

  // ── groups ──────────────────────────────────────────────────────────

  private async ownerOrSuper(u: ChatUser, id: number) {
    const { c, me } = await this.conv(u, id);
    if (!c.isGroup) throw new BadRequestException('This works for groups only.');
    if (!(me?.role === 'OWNER' || isSuper(u))) throw new ForbiddenException('Only a group owner can do that.');
    return c;
  }

  /** Owner (or Super Admin) removes someone from a group. */
  async removeMember(u: ChatUser, id: number, userId: number) {
    const c = await this.ownerOrSuper(u, id);
    if (userId === u.sub) return this.leave(u, id);
    const m = c.members.find((x) => x.userId === userId && !x.leftAt);
    if (!m) throw new NotFoundException('That person is not in this group.');
    await this.prisma.teamChatMember.update({ where: { id: m.id }, data: { leftAt: new Date(), pinned: false, role: 'MEMBER' } });
    this.gateway.sendTeamChat([...this.activeIds(c)], { kind: 'conversation', conversationId: id });
    const who = (await this.peopleById([userId])).get(userId)?.name || 'someone';
    await this.system(u, id, `{me} removed ${who}`);
    this.membership(u, c, [userId], 'removed').catch(() => {});
    return this.getOne(u, id);
  }

  /** Owner makes another member an owner too, or takes it away. */
  async setRole(u: ChatUser, id: number, userId: number, role: string) {
    const c = await this.ownerOrSuper(u, id);
    const r = role === 'OWNER' ? 'OWNER' : 'MEMBER';
    const m = c.members.find((x) => x.userId === userId && !x.leftAt);
    if (!m) throw new NotFoundException('That person is not in this group.');
    if (r === 'MEMBER' && c.members.filter((x) => !x.leftAt && x.role === 'OWNER' && x.userId !== userId).length === 0) {
      throw new BadRequestException('A group needs at least one owner.');
    }
    await this.prisma.teamChatMember.update({ where: { id: m.id }, data: { role: r } });
    this.gateway.sendTeamChat(this.activeIds(c), { kind: 'conversation', conversationId: id });
    const who = (await this.peopleById([userId])).get(userId)?.name || 'someone';
    await this.system(u, id, r === 'OWNER' ? `{me} made ${who} an owner` : `{me} removed ${who} as owner`);
    if (userId !== u.sub) this.membership(u, c, [userId], r === 'OWNER' ? 'owner' : 'not-owner').catch(() => {});
    return this.getOne(u, id);
  }

  /**
   * Owner (or Super Admin) deletes a group for everyone. History is kept forever (decided 19 Dec),
   * so everyone is taken out of it and it disappears from their lists; Super Admin can still read it in "All chats".
   */
  async deleteGroup(u: ChatUser, id: number) {
    const c = await this.ownerOrSuper(u, id);
    const members = this.activeIds(c);
    await this.system(u, id, '{me} deleted this group');
    await this.prisma.teamChatMember.updateMany({ where: { conversationId: id, leftAt: null }, data: { leftAt: new Date(), pinned: false } });
    this.gateway.sendTeamChat(members, { kind: 'conversation', conversationId: id, deleted: true });
    return { ok: true };
  }

  /** Any member can change the group photo. */
  async setPhoto(u: ChatUser, id: number, file: Express.Multer.File | undefined, req: any) {
    const { c } = await this.member(u, id);
    if (!c.isGroup) throw new BadRequestException('Only groups have a photo.');
    if (!file) throw new BadRequestException('Pick a photo.');
    if (!String(file.mimetype || '').startsWith('image/')) throw new BadRequestException('Pick an image file.');
    if (file.size > 5 * 1024 * 1024) throw new BadRequestException('Group photos can be up to 5 MB.');
    const stored = await storeUploadedFile(file, 'team-chat', req, { private: true });
    await this.prisma.teamChatConversation.update({ where: { id }, data: { avatarUrl: stored.url } });
    this.gateway.sendTeamChat(this.activeIds(c), { kind: 'conversation', conversationId: id });
    await this.system(u, id, '{me} changed the group photo');
    return this.getOne(u, id);
  }

  /** A grey line in the chat, e.g. "Mohit added Bheem". {me} becomes the actor's name. */
  private async system(u: ChatUser, conversationId: number, text: string) {
    const name = (await this.peopleById([u.sub])).get(u.sub)?.name || 'Someone';
    const m = await this.prisma.teamChatMessage.create({ data: { conversationId, senderId: u.sub, kind: 'SYSTEM', text: text.replace('{me}', name).slice(0, 500) } });
    await this.prisma.teamChatConversation.update({ where: { id: conversationId }, data: { lastMessageAt: m.createdAt } });
    await this.prisma.teamChatMember.updateMany({ where: { conversationId, userId: u.sub }, data: { lastReadMessageId: m.id } });
    const c = await this.prisma.teamChatConversation.findUnique({ where: { id: conversationId }, include: { members: true } });
    if (c) this.gateway.sendTeamChat(this.activeIds(c), { kind: 'message', conversationId, messageId: m.id, senderId: u.sub, system: true });
  }

  // ── forward, search, activity, files ────────────────────────────────

  /** Copies a message (text and file) into other chats I'm in. */
  async forward(u: ChatUser, messageId: number, conversationIds: number[], req?: any) {
    const src = await this.prisma.teamChatMessage.findUnique({ where: { id: messageId } });
    if (!src || src.deletedAt || src.kind === 'SYSTEM') throw new NotFoundException('Message not found');
    await this.conv(u, src.conversationId);
    const ids = [...new Set((conversationIds || []).map(Number).filter(Boolean))].slice(0, 20);
    if (!ids.length) throw new BadRequestException('Pick at least one chat.');
    for (const id of ids) {
      const { c } = await this.member(u, id);
      const m = await this.prisma.teamChatMessage.create({
        data: {
          conversationId: id, senderId: u.sub, text: src.text, forwarded: true,
          attachmentUrl: src.attachmentUrl, attachmentName: src.attachmentName, attachmentSize: src.attachmentSize, attachmentType: src.attachmentType,
        },
      });
      await this.prisma.teamChatConversation.update({ where: { id }, data: { lastMessageAt: m.createdAt } });
      await this.prisma.teamChatMember.update({ where: { conversationId_userId: { conversationId: id, userId: u.sub } }, data: { lastReadMessageId: m.id } });
      this.gateway.sendTeamChat(this.activeIds(c), { kind: 'message', conversationId: id, messageId: m.id, senderId: u.sub });
      this.notify(u, c, m, src.text || '', src.text ? src.text.slice(0, 200) : fileLabel(src.attachmentType, src.attachmentName), null).catch(() => {});
    }
    return { ok: true, count: ids.length };
  }

  /** Messages in one chat that contain the words, newest first. */
  // ── membership alerts and notification buttons (21 Dec 2026) ─────────

  /** "Mohit added you to Sales Team" (also removed / made owner): live notice + push. */
  private async membership(u: ChatUser, c: any, userIds: number[], what: 'added' | 'removed' | 'owner' | 'not-owner') {
    if (!userIds.length) return;
    const me = (await this.peopleById([u.sub])).get(u.sub);
    const by = me?.name || 'Someone';
    const group = c.name || 'a group';
    const text = { added: `${by} added you to ${group}`, removed: `${by} removed you from ${group}`, owner: `${by} made you an owner of ${group}`, 'not-owner': `${by} removed you as an owner of ${group}` }[what];
    this.gateway.sendTeamChat(userIds, { kind: 'membership', what, conversationId: c.id, text, byId: u.sub, byName: by, byAvatar: me?.avatarUrl || null, groupName: c.name || null, groupAvatar: c.avatarUrl || null });
    await this.loadStatuses();
    for (const id of userIds) {
      const pref = this.statuses.get(id);
      if (pref?.settings?.muteAll || pref?.status === 'DND') continue;
      await this.push.sendToUser(id, {
        title: 'MIRA Chat', message: text, type: 'TEAM_CHAT',
        linkUrl: what === 'removed' ? '/chat' : `/chat?c=${c.id}`,
        data: { conversationId: String(c.id), kind: 'membership', icon: typeof c.avatarUrl === 'string' && /^https?:\/\//.test(c.avatarUrl) ? c.avatarUrl : '' },
      });
    }
  }

  private secret() { return process.env.JWT_SECRET || 'mira-chat'; }
  private actionToken(userId: number, companyId: number, conversationId: number) {
    const body = Buffer.from(JSON.stringify({ u: userId, co: companyId, c: conversationId, exp: Date.now() + 3 * 86400_000 })).toString('base64url');
    return `${body}.${createHmac('sha256', this.secret()).update(body).digest('base64url')}`;
  }
  private readToken(token: string) {
    const [body, sig] = String(token || '').split('.');
    if (!body || !sig) throw new ForbiddenException('This notification has expired. Open the chat instead.');
    const want = createHmac('sha256', this.secret()).update(body).digest();
    const got = Buffer.from(sig, 'base64url');
    if (got.length !== want.length || !timingSafeEqual(got, want)) throw new ForbiddenException('This notification has expired. Open the chat instead.');
    const t = JSON.parse(Buffer.from(body, 'base64url').toString());
    if (!t.exp || t.exp < Date.now()) throw new ForbiddenException('This notification has expired. Open the chat instead.');
    return { user: { sub: Number(t.u), companyId: Number(t.co) } as ChatUser, conversationId: Number(t.c) };
  }
  /** Reply typed into a desktop notification. */
  async pushReply(token: string, text: string) {
    const { user, conversationId } = this.readToken(token);
    await this.send(user, conversationId, { text });
    return { ok: true };
  }
  /** "Mark as read" on a desktop notification. */
  async pushRead(token: string) {
    const { user, conversationId } = this.readToken(token);
    const last = await this.prisma.teamChatMessage.findFirst({ where: { conversationId }, orderBy: { id: 'desc' }, select: { id: true } });
    if (last) await this.read(user, conversationId, last.id);
    return { ok: true };
  }

  // ── pinned message (21 Dec 2026) ─────────────────────────────────────

  async pinned(u: ChatUser, id: number) {
    const { c } = await this.conv(u, id);
    if (!c.pinnedMessageId) return null;
    const m = await this.prisma.teamChatMessage.findFirst({ where: { id: c.pinnedMessageId, conversationId: id, deletedAt: null } });
    if (!m) return null;
    const people = await this.peopleById([m.senderId]);
    return { id: m.id, senderId: m.senderId, name: people.get(m.senderId)?.name || '', at: m.createdAt, text: m.text, attachment: m.attachmentUrl ? { url: m.attachmentUrl, name: fixName(m.attachmentName), type: m.attachmentType } : null };
  }

  /** Pin (or with messageId null, unpin). In an announcement group only owners can pin. */
  async pin(u: ChatUser, id: number, messageId: number | null) {
    const { c, me } = await this.member(u, id);
    if (c.isGroup && c.onlyOwnersSend && me.role !== 'OWNER' && !isSuper(u)) throw new ForbiddenException('Only group owners can pin messages in this group.');
    if (messageId) {
      const m = await this.prisma.teamChatMessage.findFirst({ where: { id: messageId, conversationId: id, deletedAt: null, kind: 'TEXT' } });
      if (!m) throw new NotFoundException('Message not found');
    }
    await this.prisma.teamChatConversation.update({ where: { id }, data: { pinnedMessageId: messageId || null } });
    this.gateway.sendTeamChat(this.activeIds(c), { kind: 'pin', conversationId: id, messageId: messageId || null });
    await this.system(u, id, messageId ? '{me} pinned a message' : '{me} unpinned the message');
    return this.pinned(u, id);
  }

  // ── message info: who has seen it (21 Dec 2026) ──────────────────────

  async info(u: ChatUser, messageId: number) {
    const m = await this.prisma.teamChatMessage.findUnique({ where: { id: messageId } });
    if (!m) throw new NotFoundException('Message not found');
    const { c } = await this.conv(u, m.conversationId);
    if (m.senderId !== u.sub && !isSuper(u)) throw new ForbiddenException('Message info is for your own messages.');
    const live = c.members.filter((x) => !x.leftAt && x.userId !== m.senderId);
    const people = await this.peopleById(live.map((x) => x.userId));
    await this.loadStatuses();
    const mine = this.receiptsOn(u.sub);
    const seen: any[] = [], notSeen: any[] = [], hidden: any[] = [];
    for (const x of live) {
      const p = people.get(x.userId) || { userId: x.userId, name: 'Former employee', avatarUrl: null };
      const row = { userId: p.userId, name: p.name, avatarUrl: p.avatarUrl };
      if (!mine || !this.receiptsOn(x.userId)) hidden.push(row);
      else if ((x.lastReadMessageId ?? 0) >= m.id) seen.push(row);
      else notSeen.push(row);
    }
    return { messageId: m.id, sentAt: m.createdAt, seen, notSeen, hidden };
  }

  // ── search across all my chats (21 Dec 2026) ────────────────────────

  async searchAll(u: ChatUser, q: string) {
    const t = (q || '').trim();
    if (t.length < 2) return [];
    const ids = await this.myConvIds(u);
    if (!ids.length) return [];
    const rows = await this.prisma.teamChatMessage.findMany({
      where: { conversationId: { in: ids }, deletedAt: null, kind: 'TEXT', OR: [{ text: { contains: t, mode: 'insensitive' } }, { attachmentName: { contains: t, mode: 'insensitive' } }] },
      orderBy: { id: 'desc' }, take: 40,
    });
    const people = await this.peopleById(rows.map((r) => r.senderId));
    return rows.map((r) => ({ id: r.id, conversationId: r.conversationId, at: r.createdAt, senderId: r.senderId, name: people.get(r.senderId)?.name || '', text: r.text || fixName(r.attachmentName) || '', file: !r.text && !!r.attachmentName }));
  }

  // ── link previews (21 Dec 2026) ──────────────────────────────────────

  private previews = new Map<string, { at: number; data: any }>();

  /** Title, description and image of a public web page. Private and local addresses are refused. */
  async linkPreview(u: ChatUser, url: string) {
    let target: URL;
    try { target = new URL(String(url || '')); } catch { return null; }
    if (!/^https?:$/.test(target.protocol)) return null;
    const mira = await this.miraLinkPreview(u, target);
    if (mira) return mira;
    const key = target.toString();
    const hit = this.previews.get(key);
    if (hit && Date.now() - hit.at < 6 * 3600_000) return hit.data;
    let data: any = null;
    try {
      let cur = target;
      let res: Response | null = null;
      for (let hop = 0; hop < 4; hop++) {
        if (!(await this.publicHost(cur.hostname))) return null;
        res = await fetch(cur, { redirect: 'manual', signal: AbortSignal.timeout(5000), headers: { 'user-agent': 'MIRA-Chat-LinkPreview/1.0', accept: 'text/html' } });
        if (res.status >= 300 && res.status < 400 && res.headers.get('location')) { cur = new URL(res.headers.get('location')!, cur); continue; }
        break;
      }
      if (!res || !res.ok || !(res.headers.get('content-type') || '').includes('text/html')) return null;
      const reader = res.body?.getReader();
      let html = '';
      while (reader && html.length < 300_000) {
        const { done, value } = await reader.read();
        if (done) break;
        html += Buffer.from(value).toString('utf8');
        if (html.includes('</head>')) break;
      }
      reader?.cancel().catch(() => {});
      const meta = (name: string) => {
        const r = new RegExp(`<meta[^>]+(?:property|name)=["']${name}["'][^>]*>`, 'i').exec(html)?.[0];
        return r ? (/content=["']([^"']*)["']/i.exec(r)?.[1] || '') : '';
      };
      const dec = (x: string) => x.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').trim();
      const title = dec(meta('og:title') || /<title[^>]*>([^<]*)<\/title>/i.exec(html)?.[1] || '');
      if (!title) return null;
      let image = meta('og:image') || meta('twitter:image');
      if (image) { try { image = new URL(image, cur).toString(); if (!image.startsWith('https://')) image = ''; } catch { image = ''; } }
      data = { url: key, title: title.slice(0, 200), description: dec(meta('og:description') || meta('description')).slice(0, 300), image: image || null, site: dec(meta('og:site_name')) || cur.hostname.replace(/^www\./, '') };
    } catch { data = null; }
    this.previews.set(key, { at: Date.now(), data });
    if (this.previews.size > 2000) this.previews.delete(this.previews.keys().next().value!);
    return data;
  }

  private async miraLinkPreview(u: ChatUser, target: URL) {
    const allowedHosts = new Set(['localhost', '127.0.0.1']);
    for (const envUrl of [process.env.FRONTEND_URL, process.env.APP_URL, process.env.PUBLIC_URL]) {
      try { if (envUrl) allowedHosts.add(new URL(envUrl).hostname); } catch {}
    }
    if (!allowedHosts.has(target.hostname)) return null;
    const p = target.pathname.replace(/\/+$/, '') || '/';
    const url = target.toString();
    try {
      const projM = p.match(/^\/projects\/(\d+)$/);
      // 22 Dec 2026: a task link (/projects/:id?task=:issueId) — "Make a task" from a chat message.
      const taskId = projM ? Number(target.searchParams.get('task') || 0) : 0;
      if (projM && taskId) {
        const t = await (this.prisma as any).issue.findFirst({
          where: { id: taskId, companyId: u.companyId, projectId: Number(projM[1]) },
          select: { key: true, title: true, approvalState: true, dueDate: true, column: { select: { name: true } },
            assignee: { select: { firstName: true, lastName: true } }, project: { select: { name: true } } },
        });
        if (t) {
          const waiting = /^PENDING/.test(t.approvalState || '');
          const who = t.assignee ? `${t.assignee.firstName || ''} ${t.assignee.lastName || ''}`.trim() : 'Unassigned';
          const due = t.dueDate ? ` · Due ${new Date(t.dueDate).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' })}` : '';
          return { url, site: `MIRA · Task ${t.key}`, title: t.title, description: `${t.project?.name || 'Project'} · ${who}${due}`, image: null, mira: true, module: 'task',
            badge: t.approvalState === 'REJECTED' ? 'Rejected' : waiting ? 'Waiting for approval' : (t.column?.name || null) };
        }
      }
      if (projM) {
        const pr = await (this.prisma as any).project.findFirst({ where: { id: Number(projM[1]), companyId: u.companyId }, select: { name: true, code: true, status: true } });
        if (pr) return { url, site: 'MIRA · Project', title: pr.name, description: pr.code ? `Project ${pr.code}` : 'Project workspace', image: null, mira: true, module: 'project', badge: pr.status || null };
      }
      const empM = p.match(/^\/employees\/(\d+)\/profile$/);
      if (empM) {
        const e = await this.prisma.employee.findFirst({
          where: { id: Number(empM[1]), companyId: u.companyId },
          select: { firstName: true, lastName: true, avatarUrl: true, designation: { select: { name: true } }, department: { select: { name: true } } },
        });
        if (e) {
          const name = `${e.firstName || ''} ${e.lastName || ''}`.trim();
          const desc = [e.designation?.name, e.department?.name].filter(Boolean).join(' · ') || 'Employee profile';
          return { url, site: 'MIRA · Employee', title: name, description: desc, image: e.avatarUrl || null, mira: true, module: 'employee' };
        }
      }
      const vaultM = p.match(/^\/vault\/(?:doc|edit)\/(\d+)$/);
      if (vaultM) {
        const d = await (this.prisma as any).vaultDocument?.findFirst?.({ where: { id: Number(vaultM[1]), companyId: u.companyId }, select: { title: true, category: true } });
        if (d) return { url, site: 'MIRA · Document Vault', title: d.title, description: d.category || 'Vault document', image: null, mira: true, module: 'vault', badge: 'Vault' };
      }
      const tickId = Number(p.match(/^\/crm\/tickets\/(\d+)$/)?.[1] || (p === '/crm/tickets' ? target.searchParams.get('id') : 0) || 0);
      if (tickId) {
        const t = await (this.prisma as any).ticket?.findFirst?.({ where: { id: tickId, companyId: u.companyId }, select: { subject: true, title: true, status: true, priority: true } });
        if (t) return { url, site: `MIRA · Ticket #${tickId}`, title: t.subject || t.title || `Ticket #${tickId}`, description: t.priority ? `Priority: ${t.priority}` : 'Support ticket', image: null, mira: true, module: 'ticket', badge: t.status || null };
      }
      const leadM = p.match(/^\/crm\/leads\/(\d+)$/);
      if (leadM) {
        const l = await (this.prisma as any).lead?.findFirst?.({ where: { id: Number(leadM[1]), companyId: u.companyId }, select: { name: true, companyName: true, status: true } });
        if (l) return { url, site: 'MIRA · Lead', title: l.name || l.companyName || `Lead #${leadM[1]}`, description: l.companyName && l.name ? l.companyName : 'CRM lead', image: null, mira: true, module: 'crm', badge: l.status || null };
      }
    } catch { /* fall back to client-side route card */ }
    return null;
  }

  private async publicHost(host: string) {
    try {
      const addrs = isIP(host) ? [{ address: host }] : await lookup(host, { all: true });
      return addrs.length > 0 && addrs.every((a) => !this.privateIp(a.address));
    } catch { return false; }
  }

  private privateIp(ip: string) {
    if (ip.includes(':')) {
      const l = ip.toLowerCase();
      if (l.startsWith('::ffff:')) return this.privateIp(l.slice(7));
      return l === '::1' || l === '::' || l.startsWith('fc') || l.startsWith('fd') || l.startsWith('fe80');
    }
    const [a, b] = ip.split('.').map(Number);
    return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224;
  }

  async search(u: ChatUser, id: number, q: string) {
    await this.conv(u, id);
    const t = (q || '').trim();
    if (t.length < 2) return [];
    const rows = await this.prisma.teamChatMessage.findMany({
      where: { conversationId: id, deletedAt: null, kind: 'TEXT', OR: [{ text: { contains: t, mode: 'insensitive' } }, { attachmentName: { contains: t, mode: 'insensitive' } }] },
      orderBy: { id: 'desc' }, take: 50,
    });
    const people = await this.peopleById(rows.map((r) => r.senderId));
    return rows.map((r) => ({ id: r.id, at: r.createdAt, senderId: r.senderId, name: people.get(r.senderId)?.name || '', text: r.text || r.attachmentName || '' }));
  }

  private async myConvIds(u: ChatUser) {
    const mine = await this.prisma.teamChatMember.findMany({ where: { userId: u.sub, leftAt: null, conversation: { companyId: u.companyId } }, select: { conversationId: true } });
    return mine.map((m) => m.conversationId);
  }

  /** Activity: @mentions of me, replies to my messages, and reactions to my messages (last 60 days). */
  async activity(u: ChatUser) {
    const convIds = await this.myConvIds(u);
    if (!convIds.length) return [];
    const since = new Date(Date.now() - 60 * 86400000);
    const me = (await this.peopleById([u.sub])).get(u.sub)?.name || '';
    const [mentions, replies, reactions] = await Promise.all([
      this.prisma.teamChatMessage.findMany({
        where: { conversationId: { in: convIds }, senderId: { not: u.sub }, deletedAt: null, kind: 'TEXT', createdAt: { gte: since },
          OR: [...(me ? [{ text: { contains: `@${me}` } }] : []), { text: { contains: '@Everyone' } }] },
        orderBy: { id: 'desc' }, take: 50,
      }),
      this.prisma.teamChatMessage.findMany({
        where: { conversationId: { in: convIds }, senderId: { not: u.sub }, deletedAt: null, createdAt: { gte: since }, replyToId: { not: null } },
        orderBy: { id: 'desc' }, take: 100,
      }),
      this.prisma.teamChatReaction.findMany({
        where: { userId: { not: u.sub }, createdAt: { gte: since }, message: { senderId: u.sub, deletedAt: null, conversationId: { in: convIds } } },
        orderBy: { id: 'desc' }, take: 50, include: { message: true },
      }),
    ]);
    const parentIds = replies.map((r) => r.replyToId!).filter(Boolean);
    const parents = parentIds.length ? await this.prisma.teamChatMessage.findMany({ where: { id: { in: parentIds }, senderId: u.sub } }) : [];
    const mineParents = new Set(parents.map((p) => p.id));
    const convs = await this.prisma.teamChatConversation.findMany({ where: { id: { in: convIds } }, select: { id: true, name: true, isGroup: true } });
    const convName = new Map(convs.map((c) => [c.id, c.isGroup ? c.name : null]));
    const people = await this.peopleById([...mentions, ...replies].map((m) => m.senderId).concat(reactions.map((r) => r.userId)));
    const who = (id: number) => people.get(id) || { userId: id, name: 'Someone', avatarUrl: null };
    const items = [
      ...mentions.map((m) => ({ type: 'mention', at: m.createdAt, conversationId: m.conversationId, messageId: m.id, from: who(m.senderId), group: convName.get(m.conversationId), text: (m.text || '').slice(0, 160), photo: null })),
      ...replies.filter((r) => mineParents.has(r.replyToId!)).map((m) => ({ type: 'reply', at: m.createdAt, conversationId: m.conversationId, messageId: m.id, from: who(m.senderId), group: convName.get(m.conversationId), text: (m.text || fixName(m.attachmentName) || '').slice(0, 160), photo: m.attachmentType?.startsWith('image/') ? m.attachmentUrl : null })),
      ...reactions.map((r) => ({ type: 'reaction', at: r.createdAt, conversationId: r.message.conversationId, messageId: r.messageId, from: who(r.userId), group: convName.get(r.message.conversationId), emoji: r.emoji, text: (r.message.text || fixName(r.message.attachmentName) || '').slice(0, 160), photo: r.message.attachmentType?.startsWith('image/') ? r.message.attachmentUrl : null })),
    ];
    const seen = new Set<string>();
    return items.sort((a, b) => +b.at - +a.at).filter((i) => { const k = `${i.type}-${i.messageId}-${(i as any).emoji || ''}-${i.from.userId}`; if (seen.has(k)) return false; seen.add(k); return true; }).slice(0, 80);
  }

  /** Every file shared in my chats, newest first. */
  async files(u: ChatUser) {
    const convIds = await this.myConvIds(u);
    if (!convIds.length) return [];
    const rows = await this.prisma.teamChatMessage.findMany({
      where: { conversationId: { in: convIds }, deletedAt: null, attachmentUrl: { not: null } },
      orderBy: { id: 'desc' }, take: 300,
    });
    const convs = await this.prisma.teamChatConversation.findMany({ where: { id: { in: convIds } }, include: { members: { where: { leftAt: null } } } });
    const people = await this.peopleById([...rows.map((r) => r.senderId), ...convs.flatMap((c) => c.members.map((m) => m.userId))]);
    const label = new Map(convs.map((c) => [c.id, c.isGroup ? (c.name || 'Group') : (people.get(c.members.find((m) => m.userId !== u.sub)?.userId ?? 0)?.name || 'Chat')]));
    const files = rows.map((r) => ({
      id: r.id, conversationId: r.conversationId, chat: label.get(r.conversationId) || '', at: r.createdAt,
      from: people.get(r.senderId)?.name || '', mine: r.senderId === u.sub,
      url: r.attachmentUrl, name: fixName(r.attachmentName), size: r.attachmentSize, type: r.attachmentType,
    }));
    // Links shared in chats (21 Dec 2026): one row per link, newest first.
    const linkRows = await this.prisma.teamChatMessage.findMany({
      where: { conversationId: { in: convIds }, deletedAt: null, text: { contains: 'http' } }, orderBy: { id: 'desc' }, take: 300,
    });
    const lp = await this.peopleById(linkRows.map((r) => r.senderId));
    const links: any[] = [];
    for (const r of linkRows) {
      const found = Array.from(new Set(String(r.text || '').match(/\bhttps?:\/\/[^\s<>"')]+/gi) || [])).slice(0, 5);
      for (const url of found) {
        let name = url; try { const x = new URL(url); name = x.host + (x.pathname !== '/' ? x.pathname : ''); } catch { /* keep */ }
        links.push({ id: r.id, conversationId: r.conversationId, chat: label.get(r.conversationId) || '', at: r.createdAt,
          from: (people.get(r.senderId) || lp.get(r.senderId))?.name || '', mine: r.senderId === u.sub, url, name, size: 0, type: 'link' });
      }
    }
    return [...files, ...links].sort((a, b) => +new Date(b.at) - +new Date(a.at));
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

  // ── Scheduled Send (Send Later, 21 Dec 2026) ─────────────────────────

  private scheduledOut(row: any) {
    return {
      id: row.id,
      conversationId: row.conversationId,
      text: row.text,
      replyToId: row.replyToId,
      scheduledFor: row.scheduledFor,
      status: row.status,
      createdAt: row.createdAt,
    };
  }

  async listScheduled(u: ChatUser, conversationId?: number) {
    const rows = await this.prisma.teamChatScheduledMessage.findMany({
      where: {
        senderId: u.sub,
        companyId: u.companyId,
        status: 'PENDING',
        ...(conversationId ? { conversationId } : {}),
      },
      orderBy: { scheduledFor: 'asc' },
      take: 100,
    });
    return rows.map((r) => this.scheduledOut(r));
  }

  async scheduleMessage(u: ChatUser, conversationId: number, body: { text?: string; replyToId?: number; scheduledFor?: string }) {
    const { c, me } = await this.member(u, conversationId);
    if (c.isGroup && c.onlyOwnersSend && me.role !== 'OWNER' && !isSuper(u)) {
      throw new ForbiddenException('Only group owners can send messages in this group.');
    }
    const text = (body.text || '').trim();
    if (!text) throw new BadRequestException('Type a message to schedule.');
    if (text.length > 10000) throw new BadRequestException('That message is too long.');
    const when = body.scheduledFor ? new Date(body.scheduledFor) : null;
    if (!when || isNaN(when.getTime())) throw new BadRequestException('Pick a valid date and time.');
    if (when.getTime() < Date.now() + 25_000) throw new BadRequestException('Schedule time must be in the future.');
    let replyToId: number | null = null;
    if (body.replyToId) {
      const r = await this.prisma.teamChatMessage.findFirst({ where: { id: Number(body.replyToId), conversationId } });
      replyToId = r?.id ?? null;
    }
    const row = await this.prisma.teamChatScheduledMessage.create({
      data: {
        companyId: u.companyId,
        conversationId,
        senderId: u.sub,
        text,
        replyToId,
        scheduledFor: when,
      },
    });
    return this.scheduledOut(row);
  }

  async updateScheduled(u: ChatUser, id: number, body: { text?: string; scheduledFor?: string }) {
    const row = await this.prisma.teamChatScheduledMessage.findFirst({
      where: { id, senderId: u.sub, companyId: u.companyId, status: 'PENDING' },
    });
    if (!row) throw new NotFoundException('Scheduled message not found.');
    const data: any = {};
    if (body.text !== undefined) {
      const text = String(body.text || '').trim();
      if (!text) throw new BadRequestException('Message cannot be empty.');
      if (text.length > 10000) throw new BadRequestException('That message is too long.');
      data.text = text;
    }
    if (body.scheduledFor !== undefined) {
      const when = new Date(body.scheduledFor);
      if (isNaN(when.getTime()) || when.getTime() < Date.now() + 25_000) {
        throw new BadRequestException('Schedule time must be in the future.');
      }
      data.scheduledFor = when;
    }
    const updated = await this.prisma.teamChatScheduledMessage.update({ where: { id }, data });
    return this.scheduledOut(updated);
  }

  async cancelScheduled(u: ChatUser, id: number) {
    const res = await this.prisma.teamChatScheduledMessage.deleteMany({
      where: { id, senderId: u.sub, companyId: u.companyId, status: 'PENDING' },
    });
    if (!res.count) throw new NotFoundException('Scheduled message not found.');
    return { ok: true };
  }

  async sendScheduledNow(u: ChatUser, id: number) {
    const claim = await this.prisma.teamChatScheduledMessage.updateMany({
      where: { id, senderId: u.sub, companyId: u.companyId, status: 'PENDING' },
      data: { status: 'SENDING' },
    });
    if (!claim.count) throw new NotFoundException('Scheduled message not found.');
    const row = await this.prisma.teamChatScheduledMessage.findUnique({ where: { id } });
    if (!row) throw new NotFoundException('Scheduled message not found.');
    try {
      const sent = await this.send(u, row.conversationId, { text: row.text, replyToId: row.replyToId ?? undefined });
      await this.prisma.teamChatScheduledMessage.update({
        where: { id },
        data: { status: 'SENT', sentMessageId: sent?.id ?? null },
      });
      return sent;
    } catch (e: any) {
      await this.prisma.teamChatScheduledMessage.update({
        where: { id },
        data: { status: 'PENDING' },
      });
      throw e;
    }
  }

  private async sweepScheduled() {
    const due = await this.prisma.teamChatScheduledMessage.findMany({
      where: { status: 'PENDING', scheduledFor: { lte: new Date() } },
      orderBy: { scheduledFor: 'asc' },
      take: 25,
    });
    for (const row of due) {
      const claimed = await this.prisma.teamChatScheduledMessage.updateMany({
        where: { id: row.id, status: 'PENDING' },
        data: { status: 'SENDING' },
      });
      if (!claimed.count) continue;
      try {
        const sent = await this.send(
          { sub: row.senderId, companyId: row.companyId, role: '' },
          row.conversationId,
          { text: row.text, replyToId: row.replyToId ?? undefined },
        );
        await this.prisma.teamChatScheduledMessage.update({
          where: { id: row.id },
          data: { status: 'SENT', sentMessageId: sent?.id ?? null },
        });
        this.gateway.sendTeamChat([row.senderId], { kind: 'scheduled-updated', conversationId: row.conversationId, scheduledId: row.id });
      } catch (e: any) {
        await this.prisma.teamChatScheduledMessage.update({
          where: { id: row.id },
          data: { status: 'FAILED', error: String(e?.message || 'Failed to send').slice(0, 300) },
        });
        this.gateway.sendTeamChat([row.senderId], { kind: 'scheduled-updated', conversationId: row.conversationId, scheduledId: row.id });
      }
    }
  }
}
