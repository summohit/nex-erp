import { decryptValue } from '../common/field-crypto';
import { Body, Controller, ForbiddenException, Get, Post, Query, Req, Res, UseGuards, BadRequestException, Param, ParseIntPipe } from '@nestjs/common';
import axios from 'axios';
import { signIkUrl } from '../upload/imagekit-sign';
import { MyDataService } from './my-data.service';
import { RetentionService } from './retention.service';
import { AuthGuard } from '../auth/auth.guard';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { PRIVACY_NOTICE } from './privacy-notice';

/** DPDP Part B (3 Dec 2026): privacy notice consent for everyone with a login. */
@Controller('privacy')
@UseGuards(AuthGuard)
export class PrivacyController {
  constructor(private prisma: PrismaService, private notifications: NotificationsService, private myData: MyDataService, private retention: RetentionService) {}

  // ── DPDP Part E (3 Dec 2026): retention review + breach reports ──
  @Get('retention')
  retentionList(@Req() req) {
    if (!['SUPERADMIN', 'HR'].includes(req.user?.role)) throw new ForbiddenException('Only HR and the Super Admin can review retention.');
    return this.retention.leavers(req.user.companyId);
  }

  @Post('retention/:employeeId/erase')
  eraseLeaver(@Req() req, @Param('employeeId', ParseIntPipe) employeeId: number, @Body() body: { confirm: string }) {
    return this.retention.erase(req.user.companyId, { userId: req.user.sub, role: req.user.role }, employeeId, body?.confirm);
  }

  @Post('breach')
  reportBreach(@Req() req, @Body() body: any) { return this.retention.reportBreach(req.user.companyId, req.user.sub, body); }

  @Get('breach')
  breaches(@Req() req) {
    if (req.user?.role !== 'SUPERADMIN') throw new ForbiddenException('Only the Super Admin sees breach reports.');
    return this.retention.listBreaches(req.user.companyId);
  }

  @Post('breach/:id')
  updateBreach(@Req() req, @Param('id', ParseIntPipe) id: number, @Body() body: any) {
    if (req.user?.role !== 'SUPERADMIN') throw new ForbiddenException('Only the Super Admin updates breach reports.');
    return this.retention.updateBreach(req.user.companyId, id, body);
  }

  // ── DPDP Part D (3 Dec 2026): reveal one masked number (person or Super Admin), logged ──
  @Get('unmask')
  async unmask(@Req() req, @Query('employeeId') employeeIdQ: string, @Query('field') field: string) {
    const fields: Record<string, string> = { panNumber: 'PAN', passportNo: 'Passport', bankAccountNumber: 'Bank account', identificationNo: 'Government ID / Aadhaar', pfNumber: 'PF number', esiNumber: 'ESI number', uanNumber: 'UAN', visaNo: 'Visa number', workPermitNo: 'Work permit' };
    if (!fields[field]) throw new BadRequestException('Unknown field');
    const emp: any = await this.prisma.employee.findFirst({ where: { id: Number(employeeIdQ), companyId: req.user.companyId }, select: { id: true, userId: true, firstName: true, lastName: true, [field]: true } as any });
    if (!emp) throw new BadRequestException('Employee not found');
    if (req.user.role !== 'SUPERADMIN' && emp.userId !== req.user.sub) throw new ForbiddenException('Only the person or the Super Admin can see the full number.');
    await this.logAccess(req, { employeeId: emp.id, action: 'UNMASK', detail: `${fields[field]} of ${emp.firstName} ${emp.lastName || ''}`.trim() });
    return { field, value: decryptValue(emp[field]) || null };
  }

  /**
   * DPDP Part D (3 Dec 2026): open or download one employee document through MIRA.
   * Allowed for the person, HR, Admin and Super Admin. Every open is logged, and
   * images / PDFs carry a watermark with the viewer's name, the time and "Confidential".
   */
  @Get('documents/:id/file')
  async documentFile(@Req() req, @Param('id', ParseIntPipe) id: number, @Query('download') download: string, @Res() res: any) {
    const doc: any = await this.prisma.employeeDocument.findFirst({
      where: { id, employee: { companyId: req.user.companyId } } as any,
      select: { id: true, fileUrl: true, fileName: true, documentType: true, employee: { select: { id: true, userId: true, firstName: true, lastName: true } } } as any,
    });
    if (!doc) throw new BadRequestException('Document not found');
    const own = doc.employee?.userId === req.user.sub;
    if (!own && !['SUPERADMIN', 'HR', 'ADMIN'].includes(req.user.role)) throw new ForbiddenException('You cannot open this document.');
    const dl = download === '1' || download === 'true';
    await this.logAccess(req, { employeeId: doc.employee?.id, action: dl ? 'DOWNLOAD_DOCUMENT' : 'VIEW_DOCUMENT', documentId: doc.id,
      detail: `${doc.documentType || 'Document'} · ${doc.fileName || ''} of ${doc.employee?.firstName || ''} ${doc.employee?.lastName || ''}`.trim() });

    const me = await this.prisma.employee.findFirst({ where: { userId: req.user.sub }, select: { firstName: true, lastName: true } });
    const stamp = `${me ? `${me.firstName} ${me.lastName || ''}`.trim() : req.user.email || 'MIRA user'} · ${new Date(Date.now() + 330 * 60000).toISOString().slice(0, 16).replace('T', ' ')} IST · CONFIDENTIAL`;
    const base = String(doc.fileUrl).split('?')[0];
    const ext = (base.match(/\.([a-z0-9]{2,5})$/i)?.[1] || '').toLowerCase();
    const isImage = ['jpg', 'jpeg', 'png', 'webp', 'gif', 'bmp', 'heic'].includes(ext);
    let url = base;
    if (isImage) {
      // ImageKit draws faint diagonal red text across the image (readable underneath).
      const b64 = Buffer.from(stamp).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
      url = `${base}?tr=w-1600,f-jpg,q-85:l-text,ie-${b64},fs-56,co-DC2626,al-3,rt-N35,lfo-center,l-end`;
    }
    const got = await axios.get(signIkUrl(url), { responseType: 'arraybuffer', timeout: 60000, validateStatus: () => true });
    if (got.status >= 400) throw new BadRequestException('Could not read the document file');
    let bytes: Buffer = Buffer.from(got.data);
    let type = String(got.headers['content-type'] || 'application/octet-stream');
    if (ext === 'pdf' || type.includes('pdf')) {
      try {
        const { PDFDocument, rgb, degrees, StandardFonts } = require('pdf-lib');
        const pdf = await PDFDocument.load(bytes, { ignoreEncryption: true });
        const font = await pdf.embedFont(StandardFonts.HelveticaBold);
        const text = stamp.replace(/[^\x20-\x7E]/g, '');
        for (const page of pdf.getPages()) {
          const { width, height } = page.getSize();
          const size = Math.max(12, Math.min(26, width / 28));
          page.drawText(text, { x: width * 0.08, y: height * 0.35, size, font, color: rgb(0.86, 0.15, 0.15), opacity: 0.22, rotate: degrees(35) });
          page.drawText(text, { x: 24, y: 14, size: 8, font, color: rgb(0.86, 0.15, 0.15), opacity: 0.6 });
        }
        bytes = Buffer.from(await pdf.save());
        type = 'application/pdf';
      } catch { /* an unreadable PDF is sent as it is, still logged */ }
    }
    const safe = String(doc.fileName || `document.${ext || 'bin'}`).replace(/[^\w.\- ]+/g, '_');
    res.set({ 'Content-Type': type, 'Content-Disposition': `${dl ? 'attachment' : 'inline'}; filename="${safe}"`, 'Content-Length': bytes.length, 'Cache-Control': 'no-store' });
    res.end(bytes);
  }

  /** DPDP Part D: the access log — Super Admin only. */
  @Get('access-log')
  async accessLog(@Req() req, @Query('employeeId') employeeId?: string, @Query('action') action?: string, @Query('from') from?: string, @Query('to') to?: string) {
    if (req.user?.role !== 'SUPERADMIN') throw new ForbiddenException('Only the Super Admin can see the access log.');
    const where: any = { companyId: req.user.companyId };
    if (employeeId) where.employeeId = Number(employeeId);
    if (action) where.action = action;
    if (from || to) where.createdAt = { ...(from ? { gte: new Date(from) } : {}), ...(to ? { lte: new Date(to + 'T23:59:59.999Z') } : {}) };
    const rows = await this.prisma.dataAccessLog.findMany({ where, orderBy: { id: 'desc' }, take: 1000 });
    const ids = [...new Set(rows.map((r) => r.employeeId).filter(Boolean))] as number[];
    const emps = ids.length ? await this.prisma.employee.findMany({ where: { id: { in: ids } }, select: { id: true, firstName: true, lastName: true, employeeCode: true } }) : [];
    const name = new Map(emps.map((e) => [e.id, `${e.firstName} ${e.lastName || ''}`.trim() + (e.employeeCode ? ` (${e.employeeCode})` : '')]));
    return rows.map((r) => ({ ...r, subject: r.employeeId ? name.get(r.employeeId) || `#${r.employeeId}` : null }));
  }

  /** Write one line to the access log (never fails the request). */
  async logAccess(req: any, e: { employeeId?: number | null; action: string; documentId?: number | null; detail?: string }) {
    try {
      const me = await this.prisma.employee.findFirst({ where: { userId: req.user.sub }, select: { firstName: true, lastName: true } });
      await this.prisma.dataAccessLog.create({ data: {
        companyId: req.user.companyId, userId: req.user.sub, actorName: me ? `${me.firstName} ${me.lastName || ''}`.trim() : null,
        employeeId: e.employeeId ?? null, action: e.action, documentId: e.documentId ?? null, detail: e.detail ?? null,
        ip: String(req.headers?.['x-forwarded-for'] || req.ip || '').split(',')[0].trim() || null,
      } });
    } catch { /* logging must not block */ }
  }

  /** 7 Dec 2026: who opened MY data (documents, unmasked numbers) — last 20 rows. */
  @Get('my-access-log')
  async myAccessLog(@Req() req) {
    if (!req.user.employeeId) return [];
    return this.prisma.dataAccessLog.findMany({
      where: { companyId: req.user.companyId, employeeId: Number(req.user.employeeId) },
      orderBy: { id: 'desc' }, take: 20,
      select: { id: true, actorName: true, action: true, detail: true, createdAt: true },
    });
  }

  // ── DPDP Part C (3 Dec 2026): My data ──
  @Get('my-data')
  myDataSummary(@Req() req) { return this.myData.summary(req.user.sub); }

  @Get('my-data/pdf')
  async myDataPdf(@Req() req, @Res() res: any) {
    const buf = await this.myData.pdf(req.user.sub);
    res.set({ 'Content-Type': 'application/pdf', 'Content-Disposition': 'attachment; filename="my-data.pdf"', 'Content-Length': buf.length });
    res.end(buf);
  }

  @Get('my-requests')
  myRequests(@Req() req) {
    if (!req.user.employeeId) throw new BadRequestException('Your login is not linked to an employee record');
    return this.myData.myRequests(Number(req.user.employeeId));
  }

  @Post('my-requests')
  newRequest(@Req() req, @Body() body: { kind: string; details: string }) {
    if (!req.user.employeeId) throw new BadRequestException('Your login is not linked to an employee record');
    return this.myData.createRequest(req.user.companyId, Number(req.user.employeeId), body);
  }

  /** The notice in force: the newest published version, else the built-in v1.0. */
  private async current(companyId: number): Promise<{ version: string; en: string; hi: string; publishedAt?: Date | null; publishedByName?: string | null }> {
    const v = await this.prisma.privacyNoticeVersion.findFirst({ where: { companyId }, orderBy: { id: 'desc' } });
    return v ? { version: v.version, en: v.en, hi: v.hi, publishedAt: v.createdAt, publishedByName: v.publishedByName } : { ...PRIVACY_NOTICE, publishedAt: null, publishedByName: null };
  }

  @Get('notice')
  notice(@Req() req) { return this.current(req.user.companyId); }

  /** Super Admin: every published version (newest first). */
  @Get('versions')
  async versions(@Req() req) {
    if (req.user?.role !== 'SUPERADMIN') throw new ForbiddenException('Only the Super Admin manages the privacy notice.');
    const rows = await this.prisma.privacyNoticeVersion.findMany({ where: { companyId: req.user.companyId }, orderBy: { id: 'desc' } });
    const builtIn = { id: 0, version: PRIVACY_NOTICE.version, en: PRIVACY_NOTICE.en, hi: PRIVACY_NOTICE.hi, reason: 'First version (built in)', minor: false, publishedByName: null, createdAt: null };
    return { current: await this.current(req.user.companyId), history: [...rows, builtIn] };
  }

  /** Super Admin: publish. minor = wording fix, same version number, nobody asked again. */
  @Post('versions')
  async publish(@Req() req, @Body() body: { en: string; hi: string; reason: string; minor?: boolean }) {
    if (req.user?.role !== 'SUPERADMIN') throw new ForbiddenException('Only the Super Admin manages the privacy notice.');
    const en = String(body?.en || '').trim(), hi = String(body?.hi || '').trim(), reason = String(body?.reason || '').trim();
    if (en.length < 50 || hi.length < 50) throw new BadRequestException('Both the English and Hindi text are needed.');
    if (!reason) throw new BadRequestException('Say what changed.');
    const cur = await this.current(req.user.companyId);
    const [maj, min] = String(cur.version).split('.').map((n) => Number(n) || 0);
    const version = body?.minor ? cur.version : `${maj}.${min + 1}`;
    const me = await this.prisma.employee.findFirst({ where: { userId: req.user.sub }, select: { firstName: true, lastName: true } });
    await this.prisma.privacyNoticeVersion.create({ data: {
      companyId: req.user.companyId, version, en, hi, reason, minor: !!body?.minor, publishedById: req.user.sub,
      publishedByName: me ? `${me.firstName} ${me.lastName || ''}`.trim() : null,
    } });
    return this.versions(req);
  }

  /** Has this person accepted the current version? */
  @Get('status')
  async status(@Req() req) {
    const version = (await this.current(req.user.companyId)).version;
    const last = await this.prisma.privacyConsent.findFirst({ where: { userId: req.user.sub, version }, orderBy: { id: 'desc' } });
    return { version, accepted: last?.decision === 'ACCEPTED', declined: last?.decision === 'DECLINED', at: last?.createdAt ?? null };
  }

  @Post('consent')
  async consent(@Req() req, @Body() body: { decision: 'ACCEPTED' | 'DECLINED'; language?: string }) {
    const decision = body?.decision;
    if (decision !== 'ACCEPTED' && decision !== 'DECLINED') throw new BadRequestException('Choose accept or decline.');
    const emp = await this.prisma.employee.findFirst({ where: { userId: req.user.sub }, select: { id: true, firstName: true, lastName: true, employeeCode: true } });
    const ip = String(req.headers?.['x-forwarded-for'] || req.ip || '').split(',')[0].trim() || null;
    await this.prisma.privacyConsent.create({ data: {
      companyId: req.user.companyId, userId: req.user.sub, employeeId: emp?.id ?? null, version: (await this.current(req.user.companyId)).version, decision,
      language: body?.language === 'hi' ? 'hi' : 'en', ip, userAgent: String(req.headers?.['user-agent'] || '').slice(0, 300) || null,
    } });
    if (decision === 'DECLINED') {
      const who = emp ? `${emp.firstName} ${emp.lastName || ''}`.trim() + (emp.employeeCode ? ` (${emp.employeeCode})` : '') : `User #${req.user.sub}`;
      await this.notifications.notifyApprovers({
        companyId: req.user.companyId, roles: ['HR', 'SUPERADMIN'], excludeUserId: req.user.sub,
        title: 'Privacy notice declined', message: `${who} declined the privacy notice v${(await this.current(req.user.companyId)).version} and cannot use MIRA until they accept. Please talk to them.`,
        type: 'ACTION_REQUIRED', linkUrl: '/settings/privacy-consents',
      }).catch(() => undefined);
    }
    return this.status(req);
  }

  /** Super Admin / HR: everyone's answer to the current version. */
  @Get('report')
  async report(@Req() req, @Query('version') wanted?: string) {
    if (!['SUPERADMIN', 'HR'].includes(req.user?.role)) throw new ForbiddenException('Only HR and the Super Admin can see consent records.');
    const users = await this.prisma.user.findMany({
      where: { companyId: req.user.companyId, status: 'ACTIVE' } as any,
      select: {
        id: true,
        email: true,
        role: true,
        employee: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            employeeCode: true,
            avatarUrl: true,
            designation: { select: { name: true } },
            department: { select: { name: true } },
          },
        },
      } as any,
    }) as any[];
    const current = (await this.current(req.user.companyId)).version;
    const version = String(wanted || current);
    const all = await this.prisma.privacyNoticeVersion.findMany({ where: { companyId: req.user.companyId }, select: { version: true } });
    const versions = [...new Set([current, ...all.map((v) => v.version), PRIVACY_NOTICE.version])].sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
    const rows = await this.prisma.privacyConsent.findMany({ where: { companyId: req.user.companyId, version }, orderBy: { id: 'asc' } });
    const last = new Map<number, any>(); for (const r of rows) last.set(r.userId, r);
    return {
      version, current, versions,
      people: users.map((u) => { const c = last.get(u.id); return {
        userId: u.id,
        employeeId: u.employee?.id ?? null,
        name: u.employee ? `${u.employee.firstName} ${u.employee.lastName || ''}`.trim() : u.email,
        code: u.employee?.employeeCode || null,
        avatarUrl: u.employee?.avatarUrl || null,
        designation: u.employee?.designation?.name || null,
        department: u.employee?.department?.name || null,
        role: u.role,
        status: c ? c.decision : 'PENDING',
        at: c?.createdAt ?? null,
        language: c?.language ?? null,
        ip: c?.ip ?? null,
      }; }),
    };
  }
}
