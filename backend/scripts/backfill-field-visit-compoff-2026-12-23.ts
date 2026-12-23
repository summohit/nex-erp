// One-time (23 Dec 2026): credit the comp-off that field-visit days off never got.
// Approving a visit wrote an on-site roster row (isDayOff false) for each trip
// day, and the comp-off check read that row as a working day. Fixed in
// AttendanceService.grantCompOffIfEligible; this credits the days already missed.
//
// A day qualifies when: clocked in and out, clock-out not pending/rejected, no
// credit yet, an APPROVED/COMPLETED field visit that day, and the day is a rest
// day by shift/weekly off once the visit's own roster row is ignored (same rule
// as the fixed code). Holidays are left out: those were already credited.
//
// Dry run by default; pass --apply to write. --from=YYYY-MM-DD (default 2026-10-15,
// the day the field-visit rule started). --emp=CES-0001 to limit to one person.
//   npx ts-node scripts/backfill-field-visit-compoff-2026-12-23.ts
import 'dotenv/config'; import { PrismaClient } from '@prisma/client'; import { PrismaPg } from '@prisma/adapter-pg';
import { isRestDay } from '../src/common/rest-day';
import { personalDaysOff } from '../src/common/weekly-offs';
const p = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) } as any);
const arg = (k: string) => process.argv.find((a) => a.startsWith(`--${k}=`))?.split('=')[1];
(async () => {
  const apply = process.argv.includes('--apply');
  const from = new Date(`${arg('from') ?? '2026-10-15'}T00:00:00.000Z`);
  const emp = arg('emp');
  const visits = await p.fieldVisitAttendance.findMany({
    where: { visitDate: { gte: from }, request: { status: { in: ['APPROVED', 'COMPLETED'] } }, ...(emp ? { employee: { employeeCode: emp } } : {}) },
    select: { employeeId: true, visitDate: true, request: { select: { requestNumber: true } } },
  });
  const todo: any[] = [];
  for (const v of visits) {
    const a = await p.attendance.findUnique({
      where: { employeeId_date: { employeeId: v.employeeId, date: v.visitDate } },
      include: { employee: { include: { shift: true, branch: true } }, compOffCredit: true },
    });
    if (!a?.clockIn || !a.clockOut || a.compOffCredit) continue;
    // Two visits on the same day (e.g. FVR/1126/24 and /26) are one day worked: one credit.
    if (todo.some((t) => t.a.id === a.id)) continue;
    if (a.clockOutApproval === 'PENDING' || a.clockOutApproval === 'REJECTED') continue;
    const companyId = a.employee.companyId;
    const holiday = await p.holiday.findFirst({ where: { companyId, date: { gte: a.date, lt: new Date(a.date.getTime() + 86400000) } }, select: { id: true } });
    if (holiday) continue;
    const entry = await p.shiftRosterEntry.findUnique({
      where: { employeeId_date: { employeeId: a.employeeId, date: a.date } },
      select: { isDayOff: true, onsiteApprovalStatus: true, note: true },
    });
    const visitRow = entry?.note?.startsWith('Field visit ') ?? false;
    const own = personalDaysOff(a.employee as any);
    if (!isRestDay(a.date, visitRow ? null : entry, own.shiftWorkingDays, own.weeklyOffs)) continue;
    todo.push({ a, visit: v.request.requestNumber });
  }
  for (const { a, visit } of todo) {
    console.log(a.id, a.date.toISOString().slice(0, 10), a.employee.employeeCode, `${a.employee.firstName} ${a.employee.lastName ?? ''}`.trim(), visit);
  }
  console.log(`${todo.length} day(s)${apply ? ' crediting' : ' (dry run, pass --apply to credit)'}`);
  if (apply) {
    for (const { a } of todo) {
      const companyId = a.employee.companyId;
      const leaveType = await p.leaveType.findFirst({ where: { companyId, isCompOff: true } });
      if (!leaveType) { console.log(`skip ${a.id}: company ${companyId} has no comp-off leave type`); continue; }
      const year = a.date.getUTCFullYear();
      await p.$transaction(async (tx) => {
        if (await tx.compOffCredit.findUnique({ where: { attendanceId: a.id } })) return;
        await tx.compOffCredit.create({ data: { attendanceId: a.id, companyId, employeeId: a.employeeId, leaveTypeId: leaveType.id, date: a.date, reason: 'ATTENDANCE_DAY_OFF', year } });
        await tx.leaveBalance.upsert({
          where: { employeeId_leaveTypeId_year: { employeeId: a.employeeId, leaveTypeId: leaveType.id, year } },
          create: { employeeId: a.employeeId, leaveTypeId: leaveType.id, year, allocated: 1 },
          update: { allocated: { increment: 1 } },
        });
      });
    }
  }
  await p.$disconnect();
})();
