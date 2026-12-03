// Re-check copies flagged "size different": compare ORIGINAL bytes (tr=orig-true) of old and new.
require(process.cwd() + '/node_modules/dotenv').config({ quiet: true });
const axios = require('axios'), crypto = require('crypto'), fs = require('fs'), path = require('path');
const KEY = process.env.IMAGEKIT_PRIVATE_KEY, EP = process.env.IMAGEKIT_URL_ENDPOINT.replace(/\/?$/, '/');
const OUT = path.join(__dirname, 'doc-private-map-2026-12-03.json');
const sign = (url) => { const t = Math.floor(Date.now() / 1000) + 600; const s = crypto.createHmac('sha1', KEY).update(url.replace(EP, '') + t).digest('hex'); return `${url}${url.includes('?') ? '&' : '?'}ik-t=${t}&ik-s=${s}`; };
const md5 = (b) => crypto.createHash('md5').update(Buffer.from(b)).digest('hex');
(async () => {
  const d = JSON.parse(fs.readFileSync(OUT, 'utf8'));
  const bad = Object.entries(d).filter(([, x]) => !x.ok && x.newUrl);
  let fixed = 0, still = [];
  for (const [id, x] of bad) {
    try {
      const a = await axios.get(sign(x.oldUrl.split('?')[0] + '?tr=orig-true'), { responseType: 'arraybuffer', timeout: 60000 });
      const b = await axios.get(sign(x.newUrl.split('?')[0] + '?tr=orig-true'), { responseType: 'arraybuffer', timeout: 60000 });
      if (md5(a.data) === md5(b.data)) { x.ok = true; x.origMatch = true; fixed++; } else still.push(id + ' ' + a.data.byteLength + '/' + b.data.byteLength);
    } catch (e) { still.push(id + ' ' + (e.response?.status || e.message)); }
  }
  fs.writeFileSync(OUT, JSON.stringify(d, null, 1));
  const v = Object.values(d);
  console.log('rechecked', bad.length, 'now identical', fixed, 'still different', still.length, still.slice(0, 10).join(' | '));
  console.log('TOTAL ok', v.filter((x) => x.ok).length, 'of', v.length, '| errors without copy', v.filter((x) => !x.newUrl).length);
})();
