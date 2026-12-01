/**
 * Logins paid in full whatever their attendance — no loss of pay (decided by
 * Finance, 3 Nov 2026). Used by the monthly run, its preview and the dry run.
 */
// 1 Dec 2026: Finance removed — paid by attendance from the November 2026 salary.
export const LOP_EXEMPT_ROLES = ['SUPERADMIN'];

export const isLopExempt = (role: string | null | undefined) => LOP_EXEMPT_ROLES.includes(role ?? '');
