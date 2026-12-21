import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { LettersService } from '../letters/letters.service';
import { MailService } from '../mail/mail.service';
import { storeUploadedFile } from '../upload/store-uploaded-file';

export interface LhUser { sub: number; companyId: number; role?: string }

/** Decided 21 Dec 2026: Super Admin only. */
const assertSuper = (u: LhUser) => {
  if (!['SUPERADMIN', 'SUPER_ADMIN'].includes(String(u.role || '').toUpperCase())) throw new ForbiddenException('Only Super Admin can use the letterhead.');
};
const esc = (x: any) => String(x ?? '').replace(/[<>&"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' } as any)[c]);

/** Short code for a department in the ref no: HR, FIN, SALES… else initials. */
export function deptCode(name: string) {
  const n = String(name || '').trim();
  const l = n.toLowerCase();
  const known: [RegExp, string][] = [[/human resource|^hr\b/, 'HR'], [/finance|account/, 'FIN'], [/^admin/, 'ADMIN'], [/sales/, 'SALES'], [/delivery/, 'DEL'], [/purchase|procure/, 'PUR'], [/marketing/, 'MKT'], [/software|develop|tech/, 'TECH'], [/support|helpdesk/, 'SUP'], [/legal/, 'LEGAL'], [/operation/, 'OPS']];
  const hit = known.find(([r]) => r.test(l));
  if (hit) return hit[1];
  const words = n.split(/[^A-Za-z0-9]+/).filter(Boolean);
  return (words.length > 1 ? words.map((w) => w[0]).join('') : (words[0] || 'GEN').slice(0, 4)).toUpperCase().slice(0, 5);
}

/**
 * Letterhead generator (21 Dec 2026). Free-form official letters on the company letterhead,
 * reference CES/<DEPT>/<YEAR>/001 per department per year; numbers are never reused.
 */
@Injectable()
export class LetterheadsService {
  constructor(private prisma: PrismaService, private letters: LettersService, private mail: MailService) {}

  private async prefix(companyId: number) {
    const c: any = await this.prisma.company.findUnique({ where: { id: companyId } });
    const name = String(c?.name || 'CES');
    // "CES Tech" / "CES Pvt Ltd" → CES
    return (name.split(/\s+/)[0] || 'CES').replace(/[^A-Za-z0-9]/g, '').toUpperCase().slice(0, 6) || 'CES';
  }
  private async dept(companyId: number, departmentId: number) {
    const d = await this.prisma.department.findFirst({ where: { id: departmentId, companyId } });
    if (!d) throw new BadRequestException('Pick a department.');
    return d;
  }
  private format(prefix: string, code: string, year: number, n: number) { return `${prefix}/${code}/${year}/${String(n).padStart(3, '0')}`; }

  async departments(u: LhUser) {
    assertSuper(u);
    const rows = await this.prisma.department.findMany({ where: { companyId: u.companyId, isActive: true }, orderBy: { name: 'asc' }, select: { id: true, name: true } });
    return rows.map((d) => ({ ...d, code: deptCode(d.name) }));
  }

  /** Preview only; the real number is taken when the letter is saved. */
  async nextRef(u: LhUser, departmentId: number) {
    assertSuper(u);
    const d = await this.dept(u.companyId, departmentId);
    const year = new Date().getFullYear();
    const seq = await this.prisma.letterheadSequence.findUnique({ where: { companyId_departmentId_year: { companyId: u.companyId, departmentId, year } } });
    return { refNo: this.format(await this.prefix(u.companyId), deptCode(d.name), year, (seq?.lastNumber ?? 0) + 1) };
  }

  async list(u: LhUser, q: { departmentId?: number; search?: string; from?: string; to?: string }) {
    assertSuper(u);
    const where: any = { companyId: u.companyId, deletedAt: null };
    if (q.departmentId) where.departmentId = q.departmentId;
    if (q.search?.trim()) where.OR = [{ title: { contains: q.search.trim(), mode: 'insensitive' } }, { refNo: { contains: q.search.trim(), mode: 'insensitive' } }, { toName: { contains: q.search.trim(), mode: 'insensitive' } }];
    if (q.from || q.to) where.letterDate = { ...(q.from ? { gte: new Date(q.from) } : {}), ...(q.to ? { lte: new Date(q.to) } : {}) };
    const rows = await this.prisma.letterhead.findMany({ where, orderBy: { id: 'desc' }, take: 1000 });
    return this.decorate(u, rows);
  }

  private async decorate(u: LhUser, rows: any[]) {
    const deptIds = [...new Set(rows.map((r) => r.departmentId))];
    const userIds = [...new Set(rows.map((r) => r.createdById))];
    const [depts, emps] = await Promise.all([
      this.prisma.department.findMany({ where: { id: { in: deptIds } }, select: { id: true, name: true } }),
      this.prisma.employee.findMany({ where: { userId: { in: userIds } }, select: { userId: true, firstName: true, lastName: true } }),
    ]);
    return rows.map((r) => ({
      ...r,
      department: depts.find((d) => d.id === r.departmentId)?.name || '',
      createdBy: (() => { const e = emps.find((x) => x.userId === r.createdById); return e ? `${e.firstName || ''} ${e.lastName || ''}`.trim() : ''; })(),
    }));
  }

  async one(u: LhUser, id: number) {
    assertSuper(u);
    const r = await this.prisma.letterhead.findFirst({ where: { id, companyId: u.companyId, deletedAt: null } });
    if (!r) throw new NotFoundException('Letter not found');
    return (await this.decorate(u, [r]))[0];
  }

  private clean(body: any) {
    const title = String(body?.title || '').trim();
    if (!title) throw new BadRequestException('Enter the letter name.');
    const html = String(body?.body || '').trim();
    if (!html.replace(/<[^>]*>/g, '').trim()) throw new BadRequestException('Write the letter.');
    return {
      title: title.slice(0, 200), body: html,
      letterDate: body?.letterDate ? new Date(body.letterDate) : new Date(),
      toName: String(body?.toName || '').trim().slice(0, 200) || null,
      toAddress: String(body?.toAddress || '').trim().slice(0, 1000) || null,
      signatory: String(body?.signatory || '').trim().slice(0, 120) || null,
      signatoryTitle: String(body?.signatoryTitle || '').trim().slice(0, 120) || null,
      signatureId: Number(body?.signatureId) || null,
    };
  }

  /** The ref no is taken inside one transaction, so two people saving at once never get the same number. */
  async create(u: LhUser, body: any) {
    assertSuper(u);
    const departmentId = Number(body?.departmentId);
    const d = await this.dept(u.companyId, departmentId);
    const data = this.clean(body);
    if (data.signatureId) await this.signature(u.companyId, data.signatureId);
    const year = new Date().getFullYear();
    const prefix = await this.prefix(u.companyId);
    const row = await this.prisma.$transaction(async (tx) => {
      const seq = await tx.letterheadSequence.upsert({
        where: { companyId_departmentId_year: { companyId: u.companyId, departmentId, year } },
        create: { companyId: u.companyId, departmentId, year, lastNumber: 1 },
        update: { lastNumber: { increment: 1 } },
      });
      return tx.letterhead.create({ data: { ...data, companyId: u.companyId, departmentId, refNo: this.format(prefix, deptCode(d.name), year, seq.lastNumber), createdById: u.sub } });
    });
    return this.one(u, row.id);
  }

  /** Ref no and department never change. */
  async update(u: LhUser, id: number, body: any) {
    await this.one(u, id);
    const data = this.clean(body);
    if (data.signatureId) await this.signature(u.companyId, data.signatureId);
    await this.prisma.letterhead.update({ where: { id }, data });
    return this.one(u, id);
  }

  async remove(u: LhUser, id: number) {
    await this.one(u, id);
    await this.prisma.letterhead.update({ where: { id }, data: { deletedAt: new Date() } });
    return { ok: true };
  }

  /** The letter's inner HTML (ref, date, to, subject, body, sign-off). Used for the PDF and the live preview. */
  private async letterHtml(companyId: number, r: { refNo: string; title: string; body: string; letterDate: any; toName?: string | null; toAddress?: string | null; signatory?: string | null; signatoryTitle?: string | null; signatureId?: number | null }) {
    const sig = r.signatureId ? await this.prisma.letterheadSignature.findFirst({ where: { id: r.signatureId, companyId } }) : null;
    const img = sig ? await this.letters.imageDataUri(sig.imageUrl) : null;
    const d = r.letterDate ? new Date(r.letterDate) : new Date();
    const date = (isNaN(+d) ? new Date() : d).toLocaleDateString('en-GB', { day: '2-digit', month: 'long', year: 'numeric' });
    const to = r.toName || r.toAddress
      ? `<p style="margin:0 0 14px">To,<br>${r.toName ? `<b>${esc(r.toName)}</b><br>` : ''}${esc(r.toAddress || '').replace(/\n/g, '<br>')}</p>` : '';
    const name = r.signatory || sig?.name || '';
    const title = r.signatoryTitle || sig?.designation || '';
    const sign = `<div class="sign-block" style="margin-top:22px">
      <p style="margin:0 0 4px">Yours sincerely,</p>
      ${img ? `<div style="margin:4px 0"><img src="${img}" style="max-height:80px;max-width:180px"></div>` : '<div style="height:36px"></div>'}
      ${name ? `<p style="margin:0"><b>${esc(name)}</b></p>` : ''}${title ? `<p style="margin:0">${esc(title)}</p>` : ''}
    </div>`;
    return `<table style="width:100%;margin:0 0 16px;font-size:10.5pt;border-collapse:collapse"><tr>
        <td><b>Ref:</b> ${esc(r.refNo)}</td><td style="text-align:right"><b>Date:</b> ${esc(date)}</td></tr></table>
      ${to}<p style="margin:0 0 12px"><b>Subject: ${esc(r.title)}</b></p>${r.body || ''}${sign}`;
  }

  private async render(u: LhUser, r: any) {
    // Our own sign-off block replaces the default company stamp.
    const out = await this.letters.officialPdf(u.companyId, await this.letterHtml(u.companyId, r), r.title, { noStamp: true });
    return { ...out, fileName: `${String(r.refNo).replace(/\//g, '-')}-${String(r.title).replace(/[^\w]+/g, '-').slice(0, 60)}.${out.isPdf ? 'pdf' : 'html'}` };
  }

  async pdf(u: LhUser, id: number) { return this.render(u, await this.one(u, id)); }

  /**
   * Live preview of an unsaved letter (21 Dec 2026): one HTML page that looks like the PDF
   * (same header, body styles and footer), drawn in an iframe while typing.
   */
  async previewHtml(u: LhUser, body: any) {
    assertSuper(u);
    let refNo = String(body?.refNo || '').trim();
    if (!refNo && body?.departmentId) refNo = (await this.nextRef(u, Number(body.departmentId)).catch(() => ({ refNo: '' }))).refNo;
    const r = {
      refNo: refNo || 'CES/—/' + new Date().getFullYear() + '/—', title: String(body?.title || '').trim() || 'Letter subject',
      body: String(body?.body || ''), letterDate: body?.letterDate, toName: body?.toName, toAddress: body?.toAddress,
      signatory: body?.signatory, signatoryTitle: body?.signatoryTitle, signatureId: Number(body?.signatureId) || null,
    };
    const { html, header, footer } = await this.letters.officialHtml(u.companyId, await this.letterHtml(u.companyId, r), r.title, { noStamp: true });
    const clean = (x: string) => x.replace(/<span class="pageNumber"><\/span>/, '1').replace(/<span class="totalPages"><\/span>/, '1');
    // A4 sheet: header and footer sit inside the page; Chrome's print header/footer is drawn by puppeteer only.
    return html
      .replace('</style>', `html{background:#e5e7eb}body{width:210mm;min-height:297mm;margin:16px auto;background:#fff;box-shadow:0 4px 18px rgba(0,0,0,.12);box-sizing:border-box;padding:8mm 12mm;position:relative}
        .wm{position:absolute}.pv-head{margin:0 -12mm 14px}.pv-foot{margin:auto -12mm 0;padding-top:24px}
        body{display:flex;flex-direction:column}.page{flex:0 0 auto}
        @media (max-width:860px){body{zoom:.85}}@media (max-width:740px){body{zoom:.72}}@media (max-width:620px){body{zoom:.6}}@media (max-width:500px){body{zoom:.48}}</style>`)
      .replace(/<body>/, `<body><div class="pv-head">${header}</div>`)
      .replace(/<\/body>/, `<div class="pv-foot">${clean(footer)}</div></body>`);
  }

  // ── email ──────────────────────────────────────────────────────────

  async send(u: LhUser, id: number, body: any) {
    const r = await this.one(u, id);
    const isEmail = (x: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(x);
    const list = (v: any) => [...new Set((Array.isArray(v) ? v : String(v || '').split(/[,;\s]+/)).map((x: any) => String(x).trim().toLowerCase()).filter(Boolean))] as string[];
    const to = list(body?.to), cc = list(body?.cc), bcc = list(body?.bcc);
    if (!to.length) throw new BadRequestException('Add at least one email in To.');
    const bad = [...to, ...cc, ...bcc].find((x) => !isEmail(x));
    if (bad) throw new BadRequestException(`"${bad}" is not a valid email address.`);
    if (to.length + cc.length + bcc.length > 50) throw new BadRequestException('Up to 50 recipients in total.');
    const replyTo = String(body?.replyTo || '').trim();
    if (replyTo && !isEmail(replyTo)) throw new BadRequestException('Reply-to is not a valid email address.');
    const company: any = await this.prisma.company.findUnique({ where: { id: u.companyId }, select: { name: true } });
    const companyName = company?.name || 'CES Tech';
    const subject = String(body?.subject || '').trim().slice(0, 250) || `${r.title} — ${r.refNo}`;
    const msg = String(body?.message || '').trim().slice(0, 10000);
    const html = `<div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto;padding:24px;color:#334155;font-size:14.5px;line-height:1.6">
      ${msg ? esc(msg).replace(/\n/g, '<br>') : `Dear Sir/Madam,<br><br>Please find attached <b>${esc(r.title)}</b> (Ref: ${esc(r.refNo)}).<br><br>Regards,<br>${esc(companyName)}`}
      <div style="margin-top:18px;padding:10px 12px;border:1px solid #e2e8f0;border-radius:8px;font-size:12.5px;color:#64748b">📎 ${esc(r.refNo)} · ${esc(r.title)} (PDF attached)</div></div>`;
    const { buffer, isPdf, fileName } = await this.render(u, r);
    const log = (status: string, error?: string) => this.prisma.auditLog.create({ data: {
      companyId: u.companyId, actorId: u.sub, action: 'LETTERHEAD_EMAILED', entityType: 'Letterhead', entityId: String(id),
      newValue: { to, cc, bcc, subject, status, ...(error ? { error } : {}) } as any,
    } }).catch(() => undefined);
    try {
      await this.mail.sendLetterheadEmail({ to, cc, bcc, replyTo: replyTo || undefined, subject, html, companyName, pdf: buffer, fileName, isPdf });
    } catch (e: any) {
      await log('FAILED', String(e?.message || 'Mail server error').slice(0, 300));
      throw new BadRequestException('The email could not be sent. Please try again.');
    }
    await log('SENT');
    return { ok: true, history: await this.emails(u, id) };
  }

  async emails(u: LhUser, id: number) {
    assertSuper(u);
    const rows = await this.prisma.auditLog.findMany({
      where: { companyId: u.companyId, action: 'LETTERHEAD_EMAILED', entityType: 'Letterhead', entityId: String(id) },
      orderBy: { createdAt: 'desc' }, take: 20,
    });
    return rows.map((x: any) => ({ at: x.createdAt, ...(x.newValue || {}) }));
  }

  // ── saved signatures / stamps ──────────────────────────────────────

  private async signature(companyId: number, id: number) {
    const s = await this.prisma.letterheadSignature.findFirst({ where: { id, companyId, deletedAt: null } });
    if (!s) throw new BadRequestException('That signature is no longer available.');
    return s;
  }
  async signatures(u: LhUser) {
    assertSuper(u);
    return this.prisma.letterheadSignature.findMany({ where: { companyId: u.companyId, deletedAt: null }, orderBy: { name: 'asc' } });
  }
  async addSignature(u: LhUser, body: any, file: Express.Multer.File | undefined, req: any) {
    assertSuper(u);
    if (!file) throw new BadRequestException('Choose an image (PNG with a clear background works best).');
    if (!/^image\/(png|jpe?g|webp)$/.test(file.mimetype)) throw new BadRequestException('Use a PNG, JPG or WebP image.');
    if (file.size > 2 * 1024 * 1024) throw new BadRequestException('The image can be up to 2 MB.');
    const name = String(body?.name || '').trim();
    if (!name) throw new BadRequestException('Give it a name, for example "Suraj Sharma signature".');
    const stored = await storeUploadedFile(file, 'letterhead-signatures', req);
    return this.prisma.letterheadSignature.create({ data: { companyId: u.companyId, name: name.slice(0, 120), designation: String(body?.designation || '').trim().slice(0, 120) || null, imageUrl: stored.url, createdById: u.sub } });
  }
  async removeSignature(u: LhUser, id: number) {
    assertSuper(u);
    await this.signature(u.companyId, id);
    await this.prisma.letterheadSignature.update({ where: { id }, data: { deletedAt: new Date() } });
    return { ok: true };
  }
}
