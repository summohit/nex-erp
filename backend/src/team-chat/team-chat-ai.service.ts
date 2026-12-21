import { BadRequestException, ForbiddenException, Injectable, ServiceUnavailableException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { AiService } from '../ai/ai.service';
import type { ChatUser } from './team-chat.service';

/**
 * MIRA Chat AI (21 Dec 2026): "Catch me up" summaries and smart replies / rewrite.
 * Only members of a chat can use it on that chat. Nothing is stored; Groq sees the text only for the answer.
 */
@Injectable()
export class TeamChatAiService {
  constructor(private prisma: PrismaService, private ai: AiService) {}

  private async loadChat(u: ChatUser, id: number, take: number, sinceUnread = false) {
    const me = await this.prisma.teamChatMember.findFirst({ where: { conversationId: id, userId: u.sub, leftAt: null } });
    if (!me) throw new ForbiddenException('Only members of this chat can use MIRA AI on it.');
    const where: any = { conversationId: id, deletedAt: null, kind: 'TEXT' };
    if (sinceUnread && me.lastReadMessageId) where.id = { gt: me.lastReadMessageId };
    let rows = await this.prisma.teamChatMessage.findMany({ where, orderBy: { id: 'desc' }, take, select: { id: true, senderId: true, text: true, attachmentName: true, createdAt: true } });
    let scope: 'unread' | 'recent' = sinceUnread && me.lastReadMessageId ? 'unread' : 'recent';
    if (scope === 'unread' && rows.length < 3) {
      rows = await this.prisma.teamChatMessage.findMany({ where: { conversationId: id, deletedAt: null, kind: 'TEXT' }, orderBy: { id: 'desc' }, take, select: { id: true, senderId: true, text: true, attachmentName: true, createdAt: true } });
      scope = 'recent';
    }
    rows.reverse();
    const emps = await this.prisma.employee.findMany({ where: { userId: { in: [...new Set([...rows.map((r) => r.senderId), u.sub])] } }, select: { userId: true, firstName: true, lastName: true } });
    const nm = new Map(emps.map((e) => [e.userId, `${e.firstName || ''} ${e.lastName || ''}`.trim() || 'Someone']));
    const fmt = (d: Date) => d.toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
    const lines = rows.map((r) => `[${fmt(r.createdAt)}] ${nm.get(r.senderId) || 'Someone'}: ${(r.text || '').replace(/\s+/g, ' ').slice(0, 600)}${r.attachmentName ? ` (file: ${r.attachmentName})` : ''}`);
    return { lines, scope, count: rows.length, meName: nm.get(u.sub) || 'me', lastSender: rows.length ? rows[rows.length - 1].senderId : null };
  }

  private parse(raw: string | null) {
    if (!raw) throw new ServiceUnavailableException('MIRA AI is busy right now. Please try again in a minute.');
    try { return JSON.parse(raw.replace(/^```(json)?|```$/g, '').trim()); } catch { throw new ServiceUnavailableException('MIRA AI gave an unclear answer. Please try again.'); }
  }

  async catchUp(u: ChatUser, id: number) {
    const c = await this.loadChat(u, id, 200, true);
    if (!c.count) return { scope: c.scope, count: 0, summary: 'Nothing to catch up on yet.', decisions: [], questions: [], actions: [] };
    const raw = await this.ai.chatCompletion([
      { role: 'system', content: `You summarise a workplace chat for ${c.meName}. Reply ONLY with JSON: {"summary": "2-4 short plain sentences", "decisions": ["..."], "questions": ["open questions nobody answered yet"], "actions": [{"who": "person name", "what": "what they owe", "due": "when, or empty"}]}. Use plain simple English even if the chat is in Hindi or Hinglish. Use names from the chat. Keep each item under 20 words. Empty arrays when there is nothing. Never invent facts.` },
      { role: 'user', content: c.lines.join('\n') },
    ], { temperature: 0.2, maxTokens: 900, json: true });
    const j = this.parse(raw);
    const arr = (x: any) => (Array.isArray(x) ? x.filter(Boolean).slice(0, 10) : []);
    return { scope: c.scope, count: c.count, summary: String(j.summary || ''), decisions: arr(j.decisions).map(String), questions: arr(j.questions).map(String), actions: arr(j.actions).map((a: any) => ({ who: String(a?.who || ''), what: String(a?.what || ''), due: String(a?.due || '') })) };
  }

  async suggest(u: ChatUser, id: number) {
    const c = await this.loadChat(u, id, 15);
    if (!c.count || c.lastSender === u.sub) return { replies: [] };
    const raw = await this.ai.chatCompletion([
      { role: 'system', content: `You suggest replies that ${c.meName} could send next in a workplace chat. Reply ONLY with JSON: {"replies": ["...", "...", "..."]}. Three different short replies (max 12 words each), natural and polite, in the same language style the other person used (English, Hindi or Hinglish). No emojis unless the chat uses them.` },
      { role: 'user', content: c.lines.join('\n') },
    ], { temperature: 0.6, maxTokens: 200, json: true });
    const j = this.parse(raw);
    return { replies: (Array.isArray(j.replies) ? j.replies : []).map(String).filter((s: string) => s.trim()).slice(0, 3) };
  }

  private static readonly STYLES: Record<string, string> = {
    polite: 'Make it polite and professional, keep the meaning.',
    shorter: 'Make it shorter and clearer, keep the meaning.',
    fix: 'Fix spelling and grammar only.',
    formal: 'Make it formal, suitable for a manager or client.',
    friendly: 'Make it warm and friendly.',
    hindi: 'Translate it to natural Hindi written in Devanagari.',
    english: 'Translate it to natural simple English.',
  };

  async rewrite(u: ChatUser, text: string, style: string) {
    const t = String(text || '').trim();
    if (!t) throw new BadRequestException('Type a message first.');
    if (t.length > 3000) throw new BadRequestException('Message is too long to rewrite (3,000 characters max).');
    const how = TeamChatAiService.STYLES[style];
    if (!how) throw new BadRequestException('Unknown style.');
    const raw = await this.ai.chatCompletion([
      { role: 'system', content: `You rewrite a chat message. ${how} Keep @mentions, links, numbers and names exactly as they are. Keep the same line breaks, bullet points (- ), numbered lists and **bold** markers; never join lines into one paragraph. Reply ONLY with JSON: {"text": "..."}.` },
      { role: 'user', content: t },
    ], { temperature: 0.3, maxTokens: 800, json: true });
    const j = this.parse(raw);
    return { text: String(j.text || '').trim() || t };
  }
}
