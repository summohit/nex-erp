import { decryptValue } from '../common/field-crypto';
import { isLeaveHalfOn } from '../common/leave-half';
import { clPayoutByRequest } from '../leaves/cl-sl-policy';
import { personalDaysOff } from '../common/weekly-offs';
import { Injectable, NotFoundException, BadRequestException, ForbiddenException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { PdfService } from './pdf.service';
import { EmailService } from './email.service';
import { payableDayStatus, clockOutHalfDayReason } from '../attendance/clock-out-approval';
import { isLopExempt } from './lop-exempt';
import { lopDivisor } from './masters/payroll-masters.service';
import { ModuleRef } from '@nestjs/core';
import * as ExcelJS from 'exceljs';
import {
  DEFAULT_TEMPLATE, LINE_COMPONENT_NAMES, SalaryTemplateRules, TemplateLine,
  gradeFor, splitGross,
} from './salary-template';
import { ApprovalsService } from '../approvals/approvals.service';
import { APPROVAL_WORKFLOW } from '../approvals/approval-workflows';
import { NotificationsService } from '../notifications/notifications.service';
import { isRestDay } from '../common/rest-day';

/** Roles that rule on expense claims without being put on the list. */
const EXPENSE_APPROVER_ROLES = ['SUPERADMIN', 'ADMIN', 'HR', 'FINANCE'];

const PREDEFINED_COMPONENTS = [
  { name: 'Basic Salary', type: 'EARNING', description: 'Base component of employee salary' },
  { name: 'House Rent Allowance (HRA)', type: 'EARNING', description: 'Tax-exempt housing allowance' },
  { name: 'Special Allowance', type: 'EARNING', description: 'Performance and special allowance' },
  { name: 'Conveyance Allowance', type: 'EARNING', description: 'Travel and commuting allowance' },
  { name: 'Medical Allowance', type: 'EARNING', description: 'Medical expenses reimbursement' },
  { name: 'Dearness Allowance (DA)', type: 'EARNING', description: 'Cost of living adjustment' },
  { name: 'Provident Fund (PF)', type: 'DEDUCTION', description: 'Retirement savings contribution' },
  { name: 'Professional Tax', type: 'DEDUCTION', description: 'State government employment tax' },
  { name: 'Income Tax (TDS)', type: 'DEDUCTION', description: 'Tax deducted at source' },
  { name: 'Employee State Insurance (ESI)', type: 'DEDUCTION', description: 'Social security and health insurance' }
];

/**
 * The month whose payslip closes the leave year. Leave does not carry forward —
 * whatever is unused when this slip is generated is paid out on it.
 */
const LEAVE_YEAR_CLOSING_MONTH = 12;

/**
 * Prefix on the payslip line that carries a leave payout. Matched, not just
 * written — a manual earnings edit must not rescale a payout that has already
 * been recorded against this slip.
 */
const LEAVE_ENCASHMENT_PREFIX = 'Leave Encashment';

@Injectable()
export class PayrollService {
  // ── 1 Dec 2026 (#17): live progress for generate / email runs (one per company) ──
  private progress = new Map<number, any>();
  getProgress(companyId: number) { return this.progress.get(companyId) || null; }

  /**
   * 10 Dec 2026: people whose resignation is accepted are off regular payroll
   * from the month they resigned in (that month and every later one). Their
   * pay for those months is settled in F&F, which pays every month after the
   * last Paid payslip. Months before the resignation month are paid as usual.
   */
  async resignedOffPayroll(companyId: number, month: number, year: number) {
    const nextMonthStartIst = new Date(Date.UTC(year, month, 1) - 330 * 60000); // 00:00 IST on the 1st of next month
    const rows = await this.prisma.resignation.findMany({
      where: { companyId, status: 'APPROVED', createdAt: { lt: nextMonthStartIst } },
      select: { employeeId: true, createdAt: true, approvedLastWorkingDay: true, intendedLastWorkingDay: true },
    });
    return new Map(rows.map(r => [r.employeeId, { resignedOn: r.createdAt, lastWorkingDay: r.approvedLastWorkingDay ?? r.intendedLastWorkingDay }]));
  }
  private progressStart(companyId: number, userId: number | undefined, kind: 'GENERATE' | 'EMAIL', month: number, year: number, total: number) {
    const cur = this.progress.get(companyId);
    if (cur?.running) throw new BadRequestException(`Payroll is already ${cur.kind === 'EMAIL' ? 'sending emails' : 'generating payslips'} (${cur.done} of ${cur.total}). Wait for it to finish.`);
    const p = { kind, month, year, total, done: 0, ok: 0, failed: 0, current: null as string | null, failures: [] as { name: string; reason: string }[], running: true, userId, startedAt: new Date().toISOString(), finishedAt: null as string | null, lastEmployeeId: null as number | null };
    this.progress.set(companyId, p); this.progressEmit(p); return p;
  }
  private progressEmit(p: any) {
    if (!p.userId) return;
    try {
      const { NotificationsGateway } = require('../notifications/notifications.gateway');
      this.moduleRef.get(NotificationsGateway, { strict: false })?.sendPayrollProgress(p.userId, p);
    } catch { /* progress is a nicety; never break the run */ }
  }
  private progressStep(p: any, name: string, employeeId: number | null, ok: boolean, reason?: string) {
    p.done++; if (ok) p.ok++; else { p.failed++; p.failures.push({ name, reason: reason || 'Failed' }); }
    p.current = name; p.lastEmployeeId = employeeId; this.progressEmit(p);
  }
  private progressEnd(p: any, error?: string) {
    p.running = false; p.current = null; p.finishedAt = new Date().toISOString(); if (error) p.error = error; this.progressEmit(p);
  }

  constructor(
    private prisma: PrismaService,
    private pdfService: PdfService,
    private emailService: EmailService,
    private approvals: ApprovalsService,
    private notifications: NotificationsService,
    private moduleRef: ModuleRef,
  ) {}

  /**
   * Payroll plan Phase 3 step 3: the month's payslips from the new engine —
   * pay profiles, salary groups, statutory rates and tax slabs from Settings,
   * loss of pay from attendance and leave. Exactly what the dry run shows.
   * Employees with no pay profile aren't in the map and keep the old rules.
   * Loaded lazily: the dry run itself depends on this service.
   */
  /** A day before the person joined (mid-month joiner). */
  private beforeJoining(emp: { joiningDate?: Date | null }, date: Date): boolean {
    return !!emp.joiningDate && date.getTime() < new Date(emp.joiningDate).getTime();
  }

  /**
   * Days of the month before the person joined, unpaid (5 Nov 2026): calendar
   * days, and the working days among them (for the working-day basis).
   */
  private daysBeforeJoining(
    emp: { joiningDate?: Date | null }, year: number, month: number, totalDays: number,
    isWorkingDay: (date: Date) => boolean,
  ): { calendar: number; working: number } {
    let calendar = 0, working = 0;
    for (let d = 1; d <= totalDays; d++) {
      const date = this.payrollDate(year, month, d);
      if (!this.beforeJoining(emp, date)) break;
      calendar++;
      if (isWorkingDay(date)) working++;
    }
    return { calendar, working };
  }

  /** The company's loss-of-pay day basis; unit tests without the table get the working-day rule they were written for. */
  private async lopBasis(companyId: number): Promise<string> {
    if (!(this.prisma as any).payrollCompanyConfig?.findUnique) return 'WORKING';
    const c = await this.prisma.payrollCompanyConfig.findUnique({ where: { companyId }, select: { lopDayBasis: true } });
    return c?.lopDayBasis ?? 'CALENDAR';
  }

  private async engineRows(companyId: number, month: number, year: number, fullMonth: boolean, includeInactiveIds: number[] = []) {
    if (!this.moduleRef) return new Map<number, any>(); // unit tests build the service on its own
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { PayrollDryRunService } = require('./pay-profiles/payroll-dry-run.service') as typeof import('./pay-profiles/payroll-dry-run.service');
    const dryRun = this.moduleRef.get(PayrollDryRunService, { strict: false });
    const result = await dryRun.run(companyId, Number(month), Number(year), fullMonth, true, includeInactiveIds);
    return new Map(result.rows.filter((r: any) => r.status !== 'BLOCKED').map((r: any) => [r.employeeId as number, r]));
  }

  // ==================== 1. SALARY COMPONENTS ====================

  async getSalaryComponents(companyId: number) {
    const existing = await this.prisma.salaryComponent.findMany({
      where: { companyId },
      orderBy: { id: 'asc' }
    });

    if (existing.length === 0) {
      // Seed predefined components
      await this.prisma.salaryComponent.createMany({
        data: PREDEFINED_COMPONENTS.map(c => ({
          ...c,
          isPreDefined: true,
          companyId
        }))
      });
      return this.prisma.salaryComponent.findMany({
        where: { companyId },
        orderBy: { id: 'asc' }
      });
    }

    return existing;
  }

  async createSalaryComponent(companyId: number, data: { name: string; type: string; description?: string }) {
    if (!['EARNING', 'DEDUCTION'].includes(data.type)) {
      throw new BadRequestException('Component type must be EARNING or DEDUCTION');
    }
    return this.prisma.salaryComponent.create({
      data: {
        name: data.name,
        type: data.type,
        description: data.description,
        isPreDefined: false,
        companyId
      }
    });
  }

  async updateSalaryComponent(companyId: number, id: number, data: { name?: string; description?: string }) {
    const comp = await this.prisma.salaryComponent.findFirst({ where: { id, companyId } });
    if (!comp) throw new NotFoundException('Component not found');
    return this.prisma.salaryComponent.update({
      where: { id },
      data: {
        name: data.name,
        description: data.description
      }
    });
  }

  async deleteSalaryComponent(companyId: number, id: number) {
    const comp = await this.prisma.salaryComponent.findFirst({ where: { id, companyId } });
    if (!comp) throw new NotFoundException('Component not found');
    if (comp.isPreDefined) {
      throw new BadRequestException('Predefined components cannot be deleted');
    }
    return this.prisma.salaryComponent.delete({ where: { id } });
  }

  // ==================== 2. SALARY STRUCTURE ====================

  async getAllSalaryStructures(companyId: number) {
    const grades = await this.getSalaryGrades(companyId);
    const employees = await this.prisma.employee.findMany({
      // Active people only (19 Nov 2026): deactivated and separated people
      // are left out of the Salary Structure tab.
      where: { companyId, user: { status: { not: 'SUSPENDED' } }, offboardingStatus: { not: 'SEPARATED' } },
      include: {
        department: { select: { id: true, name: true } },
        designation: { select: { id: true, name: true } },
        user: { select: { email: true, role: true, status: true } },
        salaryStructures: {
          include: { component: true }
        }
      },
      orderBy: { firstName: 'asc' }
    });

    return employees.map((emp) => {
      let grossEarnings = 0;
      let totalDeductions = 0;

      for (const s of emp.salaryStructures || []) {
        if (s.component?.type === 'EARNING') {
          grossEarnings += s.amount || 0;
        } else if (s.component?.type === 'DEDUCTION') {
          totalDeductions += s.amount || 0;
        }
      }

      const netSalary = Math.max(0, grossEarnings - totalDeductions);
      const hasStructure = (emp.salaryStructures?.length || 0) > 0 && grossEarnings > 0;

      // Consultants are whoever is marked so, not whoever's title says
      // "manager" -- that guess filed a Center Manager as a consultant.
      const isConsultant = emp.payType === 'CONSULTANT';
      let salaryGroup = 'Employee Salary Group';
      const desig = (emp.designation?.name || '').toLowerCase();
      if (isConsultant) {
        salaryGroup = 'Consultant';
      } else if (desig.includes('trainee') || desig.includes('intern')) {
        salaryGroup = 'Trainee Stipend';
      } else if (emp.department?.name) {
        salaryGroup = emp.department.name;
      }
      // Read from the gross rather than stored, so it cannot fall out of step
      // with what the person is paid. Consultants are graded like everyone
      // else (decided 15 Oct 2026); their pay type still decides deductions.
      // Interns are outside grades (employment type Internship or designation
      // Intern), the same rule the travel allowance uses.
      const intern = /intern/i.test((emp as any).employmentType ?? '') || /intern/i.test(emp.designation?.name ?? '');
      const grade = intern ? null : gradeFor(grossEarnings, grades);

      return {
        id: emp.id,
        firstName: emp.firstName,
        lastName: emp.lastName,
        avatarUrl: emp.avatarUrl,
        employeeCode: emp.employeeCode,
        department: emp.department,
        designation: emp.designation,
        user: emp.user,
        // Sent so the table can lead with the people who have been here
        // longest. Sorting on it in the database would not survive the
        // client's own re-sorts, and the column is wanted for display order
        // rather than as the query's order.
        joiningDate: emp.joiningDate,
        salaryCycle: 'Monthly',
        salaryGroup,
        payType: emp.payType,
        grade: grade ? { id: grade.id, name: grade.name, label: grade.label } : null,
        // Suspension still wins: somebody with no login is off payroll
        // whatever this flag says, and the screen should agree with what
        // generation will actually do.
        allowPayrollGenerate:
          emp.user?.status !== 'SUSPENDED' && emp.allowPayrollGenerate ? 'Yes' : 'No',
        grossEarnings,
        totalDeductions,
        netSalary,
        hasStructure,
        salaryStructures: emp.salaryStructures
      };
    });
  }

  /** Take somebody off payroll, or put them back on, without touching their login. */
  async setAllowPayrollGenerate(companyId: number, employeeId: number, allow: boolean) {
    const employee = await this.prisma.employee.findFirst({ where: { id: employeeId, companyId } });
    if (!employee) throw new NotFoundException('Employee not found');
    return this.prisma.employee.update({
      where: { id: employeeId },
      data: { allowPayrollGenerate: allow },
      select: { id: true, allowPayrollGenerate: true },
    });
  }

  async getSalaryStructure(companyId: number, employeeId: number) {
    const employee = await this.prisma.employee.findFirst({
      where: { id: employeeId, companyId },
      include: {
        salaryStructures: {
          include: { component: true }
        }
      }
    });
    if (!employee) throw new NotFoundException('Employee not found');
    return employee.salaryStructures;
  }

  async updateSalaryStructure(companyId: number, employeeId: number, items: { componentId: number; amount: number }[]) {
    const employee = await this.prisma.employee.findFirst({ where: { id: employeeId, companyId } });
    if (!employee) throw new NotFoundException('Employee not found');

    for (const item of items) {
      await this.prisma.salaryStructure.upsert({
        where: {
          employeeId_componentId: {
            employeeId,
            componentId: Number(item.componentId)
          }
        },
        update: { amount: Number(item.amount) || 0 },
        create: {
          employeeId,
          componentId: Number(item.componentId),
          amount: Number(item.amount) || 0
        }
      });
    }

    return this.getSalaryStructure(companyId, employeeId);
  }

  // ==================== 2b. GRADES & TEMPLATE ====================

  /**
   * Hourly cost rates by grade (19 Nov 2026): the rate in force today for each
   * grade and for "ungraded" people, plus the full history. Rows are keyed by
   * grade name because saving grades re-creates them.
   */
  async getGradeCostRates(companyId: number) {
    const [grades, rows] = await Promise.all([
      this.prisma.salaryGrade.findMany({ where: { companyId }, orderBy: [{ position: 'asc' }, { minGross: 'asc' }], select: { name: true, label: true, minGross: true, maxGross: true } }),
      this.prisma.gradeCostRate.findMany({ where: { companyId }, orderBy: [{ effectiveFrom: 'desc' }, { id: 'desc' }] }),
    ]);
    const today = new Date(new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10) + 'T00:00:00.000Z');
    const pick = (name: string | null) => {
      const mine = rows.filter((r) => (r.gradeName ?? null) === name);
      const current = mine.find((r) => r.effectiveFrom <= today) ?? null;
      const upcoming = mine.filter((r) => r.effectiveFrom > today).sort((a, b) => +a.effectiveFrom - +b.effectiveFrom)[0] ?? null;
      return {
        current: current ? { rate: current.rate, effectiveFrom: current.effectiveFrom.toISOString().slice(0, 10) } : null,
        upcoming: upcoming ? { rate: upcoming.rate, effectiveFrom: upcoming.effectiveFrom.toISOString().slice(0, 10) } : null,
        history: mine.map((r) => ({ rate: r.rate, effectiveFrom: r.effectiveFrom.toISOString().slice(0, 10), setAt: r.createdAt })),
      };
    };
    // Suggested rate (19 Nov 2026): average monthly gross of the ACTIVE people
    // in each grade ÷ standard monthly hours (same 234 h as project costing).
    const HOURS = 234;
    const structures = await this.prisma.salaryStructure.findMany({
      where: { component: { type: 'EARNING' }, employee: { companyId, user: { status: { not: 'SUSPENDED' } }, offboardingStatus: { not: 'SEPARATED' } } },
      select: { employeeId: true, amount: true },
    });
    const grossBy = new Map<number, number>();
    for (const r of structures) grossBy.set(r.employeeId, (grossBy.get(r.employeeId) ?? 0) + r.amount);
    const suggest = (g: { minGross: number; maxGross: number | null }) => {
      const xs = [...grossBy.values()].filter((v) => v > 0 && v >= g.minGross && (g.maxGross == null || v <= g.maxGross));
      if (!xs.length) return { suggestedRate: null, basedOnPeople: 0, avgMonthlyGross: null };
      const avg = xs.reduce((a, v) => a + v, 0) / xs.length;
      return { suggestedRate: Math.round(avg / HOURS), basedOnPeople: xs.length, avgMonthlyGross: Math.round(avg) };
    };
    return {
      hoursPerMonth: HOURS,
      grades: grades.map((g) => ({ ...g, ...pick(g.name), ...suggest(g) })),
      ungraded: pick(null),
    };
  }

  async setGradeCostRate(companyId: number, actorUserId: number | null, body: { gradeName: string | null; rate: number; effectiveFrom: string }) {
    const gradeName = body?.gradeName ? String(body.gradeName).trim() : null;
    const rate = Number(body?.rate);
    if (!Number.isFinite(rate) || rate < 0 || rate > 100000) throw new BadRequestException('Enter an hourly rate between 0 and 1,00,000.');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(body?.effectiveFrom ?? ''))) throw new BadRequestException('Pick the date this rate applies from.');
    if (gradeName) {
      const exists = await this.prisma.salaryGrade.findFirst({ where: { companyId, name: gradeName }, select: { id: true } });
      if (!exists) throw new BadRequestException(`Grade ${gradeName} does not exist.`);
    }
    const effectiveFrom = new Date(`${body.effectiveFrom}T00:00:00.000Z`);
    // Same grade + same date: replace, so a typo is fixed rather than stacked.
    await this.prisma.gradeCostRate.deleteMany({ where: { companyId, gradeName, effectiveFrom } });
    const row = await this.prisma.gradeCostRate.create({ data: { companyId, gradeName, rate: Math.round(rate * 100) / 100, effectiveFrom, createdById: actorUserId } });
    await this.prisma.auditLog.create({ data: {
      companyId, actorId: actorUserId, action: 'GRADE_COST_RATE_SET', entityType: 'GradeCostRate', entityId: String(row.id),
      newValue: { gradeName: gradeName ?? 'UNGRADED', rate: row.rate, effectiveFrom: body.effectiveFrom } as any,
    } }).catch(() => undefined);
    return this.getGradeCostRates(companyId);
  }

  async getSalaryGrades(companyId: number) {
    return this.prisma.salaryGrade.findMany({
      where: { companyId },
      orderBy: [{ position: 'asc' }, { minGross: 'asc' }],
    });
  }

  /**
   * Replace the company's grades. Bands must not overlap -- a gross in two
   * grades would have no answer -- and only the top one may be open-ended.
   */
  async saveSalaryGrades(companyId: number, input: { name: string; label?: string | null; minGross: number; maxGross: number | null; kmRate?: number | null; minAnnualCtc?: number | null; maxAnnualCtc?: number | null }[]) {
    const optionalNumber = (v: any) => (v == null || v === '' ? null : Number(v));
    const grades = (input || []).map((g) => ({
      name: String(g.name || '').trim(),
      label: g.label ? String(g.label).trim() : null,
      minGross: Number(g.minGross) || 0,
      maxGross: g.maxGross == null || (g.maxGross as any) === '' ? null : Number(g.maxGross),
      kmRate: g.kmRate == null || (g.kmRate as any) === '' ? null : Number(g.kmRate),
      minAnnualCtc: optionalNumber(g.minAnnualCtc),
      maxAnnualCtc: optionalNumber(g.maxAnnualCtc),
      position: 0,
    })).sort((a, b) => a.minGross - b.minGross);
    if (grades.some((g) => g.kmRate != null && !(g.kmRate >= 0 && g.kmRate <= 1000))) {
      throw new BadRequestException('A per-km rate must be between 0 and 1000');
    }

    if (grades.some(g => !g.name)) throw new BadRequestException('Every grade needs a name');
    if (new Set(grades.map(g => g.name.toLowerCase())).size !== grades.length) {
      throw new BadRequestException('Grade names must be different');
    }
    grades.forEach((g, i) => {
      if (g.maxGross != null && g.maxGross < g.minGross) {
        throw new BadRequestException(`${g.name}: the maximum is below the minimum`);
      }
      if (g.minAnnualCtc != null && g.maxAnnualCtc != null && g.maxAnnualCtc < g.minAnnualCtc) {
        throw new BadRequestException(`${g.name}: the maximum annual CTC is below the minimum`);
      }
      if (g.maxGross == null && i !== grades.length - 1) {
        throw new BadRequestException(`${g.name}: only the highest grade can have no maximum`);
      }
      const next = grades[i + 1];
      if (next && g.maxGross != null && next.minGross <= g.maxGross) {
        throw new BadRequestException(`${g.name} and ${next.name} overlap`);
      }
      g.position = i + 1;
    });

    await this.prisma.$transaction([
      this.prisma.salaryGrade.deleteMany({ where: { companyId } }),
      this.prisma.salaryGrade.createMany({ data: grades.map(g => ({ ...g, companyId })) }),
    ]);
    return this.getSalaryGrades(companyId);
  }

  /** Per-km travel rate for interns, who sit outside grades. */
  async getUngradedKmRate(companyId: number): Promise<{ ungradedKmRate: number | null }> {
    const row = await this.prisma.salaryTemplate.findUnique({ where: { companyId }, select: { ungradedKmRate: true } });
    return { ungradedKmRate: row?.ungradedKmRate ?? null };
  }

  async setUngradedKmRate(companyId: number, value: unknown): Promise<{ ungradedKmRate: number | null }> {
    const rate = value == null || value === '' ? null : Number(value);
    if (rate != null && !(rate >= 0 && rate <= 1000)) throw new BadRequestException('A per-km rate must be between 0 and 1000');
    await this.prisma.salaryTemplate.upsert({
      where: { companyId },
      create: { companyId, ungradedKmRate: rate },
      update: { ungradedKmRate: rate },
    });
    return { ungradedKmRate: rate };
  }

  async getSalaryTemplate(companyId: number): Promise<SalaryTemplateRules> {
    const row = await this.prisma.salaryTemplate.findUnique({ where: { companyId } });
    if (!row) return { ...DEFAULT_TEMPLATE };
    const { id, companyId: _c, createdAt, updatedAt, ungradedKmRate: _u, ...rules } = row as any;
    return rules as SalaryTemplateRules;
  }

  async updateSalaryTemplate(companyId: number, input: Record<string, number | null>) {
    const next: any = { ...(await this.getSalaryTemplate(companyId)) };
    for (const key of Object.keys(DEFAULT_TEMPLATE) as (keyof SalaryTemplateRules)[]) {
      if (!(key in (input || {}))) continue;
      const v = input[key];
      if (key === 'pfWageCap' && (v === null || (v as any) === '')) { next.pfWageCap = null; continue; }
      const n = Number(v);
      if (!Number.isFinite(n) || n < 0) throw new BadRequestException(`${key} must be a number, 0 or more`);
      next[key] = n;
    }
    if (next.basicPct > 100 || next.basicPct <= 0) throw new BadRequestException('Basic must be between 1% and 100% of gross');
    if (next.hraPctOfBasic > 100) throw new BadRequestException('HRA cannot be more than 100% of Basic');
    await this.prisma.salaryTemplate.upsert({
      where: { companyId },
      update: next,
      create: { ...next, companyId },
    });
    return this.getSalaryTemplate(companyId);
  }

  async setPayType(companyId: number, employeeId: number, payType: string) {
    const type = String(payType || '').toUpperCase();
    if (type !== 'EMPLOYEE' && type !== 'CONSULTANT') {
      throw new BadRequestException('Pay type must be EMPLOYEE or CONSULTANT');
    }
    const employee = await this.prisma.employee.findFirst({ where: { id: employeeId, companyId } });
    if (!employee) throw new NotFoundException('Employee not found');
    return this.prisma.employee.update({
      where: { id: employeeId },
      data: { payType: type },
      select: { id: true, payType: true },
    });
  }

  /**
   * The component each template line lands on: an existing one matched by
   * name ("HRA", "Travel Allowance"...), or a name to create when the company
   * has none yet.
   */
  private async templateComponents(companyId: number) {
    const components = await this.prisma.salaryComponent.findMany({ where: { companyId } });
    const byName = new Map(components.map(c => [c.name.trim().toLowerCase(), c]));
    const out = {} as Record<TemplateLine, { id: number | null; name: string }>;
    for (const line of Object.keys(LINE_COMPONENT_NAMES) as TemplateLine[]) {
      const spec = LINE_COMPONENT_NAMES[line];
      const hit = spec.aliases.map(a => byName.get(a)).find(Boolean);
      out[line] = hit ? { id: hit.id, name: hit.name } : { id: null, name: spec.create };
    }
    return out;
  }

  /** What applying the template would set, next to what is there now. Writes nothing. */
  async previewTemplate(companyId: number, employeeId: number, gross?: number) {
    const employee = await this.prisma.employee.findFirst({
      where: { id: employeeId, companyId },
      include: { salaryStructures: { include: { component: true } } },
    });
    if (!employee) throw new NotFoundException('Employee not found');
    if (employee.payType === 'CONSULTANT') {
      throw new BadRequestException('Consultants are paid on their contract, not the salary template');
    }

    const currentGross = employee.salaryStructures
      .filter(s => s.component?.type === 'EARNING')
      .reduce((t, s) => t + (s.amount || 0), 0);
    const g = gross != null && Number.isFinite(gross) && gross > 0 ? gross : currentGross;
    if (!(g > 0)) throw new BadRequestException('Enter the monthly gross to split');

    const [rules, components, grades] = await Promise.all([
      this.getSalaryTemplate(companyId), this.templateComponents(companyId), this.getSalaryGrades(companyId),
    ]);
    const lines = splitGross(g, rules).map(l => ({ ...l, component: components[l.line] }));
    const deductions = lines.filter(l => l.type === 'DEDUCTION').reduce((t, l) => t + l.amount, 0);
    const grade = gradeFor(g, grades);

    return {
      gross: g,
      net: Math.round((g - deductions) * 100) / 100,
      grade: grade ? { id: grade.id, name: grade.name, label: grade.label } : null,
      lines,
      current: employee.salaryStructures.map(s => ({
        componentId: s.componentId, name: s.component?.name, type: s.component?.type, amount: s.amount,
      })),
      currentGross,
    };
  }

  /**
   * Replace this person's structure with the template's split. Components the
   * company lacks are created; lines that come to 0 (no ESI above the limit)
   * are left out; anything else on the old structure is removed, since the
   * split is the whole of their pay.
   */
  async applyTemplate(companyId: number, employeeId: number, gross: number) {
    const preview = await this.previewTemplate(companyId, employeeId, gross);

    const ids = new Map<TemplateLine, number>();
    for (const l of preview.lines) {
      if (l.component.id != null) { ids.set(l.line, l.component.id); continue; }
      if (l.amount === 0) continue;
      const created = await this.prisma.salaryComponent.create({
        data: { name: l.component.name, type: l.type, isPreDefined: true, companyId },
      });
      ids.set(l.line, created.id);
    }

    const rows = preview.lines
      .filter(l => l.amount > 0 && ids.has(l.line))
      .map(l => ({ employeeId, componentId: ids.get(l.line)!, amount: l.amount }));

    await this.prisma.$transaction([
      this.prisma.salaryStructure.deleteMany({ where: { employeeId } }),
      this.prisma.salaryStructure.createMany({ data: rows }),
    ]);
    return this.getSalaryStructure(companyId, employeeId);
  }

  // ==================== 3. PAYSLIPS ====================

  /**
   * Payroll is calculated by calendar day, not by an instant in a timezone.
   * Attendance `date` is a PostgreSQL DATE returned by Prisma at UTC midnight.
   * Constructing these boundaries in the server's local timezone shifted Indian
   * dates back one day (and could move a Saturday onto a Sunday), making a
   * weekly off look like an absence. Keep every payroll date in UTC instead.
   */
  private payrollDate(year: number, month: number, day: number): Date {
    return new Date(Date.UTC(year, month - 1, day));
  }

  private payrollDateKey(date: Date): string {
    return date.toISOString().slice(0, 10);
  }

  /**
   * One person's rest days for a pay period, from their roster rows, shift
   * and branch (common/rest-day.ts). Until 15 Oct 2026 payroll read only the
   * branch, so someone rostered Sat–Sun with Monday off lost pay every Monday.
   */
  private async restDayCheck(
    emp: { id: number; weeklyOffs?: string | null; shift?: { workingDays?: string | null } | null; branch?: { weeklyOffs?: string | null } | null },
    start: Date, end: Date,
  ): Promise<(date: Date) => boolean> {
    // Tests that stub prisma without a roster still get the branch rule.
    const rows = this.prisma.shiftRosterEntry?.findMany
      ? await this.prisma.shiftRosterEntry.findMany({
        where: { employeeId: emp.id, date: { gte: start, lte: end } },
        select: { date: true, isDayOff: true, onsiteApprovalStatus: true },
      })
      : [];
    const byDay = new Map(rows.map((r) => [this.payrollDateKey(r.date), r]));
    return (date: Date) => isRestDay(
      date, byDay.get(this.payrollDateKey(date)), personalDaysOff(emp as any).shiftWorkingDays, personalDaysOff(emp as any).weeklyOffs || '0',
    );
  }

  private isWeeklyOff(date: Date, rules: string[]): boolean {
    const day = date.getUTCDay(); // 0=Sun, 6=Sat
    const dateNum = date.getUTCDate();
    const occurrence = Math.ceil(dateNum / 7); // 1st, 2nd, 3rd, 4th, 5th occurrence in the month
    
    for (const rule of rules) {
      const parts = rule.split(':');
      const ruleDay = parseInt(parts[0], 10);
      const condition = parts[1] || 'all';

      if (day === ruleDay) {
        if (condition === 'all') return true;
        if (condition === 'even' && occurrence % 2 === 0) return true;
        if (condition === 'odd' && occurrence % 2 !== 0) return true;
      }
    }
    return false;
  }

  /** Paid leave offsets loss of pay; two complementary half-day leaves make a full day. */
  private paidLeaveCredit(dateKey: string, leaves: Array<{ startDate: Date; endDate: Date; isHalfDay?: boolean; startHalf?: string | null; endHalf?: string | null; dayParts?: unknown }>): number {
    let credit = 0;
    for (const leave of leaves) {
      const start = this.payrollDateKey(leave.startDate);
      const end = this.payrollDateKey(leave.endDate);
      if (dateKey >= start && dateKey <= end) credit += isLeaveHalfOn({ ...leave, startDate: start, endDate: end }, dateKey) ? 0.5 : 1;
    }
    return Math.min(1, credit);
  }

  /**
   * 5 Dec 2026: the days behind a payslip's Absent count, same rules as
   * generation, so payroll can check which day cost what.
   */
  async absentDayBreakdown(companyId: number, employeeId: number, month: number, year: number) {
    const emp = await this.prisma.employee.findFirst({
      where: { id: employeeId, companyId },
      include: { branch: true, shift: { select: { workingDays: true } }, user: { select: { role: true } } },
    });
    if (!emp) throw new BadRequestException('Employee not found');
    const total = new Date(Date.UTC(year, month, 0)).getUTCDate();
    const start = this.payrollDate(year, month, 1);
    const end = this.payrollDate(year, month, total);
    const holidayKeys = await this.payrollHolidayKeys(companyId, start, end);
    const restDay = await this.restDayCheck(emp as any, start, end);
    const [atts, leaves, allLeaves, holidays, dbl] = await Promise.all([
      this.prisma.attendance.findMany({ where: { employeeId, date: { gte: start, lte: end } } }),
      this.prisma.leaveRequest.findMany({
        where: { employeeId, status: 'APPROVED', deletedAt: null, leaveType: { isPaid: true }, startDate: { lte: end }, endDate: { gte: start } },
      }),
      this.prisma.leaveRequest.findMany({
        where: { employeeId, deletedAt: null, startDate: { lte: end }, endDate: { gte: start } },
        include: { leaveType: { select: { name: true, isPaid: true } } },
      }),
      this.prisma.holiday.findMany({ where: { companyId, date: { gte: start, lte: end } }, select: { date: true, name: true } }),
      this.doubleLopContext(employeeId, start, end),
    ]);
    const byDay = new Map(atts.map((a) => [this.payrollDateKey(a.date), a]));
    const holName = new Map(holidays.map((h) => [this.payrollDateKey(h.date), h.name]));
    const ist = (d?: Date | null) => d ? new Date(d.getTime() + 330 * 60000).toISOString().slice(11, 16) : null;
    const leaveOn = (key: string) => allLeaves.find((l) => key >= this.payrollDateKey(l.startDate) && key <= this.payrollDateKey(l.endDate));
    type Row = { date: string; kind: string; count: number; reason: string; details: string[] };
    const days: Row[] = [];
    const sum = { workingDays: 0, present: 0, halfDays: 0, absent: 0, paidLeave: 0, holidays: 0, daysOff: 0, notJoined: 0 };
    for (let d = 1; d <= total; d++) {
      const date = this.payrollDate(year, month, d);
      const key = this.payrollDateKey(date);
      if (this.beforeJoining(emp, date)) { sum.notJoined++; continue; }
      if (holidayKeys.has(key)) { sum.holidays++; days.push({ date: key, kind: 'HOLIDAY', count: 0, reason: `Holiday: ${holName.get(key) || 'Company holiday'}`, details: ['Paid, not a working day'] }); continue; }
      if (restDay(date)) { sum.daysOff++; continue; }
      sum.workingDays++;
      const rec: any = byDay.get(key);
      const st = payableDayStatus(rec);
      const credit = this.attendanceCredit(st ?? undefined);
      const leaveCr = this.paidLeaveCredit(key, leaves as any);
      const payable = Math.min(1, credit + leaveCr);
      const extra = this.doubleLopExtra(key, credit, payable, dbl);
      const count = 1 - payable + extra;
      const details: string[] = [];
      if (rec?.clockIn) details.push(`Clock in ${ist(rec.clockIn)}${rec.clockOut ? ' · out ' + ist(rec.clockOut) + (this.payrollDateKey(new Date(rec.clockOut.getTime() + 330 * 60000)) !== key ? ' (later day)' : '') : ' · no clock out'}`);
      if (rec?.isLate) details.push('Late');
      if (rec?.isEarlyLeave) details.push('Left early');
      if (rec?.clockOutApproval) details.push(`Clock-out ${String(rec.clockOutApproval).toLowerCase()}${rec.clockOutReason ? ': “' + rec.clockOutReason + '”' : ''}`);
      if (rec?.clockInOutside || rec?.clockOutOutside) details.push(`Outside office ${rec.clockInDistanceKm ?? rec.clockOutDistanceKm ?? '?'} km · ${String(rec.geofenceApproval || 'pending').toLowerCase()}${rec.clockInOutsideReason ? ': “' + rec.clockInOutsideReason + '”' : ''}`);
      if (rec?.clockOutReviewNote) details.push(String(rec.clockOutReviewNote));
      const lv = leaveOn(key);
      if (lv) details.push(`Leave: ${lv.leaveType?.name || 'Leave'} (${String(lv.status).toLowerCase()}${lv.leaveType?.isPaid ? ', paid' : ', unpaid'})`);
      if (credit === 1) { sum.present++; if (!details.some((x) => x !== 'Late' && !x.startsWith('Clock in'))) continue; }
      let kind: string, reason: string;
      if (leaveCr >= 1 && credit < 1) { kind = 'LEAVE'; reason = 'Paid leave'; sum.paidLeave++; }
      else if (credit === 1) { kind = 'PRESENT'; reason = 'Present (with notes)'; }
      else if (credit === 0.5) {
        sum.halfDays++; kind = 'HALF';
        reason = rec?.status === 'HALF_DAY' ? 'Half day (short hours / marked half)' : (clockOutHalfDayReason(rec) || 'Half day');
        if (leaveCr) reason += ' · other half on paid leave';
      } else {
        sum.absent++; kind = 'ABSENT';
        if (!rec) reason = 'No attendance';
        else if (!rec.clockIn) reason = 'Marked absent';
        else if (rec.geofenceApproval === 'PENDING') reason = 'Outside-office clock-in waiting for approval';
        else if (rec.geofenceApproval === 'REJECTED') reason = 'Outside-office clock-in rejected';
        else reason = 'Marked absent';
        if (leaveCr === 0.5) reason += ' · half paid leave';
      }
      if (extra) reason += ' · no approved leave, counted double';
      days.push({ date: key, kind, count, reason, details });
    }
    const lopExempt = isLopExempt(emp.user?.role);
    const totalCount = lopExempt ? 0 : days.reduce((t, x) => t + x.count, 0);
    return { days, total: totalCount, lopExempt, summary: sum };
  }

  private attendanceCredit(status?: string): number {
    if (status === 'PRESENT') return 1;
    if (status === 'HALF_DAY') return 0.5;
    return 0;
  }

  /** Company holidays are neither payable absences nor working days. */
  private async payrollHolidayKeys(companyId: number, start: Date, end: Date): Promise<Set<string>> {
    // The optional guard keeps focused unit tests lightweight; Prisma always
    // supplies this delegate in the application.
    if (!this.prisma.holiday?.findMany) return new Set<string>();
    const holidays = await this.prisma.holiday.findMany({
      where: { companyId, date: { gte: start, lte: end } },
      select: { date: true },
    });
    return new Set(holidays.map((holiday) => this.payrollDateKey(holiday.date)));
  }

  /**
   * What a run would pay, before anybody presses the button.
   *
   * Generation is close to irreversible in practice: it writes DRAFT slips,
   * and once a period is finalised it refuses to regenerate. The damage that
   * a thin attendance month does is therefore only visible afterwards, on
   * payslips people have already been shown. This answers the same question
   * beforehand, and writes nothing.
   *
   * Deliberately a second implementation of the loss-of-pay rule rather than a
   * refactor of the first: generation is the code that pays people and is not
   * worth destabilising for a preview. The two are checked against each other
   * by payroll-preview.spec.ts, which is what stops them drifting apart.
   */
  /**
   * Working days, attendance and unpaid absences per employee for a month —
   * the same rules previewPayroll uses (roster/shift/branch rest days,
   * holidays, payable clock-outs, approved paid leave). For the engine dry run.
   */
  /**
   * Double loss of pay (decided 10 Nov, rules 1 Dec 2026), from November 2026:
   * a working day with no attendance at all and NO APPROVED leave of any kind
   * (none applied, or still pending, or rejected) costs a second day. Approved
   * leave follows its type; half days stay ½. Days the person could not clock
   * in because an earlier session was still open cost only the normal day.
   */
  static readonly DOUBLE_LOP_FROM = '2026-11-01';
  private async doubleLopContext(employeeId: number, start: Date, end: Date) {
    const [approved, recs, visits] = await Promise.all([
      this.prisma.leaveRequest.findMany({
        where: { employeeId, status: 'APPROVED', deletedAt: null, startDate: { lte: end }, endDate: { gte: start } },
        select: { startDate: true, endDate: true },
      }),
      // Every clock-in from a month before, to see which sessions ran on.
      this.prisma.attendance.findMany({
        where: { employeeId, clockIn: { not: null }, date: { gte: new Date(start.getTime() - 31 * 86400000), lte: end } },
        select: { date: true, clockOut: true }, orderBy: { date: 'asc' },
      }),
      // 1 Dec 2026: an approved field visit day without clock-in is absent,
      // but only 1 day — the person had approval to be away.
      this.prisma.fieldVisitAttendance.findMany({
        where: { employeeId, visitDate: { gte: start, lte: end }, request: { status: { in: ['APPROVED', 'COMPLETED'] } } },
        select: { visitDate: true },
      }),
    ]);
    const fieldVisitDays = new Set(visits.map((v) => this.payrollDateKey(v.visitDate)));
    const clockedIn = new Set(recs.map((r) => this.payrollDateKey(r.date)));
    const stuck = new Set<string>();
    recs.forEach((a, i) => {
      // Blocked until the session closed, or (never closed) until the next clock-in.
      const next = recs[i + 1]?.date;
      const untilKey = a.clockOut ? new Date(a.clockOut.getTime() + 330 * 60000).toISOString().slice(0, 10) : next ? this.payrollDateKey(next) : null;
      if (!untilKey) return;
      for (let d = new Date(a.date.getTime() + 86400000); this.payrollDateKey(d) < untilKey; d = new Date(d.getTime() + 86400000)) stuck.add(this.payrollDateKey(d));
    });
    return { approved: approved.map((l) => ({ from: this.payrollDateKey(l.startDate), to: this.payrollDateKey(l.endDate) })), stuck, clockedIn, fieldVisitDays };
  }
  /** 1 when this day costs an extra day under the rule above, else 0. */
  private doubleLopExtra(key: string, attendanceCredit: number, payableCredit: number, ctx: { approved: { from: string; to: string }[]; stuck: Set<string>; clockedIn: Set<string>; fieldVisitDays?: Set<string> }): number {
    if (key < PayrollService.DOUBLE_LOP_FROM) return 0;
    // A day that has not happened yet is not an absence without leave (yet).
    if (key > new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10)) return 0;
    if (attendanceCredit > 0 || payableCredit > 0) return 0;
    // Clocked in but the day reads Absent (e.g. outside-office clock-in not
    // approved): they were there, so never doubled.
    if (ctx.clockedIn.has(key)) return 0;
    if (ctx.fieldVisitDays?.has(key)) return 0;
    // 5 Dec 2026: an open session from an earlier day no longer protects a
    // day with no clock-in — it still counts double.
    if (ctx.approved.some((l) => key >= l.from && key <= l.to)) return 0;
    return 1;
  }

  async attendanceForMonth(companyId: number, month: number, year: number, employeeIds: number[]) {
    const employees = await this.prisma.employee.findMany({
      where: { companyId, id: { in: employeeIds } },
      include: { branch: true, shift: { select: { workingDays: true } } },
    });
    const totalDaysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
    const startDate = this.payrollDate(year, month, 1);
    const endDate = this.payrollDate(year, month, totalDaysInMonth);
    const holidayKeys = await this.payrollHolidayKeys(companyId, startDate, endDate);
    const out = new Map<number, { workingDays: number; presentDays: number; absences: number; noAttendance: boolean; notEmployed: { calendar: number; working: number } }>();

    for (const emp of employees) {
      const restDay = await this.restDayCheck(emp, startDate, endDate);
      let workingDays = 0;
      for (let d = 1; d <= totalDaysInMonth; d++) {
        const date = this.payrollDate(year, month, d);
        if (!restDay(date) && !holidayKeys.has(this.payrollDateKey(date))) workingDays++;
      }
      if (workingDays === 0) workingDays = totalDaysInMonth;

      const attendances = await this.prisma.attendance.findMany({
        where: { employeeId: emp.id, date: { gte: startDate, lte: endDate } },
        select: { date: true, status: true, clockOutApproval: true, missedClockOut: true, autoClockedOut: true, clockOutReason: true, clockIn: true, clockOut: true },
      });
      const byDay = new Map<string, string>();
      for (const a of attendances) {
        const st = payableDayStatus(a);
        if (st) byDay.set(this.payrollDateKey(a.date), st);
      }
      const leaves = await this.prisma.leaveRequest.findMany({
        where: {
          employeeId: emp.id, status: 'APPROVED', deletedAt: null, leaveType: { isPaid: true },
          startDate: { lte: endDate }, endDate: { gte: startDate },
        },
        select: { startDate: true, endDate: true, isHalfDay: true, startHalf: true, endHalf: true, dayParts: true },
      });

      let absences = 0;
      let present = 0;
      let half = 0;
      const dbl = await this.doubleLopContext(emp.id, startDate, endDate);
      for (let d = 1; d <= totalDaysInMonth; d++) {
        const date = this.payrollDate(year, month, d);
        if (this.beforeJoining(emp, date)) continue; // not employed yet: neither absent nor paid
        if (restDay(date) || holidayKeys.has(this.payrollDateKey(date))) continue;
        const key = this.payrollDateKey(date);
        const credit = this.attendanceCredit(byDay.get(key));
        if (credit === 1) present++;
        else if (credit === 0.5) half++;
        const payable = Math.min(1, credit + this.paidLeaveCredit(key, leaves));
        absences += 1 - payable + this.doubleLopExtra(key, credit, payable, dbl);
      }
      const gap = this.daysBeforeJoining(emp, year, month, totalDaysInMonth, (date) => !restDay(date) && !holidayKeys.has(this.payrollDateKey(date)));
      out.set(emp.id, { workingDays, presentDays: present + half * 0.5, absences, noAttendance: attendances.length === 0, notEmployed: gap });
    }
    return out;
  }

  /**
   * 10 Dec 2026: people not in the month's payroll, with the reason: resignation
   * accepted (paid in F&F), inactive, or payroll switched off. Inactive and
   * switched-off people are listed only if they had a payslip in the three
   * months before, so long-gone staff don't fill the card.
   */
  async leftOutOfPayroll(companyId: number, month: number, year: number) {
    const resigned = await this.resignedOffPayroll(companyId, month, year);
    const periodIdx = year * 12 + month;
    const recent = await this.prisma.payslip.findMany({
      where: { companyId, OR: [1, 2, 3].map(k => { const i = periodIdx - k; return { year: Math.floor((i - 1) / 12), month: ((i - 1) % 12) + 1 }; }) },
      select: { employeeId: true },
    });
    const recentIds = new Set(recent.map(r => r.employeeId));
    const employees = await this.prisma.employee.findMany({
      where: {
        companyId,
        OR: [
          { id: { in: [...resigned.keys()] } },
          { id: { in: [...recentIds] }, OR: [{ user: { status: 'SUSPENDED' } }, { allowPayrollGenerate: false }] },
        ],
      },
      select: { id: true, firstName: true, lastName: true, employeeCode: true, avatarUrl: true, allowPayrollGenerate: true, offboardingStatus: true, user: { select: { status: true } }, designation: { select: { name: true } } },
      orderBy: [{ firstName: 'asc' }],
    });
    const day = (d: Date) => new Date(new Date(d).getTime() + 330 * 60000).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
    return employees.map(e => {
      const r = resigned.get(e.id);
      const reason = r ? 'RESIGNED' : e.user?.status === 'SUSPENDED' ? 'INACTIVE' : 'PAYROLL_OFF';
      const detail = r
        ? `Resignation accepted (resigned ${day(r.resignedOn)}, last day ${day(r.lastWorkingDay)}): paid in F&F`
        : reason === 'INACTIVE' ? (e.offboardingStatus === 'SEPARATED' ? 'Separated: login off' : 'Inactive (account deactivated)')
        : 'Payroll switched off for this person';
      return {
        employeeId: e.id, name: [e.firstName, e.lastName].filter(Boolean).join(' '), employeeCode: e.employeeCode,
        avatarUrl: e.avatarUrl, designation: e.designation?.name || null, reason, detail,
      };
    });
  }

  async previewPayroll(companyId: number, month: number, year: number) {
    const resigned = await this.resignedOffPayroll(companyId, month, year);
    const employees = (await this.prisma.employee.findMany({
      where: { companyId, user: { status: { not: 'SUSPENDED' } }, allowPayrollGenerate: true },
      include: { salaryStructures: { include: { component: true } }, branch: true, shift: { select: { workingDays: true } }, user: { select: { role: true } } },
    })).filter(e => !resigned.has(e.id));

    const totalDaysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
    const startDate = this.payrollDate(year, month, 1);
    const endDate = this.payrollDate(year, month, totalDaysInMonth);
    const holidayKeys = await this.payrollHolidayKeys(companyId, startDate, endDate);
    const engine = await this.engineRows(companyId, month, year, false);
    const basis = await this.lopBasis(companyId);
    const rows: any[] = [];

    for (const emp of employees) {
      let gross = 0;
      let deductions = 0;
      let basicSalary = 0;
      const componentNames: string[] = [];
      for (const st of emp.salaryStructures || []) {
        const amt = st.amount || 0;
        if (st.component?.name) componentNames.push(st.component.name);
        if (st.component?.type === 'EARNING') {
          gross += amt;
          if (st.component.name.toLowerCase().includes('basic')) basicSalary = amt;
        } else if (st.component?.type === 'DEDUCTION') deductions += amt;
      }
      const fromEngine = engine.get(emp.id);
      if (gross <= 0 && !fromEngine) continue;

      // Keep the preview's net pay equal to the DRAFT generator: statutory
      // deductions are part of payroll even when no salary-structure line was
      // configured for them.
      const hasComponent = (phrase: string) => componentNames
        .some((name) => name.toLowerCase().includes(phrase.toLowerCase()));
      const statutoryBasic = basicSalary || gross * 0.5;
      if (statutoryBasic > 0 && !hasComponent('Provident Fund')) deductions += Math.round(statutoryBasic * 0.12);
      if (gross > 0 && gross <= 21000 && !hasComponent('State Insurance')) deductions += Math.round(gross * 0.0075);
      if (gross > 15000 && !hasComponent('Professional Tax')) deductions += 200;
      if (gross > 50000 && !hasComponent('TDS')) deductions += Math.round((gross - 50000) * 0.10);

      const restDay = await this.restDayCheck(emp, startDate, endDate);
      let workingDays = 0;
      for (let d = 1; d <= totalDaysInMonth; d++) {
        const date = this.payrollDate(year, month, d);
        if (!restDay(date) && !holidayKeys.has(this.payrollDateKey(date))) workingDays++;
      }
      if (workingDays === 0) workingDays = totalDaysInMonth;

      const attendances = await this.prisma.attendance.findMany({
        where: {
          employeeId: emp.id,
          date: { gte: startDate, lte: endDate },
        },
        select: { date: true, status: true, clockOutApproval: true, missedClockOut: true, autoClockedOut: true, clockOutReason: true, clockIn: true, clockOut: true },
      });
      const byDay = new Map<string, string>();
      for (const a of attendances) {
        // §Att5: a late clock-out awaiting approval, or refused, is a claim
        // about a day rather than a record of one. It must not reach payroll
        // as attendance — the day falls through to the absence check below,
        // exactly as it would if it had never been opened, until somebody
        // rules on it.
        // 19 Oct 2026: missed, pending or rejected clock-out = half day;
        // approved = as recorded.
        const st = payableDayStatus(a);
        if (st) byDay.set(this.payrollDateKey(a.date), st);
      }

      // §Att10: deleted leave stops covering an absence. Left in, a removed
      // request would keep excusing days it no longer exists to excuse — and
      // the only visible symptom would be pay that nobody can account for.
      const leaves = await this.prisma.leaveRequest.findMany({
        where: {
          employeeId: emp.id,
          status: 'APPROVED',
          deletedAt: null,
          leaveType: { isPaid: true },
          startDate: { lte: endDate },
          endDate: { gte: startDate },
        },
        select: { startDate: true, endDate: true, isHalfDay: true, startHalf: true, endHalf: true, dayParts: true },
      });

      let absences = 0;
      let present = 0;
      let half = 0;
      const dbl = await this.doubleLopContext(emp.id, startDate, endDate);
      for (let d = 1; d <= totalDaysInMonth; d++) {
        const date = this.payrollDate(year, month, d);
        if (this.beforeJoining(emp, date)) continue; // not employed yet: neither absent nor paid
        if (restDay(date) || holidayKeys.has(this.payrollDateKey(date))) continue;
        const key = this.payrollDateKey(date);
        const st = byDay.get(key);
        const attendanceCredit = this.attendanceCredit(st);
        if (attendanceCredit === 1) present++;
        else if (attendanceCredit === 0.5) half++;
        const payableCredit = Math.min(1, attendanceCredit + this.paidLeaveCredit(key, leaves));
        absences += 1 - payableCredit + this.doubleLopExtra(key, attendanceCredit, payableCredit, dbl);
      }
      if (isLopExempt(emp.user?.role)) absences = 0;

      const gap = this.daysBeforeJoining(emp, year, month, totalDaysInMonth, (date) => !restDay(date) && !holidayKeys.has(this.payrollDateKey(date)));
      const unpaidBeforeJoining = basis === 'WORKING' ? gap.working : gap.calendar;
      let lossOfPay = Math.round((gross / lopDivisor(basis, totalDaysInMonth, workingDays)) * (absences + unpaidBeforeJoining) * 100) / 100;
      if (fromEngine) {
        gross = fromEngine.grossFull;
        deductions = fromEngine.totalDeductions;
        lossOfPay = fromEngine.lossOfPay;
      }
      rows.push({
        employeeId: emp.id,
        name: `${emp.firstName} ${emp.lastName}`.trim(),
        workingDays,
        presentDays: present + half * 0.5,
        absences,
        gross,
        deductions,
        lossOfPay,
        net: Math.max(0, gross - deductions - lossOfPay),
        /// No attendance at all is a different problem from a patchy month:
        /// it usually means nothing was ever recorded for them, not that they
        /// never came in.
        noAttendance: attendances.length === 0,
      });
    }

    const totalGross = rows.reduce((t, r) => t + r.gross, 0);
    const totalLossOfPay = rows.reduce((t, r) => t + r.lossOfPay, 0);

    return {
      month,
      year,
      employees: rows.length,
      totalGross,
      totalLossOfPay,
      totalNet: rows.reduce((t, r) => t + r.net, 0),
      lossOfPayShare: totalGross > 0 ? totalLossOfPay / totalGross : 0,
      severelyAffected: rows.filter((r) => r.gross > 0 && r.lossOfPay / r.gross > 0.5).length,
      noAttendance: rows.filter((r) => r.noAttendance).length,
      rows: rows.sort((a, b) => b.lossOfPay / b.gross - a.lossOfPay / a.gross),
    };
  }

  /**
   * Draft this month's payslips.
   *
   * `skipLossOfPay` exists because the attendance record and the truth can come
   * apart. September 2026 has roughly 60% of its working days recorded — the
   * clock-in was broken for part of it and the Workway import stopped on the
   * 21st — and generating from that would have deducted ₹15.1 lakh, 46% of
   * gross, for days people worked. Ten people would have lost over half their
   * pay and one, with no attendance at all, would have been paid nothing.
   *
   * The arithmetic was never wrong; the input was. So the waiver is a decision
   * somebody makes for a named month, not a rule, and not a default.
   */
  async generatePayslips(
    companyId: number,
    month: number,
    year: number,
    opts: {
      skipLossOfPay?: boolean;
      /** Point 13: only these people ("generated individually"). */
      employeeIds?: number[];
      /** 8 Dec 2026: Super Admin, earlier month, named people — let in leavers. */
      includeInactive?: boolean;
      /** Company-wide run: also redo individually generated drafts. */
      overwriteIndividual?: boolean;
      note?: string;
      /** #17: who to send live progress to. */
      actorUserId?: number;
    } = {},
  ) {
    const individual = Array.isArray(opts.employeeIds) && opts.employeeIds.length > 0;
    const existingPayslips = await this.prisma.payslip.findMany({
      where: { companyId, month: Number(month), year: Number(year) },
      select: { employeeId: true, status: true, generatedIndividually: true, frozen: true }
    });
    // 5 Dec 2026: frozen slips are never regenerated; unfreeze first.
    const frozenIds = new Set(existingPayslips.filter(p => p.frozen).map(p => p.employeeId));

    // Chosen people: their finalized/paid slips stay locked, the rest go ahead.
    // Company-wide: any finalized slip blocks the run, as before.
    const locked = new Set(existingPayslips.filter(p => p.status === 'FINALIZED' || p.status === 'PAID').map(p => p.employeeId));
    // 10 Dec 2026: a company-wide run no longer stops when some slips are
    // finalized or paid. Those (and frozen ones) are skipped and left exactly as
    // they are; only drafts are regenerated, and the run reports what it skipped.
    const keepIndividual = new Set(
      [...(individual || opts.overwriteIndividual ? [] : existingPayslips.filter(p => p.generatedIndividually && p.status === 'DRAFT').map(p => p.employeeId)), ...frozenIds],
    );
    const onlyIds = individual ? opts.employeeIds!.map(Number).filter(id => !locked.has(id) && !frozenIds.has(id)) : null;
    if (individual && onlyIds!.length === 0) {
      throw new BadRequestException('Every chosen person already has a finalized, paid or frozen payslip for this month.');
    }
    const genMeta = {
      generatedIndividually: individual,
      generationMode: opts.skipLossOfPay ? 'NO_ATTENDANCE' : 'ATTENDANCE',
      generationNote: opts.note?.trim() || null,
    };

    const resigned = await this.resignedOffPayroll(companyId, Number(month), Number(year));
    const employees = (await this.prisma.employee.findMany({
      // Deactivated staff are off payroll — no draft is created for them.
      // So is anyone switched off on the salary screen, which until now was a
      // dropdown that changed nothing: it read Yes/No, saved neither, and
      // generation drafted a payslip regardless.
      where: {
        companyId,
        ...(individual && opts.includeInactive ? {} : { user: { status: { not: 'SUSPENDED' } } }),
        allowPayrollGenerate: true,
        ...(onlyIds ? { id: { in: onlyIds } } : {}),
        ...(keepIndividual.size || locked.size ? { id: { notIn: [...keepIndividual, ...locked] } } : {}),
      },
      include: {
        salaryStructures: {
          include: { component: true }
        },
        branch: true,
        shift: { select: { workingDays: true } },
        user: { select: { role: true } },
      }
    })).filter(e => !resigned.has(e.id)); // resignation accepted: paid in F&F

    // 10 Dec 2026: a company-wide run also clears the month's leftover drafts of
    // people now off payroll (deactivated, or switched off on the salary screen).
    // Their draft was made before that change and used to stay in the list on
    // every regenerate. Only plain drafts go: finalized, paid, frozen and
    // individually generated slips are kept.
    if (!individual) {
      const onPayroll = new Set(employees.map(e => e.id));
      const stale = existingPayslips
        .filter(p => p.status === 'DRAFT' && !p.frozen && !keepIndividual.has(p.employeeId) && !onPayroll.has(p.employeeId))
        .map(p => p.employeeId);
      if (stale.length) {
        await this.prisma.payslip.deleteMany({
          where: { companyId, month: Number(month), year: Number(year), status: 'DRAFT', frozen: false, employeeId: { in: stale } },
        });
      }
    }

    const totalDaysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
    const startDate = this.payrollDate(year, month, 1);
    const endDate = this.payrollDate(year, month, totalDaysInMonth); // Last day of month
    const holidayKeys = await this.payrollHolidayKeys(companyId, startDate, endDate);
    // Skipping loss of pay = the engine's full month, so PF/ESI are on full pay too.
    const engine = await this.engineRows(companyId, month, year, !!opts.skipLossOfPay, individual && opts.includeInactive ? onlyIds! : []);
    const basis = await this.lopBasis(companyId);

    const prog = this.progressStart(companyId, opts.actorUserId, 'GENERATE', Number(month), Number(year), employees.length);
    // What this run left alone, for the summary shown when it ends.
    const chosen = individual ? new Set(opts.employeeIds!.map(Number)) : null;
    const keptBy = (f: (p: typeof existingPayslips[number]) => boolean) => existingPayslips.filter(p => (!chosen || chosen.has(p.employeeId)) && f(p)).length;
    (prog as any).skipped = {
      paid: keptBy(p => p.status === 'PAID'),
      finalized: keptBy(p => p.status === 'FINALIZED'),
      frozen: keptBy(p => p.frozen && p.status === 'DRAFT'),
      individual: individual ? 0 : existingPayslips.filter(p => keepIndividual.has(p.employeeId) && !p.frozen && p.status === 'DRAFT').length,
    };
    try {
    for (const emp of employees) {
      const progName = [emp.firstName, emp.lastName].filter(Boolean).join(' ');
      try {
      // Rest days: the roster, else the shift, else the branch weekly offs.
      const restDay = await this.restDayCheck(emp, startDate, endDate);

      let workingDaysInMonth = 0;
      for (let d = 1; d <= totalDaysInMonth; d++) {
        const date = this.payrollDate(year, month, d);
        if (!restDay(date) && !holidayKeys.has(this.payrollDateKey(date))) {
          workingDaysInMonth++;
        }
      }

      // Fallback if configured poorly (e.g. all days are weekly off)
      if (workingDaysInMonth === 0) workingDaysInMonth = totalDaysInMonth;

      // Calculate attendance statistics for this month
      const attendances = await this.prisma.attendance.findMany({
        where: {
          employeeId: emp.id,
          date: {
            gte: startDate,
            lte: endDate
          }
        }
      });

      const approvedLeaves = await this.prisma.leaveRequest.findMany({
        where: {
          employeeId: emp.id,
          status: 'APPROVED',
          deletedAt: null,
          leaveType: { isPaid: true },
          startDate: { lte: endDate },
          endDate: { gte: startDate }
        },
        include: { leaveType: true }
      });

      const attendanceMap = new Map();
      for (const att of attendances) {
        // Same rule as the preview above: missed, pending or rejected
        // clock-out = half day; approved = as recorded.
        const st = payableDayStatus(att);
        // Simple YYYY-MM-DD string for safe comparison ignoring timezones
        const dateStr = this.payrollDateKey(att.date);
        if (st) attendanceMap.set(dateStr, st);
      }

      let unexcusedAbsences = 0;
      let presentCount = 0;
      let halfDayCount = 0;
      const dbl = await this.doubleLopContext(emp.id, startDate, endDate);

      for (let d = 1; d <= totalDaysInMonth; d++) {
        const date = this.payrollDate(year, month, d);
        if (this.beforeJoining(emp, date)) continue; // not employed yet: neither absent nor paid
        // Only check working days for LOP
        if (!restDay(date) && !holidayKeys.has(this.payrollDateKey(date))) {
          const dateStr = this.payrollDateKey(date);
          const status = attendanceMap.get(dateStr);
          const attendanceCredit = this.attendanceCredit(status);
          if (attendanceCredit === 1) presentCount++;
          else if (attendanceCredit === 0.5) halfDayCount++;
          const payableCredit = Math.min(1, attendanceCredit + this.paidLeaveCredit(dateStr, approvedLeaves));
          unexcusedAbsences += 1 - payableCredit + this.doubleLopExtra(dateStr, attendanceCredit, payableCredit, dbl);
        }
      }
      // Doubling can never take more than the whole month.
      unexcusedAbsences = Math.min(unexcusedAbsences, workingDaysInMonth);
      if (isLopExempt(emp.user?.role)) unexcusedAbsences = 0;
      
      const presentDays = presentCount + (halfDayCount * 0.5);

      // Expense claims are reimbursed on their own, not through salary: an
      // approved claim is paid by finance and marked PAID on the claim itself.
      // The payslip's expense line stays for manual adjustments only.
      const expenseAmount = 0;

      // Earnings & Deductions from Structure
      let totalEarnings = 0;
      let totalDeductions = 0;
      const payslipItemsData: { componentName: string; type: string; amount: number }[] = [];

      let basicSalary = 0;

      for (const struct of emp.salaryStructures) {
        const amt = struct.amount || 0;
        if (amt > 0) {
          if (struct.component.type === 'EARNING') {
            totalEarnings += amt;
            payslipItemsData.push({
              componentName: struct.component.name,
              type: 'EARNING',
              amount: amt
            });
            if (struct.component.name.toLowerCase().includes('basic')) {
              basicSalary = amt;
            }
          } else if (struct.component.type === 'DEDUCTION') {
            totalDeductions += amt;
            payslipItemsData.push({
              componentName: struct.component.name,
              type: 'DEDUCTION',
              amount: amt
            });
          }
        }
      }

      // --- STATUTORY COMPLIANCE ENGINE ---
      if (basicSalary === 0 && totalEarnings > 0) {
        basicSalary = totalEarnings * 0.5;
      }

      // PF: 12% of Basic Salary
      const pfAmount = Math.round(basicSalary * 0.12);
      if (pfAmount > 0 && !payslipItemsData.some(i => i.componentName.includes('Provident Fund'))) {
        payslipItemsData.push({ componentName: 'Provident Fund (PF) [Statutory]', type: 'DEDUCTION', amount: pfAmount });
        totalDeductions += pfAmount;
      }

      // ESI: 0.75% of Gross if Gross <= 21,000
      if (totalEarnings > 0 && totalEarnings <= 21000 && !payslipItemsData.some(i => i.componentName.includes('State Insurance'))) {
        const esiAmount = Math.round(totalEarnings * 0.0075);
        payslipItemsData.push({ componentName: 'Employee State Insurance (ESI) [Statutory]', type: 'DEDUCTION', amount: esiAmount });
        totalDeductions += esiAmount;
      }

      // PT: Flat ₹200 if Gross > 15,000
      if (totalEarnings > 15000 && !payslipItemsData.some(i => i.componentName.includes('Professional Tax'))) {
        const ptAmount = 200;
        payslipItemsData.push({ componentName: 'Professional Tax [Statutory]', type: 'DEDUCTION', amount: ptAmount });
        totalDeductions += ptAmount;
      }

      // TDS: 10% on amount exceeding 50,000
      if (totalEarnings > 50000 && !payslipItemsData.some(i => i.componentName.includes('TDS'))) {
        const tdsAmount = Math.round((totalEarnings - 50000) * 0.10);
        payslipItemsData.push({ componentName: 'Income Tax (TDS) [Statutory]', type: 'DEDUCTION', amount: tdsAmount });
        totalDeductions += tdsAmount;
      }
      // --- END STATUTORY COMPLIANCE ---

      // New engine: replace the old salary set-up and hardcoded statutory
      // rules with the pay profile's payslip. Earnings at the full month,
      // loss of pay as its own figure; PF/ESI already on pay actually earned.
      const fromEngine = engine.get(emp.id);
      if (fromEngine) {
        payslipItemsData.length = 0;
        // Reimbursements listed after the salary lines on the payslip.
        const reimb = (l: { code: string }) => /_REIMB$/.test(l.code);
        for (const l of [...fromEngine.earnings.filter((l: any) => !reimb(l)), ...fromEngine.earnings.filter((l: any) => reimb(l))]) {
          payslipItemsData.push({ componentName: l.name, type: 'EARNING', amount: l.full });
        }
        for (const l of fromEngine.deductions) if (l.paid > 0) payslipItemsData.push({ componentName: l.name, type: 'DEDUCTION', amount: l.paid });
        // Plus earnings paid on top of the CTC (their component's CTC flag is off).
        totalEarnings = fromEngine.grossFull + ((fromEngine as any).onTopFull ?? 0);
        totalDeductions = fromEngine.totalDeductions;
        // GST on top of a consultant's fee: paid to them, not cut for loss of pay.
        if (fromEngine.gst > 0) {
          payslipItemsData.push({ componentName: `GST @ ${fromEngine.gstPct}%`, type: 'EARNING', amount: fromEngine.gst });
          totalEarnings += fromEngine.gst;
        }
      }
      // No pay profile and no old salary set-up: nothing to pay, so no ₹0 draft.
      if (!fromEngine && totalEarnings <= 0) { this.progressStep(prog, progName, emp.id, false, 'Skipped: no salary set up'); continue; }

      // Loss of Pay (LOP) calculation based on actual unexcused working day absences
      const divisor = lopDivisor(basis, totalDaysInMonth, workingDaysInMonth);
      const dailyRate = divisor > 0 ? (totalEarnings / divisor) : 0;
      // Waived for the whole run when asked — see the note on this method.
      const lossOfPay = opts.skipLossOfPay
        ? 0
        : fromEngine
          ? fromEngine.lossOfPay
          : Math.round(dailyRate * (unexcusedAbsences + (basis === 'WORKING'
              ? this.daysBeforeJoining(emp, year, month, totalDaysInMonth, (date) => !restDay(date) && !holidayKeys.has(this.payrollDateKey(date))).working
              : this.daysBeforeJoining(emp, year, month, totalDaysInMonth, () => true).calendar)) * 100) / 100;

      // Leave encashment, on the December slip only. Deliberately after the
      // statutory block and after dailyRate: a one-off payout must not inflate
      // the rate its own days are priced at, and must not push the month's
      // gross past the ESI ceiling or the TDS threshold, which are tests on
      // regular salary rather than on everything paid in the month.
      // #23 (23 Nov 2026): policy companies pay CL only by approved request
      // (below), so the automatic December payout is off for them.
      const encashment = Number(month) === LEAVE_YEAR_CLOSING_MONTH && !clPayoutByRequest(companyId)
        ? await this.computeLeaveEncashment(emp.id, Number(year), dailyRate)
        : { lines: [], days: 0, amount: 0, ratePerDay: 0 };

      for (const line of encashment.lines) {
        payslipItemsData.push({
          componentName: `${LEAVE_ENCASHMENT_PREFIX} — ${line.leaveTypeName} (${line.days} day${line.days === 1 ? '' : 's'}, ${year})`,
          type: 'EARNING',
          amount: line.amount,
        });
        totalEarnings += line.amount;
      }

      // #23: approved CL payout requests for this pay month. Rate = monthly
      // gross ÷ working days; pays only CL still unused, so nothing twice.
      const clPayouts: { requestId: number; leaveTypeId: number; leaveYear: number; days: number; rate: number; amount: number }[] = [];
      if (clPayoutByRequest(companyId)) {
        const reqs = await this.prisma.leaveEncashmentRequest.findMany({
          where: { companyId, employeeId: emp.id, payMonth: Number(month), payYear: Number(year), status: { in: ['APPROVED', 'PAID'] } },
        });
        const gross = totalEarnings;
        const rate = workingDaysInMonth > 0 ? gross / workingDaysInMonth : 0;
        for (const r of reqs) {
          const bal = await this.prisma.leaveBalance.findFirst({ where: { employeeId: emp.id, leaveTypeId: r.leaveTypeId, year: r.year } });
          const left = bal ? Math.max(0, Number(bal.allocated) - Number(bal.used)) : 0;
          const days = Math.max(0, Math.min(Number(r.days), left));
          if (days <= 0) continue;
          const amount = Math.round(rate * days * 100) / 100;
          const lt = await this.prisma.leaveType.findUnique({ where: { id: r.leaveTypeId }, select: { name: true } });
          payslipItemsData.push({
            componentName: `${LEAVE_ENCASHMENT_PREFIX} — ${lt?.name || 'Casual Leave'} (${days} day${days === 1 ? '' : 's'}, ${r.year})`,
            type: 'EARNING',
            amount,
          });
          totalEarnings += amount;
          clPayouts.push({ requestId: r.id, leaveTypeId: r.leaveTypeId, leaveYear: r.year, days, rate: Math.round(rate * 100) / 100, amount });
        }
      }

      const netPay = Math.max(0, Math.round((totalEarnings - totalDeductions - lossOfPay + expenseAmount) * 100) / 100);

      // Upsert DRAFT Payslip
      const payslip = await this.prisma.payslip.upsert({
        where: {
          employeeId_month_year: {
            employeeId: emp.id,
            month: Number(month),
            year: Number(year)
          }
        },
        update: {
          // Shown on the payslip: days in the month when loss of pay is per calendar day.
          workingDays: basis === 'WORKING' ? workingDaysInMonth : totalDaysInMonth,
          presentDays,
          absentDays: unexcusedAbsences,
          halfDays: halfDayCount,
          totalEarnings,
          totalDeductions,
          lossOfPay,
          expenseAmount,
          netPay,
          status: 'DRAFT',
          ...genMeta,
        },
        create: {
          employeeId: emp.id,
          companyId,
          month: Number(month),
          year: Number(year),
          // Shown on the payslip: days in the month when loss of pay is per calendar day.
          workingDays: basis === 'WORKING' ? workingDaysInMonth : totalDaysInMonth,
          presentDays,
          absentDays: unexcusedAbsences,
          halfDays: halfDayCount,
          totalEarnings,
          totalDeductions,
          lossOfPay,
          expenseAmount,
          netPay,
          status: 'DRAFT',
          ...genMeta,
        }
      });

      await this.prisma.payslipItem.deleteMany({ where: { payslipId: payslip.id } });

      if (payslipItemsData.length > 0) {
        await this.prisma.payslipItem.createMany({
          data: payslipItemsData.map(item => ({
            ...item,
            payslipId: payslip.id
          }))
        });
      }

      // Rewritten, not appended: the December slip is a DRAFT until finalized
      // and may be regenerated after a late leave approval, at which point last
      // run's figures are wrong rather than additional.
      await this.prisma.leaveEncashment.deleteMany({
        where: { employeeId: emp.id, year: Number(year) },
      });
      if (encashment.lines.length > 0) {
        await this.prisma.leaveEncashment.createMany({
          data: encashment.lines.map(line => ({
            employeeId: emp.id,
            leaveTypeId: line.leaveTypeId,
            year: Number(year),
            days: line.days,
            ratePerDay: encashment.ratePerDay,
            amount: line.amount,
            payslipId: payslip.id,
            companyId,
          })),
        });
      }

      // #23: record the CL payouts against this slip (rewritten on regenerate).
      for (const p of clPayouts) {
        await this.prisma.leaveEncashment.upsert({
          where: { employeeId_leaveTypeId_year: { employeeId: emp.id, leaveTypeId: p.leaveTypeId, year: p.leaveYear } },
          update: { days: p.days, ratePerDay: p.rate, amount: p.amount, payslipId: payslip.id },
          create: { employeeId: emp.id, leaveTypeId: p.leaveTypeId, year: p.leaveYear, days: p.days, ratePerDay: p.rate, amount: p.amount, payslipId: payslip.id, companyId },
        });
        await this.prisma.leaveEncashmentRequest.update({
          where: { id: p.requestId },
          data: { status: 'PAID', paidDays: p.days, paidAmount: p.amount, payslipId: payslip.id },
        });
      }

      this.progressStep(prog, progName, emp.id, true);
      } catch (e: any) {
        // #17: one person's failure no longer stops everyone else's payslip.
        this.progressStep(prog, progName, emp.id, false, e?.message || 'Failed');
      }
    }
    } finally {
      this.progressEnd(prog);
    }

    return this.getPayslips(companyId, month, year);
  }

  /**
   * What the employee is owed for leave they were granted this year and did
   * not take.
   *
   * Leave used to roll into the next year; it no longer does. A year's days
   * expire with the year, so the unused ones are bought back on that year's
   * last payslip instead of quietly disappearing — and January then opens with
   * a fresh allocation (LeaveAccrualCron.openYear).
   *
   * Priced at the same daily rate Loss of Pay is charged at, so a day not taken
   * is worth exactly what a day of absence costs.
   *
   * Only types flagged `encashable` pay out. Sick and Maternity leave are an
   * entitlement to be absent when you need to be, not a balance the company
   * owes money on, and paying them out would reward not taking them.
   *
   * The balance rows are left alone. `used` means days actually taken, which
   * attendance and the quota report both rely on; adding encashed days to it
   * would make an employee who took no leave look like they took all of it.
   */
  private async computeLeaveEncashment(employeeId: number, year: number, ratePerDay: number) {
    const lines: { leaveTypeId: number; leaveTypeName: string; days: number; amount: number }[] = [];
    // No salary structure, or a month with no working days: there is no rate to
    // value a day at, so there is nothing to pay out.
    if (ratePerDay <= 0) return { lines, ratePerDay, days: 0, amount: 0 };

    const balances = await this.prisma.leaveBalance.findMany({
      where: { employeeId, year, leaveType: { encashable: true } },
      select: {
        leaveTypeId: true,
        allocated: true,
        used: true,
        leaveType: { select: { name: true, encashmentLimit: true } },
      },
    });

    for (const b of balances) {
      const remaining = b.allocated - b.used;
      if (remaining <= 0) continue;

      // A limit of 0 is no cap, not "encash nothing" — the field only appears
      // once encashment is switched on, so a cap of zero would make the switch
      // do nothing at all.
      const days = b.leaveType.encashmentLimit > 0
        ? Math.min(remaining, b.leaveType.encashmentLimit)
        : remaining;

      lines.push({
        leaveTypeId: b.leaveTypeId,
        leaveTypeName: b.leaveType.name,
        days: Math.round(days * 100) / 100,
        amount: Math.round(days * ratePerDay * 100) / 100,
      });
    }

    return {
      lines,
      ratePerDay,
      days: Math.round(lines.reduce((sum, l) => sum + l.days, 0) * 100) / 100,
      amount: Math.round(lines.reduce((sum, l) => sum + l.amount, 0) * 100) / 100,
    };
  }

  async getPayslips(companyId: number, month?: number, year?: number) {
    const where: any = { companyId };
    if (month) where.month = Number(month);
    if (year) where.year = Number(year);

    const existing = await this.prisma.payslip.findMany({
      where,
      include: {
        employee: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            employeeCode: true,
            avatarUrl: true,
            joiningDate: true,
            department: { select: { name: true } },
            designation: { select: { name: true } },
            user: { select: { status: true } }
          }
        },
        items: true
      },
      orderBy: { employee: { firstName: 'asc' } }
    });

    // Each payslip's salary group (5 Nov 2026), for the group filter: the pay
    // profile in force at the month's end, else the person's first profile.
    if (existing.length) {
      const monthEnd = month && year ? new Date(Date.UTC(Number(year), Number(month), 0, 23, 59, 59)) : new Date();
      const profiles = await this.prisma.employeePayProfile.findMany({
        where: { companyId, employeeId: { in: [...new Set(existing.map((p) => p.employeeId))] } },
        select: { employeeId: true, version: true, effectiveFrom: true, salaryGroupCode: true },
        orderBy: { version: 'desc' },
      });
      const groups = await this.prisma.payrollSalaryGroup.findMany({ where: { companyId }, select: { code: true, name: true }, orderBy: { version: 'desc' } });
      const groupName = new Map<string, string>();
      for (const g of groups) if (!groupName.has(g.code)) groupName.set(g.code, g.name);
      const byEmp = new Map<number, string>();
      for (const p of profiles) if (p.effectiveFrom <= monthEnd && !byEmp.has(p.employeeId)) byEmp.set(p.employeeId, p.salaryGroupCode);
      for (const p of [...profiles].reverse()) if (!byEmp.has(p.employeeId)) byEmp.set(p.employeeId, p.salaryGroupCode);
      for (const p of existing as any[]) {
        const code = byEmp.get(p.employeeId) ?? null;
        p.salaryGroupCode = code;
        p.salaryGroupName = code ? groupName.get(code) ?? code : null;
      }
    }

    // Deliberately does NOT generate when the period is empty.
    //
    // It used to: a GET that found nothing created a full month of drafts as a
    // side effect. That made an empty period impossible — September 2026 was
    // deleted three times and came back within seconds each time, because
    // opening the Payslips tab regenerated it.
    //
    // Worse, it generated without the pre-flight check. September's attendance
    // is about 60% complete, so those drafts carried ₹15.1 lakh of loss of pay
    // for days people had worked, and they appeared on screen with nobody
    // having asked for them. Generating payroll is a decision; a page load is
    // not. The empty state has a button for it.
    return existing;
  }

  /**
   * Salary register for a month as .xlsx: one row per payslip, every earning
   * and deduction line as its own column (in the order they first appear),
   * then loss of pay, totals, net pay and the bank details payroll pays to.
   */
  async exportPayslipsXlsx(companyId: number, month: number, year: number) {
    if (!(month >= 1 && month <= 12) || !(year > 2000)) throw new BadRequestException('Choose a month and year to export');
    const slips = await this.prisma.payslip.findMany({
      where: { companyId, month, year },
      include: {
        items: { orderBy: { id: 'asc' } },
        employee: {
          select: {
            employeeCode: true, firstName: true, lastName: true, joiningDate: true,
            bankName: true, bankAccountNumber: true, ifscCode: true,
            department: { select: { name: true } }, designation: { select: { name: true } },
          },
        },
      },
    });
    slips.sort((a, b) => `${a.employee?.firstName} ${a.employee?.lastName}`.localeCompare(`${b.employee?.firstName} ${b.employee?.lastName}`));

    const earningCols: string[] = [];
    const deductionCols: string[] = [];
    for (const p of slips) for (const i of p.items) {
      const list = i.type === 'DEDUCTION' ? deductionCols : earningCols;
      if (!list.includes(i.componentName)) list.push(i.componentName);
    }
    const monthName = new Date(Date.UTC(year, month - 1, 1)).toLocaleString('en-IN', { month: 'long', timeZone: 'UTC' });

    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet(`${monthName} ${year}`, { views: [{ state: 'frozen', xSplit: 3, ySplit: 1 }] });
    const fixedHead = ['Slip No', 'Emp Code', 'Name', 'Department', 'Designation', 'Status', 'Days in Month', 'Paid Days', 'Present Days', 'Absent Days', 'Half Days'];
    const tail = ['Total Earnings', ...deductionCols, 'Loss of Pay', 'Total Deductions (incl. LOP)', 'Net Pay', 'Bank', 'Account Number', 'IFSC', 'Paid On'];
    ws.addRow([...fixedHead, ...earningCols, ...tail]);

    // Paid days as on the payslip: days in the month less days before joining and absent days.
    const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
    const monthStart = Date.UTC(year, month - 1, 1);
    const paidDays = (p: typeof slips[number]) => {
      const j = p.employee?.joiningDate ? new Date(p.employee.joiningDate) : null;
      const before = j && j.getTime() > monthStart
        ? Math.min(daysInMonth, Math.round((Date.UTC(j.getUTCFullYear(), j.getUTCMonth(), j.getUTCDate()) - monthStart) / 86400000))
        : 0;
      return Math.max(0, daysInMonth - before - (Number(p.absentDays) || 0));
    };
    const sumOf = (p: typeof slips[number], type: string, name: string) =>
      p.items.filter((i) => (type === 'DEDUCTION' ? i.type === 'DEDUCTION' : i.type !== 'DEDUCTION') && i.componentName === name).reduce((t, i) => t + i.amount, 0);
    for (const p of slips) {
      const e = p.employee;
      ws.addRow([
        `${year}/${String(month).padStart(2, '0')}/${p.employeeId}`, e?.employeeCode ?? '', `${e?.firstName ?? ''} ${e?.lastName ?? ''}`.trim(), e?.department?.name ?? '', e?.designation?.name ?? '',
        p.status, daysInMonth, paidDays(p), p.presentDays, p.absentDays, p.halfDays,
        ...earningCols.map((c) => sumOf(p, 'EARNING', c) || null),
        p.totalEarnings,
        ...deductionCols.map((c) => sumOf(p, 'DEDUCTION', c) || null),
        p.lossOfPay || null, Math.round((p.totalDeductions + p.lossOfPay) * 100) / 100, p.netPay,
        e?.bankName ?? '', decryptValue(e?.bankAccountNumber) ?? '', e?.ifscCode ?? '', p.paidOn ?? null,
      ]);
    }

    // Totals row for every money column.
    const firstMoney = fixedHead.length + 1;
    const lastMoney = fixedHead.length + earningCols.length + 1 + deductionCols.length + 3;
    const totals: any[] = ['', '', 'TOTAL'];
    for (let c = 4; c <= lastMoney; c++) {
      totals[c - 1] = c >= firstMoney && slips.length
        ? { formula: `SUM(${ws.getColumn(c).letter}2:${ws.getColumn(c).letter}${slips.length + 1})` }
        : '';
    }
    const totalRow = ws.addRow(totals);
    totalRow.font = { bold: true };

    const header = ws.getRow(1);
    header.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    header.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E3A8A' } };
    header.alignment = { vertical: 'middle', wrapText: true };
    header.height = 32;
    ws.columns.forEach((col, idx) => {
      const c = idx + 1;
      col.width = c === 3 ? 26 : c <= fixedHead.length ? 14 : c > lastMoney ? 18 : 15;
      if (c >= firstMoney && c <= lastMoney) col.numFmt = '#,##0.00';
    });
    ws.getColumn(lastMoney + 4).numFmt = 'dd-mmm-yyyy';
    ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: lastMoney + 4 } };

    const buffer = Buffer.from(await wb.xlsx.writeBuffer());
    return { buffer, filename: `Salary-Register-${monthName}-${year}.xlsx` };
  }

  /**
   * Point 12 (29 Nov 2026): the days behind a draft's loss of pay, for the
   * employee's review — each working day that was not a full paid day, with
   * why. Late days are listed too (no pay cut by themselves).
   */
  async draftDayList(companyId: number, employeeId: number, month: number, year: number) {
    const emp = await this.prisma.employee.findFirst({
      where: { id: employeeId, companyId },
      include: { branch: true, shift: { select: { workingDays: true } }, user: { select: { role: true } } },
    });
    if (!emp) return [];
    const total = new Date(Date.UTC(year, month, 0)).getUTCDate();
    const start = this.payrollDate(year, month, 1);
    const end = this.payrollDate(year, month, total);
    const holidays = await this.payrollHolidayKeys(companyId, start, end);
    const restDay = await this.restDayCheck(emp as any, start, end);
    const atts = await this.prisma.attendance.findMany({ where: { employeeId, date: { gte: start, lte: end } } });
    const byDay = new Map(atts.map(a => [this.payrollDateKey(a.date), a]));
    const leaves = await this.prisma.leaveRequest.findMany({
      where: { employeeId, status: 'APPROVED', deletedAt: null, startDate: { lte: end }, endDate: { gte: start } },
      include: { leaveType: true },
    });
    const exempt = isLopExempt(emp.user?.role);
    const dbl = await this.doubleLopContext(employeeId, start, end);
    const out: { date: string; kind: string; reason: string; lop: number }[] = [];
    for (let d = 1; d <= total; d++) {
      const date = this.payrollDate(year, month, d);
      const key = this.payrollDateKey(date);
      if (this.beforeJoining(emp as any, date) || restDay(date) || holidays.has(key)) continue;
      const att: any = byDay.get(key);
      const st = payableDayStatus(att);
      const paidLeave = this.paidLeaveCredit(key, leaves.filter(l => l.leaveType?.isPaid) as any);
      const unpaid = leaves.find(l => !l.leaveType?.isPaid && key >= this.payrollDateKey(l.startDate) && key <= this.payrollDateKey(l.endDate));
      const credit = Math.min(1, this.attendanceCredit(st ?? undefined) + paidLeave);
      const extra = this.doubleLopExtra(key, this.attendanceCredit(st ?? undefined), credit, dbl);
      const lop = exempt ? 0 : 1 - credit + extra;
      if (credit >= 1) {
        // 1 Dec 2026: late days are not listed — they don't cut pay.
        continue;
      }
      let kind = 'ABSENT', reason = 'No clock-in';
      if (st === 'HALF_DAY') {
        kind = 'HALF_DAY';
        reason = clockOutHalfDayReason(att) || (att?.isEarlyLeave ? 'Left early' : 'Clocked in after the half-day time');
      } else if (att && st === 'ABSENT') reason = 'Marked absent';
      if (unpaid) reason = `Unpaid leave (${unpaid.leaveType?.name || 'leave'})`;
      if (paidLeave > 0) reason += ` · ${paidLeave === 0.5 ? 'half day' : ''} paid leave counted`;
      if (extra) reason += ' · no approved leave: 2 days loss of pay';
      else if (dbl.stuck.has(key) && kind === 'ABSENT' && !att) reason = 'Could not clock in: an earlier session was still open';
      else if (dbl.fieldVisitDays.has(key) && kind === 'ABSENT' && !att) reason = 'Approved field visit, but not attended (no clock-in)';
      out.push({ date: key, kind, reason, lop });
    }
    return out;
  }

  async getMyPayslips(companyId: number, userId: number) {
    const employee = await this.prisma.employee.findFirst({ where: { userId, companyId } });
    if (!employee) throw new NotFoundException('Employee profile not found');

    return this.prisma.payslip.findMany({
      where: {
        employeeId: employee.id,
        companyId,
        status: { in: ['FINALIZED', 'PAID'] }
      },
      include: {
        items: true,
        employee: {
          select: {
            firstName: true,
            lastName: true,
            employeeCode: true,
            joiningDate: true,
            department: { select: { name: true } },
            designation: { select: { name: true } }
          }
        }
      },
      orderBy: [{ year: 'desc' }, { month: 'desc' }]
    });
  }

  /** 5 Dec 2026: a frozen slip cannot be edited by hand (status changes still allowed). */
  private async assertNotFrozen(companyId: number, id: number) {
    const p = await this.prisma.payslip.findFirst({ where: { id, companyId }, select: { frozen: true } });
    if (p?.frozen) throw new BadRequestException('This payslip is frozen. Unfreeze it before editing.');
  }

  /** Freeze / unfreeze chosen payslips. Logged in the audit log. */
  async setFrozen(companyId: number, actorUserId: number, ids: number[], frozen: boolean, note?: string) {
    const slips = await this.prisma.payslip.findMany({ where: { companyId, id: { in: ids } }, select: { id: true, frozen: true, employeeId: true, month: true, year: true } });
    const change = slips.filter((p) => p.frozen !== frozen);
    if (change.length) {
      await this.prisma.payslip.updateMany({
        where: { id: { in: change.map((p) => p.id) } },
        data: frozen ? { frozen: true, frozenAt: new Date(), frozenById: actorUserId, frozenNote: note?.trim() || null } : { frozen: false, frozenAt: null, frozenById: null, frozenNote: null },
      });
      await this.prisma.auditLog.createMany({ data: change.map((p) => ({
        companyId, actorId: actorUserId, action: frozen ? 'PAYSLIP_FROZEN' : 'PAYSLIP_UNFROZEN', entityType: 'Payslip', entityId: String(p.id),
        newValue: { employeeId: p.employeeId, month: p.month, year: p.year, note: frozen ? note?.trim() || null : null } as any,
      })) }).catch(() => null);
    }
    return { changed: change.length, skipped: slips.length - change.length };
  }

  /** Finalize or mark paid only the chosen payslips (bulk bar). */
  async bulkStatus(companyId: number, ids: number[], status: 'FINALIZED' | 'PAID', paidOn?: string | null) {
    const where: any = { companyId, id: { in: ids } };
    if (status === 'FINALIZED') where.status = 'DRAFT';
    else where.status = { not: 'PAID' };
    const r = await this.prisma.payslip.updateMany({ where, data: status === 'PAID' ? { status: 'PAID', paidOn: paidOn ? new Date(paidOn) : new Date() } : { status: 'FINALIZED' } });
    return { changed: r.count, skipped: ids.length - r.count };
  }

  async updatePayslip(companyId: number, id: number, data: { lossOfPay?: number; totalEarnings?: number; totalDeductions?: number; expenseAmount?: number; status?: string; paidOn?: string | null }) {
    if (['lossOfPay', 'totalEarnings', 'totalDeductions', 'expenseAmount'].some((k) => (data as any)[k] !== undefined)) await this.assertNotFrozen(companyId, id);
    const payslip = await this.prisma.payslip.findFirst({ where: { id, companyId } });
    if (!payslip) throw new NotFoundException('Payslip not found');

    const lossOfPay = Math.max(0, data.lossOfPay !== undefined ? Number(data.lossOfPay) : payslip.lossOfPay);
    const totalEarnings = Math.max(0, data.totalEarnings !== undefined ? Number(data.totalEarnings) : payslip.totalEarnings);
    const totalDeductions = Math.max(0, data.totalDeductions !== undefined ? Number(data.totalDeductions) : payslip.totalDeductions);
    const expenseAmount = Math.max(0, data.expenseAmount !== undefined ? Number(data.expenseAmount) : payslip.expenseAmount);

    const netPay = Math.max(0, Math.round((totalEarnings - totalDeductions - lossOfPay + expenseAmount) * 100) / 100);

    // Sync deduction line items if totalDeductions was manually adjusted
    if (data.totalDeductions !== undefined) {
      const deductionItems = await this.prisma.payslipItem.findMany({
        where: { payslipId: id, type: 'DEDUCTION' }
      });
      if (deductionItems.length === 1) {
        await this.prisma.payslipItem.update({
          where: { id: deductionItems[0].id },
          data: { amount: Math.max(0, totalDeductions) }
        });
      } else if (deductionItems.length > 1) {
        const oldSum = deductionItems.reduce((sum, item) => sum + item.amount, 0);
        for (let i = 0; i < deductionItems.length; i++) {
          const item = deductionItems[i];
          const newAmt = oldSum > 0 ? Math.round((item.amount / oldSum) * totalDeductions * 100) / 100 : (i === 0 ? totalDeductions : 0);
          await this.prisma.payslipItem.update({
            where: { id: item.id },
            data: { amount: Math.max(0, newAmt) }
          });
        }
      }
    }

    // Sync earning line items if totalEarnings was manually adjusted
    if (data.totalEarnings !== undefined) {
      const allEarnings = await this.prisma.payslipItem.findMany({
        where: { payslipId: id, type: 'EARNING' }
      });
      // A leave payout is a recorded figure — so many days at so much a day,
      // held in LeaveEncashment — not a share of the month's salary. Spreading
      // an adjustment across it would leave the line disagreeing with the
      // record behind it, so the adjustment lands on the salary lines and the
      // payout is held out of the redistribution at its recorded amount.
      const encashmentTotal = allEarnings
        .filter(item => item.componentName.startsWith(LEAVE_ENCASHMENT_PREFIX))
        .reduce((sum, item) => sum + item.amount, 0);
      const earningItems = allEarnings.filter(item => !item.componentName.startsWith(LEAVE_ENCASHMENT_PREFIX));
      const salaryTarget = Math.max(0, Math.round((totalEarnings - encashmentTotal) * 100) / 100);

      if (earningItems.length > 0) {
        const oldSum = earningItems.reduce((sum, item) => sum + item.amount, 0);
        for (let i = 0; i < earningItems.length; i++) {
          const item = earningItems[i];
          const newAmt = oldSum > 0 ? Math.round((item.amount / oldSum) * salaryTarget * 100) / 100 : (i === 0 ? salaryTarget : 0);
          await this.prisma.payslipItem.update({
            where: { id: item.id },
            data: { amount: Math.max(0, newAmt) }
          });
        }
      }
    }

    const status = data.status || payslip.status;
    const updated = await this.prisma.payslip.update({
      where: { id },
      data: {
        lossOfPay,
        totalEarnings,
        totalDeductions,
        expenseAmount,
        netPay,
        status,
        ...(status === 'PAID' && payslip.status !== 'PAID' && { paidOn: this.paidOnDate(data.paidOn) })
      },
      include: { items: true, employee: true }
    });
    // 30 Nov 2026: paying a slip emails it to the employee.
    if (status === 'PAID' && payslip.status !== 'PAID') this.emailPaidInBackground(companyId, [id]);
    return updated;
  }

  /** Email each newly paid payslip, one by one, without holding up the request. */
  private emailPaidInBackground(companyId: number, ids: number[]) {
    if (!ids.length) return;
    void (async () => {
      for (const id of ids) {
        try { await this.sendOnePayslipEmail(companyId, id); }
        catch (e: any) { console.warn(`[payroll] paid payslip ${id} not emailed: ${e?.message || e}`); }
      }
    })();
  }

  async batchFinalizePayslips(companyId: number, month: number, year: number) {
    return this.prisma.payslip.updateMany({
      where: {
        companyId,
        month: Number(month),
        year: Number(year),
        status: 'DRAFT'
      },
      data: { status: 'FINALIZED' }
    });
  }

  /**
   * The day salary was actually paid (19 Oct 2026), chosen by finance, as
   * midday IST so it reads as that same day everywhere. Not in the future.
   * Without a date, today.
   */
  private paidOnDate(paidOn?: string | null): Date {
    if (!paidOn) return new Date();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(paidOn)) throw new BadRequestException('Payment date must be YYYY-MM-DD');
    const d = new Date(`${paidOn}T12:00:00+05:30`);
    if (isNaN(d.getTime())) throw new BadRequestException('Invalid payment date');
    if (d.getTime() > Date.now() + 12 * 3600 * 1000) throw new BadRequestException('Payment date cannot be in the future');
    return d;
  }

  async markPayslipsPaid(companyId: number, month: number, year: number, paidOn?: string | null) {
    const where = { companyId, month: Number(month), year: Number(year), status: 'FINALIZED' };
    const ids = (await this.prisma.payslip.findMany({ where, select: { id: true } })).map(p => p.id);
    const res = await this.prisma.payslip.updateMany({
      where: { ...where, id: { in: ids } },
      data: { status: 'PAID', paidOn: this.paidOnDate(paidOn) }
    });
    // 30 Nov 2026: paying the month emails everyone their payslip.
    this.emailPaidInBackground(companyId, ids);
    return { ...res, emailing: ids.length };
  }


  // ==================== 4. EXPENSE CLAIMS ====================

  async createExpenseClaim(companyId: number, userId: number, data: { title: string; description?: string; amount: number; category?: string; receiptUrl?: string; purchaseDate?: string; purchasedFrom?: string; projectCode?: string; projectName?: string; projectId?: number }) {
    const employee = await this.prisma.employee.findFirst({ where: { userId, companyId } });
    if (!employee) throw new NotFoundException('Employee not found');

    const amount = Number(data.amount);
    if (!amount || amount <= 0) {
      throw new BadRequestException('Claim amount must be greater than zero');
    }

    const MAX_CLAIM_LIMIT = 100000;
    if (amount > MAX_CLAIM_LIMIT) {
      throw new BadRequestException(`Expense limit exceeded. Maximum claim limit is ₹1,00,000 (${amount.toLocaleString('en-IN')} cannot be claimed).`);
    }

    if (data.purchaseDate) {
      const pDate = new Date(data.purchaseDate);
      const today = new Date();
      if (pDate > today) {
        throw new BadRequestException('Purchase date cannot be in the future');
      }
    }

    const created = await this.prisma.expenseClaim.create({
      data: {
        employeeId: employee.id,
        companyId,
        title: data.title,
        description: data.description,
        amount: amount,
        category: data.category || 'OTHER',
        receiptUrl: data.receiptUrl,
        purchaseDate: data.purchaseDate ? new Date(data.purchaseDate) : null,
        purchasedFrom: data.purchasedFrom || null,
        projectCode: data.projectCode || null,
        projectName: data.projectName || null,
        projectId: data.projectId || null,
        status: 'PENDING'
      }
    });

    const name = `${employee.firstName ?? ''} ${employee.lastName ?? ''}`.trim() || 'An employee';
    await this.notifyExpenseApprovers(companyId, userId, {
      title: 'New expense claim',
      message: `${name} claimed ₹${amount.toLocaleString('en-IN')} for "${data.title}".`,
    });
    return created;
  }

  /**
   * Who may approve, reject and pay expense claims: the finance-side roles, plus
   * anyone a Super Admin has put on the Expense claims list in Settings →
   * Approvals.
   */
  async mayApproveExpenses(companyId: number, userId: number, role?: string | null): Promise<boolean> {
    if (role && EXPENSE_APPROVER_ROLES.includes(role)) return true;
    const employee = await this.prisma.employee.findFirst({ where: { userId, companyId }, select: { id: true } });
    return this.approvals.mayApprove(companyId, APPROVAL_WORKFLOW.EXPENSE_CLAIM, role, employee?.id ?? null);
  }

  /**
   * Tell the people who will decide. The delegates first; finance always; and
   * when neither exists, the company's admins -- a claim must not sit in a
   * queue nobody is watching. Best-effort: a failed alert never undoes a claim.
   */
  private async notifyExpenseApprovers(companyId: number, requesterUserId: number, msg: { title: string; message: string }) {
    try {
      const requester = await this.prisma.employee.findFirst({ where: { userId: requesterUserId, companyId }, select: { id: true } });
      const delegates = await this.approvals.approverEmployeeIds(companyId, APPROVAL_WORKFLOW.EXPENSE_CLAIM);
      const sent =
        (await this.notifications.notifyEmployees(delegates, {
          companyId, ...msg, type: 'ACTION_REQUIRED', linkUrl: '/payroll/expenses', excludeEmployeeId: requester?.id ?? null,
        })) +
        (await this.notifications.notifyApprovers({
          companyId, roles: ['FINANCE'], ...msg, type: 'ACTION_REQUIRED', linkUrl: '/payroll/expenses', excludeUserId: requesterUserId,
        }));
      if (sent === 0) {
        await this.notifications.notifyApprovers({
          companyId, roles: ['SUPERADMIN', 'ADMIN'], ...msg, type: 'ACTION_REQUIRED', linkUrl: '/payroll/expenses', excludeUserId: requesterUserId,
        });
      }
    } catch { /* the claim is saved; the alert is best-effort */ }
  }


  async getMyExpenseClaims(companyId: number, userId: number) {
    const employee = await this.prisma.employee.findFirst({ where: { userId, companyId } });
    if (!employee) throw new NotFoundException('Employee not found');

    return this.prisma.expenseClaim.findMany({
      where: { employeeId: employee.id, companyId },
      include: {
        employee: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            department: { select: { name: true } }
          }
        },
        approvedBy: {
          select: { employee: { select: { firstName: true, lastName: true } } }
        }
      },
      orderBy: { createdAt: 'desc' }
    });
  }

  async getDashboardSummary(companyId: number) {
    const now = new Date();
    const month = now.getMonth() + 1;
    const year = now.getFullYear();

    const [payrollAgg, pendingCount, pendingSum, recentPending] = await Promise.all([
      this.prisma.payslip.aggregate({
        where: { companyId, month, year },
        _sum: { netPay: true, totalEarnings: true, totalDeductions: true },
        _count: true
      }),
      this.prisma.expenseClaim.count({ where: { companyId, status: 'PENDING' } }),
      this.prisma.expenseClaim.aggregate({
        where: { companyId, status: 'PENDING' },
        _sum: { amount: true }
      }),
      this.prisma.expenseClaim.findMany({
        where: { companyId, status: 'PENDING' },
        include: { employee: { select: { id: true, firstName: true, lastName: true } } },
        orderBy: { createdAt: 'desc' },
        take: 5
      })
    ]);

    return {
      payrollSummary: {
        month,
        year,
        payslipCount: payrollAgg._count,
        totalNetPay: payrollAgg._sum.netPay || 0,
        totalEarnings: payrollAgg._sum.totalEarnings || 0,
        totalDeductions: payrollAgg._sum.totalDeductions || 0
      },
      pendingExpenseClaims: {
        count: pendingCount,
        totalAmount: pendingSum._sum.amount || 0,
        recent: recentPending
      }
    };
  }

  async getAllExpenseClaims(companyId: number, userId: number, role?: string | null) {
    // Every claim in the company -- amounts, receipts, who spent what. It was
    // open to any signed-in user; it is the approvers' queue.
    if (!(await this.mayApproveExpenses(companyId, userId, role))) {
      throw new ForbiddenException('You are not on the expense claim approval list');
    }
    return this.prisma.expenseClaim.findMany({
      where: { companyId },
      include: {
        employee: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            // The grid renders a photo when there is one and falls back to an
            // initial. It was always falling back, because neither field was
            // being sent.
            avatarUrl: true,
            user: { select: { status: true } },
            department: { select: { name: true } }
          }
        },
        approvedBy: {
          select: { employee: { select: { firstName: true, lastName: true } } }
        }
      },
      // When the money was spent, not when the row reached NEX. 795 of these
      // arrived in one import, so createdAt orders them all identically and
      // tells you nothing.
      orderBy: [{ purchaseDate: 'desc' }, { createdAt: 'desc' }]
    });
  }

  async updateExpenseClaimStatus(companyId: number, userId: number, id: number, data: { status: string; rejectionReason?: string }, userRole?: string) {
    if (!(await this.mayApproveExpenses(companyId, userId, userRole))) {
      throw new ForbiddenException('You are not on the expense claim approval list. A Super Admin can add you.');
    }

    // Free text in the database, so a typo would otherwise become a status
    // nothing filters on and no screen knows how to colour.
    const STATUSES = ['PENDING', 'APPROVED', 'REJECTED', 'PAID'];
    if (!STATUSES.includes(String(data.status || '').toUpperCase())) {
      throw new BadRequestException(`Status must be one of ${STATUSES.join(', ')}`);
    }

    const claim = await this.prisma.expenseClaim.findFirst({ where: { id, companyId }, include: { employee: true } });
    if (!claim) throw new NotFoundException('Expense claim not found');

    // Where a claim may go from where it is. PAID is the end: money has left,
    // and turning it back to PENDING or REJECTED rewrote that history. An
    // approved claim can still be withdrawn until it is paid.
    const next = String(data.status).toUpperCase();
    const ALLOWED: Record<string, string[]> = {
      PENDING: ['APPROVED', 'REJECTED'],
      REJECTED: ['APPROVED', 'PENDING'],
      APPROVED: ['PAID', 'REJECTED'],
      PAID: [],
    };
    if (!(ALLOWED[claim.status] || []).includes(next)) {
      throw new BadRequestException(
        claim.status === 'PAID'
          ? 'This claim has been paid and can no longer be changed'
          : `A ${claim.status.toLowerCase()} claim cannot be marked ${next.toLowerCase()}`
      );
    }

    // Prevent self-approval: check if the approver is the same person who submitted
    if (claim.employee) {
      const approverEmployee = await this.prisma.employee.findFirst({ where: { userId, companyId } });
      if (approverEmployee && approverEmployee.id === claim.employeeId) {
        throw new BadRequestException('You cannot approve or reject your own expense claim');
      }
    }

    const updated = await this.prisma.expenseClaim.update({
      where: { id },
      data: {
        status: next,
        rejectionReason: data.rejectionReason,
        approvedById: userId
      }
    });

    const amount = `₹${claim.amount.toLocaleString('en-IN')}`;
    const outcome: Record<string, [string, string]> = {
      APPROVED: ['Expense claim approved', `Your claim "${claim.title}" (${amount}) was approved.`],
      REJECTED: ['Expense claim rejected', `Your claim "${claim.title}" (${amount}) was rejected${data.rejectionReason ? `: ${data.rejectionReason}` : '.'}`],
      PAID: ['Expense claim paid', `Your claim "${claim.title}" (${amount}) has been paid.`],
      PENDING: ['Expense claim reopened', `Your claim "${claim.title}" (${amount}) is back under review.`],
    };
    const [title, message] = outcome[next];
    await this.notifications
      .notifyEmployees([claim.employeeId], { companyId, title, message, type: 'INFO', linkUrl: '/payroll/expenses' })
      .catch(() => { /* the decision is saved; the alert is best-effort */ });

    return updated;
  }

  async deleteExpenseClaim(companyId: number, id: number, userId: number, userRole?: string) {
    const claim = await this.prisma.expenseClaim.findFirst({
      where: { id, companyId }
    });
    if (!claim) throw new NotFoundException('Expense claim not found');

    const employee = await this.prisma.employee.findFirst({ where: { userId, companyId } });
    const isOwner = employee && claim.employeeId === employee.id;
    const isPrivileged = userRole === 'SUPERADMIN' || userRole === 'ADMIN' || userRole === 'HR';

    if (!isOwner && !isPrivileged) {
      throw new BadRequestException('You do not have permission to delete this expense claim');
    }

    // Approved and paid claims are money owed or money gone; deleting one
    // erased the only record of it -- and an approved one may already sit on a
    // payslip. Reject an approved claim instead (while it still can be).
    if (claim.status !== 'PENDING' && claim.status !== 'REJECTED') {
      throw new BadRequestException(
        `A ${claim.status.toLowerCase()} expense claim cannot be deleted`
      );
    }

    return this.prisma.expenseClaim.delete({ where: { id } });
  }

  async updateExpenseClaim(
    companyId: number,
    userId: number,
    id: number,
    data: { title?: string; description?: string; amount?: number; category?: string; receiptUrl?: string | null; purchaseDate?: string; purchasedFrom?: string; projectCode?: string; projectName?: string; projectId?: number }
  ) {
    const employee = await this.prisma.employee.findFirst({ where: { userId, companyId } });
    if (!employee) throw new NotFoundException('Employee not found');

    const claim = await this.prisma.expenseClaim.findFirst({ where: { id, companyId } });
    if (!claim) throw new NotFoundException('Expense claim not found');
    if (claim.employeeId !== employee.id) throw new BadRequestException('You do not have permission to edit this expense claim');
    if (claim.status !== 'PENDING') throw new BadRequestException('Only PENDING expense claims can be edited');

    if (data.amount !== undefined) {
      const amount = Number(data.amount);
      if (!amount || amount <= 0) throw new BadRequestException('Claim amount must be greater than zero');
      if (amount > 100000) throw new BadRequestException('Maximum claim limit is ₹1,00,000');
    }

    if (data.purchaseDate) {
      const pDate = new Date(data.purchaseDate);
      if (pDate > new Date()) throw new BadRequestException('Purchase date cannot be in the future');
    }

    return this.prisma.expenseClaim.update({
      where: { id },
      data: {
        ...(data.title !== undefined && { title: data.title }),
        ...(data.description !== undefined && { description: data.description }),
        ...(data.amount !== undefined && { amount: Number(data.amount) }),
        ...(data.category !== undefined && { category: data.category }),
        ...(data.receiptUrl !== undefined && { receiptUrl: data.receiptUrl }),
        ...(data.purchaseDate !== undefined && { purchaseDate: data.purchaseDate ? new Date(data.purchaseDate) : null }),
        ...(data.purchasedFrom !== undefined && { purchasedFrom: data.purchasedFrom }),
        ...(data.projectCode !== undefined && { projectCode: data.projectCode }),
        ...(data.projectName !== undefined && { projectName: data.projectName }),
        ...(data.projectId !== undefined && { projectId: data.projectId }),
      },
    });
  }

  /** One payslip, with everything a detail view or a PDF needs. */
  /**
   * One payslip in full.
   *
   * `onlyEmployeeId` is the caller when they are not a payroll administrator:
   * a payslip is somebody's salary, and without this the id in the URL was the
   * only thing between an employee and every colleague's pay. Null means the
   * caller runs payroll and may read anybody's.
   */
  async getPayslipDetail(companyId: number, id: number, onlyEmployeeId: number | null = null) {
    const payslip = await this.prisma.payslip.findFirst({
      where: {
        id,
        companyId,
        // Draft payroll is internal working data. Employees may only open a
        // slip after payroll has finalised it (or marked it paid), including
        // when they try a detail/PDF URL directly.
        ...(onlyEmployeeId == null
          ? {}
          : { employeeId: onlyEmployeeId, status: { in: ['FINALIZED', 'PAID'] } }),
      },
      include: {
        employee: {
          include: { user: { select: { email: true } }, department: true, designation: true },
        },
        items: { orderBy: { id: 'asc' } },
        encashments: true,
      },
    });
    if (!payslip) throw new NotFoundException('Payslip not found');
    return payslip;
  }

  /**
   * Rewrite a payslip from its components.
   *
   * The existing adjust dialog edits three totals — earnings, deductions, loss
   * of pay — which is enough to change what somebody is paid and not enough to
   * say why. This takes the lines instead, the way the payslip itself is
   * written, and derives the totals from them. A payslip whose parts do not
   * add up to its total is not a document anybody should be handed.
   *
   * An "Unpaid Days Deduction" line is written back to the lossOfPay FIELD
   * rather than stored as an item. NEX has a dedicated concept for it and
   * screens built on it — the employee's payslip card reads that field, and an
   * import that left it at zero had everybody seeing "LOP Penalty: ₹0" beside
   * a payslip that had deducted ₹9,677 for unpaid days. The editor still shows
   * it as a line, because a figure you cannot see is a figure you cannot fix;
   * only its resting place differs.
   */
  async updatePayslipItems(
    companyId: number,
    id: number,
    data: {
      items: { componentName: string; type: string; amount: number }[];
      workingDays?: number;
      presentDays?: number;
    },
  ) {
    const payslip = await this.prisma.payslip.findFirst({ where: { id, companyId } });
    if (!payslip) throw new NotFoundException('Payslip not found');
    if (payslip.frozen) throw new BadRequestException('This payslip is frozen. Unfreeze it before editing.');
    // A PAID payslip is not refused — correcting a genuine error on an issued
    // slip is legitimate — but it is a record the person has already been
    // given, so the edit is noted rather than made silently.
    if (payslip.status === 'PAID') {
      console.warn(`[payroll] editing a PAID payslip (id ${id}, ${payslip.month}/${payslip.year})`);
    }

    const clean = (data.items || [])
      .map((i) => ({
        componentName: String(i.componentName || '').trim(),
        type: i.type === 'DEDUCTION' ? 'DEDUCTION' : 'EARNING',
        amount: Math.round((Number(i.amount) || 0) * 100) / 100,
      }))
      .filter((i) => i.componentName && i.amount > 0);

    const UNPAID = /^unpaid days deduction$/i;
    const lossOfPay = clean
      .filter((i) => i.type === 'DEDUCTION' && UNPAID.test(i.componentName))
      .reduce((t, i) => t + i.amount, 0);
    const lines = clean.filter(
      (i) => !(i.type === 'DEDUCTION' && UNPAID.test(i.componentName)));

    const totalEarnings = lines.filter((i) => i.type === 'EARNING')
      .reduce((t, i) => t + i.amount, 0);
    const totalDeductions = lines.filter((i) => i.type === 'DEDUCTION')
      .reduce((t, i) => t + i.amount, 0);
    const netPay = Math.max(
      0, Math.round((totalEarnings - totalDeductions - lossOfPay) * 100) / 100);

    await this.prisma.payslipItem.deleteMany({ where: { payslipId: id } });
    if (lines.length) {
      await this.prisma.payslipItem.createMany({
        data: lines.map((i) => ({ payslipId: id, ...i })),
      });
    }

    await this.prisma.payslip.update({
      where: { id },
      data: {
        totalEarnings,
        totalDeductions,
        netPay,
        lossOfPay,
        ...(data.workingDays ? { workingDays: Math.round(data.workingDays) } : {}),
        ...(data.presentDays != null ? { presentDays: Number(data.presentDays) } : {}),
      },
    });

    return this.getPayslipDetail(companyId, id);
  }

  /** The PDF for one payslip, as bytes for the caller to stream. */
  async getPayslipPdf(companyId: number, id: number, onlyEmployeeId: number | null = null) {
    const payslip = await this.getPayslipDetail(companyId, id, onlyEmployeeId);
    const { buffer, isPdf } = await this.pdfService.generatePayslipPdf(payslip);
    const name = `${payslip.employee.firstName}-${payslip.month}-${payslip.year}`
      .replace(/[^A-Za-z0-9-]/g, '');
    return { buffer, isPdf, filename: `payslip-${name}.${isPdf ? 'pdf' : 'html'}` };
  }

  /**
   * Send one payslip again.
   *
   * Separate from the batch send because re-sending to one person is the
   * common case -- a wrong address, a deleted mail -- and doing it through the
   * batch would mail the whole company a second time.
   */
  async sendOnePayslipEmail(companyId: number, id: number) {
    const payslip = await this.getPayslipDetail(companyId, id);
    if ((payslip as any).status !== 'PAID') throw new BadRequestException('Only a paid payslip can be emailed.');
    const email = payslip.employee?.user?.email;
    if (!email) throw new BadRequestException('That employee has no email address on file');

    const monthNames = ['January', 'February', 'March', 'April', 'May', 'June',
      'July', 'August', 'September', 'October', 'November', 'December'];
    const empName = payslip.employee.lastName
      ? `${payslip.employee.firstName} ${payslip.employee.lastName}`
      : payslip.employee.firstName;

    const { buffer } = await this.pdfService.generatePayslipPdf(payslip);
    const sent = await this.emailService.sendPayslipEmail(
      email, empName, monthNames[payslip.month - 1], payslip.year, buffer,
    );
    if (!sent) throw new BadRequestException(`Could not send to ${email}`);
    return { sent: true, email };
  }

  async batchSendPayslipEmails(companyId: number, month: number, year: number, actorUserId?: number) {
    // 1 Dec 2026 (list #1): only paid payslips are emailed — never drafts.
    const paidCount = await this.prisma.payslip.count({ where: { companyId, month, year, status: 'PAID' } });
    if (!paidCount) throw new BadRequestException('Mark the payslips as paid before emailing them.');
    const payslips = await this.prisma.payslip.findMany({
      where: { companyId, month, year, status: 'PAID' },
      include: {
        employee: {
          include: {
            user: true,
            department: true,
            designation: true
          }
        },
        items: true
      }
    });

    const monthNames = [
      'January', 'February', 'March', 'April', 'May', 'June',
      'July', 'August', 'September', 'October', 'November', 'December'
    ];
    const monthName = monthNames[month - 1];

    let successCount = 0;
    let failedCount = 0;
    const prog = this.progressStart(companyId, actorUserId, 'EMAIL', month, year, payslips.length);
    try {
    for (const payslip of payslips) {
      const email = payslip.employee?.user?.email;
      const empName = payslip.employee.lastName 
        ? `${payslip.employee.firstName} ${payslip.employee.lastName}` 
        : payslip.employee.firstName;
      if (!email) {
        failedCount++;
        this.progressStep(prog, empName, payslip.employeeId, false, 'No email address');
        continue;
      }

      try {
        const { buffer } = await this.pdfService.generatePayslipPdf(payslip);
        const sent = await this.emailService.sendPayslipEmail(
          email,
          empName,
          monthName,
          year,
          buffer
        );
        if (sent) { successCount++; this.progressStep(prog, empName, payslip.employeeId, true); }
        else { failedCount++; this.progressStep(prog, empName, payslip.employeeId, false, 'Mail server refused it'); }
      } catch (e: any) {
        failedCount++;
        this.progressStep(prog, empName, payslip.employeeId, false, e?.message || 'Could not send');
      }
    }
    } finally {
      this.progressEnd(prog);
    }

    return {
      message: `Batch email processing complete`,
      sentCount: successCount,
      failedCount,
      totalCount: payslips.length
    };
  }

  // ── Salary bank file + payslip bundle (9 Dec 2026, Super Admin) ──────────
  // After a month is frozen: the bank's bulk-payment Excel in the exact format
  // HR already uploads (Salary_Unregistered_*.xlsx), and every frozen payslip
  // of that month as one zip of renamed PDFs.

  /** Payslips of a month with net pay, oldest employee code first. */
  private async frozenPayslipsOf(companyId: number, month: number, year: number, onlyFrozen = true) {
    if (!(month >= 1 && month <= 12) || !(year >= 2000)) throw new BadRequestException('Pick a month and year.');
    const where: any = { companyId, month, year, netPay: { gt: 0 } };
    if (onlyFrozen) where.frozen = true;
    const rows = await this.prisma.payslip.findMany({
      where,
      select: {
        id: true, netPay: true,
        employee: { select: { id: true, firstName: true, lastName: true, employeeCode: true, phone: true, personalEmail: true,
          bankName: true, bankAccountNumber: true, ifscCode: true, user: { select: { email: true } } } },
      },
      orderBy: { employee: { firstName: 'asc' } },
    });
    if (!rows.length) {
      throw new BadRequestException(onlyFrozen
        ? 'No frozen payslips with net pay for this month. Freeze the payslips first.'
        : 'No payslips with net pay for this month. Generate payslips first.');
    }
    return rows;
  }

  /** The bank upload file. People without bank details are listed on a second sheet, not paid. */
  async salaryBankFile(companyId: number, month: number, year: number) {
    const rows = await this.frozenPayslipsOf(companyId, month, year, false);
    const DEBIT_ACC = '629705016115';
    const now = new Date(Date.now() + 330 * 60000); // IST
    const dd = (n: number) => String(n).padStart(2, '0');
    // Salary is paid on the 10th of the month the file is downloaded in.
    const payDate = `10-${dd(now.getUTCMonth() + 1)}-${now.getUTCFullYear()}`;
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Sheet1');
    const head = ['PYMT_PROD_TYPE_CODE', 'PYMT_MODE', 'DEBIT_ACC_NO', 'BNF_NAME', 'BENE_ACC_NO', 'BENE_IFSC', 'AMOUNT', 'CREDIT_NARR', 'PYMT_DATE', 'MOBILE_NUM', 'EMAIL_ID', 'REMARK', 'REF_NO'];
    ws.addRow(head);
    const missing: any[] = [];
    let total = 0;
    for (const r of rows) {
      const e: any = r.employee;
      const acc = String(decryptValue(e.bankAccountNumber) || '').replace(/\s+/g, '');
      const ifsc = String(e.ifscCode || '').trim().toUpperCase();
      const name = `${e.firstName || ''} ${e.lastName || ''}`.trim();
      if (!acc || !ifsc) { missing.push([e.employeeCode || '', name, Number(r.netPay).toFixed(2), !acc && !ifsc ? 'Account number and IFSC' : !acc ? 'Account number' : 'IFSC']); continue; }
      const amount = Math.round(Number(r.netPay) * 100) / 100;
      total += amount;
      // The bank takes letters, digits and spaces only ("Ansh ." was rejected): drop the rest.
      const bnfName = name.replace(/[^A-Za-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
      // As in the shared file: same bank as the debit account (ICICI) is FT, the rest NEFT.
      ws.addRow(['PAB_VENDOR', ifsc.startsWith('ICIC') ? 'FT' : 'NEFT', DEBIT_ACC, bnfName, acc, ifsc, amount.toFixed(2), '', payDate,
        String(e.phone || '').replace(/\D/g, '').slice(-10), e.user?.email || e.personalEmail || '', 'Salary', '']);
    }
    // Every cell is text, as in the bank's file, so account numbers keep leading zeros.
    ws.eachRow((row) => row.eachCell((c) => { c.numFmt = '@'; }));
    // Header as in the bank's own file: Mulish SemiBold 11.
    ws.getRow(1).eachCell((c) => { c.font = { name: 'Mulish SemiBold', size: 11 }; });
    ws.columns.forEach((c, i) => { c.width = [20, 10, 16, 26, 20, 14, 12, 14, 12, 13, 30, 10, 10][i]; });
    if (missing.length) {
      const m = wb.addWorksheet('Missing bank details');
      m.addRow(['Employee code', 'Name', 'Net pay', 'Missing']);
      missing.forEach((x) => m.addRow(x));
      m.columns.forEach((c, i) => { c.width = [14, 28, 12, 26][i]; });
    }
    const buffer = Buffer.from(await wb.xlsx.writeBuffer());
    const stamp = `${dd(now.getUTCDate())}${dd(now.getUTCMonth() + 1)}${now.getUTCFullYear()}${dd(now.getUTCHours())}${dd(now.getUTCMinutes())}${dd(now.getUTCSeconds())}`;
    const mon = new Date(Date.UTC(year, month - 1, 1)).toLocaleString('en-GB', { month: 'short', timeZone: 'UTC' });
    return { buffer, filename: `Salary_${mon}-${year}_${stamp}.xlsx`, paid: rows.length - missing.length, missing: missing.length, total };
  }

  /** Every frozen payslip of the month as PDFs in one zip, named Code_Name_Payslip_Mon-YYYY.pdf. */
  async payslipBundle(companyId: number, month: number, year: number) {
    const rows = await this.frozenPayslipsOf(companyId, month, year);
    const JSZip = require('jszip');
    const zip = new JSZip();
    const mon = new Date(Date.UTC(year, month - 1, 1)).toLocaleString('en-GB', { month: 'short', timeZone: 'UTC' });
    const used = new Set<string>();
    for (const r of rows) {
      const e: any = r.employee;
      const { buffer, isPdf } = await this.pdfService.generatePayslipPdf(await this.getPayslipDetail(companyId, r.id));
      const safe = (s: string) => s.replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '');
      let base = [e.employeeCode && safe(e.employeeCode), safe(`${e.firstName || ''} ${e.lastName || ''}`), 'Payslip', `${mon}-${year}`].filter(Boolean).join('_');
      if (used.has(base)) base += `_${r.id}`;
      used.add(base);
      zip.file(`${base}.${isPdf ? 'pdf' : 'html'}`, buffer);
    }
    const buffer: Buffer = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
    return { buffer, filename: `Payslips_${mon}-${year}.zip` };
  }
}
