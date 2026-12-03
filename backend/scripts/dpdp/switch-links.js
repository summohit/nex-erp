// DPDP Part A step 2: point every EmployeeDocument at its verified private copy.
// Only rows whose current fileUrl still equals the mapped oldUrl are changed (safe re-run).
// Rollback: node scripts/dpdp/switch-links.js --rollback
require(process.cwd() + '/node_modules/dotenv').config({ quiet: true });
const { Client } = require('pg'); const fs = require('fs'); const path = require('path');
const map = JSON.parse(fs.readFileSync(path.join(__dirname, 'doc-private-map-2026-12-03.json'), 'utf8'));
const back = process.argv.includes('--rollback');
(async () => {
  const c = new Client({ connectionString: process.env.DATABASE_URL }); await c.connect();
  let n = 0, skipped = 0;
  await c.query('BEGIN');
  for (const [id, x] of Object.entries(map)) {
    if (!x.ok || !x.origMatch || !x.newUrl) { skipped++; continue; }
    const [from, to] = back ? [x.newUrl, x.oldUrl] : [x.oldUrl, x.newUrl];
    const r = await c.query('update "EmployeeDocument" set "fileUrl"=$1 where id=$2 and "fileUrl"=$3', [to, Number(id), from]);
    n += r.rowCount;
  }
  await c.query('COMMIT'); await c.end();
  console.log((back ? 'rolled back ' : 'switched ') + n + ', skipped ' + skipped);
})();
