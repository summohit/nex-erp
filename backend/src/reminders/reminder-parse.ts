/**
 * Plain-words reminder parser (21 Dec 2026). No outside service. English + common Hindi-English:
 * "Renew Hostinger VPS on 15 Jan every year, warn 30, 7, 1 days before"
 * "kal 11 baje call vendor" · "in 2 hours check backup" · "every monday 10am backup check"
 * Times are IST. Returns what it understood; the title is the text with those parts removed.
 */
export type Repeat = 'NONE' | 'DAILY' | 'WEEKDAYS' | 'WEEKLY' | 'MONTHLY' | 'YEARLY' | 'EVERY_N_DAYS';
export interface Parsed {
  title: string; category: string; dueAt: string | null; repeat: Repeat; repeatEvery: number | null;
  weekDays: number[]; warnDays: number[]; workdaysOnly: boolean; understood: string[];
}

const IST = 330 * 60000;
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
const DAY_RE = '(sun(?:day)?|mon(?:day)?|tue(?:s|sday)?|wed(?:nesday)?|thu(?:r|rs|rsday)?|fri(?:day)?|sat(?:urday)?)';
const MON_RE = '(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t|tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
const CATS: [string, RegExp][] = [
  ['SSL', /\b(ssl|certificate|cert)\b/i],
  ['DOMAIN', /\b(domain|dns|godaddy)\b/i],
  ['SERVER', /\b(server|vps|hosting|hostinger|aws|cloud|backup|database|db)\b/i],
  ['LICENCE', /\b(licen[cs]e|subscription|renewal of (?:office|software)|software|plan)\b/i],
  ['INSURANCE', /\b(insurance|policy|premium)\b/i],
];

/** IST wall clock parts of an instant. */
function ist(d: Date) { const x = new Date(d.getTime() + IST); return { y: x.getUTCFullYear(), m: x.getUTCMonth(), d: x.getUTCDate(), wd: x.getUTCDay(), h: x.getUTCHours(), mi: x.getUTCMinutes() }; }
/** Instant for an IST wall clock time. */
export function fromIst(y: number, m: number, d: number, h = 10, mi = 0) { return new Date(Date.UTC(y, m, d, h, mi) - IST); }

export function parseReminder(input: string, now = new Date()): Parsed {
  let t = ` ${String(input || '').replace(/\s+/g, ' ').trim()} `;
  const understood: string[] = [];
  const cut = (re: RegExp) => { t = t.replace(re, ' '); };
  const n = ist(now);
  let date: { y: number; m: number; d: number } | null = null;
  let time: { h: number; mi: number } | null = null;
  let rel: number | null = null;
  let repeat: Repeat = 'NONE'; let every: number | null = null; let weekDays: number[] = []; let warn: number[] = [];

  // early warnings: "warn 30, 7, 1 days before" / "30 7 1 din pehle"
  let m = t.match(/\b(?:warn(?:ing)?s?|alerts?|remind(?: me)?)?\s*((?:\d{1,3}\s*(?:,|and|&|\s)\s*)*\d{1,3})\s*(?:days?|din)\s*(?:before|pehle|prior|in advance)\b/i);
  if (m) { warn = Array.from(new Set(m[1].split(/[^\d]+/).filter(Boolean).map(Number))).filter((x) => x > 0 && x <= 365).sort((a, b) => b - a); cut(m[0] as any); understood.push(`warns ${warn.join(', ')} days before`); t = t.replace(m[0], ' '); }

  // repeats
  if ((m = t.match(/\b(?:every|har)\s+(\d{1,3})\s*(?:days?|din)\b/i))) { repeat = 'EVERY_N_DAYS'; every = +m[1]; t = t.replace(m[0], ' '); }
  else if ((m = t.match(/\b(?:every\s*(?:year|annum)|yearly|annually|har\s*saal|each year)\b/i))) { repeat = 'YEARLY'; t = t.replace(m[0], ' '); }
  else if ((m = t.match(/\b(?:every\s*month|monthly|har\s*mahine|each month)\b/i))) { repeat = 'MONTHLY'; t = t.replace(m[0], ' '); }
  else if ((m = t.match(/\b(?:every\s*weekday|weekdays|mon(?:day)?\s*(?:to|-)\s*fri(?:day)?)\b/i))) { repeat = 'WEEKDAYS'; t = t.replace(m[0], ' '); }
  else if ((m = t.match(new RegExp(`\\b(?:every|har)\\s+${DAY_RE}((?:\\s*(?:,|and|&)\\s*${DAY_RE})*)`, 'i')))) {
    repeat = 'WEEKLY';
    weekDays = (m[0].toLowerCase().match(new RegExp(DAY_RE, 'gi')) || []).map((x) => DAYS.indexOf(x.slice(0, 3).toLowerCase()));
    t = t.replace(m[0], ' ');
  }
  else if ((m = t.match(/\b(?:every\s*week|weekly|har\s*hafte)\b/i))) { repeat = 'WEEKLY'; t = t.replace(m[0], ' '); }
  else if ((m = t.match(/\b(?:every\s*day|daily|roz(?:ana)?|har\s*din|each day)\b/i))) { repeat = 'DAILY'; t = t.replace(m[0], ' '); }

  // relative: in 20 min / in 2 hours / 3 days later / 2 ghante baad
  if ((m = t.match(/\b(?:in|after)\s+(\d{1,3})\s*(m|mins?|minutes?|h|hrs?|hours?|ghante?|d|days?|din|w|weeks?)\b|\b(\d{1,3})\s*(mins?|minutes?|hrs?|hours?|ghante?|days?|din)\s*(?:baad|later)\b/i))) {
    const num = +(m[1] || m[3]); const u = (m[2] || m[4]).toLowerCase();
    rel = num * (u.startsWith('m') ? 60000 : u.startsWith('h') || u.startsWith('g') ? 3600000 : u.startsWith('w') ? 7 * 86400000 : 86400000);
    t = t.replace(m[0], ' ');
  }

  // time: 10am, 10:30 pm, 17:00, 11 baje, subah 9, shaam 6
  if ((m = t.match(/\b(\d{1,2})(?:[:.](\d{2}))?\s*(am|pm|a\.m\.|p\.m\.)/i))) {
    let h = +m[1] % 12; if (/p/i.test(m[3])) h += 12; time = { h, mi: +(m[2] || 0) }; t = t.replace(m[0], ' ');
  } else if ((m = t.match(/\b(subah|morning|dopahar|afternoon|shaam|evening|raat|night)?\s*(\d{1,2})(?:[:.](\d{2}))?\s*(?:baje|bje|o'?clock)\b/i))) {
    let h = +m[2]; const p = (m[1] || '').toLowerCase();
    if (/(dopahar|afternoon|shaam|evening|raat|night)/.test(p) && h < 12) h += 12;
    else if (!p && h >= 1 && h <= 7) h += 12; // "5 baje" usually means 5 pm at work
    time = { h, mi: +(m[3] || 0) }; t = t.replace(m[0], ' ');
  } else if ((m = t.match(/\b(?:at\s+)?([01]?\d|2[0-3]):([0-5]\d)\b/))) { time = { h: +m[1], mi: +m[2] }; t = t.replace(m[0], ' '); }
  else if ((m = t.match(/\b(subah|morning)\b/i))) { time = { h: 9, mi: 0 }; t = t.replace(m[0], ' '); }
  else if ((m = t.match(/\b(shaam|evening)\b/i))) { time = { h: 18, mi: 0 }; t = t.replace(m[0], ' '); }

  // dates
  const today = { y: n.y, m: n.m, d: n.d };
  const addDays = (k: number) => { const x = new Date(Date.UTC(n.y, n.m, n.d + k)); return { y: x.getUTCFullYear(), m: x.getUTCMonth(), d: x.getUTCDate() }; };
  if ((m = t.match(/\b(day after tomorrow|parso|parson)\b/i))) { date = addDays(2); t = t.replace(m[0], ' '); }
  else if ((m = t.match(/\b(tomorrow|tmrw|kal)\b/i))) { date = addDays(1); t = t.replace(m[0], ' '); }
  else if ((m = t.match(/\b(today|aaj|tonight)\b/i))) { date = today; if (/tonight/i.test(m[0]) && !time) time = { h: 20, mi: 0 }; t = t.replace(m[0], ' '); }
  else if ((m = t.match(/\b(?:next week|agle hafte)\b/i))) { date = addDays(7); t = t.replace(m[0], ' '); }
  else if ((m = t.match(new RegExp(`\\b(?:on\\s+)?(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?${MON_RE}(?:,?\\s+(\\d{4}))?\\b`, 'i')))
       || (m = t.match(new RegExp(`\\b(?:on\\s+)?${MON_RE}\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:,?\\s+(\\d{4}))?\\b`, 'i')))) {
    const a = /^\d/.test(m[1]); const d = +(a ? m[1] : m[2]); const mo = MONTHS.indexOf((a ? m[2] : m[1]).slice(0, 3).toLowerCase());
    let y = m[3] ? +m[3] : n.y;
    if (!m[3] && fromIst(y, mo, d, 23, 59) < now) y++;
    date = { y, m: mo, d }; t = t.replace(m[0], ' ');
  } else if ((m = t.match(/\b(?:on\s+)?(\d{1,2})[\/.-](\d{1,2})(?:[\/.-](\d{2,4}))?\b/))) {
    let y = m[3] ? +m[3] : n.y; if (y < 100) y += 2000;
    const d = +m[1], mo = +m[2] - 1;
    if (mo >= 0 && mo < 12 && d >= 1 && d <= 31) { if (!m[3] && fromIst(y, mo, d, 23, 59) < now) y++; date = { y, m: mo, d }; t = t.replace(m[0], ' '); }
  } else if ((m = t.match(new RegExp(`\\b(?:on\\s+|next\\s+|this\\s+|agle\\s+)?${DAY_RE}\\b`, 'i')))) {
    const wd = DAYS.indexOf(m[1].slice(0, 3).toLowerCase()); let k = (wd - n.wd + 7) % 7; if (k === 0 || /next|agle/i.test(m[0])) k = k || 7;
    date = addDays(k); t = t.replace(m[0], ' ');
  } else if ((m = t.match(/\b(?:on\s+(?:the\s+)?)(\d{1,2})(?:st|nd|rd|th)\b/i))) {
    const d = +m[1]; let mo = n.m, y = n.y; if (fromIst(y, mo, d, 23, 59) < now) { mo++; if (mo > 11) { mo = 0; y++; } }
    date = { y, m: mo, d }; t = t.replace(m[0], ' ');
  }

  // work out the due time
  let due: Date | null = null;
  if (rel != null) due = new Date(now.getTime() + rel);
  else if (date || time) {
    const dd = date || today; const tt = time || { h: 10, mi: 0 };
    due = fromIst(dd.y, dd.m, dd.d, tt.h, tt.mi);
    if (!date && due <= now) due = new Date(due.getTime() + 86400000); // "at 9am" already passed → tomorrow
  } else if (repeat !== 'NONE') {
    due = fromIst(n.y, n.m, n.d, 10, 0); if (due <= now) due = new Date(due.getTime() + 86400000);
  }
  if (due && repeat === 'WEEKLY' && weekDays.length && !date) {
    for (let k = 0; k < 8; k++) { const c = new Date(due.getTime() + k * 86400000); if (weekDays.includes(ist(c).wd) && c > now) { due = c; break; } }
  }
  if (due && repeat === 'WEEKLY' && !weekDays.length) weekDays = [ist(due).wd];

  let category = 'OTHER';
  for (const [c, re] of CATS) if (re.test(input)) { category = c; break; }

  const title = t.replace(/\b(remind me( to)?|reminder( to)?|yaad dila(?:na)?( ki)?|to)\s*$/i, '').replace(/^\s*(remind me( to)?|reminder( to)?|yaad dila(?:na)?( ki)?|please)\b/i, '')
    .replace(/\s+(on|at|by|for|ko|se)\s*$/i, '').replace(/\s*[,;]+\s*/g, ', ').replace(/^[\s,]+|[\s,]+$/g, '').replace(/\s+/g, ' ').trim();

  if (due) understood.unshift(new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' }).format(due));
  if (repeat !== 'NONE') understood.splice(1, 0, repeatLabel(repeat, every, weekDays));
  const workdaysOnly = repeat === 'DAILY' || repeat === 'WEEKDAYS';
  return { title: title ? title[0].toUpperCase() + title.slice(1) : '', category, dueAt: due ? due.toISOString() : null, repeat, repeatEvery: every, weekDays, warnDays: warn, workdaysOnly, understood };
}

export function repeatLabel(r: string, every?: number | null, weekDays?: number[]) {
  const names = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  return r === 'DAILY' ? 'every day' : r === 'WEEKDAYS' ? 'every weekday' : r === 'WEEKLY' ? `every ${(weekDays || []).map((d) => names[d]).join(', ') || 'week'}`
    : r === 'MONTHLY' ? 'every month' : r === 'YEARLY' ? 'every year' : r === 'EVERY_N_DAYS' ? `every ${every} days` : 'once';
}

/** The next due time after `from` for a repeating reminder (keeps the time of day). */
export function nextOccurrence(due: Date, repeat: string, every: number | null, weekDays: number[], after: Date): Date | null {
  if (repeat === 'NONE') return null;
  const p = ist(due);
  let k = 0, c = due;
  const step = (i: number): Date => {
    switch (repeat) {
      case 'DAILY': case 'WEEKDAYS': case 'WEEKLY': return fromIst(p.y, p.m, p.d + i, p.h, p.mi);
      case 'EVERY_N_DAYS': return fromIst(p.y, p.m, p.d + i * Math.max(1, every || 1), p.h, p.mi);
      case 'MONTHLY': { const lastDay = new Date(Date.UTC(p.y, p.m + i + 1, 0)).getUTCDate(); return fromIst(p.y, p.m + i, Math.min(p.d, lastDay), p.h, p.mi); }
      case 'YEARLY': { const lastDay = new Date(Date.UTC(p.y + i, p.m + 1, 0)).getUTCDate(); return fromIst(p.y + i, p.m, Math.min(p.d, lastDay), p.h, p.mi); }
    }
    return due;
  };
  for (k = 1; k < 4000; k++) {
    c = step(k);
    const wd = ist(c).wd;
    if (repeat === 'WEEKDAYS' && (wd === 0 || wd === 6)) continue;
    if (repeat === 'WEEKLY' && weekDays.length && !weekDays.includes(wd)) continue;
    if (c > after) return c;
  }
  return null;
}
