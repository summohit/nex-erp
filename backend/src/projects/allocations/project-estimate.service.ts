import { BadRequestException, ForbiddenException, Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { ProjectAllocationsService } from './project-allocations.service';
import { getChromeExecutablePath, getLogoDataUri } from '../../payroll/pdf.service';

type Actor = { companyId: number; employeeId: number; role: string };
const ROLE_LABEL: Record<string, string> = {
  PROJECT_MANAGER: 'Project manager', COORDINATOR: 'Coordinator', TECHNICAL_ARCHITECT: 'Technical architect',
  LEAD_ENGINEER: 'Lead engineer', SUPPORT_ENGINEER: 'Support engineer',
};
const esc = (s: any) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));
const inr = (n: any) => '₹' + Math.round(Number(n) || 0).toLocaleString('en-IN');

/**
 * Point 21 (2 Dec 2026): resource estimate — preview only, nothing saved.
 * Super Admin and project managers (anyone who manages a project) can use it.
 */
@Injectable()
export class ProjectEstimateService {
  private readonly logger = new Logger(ProjectEstimateService.name);
  constructor(private prisma: PrismaService, private alloc: ProjectAllocationsService) {}

  private async assertAllowed(a: Actor) {
    if (a.role === 'SUPERADMIN') return;
    const pm = await this.prisma.projectMember.findFirst({ where: { employeeId: a.employeeId, role: 'PROJECT_MANAGER', project: { companyId: a.companyId } } as any, select: { id: true } });
    if (!pm) throw new ForbiddenException('Only the Super Admin and project managers can make resource estimates.');
  }

  async calculate(a: Actor, body: any) {
    await this.assertAllowed(a);
    const rows = Array.isArray(body?.rows) ? body.rows.filter((r: any) => Number(r?.employeeId) > 0) : [];
    // pmIds = me: lets a PM see ₹ for this preview, exactly like their own projects.
    const out: any = await this.alloc.check(a as any, { startDate: body?.startDate, endDate: body?.endDate, budgetAmount: body?.budgetAmount, rows: rows.map((r: any) => ({ employeeId: r.employeeId, plannedHours: r.plannedHours, months: r.months })), pmIds: [a.employeeId] });
    const ids = rows.map((r: any) => Number(r.employeeId));
    const emps = ids.length ? await this.prisma.employee.findMany({ where: { id: { in: ids }, companyId: a.companyId }, select: { id: true, firstName: true, lastName: true, employeeCode: true, designation: { select: { name: true } } } }) : [];
    out.people = rows.map((r: any) => {
      const e = emps.find((x) => x.id === Number(r.employeeId));
      const line = (out.lines || []).find((l: any) => l.employeeId === Number(r.employeeId));
      return { employeeId: Number(r.employeeId), name: e ? `${e.firstName} ${e.lastName || ''}`.trim() : `#${r.employeeId}`, code: e?.employeeCode || null, designation: e?.designation?.name || null,
        role: r.role || 'SUPPORT_ENGINEER', roleLabel: ROLE_LABEL[r.role] || 'Support engineer', hours: Number(r.plannedHours) || 0, cost: line?.cost ?? null, hourlyCost: line?.hourlyCost };
    });
    return out;
  }

  async pdf(a: Actor, body: any): Promise<Buffer> {
    const name = String(body?.name || '').trim();
    if (!name) throw new BadRequestException('Give the estimate a project name.');
    const r = await this.calculate(a, body);
    const fmtD = (d: any) => d ? new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '';
    const period = body?.startDate || body?.endDate ? `${fmtD(body.startDate) || '—'} → ${fmtD(body.endDate) || '—'}` : '';
    const rowsHtml = r.people.map((p: any, i: number) => `<tr><td>${i + 1}</td><td><b>${esc(p.name)}</b>${p.designation ? `<small>${esc(p.designation)}</small>` : ''}</td><td>${esc(p.roleLabel)}</td><td class="r">${p.hours}h</td><td class="r">${p.cost == null ? '<span class="muted">No rate</span>' : inr(p.cost)}</td></tr>`).join('');
    const months = Object.entries(r.monthTotals || {}).map(([k, h]) => { const [y, m] = k.split('-').map(Number); const lab = new Date(Date.UTC(y, m - 1, 1)).toLocaleString('en-IN', { month: 'short', year: 'numeric', timeZone: 'UTC' }); return `<span class="chip"><b>${lab}</b> ${h}h${r.monthCost ? ' · ' + inr(r.monthCost[k]) : ''}</span>`; }).join('');
    const budget = Number(r.budget) || 0;
    const pct = budget ? Math.min(100, (r.totalCost / budget) * 100) : 0;
    const tone = !budget ? '' : r.totalCost > budget ? '#ef4444' : pct >= 80 ? '#f59e0b' : '#22c55e';
    const html = `<!doctype html><html><head><meta charset="utf-8"><style>
      body{font-family:Inter,Arial,sans-serif;color:#0f172a;margin:0;padding:28px 32px;font-size:12px}
      .top{display:flex;justify-content:space-between;align-items:center;border-bottom:2px solid #2563eb;padding-bottom:14px;margin-bottom:18px}
      .top img{height:42px} h1{font-size:20px;margin:0} .sub{color:#64748b;margin-top:4px}
      .tag{display:inline-block;background:#fef3c7;color:#92400e;border-radius:999px;padding:2px 10px;font-size:10px;font-weight:700;margin-top:6px}
      table{width:100%;border-collapse:collapse;margin-top:6px} th{background:#f1f5f9;text-align:left;padding:8px;font-size:11px;color:#475569}
      td{padding:8px;border-bottom:1px solid #e2e8f0;vertical-align:top} td small{display:block;color:#64748b;font-size:10.5px}
      .r{text-align:right} .muted{color:#94a3b8} tfoot td{font-weight:700;background:#eff6ff;border-top:2px solid #bfdbfe}
      .chips{margin-top:14px} .chip{display:inline-block;background:#eef2ff;border-radius:999px;padding:3px 10px;margin:0 6px 6px 0;font-size:11px} .chip b{color:#4338ca}
      .budget{margin-top:16px;padding:12px;border-radius:10px;background:#f8fafc;border:1px solid #e2e8f0}
      .bar{height:8px;background:#e2e8f0;border-radius:999px;overflow:hidden;margin:8px 0 4px} .bar i{display:block;height:100%;background:${tone}}
      .foot{margin-top:26px;color:#94a3b8;font-size:10px;border-top:1px solid #e2e8f0;padding-top:8px}
    </style></head><body>
      <div class="top"><div><h1>Resource estimate · ${esc(name)}</h1><div class="sub">${period ? esc(period) + ' · ' : ''}Prepared ${fmtD(new Date())}</div><span class="tag">ESTIMATE — NOT A COMMITMENT</span></div><img src="${getLogoDataUri()}"></div>
      <table><thead><tr><th>#</th><th>Person</th><th>Role</th><th class="r">Hours</th><th class="r">Cost</th></tr></thead><tbody>${rowsHtml}</tbody>
      <tfoot><tr><td colspan="3">Total · ${r.people.length} ${r.people.length === 1 ? 'person' : 'people'}</td><td class="r">${r.totalHours}h</td><td class="r">${inr(r.totalCost)}</td></tr></tfoot></table>
      ${months ? `<div class="chips">${months}</div>` : ''}
      ${budget ? `<div class="budget"><b>Budget ${inr(budget)}</b> · ${r.totalCost > budget ? `<span style="color:#b91c1c">over by ${inr(r.totalCost - budget)}</span>` : `left ${inr(budget - r.totalCost)}`}<div class="bar"><i style="width:${pct}%"></i></div>${Math.round((r.totalCost / budget) * 100)}% of the budget</div>` : ''}
      ${(r.unrated || []).length ? `<p class="muted">${r.unrated.length} ${r.unrated.length === 1 ? 'person has' : 'people have'} no hourly cost set, so their hours are not costed.</p>` : ''}
      <div class="foot">Internal estimate from MIRA. Costs use each person's hourly cost; nothing has been saved to a project.</div>
    </body></html>`;
    const puppeteer = require('puppeteer');
    const exe = getChromeExecutablePath();
    const browser = await puppeteer.launch({ headless: true, args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'], ...(exe ? { executablePath: exe } : {}) });
    try {
      const page = await browser.newPage();
      await page.setContent(html, { waitUntil: 'load' });
      return Buffer.from(await page.pdf({ format: 'A4', printBackground: true, margin: { top: '12px', bottom: '12px', left: '12px', right: '12px' } }));
    } finally { await browser.close(); }
  }
}
