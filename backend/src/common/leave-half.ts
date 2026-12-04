/**
 * Which part of a given day a leave request covers (4 Dec 2026).
 *
 * A single-day request uses isHalfDay + halfDayPeriod as before. A multi-day
 * request may start in the afternoon (startHalf = 'PM') and/or end at lunch
 * (endHalf = 'AM'); the days in between are always full.
 */
export type LeaveHalfFields = {
  startDate: Date | string;
  endDate: Date | string;
  isHalfDay?: boolean | null;
  halfDayPeriod?: string | null;
  startHalf?: string | null;
  endHalf?: string | null;
  dayParts?: unknown;
};

/** The per-day halves map, cleaned: only 'AM' / 'PM' values. */
export function leaveDayParts(l: { dayParts?: unknown }): Record<string, 'AM' | 'PM'> {
  const out: Record<string, 'AM' | 'PM'> = {};
  const raw = l?.dayParts;
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
      if (/^\d{4}-\d{2}-\d{2}$/.test(k) && (v === 'AM' || v === 'PM')) out[k] = v;
    }
  }
  return out;
}

const key = (d: Date | string) => (typeof d === 'string' ? d.slice(0, 10) : d.toISOString().slice(0, 10));

/** 'AM' / 'PM' when the leave covers only half of this day, null when it is a full leave day. */
export function leaveHalfPeriodOn(l: LeaveHalfFields, day: Date | string): 'AM' | 'PM' | null {
  const k = key(day);
  const s = key(l.startDate), e = key(l.endDate);
  if (l.isHalfDay) return (l.halfDayPeriod === 'PM' ? 'PM' : 'AM');
  if (s === e) return null;
  const parts = leaveDayParts(l);
  if (parts[k]) return parts[k];
  if (k === s && l.startHalf) return 'PM'; // leave from the afternoon
  if (k === e && l.endHalf) return 'AM';   // leave till lunch
  return null;
}

/** True when the leave covers only half of this day. */
export function isLeaveHalfOn(l: LeaveHalfFields, day: Date | string): boolean {
  if (l.isHalfDay) return true;
  return leaveHalfPeriodOn(l, day) !== null;
}

/** Short text for lists and emails, e.g. "17 Dec (afternoon) – 19 Dec (morning)". */
export function leaveHalvesNote(l: LeaveHalfFields): string {
  if (l.isHalfDay || key(l.startDate) === key(l.endDate)) return '';
  const parts: string[] = [];
  if (l.startHalf) parts.push('first day from afternoon');
  if (l.endHalf) parts.push('last day till lunch');
  const n = Object.keys(leaveDayParts(l)).length;
  if (n) parts.push(`${n} half day${n === 1 ? '' : 's'}`);
  return parts.join(', ');
}
