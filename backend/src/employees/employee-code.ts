/**
 * Next human-readable employee ID: plain number for permanent staff,
 * T-prefixed for trainees, C-prefixed for contractors (highest existing + 1).
 *
 * Since 26 Nov 2026 the ID is given only when HR approves onboarding, so the
 * sequence follows who actually joined and pending joiners leave no gaps.
 */
export async function generateEmployeeCode(prisma: any, companyId: number, employmentCategory: string): Promise<string> {
  // Interns get their own I-series (27 Nov 2026), e.g. I005.
  const prefix = employmentCategory === 'TRAINEE' ? 'T' : employmentCategory === 'CONTRACT' ? 'C' : employmentCategory === 'INTERN' ? 'I' : '';
  const defaultWidth = prefix === 'C' || prefix === 'I' ? 3 : prefix === 'T' ? 4 : 5;

  const existing = await prisma.employee.findMany({
    where: { companyId, employeeCode: { startsWith: prefix || undefined, not: null } },
    select: { employeeCode: true },
  });

  let maxNumber = 0;
  let maxWidth = defaultWidth;
  for (const e of existing) {
    const suffix = prefix ? e.employeeCode.slice(prefix.length) : e.employeeCode;
    if (!/^\d+$/.test(suffix)) continue;
    const num = parseInt(suffix, 10);
    if (num > maxNumber) {
      maxNumber = num;
      maxWidth = suffix.length;
    }
  }

  const nextNumber = (maxNumber + 1).toString().padStart(maxWidth, '0');
  return `${prefix}${nextNumber}`;
}
