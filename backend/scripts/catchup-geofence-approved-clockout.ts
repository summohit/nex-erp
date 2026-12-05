// One-time (5 Dec 2026): days whose clock-out a Super Admin approved while the
// outside-office clock was still pending -> approve the location, day Present.
// Dry run by default; pass --apply to write.
import 'dotenv/config'; import { PrismaClient } from '@prisma/client'; import { PrismaPg } from '@prisma/adapter-pg';
const p = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) } as any);
(async () => {
  const apply = process.argv.includes('--apply');
  const rows = await p.attendance.findMany({
    where: { geofenceApproval: 'PENDING', clockOutApproval: 'APPROVED', clockOutApprovedById: { not: null } },
    include: { employee: { select: { firstName: true, lastName: true, employeeCode: true } } },
    orderBy: { date: 'asc' },
  });
  const supers = new Set((await p.employee.findMany({ where: { user: { role: 'SUPERADMIN' } }, select: { id: true } })).map((e) => e.id));
  const todo = rows.filter((r) => supers.has(r.clockOutApprovedById!));
  for (const r of todo) console.log(r.id, r.date.toISOString().slice(0, 10), r.employee.employeeCode, r.employee.firstName, r.employee.lastName ?? '', r.status);
  console.log(`${todo.length} day(s)${apply ? ' updating' : ' (dry run)'}`);
  if (apply) for (const r of todo) await p.attendance.update({ where: { id: r.id }, data: {
    geofenceApproval: 'APPROVED', status: 'PRESENT', geofenceReviewedById: r.clockOutApprovedById,
    geofenceReviewedAt: new Date(), geofenceReviewNote: 'Auto-approved with day marked Present (catch-up 5 Dec 2026)' } });
  await p.$disconnect();
})();
