import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { AiService } from '../ai/ai.service';
import { VaultService } from '../vault/vault.service';
import type { ChatUser } from './team-chat.service';

/**
 * MIRA Assistant (21 Dec 2026): a read-only helper in MIRA Chat.
 * - MIRA's own code fetches the data, scoped to the asker (and, for managers, their direct team's leave/attendance status).
 * - The AI only sees that small result plus policy text the asker may already open in the Document Vault.
 * - It never changes anything; it only links to pages.
 * - Nothing is stored except an audit row with who / when / topic (never the question text).
 */
const TOPICS = ['leave_balance', 'leave_requests', 'attendance', 'shift', 'holidays', 'manager', 'team_leave', 'team_attendance', 'payslip', 'policy', 'other_person', 'action', 'greeting', 'unknown'] as const;
type Topic = (typeof TOPICS)[number];
const IST = 'Asia/Kolkata';
const dmy = (d: Date | null | undefined) => (d ? d.toLocaleDateString('en-IN', { timeZone: IST, day: 'numeric', month: 'short', year: 'numeric' }) : '');
const hm = (d: Date | null | undefined) => (d ? d.toLocaleTimeString('en-IN', { timeZone: IST, hour: 'numeric', minute: '2-digit' }) : '');
const istToday = () => { const s = new Date().toLocaleDateString('en-CA', { timeZone: IST }); return new Date(s + 'T00:00:00.000Z'); };

export interface AssistantAnswer { text: string; topic: string; sources: string[]; links: { label: string; url: string }[] }

@Injectable()
export class TeamChatAssistantService {
  private log = new Logger('MiraAssistant');
  constructor(private prisma: PrismaService, private ai: AiService, private vault: VaultService) {}

  async ask(u: ChatUser, question: string, history: { role: 'user' | 'assistant'; text: string }[] = []): Promise<AssistantAnswer> {
    const q = String(question || '').trim();
    if (!q) throw new BadRequestException('Type a question first.');
    if (q.length > 800) throw new BadRequestException('Please keep the question under 800 characters.');
    const me = await this.prisma.employee.findFirst({
      where: { userId: u.sub, companyId: u.companyId },
      select: { id: true, firstName: true, lastName: true, managerId: true, shiftId: true, joiningDate: true, employmentType: true,
        manager: { select: { firstName: true, lastName: true } }, designation: { select: { name: true } }, department: { select: { name: true } } },
    });
    const hist = (Array.isArray(history) ? history : []).slice(-6).map((h) => ({ role: h.role === 'assistant' ? 'assistant' as const : 'user' as const, content: String(h.text || '').slice(0, 600) }));

    // 1. What is this about? (the AI only labels the question; it gets no data here)
    const others = await this.prisma.employee.findMany({ where: { companyId: u.companyId, userId: { not: u.sub }, offboardingStatus: { not: 'SEPARATED' } }, select: { firstName: true } });
    const mine = (me?.firstName || '').toLowerCase();
    const names = [...new Set(others.map((o) => (o.firstName || '').trim().toLowerCase().replace(/[^a-z\u0900-\u097f]/g, '')).filter((n) => n && n !== mine))];
    const topics = await this.classify(q, names);
    const main: Topic = topics[0] || 'unknown';
    this.audit(u, topics.join(','));

    if (!me) return { text: "I couldn't find your employee profile in MIRA. Please ask HR.", topic: main, sources: [], links: [] };
    if (main === 'other_person') return { text: "I can only share **your own** details, plus leave and attendance *status* for your direct team if you're their manager. For anything else, please ask HR.", topic: main, sources: [], links: [] };

    // 2. MIRA's code fetches only what this person may see
    const facts: string[] = []; const sources = new Set<string>(); const links: { label: string; url: string }[] = [];
    const addLink = (label: string, url: string) => { if (!links.some((l) => l.url === url)) links.push({ label, url }); };
    const team = topics.some((t) => t === 'team_leave' || t === 'team_attendance')
      ? await this.prisma.employee.findMany({ where: { managerId: me.id, companyId: u.companyId, offboardingStatus: { not: 'SEPARATED' }, user: { status: 'ACTIVE' } }, select: { id: true, firstName: true, lastName: true } })
      : [];
    for (const t of topics) {
      if (t === 'leave_balance') { facts.push(await this.leaveBalance(me.id)); sources.add('Your leave balance'); addLink('Open Leave page', '/leaves'); }
      if (t === 'leave_requests') { facts.push(await this.leaveRequests(me.id)); sources.add('Your leave requests'); addLink('Open Leave page', '/leaves'); }
      if (t === 'attendance') { facts.push(await this.attendance(me.id)); sources.add('Your attendance'); addLink('Open Attendance', '/attendance'); }
      if (t === 'shift') { facts.push(await this.shift(me.id, me.shiftId)); sources.add('Your shift and roster'); addLink('Open Shift roster', '/attendance/shift-roster'); }
      if (t === 'holidays') { facts.push(await this.holidays(u.companyId)); sources.add('Company holiday list'); }
      if (t === 'manager') { facts.push(`Your reporting manager: ${me.manager ? `${me.manager.firstName} ${me.manager.lastName}`.trim() : 'not set in MIRA'}. Your designation: ${me.designation?.name || 'not set'}. Department: ${me.department?.name || 'not set'}. Joined: ${dmy(me.joiningDate) || 'not set'}. Employment type: ${me.employmentType || 'not set'}.`); sources.add('Your profile'); }
      if (t === 'team_leave' || t === 'team_attendance') {
        if (!team.length) facts.push('The asker has no direct reports in MIRA, so team details are not available.');
        else { facts.push(await this.teamStatus(team, t)); sources.add("Your team's leave & attendance (shown because you're their manager)"); }
      }
      if (t === 'payslip') { facts.push('Salary and payslip questions are not answered in chat. The person can open their own payslips in MIRA (Payroll → My payslips).'); }
      if (t === 'action') { facts.push('The assistant is read-only. It cannot apply, approve, cancel or change anything. Suggest the right MIRA page instead.'); addLink('Open Leave page', '/leaves'); }
    }
    // Policies: always look, so "is WFH allowed on Monday?" finds the document even when labelled leave/attendance
    const pol = await this.policySnippets(u, q);
    if (pol.text) { facts.push('Company policy excerpts the person is allowed to read:\n' + pol.text); pol.titles.forEach((t) => sources.add(t)); if (pol.titles.length) addLink('Open Document Vault', '/vault'); }

    if (main === 'greeting' && !facts.length) {
      return { text: `Hi ${me.firstName}! I can tell you your **leave balance**, **attendance**, **shift**, **holidays** and explain **company policies**. What would you like to know?`, topic: main, sources: [], links: [] };
    }

    // 3. The AI writes the answer from those facts only
    const today = new Date().toLocaleDateString('en-IN', { timeZone: IST, weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
    const raw = await this.ai.chatCompletion([
      { role: 'system', content: `You are MIRA Assistant, a read-only HR helper inside the company app MIRA. Today is ${today} (India time). You are talking to ${me.firstName}.
Rules:
- Answer ONLY from the FACTS below. If the facts don't contain the answer, reply exactly: "I couldn't find that in MIRA. Please ask HR."
- Short forms: CL = Casual Leave, SL = Sick Leave, EL/PL = Earned/Privilege Leave, WFH = Work From Home, LOP = Loss of Pay.
- If the FACTS say the data is empty or not set up (e.g. "No leave balance set up", "no direct reports", "No holidays listed"), say that plainly in one friendly sentence and suggest asking HR if it looks wrong.
- Never invent numbers, dates, rules or names. Never reveal data about anyone except what the facts show.
- You cannot apply, approve, cancel or change anything; say so briefly if asked, and point to the right page.
- Be short and friendly: 1-4 sentences or a few bullet points. Use **bold** for key numbers. Use "- " for bullets.
- Reply in the same language style the person used (English, Hindi or Hinglish).
- Do not write a "Source" line; MIRA adds sources itself.
Reply with the answer text only.` },
      ...hist,
      { role: 'user', content: `FACTS:\n${facts.join('\n\n') || '(none)'}\n\nQUESTION: ${q}` },
    ], { temperature: 0.2, maxTokens: 700 });
    let text = String(raw || '').trim();
    if (!text) text = raw === null ? 'MIRA Assistant is busy right now. Please try again in a minute.' : "I couldn't find that in MIRA. Please ask HR.";
    const found = !/couldn't find that in MIRA/i.test(text);
    return { text, topic: main, sources: found ? [...sources] : [], links: found ? links.slice(0, 2) : [] };
  }

  /** Labels the question with plain word rules: no AI call, so it is fast, free and can't be talked around. */
  private async classify(q: string, names: string[]): Promise<Topic[]> {
    const t = q.toLowerCase();
    const has = (re: RegExp) => re.test(t);
    const out: Topic[] = [];
    const add = (x: Topic) => { if (!out.includes(x)) out.push(x); };
    const team = has(/\b(my team|team me|team mein|team ke|team members?|my reportees|reportees|my staff|under me)\b/);
    if (has(/\b(apply|approve|cancel|reject|submit|change|update|mark|request)\b.*\b(leave|attendance|wfh|regulari[sz]|shift)|\b(leave|wfh)\b.*\b(apply|laga|lagao|daal|kar do|kardo)\b/)) add('action');
    if (team && has(/leave|chutti|off|absent|away/)) add('team_leave');
    if (team && has(/attendance|clock|late|present|in today|aaj/)) add('team_attendance');
    if (!team && names.some((n) => n.length > 2 && new RegExp(`\\b${n}\\b`).test(t))) add('other_person');
    if (!team && has(/\b(balance|left|remaining|quota|kitn[ei]|bach[ei]|bak[iy]|how many)\b.*\b(leave|cl|sl|el|pl|comp.?off|chutti)|\b(cl|sl|el|pl|comp.?off|leaves?|chutti)\b.*\b(balance|left|remaining|quota|bach[ei]|bak[iy])\b/)) add('leave_balance');
    if (!team && has(/\b(leave|chutti)\b.*\b(status|pending|approved|rejected|applied)\b|\bmy (leave )?requests?\b/)) add('leave_requests');
    if (!team && has(/attendance|clock.?in|clock.?out|late mark|\blate\b|present days|absent|half.?day/)) add('attendance');
    if (has(/\bshift\b|roster|timing|office time|week.?off|day off|working hours|kitne baje/)) add('shift');
    if (has(/holiday|chhutt?i list|festival|diwali|holi\b|christmas|gazetted/)) add('holidays');
    if (has(/\bmy (manager|boss|reporting|designation|department|joining)|who is my|reporting manager|kaun hai mera/)) add('manager');
    if (has(/salary|payslip|pay slip|\bctc\b|\bpf\b|\btds\b|tax|increment|bonus/)) add('payslip');
    if (has(/policy|rule|allowed|wfh|work from home|dress|travel|reimburse|notice period|probation|resign|maternity|paternity|code of conduct|can i\b|kya main|niyam/)) add('policy');
    if (!out.length && has(/^(hi|hello|hey|thanks|thank you|namaste|ok|okay)\b/)) add('greeting');
    if (!out.length) add('policy');
    return out.slice(0, 3);
  }

  private async leaveBalance(employeeId: number) {
    const year = Number(new Date().toLocaleDateString('en-CA', { timeZone: IST }).slice(0, 4));
    const rows = await this.prisma.leaveBalance.findMany({ where: { employeeId, year }, include: { leaveType: { select: { name: true } } } });
    const pending = await this.prisma.leaveRequest.findMany({ where: { employeeId, status: 'PENDING' }, include: { leaveType: { select: { name: true } } }, orderBy: { startDate: 'asc' }, take: 5 });
    const lines = rows.map((r) => `${r.leaveType.name}: ${+(r.allocated + (r.carriedOver || 0) - r.used).toFixed(2)} left of ${+(r.allocated + (r.carriedOver || 0)).toFixed(2)} (used ${r.used})`);
    return `Leave balance for ${year}:\n${lines.join('\n') || 'No leave balance is set up for you in MIRA this year.'}${pending.length ? `\nPending requests: ${pending.map((p) => `${p.leaveType.name} ${dmy(p.startDate)}${+p.endDate !== +p.startDate ? ' to ' + dmy(p.endDate) : ''}`).join('; ')}` : ''}`;
  }

  private async leaveRequests(employeeId: number) {
    const rows = await this.prisma.leaveRequest.findMany({ where: { employeeId }, include: { leaveType: { select: { name: true } } }, orderBy: { startDate: 'desc' }, take: 8 });
    return `Latest leave requests:\n${rows.map((r) => `${r.leaveType.name}, ${dmy(r.startDate)}${+r.endDate !== +r.startDate ? ' to ' + dmy(r.endDate) : ''}${r.isHalfDay ? ' (half day)' : ''}: ${r.status}`).join('\n') || 'No leave requests.'}`;
  }

  private async attendance(employeeId: number) {
    const today = istToday();
    const from = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 1));
    const rows = await this.prisma.attendance.findMany({ where: { employeeId, date: { gte: from } }, orderBy: { date: 'asc' }, select: { date: true, clockIn: true, clockOut: true, status: true, isLate: true, isEarlyLeave: true } });
    const count = (f: (r: any) => boolean) => rows.filter(f).length;
    const t = rows.find((r) => +r.date === +today);
    const late = rows.filter((r) => r.isLate).map((r) => dmy(r.date));
    return `Attendance this month (${from.toLocaleDateString('en-IN', { month: 'long', timeZone: 'UTC' })}): present ${count((r) => r.status === 'PRESENT')}, half day ${count((r) => r.status === 'HALF_DAY')}, absent ${count((r) => r.status === 'ABSENT')}, late ${late.length}${late.length ? ` (${late.slice(-5).join(', ')})` : ''}, early leave ${count((r) => r.isEarlyLeave)}.
Today: ${t ? `clocked in ${hm(t.clockIn) || '—'}${t.clockOut ? `, clocked out ${hm(t.clockOut)}` : ', not clocked out yet'}` : 'not clocked in yet'}.`;
  }

  private async shift(employeeId: number, shiftId: number | null) {
    const s = shiftId ? await this.prisma.shift.findUnique({ where: { id: shiftId }, select: { name: true, startTime: true, endTime: true, shiftType: true, bufferTimeMinutes: true } as any }) as any : null;
    let roster = '';
    try {
      const today = istToday(); const to = new Date(+today + 7 * 864e5);
      const r = await (this.prisma as any).shiftRosterEntry.findMany({ where: { employeeId, date: { gte: today, lte: to } }, orderBy: { date: 'asc' }, include: { shift: { select: { name: true, startTime: true, endTime: true } } } });
      if (r.length) roster = '\nNext 7 days on the roster:\n' + r.map((x: any) => `${dmy(x.date)}: ${x.isDayOff ? 'Day off' : `${x.shift?.name || 'Shift'} ${x.shift?.startTime || ''}–${x.shift?.endTime || ''}`}`).join('\n');
    } catch { /* roster optional */ }
    return `Your standing shift: ${s ? `${s.name}${s.startTime ? ` ${s.startTime}–${s.endTime}` : ''}, ${s.shiftType === 'FLEXIBLE' ? 'flexible hours' : `late after ${s.bufferTimeMinutes} min grace`}` : 'not set in MIRA'}.${roster}`;
  }

  private async holidays(companyId: number) {
    const today = istToday();
    const rows = await this.prisma.holiday.findMany({ where: { companyId, date: { gte: new Date(+today - 31 * 864e5), lte: new Date(+today + 400 * 864e5) } }, orderBy: { date: 'asc' }, take: 40 });
    return `Company holidays:\n${rows.map((h) => `${dmy(h.date)} (${h.date.toLocaleDateString('en-IN', { weekday: 'short', timeZone: 'UTC' })}): ${h.name}${h.isOptional ? ' (optional)' : ''}${+h.date < +today ? ' [past]' : ''}`).join('\n') || 'No holidays listed.'}`;
  }

  private async teamStatus(team: { id: number; firstName: string; lastName: string }[], t: Topic) {
    const today = istToday(); const ids = team.map((e) => e.id);
    const name = (id: number) => { const e = team.find((x) => x.id === id)!; return `${e.firstName} ${e.lastName}`.trim(); };
    if (t === 'team_leave') {
      const to = new Date(+today + 14 * 864e5);
      const rows = await this.prisma.leaveRequest.findMany({ where: { employeeId: { in: ids }, status: { in: ['APPROVED', 'PENDING'] }, endDate: { gte: today }, startDate: { lte: to } }, include: { leaveType: { select: { name: true } } }, orderBy: { startDate: 'asc' } });
      return `Direct team (${team.length}): ${team.map((e) => name(e.id)).join(', ')}.\nTeam leave today and next 14 days:\n${rows.map((r) => `${name(r.employeeId)}: ${r.leaveType.name} ${dmy(r.startDate)}${+r.endDate !== +r.startDate ? ' to ' + dmy(r.endDate) : ''} (${r.status === 'APPROVED' ? 'approved' : 'pending'})${+r.startDate <= +today && +r.endDate >= +today ? ' — on leave today' : ''}`).join('\n') || 'Nobody in the team has leave in this period.'}`;
    }
    const rows = await this.prisma.attendance.findMany({ where: { employeeId: { in: ids }, date: today }, select: { employeeId: true, clockIn: true, clockOut: true, isLate: true } });
    return `Direct team attendance today:\n${team.map((e) => { const a = rows.find((r) => r.employeeId === e.id); return `${name(e.id)}: ${a?.clockIn ? `clocked in ${hm(a.clockIn)}${a.isLate ? ' (late)' : ''}${a.clockOut ? `, out ${hm(a.clockOut)}` : ''}` : 'not clocked in'}`; }).join('\n')}`;
  }

  /** Picks the best-matching Vault documents this person can already open and returns short excerpts. */
  private async policySnippets(u: ChatUser, q: string) {
    let docs: { title: string; text: string }[] = [];
    try { docs = await this.vault.assistantDocs(u); } catch (e: any) { this.log.warn(`Vault read failed: ${e?.message}`); }
    const words = q.toLowerCase().replace(/[^a-z0-9\u0900-\u097f\s]/g, ' ').split(/\s+/).filter((w) => w.length > 2 && !STOP.has(w));
    if (!words.length || !docs.length) return { text: '', titles: [] as string[] };
    const scored = docs.map((d) => {
      const hay = (d.title + ' ' + d.text).toLowerCase();
      const score = words.reduce((s, w) => s + (d.title.toLowerCase().includes(w) ? 5 : 0) + Math.min(hay.split(w).length - 1, 8), 0);
      return { d, score };
    }).filter((x) => x.score > 0).sort((a, b) => b.score - a.score).slice(0, 3);
    let budget = 7000; const out: string[] = []; const titles: string[] = [];
    for (const { d } of scored) {
      const paras = d.text.split(/\n{1,}/).map((p) => p.trim()).filter(Boolean);
      const ranked = paras.map((p, i) => ({ p, i, s: words.reduce((s, w) => s + (p.toLowerCase().includes(w) ? 1 : 0), 0) })).filter((x) => x.s > 0).sort((a, b) => b.s - a.s).slice(0, 6).sort((a, b) => a.i - b.i);
      const chunk = (ranked.length ? ranked.map((x) => x.p) : paras.slice(0, 6)).join('\n').slice(0, Math.min(2800, budget));
      if (!chunk) continue;
      out.push(`[${d.title}]\n${chunk}`); titles.push(d.title); budget -= chunk.length;
      if (budget < 400) break;
    }
    return { text: out.join('\n\n'), titles };
  }

  /** Topic-only log, as decided: who, when and the topic, never the words of the question. */
  private audit(u: ChatUser, topic: string) {
    this.prisma.auditLog.create({ data: { companyId: u.companyId, actorId: u.sub, action: 'ASSISTANT_QUESTION', entityType: 'MIRA_ASSISTANT', entityId: topic.slice(0, 120) } })
      .catch((e) => this.log.warn(`Audit failed: ${e?.message}`));
  }
}

const STOP = new Set(['the', 'what', 'how', 'many', 'much', 'are', 'can', 'for', 'and', 'with', 'this', 'that', 'have', 'has', 'does', 'did', 'was', 'when', 'where', 'who', 'why', 'which', 'you', 'your', 'our', 'any', 'there', 'about', 'tell', 'please', 'mujhe', 'kya', 'hai', 'kitne', 'kitni', 'mera', 'meri', 'mere', 'kaise', 'kab']);
