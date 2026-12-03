// Final check: every private copy's ORIGINAL file is byte-identical to the old document's original.
require(process.cwd() + '/node_modules/dotenv').config({ quiet: true });
const axios = require('axios'), crypto = require('crypto'), fs = require('fs'), path = require('path');
const KEY = process.env.IMAGEKIT_PRIVATE_KEY, EP = process.env.IMAGEKIT_URL_ENDPOINT.replace(/\/?$/, '/');
const OUT = path.join(__dirname, 'doc-private-map-2026-12-03.json');
const sign = (url) => { const t = Math.floor(Date.now() / 1000) + 600; const s = crypto.createHmac('sha1', KEY).update(url.replace(EP, '') + t).digest('hex'); return `${url}${url.includes('?') ? '&' : '?'}ik-t=${t}&ik-s=${s}`; };
const md5 = (b) => crypto.createHash('md5').update(Buffer.from(b)).digest('hex');
(async () => {
  const d = JSON.parse(fs.readFileSync(OUT, 'utf8'));
  const todo = Object.entries(d).filter(([, x]) => !x.origMatch);
  let same = 0, diff = [];
  for (let i = 0; i < todo.length; i += 4) await Promise.all(todo.slice(i, i + 4).map(async ([id, x]) => {
    try {
      const [a, b] = await Promise.all([x.oldUrl, x.newUrl].map((u) => axios.get(sign(u.split('?')[0] + '?tr=orig-true'), { responseType: 'arraybuffer', timeout: 60000 })));
      if (md5(a.data) === md5(b.data)) { x.origMatch = true; same++; } else { x.ok = false; diff.push(id); }
    } catch (e) { diff.push(id + ' ' + (e.response?.status || e.message)); }
  }));
  fs.writeFileSync(OUT, JSON.stringify(d, null, 1));
  const v = Object.values(d);
  console.log('verified', same, 'different', diff.length, diff.slice(0, 10).join(' | '));
  console.log('ALL identical originals:', v.filter((x) => x.origMatch).length, 'of', v.length);
})();
