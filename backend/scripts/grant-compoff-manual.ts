// Credit 1 comp-off day by hand for a worked day the automatic rule does not
// cover. Each day must have a clock-in and clock-out; one credit per day, so it
// is safe to re-run (a day already credited, e.g. by the field-visit backfill,
// is skipped). Dry run by default; pass --apply to write.
//
// With no --name/--emp it credits the GRANTS list below (23 Dec 2026):
//   npx ts-node scripts/grant-compoff-manual.ts
// Or one person and day:
//   npx ts-node scripts/grant-compoff-manual.ts --name="Mohit Singh" --date=2026-12-12
//   (or --emp=<employee code> instead of --name)
import 'dotenv/config'; import { PrismaClient } from '@prisma/client'; import { PrismaPg } from '@prisma/adapter-pg';
const p = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) } as any);
const arg = (k: string) => process.argv.find((a) => a.startsWith(`--${k}=`))?.slice(k.length + 3);

type Grant = { name?: string; emp?: string; date: string };
/** Agreed 23 Dec 2026, for the time being. */
const GRANTS: Grant[] = [
  { emp: '20223', date: '2026-12-12' },       // Mohit Singh, Sat 12 Dec, came in on a rostered working day
  { emp: '20220', date: '2026-12-06' },        // Amit Kumar, Sun 6 Dec, field visit FVR/1226/08
];

async function grant(g: Grant, apply: boolean) {
  const date = new Date(`${g.date}T00:00:00.000Z`);
  const [first, ...rest] = (g.name ?? '').trim().split(/\s+/);
  const people = await p.employee.findMany({
    where: g.emp ? { employeeCode: g.emp } : { firstName: { equals: first, mode: 'insensitive' }, ...(rest.length ? { lastName: { equals: rest.join(' '), mode: 'insensitive' } } : {}) },
    select: { id: true, companyId: true, employeeCode: true, firstName: true, lastName: true },
  });
  if (people.length !== 1) {
    console.log(`${g.name ?? g.emp}: ${people.length} people match; use the employee code (emp) instead.`);
    for (const e of people) console.log('  ', e.employeeCode, e.firstName, e.lastName ?? '');
    return;
  }
  const e = people[0];
  const who = `${e.employeeCode} ${e.firstName} ${e.lastName ?? ''}`.trim();
  const a = await p.attendance.findUnique({ where: { employeeId_date: { employeeId: e.id, date } }, include: { compOffCredit: true } });
  if (!a?.clockIn || !a.clockOut) { console.log(`${who}: no clock-in and clock-out on ${g.date}; nothing credited.`); return; }
  if (a.compOffCredit) { console.log(`${who}: ${g.date} already has a comp-off credit; skipped.`); return; }
  const leaveType = await p.leaveType.findFirst({ where: { companyId: e.companyId, isCompOff: true } });
  if (!leaveType) { console.log(`${who}: no comp-off leave type in this company.`); return; }
  const year = date.getUTCFullYear();
  console.log(`${who}: ${g.date} worked ${a.clockIn.toISOString()} to ${a.clockOut.toISOString()} -> +1 ${leaveType.name} (${year})${apply ? '' : ' (dry run)'}`);
  if (!apply) return;
  await p.$transaction(async (tx) => {
    if (await tx.compOffCredit.findUnique({ where: { attendanceId: a.id } })) return;
    await tx.compOffCredit.create({ data: { attendanceId: a.id, companyId: e.companyId, employeeId: e.id, leaveTypeId: leaveType.id, date, reason: 'DAY_OFF', year } });
    await tx.leaveBalance.upsert({
      where: { employeeId_leaveTypeId_year: { employeeId: e.id, leaveTypeId: leaveType.id, year } },
      create: { employeeId: e.id, leaveTypeId: leaveType.id, year, allocated: 1 },
      update: { allocated: { increment: 1 } },
    });
  });
  console.log(`${who}: credited.`);
}

(async () => {
  const apply = process.argv.includes('--apply');
  const date = arg('date'); const name = arg('name'); const emp = arg('emp');
  const list: Grant[] = name || emp ? (date ? [{ name, emp, date }] : []) : GRANTS;
  if (!list.length) console.log('Give --date=YYYY-MM-DD with --name or --emp, or no arguments for the built-in list.');
  for (const g of list) await grant(g, apply);
  if (list.length && !apply) console.log('Dry run: pass --apply to credit.');
  await p.$disconnect();
})();
