// MIRA Play Store screenshots (18 Dec 2026).
// Style after the big CRM listings: a solid brand panel with soft rings, one bold
// headline, the phone showing the app's real blue-header UI, and one card that
// "pops out" of the phone to show the key moment. Generic: no company name.
// Writes m1..m6.html into $SP; build-mira.sh captures them at 1080 x 1920.
const fs = require('fs');
const path = require('path');
const { icon, BASE_CSS } = require('./common.js');
const SP = process.env.SP;

const MARK = 'data:image/png;base64,' + fs.readFileSync(
  path.join(__dirname, '..', '..', '..', 'frontend', 'public', 'mira-small-logo.png')).toString('base64');

const BLUE = '#1373E5', DEEP = '#0F5DBA', INK = '#0F172A', MUTED = '#64748B', LINE = '#E2E8F0', GREEN = '#16A34A';

/* ---------------- shared app chrome (360 dp wide, like the app) ---------------- */
const statusBar = (c = '#fff') => `<div class="sb" style="color:${c}"><span>9:41</span><div class="r">
<svg width="15" height="10" viewBox="0 0 15 10"><rect x="0" y="6" width="2.6" height="4" rx=".6" fill="${c}"/><rect x="4" y="4" width="2.6" height="6" rx=".6" fill="${c}"/><rect x="8" y="2" width="2.6" height="8" rx=".6" fill="${c}"/><rect x="12" y="0" width="2.6" height="10" rx=".6" fill="${c}"/></svg>
<svg width="14" height="11" viewBox="0 0 16 12"><path d="M8 10.2 1 4.4a10.6 10.6 0 0 1 14 0Z" fill="${c}"/></svg>
<span class="batt" style="border-color:${c}"><i style="background:${c}"></i></span></div></div>`;

const blueHeader = ({ title, sub, back = false, initials = 'PS', extra = '' }) => `<div class="bh">
${statusBar()}
<div class="bhrow">
 <div class="ib">${icon(back ? 'chevron-right' : 'menu', 19, '#fff', 2.2).replace('<svg', back ? '<svg style="transform:rotate(180deg)"' : '<svg')}</div>
 <div class="bht"><div class="t">${title}</div>${sub ? `<div class="s">${sub}</div>` : ''}</div>
 <div class="ib">${icon('bell', 18, '#fff', 2)}<span class="bdot"></span></div>
 <div class="ini">${initials}</div>
</div>${extra}</div>`;

const APP_CSS = `
.app{width:360px;height:780px;background:#F1F5F9;position:relative;overflow:hidden}
.sb{height:30px;display:flex;align-items:center;justify-content:space-between;padding:0 20px;font-size:12.5px;font-weight:700}
.sb .r{display:flex;align-items:center;gap:6px}
.batt{width:20px;height:10px;border:1.4px solid;border-radius:3px;position:relative;display:block}
.batt i{position:absolute;left:1.4px;top:1.4px;bottom:1.4px;width:12px;border-radius:1px;display:block}
.bh{background:linear-gradient(150deg,${BLUE} 0%,${DEEP} 100%);border-radius:0 0 28px 28px;padding:0 0 84px;position:relative;overflow:hidden}
.bh:after{content:'';position:absolute;right:-60px;top:-50px;width:200px;height:200px;border-radius:50%;background:rgba(255,255,255,.07)}
.bhrow{display:flex;align-items:center;gap:8px;padding:10px 20px 0;position:relative;z-index:2}
.ib{width:40px;height:40px;border-radius:20px;background:rgba(255,255,255,.16);display:flex;align-items:center;justify-content:center;position:relative;flex:none}
.bdot{position:absolute;top:9px;right:10px;width:9px;height:9px;border-radius:5px;background:#EF4444;border:1.5px solid ${BLUE}}
.ini{width:40px;height:40px;border-radius:20px;background:#fff;color:${BLUE};font-size:13px;font-weight:800;display:flex;align-items:center;justify-content:center;flex:none}
.bht{flex:1;min-width:0;padding-left:4px}
.bht .t{color:#fff;font-size:20px;font-weight:800;letter-spacing:-.2px}
.bht .s{color:#DBEAFE;font-size:13px;margin-top:3px}
.tabs{display:flex;gap:4px;margin:16px 20px 0;background:rgba(255,255,255,.16);border-radius:14px;padding:4px;position:relative;z-index:2}
.tab{flex:1;text-align:center;padding:8px 0;border-radius:10px;color:rgba(255,255,255,.9);font-size:12.5px;font-weight:600}
.tab.on{background:#fff;color:${BLUE};font-weight:700}
.tab b{display:inline-block;min-width:17px;padding:0 4px;height:17px;line-height:17px;border-radius:9px;font-size:10px;margin-left:4px;background:rgba(255,255,255,.25)}
.tab.on b{background:#DBEAFE}
.content{padding:0 16px;margin-top:-64px;position:relative;z-index:3}
.card{background:#fff;border-radius:20px;box-shadow:0 4px 14px rgba(15,23,42,.06);padding:16px;margin-bottom:12px}
.h{font-size:15.5px;font-weight:700;color:${INK}}
.m{font-size:12.5px;color:${MUTED}}
.row{display:flex;align-items:center}
.chip{display:inline-flex;align-items:center;gap:4px;padding:4px 9px;border-radius:999px;font-size:11px;font-weight:700}
.btn{display:flex;align-items:center;justify-content:center;gap:6px;border-radius:12px;font-size:13px;font-weight:700;height:38px}
.av{width:38px;height:38px;border-radius:19px;display:flex;align-items:center;justify-content:center;font-size:13px;font-weight:800;color:#fff;flex:none}
`;

const av = (t, c) => `<div class="av" style="background:${c}">${t}</div>`;

/* ---------------- Screen 1: home / attendance ---------------- */
const qa = (n, ic, bg, col) => `<div style="flex:1;display:flex;flex-direction:column;align-items:center;gap:7px">
<div style="width:48px;height:48px;border-radius:16px;background:${bg};display:flex;align-items:center;justify-content:center">${icon(ic, 21, col, 2)}</div>
<div style="font-size:11px;font-weight:600;color:#334155">${n}</div></div>`;
const s1 = `${blueHeader({ title: 'Hi, Priya', sub: 'Tuesday, 16 December' })}
<div class="content">
 <div class="card">
  <div class="row" style="justify-content:space-between">
   <div><div style="font-size:11px;font-weight:700;color:#94A3B8;letter-spacing:.8px">TODAY'S ATTENDANCE</div>
   <div style="font-size:30px;font-weight:800;color:${INK};letter-spacing:-.5px;margin-top:6px;font-variant-numeric:tabular-nums">03:42:18</div>
   <div class="m" style="margin-top:2px">Shift 09:30 – 18:30</div></div>
   <svg width="66" height="66" viewBox="0 0 66 66"><circle cx="33" cy="33" r="27" stroke="#DBEAFE" stroke-width="6" fill="none"/><circle cx="33" cy="33" r="27" stroke="${BLUE}" stroke-width="6" fill="none" stroke-linecap="round" stroke-dasharray="169.6" stroke-dashoffset="95" transform="rotate(-90 33 33)"/><text x="33" y="37" text-anchor="middle" font-size="12" font-weight="800" fill="${INK}">44%</text></svg>
  </div>
  <div class="row" style="gap:10px;margin-top:14px">
   <div class="chip" style="background:#DCFCE7;color:${GREEN}">● Clocked in 09:02</div>
   <div style="flex:1"></div>
   <div class="btn" style="background:#EF4444;color:#fff;padding:0 18px;border-radius:19px">Clock out</div>
  </div>
 </div>
 <div class="card">
  <div class="h" style="margin-bottom:14px">Quick actions</div>
  <div class="row">${qa('Leave', 'umbrella', '#EFF6FF', BLUE)}${qa('Attendance', 'clock', '#ECFDF5', GREEN)}${qa('Expense', 'receipt', '#FFF7ED', '#EA580C')}${qa('Field visit', 'map-pin', '#F5F3FF', '#7C3AED')}</div>
  <div class="row" style="margin-top:14px">${qa('Approvals', 'inbox', '#FEF2F2', '#DC2626')}${qa('Payslips', 'wallet', '#ECFEFF', '#0891B2')}${qa('Vault', 'folder-lock', '#EFF6FF', BLUE)}${qa('Tasks', 'list-checks', '#F0FDF4', GREEN)}</div>
 </div>
 <div class="row" style="gap:12px">
  <div class="card" style="flex:1"><div class="m">This week</div><div style="font-size:22px;font-weight:800;color:${INK};margin-top:4px">38h 20m</div><div class="chip" style="background:#DCFCE7;color:${GREEN};margin-top:8px">▲ 6% vs avg</div></div>
  <div class="card" style="flex:1"><div class="m">Leave balance</div><div style="font-size:22px;font-weight:800;color:${INK};margin-top:4px">12 days</div><div class="chip" style="background:#EFF6FF;color:${BLUE};margin-top:8px">CL 7 · SL 5</div></div>
 </div>
</div>`;
const f1 = `<div class="fc"><div class="row" style="gap:12px">
 <div style="width:52px;height:52px;border-radius:16px;overflow:hidden;background:linear-gradient(135deg,#BFDBFE,#93C5FD);display:flex;align-items:center;justify-content:center">${icon('user', 28, '#fff', 2)}</div>
 <div style="flex:1"><div class="h">Clocked in · 09:02 AM</div><div class="m" style="margin-top:2px">Live photo and location verified</div></div>
 <div style="width:34px;height:34px;border-radius:17px;background:#DCFCE7;display:flex;align-items:center;justify-content:center">${icon('check', 18, GREEN, 3)}</div>
</div></div>`;

/* ---------------- Screen 2: approvals ---------------- */
const req = (ini, c, name, what, when, tag, tc, tbg) => `<div class="card">
 <div class="row" style="gap:12px">${av(ini, c)}
  <div style="flex:1;min-width:0"><div class="h" style="font-size:14.5px">${name}</div><div class="m" style="margin-top:2px">${what}</div></div>
  <div class="chip" style="background:${tbg};color:${tc}">${tag}</div></div>
 <div class="m" style="margin:10px 0 12px;font-size:12px">${when}</div>
 <div class="row" style="gap:10px"><div class="btn" style="flex:1;background:#FEF2F2;color:#DC2626">${icon('x', 15, '#DC2626', 2.6)}Reject</div>
 <div class="btn" style="flex:1;background:${BLUE};color:#fff">${icon('check', 15, '#fff', 2.8)}Approve</div></div></div>`;
const s2 = `${blueHeader({ title: 'Approvals', sub: '7 requests need your action', initials: 'AK',
  extra: `<div class="tabs"><div class="tab on">Leave<b>4</b></div><div class="tab">Attendance<b>2</b></div><div class="tab">Extra hours<b>1</b></div></div>` })}
<div class="content">
 ${req('RV', '#6366F1', 'Rahul Verma', 'Casual leave · 2 days', '22 – 23 Dec · Family function', 'Pending', '#B45309', '#FEF3C7')}
 ${req('NS', '#0EA5E9', 'Neha Sharma', 'Sick leave · 1 day', '17 Dec · Fever, will share report', 'Pending', '#B45309', '#FEF3C7')}
 ${req('AJ', '#F59E0B', 'Aman Joshi', 'Work from home · 1 day', '19 Dec · Internet installation', 'Pending', '#B45309', '#FEF3C7')}
</div>`;
const f2 = `<div class="fc"><div class="row" style="gap:12px">
 <div style="width:44px;height:44px;border-radius:22px;background:#DCFCE7;display:flex;align-items:center;justify-content:center">${icon('circle-check-big', 24, GREEN, 2.4)}</div>
 <div style="flex:1"><div class="h">Leave approved</div><div class="m" style="margin-top:2px">Rahul Verma · 22 – 23 Dec</div></div></div></div>`;

/* ---------------- Screen 3: field visits ---------------- */
const map = `<svg width="328" height="250" viewBox="0 0 328 250" style="display:block;border-radius:16px">
<rect width="328" height="250" fill="#EEF2F6"/>
<path d="M0 60 L328 40 M0 150 L328 175 M70 0 L95 250 M210 0 L240 250 M0 220 L328 205" stroke="#fff" stroke-width="12"/>
<path d="M0 60 L328 40 M0 150 L328 175 M70 0 L95 250 M210 0 L240 250" stroke="#E2E8F0" stroke-width="1"/>
<rect x="110" y="70" width="80" height="60" rx="6" fill="#DCFCE7"/><rect x="250" y="80" width="60" height="70" rx="6" fill="#E0F2FE"/><rect x="12" y="80" width="45" height="55" rx="6" fill="#FEF9C3"/>
<path d="M40 215 C 80 205, 85 160, 90 150 S 160 160, 215 140 S 230 70, 268 52" stroke="${BLUE}" stroke-width="5" fill="none" stroke-linecap="round"/>
<circle cx="40" cy="215" r="8" fill="#fff" stroke="${GREEN}" stroke-width="4"/>
<g transform="translate(268 52)"><circle r="15" fill="${BLUE}" opacity=".18"/><circle r="8" fill="${BLUE}" stroke="#fff" stroke-width="3"/></g>
</svg>`;
const stat = (v, l) => `<div style="flex:1;text-align:center"><div style="font-size:18px;font-weight:800;color:${INK}">${v}</div><div class="m" style="font-size:11.5px;margin-top:2px">${l}</div></div>`;
const s3 = `${blueHeader({ title: 'Field visits', sub: 'Live tracking on', back: true })}
<div class="content">
 <div class="card" style="padding:0;overflow:hidden">${map}
  <div style="padding:14px 16px"><div class="row" style="gap:8px"><div class="chip" style="background:#FEE2E2;color:#DC2626">● LIVE</div><div class="h" style="font-size:14.5px">Client site visit · Phase 2 handover</div></div>
  <div class="row" style="margin-top:14px">${stat('01:24', 'Elapsed')}${stat('12.4 km', 'Distance')}${stat('3', 'Stops')}</div>
  <div class="btn" style="background:#EF4444;color:#fff;margin-top:14px">End visit</div></div>
 </div>
 <div class="card"><div class="row" style="gap:12px"><div style="width:40px;height:40px;border-radius:12px;background:#EFF6FF;display:flex;align-items:center;justify-content:center">${icon('route', 20, BLUE, 2)}</div>
 <div style="flex:1"><div class="h" style="font-size:14px">This month</div><div class="m">18 visits · 246 km travelled</div></div>${icon('chevron-right', 18, '#94A3B8', 2)}</div></div>
</div>`;
const f3 = `<div class="fc"><div class="row" style="gap:12px">
 <div style="width:44px;height:44px;border-radius:14px;background:#F5F3FF;display:flex;align-items:center;justify-content:center">${icon('map-pin', 22, '#7C3AED', 2.2)}</div>
 <div style="flex:1"><div class="h">Arrived at client site</div><div class="m" style="margin-top:2px">12.4 km · route saved for your claim</div></div></div></div>`;

/* ---------------- Screen 4: document vault ---------------- */
const folder = (n, c, bg, cnt, nw) => `<div class="card" style="flex:1;margin-bottom:0;padding:14px">
 <div class="row" style="justify-content:space-between"><div style="width:40px;height:40px;border-radius:12px;background:${bg};display:flex;align-items:center;justify-content:center">${icon('folder', 20, c, 2.2)}</div>${nw ? `<div class="chip" style="background:#DCFCE7;color:${GREEN}">${nw} new</div>` : ''}</div>
 <div class="h" style="font-size:14px;margin-top:10px">${n}</div><div class="m" style="font-size:11.5px">${cnt} documents</div></div>`;
const file = (n, meta, c, bg, ext) => `<div class="row" style="gap:12px;padding:10px 0;border-top:1px solid #F1F5F9">
 <div style="width:40px;height:44px;border-radius:10px;background:${bg};display:flex;align-items:center;justify-content:center;font-size:10px;font-weight:800;color:${c}">${ext}</div>
 <div style="flex:1;min-width:0"><div class="h" style="font-size:13.5px">${n}</div><div class="m" style="font-size:11.5px;margin-top:1px">${meta}</div></div>${icon('chevron-right', 16, '#94A3B8', 2)}</div>`;
const s4 = `${blueHeader({ title: 'Document Vault', sub: '3 new since your last visit', initials: 'PS' })}
<div class="content">
 <div class="row" style="gap:12px;margin-bottom:12px">${folder('HR Policies', BLUE, '#EFF6FF', 14, 2)}${folder('Finance', '#EA580C', '#FFF7ED', 9, 0)}</div>
 <div class="row" style="gap:12px;margin-bottom:12px">${folder('IT & Security', '#7C3AED', '#F5F3FF', 11, 1)}${folder('Templates', GREEN, '#ECFDF5', 22, 0)}</div>
 <div class="card"><div class="h" style="margin-bottom:6px">Recent</div>
  ${file('Leave Policy 2027', 'PDF · Updated today · v3', '#DC2626', '#FEF2F2', 'PDF')}
  ${file('Travel Reimbursement Rates', 'XLSX · 2 days ago', GREEN, '#ECFDF5', 'XLS')}
  ${file('Code of Conduct', 'DOCX · 1 week ago', BLUE, '#EFF6FF', 'DOC')}</div>
</div>`;
const f4 = `<div class="fc"><div class="row" style="gap:12px">
 <div style="width:44px;height:48px;border-radius:10px;background:#FEF2F2;display:flex;align-items:center;justify-content:center;font-size:11px;font-weight:800;color:#DC2626">PDF</div>
 <div style="flex:1"><div class="h">Leave Policy 2027</div><div class="m" style="margin-top:2px">New version · updated today</div></div>
 <div class="chip" style="background:#EFF6FF;color:${BLUE}">v3</div></div></div>`;

/* ---------------- Screen 5: CRM ---------------- */
const lead = (t, co, amt, stage, sc, sbg, own) => `<div class="card" style="padding:14px 16px">
 <div class="row" style="justify-content:space-between"><div class="h" style="font-size:14.5px">${t}</div><div style="font-size:14px;font-weight:800;color:${INK}">${amt}</div></div>
 <div class="m" style="margin-top:3px">${co}</div>
 <div class="row" style="margin-top:10px;gap:8px"><div class="chip" style="background:${sbg};color:${sc}">${stage}</div><div class="m" style="font-size:11.5px">Owner · ${own}</div></div></div>`;
const s5 = `${blueHeader({ title: 'CRM', sub: '24 leads · ₹1.8 Cr pipeline', initials: 'VK',
  extra: `<div class="tabs"><div class="tab on">Leads</div><div class="tab">Contacts</div><div class="tab">Forms</div></div>` })}
<div class="content">
 ${lead('Network refresh – 3 sites', 'Apex Logistics', '₹24.5 L', 'Proposal', '#7C3AED', '#F5F3FF', 'Vikram')}
 ${lead('Firewall renewal', 'Greenfield Hospitals', '₹8.2 L', 'Negotiation', '#B45309', '#FEF3C7', 'Sana')}
 ${lead('Video conferencing rooms', 'Orbit Finance', '₹12.0 L', 'Qualified', BLUE, '#EFF6FF', 'Vikram')}
 ${lead('Cloud backup', 'Metro Schools', '₹4.6 L', 'Won', GREEN, '#DCFCE7', 'Ravi')}
</div>`;
const cbtn = (ic, c, bg) => `<div style="flex:1;height:40px;border-radius:12px;background:${bg};display:flex;align-items:center;justify-content:center">${icon(ic, 18, c, 2.2)}</div>`;
const f5 = `<div class="fc"><div class="row" style="gap:12px">${av('MK', '#0EA5E9')}
 <div style="flex:1"><div class="h">Meera Kapoor</div><div class="m" style="margin-top:2px">IT Head · Apex Logistics</div></div></div>
 <div class="row" style="gap:8px;margin-top:12px">${cbtn('phone', GREEN, '#ECFDF5')}${cbtn('message-circle', '#15803D', '#F0FDF4')}${cbtn('mail', BLUE, '#EFF6FF')}</div>
 <div class="m" style="margin-top:10px;font-size:12px">${icon('calendar', 13, MUTED, 2).replace('<svg', '<svg style="display:inline;vertical-align:-2px;margin-right:4px"')}Follow-up call · Tomorrow 11:00</div></div>`;

/* ---------------- Screen 6: payslips ---------------- */
const line = (l, v, c = INK) => `<div class="row" style="justify-content:space-between;padding:7px 0"><span class="m" style="font-size:13px">${l}</span><span style="font-size:13px;font-weight:700;color:${c}">${v}</span></div>`;
const s6 = `${blueHeader({ title: 'Payslips', sub: 'November 2026', back: true })}
<div class="content">
 <div class="card"><div class="row" style="justify-content:space-between"><div><div class="m">Net pay</div><div style="font-size:28px;font-weight:800;color:${INK};margin-top:4px">₹86,420</div></div><div class="chip" style="background:#DCFCE7;color:${GREEN}">Paid · 30 Nov</div></div>
 <div class="row" style="gap:10px;margin-top:14px"><div class="btn" style="flex:1;background:${BLUE};color:#fff">${icon('download', 15, '#fff', 2.4)}Download PDF</div></div></div>
 <div class="card"><div class="row" style="gap:6px;margin-bottom:4px">${icon('trending-up', 16, GREEN, 2.4)}<div class="h" style="font-size:14.5px">Earnings</div></div>
  ${line('Basic salary', '₹52,000')}${line('House rent allowance', '₹20,800')}${line('Special allowance', '₹12,400')}${line('Travel reimbursement', '₹9,000')}
  <div style="border-top:1px solid ${LINE};margin-top:4px">${line('Total earnings', '₹94,200')}</div></div>
 <div class="card"><div class="h" style="font-size:14.5px;margin-bottom:4px">Deductions</div>${line('Provident fund', '₹6,240')}${line('Professional tax', '₹200')}${line('Income tax', '₹1,340')}</div>
</div>`;
const f6 = `<div class="fc"><div class="row" style="gap:12px">
 <div style="width:44px;height:44px;border-radius:14px;background:#ECFDF5;display:flex;align-items:center;justify-content:center">${icon('banknote', 22, GREEN, 2.2)}</div>
 <div style="flex:1"><div class="h">Salary credited</div><div class="m" style="margin-top:2px">₹86,420 · November 2026</div></div></div></div>`;


/* ---------------- Screen 7: leave ---------------- */
const bal = (n, used, tot, c, bg) => `<div style="flex:1;background:${bg};border-radius:16px;padding:12px">
 <div style="font-size:11.5px;font-weight:700;color:${c}">${n}</div>
 <div style="font-size:22px;font-weight:800;color:${INK};margin-top:4px">${tot - used}<span style="font-size:12px;color:${MUTED};font-weight:600"> / ${tot}</span></div>
 <div style="height:5px;border-radius:3px;background:rgba(15,23,42,.08);margin-top:8px"><div style="height:5px;border-radius:3px;background:${c};width:${(tot - used) / tot * 100}%"></div></div></div>`;
const hist = (t, d, st, c, bg) => `<div class="row" style="gap:12px;padding:11px 0;border-top:1px solid #F1F5F9">
 <div style="width:38px;height:38px;border-radius:12px;background:#EFF6FF;display:flex;align-items:center;justify-content:center">${icon('calendar', 18, BLUE, 2)}</div>
 <div style="flex:1"><div class="h" style="font-size:13.5px">${t}</div><div class="m" style="font-size:11.5px">${d}</div></div>
 <div class="chip" style="background:${bg};color:${c}">${st}</div></div>`;
const s7 = `${blueHeader({ title: 'Leave', sub: '2026 balance', back: true })}
<div class="content">
 <div class="card"><div class="row" style="gap:10px">${bal('Casual', 3, 10, BLUE, '#EFF6FF')}${bal('Sick', 3, 8, GREEN, '#ECFDF5')}${bal('Comp-off', 0, 2, '#7C3AED', '#F5F3FF')}</div>
 <div class="btn" style="background:${BLUE};color:#fff;margin-top:14px">${icon('plus', 16, '#fff', 2.6)}Apply for leave</div></div>
 <div class="card"><div class="h" style="margin-bottom:4px">My requests</div>
  ${hist('Casual leave · 2 days', '22 – 23 Dec', 'Pending', '#B45309', '#FEF3C7')}
  ${hist('Sick leave · 1 day', '4 Nov', 'Approved', GREEN, '#DCFCE7')}
  ${hist('Comp-off · 1 day', '12 Oct', 'Approved', GREEN, '#DCFCE7')}</div>
</div>`;
const f7 = `<div class="fc"><div class="row" style="gap:12px">
 <div style="width:44px;height:44px;border-radius:14px;background:#EFF6FF;display:flex;align-items:center;justify-content:center">${icon('umbrella', 22, BLUE, 2.2)}</div>
 <div style="flex:1"><div class="h">Request sent to your manager</div><div class="m" style="margin-top:2px">Casual leave · 22 – 23 Dec</div></div></div></div>`;

/* ---------------- Screen 8: tasks & timesheet ---------------- */
const task = (t, proj, pr, pc, pbg, due, done) => `<div class="card" style="padding:14px 16px"><div class="row" style="gap:12px">
 <div style="width:22px;height:22px;border-radius:7px;border:2px solid ${done ? GREEN : '#CBD5E1'};background:${done ? GREEN : '#fff'};display:flex;align-items:center;justify-content:center">${done ? icon('check', 14, '#fff', 3) : ''}</div>
 <div style="flex:1;min-width:0"><div class="h" style="font-size:14px;${done ? 'color:#94A3B8;text-decoration:line-through' : ''}">${t}</div><div class="m" style="font-size:11.5px;margin-top:2px">${proj}</div></div>
 <div style="text-align:right"><div class="chip" style="background:${pbg};color:${pc}">${pr}</div><div class="m" style="font-size:11px;margin-top:4px">${due}</div></div></div></div>`;
const s8 = `${blueHeader({ title: 'My tasks', sub: '5 due this week', initials: 'PS',
  extra: `<div class="tabs"><div class="tab on">To do<b>5</b></div><div class="tab">In progress<b>3</b></div><div class="tab">Done</div></div>` })}
<div class="content">
 ${task('Site survey report', 'Network upgrade · Phase 2', 'High', '#DC2626', '#FEF2F2', 'Today', false)}
 ${task('Configure core switches', 'Data centre build', 'Medium', '#B45309', '#FEF3C7', 'Tomorrow', false)}
 ${task('Client handover document', 'Office Wi-Fi rollout', 'Low', BLUE, '#EFF6FF', 'Fri', false)}
 ${task('Firewall rule review', 'Security audit', 'Medium', '#B45309', '#FEF3C7', 'Done', true)}
</div>`;
const day = (d, h, on) => `<div style="flex:1;display:flex;flex-direction:column;align-items:center;gap:6px">
 <div style="width:22px;height:${h * 7}px;border-radius:6px;background:${on ? BLUE : '#BFDBFE'}"></div><div style="font-size:10.5px;font-weight:600;color:${MUTED}">${d}</div></div>`;
const f8 = `<div class="fc"><div class="row" style="justify-content:space-between"><div><div class="h">Weekly timesheet</div><div class="m" style="margin-top:2px">38h 20m logged · 5 projects</div></div>
 <div class="chip" style="background:#DCFCE7;color:${GREEN}">Submitted</div></div>
 <div class="row" style="align-items:flex-end;height:80px;margin-top:10px">${day('M', 8, 0)}${day('T', 9, 0)}${day('W', 7.5, 0)}${day('T', 8.5, 0)}${day('F', 6, 1)}</div></div>`;

/* ---------------- the store panel ---------------- */
const PANELS = [
  { out: 'm1', screen: s1, float: f1, ftop: 470, eyebrow: 'Attendance', head: 'Clock in with<br>location and a live photo', sub: 'Your shift, hours and leave balance on one screen.' },
  { out: 'm2', screen: s7, float: f7, ftop: 392, eyebrow: 'Leave', head: 'Apply for leave<br>in seconds', sub: 'See every balance and track each request.' },
  { out: 'm3', screen: s2, float: f2, ftop: 330, eyebrow: 'Approvals', head: 'Approve requests<br>from one inbox', sub: 'Leave, attendance and extra hours in a tap.' },
  { out: 'm4', screen: s8, float: f8, ftop: 420, eyebrow: 'Tasks & timesheet', head: 'Your tasks and hours<br>in one place', sub: 'Update tasks and submit your weekly timesheet.' },
  { out: 'm5', screen: s3, float: f3, ftop: 345, eyebrow: 'Field visits', head: 'Track every site visit<br>on the map', sub: 'Route, distance and time recorded during the visit.' },
  { out: 'm6', screen: s6, float: f6, ftop: 440, eyebrow: 'Payroll', head: 'Payslips in<br>your pocket', sub: 'Every earning and deduction, with a PDF.' },
  { out: 'm7', screen: s4, float: f4, ftop: 455, eyebrow: 'Document Vault', head: 'Company documents,<br>always up to date', sub: 'Policies and files with previews and updates.' },
  { out: 'm8', screen: s5, float: f5, ftop: 390, eyebrow: 'Sales & CRM', head: 'Follow up on leads<br>on the go', sub: 'One-tap call, WhatsApp or email from any lead.' },
];

const SCALE = 0.62; // 360 dp app → 223 px in the frame
const page = (p) => `<!doctype html><html><head><meta charset="utf-8"><style>${BASE_CSS}${APP_CSS}
html,body{width:360px;height:640px;overflow:hidden}
.p{width:360px;height:640px;position:relative;overflow:hidden;background:linear-gradient(158deg,#1E6CEB 0%,#1580DA 38%,#13A0A8 72%,#2DBB72 100%)}
.p:before{content:'';position:absolute;left:-120px;top:-140px;width:420px;height:420px;border-radius:50%;background:radial-gradient(circle,rgba(255,255,255,.16),transparent 65%)}
.ring{position:absolute;left:50%;border-radius:50%;border:1.5px solid rgba(255,255,255,.10);transform:translateX(-50%)}
.top{position:relative;z-index:5;padding:30px 28px 0;text-align:center}
.brand{display:inline-flex;align-items:center;gap:7px;background:rgba(255,255,255,.14);border:1px solid rgba(255,255,255,.18);padding:5px 12px 5px 6px;border-radius:999px}
.brand img{width:24px;height:20px;object-fit:contain;background:#fff;border-radius:7px;padding:2px}
.brand span{font-size:10.5px;font-weight:800;color:#fff;letter-spacing:1.6px;text-transform:uppercase}
h1{font-size:25px;line-height:1.22;font-weight:800;color:#fff;letter-spacing:-.6px;margin:14px 0 8px}
.sub{font-size:12.5px;line-height:1.5;color:#DBEAFE;font-weight:500}
.phone{position:absolute;left:50%;top:196px;transform:translateX(-50%);width:${360 * SCALE + 12}px;height:${780 * SCALE + 12}px;
  border-radius:36px;background:#0B1220;padding:6px;box-shadow:0 30px 60px rgba(3,20,60,.45);z-index:3}
.screen{width:${360 * SCALE}px;height:${780 * SCALE}px;border-radius:30px;overflow:hidden;position:relative}
.screen .app{transform:scale(${SCALE});transform-origin:0 0}
.notch{position:absolute;top:13px;left:50%;transform:translateX(-50%);width:62px;height:16px;border-radius:9px;background:#0B1220;z-index:9}
.fwrap{position:absolute;left:50%;transform:translateX(-50%);width:292px;z-index:6}
.fc{background:#fff;border-radius:20px;padding:14px 16px;box-shadow:0 22px 44px rgba(3,20,60,.38),0 2px 6px rgba(3,20,60,.12)}
.fc .h{font-size:14.5px}.fc .m{font-size:12px}
</style></head><body><div class="p">
<div class="ring" style="width:560px;height:560px;top:210px"></div>
<div class="ring" style="width:420px;height:420px;top:280px"></div>
<div class="ring" style="width:290px;height:290px;top:345px;border-color:rgba(255,255,255,.13)"></div>
<div class="top"><div class="brand"><img src="${MARK}"><span>${p.eyebrow}</span></div>
<h1>${p.head}</h1><div class="sub">${p.sub}</div></div>
<div class="phone"><div class="notch"></div><div class="screen"><div class="app">${p.screen}</div></div></div>
<div class="fwrap" style="top:${p.ftop}px">${p.float}</div>
</div></body></html>`;

for (const p of PANELS) fs.writeFileSync(path.join(SP, p.out + '.html'), page(p));
console.log('MIRA store panels written:', PANELS.map((p) => p.out).join(' '));

/* ---------------- Feature graphic 1024 x 500 ---------------- */
const WORD = 'data:image/png;base64,' + fs.readFileSync(path.join(__dirname, '..', '..', '..', 'MIRA logo .png')).toString('base64');
const ph = (screen, cls) => `<div class="fph ${cls}"><div class="fnotch"></div><div class="fscr"><div class="app">${screen}</div></div></div>`;
const FS = 0.56;
const feature = `<!doctype html><html><head><meta charset="utf-8"><style>${BASE_CSS}${APP_CSS}
html,body{width:1024px;height:500px;overflow:hidden}
.f{width:1024px;height:500px;position:relative;overflow:hidden;background:linear-gradient(120deg,#1E6CEB 0%,#1580DA 40%,#13A0A8 75%,#2DBB72 100%)}
.f:before{content:'';position:absolute;left:-160px;top:-200px;width:620px;height:620px;border-radius:50%;background:radial-gradient(circle,rgba(255,255,255,.16),transparent 65%)}
.r{position:absolute;border-radius:50%;border:1.5px solid rgba(255,255,255,.11)}
.left{position:absolute;left:64px;top:0;bottom:0;width:520px;display:flex;flex-direction:column;justify-content:center;z-index:5}
.logo{background:#fff;border-radius:18px;padding:12px 18px;align-self:flex-start;box-shadow:0 12px 30px rgba(3,20,60,.22)}
.logo img{height:58px;display:block}
h1{font-size:40px;line-height:1.15;font-weight:800;color:#fff;letter-spacing:-1px;margin:26px 0 12px}
.lead{font-size:17px;line-height:1.5;color:#E0F2FE;font-weight:500;max-width:470px}
.chips{display:flex;flex-wrap:wrap;gap:8px;margin-top:22px;max-width:480px}
.c{background:rgba(255,255,255,.16);border:1px solid rgba(255,255,255,.24);color:#fff;font-size:13px;font-weight:600;padding:7px 13px;border-radius:999px}
.fph{position:absolute;width:${360 * FS + 10}px;height:${780 * FS + 10}px;border-radius:32px;background:#0B1220;padding:5px;box-shadow:0 30px 60px rgba(3,20,60,.45)}
.fscr{width:${360 * FS}px;height:${780 * FS}px;border-radius:27px;overflow:hidden}
.fscr .app{transform:scale(${FS});transform-origin:0 0}
.fnotch{position:absolute;top:11px;left:50%;transform:translateX(-50%);width:56px;height:14px;border-radius:8px;background:#0B1220;z-index:9}
.p1{left:640px;top:58px;z-index:3}
.p2{left:818px;top:110px;z-index:2;transform:rotate(4deg)}
.pop{position:absolute;left:530px;top:338px;width:310px;z-index:6}
.fc{background:#fff;border-radius:18px;padding:13px 15px;box-shadow:0 22px 44px rgba(3,20,60,.38)}.fc .h{font-size:14.5px}.fc .m{font-size:12px}
</style></head><body><div class="f">
<div class="r" style="width:700px;height:700px;left:520px;top:-100px"></div><div class="r" style="width:480px;height:480px;left:630px;top:10px"></div>
<div class="left"><div class="logo"><img src="${WORD}"></div>
<h1>Your workplace,<br>in one app</h1>
<div class="lead">Attendance, leave, approvals, tasks, payslips and documents – wherever you work.</div>
<div class="chips"><span class="c">Attendance</span><span class="c">Leave</span><span class="c">Approvals</span><span class="c">Field visits</span><span class="c">Payslips</span><span class="c">Document Vault</span><span class="c">CRM</span></div></div>
${ph(s1, 'p1')}${ph(s2, 'p2')}
<div class="pop">${f1}</div>
</div></body></html>`;
fs.writeFileSync(path.join(SP, 'mira-feature.html'), feature);
