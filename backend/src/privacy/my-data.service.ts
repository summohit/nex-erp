import { decryptFields } from '../common/field-crypto';
import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { TicketsService } from '../tickets/tickets.service';
import { MailService } from '../mail/mail.service';
import { getChromeExecutablePath, getLogoDataUri } from '../payroll/pdf.service';

/** DPDP Part C (3 Dec 2026): each person's own data, download and rights requests. */
export const PRIVACY_REQUEST_PREFIX = 'Data privacy request';
const KINDS: Record<string, string> = {
  CORRECT: 'Correct my data',
  ERASE: 'Erase my data',
  WITHDRAW: 'Withdraw my consent',
  COPY: 'Send me a copy of my data',
  OTHER: 'Other privacy question',
};
const GRIEVANCE_EMAIL = 'hr@ces-pl.com';
const esc = (v: any) => String(v ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));
const d = (v: any) => (v ? new Date(v).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '—');

@Injectable()
export class MyDataService {
  constructor(private prisma: PrismaService, private tickets: TicketsService, private mail: MailService) {}

  async summary(userId: number) {
    const e: any = await this.prisma.employee.findFirst({
      where: { userId },
      include: {
        user: { select: { email: true, role: true } },
        department: { select: { name: true } }, designation: { select: { name: true } }, branch: { select: { name: true } },
        manager: { select: { firstName: true, lastName: true } },
        documents: { select: { id: true, documentType: true, fileName: true, fileUrl: true, createdAt: true }, orderBy: { id: 'desc' } },
      } as any,
    });
    if (!e) throw new NotFoundException('Your login is not linked to an employee record');
    Object.assign(e, decryptFields(e)); // stored encrypted (4 Dec 2026)
    const year = new Date().getFullYear();
    const [balances, attendance, payslips, consents] = await Promise.all([
      this.prisma.leaveBalance.findMany({ where: { employeeId: e.id, year }, include: { leaveType: { select: { name: true } } } }),
      this.prisma.attendance.groupBy({ by: ['status'], where: { employeeId: e.id, date: { gte: new Date(Date.UTC(year, 0, 1)) } }, _count: { _all: true } }),
      this.prisma.payslip.findMany({ where: { employeeId: e.id, status: 'PAID' }, orderBy: [{ year: 'desc' }, { month: 'desc' }], take: 6, select: { month: true, year: true, netPay: true, totalEarnings: true, totalDeductions: true } }),
      this.prisma.privacyConsent.findMany({ where: { userId }, orderBy: { id: 'desc' }, select: { version: true, decision: true, language: true, createdAt: true } }),
    ]);
    return {
      generatedAt: new Date(),
      personal: {
        name: `${e.firstName} ${e.lastName || ''}`.trim(), employeeCode: e.employeeCode, workEmail: e.user?.email, personalEmail: e.personalEmail,
        phone: e.phone, dateOfBirth: e.dateOfBirth, gender: e.gender, maritalStatus: e.maritalStatus, nationality: e.nationality,
        address: [e.address, e.city, e.state, e.zipCode, e.country].filter(Boolean).join(', '),
      },
      job: {
        department: e.department?.name, designation: e.designation?.name, branch: e.branch?.name, employmentType: e.employmentCategory || e.employmentType,
        joiningDate: e.joiningDate, manager: e.manager ? `${e.manager.firstName} ${e.manager.lastName || ''}`.trim() : null, role: e.user?.role,
      },
      ids: { pan: e.panNumber, passport: e.passportNo, uan: e.uanNumber, pf: e.pfNumber, esi: e.esiNumber },
      bank: { bankName: e.bankName, accountNumber: e.bankAccountNumber, ifsc: e.ifscCode },
      leave: balances.map((b: any) => ({ type: b.leaveType?.name, allocated: b.allocated, used: b.used, left: Math.round((b.allocated - b.used) * 10) / 10 })),
      attendanceThisYear: Object.fromEntries(attendance.map((a: any) => [a.status, a._count._all])),
      payslips: payslips.map((p) => ({ month: p.month, year: p.year, gross: Number(p.totalEarnings), deductions: Number(p.totalDeductions), net: Number(p.netPay) })),
      documents: (e.documents || []).map((x: any) => ({ id: x.id, type: x.documentType, name: x.fileName, url: x.fileUrl, uploaded: x.createdAt })),
      consents,
    };
  }

  async pdf(userId: number): Promise<Buffer> {
    const s: any = await this.summary(userId);
    const row = (k: string, v: any) => `<tr><th>${esc(k)}</th><td>${esc(v ?? '—') || '—'}</td></tr>`;
    const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const html = `<!doctype html><html><head><meta charset="utf-8"><style>
      body{font-family:Inter,Arial,sans-serif;color:#0f172a;margin:0;padding:26px 30px;font-size:12px}
      .top{display:flex;justify-content:space-between;align-items:center;border-bottom:2px solid #2563eb;padding-bottom:12px;margin-bottom:16px}
      .top img{height:40px} h1{font-size:19px;margin:0} .sub{color:#64748b;margin-top:3px} h2{font-size:14px;margin:18px 0 6px;color:#1d4ed8}
      table{width:100%;border-collapse:collapse} th{text-align:left;width:34%;color:#475569;font-weight:600;padding:5px 8px;background:#f8fafc;border-bottom:1px solid #e2e8f0}
      td{padding:5px 8px;border-bottom:1px solid #e2e8f0} .grid th,.grid td{width:auto} .note{color:#64748b;font-size:10.5px;margin-top:18px;border-top:1px solid #e2e8f0;padding-top:8px}
    </style></head><body>
      <div class="top"><div><h1>My data — ${esc(s.personal.name)}</h1><div class="sub">${esc(s.personal.employeeCode || '')} · prepared ${d(s.generatedAt)} · CONFIDENTIAL</div></div><img src="${getLogoDataUri()}"></div>
      <h2>Personal details</h2><table>${row('Name', s.personal.name)}${row('Employee ID', s.personal.employeeCode)}${row('Work email', s.personal.workEmail)}${row('Personal email', s.personal.personalEmail)}${row('Phone', s.personal.phone)}${row('Date of birth', d(s.personal.dateOfBirth))}${row('Gender', s.personal.gender)}${row('Marital status', s.personal.maritalStatus)}${row('Nationality', s.personal.nationality)}${row('Address', s.personal.address)}</table>
      <h2>Job</h2><table>${row('Department', s.job.department)}${row('Designation', s.job.designation)}${row('Branch', s.job.branch)}${row('Employment type', s.job.employmentType)}${row('Joining date', d(s.job.joiningDate))}${row('Manager', s.job.manager)}</table>
      <h2>ID and statutory numbers</h2><table>${row('PAN', s.ids.pan)}${row('Passport', s.ids.passport)}${row('UAN', s.ids.uan)}${row('PF number', s.ids.pf)}${row('ESI number', s.ids.esi)}</table>
      <h2>Bank</h2><table>${row('Bank', s.bank.bankName)}${row('Account number', s.bank.accountNumber)}${row('IFSC', s.bank.ifsc)}</table>
      <h2>Leave ${new Date().getFullYear()}</h2><table class="grid"><tr><th>Type</th><th>Allocated</th><th>Used</th><th>Left</th></tr>${s.leave.map((l: any) => `<tr><td>${esc(l.type)}</td><td>${l.allocated}</td><td>${l.used}</td><td>${l.left}</td></tr>`).join('') || '<tr><td colspan="4">—</td></tr>'}</table>
      <h2>Attendance ${new Date().getFullYear()} (days by status)</h2><table class="grid"><tr>${Object.keys(s.attendanceThisYear).map((k) => `<th>${esc(k)}</th>`).join('') || '<th>—</th>'}</tr><tr>${Object.values(s.attendanceThisYear).map((v) => `<td>${v}</td>`).join('')}</tr></table>
      <h2>Recent paid payslips</h2><table class="grid"><tr><th>Month</th><th>Gross</th><th>Deductions</th><th>Net</th></tr>${s.payslips.map((p: any) => `<tr><td>${months[p.month - 1]} ${p.year}</td><td>₹${Math.round(p.gross).toLocaleString('en-IN')}</td><td>₹${Math.round(p.deductions).toLocaleString('en-IN')}</td><td>₹${Math.round(p.net).toLocaleString('en-IN')}</td></tr>`).join('') || '<tr><td colspan="4">—</td></tr>'}</table>
      <h2>Documents held</h2><table class="grid"><tr><th>Type</th><th>File</th><th>Uploaded</th></tr>${s.documents.map((x: any) => `<tr><td>${esc(x.type)}</td><td>${esc(x.name)}</td><td>${d(x.uploaded)}</td></tr>`).join('') || '<tr><td colspan="3">—</td></tr>'}</table>
      <h2>Privacy consents</h2><table class="grid"><tr><th>Version</th><th>Answer</th><th>When</th></tr>${s.consents.map((c: any) => `<tr><td>v${esc(c.version)}</td><td>${esc(c.decision)}</td><td>${d(c.createdAt)}</td></tr>`).join('') || '<tr><td colspan="3">—</td></tr>'}</table>
      <div class="note">This is the personal data CES Tech holds about you in MIRA, under the Digital Personal Data Protection Act, 2023. The documents themselves can be downloaded from the My data page. To correct or erase anything, raise a request on the My data page or write to ${GRIEVANCE_EMAIL}.</div>
    </body></html>`;
    const puppeteer = require('puppeteer');
    const exe = getChromeExecutablePath();
    const browser = await puppeteer.launch({ headless: true, args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'], ...(exe ? { executablePath: exe } : {}) });
    try { const page = await browser.newPage(); await page.setContent(html, { waitUntil: 'load' }); return Buffer.from(await page.pdf({ format: 'A4', printBackground: true, margin: { top: '12px', bottom: '12px', left: '12px', right: '12px' } })); }
    finally { await browser.close(); }
  }

  async myRequests(employeeId: number) {
    const rows = await this.prisma.ticket.findMany({
      where: { reporterId: employeeId, title: { startsWith: PRIVACY_REQUEST_PREFIX } },
      orderBy: { id: 'desc' },
      select: { id: true, ticketNumber: true, title: true, description: true, status: true, createdAt: true, updatedAt: true } as any,
    });
    return rows.map((t: any) => ({ ...t, dueBy: new Date(new Date(t.createdAt).getTime() + 30 * 86400000) }));
  }

  async createRequest(companyId: number, employeeId: number, body: { kind: string; details: string }) {
    const label = KINDS[body?.kind];
    if (!label) throw new BadRequestException('Choose what you are asking for.');
    const details = String(body?.details || '').trim();
    if (details.length < 5) throw new BadRequestException('Add a few words so HR knows exactly what you need.');
    const me = await this.prisma.employee.findUnique({ where: { id: employeeId }, select: { firstName: true, lastName: true, employeeCode: true } });
    const who = me ? `${me.firstName} ${me.lastName || ''}`.trim() + (me.employeeCode ? ` (${me.employeeCode})` : '') : `Employee #${employeeId}`;
    const ticket: any = await this.tickets.create(companyId, employeeId, {
      title: `${PRIVACY_REQUEST_PREFIX}: ${label}`,
      description: `${label} — raised by ${who} from the My data page.\n\n${details}\n\nUnder the DPDP Act, please reply within 30 days.`,
      type: 'QUESTION', priority: 'HIGH', routeToHr: true,
    });
    await this.mail.sendActionEmail(
      GRIEVANCE_EMAIL, `Data privacy request: ${label} — ${who}`, `${label}`,
      `${who} raised a data privacy request (${ticket?.ticketNumber || 'ticket'}): ${details.slice(0, 400)}. Please reply within 30 days.`,
      '/tickets', 'Open the ticket',
    ).catch(() => undefined);
    return this.myRequests(employeeId);
  }
}
