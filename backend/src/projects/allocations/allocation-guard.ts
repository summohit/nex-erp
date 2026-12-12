import { BadRequestException } from '@nestjs/common';

/**
 * 12 Dec 2026 (point 3): a person's task hours on a project may not go past the
 * planned hours the Super Admin allocated to them (ProjectAllocation).
 * - Every task counts (open and done); archived tasks don't.
 * - Someone with no allocated hours can't be given tasks until hours are set.
 * - Only the Super Admin may go over, with a reason (logged in AuditLog).
 * The company's General (system) project is exempt.
 */
export async function assertWithinAllocation(prisma: any, o: {
  companyId: number; projectId: number | null | undefined; employeeIds: (number | null | undefined)[];
  hours: number | null | undefined; excludeIssueId?: number; actorRole?: string | null; actorEmployeeId?: number | null;
  reason?: string | null;
}) {
  const ids = [...new Set(o.employeeIds.map(Number).filter((n) => n > 0))];
  if (!o.projectId || !ids.length || !prisma.projectAllocation?.findMany || !prisma.project?.findFirst) return;
  const project = await prisma.project.findFirst({ where: { id: o.projectId, companyId: o.companyId }, select: { id: true, name: true, isSystem: true } });
  if (!project || project.isSystem) return;
  if (!prisma.employee?.findMany || !prisma.issue?.findMany) return;
  const add = Number(o.hours) || 0;
  const allocs = await prisma.projectAllocation.findMany({ where: { projectId: o.projectId, employeeId: { in: ids } } });
  const emps = await prisma.employee.findMany({ where: { id: { in: ids } }, select: { id: true, firstName: true, lastName: true } });
  const nm = (id: number) => { const e = emps.find((x: any) => x.id === id); return e ? `${e.firstName} ${e.lastName || ''}`.trim() : `#${id}`; };
  const problems: string[] = [];
  const shortfalls: { employeeId: number; name: string; needHours: number }[] = [];
  for (const id of ids) {
    const al = allocs.find((a: any) => a.employeeId === id);
    if (!al) {
      problems.push(`${nm(id)} has no hours allocated on ${project.name}`);
      const usedNo = (await prisma.issue.findMany({ where: { projectId: o.projectId, isArchived: false, ...(o.excludeIssueId ? { id: { not: o.excludeIssueId } } : {}), OR: [{ assigneeId: id }, { members: { some: { employeeId: id } } }] }, select: { estimatedHours: true, additionalHours: true } })).reduce((s2: number, t: any) => s2 + (Number(t.estimatedHours) || 0) + (Number(t.additionalHours) || 0), 0);
      shortfalls.push({ employeeId: id, name: nm(id), needHours: Math.max(1, Math.ceil((usedNo + add) * 10) / 10) });
      continue;
    }
    const tasks = await prisma.issue.findMany({ where: {
      projectId: o.projectId, isArchived: false, ...(o.excludeIssueId ? { id: { not: o.excludeIssueId } } : {}),
      OR: [{ assigneeId: id }, { members: { some: { employeeId: id } } }],
    }, select: { estimatedHours: true, additionalHours: true } });
    const used = tasks.reduce((s: number, t: any) => s + (Number(t.estimatedHours) || 0) + (Number(t.additionalHours) || 0), 0);
    if (used + add > al.plannedHours + 1e-9) {
      const left = Math.max(0, Math.round((al.plannedHours - used) * 10) / 10);
      shortfalls.push({ employeeId: id, name: nm(id), needHours: Math.ceil((used + add - al.plannedHours) * 10) / 10 });
      problems.push(`${nm(id)} has ${al.plannedHours}h allocated, ${Math.round(used * 10) / 10}h already in tasks (${left}h left), and this task needs ${add}h`);
    }
  }
  if (!problems.length) return;
  const tail = 'Ask the Super Admin for extra hours (Budget request on the project).';
  if (o.actorRole === 'SUPERADMIN') {
    const why = String(o.reason || '').trim();
    if (!why) throw new BadRequestException({ code: 'ALLOCATION_EXCEEDED', canOverride: true, projectId: o.projectId, projectName: project.name, shortfalls, message: `${problems.join('. ')}.` });
    await prisma.auditLog?.create?.({ data: { companyId: o.companyId, actorId: o.actorEmployeeId || null, action: 'TASK_OVER_ALLOCATION', entityType: 'Project', entityId: String(o.projectId),
      newValue: { employeeIds: ids, hours: add, issueId: o.excludeIssueId ?? null, problems, reason: why } } }).catch(() => undefined);
    return;
  }
  throw new BadRequestException({ code: 'ALLOCATION_EXCEEDED', canOverride: false, projectId: o.projectId, projectName: project.name, shortfalls, message: `${problems.join('. ')}. ${tail}` });
}
