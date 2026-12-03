// Re-copy flagged documents from the ORIGINAL file (tr=orig-true), not ImageKit's compressed delivery,
// verify byte-identical originals, then remove the earlier compressed private copy (made by us, unused).
require(process.cwd() + '/node_modules/dotenv').config({ quiet: true });
const axios = require('axios'), FormData = require('form-data'), crypto = require('crypto'), fs = require('fs'), path = require('path');
const KEY = process.env.IMAGEKIT_PRIVATE_KEY, EP = process.env.IMAGEKIT_URL_ENDPOINT.replace(/\/?$/, '/');
const OUT = path.join(__dirname, 'doc-private-map-2026-12-03.json');
const auth = 'Basic ' + Buffer.from(KEY + ':').toString('base64');
const sign = (url) => { const t = Math.floor(Date.now() / 1000) + 600; const s = crypto.createHmac('sha1', KEY).update(url.replace(EP, '') + t).digest('hex'); return `${url}${url.includes('?') ? '&' : '?'}ik-t=${t}&ik-s=${s}`; };
const md5 = (b) => crypto.createHash('md5').update(Buffer.from(b)).digest('hex');
(async () => {
  const d = JSON.parse(fs.readFileSync(OUT, 'utf8'));
  const bad = Object.entries(d).filter(([, x]) => !x.ok);
  let ok = 0, fail = [];
  for (const [id, x] of bad) {
    try {
      const src = await axios.get(sign(x.oldUrl.split('?')[0] + '?tr=orig-true'), { responseType: 'arraybuffer', timeout: 60000 });
      const buf = Buffer.from(src.data);
      const ext = path.extname(x.oldUrl.split('?')[0]);
      const form = new FormData();
      form.append('file', buf.toString('base64')); form.append('fileName', crypto.randomBytes(16).toString('hex') + ext);
      form.append('folder', '/employee_documents'); form.append('isPrivateFile', 'true'); form.append('useUniqueFileName', 'false');
      const up = await axios.post('https://upload.imagekit.io/api/v1/files/upload', form, { headers: { ...form.getHeaders(), Authorization: auth }, maxBodyLength: Infinity, timeout: 120000 });
      const chk = await axios.get(sign(up.data.url + '?tr=orig-true'), { responseType: 'arraybuffer', timeout: 60000 });
      if (md5(chk.data) !== md5(buf)) { fail.push(id + ' mismatch'); continue; }
      const oldCopy = x.fileId;
      Object.assign(x, { ok: true, newUrl: up.data.url, fileId: up.data.fileId, bytes: buf.length, origMatch: true });
      if (oldCopy) { try { await axios.delete(`https://api.imagekit.io/v1/files/${oldCopy}`, { headers: { Authorization: auth } }); } catch (e) {} }
      ok++;
    } catch (e) { fail.push(id + ' ' + (e.response?.status || e.message)); }
  }
  fs.writeFileSync(OUT, JSON.stringify(d, null, 1));
  const v = Object.values(d);
  console.log('re-copied', ok, 'failed', fail.length, fail.slice(0, 10).join(' | '));
  console.log('TOTAL ok', v.filter((x) => x.ok).length, 'of', v.length);
})();
