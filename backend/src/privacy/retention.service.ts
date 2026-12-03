import { BadRequestException, ForbiddenException, Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import axios from 'axios';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { MailService } from '../mail/mail.service';

/**
 * DPDP Part E (3 Dec 2026).
 * Retention: a leaver's personal data is kept 8 years after their last working day.
 * After that HR (or the Super Admin) reviews and approves; documents are deleted and
 * personal fields anonymised. Payroll records stay (accounts), linked to the code only.
 * Breach: anyone can report a suspected breach; the Super Admin is alerted at once.
 */
export const KEEP_YEARS = 8;
const ERASE_FIELDS = ['phone', 'personalEmail', 'address', 'city', 'state', 'zipCode', 'dateOfBirth', 'panNumber', 'passportNo', 'bankAccountNumber', 'ifscCode', 'bankName',
  'identificationNo', 'pfNumber', 'esiNumber', 'uanNumber', 'visaNo', 'workPermitNo', 'spouseName', 'spouseBirthdate', 'avatarUrl', 'placeOfBirthCity', 'placeOfBirthCountry',
  'maritalStatus', 'about', 'slackId', 'kioskPin', 'biometricCode', 'gstin'];

@Injectable()
export class RetentionService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(RetentionService.name);
  private timer: any = null;
  constructor(private prisma: PrismaService, private notifications: NotificationsService, private mail: MailService) {}

  onModuleInit() {
    // Once a day: on the 1st of the month, tell HR and the Super Admin if anyone is due.
    this.timer = setInterval(() => { if (new Date().getDate() === 1 && new Date().getHours() === 9) this.monthlyReminder().catch(() => undefined); }, 60 * 60 * 1000);
  }
  onModuleDestroy() { if (this.timer) clearInterval(this.timer); }

  private addYears(d: Date, y: number) { const x = new Date(d); x.setFullYear(x.getFullYear() + y); return x; }

  /** Everyone who has left, with their last working day and when their data may be erased. */
  async leavers(companyId: number) {
    const people: any[] = await this.prisma.employee.findMany({
      where: { companyId, isCompanyAccount: false, OR: [{ offboardingStatus: 'SEPARATED' }, { user: { status: { not: 'ACTIVE' } } }] } as any,
      select: { id: true, firstName: true, lastName: true, employeeCode: true, avatarUrl: true, user: { select: { status: true, updatedAt: true } },
        documents: { select: { id: true, documentType: true, fileName: true, fileUrl: true, createdAt: true }, orderBy: { id: 'desc' } },
        resignations: { select: { separatedAt: true, approvedLastWorkingDay: true, intendedLastWorkingDay: true }, orderBy: { id: 'desc' }, take: 1 } } as any,
    });
    const fnf = await this.prisma.fnfSettlement.findMany({ where: { employeeId: { in: people.map((p) => p.id) } }, select: { employeeId: true, lastWorkingDay: true } });
    const erased = await this.prisma.dataErasure.findMany({ where: { companyId }, select: { employeeId: true, createdAt: true, approvedByName: true } });
    const now = new Date(); const soon = this.addYears(now, 1);
    return people.map((p) => {
      const r = p.resignations?.[0];
      const f = fnf.find((x) => x.employeeId === p.id);
      const known = r?.separatedAt || r?.approvedLastWorkingDay || f?.lastWorkingDay || null;
      const lastDay: Date = known ? new Date(known) : new Date(p.user?.updatedAt || now);
      const eraseOn = this.addYears(lastDay, KEEP_YEARS);
      const done = erased.find((e) => e.employeeId === p.id);
      return {
        employeeId: p.id, name: `${p.firstName} ${p.lastName || ''}`.trim(), code: p.employeeCode, avatarUrl: p.avatarUrl || null,
        documents: (p.documents || []).map((d: any) => ({ id: d.id, type: d.documentType, name: d.fileName, url: d.fileUrl, uploaded: d.createdAt })), lastDay, lastDayEstimated: !known, eraseOn,
        status: done ? 'ERASED' : eraseOn <= now ? 'DUE' : eraseOn <= soon ? 'SOON' : 'KEEP',
        erasedAt: done?.createdAt ?? null, erasedBy: done?.approvedByName ?? null,
      };
    }).sort((a, b) => +new Date(a.eraseOn) - +new Date(b.eraseOn));
  }

  async erase(companyId: number, actor: { userId: number; role: string }, employeeId: number, confirmCode: string) {
    if (!['SUPERADMIN', 'HR'].includes(actor.role)) throw new ForbiddenException('Only HR or the Super Admin can approve erasure.');
    const row = (await this.leavers(companyId)).find((x) => x.employeeId === employeeId);
    if (!row) throw new BadRequestException('This person is not a leaver.');
    if (row.status === 'ERASED') throw new BadRequestException('Already erased.');
    if (row.status !== 'DUE') throw new BadRequestException(`Not due yet — data is kept until ${new Date(row.eraseOn).toDateString()}.`);
    if (String(confirmCode || '').trim().toUpperCase() !== String(row.code || row.employeeId).toUpperCase()) throw new BadRequestException('Type the employee ID to confirm.');
    const docs = await this.prisma.employeeDocument.findMany({ where: { employeeId }, select: { id: true, fileUrl: true } });
    let deleted = 0;
    const key = process.env.IMAGEKIT_PRIVATE_KEY, ep = (process.env.IMAGEKIT_URL_ENDPOINT || '').replace(/\/?$/, '/');
    const auth = { Authorization: 'Basic ' + Buffer.from((key || '') + ':').toString('base64') };
    for (const d of docs) {
      try {
        const filePath = '/' + String(d.fileUrl).split('?')[0].replace(ep, '');
        const name = filePath.split('/').pop(); const folder = filePath.slice(0, filePath.lastIndexOf('/')) || '/';
        const r = await axios.get('https://api.imagekit.io/v1/files', { headers: auth, params: { path: folder, searchQuery: `name = "${name}"`, limit: 5 } });
        const f = (r.data || []).find((y: any) => y.filePath === filePath);
        if (f) { await axios.delete(`https://api.imagekit.io/v1/files/${f.fileId}`, { headers: auth }); deleted++; }
      } catch (e: any) { this.logger.warn(`Could not delete file of document ${d.id}: ${e?.message}`); }
    }
    const me = await this.prisma.employee.findFirst({ where: { userId: actor.userId }, select: { firstName: true, lastName: true } });
    const blank: any = Object.fromEntries(ERASE_FIELDS.map((f) => [f, null]));
    await this.prisma.$transaction(async (tx) => {
      await tx.employeeDocument.deleteMany({ where: { employeeId } });
      const emp: any = await tx.employee.update({ where: { id: employeeId }, data: { ...blank, firstName: 'Former employee', lastName: row.code || String(employeeId) } as any, select: { userId: true } });
      if (emp.userId) await tx.user.update({ where: { id: emp.userId }, data: { email: `erased-${emp.userId}@erased.invalid` } as any });
      await tx.dataErasure.create({ data: { companyId, employeeId, employeeCode: row.code, approvedById: actor.userId, approvedByName: me ? `${me.firstName} ${me.lastName || ''}`.trim() : null,
        documentsDeleted: deleted, detail: `${docs.length} document(s) removed (${deleted} files deleted from storage); personal fields anonymised; payroll records kept.` } });
    });
    return this.leavers(companyId);
  }

  async monthlyReminder() {
    const companies = await this.prisma.company.findMany({ select: { id: true } });
    for (const c of companies) {
      const due = (await this.leavers(c.id)).filter((x) => x.status === 'DUE');
      if (!due.length) continue;
      await this.notifications.notifyApprovers({ companyId: c.id, roles: ['HR', 'SUPERADMIN'], title: 'Data due for erasure',
        message: `${due.length} former employee(s) passed the ${KEEP_YEARS}-year keep period. Review and approve erasure.`, type: 'ACTION_REQUIRED', linkUrl: '/settings/data-retention' }).catch(() => undefined);
    }
  }

  // ── Breach reports ──
  async reportBreach(companyId: number, userId: number, body: any) {
    const title = String(body?.title || '').trim(), description = String(body?.description || '').trim();
    if (title.length < 5 || description.length < 10) throw new BadRequestException('Give a short title and describe what happened.');
    const me = await this.prisma.employee.findFirst({ where: { userId }, select: { firstName: true, lastName: true } });
    const by = me ? `${me.firstName} ${me.lastName || ''}`.trim() : `User #${userId}`;
    const r = await this.prisma.dataBreachReport.create({ data: {
      companyId, reportedById: userId, reportedByName: by, title, description, discoveredAt: body?.discoveredAt ? new Date(body.discoveredAt) : new Date(),
      dataAffected: String(body?.dataAffected || '').trim() || null, peopleAffected: String(body?.peopleAffected || '').trim() || null,
      checklist: { contained: false, assessed: false, boardInformed: false, peopleInformed: false, lessons: false } as any,
    } });
    await this.notifications.notifyApprovers({ companyId, roles: ['SUPERADMIN'], title: 'Suspected data breach reported',
      message: `${by}: ${title}. The DPDP Act expects the Data Protection Board and affected people to be told without delay (aim for 72 hours).`,
      type: 'ACTION_REQUIRED', linkUrl: '/settings/data-breaches' }).catch(() => undefined);
    const admins = await this.prisma.user.findMany({ where: { companyId, role: 'SUPERADMIN', status: 'ACTIVE' } as any, select: { email: true } });
    for (const a of admins) await this.mail.sendActionEmail(a.email, `Suspected data breach: ${title}`, 'Suspected data breach', `${by} reported: ${description.slice(0, 500)}`, '/settings/data-breaches', 'Open the report').catch(() => undefined);
    return r;
  }
  listBreaches(companyId: number) { return this.prisma.dataBreachReport.findMany({ where: { companyId }, orderBy: { id: 'desc' } }); }
  async updateBreach(companyId: number, id: number, body: any) {
    const r = await this.prisma.dataBreachReport.findFirst({ where: { id, companyId } });
    if (!r) throw new BadRequestException('Report not found');
    const status = ['OPEN', 'INVESTIGATING', 'NOTIFIED', 'CLOSED'].includes(body?.status) ? body.status : r.status;
    return this.prisma.dataBreachReport.update({ where: { id }, data: { status, checklist: body?.checklist ?? r.checklist ?? undefined, notes: body?.notes ?? r.notes } as any });
  }
}
