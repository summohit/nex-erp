/**
 * #23 (23 Nov 2026): Casual / Sick leave policy.
 *
 * From 1 January 2027 CL and SL are no longer granted in full on 1 January.
 * Every month (1st, IST) each eligible employee earns 1.5 CL and 1.5 SL until
 * the year's cap (10 CL / 8 SL). 2026 keeps its up-front allocation.
 *
 * Eligible = not a shared company login, not suspended, not separated, and not
 * on an open probation. People confirmed after probation start earning from
 * the 1st following their confirmation — no lump-sum pro-rata for CL/SL.
 */
export const CL_SL_POLICY = {
  /** Companies on this policy (CES = 1). Others keep their own leave setup. */
  companyIds: [1] as number[],
  startYear: 2027,
  perMonth: 1.5,
  caps: { CL: 10, SL: 8 } as Record<'CL' | 'SL', number>,
};

/** Which policy bucket a leave type belongs to, by its name. */
export function clSlKind(name?: string | null): 'CL' | 'SL' | null {
  const n = String(name || '').toLowerCase();
  if (/\bcasual\b|^cl$/.test(n)) return 'CL';
  if (/\bsick\b|^sl$/.test(n)) return 'SL';
  return null;
}

export function monthlyClSlActive(year: number, companyId?: number): boolean {
  return year >= CL_SL_POLICY.startYear && (companyId == null || CL_SL_POLICY.companyIds.includes(companyId));
}

/** CL payout by request (replaces automatic December encashment) for these companies. */
export function clPayoutByRequest(companyId: number): boolean {
  return CL_SL_POLICY.companyIds.includes(companyId);
}
