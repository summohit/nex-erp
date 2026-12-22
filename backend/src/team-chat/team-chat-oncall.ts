import { PrismaService } from '../prisma/prisma.service';

/**
 * Who is on a call right now (22 Dec 2026): joined a live 1:1 or group call, or inside a MIRA Meet room.
 * Shown as "On a call" / "In a meeting" in MIRA Chat, like Teams.
 */
export async function inCallMap(prisma: PrismaService, companyId: number): Promise<Record<number, 'call' | 'meeting'>> {
  const [calls, meets] = await Promise.all([
    prisma.teamChatCallParticipant.findMany({ where: { state: 'JOINED', call: { companyId, status: { in: ['RINGING', 'ONGOING'] } } }, select: { userId: true } }),
    prisma.teamChatMeetingAttendance.findMany({ where: { leftAt: null, userId: { not: null }, meeting: { companyId } }, select: { userId: true } }),
  ]);
  const out: Record<number, 'call' | 'meeting'> = {};
  for (const m of meets) if (m.userId) out[m.userId] = 'meeting';
  for (const c of calls) out[c.userId] = 'call';
  return out;
}
