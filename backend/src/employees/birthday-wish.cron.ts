import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { MailService } from '../mail/mail.service';
import { istDateKey, istHour } from '../common/timezone.util';

/** Wishes go out from this IST hour, and not after LAST_HOUR (no late-night wishes after a restart). */
const SEND_HOUR = 9;
const LAST_HOUR = 20;
const ACTION = 'BIRTHDAY_WISH_EMAIL';

/**
 * 10 Dec 2026: automatic birthday email from the company at 9 AM IST to every
 * active person whose birthday is today (29 Feb birthdays on 28 Feb in other
 * years). Each send is written to AuditLog, so a person gets one wish a year
 * even if the backend restarts during the day.
 */
@Injectable()
export class BirthdayWishCron implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(BirthdayWishCron.name);
  private timer: NodeJS.Timeout;
  private running = false;
  private lastRunDateKey: string | null = null;

  constructor(private prisma: PrismaService, private mail: MailService) {}

  onModuleInit() {
    // Only the live server sends: a local backend points at the same database
    // and must never email real people.
    if (!/^https:\/\//.test(process.env.APP_URL || '') || /localhost/.test(process.env.APP_URL || '')) return;
    this.timer = setInterval(() => this.tick(), 60 * 1000);
  }
  onModuleDestroy() { if (this.timer) clearInterval(this.timer); }

  private tick() {
    const now = new Date();
    const h = istHour(now);
    if (h < SEND_HOUR || h > LAST_HOUR || this.running) return;
    const key = istDateKey(now).toISOString();
    if (this.lastRunDateKey === key) return;
    this.running = true;
    this.sendToday(istDateKey(now))
      .then(() => { this.lastRunDateKey = key; })
      .catch((e) => this.logger.error(`Birthday wishes failed: ${e.message}`))
      .finally(() => { this.running = false; });
  }

  async sendToday(today: Date) {
    const y = today.getUTCFullYear(), m = today.getUTCMonth(), d = today.getUTCDate();
    const leap = new Date(Date.UTC(y, 1, 29)).getUTCMonth() === 1;
    const people = await this.prisma.employee.findMany({
      where: { dateOfBirth: { not: null }, offboardingStatus: { not: 'SEPARATED' }, user: { status: 'ACTIVE' } },
      select: { id: true, companyId: true, firstName: true, dateOfBirth: true, user: { select: { email: true } }, company: { select: { name: true, logoUrl: true } } },
    });
    const todays = people.filter((p) => {
      const b = new Date(p.dateOfBirth as Date);
      const bm = b.getUTCMonth(), bd = b.getUTCDate();
      if (bm === 1 && bd === 29 && !leap) return m === 1 && d === 28;
      return bm === m && bd === d;
    });
    for (const p of todays) {
      const entityId = `${p.id}-${y}`;
      const done = await this.prisma.auditLog.findFirst({ where: { action: ACTION, entityType: 'Employee', entityId }, select: { id: true } });
      if (done || !p.user?.email) continue;
      const ok = await this.mail.sendBirthdayEmail({ to: p.user.email, firstName: p.firstName || 'there', companyName: p.company?.name || 'CES', logoUrl: p.company?.logoUrl });
      if (ok) await this.prisma.auditLog.create({ data: { companyId: p.companyId, action: ACTION, entityType: 'Employee', entityId, newValue: { to: p.user.email } } });
    }
    if (todays.length) this.logger.log(`Birthday wishes: ${todays.length} today`);
  }
}
