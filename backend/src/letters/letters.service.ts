import { Injectable, BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { MailService } from '../mail/mail.service';
import { CONFIG_DEFAULTS } from '../recruitment/offer-letters.service';
import { signIkUrl } from '../upload/imagekit-sign';
import axios from 'axios';
import * as fs from 'fs';

/**
 * Merge tags follow Worksuite's ##NAME## convention, so templates imported from
 * there render unchanged. Each tag maps to a resolver over the employee record.
 */
export const MERGE_TAGS: { tag: string; label: string; group: string }[] = [
  { tag: '##EMPLOYEE_NAME##', label: 'Employee Name', group: 'Employee' },
  { tag: '##EMPLOYEE_ID##', label: 'Employee Code', group: 'Employee' },
  { tag: '##EMPLOYEE_DESIGNATION##', label: 'Designation', group: 'Employee' },
  { tag: '##EMPLOYEE_DEPARTMENT##', label: 'Department', group: 'Employee' },
  { tag: '##EMPLOYEE_ADDRESS##', label: 'Address', group: 'Employee' },
  { tag: '##EMPLOYEE_EMAIL##', label: 'Email', group: 'Employee' },
  { tag: '##EMPLOYEE_MOBILE##', label: 'Mobile', group: 'Employee' },
  { tag: '##EMPLOYEE_JOINING_DATE##', label: 'Joining Date', group: 'Employee' },
  { tag: '##EMPLOYEE_EXIT_DATE##', label: 'Exit Date', group: 'Employee' },
  { tag: '##EMPLOYEE_NOTICE_PERIOD_START_DATE##', label: 'Notice Start', group: 'Employee' },
  { tag: '##EMPLOYEE_NOTICE_PERIOD_END_DATE##', label: 'Notice End', group: 'Employee' },
  { tag: '##PROBATION_END_DATE##', label: 'Probation End Date', group: 'Employee' },
  { tag: '##CONFIRMATION_DATE##', label: 'Confirmation Date', group: 'Employee' },
  // 5 Dec 2026: salary, last working date and pronouns.
  { tag: '##LAST_WORKING_DATE##', label: 'Last Working Date', group: 'Employee' },
  { tag: '##WEEKLY_HOURS##', label: 'Hours per Week', group: 'Employee' },
  { tag: '##EMPLOYEE_CTC##', label: 'Annual CTC', group: 'Salary' },
  { tag: '##EMPLOYEE_MONTHLY_GROSS##', label: 'Monthly Gross', group: 'Salary' },
  { tag: '##HE_SHE##', label: 'he / she', group: 'Pronouns' },
  { tag: '##HE_SHE_CAP##', label: 'He / She', group: 'Pronouns' },
  { tag: '##HIS_HER##', label: 'his / her', group: 'Pronouns' },
  { tag: '##HIS_HER_CAP##', label: 'His / Her', group: 'Pronouns' },
  { tag: '##HIM_HER##', label: 'him / her', group: 'Pronouns' },
  { tag: '##MR_MS##', label: 'Mr. / Ms.', group: 'Pronouns' },
  { tag: '##COMPANY_NAME##', label: 'Company Name', group: 'Company' },
  { tag: '##CONTACT_ADDRESS##', label: 'Company Address', group: 'Company' },
  { tag: '##CURRENT_DATE##', label: "Today's Date", group: 'Company' },
  { tag: '##SIGNATORY##', label: 'Signatory Name', group: 'Signatory' },
  { tag: '##SIGNATORY_DESIGNATION##', label: 'Signatory Designation', group: 'Signatory' },
  { tag: '##SIGNATORY_DEPARTMENT##', label: 'Signatory Department', group: 'Signatory' },
];

function fmtDate(d: Date | null | undefined): string {
  if (!d) return '';
  return new Date(d).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
}

export interface TemplateInput {
  title?: string;
  body?: string;
  description?: string;
  isActive?: boolean;
  displayOrder?: number;
  scope?: string; // EMPLOYEE | CANDIDATE
  autoOnOnboarding?: boolean;
  useForOfferLetter?: boolean;
}

/**
 * In a candidate template the ##EMPLOYEE_*## tags resolve to the applicant's
 * details, since no employee record exists until they are hired. These extra
 * tags are only meaningful there.
 */
export const CANDIDATE_MERGE_TAGS: { tag: string; label: string; group: string }[] = [
  { tag: '##EMPLOYEE_NAME##', label: 'Candidate Name', group: 'Candidate' },
  { tag: '##EMPLOYEE_ADDRESS##', label: 'Candidate Address', group: 'Candidate' },
  { tag: '##EMPLOYEE_EMAIL##', label: 'Candidate Email', group: 'Candidate' },
  { tag: '##EMPLOYEE_MOBILE##', label: 'Candidate Phone', group: 'Candidate' },
  { tag: '##EMPLOYEE_DESIGNATION##', label: 'Job Title', group: 'Candidate' },
  { tag: '##EMPLOYEE_JOINING_DATE##', label: 'Joining Date', group: 'Candidate' },
  { tag: '##OFFERED_CTC##', label: 'Offered CTC', group: 'Offer' },
  { tag: '##ANNUAL_CTC##', label: 'Annual CTC', group: 'Offer' },
  { tag: '##MONTHLY_CTC##', label: 'Monthly CTC', group: 'Offer' },
  { tag: '##SALARY_TABLE##', label: 'Salary Annexure Table', group: 'Offer' },
  { tag: '##REPORTING_TIME##', label: 'Reporting Time', group: 'Offer' },
  { tag: '##COMPANY_NAME##', label: 'Company Name', group: 'Company' },
  { tag: '##CONTACT_ADDRESS##', label: 'Company Address', group: 'Company' },
  { tag: '##CURRENT_DATE##', label: 'Issue Date', group: 'Company' },
];

/** Standard probation letters, created as templates the first time they are needed. */
const PROBATION_LETTERS = {
  CONFIRMATION: {
    title: 'Probation Confirmation Letter',
    description: 'Issued automatically when probation is confirmed.',
    body: `<p>##CURRENT_DATE##</p><p><strong>##EMPLOYEE_NAME##</strong><br>##EMPLOYEE_DESIGNATION##, ##EMPLOYEE_DEPARTMENT##<br>Employee Code: ##EMPLOYEE_ID##</p>
<p><strong>Subject: Confirmation of Employment</strong></p>
<p>Dear ##EMPLOYEE_NAME##,</p>
<p>We are pleased to inform you that, on successful completion of your probation period, your employment with ##COMPANY_NAME## is confirmed with effect from <strong>##CONFIRMATION_DATE##</strong>.</p>
<p>All other terms and conditions of your appointment remain unchanged. From the date of confirmation you are entitled to leave as per company policy, and the notice period applicable to confirmed employees applies.</p>
<p>We appreciate your contribution and look forward to your continued growth with us.</p>
<p>Sincerely,</p><p><strong>##SIGNATORY##</strong><br>##SIGNATORY_DESIGNATION##<br>##COMPANY_NAME##</p>`,
  },
  EXTENSION: {
    title: 'Probation Extension Letter',
    description: 'Issued automatically when probation is extended.',
    body: `<p>##CURRENT_DATE##</p><p><strong>##EMPLOYEE_NAME##</strong><br>##EMPLOYEE_DESIGNATION##, ##EMPLOYEE_DEPARTMENT##<br>Employee Code: ##EMPLOYEE_ID##</p>
<p><strong>Subject: Extension of Probation Period</strong></p>
<p>Dear ##EMPLOYEE_NAME##,</p>
<p>Further to the review of your performance during the probation period, your probation has been extended until <strong>##PROBATION_END_DATE##</strong>.</p>
<p>##EXTENSION_REASON##</p>
<p>During the extended period your performance will be reviewed again. The terms of probation, including leave and notice period, continue to apply.</p>
<p>Sincerely,</p><p><strong>##SIGNATORY##</strong><br>##SIGNATORY_DESIGNATION##<br>##COMPANY_NAME##</p>`,
  },
  SEPARATION: {
    title: 'Probation Non-Confirmation Letter',
    description: 'Issued automatically when probation is not confirmed.',
    body: `<p>##CURRENT_DATE##</p><p><strong>##EMPLOYEE_NAME##</strong><br>##EMPLOYEE_DESIGNATION##, ##EMPLOYEE_DEPARTMENT##<br>Employee Code: ##EMPLOYEE_ID##</p>
<p><strong>Subject: Non-Confirmation of Employment</strong></p>
<p>Dear ##EMPLOYEE_NAME##,</p>
<p>Following the review of your performance during the probation period, we regret to inform you that your employment will not be confirmed.</p>
<p>As per the terms of your appointment, your last working day with ##COMPANY_NAME## will be <strong>##EMPLOYEE_EXIT_DATE##</strong>. Please complete the handover and exit formalities before this date. Your full and final settlement will be processed as per company policy.</p>
<p>We thank you for your efforts and wish you the best for the future.</p>
<p>Sincerely,</p><p><strong>##SIGNATORY##</strong><br>##SIGNATORY_DESIGNATION##<br>##COMPANY_NAME##</p>`,
  },
} as const;

@Injectable()
export class LettersService {
  constructor(private prisma: PrismaService, private mailService: MailService) {}

  getMergeTags(scope?: string) {
    return (scope || '').toUpperCase() === 'CANDIDATE' ? CANDIDATE_MERGE_TAGS : MERGE_TAGS;
  }

  // ── templates ──────────────────────────────────────────────────────────
  findTemplates(companyId: number) {
    return this.prisma.letterTemplate.findMany({
      where: { companyId },
      orderBy: [{ displayOrder: 'asc' }, { title: 'asc' }],
      select: {
        id: true, title: true, description: true, isActive: true,
        scope: true, autoOnOnboarding: true, useForOfferLetter: true,
        displayOrder: true, createdAt: true, updatedAt: true,
        _count: { select: { letters: true } },
      },
    });
  }

  async findTemplate(companyId: number, id: number) {
    const t = await this.prisma.letterTemplate.findFirst({ where: { id, companyId } });
    if (!t) throw new NotFoundException('Template not found');
    return t;
  }

  async createTemplate(companyId: number, data: TemplateInput) {
    if (!data.title?.trim()) throw new BadRequestException('Title is required');
    const clash = await this.prisma.letterTemplate.findFirst({
      where: { companyId, title: data.title.trim() }, select: { id: true },
    });
    if (clash) throw new BadRequestException('A template with that title already exists');
    const created = await this.prisma.letterTemplate.create({
      data: {
        companyId,
        title: data.title.trim(),
        body: data.body ?? '',
        description: data.description ?? null,
        isActive: data.isActive ?? true,
        displayOrder: data.displayOrder ?? 0,
        scope: (data.scope || 'EMPLOYEE').toUpperCase(),
        autoOnOnboarding: data.autoOnOnboarding ?? false,
        useForOfferLetter: data.useForOfferLetter ?? false,
      },
    });
    await this.enforceSingleOfferLetter(companyId, created.id, data.useForOfferLetter);
    return created;
  }

  /** Only one template can drive the offer letter; setting one clears the rest. */
  private async enforceSingleOfferLetter(companyId: number, keepId: number, on?: boolean) {
    if (!on) return;
    await this.prisma.letterTemplate.updateMany({
      where: { companyId, useForOfferLetter: true, id: { not: keepId } },
      data: { useForOfferLetter: false },
    });
  }

  async updateTemplate(companyId: number, id: number, data: TemplateInput) {
    await this.findTemplate(companyId, id);
    if (data.title !== undefined && !data.title.trim()) {
      throw new BadRequestException('Title is required');
    }
    if (data.title) {
      const clash = await this.prisma.letterTemplate.findFirst({
        where: { companyId, title: data.title.trim(), id: { not: id } }, select: { id: true },
      });
      if (clash) throw new BadRequestException('A template with that title already exists');
    }
    const updated = await this.prisma.letterTemplate.update({
      where: { id },
      data: {
        title: data.title?.trim(),
        body: data.body,
        description: data.description,
        isActive: data.isActive,
        displayOrder: data.displayOrder,
        scope: data.scope ? data.scope.toUpperCase() : undefined,
        autoOnOnboarding: data.autoOnOnboarding,
        useForOfferLetter: data.useForOfferLetter,
      },
    });
    await this.enforceSingleOfferLetter(companyId, id, data.useForOfferLetter);
    return updated;
  }

  async deleteTemplate(companyId: number, id: number) {
    await this.findTemplate(companyId, id);
    // Issued letters keep their rendered snapshot; the FK just goes null.
    await this.prisma.letterTemplate.delete({ where: { id } });
    return { success: true };
  }

  // ── rendering ──────────────────────────────────────────────────────────
  private async buildValues(companyId: number, employeeId: number, signatoryEmployeeId?: number) {
    const employee = await this.prisma.employee.findFirst({
      where: { id: employeeId, companyId },
      include: {
        user: { select: { email: true } },
        department: { select: { name: true } },
        designation: { select: { name: true } },
        shift: { select: { startTime: true, endTime: true, totalHours: true, workingDays: true } },
      },
    });
    if (!employee) throw new BadRequestException('Employee not found');

    const company = await this.prisma.company.findUnique({ where: { id: companyId } });

    // Exit and notice dates live on the resignation, not the employee record.
    // Notice runs from when the resignation was filed to the last working day.
    const resignation = await this.prisma.resignation.findFirst({
      where: { employeeId, companyId, status: { not: 'WITHDRAWN' } },
      orderBy: { createdAt: 'desc' },
    });
    const lastDay = resignation?.approvedLastWorkingDay ?? resignation?.intendedLastWorkingDay ?? null;

    let signatory: any = null;
    if (signatoryEmployeeId) {
      signatory = await this.prisma.employee.findFirst({
        where: { id: signatoryEmployeeId, companyId },
        include: { department: { select: { name: true } }, designation: { select: { name: true } } },
      });
    }

    const e: any = employee;
    // Salary from the pay profile in force today; monthly gross falls back to
    // the latest payslip's gross, then CTC / 12.
    const profile = await this.prisma.employeePayProfile.findFirst({
      where: { employeeId, companyId, effectiveFrom: { lte: new Date() } },
      orderBy: [{ effectiveFrom: 'desc' }, { version: 'desc' }],
    });
    const lastSlip = profile?.grossMonthly ? null : await this.prisma.payslip.findFirst({
      where: { employeeId, companyId }, orderBy: [{ year: 'desc' }, { month: 'desc' }], select: { totalEarnings: true },
    });
    const inr = (v?: number | null) => v ? `INR ${Math.round(v).toLocaleString('en-IN')}/-` : '';
    const monthly = profile?.grossMonthly ?? lastSlip?.totalEarnings ?? (profile?.annualCtc ? profile.annualCtc / 12 : null);
    const fnf = await this.prisma.fnfSettlement.findFirst({ where: { employeeId, companyId }, orderBy: { id: 'desc' }, select: { lastWorkingDay: true } });
    const g = String(e.gender || '').trim().toUpperCase();
    const female = g.startsWith('F'), male = g.startsWith('M');
    const pick = (m: string, f: string, n: string) => male ? m : female ? f : n;
    // Hours per week from the shift: daily hours × working days, less
    // personal weekly offs (an alternate-Saturday off counts as half a day).
    const sh = e.shift;
    const toMin = (t?: string | null) => { const m = /^(\d{1,2}):(\d{2})/.exec(t || ''); return m ? +m[1] * 60 + +m[2] : null; };
    let daily = sh?.totalHours ?? null;
    if (daily == null && toMin(sh?.startTime) != null && toMin(sh?.endTime) != null) {
      let diff = toMin(sh.endTime)! - toMin(sh.startTime)!; if (diff <= 0) diff += 1440; daily = diff / 60;
    }
    const dayNames = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
    const shiftDays = sh?.workingDays ? String(sh.workingDays).split(',').map((d: string) => dayNames.indexOf(d.trim())).filter((d: number) => d >= 0) : [0, 1, 2, 3, 4, 5, 6];
    let days = shiftDays.length;
    for (const rule of String(e.weeklyOffs || '').split(',').filter(Boolean)) {
      const [d, cond = 'all'] = rule.split(':'); if (!shiftDays.includes(+d)) continue;
      days -= cond === 'all' ? 1 : 0.5;
    }
    const weekly = daily ? Math.round(daily * Math.max(days, 0)) : null;
    return {
      '##WEEKLY_HOURS##': weekly ? `${weekly} hours per week` : '',
      '##LAST_WORKING_DATE##': fmtDate(fnf?.lastWorkingDay ?? lastDay),
      '##EMPLOYEE_CTC##': profile?.annualCtc ? `${inr(profile.annualCtc)} per annum` : '',
      '##EMPLOYEE_MONTHLY_GROSS##': monthly ? `${inr(monthly)} per month` : '',
      '##HE_SHE##': pick('he', 'she', 'they'),
      '##HE_SHE_CAP##': pick('He', 'She', 'They'),
      '##HIS_HER##': pick('his', 'her', 'their'),
      '##HIS_HER_CAP##': pick('His', 'Her', 'Their'),
      '##HIM_HER##': pick('him', 'her', 'them'),
      '##MR_MS##': pick('Mr.', 'Ms.', ''),
      '##EMPLOYEE_NAME##': [e.firstName, e.lastName].map((x: any) => String(x ?? '').trim()).filter((x: string) => x && x !== '.').join(' '),
      '##EMPLOYEE_ID##': e.employeeCode || '',
      '##EMPLOYEE_DESIGNATION##': e.designation?.name || '',
      '##EMPLOYEE_DEPARTMENT##': e.department?.name || '',
      '##EMPLOYEE_ADDRESS##': e.address || '',
      '##EMPLOYEE_EMAIL##': e.user?.email || '',
      '##EMPLOYEE_MOBILE##': e.phone || '',
      '##EMPLOYEE_JOINING_DATE##': fmtDate(e.joiningDate),
      '##EMPLOYEE_EXIT_DATE##': fmtDate(lastDay),
      '##EMPLOYEE_NOTICE_PERIOD_START_DATE##': fmtDate(resignation?.createdAt),
      '##EMPLOYEE_NOTICE_PERIOD_END_DATE##': fmtDate(lastDay),
      '##PROBATION_END_DATE##': fmtDate(e.probationEndDate),
      '##CONFIRMATION_DATE##': fmtDate(e.probationConfirmedAt),
      '##COMPANY_NAME##': (company as any)?.name || '',
      '##CONTACT_ADDRESS##': (company as any)?.address || '',
      '##CURRENT_DATE##': fmtDate(new Date()),
      '##SIGNATORY##': signatory ? [signatory.firstName, signatory.lastName].filter(Boolean).join(' ') : '',
      '##SIGNATORY_DESIGNATION##': signatory?.designation?.name || '',
      '##SIGNATORY_DEPARTMENT##': signatory?.department?.name || '',
    } as Record<string, string>;
  }

  /** Labels for the "not set" placeholders and the fill-in fields (5 Dec 2026). */
  private tagLabel(tag: string): string {
    return MERGE_TAGS.find((t) => t.tag === tag)?.label
      ?? tag.replace(/#/g, '').toLowerCase().replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());
  }

  /** Overrides typed on the Generate screen win over the record, for this letter only. */
  private applyOverrides(values: Record<string, string>, overrides?: Record<string, string>) {
    const out = { ...values };
    for (const [k, v] of Object.entries(overrides || {})) {
      if (/^##[A-Z_]+##$/.test(k) && typeof v === 'string') out[k] = v.trim();
    }
    return out;
  }

  /** Every tag a template uses, with its value, so the Generate screen can edit them. */
  private fieldsFor(body: string, values: Record<string, string>) {
    const used = [...new Set((body || '').match(/##[A-Z_]+##/g) || [])];
    return used.map((tag) => ({
      tag,
      label: this.tagLabel(tag),
      value: values[tag] ?? '',
      missing: !(values[tag] ?? '').trim(),
      type: /DATE/.test(tag) ? 'date' : 'text',
    }));
  }

  private render(body: string, values: Record<string, string>, markMissing = false): string {
    // Replace the longest tags first so ##EMPLOYEE_NOTICE_PERIOD_START_DATE##
    // isn't clipped by a shorter tag that shares its prefix.
    const tags = Object.keys(values).sort((a, b) => b.length - a.length);
    // 5 Dec 2026: imported templates glue every word with &nbsp;, which made
    // whole paragraphs one unbreakable word. Plain spaces wrap normally.
    let out = (body || '').replace(/&nbsp;|\u00a0/g, ' ');
    for (const t of tags) {
      const v = values[t] ?? '';
      out = out.split(t).join(!v.trim() && markMissing
        ? `<span class="tag-missing" data-tag="${t}">[${this.tagLabel(t)} not set]</span>` : v);
    }
    // Tags with no value source at all still show as missing in a preview.
    if (markMissing) out = out.replace(/##[A-Z_]+##/g, (t) => `<span class="tag-missing" data-tag="${t}">[${this.tagLabel(t)} not set]</span>`);
    return out;
  }

  /** Render a template against an employee without saving anything. */
  async preview(companyId: number, data: { templateId: number; employeeId: number; signatoryEmployeeId?: number; overrides?: Record<string, string> }) {
    const template = await this.findTemplate(companyId, data.templateId);
    const values = this.applyOverrides(await this.buildValues(companyId, data.employeeId, data.signatoryEmployeeId), data.overrides);
    const fields = this.fieldsFor(template.body, values);
    return {
      title: template.title,
      body: this.render(template.body, values, true),
      fields,
      missing: fields.filter((f) => f.missing).map((f) => f.label),
    };
  }

  // ── issued letters ─────────────────────────────────────────────────────
  /**
   * Every letter this company has issued, from both sources:
   *
   *  - GeneratedLetter — letters rendered from a template for an employee.
   *  - OfferLetter     — the recruitment e-signature flow, which is keyed to a
   *                      job application rather than an employee, so it lives in
   *                      its own table. Those never appeared here before, which
   *                      made a signed offer look missing.
   *
   * Rows are normalised into one shape and merged newest-first. Offer rows carry
   * `source: 'OFFER'` plus their signature state so the UI can badge them and
   * link to the countersigned PDF.
   */
  async findLetters(companyId: number, employeeId?: number) {
    const generated = await this.prisma.generatedLetter.findMany({
      where: { companyId, ...(employeeId ? { employeeId } : {}) },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true, title: true, pdfUrl: true, createdAt: true,
        employee: {
          select: {
            id: true, firstName: true, lastName: true, employeeCode: true, avatarUrl: true, phone: true,
            user: { select: { email: true } },
            department: { select: { name: true } },
            designation: { select: { name: true } },
          },
        },
        template: { select: { id: true, title: true } },
      },
    });

    const sends = await this.sendHistory(companyId, generated.map((g) => g.id));
    const rows: any[] = generated.map(g => ({
      ...g,
      source: 'TEMPLATE',
      sends: sends.get(g.id) || [],
      employee: {
        id: g.employee?.id ?? null,
        firstName: g.employee?.firstName,
        lastName: g.employee?.lastName,
        employeeCode: g.employee?.employeeCode,
        avatarUrl: g.employee?.avatarUrl,
        email: g.employee?.user?.email ?? null,
        phone: g.employee?.phone ?? null,
        designation: g.employee?.designation?.name ?? null,
        department: g.employee?.department?.name ?? null,
      },
      candidateEmail: g.employee?.user?.email ?? null,
      candidatePhone: g.employee?.phone ?? null,
    }));

    // An offer belongs to a candidate, so it can't be filtered by employee id.
    if (!employeeId) {
      const offers = await this.prisma.offerLetter.findMany({
        where: { companyId },
        orderBy: { issuedAt: 'desc' },
        select: {
          id: true, status: true, pdfUrl: true, countersignedPdfUrl: true,
          issuedAt: true, createdAt: true, respondedAt: true,
          signatureName: true, signatureType: true, signatureIp: true, viewedAt: true,
          application: {
            select: {
              id: true, fullName: true, email: true, phone: true,
              job: { select: { title: true } },
            },
          },
        },
      });

      for (const o of offers) {
        // Skip historical records imported from Worksuite. This system only ever
        // sets ACCEPTED through the signing flow, which always writes signature
        // data — so ACCEPTED with no signature and no response can only have come
        // from an import. Listing those as "Awaiting signature" is wrong twice
        // over: nobody is waiting, and nobody ever signed here.
        const neverSignedHere = !o.signatureName && !o.respondedAt;
        if (o.status === 'ACCEPTED' && neverSignedHere) continue;

        const [firstName, ...rest] = (o.application?.fullName || 'Candidate').split(' ');
        rows.push({
          id: o.id,
          source: 'OFFER',
          title: 'Offer Letter',
          // Candidates have no employee record until they are hired.
          employee: {
            id: null,
            firstName,
            lastName: rest.join(' '),
            employeeCode: null,
            avatarUrl: null,
            email: o.application?.email ?? null,
            phone: o.application?.phone ?? null,
            designation: o.application?.job?.title ?? null,
            department: null,
          },
          applicationId: o.application?.id ?? null,
          candidateEmail: o.application?.email ?? null,
          candidatePhone: o.application?.phone ?? null,
          jobTitle: o.application?.job?.title ?? null,
          template: { id: null, title: 'Offer Letter (Recruitment)' },
          pdfUrl: o.countersignedPdfUrl || o.pdfUrl,
          createdAt: o.issuedAt ?? o.createdAt,
          offerStatus: o.status,
          // Only a real e-signature counts as signed here. Rows imported from
          // Worksuite carry status ACCEPTED without one, and must not be
          // presented as though someone signed in this system.
          isSigned: !!o.signatureName,
          signatureName: o.signatureName,
          signatureType: o.signatureType,
          signatureIp: o.signatureIp,
          signedAt: o.respondedAt,
          viewedAt: o.viewedAt,
        });
      }
    }

    rows.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
    return rows;
  }

  /**
   * One issued letter. `source` says which table the id belongs to, since the
   * two share an id space. An offer letter has no stored HTML body — it exists
   * only as a PDF — so the caller gets the PDF url and signature detail instead.
   */
  async findLetter(companyId: number, id: number, source?: string) {
    if ((source || '').toUpperCase() === 'OFFER') {
      const o = await this.prisma.offerLetter.findFirst({
        where: { id, companyId },
        include: {
          application: {
            select: { id: true, fullName: true, email: true, phone: true, offeredSalary: true,
                      joiningDate: true, job: { select: { title: true } } },
          },
        },
      });
      if (!o) throw new NotFoundException('Offer letter not found');
      const [firstName, ...rest] = (o.application?.fullName || 'Candidate').split(' ');
      return {
        id: o.id,
        source: 'OFFER',
        title: 'Offer Letter',
        body: null,
        pdfUrl: o.countersignedPdfUrl || o.pdfUrl,
        signedPdfUrl: o.countersignedPdfUrl,
        createdAt: o.issuedAt ?? o.createdAt,
        employee: {
          id: null,
          firstName,
          lastName: rest.join(' '),
          employeeCode: null,
          avatarUrl: null,
          email: o.application?.email ?? null,
          phone: o.application?.phone ?? null,
          designation: o.application?.job?.title ?? null,
          department: null,
        },
        template: { id: null, title: 'Offer Letter (Recruitment)' },
        applicationId: o.application?.id ?? null,
        candidateEmail: o.application?.email ?? null,
        candidatePhone: o.application?.phone ?? null,
        jobTitle: o.application?.job?.title ?? null,
        offeredSalary: o.application?.offeredSalary ?? null,
        joiningDate: o.application?.joiningDate ?? null,
        offerStatus: o.status,
        isSigned: !!o.signatureName,
        signatureName: o.signatureName,
        signatureType: o.signatureType,
        signatureIp: o.signatureIp,
        signatureImage: o.signatureImage,
        signedAt: o.respondedAt,
        viewedAt: o.viewedAt,
      };
    }

    const l = await this.prisma.generatedLetter.findFirst({
      where: { id, companyId },
      include: {
        employee: {
          select: {
            id: true, firstName: true, lastName: true, employeeCode: true, avatarUrl: true, phone: true,
            user: { select: { email: true } },
            department: { select: { name: true } },
            designation: { select: { name: true } },
          },
        },
        template: { select: { id: true, title: true } },
      },
    });
    if (!l) throw new NotFoundException('Letter not found');
    return {
      ...l,
      source: 'TEMPLATE',
      employee: {
        id: l.employee?.id ?? null,
        firstName: l.employee?.firstName,
        lastName: l.employee?.lastName,
        employeeCode: l.employee?.employeeCode,
        avatarUrl: l.employee?.avatarUrl,
        email: l.employee?.user?.email ?? null,
        phone: l.employee?.phone ?? null,
        designation: l.employee?.designation?.name ?? null,
        department: l.employee?.department?.name ?? null,
      },
      candidateEmail: l.employee?.user?.email ?? null,
      candidatePhone: l.employee?.phone ?? null,
    };
  }

  /** Render and store a letter. The stored body is a snapshot, not a live view. */
  async generate(companyId: number, issuedById: number | undefined, data: {
    templateId: number; employeeId: number; signatoryEmployeeId?: number;
    title?: string; body?: string;
    marginTop?: number; marginBottom?: number; marginLeft?: number; marginRight?: number;
    overrides?: Record<string, string>; finalBody?: string;
  }) {
    const template = await this.findTemplate(companyId, data.templateId);
    const values = this.applyOverrides(await this.buildValues(companyId, data.employeeId, data.signatoryEmployeeId), data.overrides);
    // 5 Dec 2026: text edited on the Generate screen is saved exactly as shown
    // (minus any "not set" markers); otherwise the template is rendered.
    const body = data.finalBody?.trim()
      ? data.finalBody.replace(/<span class="tag-missing"[^>]*>[^<]*<\/span>/g, '')
      : this.render(data.body ?? template.body, values);

    return this.prisma.generatedLetter.create({
      data: {
        companyId,
        employeeId: data.employeeId,
        templateId: template.id,
        title: (data.title || template.title).trim(),
        body,
        issuedById: issuedById ?? null,
        marginTop: data.marginTop ?? 20,
        marginBottom: data.marginBottom ?? 20,
        marginLeft: data.marginLeft ?? 20,
        marginRight: data.marginRight ?? 20,
      },
    });
  }

  /**
   * Issue every template flagged for onboarding to a newly created employee.
   *
   * Called after a candidate is converted, which is the first point at which an
   * Employee row exists for the merge tags to resolve against. Failures are
   * swallowed per template: a letter that cannot render must never roll back
   * or block the hire itself.
   */
  /**
   * Issue the letter for a probation decision (4 Nov 2026). Uses the company's
   * template of that title (editable in Settings → Letter Templates); the
   * first time, a standard template is created so the letter always goes out.
   */
  async issueProbationLetter(companyId: number, employeeId: number, kind: 'CONFIRMATION' | 'EXTENSION' | 'SEPARATION', issuedById?: number, extra?: Record<string, string>) {
    const std = PROBATION_LETTERS[kind];
    let template = await this.prisma.letterTemplate.findFirst({ where: { companyId, title: std.title } });
    if (!template) {
      template = await this.prisma.letterTemplate.create({
        data: { companyId, title: std.title, body: std.body, description: std.description, isActive: true, autoOnOnboarding: false },
      });
    }
    if (!template.isActive) return null; // HR switched this letter off
    const signer = issuedById
      ? await this.prisma.employee.findFirst({ where: { userId: issuedById, companyId }, select: { id: true } })
      : null;
    const values = { ...(await this.buildValues(companyId, employeeId, signer?.id)), ...(extra || {}) };
    return this.prisma.generatedLetter.create({
      data: { companyId, employeeId, templateId: template.id, title: template.title, body: this.render(template.body, values), issuedById: issuedById ?? null },
    });
  }

  async generateOnboardingLetters(companyId: number, employeeId: number, issuedById?: number) {
    const templates = await this.prisma.letterTemplate.findMany({
      where: { companyId, isActive: true, autoOnOnboarding: true },
      orderBy: [{ displayOrder: 'asc' }, { title: 'asc' }],
    });
    if (!templates.length) return { issued: 0, titles: [] as string[] };

    // The signatory is whoever ran the onboarding; issuedById is a User id, so
    // resolve it to their employee record for the ##SIGNATORY_*## tags.
    const signer = issuedById
      ? await this.prisma.employee.findFirst({
          where: { userId: issuedById, companyId }, select: { id: true },
        })
      : null;
    const values = await this.buildValues(companyId, employeeId, signer?.id);
    const titles: string[] = [];
    for (const t of templates) {
      try {
        await this.prisma.generatedLetter.create({
          data: {
            companyId, employeeId, templateId: t.id,
            title: t.title,
            body: this.render(t.body, values),
            issuedById: issuedById ?? null,
          },
        });
        titles.push(t.title);
      } catch {
        // Skip this template; the rest of onboarding continues.
      }
    }
    return { issued: titles.length, titles };
  }

  // ── sending by email (5 Dec 2026) ───────────────────────────────────────
  /** Who a letter went to and when: from the audit log, plus exit letters sent from offboarding. */
  async sendHistory(companyId: number, ids: number[]) {
    const out = new Map<number, { at: Date; to: string; cc?: string[]; by?: number | null; status?: 'SENT' | 'FAILED'; error?: string }[]>();
    if (!ids.length) return out;
    const logs = await this.prisma.auditLog.findMany({
      where: { companyId, action: 'LETTER_EMAILED', entityType: 'GeneratedLetter', entityId: { in: ids.map(String) } },
      orderBy: { createdAt: 'desc' },
    });
    for (const l of logs) {
      const v: any = l.newValue || {};
      const k = Number(l.entityId);
      out.set(k, [...(out.get(k) || []), { at: l.createdAt, to: v.to, cc: v.cc, by: l.actorId, status: v.status === 'FAILED' ? 'FAILED' : 'SENT', error: v.error }]);
    }
    const exits = await this.prisma.resignation.findMany({
      where: { companyId, exitLetterId: { in: ids }, exitLetterSentAt: { not: null } },
      select: { exitLetterId: true, exitLetterSentAt: true, exitLetterTo: true },
    });
    for (const r of exits) {
      const k = r.exitLetterId!;
      out.set(k, [...(out.get(k) || []), { at: r.exitLetterSentAt!, to: r.exitLetterTo || '', status: 'SENT' }]);
    }
    return out;
  }

  /** Addresses offered on the Send screen. */
  async sendOptions(companyId: number, id: number) {
    const letter = await this.prisma.generatedLetter.findFirst({
      where: { id, companyId },
      select: { id: true, title: true, employee: { select: { firstName: true, lastName: true, personalEmail: true, user: { select: { email: true } } } } },
    });
    if (!letter) throw new NotFoundException('Letter not found');
    const history = (await this.sendHistory(companyId, [id])).get(id) || [];
    return {
      title: letter.title,
      personalEmail: letter.employee?.personalEmail || null,
      workEmail: letter.employee?.user?.email || null,
      history,
    };
  }

  async imageDataUri(url?: string | null) {
    if (!url) return null;
    if (url.startsWith('data:')) return url;
    try {
      const res = await axios.get(signIkUrl(url), { responseType: 'arraybuffer', timeout: 8000 });
      return `data:${res.headers['content-type'] || 'image/png'};base64,${Buffer.from(res.data).toString('base64')}`;
    } catch { return null; }
  }

  private async letterPdf(html: string, header?: string, footer?: string): Promise<{ buffer: Buffer; isPdf: boolean }> {
    try {
      const puppeteer = require('puppeteer');
      const systemChrome = [process.env.PUPPETEER_EXECUTABLE_PATH, '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium-browser', '/usr/bin/chromium'].find((x) => x && fs.existsSync(x));
      const launch = (executablePath?: string) => puppeteer.launch({ headless: true, executablePath, args: ['--no-sandbox', '--disable-setuid-sandbox'] });
      const browser = await launch().catch((err: any) => (systemChrome ? launch(systemChrome) : Promise.reject(err)));
      const page = await browser.newPage();
      await page.setContent(html, { waitUntil: 'networkidle0' });
      const pdf = await page.pdf({ format: 'A4', printBackground: true, displayHeaderFooter: !!(header || footer), headerTemplate: header || '<span></span>', footerTemplate: footer || '<span></span>', margin: { top: '26mm', right: '12mm', bottom: '26mm', left: '12mm' } });
      await browser.close();
      return { buffer: Buffer.from(pdf), isPdf: true };
    } catch {
      return { buffer: Buffer.from(html, 'utf-8'), isPdf: false };
    }
  }

  /**
   * 5 Dec 2026: the official look — company logo letterhead, company details,
   * stamp above the signatory block, A4 portrait. Used for download and email.
   */
  async officialPdf(companyId: number, body: string, title: string, opts: { noStamp?: boolean } = {}) {
    const { html, header, footer } = await this.officialHtml(companyId, body, title, opts);
    return this.letterPdf(html, header, footer);
  }

  /** The letterhead page as HTML (header, body, footer), shared by the PDF and the live preview (21 Dec 2026). */
  async officialHtml(companyId: number, body: string, title: string, opts: { noStamp?: boolean } = {}) {
    const company: any = await this.prisma.company.findUnique({ where: { id: companyId } });
    const settings: any = await this.prisma.systemSetting.findUnique({ where: { companyId } }).catch(() => null);
    // Same letterhead and footer as offer letters (company settings → offer letter config).
    const cfg: any = { ...CONFIG_DEFAULTS, ...((settings?.offerLetterConfig as any) || {}) };
    // Stamp: the CEO stamp, else the company stamp used on quotations.
    const [logo, stamp] = await Promise.all([
      this.imageDataUri(company?.logoUrl),
      opts.noStamp ? Promise.resolve(null) : this.imageDataUri(settings?.ceoStampUrl || settings?.quotationSignatureUrl),
    ]);
    let content = String(body || '').replace(/&nbsp;|\u00a0/g, ' ').replace(/(<p>(\s|<br\s*\/?>)*<\/p>\s*)+/g, '<p style="margin:0;line-height:0.8"><br></p>');
    const stampHtml = stamp ? `<div class="stamp"><img src="${stamp}"></div>` : '';
    // Sign-off (Regards → name → company) stays together on one page, stamp under the company line.
    const m = /<p[^>]*>\s*(?:<[^>]+>\s*)*(?:Regards|Sincerely|Yours (?:sincerely|faithfully)|Thanks? (?:&amp; |and )?Regards)[^<]*/i.exec(content);
    if (m) content = content.slice(0, m.index) + `<div class="sign-block">${content.slice(m.index).replace(/(<p>(\s|<br\s*\/?>)*<\/p>\s*)+$/, '')}${stampHtml}</div>`;
    else content += `<div class="sign-block">${stampHtml}</div>`;
    const watermark = logo ? `<div class="wm"><img src="${logo}"></div>` : '';
    const esc = (x: any) => String(x ?? '').replace(/[<>&]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' } as any)[c]);
    const header = `<div style="width:100%;font-family:Arial,sans-serif;padding:0 12mm;box-sizing:border-box;">
      <div style="display:flex;align-items:center;justify-content:space-between;padding-bottom:7px;border-bottom:2px solid #1f3a8a;">
        <div>${logo ? `<img src="${logo}" style="height:40px;object-fit:contain;" />` : `<span style="font-size:15px;font-weight:700;color:#0f172a;">${esc(company?.name)}</span>`}</div>
        <div style="font-size:8px;color:#9ca3af;text-align:right;letter-spacing:0.04em;">${esc(cfg.tagline)}</div>
      </div></div>`;
    const line1 = [cfg.legalEntityName || company?.name, cfg.cin ? `CIN No. ${cfg.cin}` : ''].filter(Boolean).map(esc).join('&nbsp;&nbsp;|&nbsp;&nbsp;');
    const line2 = [cfg.contactPhone, cfg.website, cfg.contactEmail || company?.email].filter(Boolean).map(esc).join('&nbsp;&nbsp;|&nbsp;&nbsp;');
    const footer = `<div style="width:100%;font-family:Arial,sans-serif;padding:0 12mm;box-sizing:border-box;font-size:7.5px;color:#475569;">
      <div style="border-top:1px solid #cbd5e1;padding-top:5px;text-align:center;">
        <div style="font-weight:700;">${line1}</div><div style="margin-top:2px;">${line2}</div>
        <div style="margin-top:2px;color:#94a3b8;">${esc(cfg.officeAddress || company?.address)}</div>
        <div style="margin-top:3px;color:#94a3b8;">Page <span class="pageNumber"></span> of <span class="totalPages"></span></div>
      </div></div>`;
    const html = `<!doctype html><html><head><meta charset="utf-8"><title>${esc(title)}</title><style>
      body{margin:0;font-family:Georgia,'Times New Roman',serif;font-size:11pt;line-height:1.45;color:#1a1a1a}
      .page{padding:0 8mm}
      .ql-align-center{text-align:center}.ql-align-right{text-align:right}.ql-align-justify{text-align:justify}
      p{margin:0 0 6px}
      .stamp{margin:4px 0 0}.stamp img{max-height:90px;max-width:170px}
      .sign-block{break-inside:avoid;page-break-inside:avoid}
      .wm{position:fixed;top:0;left:0;right:0;bottom:0;display:flex;align-items:center;justify-content:center;z-index:-1;pointer-events:none}
      .wm img{width:62%;opacity:0.06;transform:rotate(-28deg)}
    </style></head><body>${watermark}<div class="page">${content}</div></body></html>`;
    return { html, header, footer };
  }

  /** The official PDF for download (5 Dec 2026). */
  async letterPdfFile(companyId: number, id: number) {
    const letter = await this.prisma.generatedLetter.findFirst({ where: { id, companyId }, include: { employee: { select: { firstName: true, lastName: true } } } });
    if (!letter) throw new NotFoundException('Letter not found');
    const { buffer, isPdf } = await this.officialPdf(companyId, letter.body || '', letter.title);
    const who = `${letter.employee?.firstName ?? ''} ${letter.employee?.lastName ?? ''}`.replace(/\s+\.?\s*$/, '').trim();
    return { buffer, isPdf, fileName: `${letter.title.replace(/[^\w]+/g, '-')}-${who.replace(/\s+/g, '-')}.${isPdf ? 'pdf' : 'html'}` };
  }

  /** Email a generated letter as a PDF on letterhead. Sending again = resend. */
  async sendLetter(companyId: number, actorUserId: number, id: number, body: { to?: string; cc?: string[]; force?: boolean }) {
    const isEmail = (x: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(x);
    const to = String(body?.to || '').trim();
    if (!isEmail(to)) throw new BadRequestException('Add a valid email address.');
    const cc = (Array.isArray(body?.cc) ? body.cc : []).map((x) => String(x).trim()).filter(Boolean);
    if (cc.some((x) => !isEmail(x))) throw new BadRequestException('One of the CC addresses is not valid.');
    const letter = await this.prisma.generatedLetter.findFirst({
      where: { id, companyId },
      include: { employee: { select: { firstName: true, lastName: true, employeeCode: true } } },
    });
    if (!letter) throw new NotFoundException('Letter not found');
    const { buffer, isPdf } = await this.officialPdf(companyId, letter.body || '', letter.title);
    const company = await this.prisma.company.findUnique({ where: { id: companyId }, select: { name: true } });
    const empName = `${letter.employee?.firstName ?? ''} ${letter.employee?.lastName ?? ''}`.replace(/\s+\.?\s*$/, '').trim();
    const before = (await this.sendHistory(companyId, [id])).get(id) || [];
    // Point 6 (9 Dec 2026): a letter already sent needs an explicit resend.
    const lastOk = before.find((h) => h.status !== 'FAILED');
    if (lastOk && !body?.force) {
      throw new ConflictException(`This letter was already sent to ${lastOk.to} on ${new Date(lastOk.at).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })}.`);
    }
    try {
      await this.mailService.sendHrLetterEmail({
        to, cc, employeeName: empName || 'Sir/Madam', companyName: company?.name || 'CES Tech', title: letter.title,
        pdf: buffer, fileName: `${letter.title.replace(/[^\w]+/g, '-')}-${empName.replace(/\s+/g, '-')}.${isPdf ? 'pdf' : 'html'}`, isPdf,
      });
    } catch (err: any) {
      // Point 6: a failed attempt is history too, so it shows as Failed.
      await this.prisma.auditLog.create({ data: {
        companyId, actorId: actorUserId, action: 'LETTER_EMAILED', entityType: 'GeneratedLetter', entityId: String(id),
        newValue: { to, cc, title: letter.title, status: 'FAILED', error: String(err?.message || 'Mail server error').slice(0, 300) } as any,
      } }).catch(() => undefined);
      throw new BadRequestException('The email could not be sent. It is marked Failed; try Resend.');
    }
    await this.prisma.auditLog.create({ data: {
      companyId, actorId: actorUserId, action: 'LETTER_EMAILED', entityType: 'GeneratedLetter', entityId: String(id),
      newValue: { to, cc, title: letter.title, resend: !!lastOk, asPdf: isPdf, status: 'SENT' } as any,
    } });
    return { ok: true, history: (await this.sendHistory(companyId, [id])).get(id) || [] };
  }

  async deleteLetter(companyId: number, id: number, source?: string) {
    // Offer letters are recruitment records with a signature trail; they are
    // managed from the candidate, not deleted from the letters list.
    if ((source || '').toUpperCase() === 'OFFER') {
      throw new BadRequestException('Offer letters are managed from the candidate record and cannot be deleted here');
    }
    await this.findLetter(companyId, id);
    // 5 Dec 2026: a letter that has been emailed is a record — nobody deletes it.
    if (((await this.sendHistory(companyId, [id])).get(id) || []).some((h) => h.status !== 'FAILED')) {
      throw new BadRequestException('This letter has been sent by email and can no longer be deleted.');
    }
    await this.prisma.generatedLetter.delete({ where: { id } });
    return { success: true };
  }
}
