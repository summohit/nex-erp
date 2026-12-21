import { BadRequestException, Injectable, Logger, NotFoundException, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { MailService } from '../mail/mail.service';
import { ShiftRosterService } from '../attendance/shift-roster.service';
import { signIkUrl } from '../upload/imagekit-sign';
import { istDateKey } from '../common/timezone.util';
import { fromIst, nextOccurrence, parseReminder, repeatLabel } from './reminder-parse';

type U = { sub: number; companyId: number };
const CATEGORIES = ['SERVER', 'DOMAIN', 'SSL', 'LICENCE', 'INSURANCE', 'OTHER'];
const REPEATS = ['NONE', 'DAILY', 'WEEKDAYS', 'WEEKLY', 'MONTHLY', 'YEARLY', 'EVERY_N_DAYS'];
const DAY = 86400000;
const fmt = (d: Date) => new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' }).format(d);
const esc = (s: string) => String(s || '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));

/**
 * Personal reminders (21 Dec 2026). Private: every query is scoped to the signed-in user.
 * A minute timer sends what is due: early warnings (N days before), the due alert, and a daily nudge while overdue.
 * Alerts go to the bell + pop-up (socket 'notification', type REMINDER) and email.
 */
@Injectable()
export class RemindersService implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger(RemindersService.name);
  private timer: NodeJS.Timeout | null = null;
  private running = false;
  constructor(private prisma: PrismaService, private notes: NotificationsService, private mail: MailService, private roster: ShiftRosterService) {}

  onModuleInit() { if (process.env.NODE_ENV !== 'test') this.timer = setInterval(() => this.sweep().catch((e) => this.log.error(e?.message)), 60000); }
  onModuleDestroy() { if (this.timer) clearInterval(this.timer); }

  parse(text: string) { return parseReminder(text); }

  async list(u: U) {
    const rows = await this.prisma.reminder.findMany({ where: { userId: u.sub, companyId: u.companyId, deletedAt: null }, orderBy: [{ status: 'asc' }, { dueAt: 'asc' }] });
    return rows.map((r) => this.out(r));
  }

  /** Header badge: due today (IST) + overdue. */
  async count(u: U) {
    const end = new Date(istDateKey(new Date()).getTime() + DAY - 330 * 60000);
    const n = await this.prisma.reminder.count({ where: { userId: u.sub, deletedAt: null, status: 'ACTIVE', dueAt: { lt: end } } });
    return { count: n };
  }

  async create(u: U, b: any) {
    const data = this.clean(b);
    const r = await this.prisma.reminder.create({ data: { ...data, companyId: u.companyId, userId: u.sub, nextAlertAt: null, sentKeys: '' } });
    return this.out(await this.schedule(r.id));
  }

  async update(u: U, id: number, b: any) {
    await this.mine(u, id);
    const data = this.clean(b);
    await this.prisma.reminder.update({ where: { id }, data: { ...data, sentKeys: '', snoozedUntil: null, status: 'ACTIVE' } });
    return this.out(await this.schedule(id));
  }

  async remove(u: U, id: number) { await this.mine(u, id); await this.prisma.reminder.update({ where: { id }, data: { deletedAt: new Date(), nextAlertAt: null } }); return { ok: true }; }

  /** Done: a repeating reminder rolls to its next date; a one-off is closed. */
  async done(u: U, id: number) {
    const r = await this.mine(u, id);
    const now = new Date();
    const next = nextOccurrence(r.dueAt, r.repeat, r.repeatEvery, this.days(r.weekDays), now > r.dueAt ? now : r.dueAt);
    if (next) await this.prisma.reminder.update({ where: { id }, data: { dueAt: next, sentKeys: '', snoozedUntil: null, lastDoneAt: now, doneCount: { increment: 1 }, status: 'ACTIVE' } });
    else await this.prisma.reminder.update({ where: { id }, data: { status: 'DONE', lastDoneAt: now, doneCount: { increment: 1 }, nextAlertAt: null, snoozedUntil: null } });
    return this.out(await this.schedule(id));
  }

  async reopen(u: U, id: number) {
    await this.mine(u, id);
    await this.prisma.reminder.update({ where: { id }, data: { status: 'ACTIVE', sentKeys: '' } });
    return this.out(await this.schedule(id));
  }

  /** Snooze: minutes, or "tomorrow" (9 AM IST next day). */
  async snooze(u: U, id: number, b: { minutes?: number; until?: string }) {
    await this.mine(u, id);
    let until: Date;
    if (b.until === 'tomorrow') { const k = istDateKey(new Date()); until = new Date(k.getTime() + DAY + 9 * 3600000 - 330 * 60000); }
    else if (b.until) until = new Date(b.until);
    else until = new Date(Date.now() + Math.min(Math.max(Number(b.minutes) || 10, 1), 7 * 24 * 60) * 60000);
    if (isNaN(until.getTime()) || until <= new Date()) throw new BadRequestException('Pick a time in the future.');
    await this.prisma.reminder.update({ where: { id }, data: { snoozedUntil: until, nextAlertAt: until } });
    return this.out(await this.prisma.reminder.findUnique({ where: { id } }));
  }

  // ── internals ──
  private async mine(u: U, id: number) {
    const r = await this.prisma.reminder.findFirst({ where: { id, userId: u.sub, companyId: u.companyId, deletedAt: null } });
    if (!r) throw new NotFoundException('Reminder not found');
    return r;
  }
  private days(s?: string | null) { return String(s || '').split(',').filter((x) => x !== '').map(Number).filter((x) => x >= 0 && x <= 6); }
  private warns(s?: string | null) { return String(s || '').split(',').map(Number).filter((x) => x > 0 && x <= 365).sort((a, b) => b - a); }

  private clean(b: any) {
    const title = String(b?.title || '').trim().slice(0, 200);
    if (!title) throw new BadRequestException('Add a title.');
    const dueAt = new Date(b?.dueAt);
    if (isNaN(dueAt.getTime())) throw new BadRequestException('Pick a date and time.');
    const repeat = REPEATS.includes(b?.repeat) ? b.repeat : 'NONE';
    const every = repeat === 'EVERY_N_DAYS' ? Math.min(Math.max(Number(b?.repeatEvery) || 1, 1), 3650) : null;
    const wd: number[] = Array.isArray(b?.weekDays) ? b.weekDays.map(Number).filter((x: number) => x >= 0 && x <= 6) : [];
    const warn: number[] = Array.isArray(b?.warnDays) ? Array.from(new Set<number>(b.warnDays.map(Number))).filter((x) => x > 0 && x <= 365).sort((a, z) => z - a).slice(0, 6) : [];
    return {
      title, notes: b?.notes ? String(b.notes).slice(0, 2000) : null,
      category: CATEGORIES.includes(b?.category) ? b.category : 'OTHER',
      dueAt, repeat, repeatEvery: every, weekDays: repeat === 'WEEKLY' ? (wd.length ? wd : [new Date(dueAt.getTime() + 330 * 60000).getUTCDay()]).join(',') : null,
      warnDays: warn.length ? warn.join(',') : null, workdaysOnly: !!b?.workdaysOnly, emailOn: b?.emailOn !== false,
    };
  }

  /** The alerts for the current due date, in time order. Keys make each one send once. */
  private alerts(r: { dueAt: Date; warnDays: string | null }) {
    const list = this.warns(r.warnDays).map((d) => ({ key: `W${d}`, at: new Date(r.dueAt.getTime() - d * DAY), days: d }));
    list.push({ key: 'DUE', at: r.dueAt, days: 0 });
    return list;
  }

  /** Works out nextAlertAt from what has already been sent. */
  private async schedule(id: number) {
    const r = await this.prisma.reminder.findUnique({ where: { id } });
    if (!r) return r;
    if (r.status !== 'ACTIVE' || r.deletedAt) return this.prisma.reminder.update({ where: { id }, data: { nextAlertAt: null } });
    const sent = new Set(r.sentKeys.split(',').filter(Boolean));
    const now = new Date();
    const pending = this.alerts(r).filter((a) => !sent.has(a.key));
    // Early warnings whose date has already passed (e.g. made 3 days before the due date with a 7-day warning) are skipped.
    const skip = pending.filter((a) => a.at <= now && a.key !== 'DUE').map((a) => a.key);
    let next = pending.find((a) => !skip.includes(a.key))?.at || null;
    if (!next && sent.has('DUE')) { // overdue: nudge once a day at the due time of day
      let n = new Date(r.dueAt.getTime() + DAY); while (n <= now) n = new Date(n.getTime() + DAY); next = n;
    }
    if (r.snoozedUntil && r.snoozedUntil > now) next = r.snoozedUntil;
    return this.prisma.reminder.update({ where: { id }, data: { nextAlertAt: next, sentKeys: [...sent, ...skip].join(',') } });
  }

  /** Off day or approved leave for the owner on that IST date (for "workdays only"). */
  private async offOn(userId: number, at: Date) {
    const emp = await this.prisma.employee.findFirst({ where: { userId }, select: { id: true } });
    if (!emp) return false;
    const day = istDateKey(at);
    const leave = await this.prisma.leaveRequest.count({ where: { employeeId: emp.id, status: 'APPROVED', deletedAt: null, startDate: { lte: day }, endDate: { gte: day } } });
    if (leave) return true;
    try { return !!(await this.roster.getEffectiveShift(emp.id, day)).isDayOff; } catch { return false; }
  }

  async sweep() {
    if (this.running) return;
    this.running = true;
    try {
      const now = new Date();
      const due = await this.prisma.reminder.findMany({ where: { status: 'ACTIVE', deletedAt: null, nextAlertAt: { lte: now } }, take: 200, include: { user: { select: { email: true } } } });
      for (const r of due) {
        try { await this.fire(r, now); } catch (e: any) { this.log.warn(`reminder ${r.id}: ${e?.message}`); }
      }
    } finally { this.running = false; }
  }

  private async fire(r: any, now: Date) {
    // Workdays only: hold the alert until the next working day (same time), up to two weeks.
    if (r.workdaysOnly && (await this.offOn(r.userId, now))) {
      let t = new Date(now.getTime() + DAY), k = 0;
      while (k++ < 14 && (await this.offOn(r.userId, t))) t = new Date(t.getTime() + DAY);
      const p = new Date(r.dueAt.getTime() + 330 * 60000);
      const tk = new Date(t.getTime() + 330 * 60000);
      const when = fromIst(tk.getUTCFullYear(), tk.getUTCMonth(), tk.getUTCDate(), p.getUTCHours(), p.getUTCMinutes());
      await this.prisma.reminder.update({ where: { id: r.id }, data: { nextAlertAt: when } });
      return;
    }
    const sent = new Set<string>(r.sentKeys.split(',').filter(Boolean));
    const snoozed = r.snoozedUntil && r.snoozedUntil <= now;
    const pend = this.alerts(r).filter((a) => !sent.has(a.key) && a.at <= now);
    const a = pend[pend.length - 1]; // the latest one due (older missed ones are folded into it)
    const overdue = r.dueAt <= now;
    const left = Math.ceil((r.dueAt.getTime() - now.getTime()) / DAY);
    const when = overdue
      ? (sent.has('DUE') ? `Overdue since ${fmt(r.dueAt)}` : `Due now · ${fmt(r.dueAt)}`)
      : `Due ${left <= 1 ? 'tomorrow' : `in ${left} days`} · ${fmt(r.dueAt)}`;
    const title = `${overdue && sent.has('DUE') ? 'Overdue: ' : ''}${r.title}`;
    await this.notes.createNotification(r.userId, title, when, 'REMINDER', `/reminders?id=${r.id}`, r.companyId);
    if (r.emailOn && r.user?.email && (!sent.has('DUE') || snoozed || pend.length)) {
      const html = `<div style="font-family:Arial,sans-serif;max-width:560px;margin:0 auto;padding:24px;border:1px solid #e2e8f0;border-radius:10px">
        <p style="margin:0 0 6px;color:#64748b;font-size:13px">MIRA reminder · ${esc(r.category.charAt(0) + r.category.slice(1).toLowerCase())}</p>
        <h2 style="margin:0 0 10px;font-size:19px;color:#0f172a">${esc(r.title)}</h2>
        <p style="margin:0 0 6px;font-size:14px;color:${overdue ? '#b91c1c' : '#0f172a'}">${esc(when)}</p>
        ${r.repeat !== 'NONE' ? `<p style="margin:0 0 6px;font-size:13px;color:#64748b">Repeats ${esc(repeatLabel(r.repeat, r.repeatEvery, this.days(r.weekDays)))}</p>` : ''}
        ${r.notes ? `<p style="margin:12px 0 0;font-size:14px;color:#334155;white-space:pre-wrap">${esc(r.notes)}</p>` : ''}
        <p style="margin:18px 0 0;font-size:12px;color:#94a3b8">Only you can see this reminder. Mark it done in MIRA → Reminders.</p></div>`;
      this.mail.sendReminderEmail({ to: r.user.email, subject: `⏰ ${title} · ${when}`, html }).catch((e) => this.log.warn(`reminder mail ${r.id}: ${e?.message}`));
    }
    for (const x of pend) sent.add(x.key);
    await this.prisma.reminder.update({ where: { id: r.id }, data: { sentKeys: [...sent].join(','), snoozedUntil: null } });
    await this.schedule(r.id);
  }

  private out(r: any) {
    if (!r) return r;
    const notes = typeof r.notes === 'string'
      ? r.notes.replace(/https?:\/\/[^\s)]+/g, (u: string) => signIkUrl(u))
      : r.notes;
    return { ...r, notes, weekDays: this.days(r.weekDays), warnDays: this.warns(r.warnDays), repeatText: repeatLabel(r.repeat, r.repeatEvery, this.days(r.weekDays)) };
  }
}
