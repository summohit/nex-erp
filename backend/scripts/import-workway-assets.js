/**
 * Workway → MIRA asset inventory import (25 Nov 2026).
 * Input: Saanvi's review workbook ("Inventory review" sheet, 1,271 rows).
 *
 *   node scripts/import-workway-assets.js --file <xlsx>            # dry run, writes nothing
 *   node scripts/import-workway-assets.js --file <xlsx> --apply    # import
 *
 * Decisions (25 Nov 2026):
 * - Consumables with the same category + sub category + name are merged into
 *   one item with the total quantity. Durable assets stay one item per row.
 * - No prices in the sheet: imported at ₹0, filled in later.
 * - "Lent" items come in as stock; assignments are recorded in MIRA later.
 * - Photos are copied from Workway's server into ImageKit (inventory/workway).
 *
 * Every item's notes carry "Imported from Workway (IDs …)" so the import can be
 * found again. The script refuses to run twice. Rollback:
 *   DELETE FROM "InventoryItem" WHERE "companyId"=1 AND notes LIKE 'Imported from Workway%';
 */
require('dotenv').config();
const fs = require('fs');
const path = require('path');
const XLSX = require('xlsx');
const { PrismaClient } = require('@prisma/client');
const { PrismaPg } = require('@prisma/adapter-pg');
const { Pool } = require('pg');

const arg = (k, d) => { const i = process.argv.indexOf(k); return i > -1 ? process.argv[i + 1] : d; };
const FILE = arg('--file');
const COMPANY = Number(arg('--company', 1));
const APPLY = process.argv.includes('--apply');
const OUT = arg('--out', path.join(path.dirname(FILE || '.'), 'workway-import-report'));
if (!FILE) { console.error('Usage: --file <xlsx> [--apply]'); process.exit(1); }

const TAG = 'Imported from Workway';
const JUNK_SERIAL = /^(|0|1|-|na|n\/a|nil|none)$/i;

function cleanSerial(s) {
  let v = String(s ?? '').replace(/\s+/g, ' ').trim();
  v = v.replace(/^(sr\.?\s*no\.?|serial\s*no\.?)\s*[-:]?\s*/i, '').trim();
  return JUNK_SERIAL.test(v) || v.length < 3 ? null : v;
}
const normName = (n) => String(n || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()
  .split(' ').map((w) => (w.length > 3 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w)).join(' ');
const titleName = (n) => String(n || '').replace(/\s+/g, ' ').trim();

function loadRows() {
  const wb = XLSX.readFile(FILE);
  const ws = wb.Sheets['Inventory review'];
  if (!ws) throw new Error('Sheet "Inventory review" not found');
  return XLSX.utils.sheet_to_json(ws, { defval: null }).filter((r) => r['Legacy ID'] != null);
}

// Workway kept one record per unit ("Coffee Mug 1".."Coffee Mug 20") but the
// review sheet put the batch total on every one of them. A batch = rows with
// the same description and base name and a quantity above 1; each counts 1.
const baseName = (n) => String(n || '').replace(/[\s\-]*\d+\s*$/, '').trim();
const descKey = (d) => String(d || '').replace(/\W+/g, ' ').trim().toUpperCase();
// Identical gifts tracked by count, not one by one (25 Nov 2026).
const MERGE_AS_STOCK = [['CES Bag', /^ces\s*bag\b/i], ['Coffee Mug', /^coffee\s*mug\b/i], ['Diwali Dry Fruit Box', /^diwali\s*dry\s*fruit\s*box\b/i]];

function buildItems(rows) {
  const fixes = [];
  const items = new Map();
  const batchSize = new Map();
  for (const r of rows) {
    if ((Number(r['Received Qty (Units)']) || 0) > 1) {
      const k = `${descKey(r['Legacy description'])}|${baseName(r['Asset name']).toUpperCase()}`;
      batchSize.set(k, (batchSize.get(k) || 0) + 1);
    }
  }
  let batchRows = 0;
  for (const r of rows) {
    let category = r['MIRA category'];
    let sub = r['MIRA subcategory'] || '';
    if (!category && /sim/i.test(r['Asset name'] || '')) {
      category = 'Mobile & Communication'; sub = 'SIM Card';
      fixes.push(`Legacy ${r['Legacy ID']} "${r['Asset name']}": no category → Mobile & Communication › SIM Card`);
    }
    if (!category) { fixes.push(`Legacy ${r['Legacy ID']}: no category — skipped`); continue; }
    const gift = MERGE_AS_STOCK.find(([, re]) => re.test(r['Asset name'] || ''));
    const type = gift ? 'CONSUMABLE' : (r['MIRA item type'] === 'ASSET' ? 'ASSET' : 'CONSUMABLE');
    let qty = Math.max(1, Math.round(Number(r['Received Qty (Units)']) || 1));
    // A weight/volume read as a count ("TOTAL 250 GM 1 PKT" → 250): use the packet count, else 1.
    const desc = String(r['Legacy description'] || '');
    const measure = desc.match(/(\d+)\s*(gm|gms|g|kg|ml|ltr|l)\b/i);
    if (qty > 1 && measure && Number(measure[1]) === qty) {
      const packs = desc.match(/(\d+)\s*(pkt|pkts|packet|packets|pcs|nos|bottle|bottles)\b/i);
      fixes.push(`Legacy ${r['Legacy ID']} "${r['Asset name']}": ${qty} was ${measure[0]} → ${packs ? Number(packs[1]) : 1}`);
      qty = packs ? Number(packs[1]) : 1;
    }
    if (qty > 1 && (batchSize.get(`${descKey(r['Legacy description'])}|${baseName(r['Asset name']).toUpperCase()}`) || 0) > 1) { qty = 1; batchRows++; }
    const status = ['IN_REPAIR', 'RETIRED'].includes(r['Suggested ERP status']) ? r['Suggested ERP status'] : 'ACTIVE';
    const key = type === 'ASSET' ? `A:${r['Legacy ID']}` : `C:${category}|${sub}|${gift ? gift[0].toLowerCase() : normName(baseName(r['Asset name']) || r['Asset name'])}`;
    const it = items.get(key) || {
      key, type, category, sub, name: gift ? gift[0] : (titleName(type === 'CONSUMABLE' ? (baseName(r['Asset name']) || r['Asset name']) : r['Asset name']) || sub || category),
      qty: 0, ids: [], images: [], serial: null, lent: 0, statuses: new Set(), descriptions: [],
    };
    it.qty += qty;
    it.ids.push(r['Legacy ID']);
    it.statuses.add(status);
    if (r['Legacy status'] === 'Lent') it.lent += qty;
    const img = String(r['Legacy image URL'] || '').trim();
    if (img && it.images.length < 10 && !it.images.includes(img)) it.images.push(img);
    if (type === 'ASSET') it.serial = cleanSerial(r['Legacy serial number']);
    const d = String(r['Legacy description'] || '').trim();
    if (d && it.descriptions.length < 3) it.descriptions.push(d);
    items.set(key, it);
  }
  for (const it of items.values()) {
    // A merged consumable is in use unless every row was broken/lost.
    it.status = it.statuses.has('ACTIVE') ? 'ACTIVE' : (it.statuses.has('IN_REPAIR') ? 'IN_REPAIR' : 'RETIRED');
  }
  fixes.push(`${batchRows} batch rows counted as 1 unit each (sheet had the batch total on every row)`);
  return { items: [...items.values()], fixes };
}

function notesFor(it, imageUrls) {
  const lines = [`${TAG} (IDs ${it.ids.join(', ')}).`];
  if (it.lent) lines.push(`${it.lent} unit(s) were lent in Workway — record the assignment in MIRA.`);
  if (it.descriptions.length) lines.push(`Workway notes: ${it.descriptions.join(' / ').replace(/\s+/g, ' ').slice(0, 600)}`);
  const purchase = {
    unitCount: it.qty, itemsPerUnit: 1, purchaseMode: 'UNIT', pricePerQty: 0, orderedQty: it.qty,
    amc: null, monthlyLimit: null, lowStockAt: null, totalAmount: 0, subcategory: it.sub, keepLocation: false,
  };
  return `${lines.join('\n')}\n[[inventory-purchase:${JSON.stringify(purchase)}]]`;
}

async function copyImage(url, cache) {
  if (cache[url]) return cache[url];
  const key = process.env.IMAGEKIT_PRIVATE_KEY;
  if (!key) throw new Error('IMAGEKIT_PRIVATE_KEY missing');
  const form = new FormData();
  form.append('file', url); // ImageKit fetches the URL itself
  form.append('fileName', path.basename(new URL(url).pathname));
  form.append('folder', '/inventory/workway');
  form.append('useUniqueFileName', 'true');
  const res = await fetch('https://upload.imagekit.io/api/v1/files/upload', {
    method: 'POST', body: form, signal: AbortSignal.timeout(60000),
    headers: { Authorization: 'Basic ' + Buffer.from(key + ':').toString('base64') },
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok || !body.url) throw new Error(body.message || `HTTP ${res.status}`);
  cache[url] = body.url;
  return body.url;
}

async function main() {
  const rows = loadRows();
  const { items, fixes } = buildItems(rows);
  fs.mkdirSync(OUT, { recursive: true });

  const counts = items.reduce((a, it) => { a[it.type] = (a[it.type] || 0) + 1; return a; }, {});
  const byCat = items.reduce((a, it) => { a[it.category] = (a[it.category] || 0) + 1; return a; }, {});
  console.log(`${rows.length} rows → ${items.length} MIRA items`, counts);
  console.log('by category', byCat);
  console.log(`no sub category: ${items.filter((i) => !i.sub).length} items; serials kept: ${items.filter((i) => i.serial).length}`);
  console.log(`statuses`, items.reduce((a, it) => { a[it.status] = (a[it.status] || 0) + 1; return a; }, {}));
  fixes.forEach((f) => console.log('fix:', f));

  const csv = ['type,category,sub_category,name,quantity,status,serial,lent,images,workway_ids']
    .concat(items.map((it) => [it.type, it.category, it.sub, it.name, it.qty, it.status, it.serial || '', it.lent, it.images.length, it.ids.join(' ')]
      .map((v) => `"${String(v).replace(/"/g, '""')}"`).join(',')));
  fs.writeFileSync(path.join(OUT, 'plan.csv'), csv.join('\n'));
  console.log('plan written to', path.join(OUT, 'plan.csv'));

  if (!APPLY) { console.log('\nDRY RUN — nothing written. Add --apply to import.'); return; }

  const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 5 });
  const prisma = new PrismaClient({ adapter: new PrismaPg(pool) });
  try {
    const already = await prisma.inventoryItem.findMany({ where: { companyId: COMPANY, notes: { startsWith: TAG } }, select: { id: true } });
    if (already.length && !process.argv.includes('--replace')) throw new Error(`${already.length} Workway items already imported — refusing to import twice (use --replace).`);
    if (already.length) {
      const ids = already.map((i) => i.id);
      const used = await prisma.inventoryTransaction.count({ where: { itemId: { in: ids }, type: { not: 'PURCHASE' } } });
      if (used) throw new Error(`${used} assignments/usage already recorded on imported items — not replacing.`);
      const del = await prisma.inventoryItem.deleteMany({ where: { id: { in: ids } } });
      console.log(`removed previous import: ${del.count} items`);
    }
    const admin = await prisma.user.findFirst({ where: { companyId: COMPANY, role: { in: ['SUPERADMIN', 'SUPER_ADMIN'] } }, orderBy: { id: 'asc' }, select: { id: true } });

    // Photos first (resumable): cache in the report folder.
    const cacheFile = path.join(OUT, 'image-map.json');
    const cache = fs.existsSync(cacheFile) ? JSON.parse(fs.readFileSync(cacheFile, 'utf8')) : {};
    const urls = [...new Set(items.flatMap((i) => i.images))].filter((u) => !cache[u]);
    let done = 0; const failed = [];
    for (let i = 0; i < urls.length; i += 5) {
      await Promise.all(urls.slice(i, i + 5).map((u) => copyImage(u, cache).catch((e) => failed.push(`${u} ${e.message}`))));
      done += Math.min(5, urls.length - i);
      if (done % 100 < 5) { fs.writeFileSync(cacheFile, JSON.stringify(cache)); console.log(`photos ${done}/${urls.length}`); }
    }
    fs.writeFileSync(cacheFile, JSON.stringify(cache));
    if (failed.length) fs.writeFileSync(path.join(OUT, 'photo-failures.txt'), failed.join('\n'));
    console.log(`photos copied; ${failed.length} failed (those items keep the Workway link)`);

    let created = 0;
    for (const it of items) {
      const imageUrls = it.images.map((u) => cache[u] || u);
      await prisma.$transaction(async (tx) => {
        const item = await tx.inventoryItem.create({
          data: {
            // MIRA stores the category as a code ("Gifts & Welcome Kit" → GIFTS_WELCOME_KIT).
            companyId: COMPANY, name: it.name, category: String(it.category).toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_|_$/g, ''), itemType: it.type, unit: 'units',
            quantity: it.qty, unitCost: 0, imageUrls, serialNumber: it.serial, notes: notesFor(it, imageUrls), status: it.status,
          },
        });
        await tx.inventoryTransaction.create({
          data: { companyId: COMPANY, itemId: item.id, type: 'PURCHASE', quantity: it.qty, date: new Date(), purpose: 'Initial Purchase', reason: 'unitCost:0', createdById: admin?.id ?? null },
        });
      });
      if (++created % 100 === 0) console.log(`items ${created}/${items.length}`);
    }
    console.log(`DONE: ${created} items imported.`);
  } finally {
    await prisma.$disconnect(); await pool.end();
  }
}

main().catch((e) => { console.error('FAILED:', e.message); process.exit(1); });
