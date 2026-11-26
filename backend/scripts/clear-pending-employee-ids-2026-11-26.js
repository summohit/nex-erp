/**
 * 26 Nov 2026 — employee IDs are now given when HR approves onboarding.
 *  1. Clears the IDs handed out early to people still waiting on onboarding:
 *     the 8 joiners from 16 Nov (20256–20263) and the Test Exit account (20264).
 *     They get a fresh ID when approved.
 *  2. Moves Riya Singh (employee 123) from 20265 to 20256 so the sequence has no gap.
 *     Her biometric device code stays 20265 (Employee."biometricCode"), so device
 *     punches keep matching her.
 *
 * Dry run (default):  node scripts/clear-pending-employee-ids-2026-11-26.js
 * Apply:              node scripts/clear-pending-employee-ids-2026-11-26.js --apply
 */
require('dotenv').config({ quiet: true });
const { Client } = require('pg');

const PENDING_IDS = [114, 115, 116, 117, 118, 119, 120, 121, 122];
const RIYA = { id: 123, from: '20265', to: '20256' };

(async () => {
  const apply = process.argv.includes('--apply');
  const c = new Client({ connectionString: process.env.DATABASE_URL });
  await c.connect();
  try {
    const pending = await c.query(
      `select id, "employeeCode", "firstName", "lastName", "onboardingStatus"
         from "Employee" where id = any($1) and "onboardingStatus" <> 'COMPLETED' and "employeeCode" is not null
        order by "employeeCode"`, [PENDING_IDS]);
    console.log('IDs to clear:'); console.table(pending.rows);
    const col = await c.query(`select 1 from information_schema.columns where table_name = 'Employee' and column_name = 'biometricCode'`);
    if (!col.rowCount) throw new Error('Run prisma/manual-sql/2026-11-24-employee-biometric-code.sql first, so Riya keeps device code 20265.');
    const riya = await c.query(`select id, "employeeCode", "firstName", "lastName", "biometricCode" from "Employee" where id = $1`, [RIYA.id]);
    console.log('Renumber:'); console.table(riya.rows);
    if (riya.rows[0]?.employeeCode !== RIYA.from) throw new Error(`Employee ${RIYA.id} is not on ${RIYA.from}; stopping.`);
    if (!apply) { console.log(`Dry run: clear ${pending.rowCount}, move ${RIYA.from} → ${RIYA.to}. Re-run with --apply.`); return; }

    await c.query('begin');
    const res = await c.query(
      `update "Employee" set "employeeCode" = null where id = any($1) and "onboardingStatus" <> 'COMPLETED'`, [PENDING_IDS]);
    await c.query(
      `update "Employee" set "employeeCode" = $1, "biometricCode" = coalesce("biometricCode", $2) where id = $3 and "employeeCode" = $2`,
      [RIYA.to, RIYA.from, RIYA.id]);
    await c.query('commit');
    console.log(`Cleared ${res.rowCount} IDs; employee ${RIYA.id} is now ${RIYA.to} (device code kept).`);
  } catch (e) {
    await c.query('rollback').catch(() => {});
    throw e;
  } finally {
    await c.end();
  }
})().catch((e) => { console.error(e.message); process.exit(1); });
