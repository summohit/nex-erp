/**
 * Shared options for scheduling interviews (26 Nov 2026, points 12–14),
 * used by the Interviews page and the candidate window.
 */
export const DURATION_CHOICES = [30, 40, 60];

export const REMINDER_CHOICES: { minutes: number; label: string }[] = [
  { minutes: 15, label: '15 min before' },
  { minutes: 30, label: '30 min before' },
  { minutes: 60, label: '1 hr before' },
  { minutes: 120, label: '2 hr before' },
  { minutes: 600, label: '10 hr before' },
  { minutes: 1440, label: '1 day before' },
];

/** Used when the rounds list cannot be loaded (e.g. before the table exists). */
export const FALLBACK_ROUNDS = ['HR Round', 'Technical Round 1', 'Technical Round 2', 'Managerial Round', 'Final Round'];

export function durationLabel(mins: number): string {
  if (!mins || mins <= 0) return '';
  const h = Math.floor(mins / 60), m = mins % 60;
  return h ? `${h} hr${m ? ` ${m} min` : ''}` : `${m} min`;
}

/** "10:25 PM" end time for a datetime-local start plus minutes. */
export function endTimeLabel(start: string, mins: number): string {
  if (!start || !mins) return '';
  const d = new Date(start);
  if (isNaN(d.getTime())) return '';
  d.setMinutes(d.getMinutes() + mins);
  return d.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', hour12: true });
}
