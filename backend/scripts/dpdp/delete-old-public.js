// DPDP Part A step 4: delete the OLD public copies of documents that now use private copies.
// Skips any old file still referenced elsewhere (e.g. JobApplication.resumeUrl).
// Dry run by default; pass --delete to actually delete. Writes results into the mapping file.
require(process.cwd() + '/node_modules/dotenv').config({ quiet: true });
const axios = require('axios'), fs = require('fs'), path = require('path'), { Client } = require('pg');
const KEY = process.env.IMAGEKIT_PRIVATE_KEY, EP = process.env.IMAGEKIT_URL_ENDPOINT.replace(/\/?$/, '/');
const OUT = path.join(__dirname, 'doc-private-map-2026-12-03.json');
const auth = { Authorization: 'Basic ' + Buffer.from(KEY + ':').toString('base64') };
const DO = process.argv.includes('--delete');
(async () => {
  const map = JSON.parse(fs.readFileSync(OUT, 'utf8'));
  const c = new Client({ connectionString: process.env.DATABASE_URL }); await c.connect();
  const keep = new Set((await c.query(`select "resumeUrl" u from "JobApplication" where "resumeUrl" is not null`)).rows.map((r) => r.u.split('?')[0]));
  const current = new Map((await c.query(`select id, "fileUrl" from "EmployeeDocument"`)).rows.map((r) => [String(r.id), r.fileUrl]));
  await c.end();
  const ids = []; let skip = 0, notFound = 0;
  for (const [id, x] of Object.entries(map)) {
    const oldBase = x.oldUrl.split('?')[0];
    if (x.oldDeleted) continue;
    if (!x.ok || !x.origMatch || current.get(id) !== x.newUrl || keep.has(oldBase)) { skip++; continue; }
    const filePath = '/' + oldBase.replace(EP, '');
    const name = path.posix.basename(filePath), folder = path.posix.dirname(filePath);
    const r = await axios.get('https://api.imagekit.io/v1/files', { headers: auth, params: { path: folder, searchQuery: `name = "${name}"`, limit: 5 } });
    const f = (r.data || []).find((y) => y.filePath === filePath && !y.isPrivateFile);
    if (!f) { notFound++; continue; }
    x.oldFileId = f.fileId; ids.push([id, f.fileId]);
  }
  console.log(`old public files found ${ids.length}, skipped (still used / not switched) ${skip}, not found ${notFound}`);
  if (DO) {
    for (let i = 0; i < ids.length; i += 100) {
      const chunk = ids.slice(i, i + 100);
      await axios.post('https://api.imagekit.io/v1/files/batch/deleteByFileIds', { fileIds: chunk.map((x) => x[1]) }, { headers: auth });
      for (const [id] of chunk) map[id].oldDeleted = new Date().toISOString();
    }
    console.log('DELETED', ids.length);
  }
  fs.writeFileSync(OUT, JSON.stringify(map, null, 1));
})();
