/**
 * DPDP Part A (3 Dec 2026): copy every EmployeeDocument file to a PRIVATE
 * ImageKit file in /employee_documents. Does NOT change the database and does
 * NOT delete anything — it only makes private copies, checks each one opens
 * (signed) with the same size, and writes a mapping file for the later switch.
 * Run from backend/: node scripts/dpdp/copy-docs-private.js
 */
require(process.cwd() + '/node_modules/dotenv').config({ quiet: true });
const { Client } = require('pg');
const axios = require('axios');
const FormData = require('form-data');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const KEY = process.env.IMAGEKIT_PRIVATE_KEY;
const EP = process.env.IMAGEKIT_URL_ENDPOINT.replace(/\/?$/, '/');
const OUT = path.join(__dirname, 'doc-private-map-2026-12-03.json');
const sign = (url, s = 600) => { const clean = url.split('?')[0]; const t = Math.floor(Date.now() / 1000) + s; const sig = crypto.createHmac('sha1', KEY).update(clean.replace(EP, '') + t).digest('hex'); return `${clean}?ik-t=${t}&ik-s=${sig}`; };
const auth = 'Basic ' + Buffer.from(KEY + ':').toString('base64');

(async () => {
  const done = fs.existsSync(OUT) ? JSON.parse(fs.readFileSync(OUT, 'utf8')) : {};
  const c = new Client({ connectionString: process.env.DATABASE_URL }); await c.connect();
  const { rows } = await c.query(`select id, "fileUrl", "fileName" from "EmployeeDocument" order by id`);
  await c.end();
  const todo = rows.filter((r) => !done[r.id]?.ok && r.fileUrl && r.fileUrl.startsWith(EP));
  console.log(`documents ${rows.length}, already copied ${rows.length - todo.length}, to copy ${todo.length}`);
  let ok = 0, fail = 0;
  const work = async (r) => {
    try {
      const src = await axios.get(sign(r.fileUrl), { responseType: 'arraybuffer', timeout: 60000 });
      const buf = Buffer.from(src.data);
      const ext = path.extname(r.fileUrl.split('?')[0]) || path.extname(r.fileName || '') || '';
      const form = new FormData();
      form.append('file', buf.toString('base64'));
      form.append('fileName', `${crypto.randomBytes(16).toString('hex')}${ext}`);
      form.append('folder', '/employee_documents');
      form.append('isPrivateFile', 'true');
      form.append('useUniqueFileName', 'false');
      const up = await axios.post('https://upload.imagekit.io/api/v1/files/upload', form, { headers: { ...form.getHeaders(), Authorization: auth }, maxBodyLength: Infinity, timeout: 120000 });
      const newUrl = up.data.url;
      const check = await axios.get(sign(newUrl), { responseType: 'arraybuffer', timeout: 60000 });
      let plainBlocked = false;
      try { await axios.get(newUrl, { timeout: 30000 }); } catch (e) { plainBlocked = true; }
      const same = Buffer.from(check.data).length === buf.length;
      done[r.id] = { ok: same, oldUrl: r.fileUrl, newUrl, fileId: up.data.fileId, bytes: buf.length, plainBlocked };
      same ? ok++ : fail++;
    } catch (e) {
      done[r.id] = { ok: false, oldUrl: r.fileUrl, error: (e.response?.status || '') + ' ' + (e.response?.data?.message || e.message) };
      fail++;
    }
    if ((ok + fail) % 20 === 0) { fs.writeFileSync(OUT, JSON.stringify(done, null, 1)); console.log(`progress ${ok + fail}/${todo.length} ok ${ok} fail ${fail}`); }
  };
  for (let i = 0; i < todo.length; i += 3) await Promise.all(todo.slice(i, i + 3).map(work));
  fs.writeFileSync(OUT, JSON.stringify(done, null, 1));
  const all = Object.values(done);
  console.log(`FINISHED copied ok ${all.filter((x) => x.ok).length}, failed ${all.filter((x) => !x.ok).length}, plain link blocked on ${all.filter((x) => x.plainBlocked).length}`);
})();
