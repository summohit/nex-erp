/**
 * 26 Nov 2026 (point 15): rounds of candidates already rejected stayed SCHEDULED.
 * Marks them CANCELLED with the reason "Candidate rejected[: <rejection reason>]".
 * Dry run by default; --apply to save.
 */
require('dotenv').config({ quiet: true });
const { Client } = require('pg');
(async () => {
  const apply = process.argv.includes('--apply');
  const c = new Client({ connectionString: process.env.DATABASE_URL });
  await c.connect();
  try {
    const { rows } = await c.query(`select i.id, i.title, a."fullName", a."rejectionReason"
      from "Interview" i join "JobApplication" a on a.id = i."applicationId"
      where a.status = 'REJECTED' and i.status = 'SCHEDULED' order by i.id`);
    console.log(`${rows.length} rounds to cancel`);
    if (!apply) { console.table(rows.map(r => ({ id: r.id, candidate: r.fullName, round: r.title }))); return; }
    await c.query('begin');
    for (const r of rows) {
      const reason = `Candidate rejected${r.rejectionReason && String(r.rejectionReason).trim() ? ': ' + String(r.rejectionReason).trim() : ''}`;
      await c.query(`update "Interview" set status = 'CANCELLED', feedback = coalesce(nullif(trim(feedback), ''), $1), "updatedAt" = now() where id = $2 and status = 'SCHEDULED'`, [reason, r.id]);
    }
    await c.query('commit');
    console.log(`Cancelled ${rows.length} rounds.`);
  } catch (e) { await c.query('rollback').catch(() => {}); throw e; } finally { await c.end(); }
})().catch(e => { console.error(e.message); process.exit(1); });
