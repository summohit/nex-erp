import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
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
    // 12 Dec 2026: for an existing project, show its current team too (locked) and the add-on budget.
    const pid = Number(body?.projectId) || 0;
    const snap: any = pid > 0 && (a.role === 'SUPERADMIN' || a.role === 'ADMIN') ? await this.projectSnapshot(a, pid).catch(() => null) : null;
    const exRowsHtml = snap ? snap.rows.map((x: any, i: number) => `<tr class="ex"><td>${i + 1}</td><td><b>${esc(x.name)}</b></td><td>${esc(ROLE_LABEL[x.role] || 'Support engineer')}</td><td class="r">${x.plannedHours}h</td><td class="r">${x.cost == null ? '<span class="muted">—</span>' : inr(x.cost)}</td></tr>`).join('') : '';
    const budget = snap ? (Number(snap.budgetAmount) || 0) + (Number(r.totalCost) || 0) : (Number(r.budget) || 0);
    const grandCost = (Number(r.totalCost) || 0) + (snap ? Number(snap.totalCost) || 0 : 0);
    const pct = budget ? Math.min(100, (grandCost / budget) * 100) : 0;
    const tone = !budget ? '' : grandCost > budget ? '#ef4444' : pct >= 80 ? '#f59e0b' : '#22c55e';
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
      .sec{margin:18px 0 4px;font-size:11px;font-weight:700;color:#475569;text-transform:uppercase;letter-spacing:.05em} .sec.new{color:#047857} tr.ex td{color:#475569;background:#fafafa}
      .sum{display:flex;gap:10px;margin-top:16px} .sum div{flex:1;padding:10px 12px;border:1px solid #e2e8f0;border-radius:10px;background:#f8fafc} .sum span{display:block;font-size:10px;color:#64748b;font-weight:700;text-transform:uppercase} .sum b{font-size:15px}
      .foot{margin-top:26px;color:#94a3b8;font-size:10px;border-top:1px solid #e2e8f0;padding-top:8px}
    </style></head><body>
      <div class="top"><div><h1>Resource estimate · ${esc(name)}</h1><div class="sub">${period ? esc(period) + ' · ' : ''}Prepared ${fmtD(new Date())}</div><span class="tag">ESTIMATE — NOT A COMMITMENT</span></div><img src="${getLogoDataUri()}"></div>
      ${snap ? `<div class="sec">Current team on the project · ${snap.rows.length}</div><table><thead><tr><th>#</th><th>Person</th><th>Role</th><th class="r">Hours</th><th class="r">Cost</th></tr></thead><tbody>${exRowsHtml || '<tr><td colspan="5" class="muted">No one yet</td></tr>'}</tbody>
      <tfoot><tr><td colspan="3">Current · ${snap.rows.length} ${snap.rows.length === 1 ? 'person' : 'people'}</td><td class="r">${snap.totalHours}h</td><td class="r">${inr(snap.totalCost)}</td></tr></tfoot></table>
      <div class="sec new">New people to add · ${r.people.length}</div>` : ''}
      <table><thead><tr><th>#</th><th>Person</th><th>Role</th><th class="r">Hours</th><th class="r">Cost</th></tr></thead><tbody>${rowsHtml || '<tr><td colspan="5" class="muted">No new people added</td></tr>'}</tbody>
      <tfoot><tr><td colspan="3">${snap ? 'New' : 'Total'} · ${r.people.length} ${r.people.length === 1 ? 'person' : 'people'}</td><td class="r">${r.totalHours}h</td><td class="r">${inr(r.totalCost)}</td></tr></tfoot></table>
      ${months ? `<div class="chips">${months}</div>` : ''}
      ${snap ? `<div class="sum"><div><span>Team after</span><b>${snap.rows.length + r.people.length} people</b></div><div><span>Hours after</span><b>${Math.round((snap.totalHours + r.totalHours) * 10) / 10}h</b></div><div><span>Cost after</span><b>${inr(grandCost)}</b></div><div><span>Budget</span><b>${inr(snap.budgetAmount)} → ${inr(budget)}</b></div></div>` : ''}
      ${budget ? `<div class="budget"><b>Budget ${inr(budget)}</b>${snap ? ' (current + new people)' : ''} · ${grandCost > budget ? `<span style="color:#b91c1c">over by ${inr(grandCost - budget)}</span>` : `left ${inr(budget - grandCost)}`}<div class="bar"><i style="width:${pct}%"></i></div>${Math.round((grandCost / budget) * 100)}% of the budget</div>` : ''}
      ${(r.unrated || []).length ? `<p class="muted">${r.unrated.length} ${r.unrated.length === 1 ? 'person has' : 'people have'} no hourly cost set, so their hours are not costed.</p>` : ''}
      <div class="foot">Internal estimate from MIRA. Costs use each person's hourly cost; ${snap ? 'the current team is as it stands today, and nothing new has been saved to the project yet.' : 'nothing has been saved to a project.'}</div>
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
  // ── Saved estimates (12 Dec 2026): save, reopen, apply to a project ──
  // Only the Super Admin and Admins save or apply; PMs keep preview + PDF.
  private static readonly MEMBER_ROLE: Record<string, string> = {
    PROJECT_MANAGER: 'PROJECT_MANAGER', COORDINATOR: 'PROJECT_COORDINATOR', TECHNICAL_ARCHITECT: 'TECHNICAL_ARCHITECT',
    LEAD_ENGINEER: 'LEAD_ENGINEER', SUPPORT_ENGINEER: 'MEMBER',
  };
  private assertAdmin(a: Actor) {
    if (a.role !== 'SUPERADMIN' && a.role !== 'ADMIN') throw new ForbiddenException('Only the Super Admin and Admins can save estimates to projects.');
  }
  private async byName(id: number) {
    const me = await this.prisma.employee.findFirst({ where: { id }, select: { firstName: true, lastName: true } });
    return me ? `${me.firstName} ${me.lastName || ''}`.trim() : null;
  }
  private async find(a: Actor, id: number) {
    const e = await this.prisma.resourceEstimate.findFirst({ where: { id, companyId: a.companyId } });
    if (!e) throw new NotFoundException('Estimate not found');
    return e;
  }
  private toDate(v: any) { if (!v) return null; const d = new Date(v); return isNaN(d.getTime()) ? null : d; }

  async listSaved(a: Actor) {
    this.assertAdmin(a);
    const list = await this.prisma.resourceEstimate.findMany({ where: { companyId: a.companyId }, orderBy: { createdAt: 'desc' }, take: 200 });
    const pids = [...new Set(list.map((x) => x.projectId).filter((x): x is number => !!x))];
    const projects = pids.length ? await this.prisma.project.findMany({ where: { id: { in: pids }, companyId: a.companyId }, select: { id: true, name: true, key: true } as any }) : [];
    return list.map((x) => ({ ...x, people: Array.isArray(x.rows) ? (x.rows as any[]).length : 0, project: (projects as any[]).find((p) => p.id === x.projectId) || null }));
  }

  async getSaved(a: Actor, id: number) { this.assertAdmin(a); return this.find(a, id); }

  /** Save the page as a new estimate (a reopened one is saved as a new revision). */
  async saveEstimate(a: Actor, body: any) {
    this.assertAdmin(a);
    const name = String(body?.name || '').trim();
    if (!name) throw new BadRequestException('Give the estimate a project name.');
    const r = await this.calculate(a, body);
    if (!r.people?.length) throw new BadRequestException('Add at least one person.');
    const input = Array.isArray(body?.rows) ? body.rows : [];
    const rows = r.people.map((p: any) => {
      const src = input.find((x: any) => Number(x?.employeeId) === p.employeeId) || {};
      return { employeeId: p.employeeId, name: p.name, role: p.role, plannedHours: p.hours, months: Array.isArray(src.months) && src.months.length ? src.months : null, cost: p.cost };
    });
    const revisionOfId = Number(body?.revisionOfId) || null;
    if (revisionOfId) await this.find(a, revisionOfId);
    return this.prisma.resourceEstimate.create({ data: {
      companyId: a.companyId, name, startDate: this.toDate(body?.startDate), endDate: this.toDate(body?.endDate),
      budgetAmount: Number(body?.budgetAmount) || null, rows: rows as any, totalHours: Number(r.totalHours) || 0, totalCost: Number(r.totalCost) || 0,
      revisionOfId, createdById: a.employeeId > 0 ? a.employeeId : null, createdByName: a.employeeId > 0 ? await this.byName(a.employeeId) : null,
    } });
  }

  /** 12 Dec 2026: what an existing project already has, so the estimate page shows it locked (add-only). */
  async projectSnapshot(a: Actor, projectId: number) {
    this.assertAdmin(a);
    const project = await this.prisma.project.findFirst({ where: { id: projectId, companyId: a.companyId }, select: { id: true, name: true, budgetAmount: true, estimatedHours: true, startDate: true, endDate: true } });
    if (!project) throw new NotFoundException('Project not found');
    const [members, allocs] = await Promise.all([
      this.prisma.projectMember.findMany({ where: { projectId }, select: { employeeId: true, role: true } }),
      this.prisma.projectAllocation.findMany({ where: { projectId } }),
    ]);
    const back: Record<string, string> = { PROJECT_MANAGER: 'PROJECT_MANAGER', PROJECT_COORDINATOR: 'COORDINATOR', TECHNICAL_ARCHITECT: 'TECHNICAL_ARCHITECT', LEAD_ENGINEER: 'LEAD_ENGINEER', MEMBER: 'SUPPORT_ENGINEER' };
    // On the project = on the team. Hours left behind for someone removed from the team don't count.
    const ids = [...new Set(members.map((m) => m.employeeId))];
    const emps = ids.length ? await this.prisma.employee.findMany({ where: { id: { in: ids }, companyId: a.companyId }, select: { id: true, firstName: true, lastName: true } }) : [];
    const rows = ids.map((id) => {
      const al = allocs.find((x) => x.employeeId === id); const m = members.find((x) => x.employeeId === id); const e = emps.find((x) => x.id === id);
      return { employeeId: id, name: e ? `${e.firstName} ${e.lastName || ''}`.trim() : `#${id}`, role: back[m?.role || ''] || 'SUPPORT_ENGINEER', plannedHours: al?.plannedHours || 0, months: (al?.months as any) || null, cost: null as number | null };
    });
    if (rows.length) {
      const chk: any = await this.alloc.check(a as any, { startDate: project.startDate?.toISOString(), endDate: project.endDate?.toISOString(), rows: rows.filter((r) => r.plannedHours > 0).map((r) => ({ employeeId: r.employeeId, plannedHours: r.plannedHours, months: r.months })), pmIds: [a.employeeId] });
      for (const r of rows) r.cost = (chk?.lines || []).find((l: any) => l.employeeId === r.employeeId)?.cost ?? null;
    }
    return {
      project: { id: project.id, name: project.name },
      startDate: project.startDate, endDate: project.endDate, budgetAmount: project.budgetAmount ?? null, estimatedHours: project.estimatedHours ?? null,
      rows, totalHours: Math.round(rows.reduce((s, r) => s + r.plannedHours, 0) * 10) / 10, totalCost: Math.round(rows.reduce((s, r) => s + (r.cost || 0), 0)),
    };
  }

  /** What applying to an existing project would change. Add-only: people already on it are never changed; budget = current + new people's cost. */
  async applyPreview(a: Actor, id: number, projectId: number) {
    this.assertAdmin(a);
    if (!(projectId > 0)) throw new BadRequestException('Pick a project.');
    const est = await this.find(a, id);
    const project = await this.prisma.project.findFirst({ where: { id: projectId, companyId: a.companyId }, select: { id: true, name: true, budgetAmount: true, estimatedHours: true, startDate: true, endDate: true } });
    if (!project) throw new NotFoundException('Project not found');
    const [existing, members] = await Promise.all([
      this.prisma.projectAllocation.findMany({ where: { projectId } }),
      this.prisma.projectMember.findMany({ where: { projectId }, select: { employeeId: true } }),
    ]);
    const onProject = new Set(members.map((m) => m.employeeId));
    const fresh = ((est.rows as any[]) || []).filter((r) => !onProject.has(Number(r.employeeId)));
    const addCost = Math.round(fresh.reduce((s, r) => s + (Number(r.cost) || 0), 0));
    const addHours = Math.round(fresh.reduce((s, r) => s + (Number(r.plannedHours) || 0), 0) * 10) / 10;
    const baseHours = project.estimatedHours ?? existing.filter((e) => onProject.has(e.employeeId)).reduce((s, e) => s + e.plannedHours, 0);
    return {
      project: { id: project.id, name: project.name },
      budgetBefore: project.budgetAmount ?? null, budgetAfter: Math.round((Number(project.budgetAmount) || 0) + addCost), addCost,
      hoursBefore: project.estimatedHours ?? null, hoursAfter: Math.round((baseHours + addHours) * 10) / 10, addHours,
      fillStart: !project.startDate && !!est.startDate, fillEnd: !project.endDate && !!est.endDate,
      people: fresh.map((r) => ({ employeeId: r.employeeId, name: r.name, oldHours: null, newHours: r.plannedHours, cost: r.cost ?? null })),
      untouched: onProject.size,
    };
  }

  /** Apply to an existing project: add the new people and their hours, add their cost to the budget (with history), fill empty dates. */
  async applyToProject(a: Actor, id: number, projectId: number) {
    const pv = await this.applyPreview(a, id, projectId);
    if (!pv.people.length) throw new BadRequestException('Add at least one new person — everyone in this estimate is already on the project.');
    const est = await this.find(a, id);
    const fresh = ((est.rows as any[]) || []).filter((r) => pv.people.some((p) => p.employeeId === r.employeeId));
    const reason = `From Resource Estimate "${est.name}" (#${est.id})`;
    const existingAlloc = await this.prisma.projectAllocation.findMany({ where: { projectId } });
    const merged = [
      ...existingAlloc.filter((e) => !fresh.some((r) => Number(r.employeeId) === e.employeeId)).map((e) => ({ employeeId: e.employeeId, plannedHours: e.plannedHours, months: e.months })),
      ...fresh.map((r) => ({ employeeId: r.employeeId, plannedHours: r.plannedHours, months: r.months })),
    ];
    await this.prisma.$transaction(async (tx) => {
      for (const r of fresh) await tx.projectMember.create({ data: { projectId, employeeId: r.employeeId, role: ProjectEstimateService.MEMBER_ROLE[r.role] || 'MEMBER' } });
      const project = await tx.project.findFirst({ where: { id: projectId }, select: { startDate: true, endDate: true } });
      await tx.project.update({ where: { id: projectId }, data: {
        budgetAmount: pv.budgetAfter, estimatedHours: pv.hoursAfter,
        ...(!project?.startDate && est.startDate ? { startDate: est.startDate } : {}),
        ...(!project?.endDate && est.endDate ? { endDate: est.endDate } : {}),
      } });
      await this.recordBudget(tx, a, projectId, pv.budgetBefore, pv.budgetAfter, pv.hoursBefore, pv.hoursAfter, fresh, reason);
      await tx.resourceEstimate.update({ where: { id: est.id }, data: { projectId, appliedAt: new Date() } });
    });
    await this.alloc.save(a as any, projectId, { rows: merged, reason });
    return { ok: true, projectId };
  }

  /** 12 Dec 2026: what changed on the project after this estimate was applied. */
  async history(a: Actor, id: number) {
    this.assertAdmin(a);
    const est = await this.find(a, id);
    if (!est.projectId || !est.appliedAt) return { applied: null, people: [], events: [] };
    const pid = est.projectId; const since = est.appliedAt;
    const tag = `(#${est.id})`;
    const [project, members, allocs, logs, audits, budgets] = await Promise.all([
      this.prisma.project.findFirst({ where: { id: pid, companyId: a.companyId }, select: { id: true, name: true, budgetAmount: true } }),
      this.prisma.projectMember.findMany({ where: { projectId: pid }, select: { employeeId: true } }),
      this.prisma.projectAllocation.findMany({ where: { projectId: pid } }),
      this.prisma.projectAllocationLog.findMany({ where: { projectId: pid, createdAt: { gt: since } }, orderBy: { createdAt: 'desc' }, take: 200 }),
      this.prisma.auditLog.findMany({ where: { companyId: a.companyId, entityType: 'Project', entityId: String(pid), action: 'PROJECT_MEMBER_REMOVED', createdAt: { gt: since } }, orderBy: { createdAt: 'desc' } }),
      this.prisma.projectBudgetRequest.findMany({ where: { projectId: pid, createdAt: { gt: since } }, orderBy: { createdAt: 'desc' } }),
    ]);
    if (!project) throw new NotFoundException('Project not found');
    const applyReq = await this.prisma.projectBudgetRequest.findFirst({ where: { projectId: pid, reason: { contains: tag } }, orderBy: { id: 'asc' } });
    const ids = new Set<number>();
    logs.forEach((l) => ids.add(l.employeeId)); audits.forEach((x: any) => { ids.add(Number(x.oldValue?.employeeId)); if (x.actorId) ids.add(x.actorId); });
    const emps = ids.size ? await this.prisma.employee.findMany({ where: { id: { in: [...ids].filter((n) => n > 0) } }, select: { id: true, firstName: true, lastName: true } }) : [];
    const nm = (eid: any) => { const e = emps.find((x) => x.id === Number(eid)); return e ? `${e.firstName} ${e.lastName || ''}`.trim() : null; };
    const onTeam = new Set(members.map((m) => m.employeeId));
    const people = ((est.rows as any[]) || []).map((r) => {
      const al = allocs.find((x) => x.employeeId === Number(r.employeeId));
      const removed = !onTeam.has(Number(r.employeeId));
      const removal: any = audits.find((x: any) => Number(x.oldValue?.employeeId) === Number(r.employeeId));
      return { employeeId: r.employeeId, name: r.name, appliedHours: Number(r.plannedHours) || 0, currentHours: al ? al.plannedHours : null,
        status: removed ? 'removed' : al && al.plannedHours !== Number(r.plannedHours) ? 'changed' : 'same',
        removedAt: removal?.createdAt || null, removedBy: removal?.actorId ? nm(removal.actorId) : null };
    });
    const events = [
      ...audits.map((x: any) => ({ at: x.createdAt, type: 'removed', text: `${nm(x.oldValue?.employeeId) || 'Someone'} removed from the team`, by: x.actorId ? nm(x.actorId) : null })),
      ...logs.filter((l) => !String(l.reason || '').includes(tag)).map((l) => ({ at: l.createdAt, type: 'hours',
        text: `${nm(l.employeeId) || '#' + l.employeeId}: ${l.oldHours == null ? 'added with ' + l.newHours + 'h' : l.newHours == null ? 'planned hours removed (' + l.oldHours + 'h)' : l.oldHours + 'h → ' + l.newHours + 'h'}${l.reason ? ' · ' + l.reason : ''}`, by: l.changedByName || null })),
      ...budgets.filter((b) => !String(b.reason || '').includes(tag)).map((b: any) => ({ at: b.createdAt, type: 'budget',
        text: `Budget ${b.budgetBefore != null ? inr(b.budgetBefore) + ' → ' : ''}${inr(b.budgetAfter)} (${String(b.status || '').toLowerCase()})${b.reason ? ' · ' + b.reason : ''}`, by: null })),
    ].sort((x, y) => +new Date(y.at) - +new Date(x.at));
    return {
      project: { id: project.id, name: project.name, budgetNow: project.budgetAmount ?? null },
      applied: { at: est.appliedAt, budgetBefore: applyReq?.budgetBefore ?? null, budgetAfter: applyReq?.budgetAfter ?? null },
      people, events,
    };
  }

  /** A new project was created from this estimate through the normal Create Project form: link it and record the budget. */
  async linkNewProject(a: Actor, id: number, projectId: number) {
    this.assertAdmin(a);
    if (!(projectId > 0)) throw new BadRequestException('Pick a project.');
    const est = await this.find(a, id);
    const project = await this.prisma.project.findFirst({ where: { id: projectId, companyId: a.companyId }, select: { id: true, budgetAmount: true, estimatedHours: true } });
    if (!project) throw new NotFoundException('Project not found');
    await this.prisma.$transaction(async (tx) => {
      await this.recordBudget(tx, a, projectId, null, project.budgetAmount ?? null, null, project.estimatedHours ?? null, (est.rows as any[]) || [], `New project from Resource Estimate "${est.name}" (#${est.id})`);
      await tx.resourceEstimate.update({ where: { id: est.id }, data: { projectId, appliedAt: new Date() } });
    });
    return { ok: true, projectId };
  }

  /** The budget history: an approved budget change, the same record the Budget requests tab lists. */
  private async recordBudget(tx: any, a: Actor, projectId: number, before: number | null, after: number | null, hBefore: number | null, hAfter: number | null, rows: any[], reason: string) {
    if (a.employeeId <= 0) return;
    await tx.projectBudgetRequest.create({ data: {
      projectId, companyId: a.companyId, requestedById: a.employeeId,
      budgetBefore: before, budgetAfter: after, additionalBudget: after != null ? Math.round(((after || 0) - (before || 0)) * 100) / 100 : null,
      hoursBefore: hBefore, hoursAfter: hAfter, additionalHours: hAfter != null ? Math.round(((hAfter || 0) - (hBefore || 0)) * 10) / 10 : null,
      memberHours: rows.map((r) => ({ employeeId: r.employeeId, name: r.name, hours: r.plannedHours })) as any,
      reason, status: 'APPROVED', reviewedById: a.employeeId, reviewedAt: new Date(),
    } });
  }
}

