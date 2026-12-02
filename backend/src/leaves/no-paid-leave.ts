/**
 * Point 27 (2 Dec 2026): trainees (T-series / TRAINEE) and interns (I-series)
 * get no paid leave — only Loss of Pay. Comp-off earned on approved field
 * visits is still theirs. Consultants (C-series) are not affected.
 */
export function isNoPaidLeaveWorker(e: { employmentCategory?: string | null; employeeCode?: string | null } | null | undefined): boolean {
  if (!e) return false;
  const code = String(e.employeeCode || '').trim().toUpperCase();
  return String(e.employmentCategory || '').toUpperCase() === 'TRAINEE' || code.startsWith('T') || code.startsWith('I');
}

export const NO_PAID_LEAVE_MESSAGE = 'Trainees and interns can only take unpaid leave (Loss of Pay).';

/** Prisma filter that leaves trainees and interns out (accrual, allocation). */
export const EXCLUDE_NO_PAID_LEAVE = {
  NOT: [{ employmentCategory: 'TRAINEE' }, { employeeCode: { startsWith: 'T' } }, { employeeCode: { startsWith: 'I' } }],
};
