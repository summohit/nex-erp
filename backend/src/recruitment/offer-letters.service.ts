import { signIkUrl } from '../upload/imagekit-sign';
import { NotificationsService } from "../notifications/notifications.service";
import { MailService } from "../mail/mail.service";
import { EmployeesService } from '../employees/employees.service';

import { Injectable, NotFoundException, BadRequestException, Logger, ServiceUnavailableException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import axios from 'axios';
import FormData from 'form-data';
import PizZip from 'pizzip';
import Docxtemplater from 'docxtemplater';
import * as mammoth from 'mammoth';

/**
 * Company legal identity, statutory policy constants and salary-structure ratios.
 * Persisted as JSON on SystemSetting.offerLetterConfig. Every value has a sensible
 * default so an offer letter renders even before a company configures anything.
 */
export interface OfferLetterConfig {
  // Legal identity / letterhead
  legalEntityName?: string;   // e.g. "N-Expert Solutions Private Limited"
  cin?: string;
  officeAddress?: string;     // reporting location, also used in the footer
  contactPhone?: string;
  contactEmail?: string;
  website?: string;
  tagline?: string;

  // Policy constants
  /** Share of CTC paid as performance-linked variable pay, e.g. 20 for 80/20. */
  variablePayPercent?: number;
  signatoryEmployeeId?: number;   // offer letter signer, picked at generation
  reportingTime?: string;     // e.g. "9:30 AM"
  probationMonths?: number;
  probationNoticeMonths?: number;   // notice required while still on probation
  noticePeriodMonths?: number;
  terminationNoticeMonths?: number;
  bondMonths?: number;
  liquidatedDamages?: number;
  casualLeaveDays?: number;
  sickLeaveDays?: number;
  workingHoursText?: string;
  monthlyWorkHours?: number;
  healthCoverAmount?: number;
  healthCoverAmountAlt?: number;    // upper band, letter reads "X or Y"
  // Cost-recovery ladder on early resignation
  costRecoveryFullMonths?: number;  // resign before this -> reimburse 100%
  costRecoveryHalfMonths?: number;  // resign before this -> reimburse partial
  costRecoveryHalfPercent?: number; // the partial rate
  trainingBondMonths?: number;      // separate service agreement for paid training

  // Salary structure
  basicPercentOfCtc?: number; // 50 => Basic is 50% of CTC
  hraPercentOfBasic?: number; // 40 => HRA is 40% of Basic
  travellingAllowance?: number; // monthly, flat
  medicalAllowance?: number;    // monthly, flat
  pfBase?: number;              // statutory PF wage base, default 15000
  pfPercent?: number;           // 12
  employerEsicPercent?: number; // 3.25
  employeeEsicPercent?: number; // 0.75
}

/**
 * Where the salary annexure goes in an edited letter.
 *
 * Kept as plain text so a rich-text editor carries it through untouched, and
 * swapped for the real table at generation.
 */
const SALARY_TABLE_TOKEN = '##SALARY_TABLE##';

export const CONFIG_DEFAULTS: Required<Omit<OfferLetterConfig,
  'legalEntityName' | 'cin' | 'officeAddress' | 'contactPhone' | 'contactEmail' | 'website' | 'tagline' | 'signatoryEmployeeId'>> = {
  variablePayPercent: 20,
  reportingTime: '9:30 AM',
  probationMonths: 6,
  probationNoticeMonths: 2,
  noticePeriodMonths: 3,
  terminationNoticeMonths: 1,
  bondMonths: 24,
  liquidatedDamages: 500000,
  casualLeaveDays: 10,
  sickLeaveDays: 8,
  workingHoursText: '9:30 A.M. to 6:30 P.M., Monday through Saturday',
  monthlyWorkHours: 208,
  healthCoverAmount: 300000,
  healthCoverAmountAlt: 500000,
  costRecoveryFullMonths: 6,
  costRecoveryHalfMonths: 12,
  costRecoveryHalfPercent: 50,
  trainingBondMonths: 24,
  basicPercentOfCtc: 50,
  hraPercentOfBasic: 40,
  travellingAllowance: 1600,
  medicalAllowance: 1250,
  pfBase: 15000,
  pfPercent: 12,
  employerEsicPercent: 3.25,
  employeeEsicPercent: 0.75,
};

interface SalaryRow {
  label: string;
  monthly: number;
  annual: number;
  emphasis?: boolean;
  group?: boolean;
}

/**
 * Default letter body. The repeating letterhead and footer are NOT part of this —
 * they are rendered by Puppeteer's headerTemplate/footerTemplate so they appear on
 * every page. Clause text mirrors a standard Indian appointment letter; companies
 * can override the whole thing from System Settings.
 */
const DEFAULT_OFFER_LETTER_TEMPLATE = `
<div style="font-family:'Helvetica Neue',Arial,sans-serif; color:#1f2937; font-size:11.5px; line-height:1.75; max-width:760px; margin:0 auto; text-align:justify;">

  <p style="margin:0 0 20px; font-size:11px; color:#6b7280; letter-spacing:0.02em;">{{issuedDate}}</p>

  <div style="margin:0 0 22px; padding-left:12px; border-left:3px solid #ff5500; text-align:left;">
    <p style="margin:0 0 3px; font-weight:700; font-size:12.5px; color:#111827; letter-spacing:0.01em;">{{candidateName}}</p>
    <p style="margin:0; white-space:pre-line; color:#6b7280; font-size:10.5px; line-height:1.6;">{{candidateAddress}}</p>
  </div>

  <p style="margin:0 0 16px; text-align:left;">Dear {{candidateName}},</p>

  <p style="margin:0 0 12px;">
    We are pleased to inform you that you have been selected for employment with us as
    <strong>{{jobTitle}}</strong> with {{companyName}} (Unit of {{legalEntityName}}). Your total
    annual emoluments are <strong>{{offeredSalary}}</strong>{{payMixSentence}} You may also be assigned and / or deputed to any other
    subsidiary/affiliated companies / Divisions whenever the company may deem fit.
  </p>

  <p style="margin:0 0 12px;">
    You are expected to <strong>join on {{joiningDate}} at {{reportingTime}}</strong> at the
    following location to complete your joining formalities:
    <strong>{{officeAddress}}</strong>
  </p>

  <p style="margin:0 0 12px;">
    You may, at the discretion of the Company and in accordance with business requirements, be
    required to relocate or be deployed to any of the Company&#39;s units, departments, affiliated
    entities, or to the offices of its customers, whether within India or overseas.
  </p>

  <p style="margin:0 0 12px;">
    In such an event, your remuneration, benefits, allowances, and other employment terms shall be
    governed by and aligned with the Company&#39;s applicable policies prevailing at the respective
    location of assignment.
  </p>

  <p style="margin:0 0 12px;">
    Any approval for remote or hybrid working arrangements shall be subject to ongoing performance
    evaluation and business exigencies and shall remain under continuous review. The Company reserves
    the right to modify, suspend, or withdraw such arrangements at any time.
  </p>

  <p style="margin:0 0 12px;">
    By accepting this offer, you hereby irrevocably consent to the foregoing terms and acknowledge
    the Company&#39;s right to assign, transfer, or redeploy you as outlined above.
  </p>

  <h3 style="font-size:11px; margin:26px 0 9px; color:#111827; text-transform:uppercase; letter-spacing:0.09em; font-weight:700; padding-bottom:5px; border-bottom:1px solid #e5e7eb; text-align:left; page-break-after:avoid; page-break-inside:avoid;">Compensation and Benefits</h3>
  <p style="margin:0 0 12px;">
    The detailed break-up of your salary and benefits has been set out in Annexure – I and shall be
    governed by the Company&#39;s applicable compensation policies.
  </p>

  <h3 style="font-size:11px; margin:26px 0 9px; color:#111827; text-transform:uppercase; letter-spacing:0.09em; font-weight:700; padding-bottom:5px; border-bottom:1px solid #e5e7eb; text-align:left; page-break-after:avoid; page-break-inside:avoid;">Health Insurance</h3>
  <p style="margin:0 0 12px;">
    The Company shall extend group health insurance coverage to you with an
    <strong>annual coverage of INR {{healthCoverAmount}}/-</strong>.
    Such coverage shall become effective from your date of joining and shall be governed by the terms, conditions, and
    limitations of the Company&#39;s insurance policy in force from time to time.
  </p>

  <h3 style="font-size:11px; margin:26px 0 9px; color:#111827; text-transform:uppercase; letter-spacing:0.09em; font-weight:700; padding-bottom:5px; border-bottom:1px solid #e5e7eb; text-align:left; page-break-after:avoid; page-break-inside:avoid;">Notice Period</h3>
  <p style="margin:0 0 12px;">
    Post confirmation of your employment, either party may terminate this employment by providing
    <strong>{{noticePeriodMonths}} ({{noticePeriodMonths}}) months&#39;</strong> prior written notice.
    You shall be required to serve the full notice period unless otherwise waived or reduced at the
    sole discretion of the Company. During the notice period, you are expected to continue
    discharging your duties diligently and complete all handover and exit formalities.
  </p>

  <p style="margin:0 0 12px;">
    Your salary and any other dues payable during the notice period shall be processed and released
    only upon successful completion of the full notice period and clearance of all exit formalities,
    and shall form part of the full and final settlement letter as per Company policy.
  </p>

  <p style="margin:0 0 12px;">
    In the event that you fail to serve the stipulated notice period in full and/or fail to duly
    complete the handover of all Company property, assets, access credentials, and responsibilities
    to the satisfaction of the Company, no salary, incentives, or other dues shall be payable for the
    notice period, and no relieving letter, experience certificate, or any other employment-related
    documents shall be issued by {{companyName}}. Any amounts otherwise payable to you may be
    offset/adjusted against outstanding obligations, losses, or recoveries, in accordance with
    Company policy and applicable law. The Company reserves the right to take appropriate legal or
    administrative action for recovery of Company assets and dues, as deemed necessary.
  </p>

  <h3 style="font-size:11px; margin:26px 0 9px; color:#111827; text-transform:uppercase; letter-spacing:0.09em; font-weight:700; padding-bottom:5px; border-bottom:1px solid #e5e7eb; text-align:left; page-break-after:avoid; page-break-inside:avoid;">Probation Period</h3>
  <p style="margin:0 0 12px;">
    You shall be on probation for a period of
    <strong>{{probationMonths}} ({{probationMonths}}) months</strong> from the date of commencement of
    your employment. The probation period may be extended at the sole discretion of the Company. Upon
    successful completion of the probation period, your employment shall be confirmed in writing through the
    Company&#39;s internal HR system.
  </p>

  <p style="margin:0 0 12px;">
    During the probation period, either party may terminate this employment by providing
    <strong>{{probationNoticeMonths}} ({{probationNoticeMonths}}) months&#39;</strong> notice. Post
    confirmation, the notice period shall be
    <strong>{{noticePeriodMonths}} ({{noticePeriodMonths}}) months&#39;</strong> written notice.
  </p>

  <h3 style="font-size:11px; margin:26px 0 9px; color:#111827; text-transform:uppercase; letter-spacing:0.09em; font-weight:700; padding-bottom:5px; border-bottom:1px solid #e5e7eb; text-align:left; page-break-after:avoid; page-break-inside:avoid;">Resignation, Cost Recovery &amp; Background Verification</h3>
  <p style="margin:0 0 6px;">In the event of voluntary resignation:</p>
  <ul style="margin:0 0 10px; padding-left:20px;">
    <li style="margin-bottom:5px;">
      Within <strong>{{costRecoveryFullMonths}} ({{costRecoveryFullMonths}}) months</strong> from the
      date of joining, you shall be liable to fully reimburse the Company for all costs and expenses
      incurred on you (excluding earned salary).
    </li>
    <li>
      Between <strong>{{costRecoveryFullMonths}} ({{costRecoveryFullMonths}})</strong> and
      <strong>{{costRecoveryHalfMonths}} ({{costRecoveryHalfMonths}}) months</strong> from the date of
      joining, you shall be liable to reimburse
      <strong>{{costRecoveryHalfPercent}} percent ({{costRecoveryHalfPercent}}%)</strong> of such costs
      and expenses (excluding earned salary).
    </li>
  </ul>

  <p style="margin:0 0 12px;">
    This offer and your continued employment are subject to satisfactory background verification and
    reference checks. Any misrepresentation, suppression of facts, or adverse findings may result in
    withdrawal of this offer or termination of your employment. The Company reserves the right to
    require you to undergo a medical examination to confirm your continued fitness, as and when
    considered necessary.
  </p>

  <h3 style="font-size:11px; margin:26px 0 9px; color:#111827; text-transform:uppercase; letter-spacing:0.09em; font-weight:700; padding-bottom:5px; border-bottom:1px solid #e5e7eb; text-align:left; page-break-after:avoid; page-break-inside:avoid;">Working Hours</h3>
  <p style="margin:0 0 12px;">
    The work timings are at the sole discretion of the Management and would normally consist of
    <strong>{{monthlyWorkHours}} hours of</strong> work in a month. These are subject to change as per
    business requirements. The general working hours will be <strong>{{workingHoursText}}</strong>,
    except the second and fourth Saturdays and all Sundays. Employees may also be expected to work in shifts
    based on business requirements.
  </p>

  <h3 style="font-size:11px; margin:26px 0 9px; color:#111827; text-transform:uppercase; letter-spacing:0.09em; font-weight:700; padding-bottom:5px; border-bottom:1px solid #e5e7eb; text-align:left; page-break-after:avoid; page-break-inside:avoid;">Paid Leave</h3>
  <p style="margin:0 0 12px;">
    Post successful completion of the probation period, you shall be eligible for
    <strong>{{casualLeaveDays}} ({{casualLeaveDays}}) days of Casual Leave</strong> and
    <strong>{{sickLeaveDays}} ({{sickLeaveDays}}) days of Sick Leave</strong> per calendar year, in
    accordance with the Company&#39;s leave policy.
  </p>

  <p style="margin:0 0 12px;">
    Casual Leave and Sick Leave shall not be applicable or permitted during the notice period, and
    any unutilized leave shall not be encashed or adjusted against the notice period unless expressly
    approved in writing by the Management.
  </p>

  <h3 style="font-size:11px; margin:26px 0 9px; color:#111827; text-transform:uppercase; letter-spacing:0.09em; font-weight:700; padding-bottom:5px; border-bottom:1px solid #e5e7eb; text-align:left; page-break-after:avoid; page-break-inside:avoid;">Service Commitment &amp; Employee Bond</h3>
  <p style="margin:0 0 12px;">
    In consideration of your appointment, access to proprietary information, client exposure, and any
    training (formal or on-the-job) provided by the Company, you agree to serve {{companyName}} for a
    minimum continuous period of <strong>{{bondMonths}} ({{bondMonths}}) months</strong> from the date
    of joining of your employment. In the event of voluntary resignation, abandonment of employment,
    or termination of services attributable to you prior to completion of the said period, you shall
    be liable to pay the Company a sum of <strong>INR {{liquidatedDamages}}/-</strong> as liquidated
    damages, representing a genuine pre-estimate of costs incurred by the Company. The Company shall
    be entitled to recover the said amount from any dues payable to you or through other lawful means.
  </p>

  <h3 style="font-size:11px; margin:26px 0 9px; color:#111827; text-transform:uppercase; letter-spacing:0.09em; font-weight:700; padding-bottom:5px; border-bottom:1px solid #e5e7eb; text-align:left; page-break-after:avoid; page-break-inside:avoid;">Non-Disclosure</h3>
  <p style="margin:0 0 12px;">
    Due to the proprietary nature of our products and services, you are expected to maintain the
    highest level of confidentiality and will be required to sign an agreement not to disclose any
    information with respect to {{companyName}}.
  </p>

  <h3 style="font-size:11px; margin:26px 0 9px; color:#111827; text-transform:uppercase; letter-spacing:0.09em; font-weight:700; padding-bottom:5px; border-bottom:1px solid #e5e7eb; text-align:left; page-break-after:avoid; page-break-inside:avoid;">Business Code of Conduct and Ethics</h3>
  <p style="margin:0 0 12px;">
    You are expected to maintain the highest level of ethical conduct and are required to sign our
    Code of Ethical Business Conduct and Conflict of Interest certificate. Any instance of improper
    conduct including but not limited to misconduct, gross negligence or abandonment of the position
    to which you have been appointed shall constitute sufficient grounds for immediate termination of
    your services without any notice.
  </p>

  <h3 style="font-size:11px; margin:26px 0 9px; color:#111827; text-transform:uppercase; letter-spacing:0.09em; font-weight:700; padding-bottom:5px; border-bottom:1px solid #e5e7eb; text-align:left; page-break-after:avoid; page-break-inside:avoid;">Information Security</h3>
  <p style="margin:0 0 12px;">
    You are required to maintain the confidentiality and integrity of the Company&#39;s information assets
    and comply with its Information Security Policies. You are expected to maintain the confidentiality
    of information residing on mobile computing devices such as laptops, notebooks, mice, headphones,
    pen drives and other equipment provided by the Company. You are responsible for
    maintaining information security outside the premises of the organization and outside the normal
    working hours.
  </p>

  <h3 style="font-size:11px; margin:26px 0 9px; color:#111827; text-transform:uppercase; letter-spacing:0.09em; font-weight:700; padding-bottom:5px; border-bottom:1px solid #e5e7eb; text-align:left; page-break-after:avoid; page-break-inside:avoid;">Notice for Termination</h3>
  <p style="margin:0 0 12px;">
    As set out under Notice Period above, the written notice required for termination of employment
    after confirmation will be <strong>{{noticePeriodMonths}} ({{noticePeriodMonths}}) months&#39;</strong>
    notice by either party. You would be
    required to serve the stipulated notice period and early release would be at the sole discretion
    of the Management. In case you leave your employment without giving requisite notice, no relieving
    letter will be issued and settlement of dues will be at the sole discretion of the Management.
    However, under {{companyName}} disciplinary procedure, your services can be terminated without any
    notice period.
  </p>

  <h3 style="font-size:11px; margin:26px 0 9px; color:#111827; text-transform:uppercase; letter-spacing:0.09em; font-weight:700; padding-bottom:5px; border-bottom:1px solid #e5e7eb; text-align:left; page-break-after:avoid; page-break-inside:avoid;">Service Agreement</h3>
  <p style="margin:0 0 12px;">
    Post your joining, should you accept any specialized training whether in India or abroad, you will
    be required to commit to serve {{companyName}} for a minimum period of
    <strong>{{trainingBondMonths}} months</strong> as per the {{companyName}} policy or depending on
    the training and certification. You will be required to enter into a Service/ Bond Agreement, as per
    {{companyName}}&#39;s policy on Training, supported with a Guarantee in the form and manner decided
    by {{companyName}}. You are under no obligation to accept any training requiring a commitment to
    serve {{companyName}} on your part. However, once accepted by you, this shall constitute a legally
    binding contract. Any termination or breach thereof shall be governed by the terms of the
    applicable Service Agreement, including the penalties stipulated therein. Prior to execution,
    {{companyName}} shall provide you with full clarity and disclosure of the Service Agreement terms.
  </p>

  <p style="margin:0 0 12px;">
    <strong>No double recovery.</strong> The cost recovery, Service Commitment &amp; Employee Bond and
    Service Agreement clauses above are alternatives, not cumulative. For any one separation, the
    Company shall recover under only one of them, being the applicable clause with the highest amount,
    and shall not recover the same cost more than once.
  </p>

  <h3 style="font-size:11px; margin:26px 0 9px; color:#111827; text-transform:uppercase; letter-spacing:0.09em; font-weight:700; padding-bottom:5px; border-bottom:1px solid #e5e7eb; text-align:left; page-break-after:avoid; page-break-inside:avoid;">Exclusive Employment</h3>
  <p style="margin:0 0 12px;">
    You agree that, during the tenure of your employment with the Company, you shall not engage in any
    other employment or association, whether full-time or part-time, including as a director, partner,
    member, consultant, or employee of any other organization or entity engaged in any business
    activity, without the prior written consent of {{companyName}}. Any such consent, if granted, may
    be subject to conditions as deemed appropriate by the Company and may be withdrawn at its sole
    discretion at any time.
  </p>

  <h3 style="font-size:11px; margin:26px 0 9px; color:#111827; text-transform:uppercase; letter-spacing:0.09em; font-weight:700; padding-bottom:5px; border-bottom:1px solid #e5e7eb; text-align:left; page-break-after:avoid; page-break-inside:avoid;">Company Policies</h3>
  <p style="margin:0 0 12px;">
    You acknowledge and agree to comply with all internal policies, rules, and procedures of the
    Company, as may be applicable to you from time to time and made available upon joining. These
    policies govern various human resources, administrative, and operational matters. The Company
    reserves the right to amend, modify, or withdraw such policies at its absolute discretion.
  </p>

  <h3 style="font-size:11px; margin:26px 0 9px; color:#111827; text-transform:uppercase; letter-spacing:0.09em; font-weight:700; padding-bottom:5px; border-bottom:1px solid #e5e7eb; text-align:left; page-break-after:avoid; page-break-inside:avoid;">Rotational and Shift Work</h3>
  <p style="margin:0 0 12px;">
    Based on future requirements and the nature of your role, you may be required to work
    rotational or shift-based schedules, including night shifts. Any such change in shift timing shall
    be communicated to you in advance. During such assignments you shall continue to be governed by the
    Company&#39;s working hours policy. Where applicable and in force, the Company&#39;s shift allowance
    policy shall apply.
  </p>

  <h3 style="font-size:11px; margin:26px 0 9px; color:#111827; text-transform:uppercase; letter-spacing:0.09em; font-weight:700; padding-bottom:5px; border-bottom:1px solid #e5e7eb; text-align:left; page-break-after:avoid; page-break-inside:avoid;">Entire Agreement</h3>
  <p style="margin:0 0 12px;">
    This offer letter constitutes the entire, final and exclusive agreement between you and the Company
    with respect to the terms of your employment and supersedes all prior or contemporaneous
    discussions, representations, promises, or agreements, whether written or oral. This agreement has
    been entered into without reliance on any representation not expressly set forth herein and may be
    amended only by a written instrument duly executed by an authorized representative of the Company.
  </p>

  <h3 style="font-size:11px; margin:26px 0 9px; color:#111827; text-transform:uppercase; letter-spacing:0.09em; font-weight:700; padding-bottom:5px; border-bottom:1px solid #e5e7eb; text-align:left; page-break-after:avoid; page-break-inside:avoid;">Severability</h3>
  <p style="margin:0 0 12px;">
    If any provision of this offer letter is held to be illegal, invalid, or unenforceable under
    applicable law, such provision shall be deemed severable, and the remaining provisions shall
    continue to be valid, binding, and enforceable to the fullest extent permitted by law.
  </p>

  <p style="margin:0 0 12px;">
    This offer/appointment is subject to the condition that you indemnify and also certify that all the
    information (like educational qualifications, work experience, past salary drawn and all other
    information) supplied by you to {{companyName}} to obtain employment with {{companyName}}, is
    accurate and that nothing untrue has been stated. If it is later found that you had supplied
    inaccurate/incorrect/false information, then {{companyName}} reserves the right to terminate your
    services without any notice and seek appropriate damages or reimbursement of financial expenses
    incurred towards your training, relocation, any other allowances, etc. This is without prejudice to
    any other rights which {{companyName}} may have against you.
  </p>

  <p style="margin:0 0 12px;">
    {{companyName}} reserves the right to change the terms and the conditions of your employment and
    its policies and procedures at any time.
  </p>

  <p style="margin:0 0 12px;">
    Please sign a duplicate copy of this letter confirming your acceptance of the above terms and
    conditions of appointment and return it to us for office records.
  </p>

  <p style="margin:0 0 26px;">
    We are excited about your decision to join the company and wish you a long, successful career with
    {{companyName}}.
  </p>

  <div style="margin-top:26px; text-align:left; page-break-inside:avoid;">
    <p style="margin:0 0 10px;">Sincerely,</p>
    <p style="margin:0 0 4px; font-size:10.5px; color:#374151;">For {{legalEntityName}}</p>
    {{signatoryStamp}}
    <div style="display:inline-block; border-top:1px solid #9ca3af; padding-top:6px; min-width:230px;">
      <p style="margin:0; font-weight:700; font-size:11.5px; color:#111827;">{{signatoryName}}</p>
      <p style="margin:2px 0 0; color:#374151; font-size:10.5px;">{{signatoryDesignation}}</p>
      <p style="margin:2px 0 0; color:#6b7280; font-size:10.5px;">Authorised Signatory</p>
    </div>
  </div>

  <!-- ================= ANNEXURE ================= -->
  <div style="page-break-before: always; padding-top:8px;">
    <div style="border-left:3px solid #ff5500; padding-left:12px; margin-bottom:14px;">
      <h3 style="font-size:13px; margin:0 0 4px; color:#111827; text-transform:uppercase; letter-spacing:0.07em;">Annexure – I</h3>
      <p style="margin:0; color:#6b7280; font-size:10.5px;">
        Salary breakup for <strong style="color:#374151;">{{candidateName}}</strong> — {{jobTitle}}
        &nbsp;·&nbsp; Annual CTC <strong style="color:#374151;">INR {{annualCtc}}/-</strong>
      </p>
    </div>
    {{salaryTable}}
    <p style="margin:12px 0 0; font-size:10px; color:#94a3b8;">
      Statutory deductions (PF / ESIC) are applied as per prevailing government rates and are subject
      to change. Net take-home is indicative and excludes income tax (TDS), which depends on your
      declared investments.
    </p>
  </div>

  <!-- ============ PAN ANNEXURE + ACCEPTANCE ============ -->
  <div style="page-break-before: always; padding-top:8px;">
    <div style="border-left:3px solid #ff5500; padding-left:12px; margin-bottom:16px;">
      <h3 style="font-size:13px; margin:0 0 3px; color:#111827; text-transform:uppercase; letter-spacing:0.07em;">Annexure</h3>
      <p style="margin:0; color:#6b7280; font-size:10.5px;">{{candidateName}}</p>
    </div>

    <p style="margin:0 0 12px;">
      Please note that you must submit a copy of your Permanent Account Number (PAN) card on your date
      of joining at {{companyName}}.
    </p>

    <p style="margin:0 0 40px;">
      By acknowledging this document, you undertake that you shall be solely responsible for any
      consequences arising from non-submission of your PAN copy and {{companyName}} shall not be
      responsible for the same, in any manner whatsoever.
    </p>

    <p style="margin:0 0 6px; font-weight:700;">Read and accepted</p>
    <div style="border-bottom:1px solid #94a3b8; width:240px; height:42px;"></div>
    <p style="margin:6px 0 18px; font-size:10.5px; color:#374151;">{{candidateName}} &nbsp;·&nbsp; Candidate signature</p>
    <p style="margin:0;">Date: {{signedDate}}</p>
  </div>

</div>
`.trim();


@Injectable()
export class OfferLettersService {
  private readonly logger = new Logger(OfferLettersService.name);

  constructor(
    private prisma: PrismaService,
    private notificationsService: NotificationsService,
    private mailService: MailService,
    private employeesService: EmployeesService,
  ) {}

  /**
   * Recruiter-facing view of the letter. Includes the derived document password so
   * the hiring team can pass it to the candidate — safe here because this endpoint
   * is already behind the authenticated recruitment guard.
   */
  async getForApplication(applicationId: number, companyId: number) {
    const letter = await this.prisma.offerLetter.findFirst({
      where: { applicationId, companyId },
    });
    if (!letter) return null;

    // Older signed offers were rendered from the shared template instead of
    // the candidate's saved body. Repair that immutable download on access so
    // both ATS and the candidate portal always receive the version signed.
    // 1 Dec 2026: the repair rebuilt and re-uploaded the PDF on EVERY view,
    // so "view letter" hung on a blank tab. A signed copy saved after the
    // repair shipped (17 Oct 2026) is already correct — rebuild only older ones.
    const REPAIR_SHIPPED = new Date('2026-10-18T00:00:00+05:30');
    const needsRepair = letter.status === 'ACCEPTED'
      && (!letter.countersignedPdfUrl || !(letter as any).updatedAt || new Date((letter as any).updatedAt) < REPAIR_SHIPPED);
    const countersignedPdfUrl = needsRepair
      ? await this.refreshCountersignedPdf(letter.id) || letter.countersignedPdfUrl
      : letter.countersignedPdfUrl;

    const application = await this.prisma.jobApplication.findUnique({
      where: { id: applicationId },
      select: { fullName: true, phone: true },
    });

    return {
      ...letter,
      countersignedPdfUrl,
      signingPath: `/offer/${letter.accessToken}`,
      documentPassword: application ? this.derivePassword(application) : null,
    };
  }

  /** The built-in template, so System Settings can show/seed the editable source. */
  getDefaultTemplateHtml(): string {
    return DEFAULT_OFFER_LETTER_TEMPLATE;
  }

  /** Every merge tag the templates support, grouped for the System Settings UI. */
  getPlaceholderReference() {
    return [
      { group: 'Company', tags: [
        { tag: '{{companyName}}', label: 'Company Name' },
        { tag: '{{legalEntityName}}', label: 'Legal Entity' },
        { tag: '{{cin}}', label: 'CIN Number' },
        { tag: '{{tagline}}', label: 'Tagline' },
        { tag: '{{officeAddress}}', label: 'Office Address' },
        { tag: '{{contactPhone}}', label: 'Contact Phone' },
        { tag: '{{contactEmail}}', label: 'Contact Email' },
        { tag: '{{website}}', label: 'Website' },
      ]},
      { group: 'Candidate', tags: [
        { tag: '{{candidateName}}', label: 'Candidate Name' },
        { tag: '{{candidateAddress}}', label: 'Postal Address' },
        { tag: '{{candidateEmail}}', label: 'Email' },
        { tag: '{{candidatePhone}}', label: 'Phone' },
      ]},
      { group: 'Offer', tags: [
        { tag: '{{jobTitle}}', label: 'Job Title' },
        { tag: '{{offeredSalary}}', label: 'Offered CTC (formatted)' },
        { tag: '{{annualCtc}}', label: 'Annual CTC' },
        { tag: '{{monthlyCtc}}', label: 'Monthly CTC' },
        { tag: '{{issuedDate}}', label: 'Issued Date' },
        { tag: '{{joiningDate}}', label: 'Joining Date' },
        { tag: '{{reportingTime}}', label: 'Reporting Time' },
        { tag: '{{salaryTable}}', label: 'Full Salary Annexure Table' },
      ]},
      { group: 'Policy', tags: [
        { tag: '{{probationMonths}}', label: 'Probation (months)' },
        { tag: '{{probationNoticeMonths}}', label: 'Notice During Probation' },
        { tag: '{{noticePeriodMonths}}', label: 'Notice Period (months)' },
        { tag: '{{terminationNoticeMonths}}', label: 'Termination Notice' },
        { tag: '{{bondMonths}}', label: 'Service Bond (months)' },
        { tag: '{{trainingBondMonths}}', label: 'Training Bond (months)' },
        { tag: '{{liquidatedDamages}}', label: 'Liquidated Damages' },
        { tag: '{{casualLeaveDays}}', label: 'Casual Leave Days' },
        { tag: '{{sickLeaveDays}}', label: 'Sick Leave Days' },
        { tag: '{{workingHoursText}}', label: 'Working Hours' },
        { tag: '{{monthlyWorkHours}}', label: 'Monthly Work Hours' },
        { tag: '{{healthCoverAmount}}', label: 'Health Cover (lower)' },
        { tag: '{{healthCoverAmountAlt}}', label: 'Health Cover (upper)' },
        { tag: '{{costRecoveryFullMonths}}', label: 'Full Cost Recovery (months)' },
        { tag: '{{costRecoveryHalfMonths}}', label: 'Partial Recovery (months)' },
        { tag: '{{costRecoveryHalfPercent}}', label: 'Partial Recovery (%)' },
      ]},
    ];
  }

  /**
   * Renders the company's active template against representative sample data so
   * System Settings can show a true preview — same merge path as a real offer,
   * just without touching any application record.
   */
  async previewTemplate(companyId: number): Promise<{ html: string; header: string; footer: string }> {
    const settings = await this.prisma.systemSetting.findUnique({ where: { companyId } });
    const company = await this.prisma.company.findUnique({ where: { id: companyId } });

    const sample = {
      fullName: 'Saanvi Sharma',
      address: 'B-809, Rajnans Appartment, Ahinsa Khand-1,\nOpposite Aditya Mall, Indirapuram,\nGhaziabad, Uttar Pradesh, 201014',
      email: 'saanvi.sharma@example.com',
      phone: '+91 98765 43210',
      offeredSalary: 300000,
      joiningDate: new Date(Date.now() + 7 * 86400000),
      job: { title: 'Software Engineer', company },
    };

    return this.generateHtmlFromSettings(settings, sample);
  }

  /**
   * Build (or rebuild) the offer letter from the application as it stands now —
   * so changing the CTC or joining date and regenerating produces a corrected
   * letter.
   *
   * Two rules protect the document's integrity on a rebuild:
   *  - An already-signed offer is never overwritten. The signature belongs to
   *    the terms the candidate actually saw; silently swapping the document
   *    underneath it would leave a signature attached to terms they never
   *    agreed to. Revising a signed offer means withdrawing it first.
   *  - The access token is preserved, so a signing link already emailed to the
   *    candidate keeps working and shows the corrected letter. Minting a fresh
   *    token on every rebuild used to break those links silently.
   */
  async generate(
    applicationId: number,
    companyId: number,
    opts?: { allowResignature?: boolean; variablePayPercent?: number | null; signatoryEmployeeId?: number | null },
  ) {
    // Picked in the Generate dialog (8 Dec 2026): variable % is per offer, the
    // signatory becomes the company default for the next letters too.
    if (opts?.variablePayPercent != null && Number.isFinite(Number(opts.variablePayPercent))) {
      const app = await this.prisma.jobApplication.findFirst({ where: { id: applicationId, companyId }, select: { compensationStructure: true } });
      if (app) {
        const pct = Math.max(0, Math.min(100, Number(opts.variablePayPercent)));
        await this.prisma.jobApplication.update({
          where: { id: applicationId },
          data: { compensationStructure: { ...((app.compensationStructure as any) || {}), variablePayPercent: pct } },
        });
      }
    }
    if (opts?.signatoryEmployeeId) {
      const signer = await this.prisma.employee.findFirst({ where: { id: Number(opts.signatoryEmployeeId), companyId }, select: { id: true } });
      if (!signer) throw new BadRequestException('Signatory not found.');
      const s = await this.prisma.systemSetting.findUnique({ where: { companyId }, select: { offerLetterConfig: true } });
      if (s) {
        await this.prisma.systemSetting.update({
          where: { companyId },
          data: { offerLetterConfig: { ...((s.offerLetterConfig as any) || {}), signatoryEmployeeId: signer.id } },
        });
      }
    }

    const application = await this.prisma.jobApplication.findFirst({
      where: { id: applicationId, companyId },
      include: { job: { include: { company: true } } },
    });
    if (!application) throw new NotFoundException('Application not found');
    if (!['OFFERED', 'HIRED', 'ONBOARDED'].includes(application.status)) {
      throw new BadRequestException('An offer letter can only be generated once the candidate is Offered (or later: Hired, Onboarded).');
    }

    const existing = await this.prisma.offerLetter.findUnique({ where: { applicationId } });
    if (existing?.status === 'ACCEPTED' && !opts?.allowResignature) {
      throw new BadRequestException(
        'This offer has already been signed by the candidate. Withdraw the signed offer before issuing revised terms.',
      );
    }

    const settings = await this.prisma.systemSetting.findUnique({ where: { companyId } });
    this.assertStructureFitsFixed(settings, application);
    const rendered = await this.generateHtmlFromSettings(settings, application);

    // A body edited for this candidate replaces the template's, but keeps the
    // letterhead and footer: those repeat on every page via Puppeteer and are
    // company identity rather than letter text, so they are not the recruiter's
    // to edit per candidate.
    const html = application.offerLetterBody?.trim()
      ? this.applySalaryTable(this.printableBody(application.offerLetterBody), rendered.salaryTableHtml)
      : rendered.html;

    const { buffer, isPdf } = await this.htmlToPdf(html, rendered.header, rendered.footer);
    const pdfUrl = await this.uploadPdf(buffer, isPdf, applicationId);

    // Keep the existing envelope so links already sent still resolve.
    const accessToken = existing?.accessToken ?? crypto.randomBytes(24).toString('hex');

    const letter = await this.prisma.offerLetter.upsert({
      where: { applicationId },
      // Generating is not sending (24 Nov 2026): a new letter stays DRAFT
      // ("Generated – not sent yet") until sendToCandidate emails it. A letter
      // already sent stays SENT on rebuild — the candidate's link shows the new copy.
      create: {
        applicationId,
        companyId,
        status: 'DRAFT',
        pdfUrl,
        accessToken,
        issuedAt: null,
      },
      update: {
        status: existing?.issuedAt ? 'SENT' : 'DRAFT',
        pdfUrl,
        accessToken,
        issuedAt: existing?.issuedAt ?? null,
        respondedAt: null,
        // The document changed, so any signature or view against the previous
        // version no longer applies to it.
        signatureName: null,
        signatureImage: null,
        signatureType: null,
        signatureIp: null,
        signatureUserAgent: null,
        initialsImage: null,
        countersignedPdfUrl: null,
        viewedAt: null,
        unlockedAt: null,
        unlockAttempts: 0,
      },
    });

    return {
      ...letter,
      signingPath: `/offer/${letter.accessToken}`,
      documentPassword: this.derivePassword(application),
    };
  }

  // ═══════════════════════════════════════════
  // PER-CANDIDATE LETTER TEXT
  // ═══════════════════════════════════════════

  /**
   * The letter body to put in front of the editor.
   *
   * Returns this candidate's edited text when they have one, and otherwise the
   * template rendered against them — merge tags already resolved, so what the
   * recruiter edits is the finished letter rather than a form full of
   * ##PLACEHOLDERS## they would have to fill in by hand.
   */
  async getDraft(applicationId: number, companyId: number) {
    const application = await this.prisma.jobApplication.findFirst({
      where: { id: applicationId, companyId },
      include: { job: { include: { company: true } } },
    });
    if (!application) throw new NotFoundException('Application not found');

    const settings = await this.prisma.systemSetting.findUnique({
      where: { companyId },
    });
    const rendered = await this.generateHtmlFromSettings(
      settings, application, undefined, { keepSalaryTableToken: true },
    );
    const isCustomised = !!application.offerLetterBody?.trim();

    return {
      body: isCustomised ? application.offerLetterBody : rendered.html,
      templateBody: rendered.html,
      isCustomised,
      // A letter already signed must not be quietly rewritten underneath the
      // signature; the caller disables editing rather than discovering this on
      // save.
      isLocked: await this.isSigned(applicationId),
    };
  }

  /**
   * Store the letter text for this candidate and rebuild its envelope in the
   * same server request. A signing link must not point at the prior document
   * revision after the recruiter has been told the edit was saved.
   */
  async saveDraft(applicationId: number, companyId: number, body: string) {
    const application = await this.prisma.jobApplication.findFirst({
      where: { id: applicationId, companyId },
      select: { id: true },
    });
    if (!application) throw new NotFoundException('Application not found');

    if (!body || !body.trim()) {
      throw new BadRequestException('The offer letter cannot be saved empty.');
    }
    if (await this.isSigned(applicationId)) {
      throw new BadRequestException(
        'This offer has already been signed. Withdraw the signed offer before editing its text.',
      );
    }

    await this.prisma.jobApplication.update({
      where: { id: applicationId },
      data: { offerLetterBody: body },
    });

    // generate keeps the existing access token, so all previously shared
    // signing links immediately resolve to the edited letter.
    const letter = await this.generate(applicationId, companyId);
    return { isCustomised: true, letter };
  }

  /** Put the candidate back on the shared template. */
  async resetDraft(applicationId: number, companyId: number) {
    const application = await this.prisma.jobApplication.findFirst({
      where: { id: applicationId, companyId },
      select: { id: true },
    });
    if (!application) throw new NotFoundException('Application not found');

    if (await this.isSigned(applicationId)) {
      throw new BadRequestException(
        'This offer has already been signed. Withdraw the signed offer before editing its text.',
      );
    }

    await this.prisma.jobApplication.update({
      where: { id: applicationId },
      data: { offerLetterBody: null },
    });
    return { isCustomised: false };
  }

  private async isSigned(applicationId: number): Promise<boolean> {
    const letter = await this.prisma.offerLetter.findUnique({
      where: { applicationId },
      select: { status: true },
    });
    return letter?.status === 'ACCEPTED';
  }

  /**
   * Put the salary annexure back into an edited letter.
   *
   * The edited body is emitted exactly as stored, with no wrapper of our own:
   * the template carries its own font, width and spacing, and imposing a second
   * set on top of it was what shrank the type and pushed lines past the right
   * margin.
   *
   * A letter edited before the token existed has no placeholder in it, so the
   * table is appended rather than dropped — losing the annexure silently is the
   * one outcome worth writing extra code to avoid.
   */
  /**
   * Make an edited body printable.
   *
   * Two things have to be undone before it goes near Puppeteer:
   *
   * 1. The editor rewrites ordinary spaces as `&nbsp;` when it loads HTML. A
   *    paragraph joined entirely by non-breaking spaces cannot wrap, so every
   *    line ran past the right margin and was clipped — which also swallowed
   *    text rather than flowing it onto another page. Only the separators are
   *    converted; a leading indent keeps its nbsp.
   *
   * 2. The editor strips the template's wrapper div, and with it the letter's
   *    font, size and measure, leaving whatever the print engine defaults to.
   *    A wrapper is restored here — deliberately plain, matching the template's
   *    own serif body copy rather than imposing a second design on it.
   */
  private printableBody(body: string): string {
    // Only an nbsp sitting BETWEEN two visible characters is a word separator.
    // One against a tag boundary is deliberate — `<p>&nbsp;</p>` is the blank
    // line between sections, and converting it collapses the paragraph to zero
    // height and closes up the letter's spacing.
    const wrappable = body.replace(/(?<=[^\s>])&nbsp;(?=[^\s<])/g, ' ');

    return `<div style="font-family:'Times New Roman',Times,serif;font-size:15px;`
      + `line-height:1.65;color:#111827;max-width:100%;overflow-wrap:break-word;`
      + `word-break:normal;">${wrappable}</div>`;
  }

  private applySalaryTable(body: string, salaryTableHtml: string): string {
    if (!salaryTableHtml) {
      // Annexure switched off for this candidate: take the placeholder out
      // rather than print it.
      return body
        .replace(new RegExp(`<p\\b[^>]*>(?:\\s|&nbsp;|<br\\s*/?>)*${SALARY_TABLE_TOKEN}(?:\\s|&nbsp;|<br\\s*/?>)*</p>`, 'gi'), '')
        .replace(/{{\s*salaryTable\s*}}/g, '')
        .split(SALARY_TABLE_TOKEN).join('');
    }

    // An editor leaves the token in a paragraph of its own — <p>##SALARY_TABLE##
    // &nbsp;</p> — and a <table> inside a <p> is invalid: the browser hoists the
    // table out and leaves the empty paragraph behind, which breaks the spacing
    // around the annexure. Swallow the whole paragraph when the token is all it
    // holds.
    const paragraph = new RegExp(
      `<p\\b[^>]*>(?:\\s|&nbsp;|<br\\s*/?>)*${SALARY_TABLE_TOKEN}(?:\\s|&nbsp;|<br\\s*/?>)*</p>`,
      'gi',
    );

    const withTable = body
      .replace(paragraph, salaryTableHtml)
      .replace(/{{\s*salaryTable\s*}}/g, salaryTableHtml)
      .split(SALARY_TABLE_TOKEN).join(salaryTableHtml);

    if (withTable !== body) return withTable;

    // Letters edited before the token existed carry no placeholder. Appending
    // puts the annexure in the wrong place, but a misplaced annexure is a far
    // better failure than a salary schedule that silently vanishes from a
    // signed document.
    this.logger.warn(
      'Offer letter body has no salary-table placeholder; appending the annexure at the end.',
    );
    return `${body}${salaryTableHtml}`;
  }

  // ═══════════════════════════════════════════
  // SIGNING ACCESS (password gate)
  // ═══════════════════════════════════════════

  /**
   * Derives the document password from data already on the application, so it
   * works for candidates who applied before any of this existed:
   *   surname (letters only, lowercased) + last 4 digits of phone
   *   e.g. "Pritish Agnihotri" / "+91 98765 43210"  ->  "agnihotri3210"
   *
   * Returns null when the application lacks the parts needed to form one — the
   * caller then lets the link token alone gate access rather than locking the
   * candidate out of a document they can never open.
   */
  private derivePassword(application: { fullName?: string | null; phone?: string | null }): string | null {
    const nameParts = (application.fullName || '')
      .trim()
      .split(/\s+/)
      .filter(Boolean)
      .map(p => p.replace(/[^a-zA-Z]/g, ''))
      .filter(Boolean);
    const surname = nameParts.length ? nameParts[nameParts.length - 1].toLowerCase() : '';

    const digits = (application.phone || '').replace(/\D/g, '');
    const last4 = digits.length >= 4 ? digits.slice(-4) : '';

    if (!surname || !last4) return null;
    return `${surname}${last4}`;
  }

  /** Normalises candidate input before comparison — spaces and case are forgiven. */
  private normalisePassword(input: string): string {
    return (input || '').replace(/\s+/g, '').toLowerCase();
  }

  /**
   * What the candidate is told to enter, without revealing the answer.
   * Shown on the unlock screen as a hint.
   */
  private passwordHint(application: { fullName?: string | null; phone?: string | null }): string {
    const digits = (application.phone || '').replace(/\D/g, '');
    const masked = digits.length >= 4 ? `••••${digits.slice(-4).replace(/./g, '•')}` : '••••';
    return `Your surname in lowercase, followed by the last 4 digits of your phone number (e.g. surname${masked.slice(-4)})`;
  }

  /** List issued envelopes without exposing their signing tokens or signature data. */
  async listIssued(companyId: number) {
    const offers = await this.prisma.offerLetter.findMany({
      where: { companyId, issuedAt: { not: null }, application: { companyId } },
      orderBy: { issuedAt: 'desc' },
      select: { id: true, status: true, issuedAt: true, application: { select: {
        id: true, fullName: true, email: true, photoUrl: true, job: { select: { title: true } },
        offeredSalary: true, approvalBudget: true, approvalStatus: true,
        approvalDecidedAt: true, approvalDecidedById: true,
      } } },
    });
    const ids = [...new Set(offers.map(o => o.application.approvalDecidedById).filter((id): id is number => id != null))];
    const users = await this.prisma.user.findMany({
      where: { companyId, id: { in: ids } },
      select: { id: true, email: true, employee: { select: { firstName: true, lastName: true } } },
    });
    const names = new Map(users.map(u => [u.id, u.employee ? `${u.employee.firstName} ${u.employee.lastName}`.trim() : u.email]));
    return offers.map(o => ({
      id: o.id, applicationId: o.application.id, candidate: o.application.fullName,
      email: o.application.email, photoUrl: o.application.photoUrl, job: o.application.job.title, status: o.status, issuedAt: o.issuedAt,
      salary: o.application.offeredSalary, budget: o.application.approvalBudget,
      approvalStatus: o.application.approvalStatus, approvalDecidedAt: o.application.approvalDecidedAt,
      approver: o.application.approvalDecidedById != null ? names.get(o.application.approvalDecidedById) ?? null : null,
    }));
  }

  /** Metadata for the unlock screen — safe to expose without the password. */
  /**
   * Email the offer to the candidate with their signing link.
   *
   * The letter is not attached — the signing page stays the only way to read it,
   * so the password gate and the view/unlock audit trail can't be bypassed.
   */
  async sendToCandidate(applicationId: number, companyId: number, actorUserId?: number) {
    const letter = await this.prisma.offerLetter.findFirst({
      where: { applicationId, companyId },
      include: {
        application: {
          select: {
            fullName: true, email: true, phone: true, offeredSalary: true, joiningDate: true,
            job: { select: { title: true, company: { select: { name: true } } } },
          },
        },
      },
    });
    if (!letter) throw new NotFoundException('Generate the offer letter before sending it');

    const app = letter.application as any;
    if (!app.email) throw new BadRequestException('This candidate has no email address on file');
    if (letter.status === 'ACCEPTED') {
      throw new BadRequestException('This offer has already been signed');
    }

    const baseUrl = process.env.APP_URL || 'http://localhost:4200';
    const password = this.derivePassword(app);
    const passwordHint = password
      ? 'your surname in lower case, followed by the last 4 digits of your phone number'
      : 'no password is required — the link alone opens the document';

    const fmt = (n?: number | null) =>
      n ? `₹${new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 }).format(n)}` : undefined;

    try {
      await this.mailService.sendOfferLetterEmail({
        email: app.email,
        candidateName: app.fullName,
        jobTitle: app.job?.title || 'the role',
        companyName: app.job?.company?.name || 'our company',
        signingUrl: `${baseUrl}/offer/${letter.accessToken}`,
        passwordHint,
        annualCtc: fmt(app.offeredSalary),
        joiningDate: app.joiningDate
          ? new Date(app.joiningDate).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })
          : undefined,
      });
    } catch (error: any) {
      // Never turn a provider-side mail rejection into an opaque 500. The offer
      // remains intact and its signing link can still be copied from the drawer.
      const detail = `${error?.code || ''} ${error?.message || ''}`;
      this.logger.error(`Could not email offer letter for application ${applicationId}: ${detail}`);
      if (/unauthorized ip|525\s+5\.7\.1/i.test(detail)) {
        throw new ServiceUnavailableException(
          'Offer email could not be sent because the mail provider has not authorised this server IP. Add this server IP to Brevo’s authorised IP list, then resend the existing offer.',
        );
      }
      throw new ServiceUnavailableException(
        'Offer email could not be sent. The offer and signing link are still available; please check the mail provider configuration and try again.',
      );
    }

    // Sending is what actually puts the offer in front of the candidate, so this
    // is the point the letter counts as issued.
    const updated = await this.prisma.offerLetter.update({
      where: { id: letter.id },
      data: { status: letter.status === 'DRAFT' ? 'SENT' : letter.status, issuedAt: letter.issuedAt ?? new Date(), linkSentAt: new Date() },
    });

    this.logger.log(`Offer letter for application ${applicationId} emailed to ${app.email}`);
    return { sent: true, email: app.email, status: updated.status, linkExpiresAt: new Date(Date.now() + OfferLettersService.LINK_DAYS * 86400000) };
  }

  /** Signing links work for this many days after the latest email (8 Dec 2026). */
  static readonly LINK_DAYS = 7;

  /** A link still waiting on the candidate stops working 7 days after it was last sent. */
  private assertLinkActive(letter: { status: string; linkSentAt?: Date | null }) {
    if (letter.status === 'ACCEPTED' || letter.status === 'DECLINED' || !letter.linkSentAt) return;
    const age = Date.now() - new Date(letter.linkSentAt).getTime();
    if (age > OfferLettersService.LINK_DAYS * 86400000) {
      throw new BadRequestException('This offer link has expired. Please ask HR to send you a fresh link.');
    }
  }

  /**
   * Moving a candidate to Offered issues the offer (8 Dec 2026): build the
   * letter and email the signing link (Accept / Decline). Done only once — a
   * letter already sent or signed is left alone; HR can still Resend. A failed
   * email never undoes the move: the reason is returned for HR to see.
   */
  async issueOnOffer(applicationId: number, companyId: number, actorUserId?: number) {
    const existing = await this.prisma.offerLetter.findUnique({ where: { applicationId } });
    if (existing && existing.status !== 'DRAFT') return { auto: false, reason: 'already-sent' };
    try {
      await this.generate(applicationId, companyId);
      const r = await this.sendToCandidate(applicationId, companyId, actorUserId);
      return { auto: true, sent: true, email: r.email };
    } catch (e: any) {
      this.logger.warn(`Auto offer email for application ${applicationId} failed: ${e?.message}`);
      return { auto: true, sent: false, error: e?.response?.message || e?.message || 'Could not send the offer email' };
    }
  }

  async getAccessInfo(token: string) {
    const letter = await this.prisma.offerLetter.findUnique({
      where: { accessToken: token },
      include: { application: { select: { fullName: true, phone: true, job: { select: { title: true } } } } },
    });
    if (!letter) throw new NotFoundException('Offer letter not found');
    this.assertLinkActive(letter);

    const requiresPassword = this.derivePassword(letter.application) !== null;

    return {
      candidateName: letter.application.fullName,
      jobTitle: letter.application.job?.title,
      status: letter.status,
      requiresPassword,
      passwordHint: requiresPassword ? this.passwordHint(letter.application) : null,
      alreadySigned: letter.status === 'ACCEPTED' || letter.status === 'DECLINED',
    };
  }

  /** Verifies the password and records the unlock on the audit trail. */
  async unlock(token: string, password: string) {
    const letter = await this.prisma.offerLetter.findUnique({
      where: { accessToken: token },
      include: { application: { select: { fullName: true, phone: true } } },
    });
    if (!letter) throw new NotFoundException('Offer letter not found');
    this.assertLinkActive(letter);

    const expected = this.derivePassword(letter.application);

    // No derivable password (missing name or phone) -> the link token is the gate.
    if (expected !== null) {
      if (this.normalisePassword(password) !== expected) {
        await this.prisma.offerLetter.update({
          where: { id: letter.id },
          data: { unlockAttempts: { increment: 1 } },
        });
        throw new BadRequestException('That does not match our records. Please check and try again.');
      }
    }

    await this.prisma.offerLetter.update({
      where: { id: letter.id },
      data: {
        unlockedAt: letter.unlockedAt ?? new Date(),
        viewedAt: letter.viewedAt ?? new Date(),
      },
    });

    return { ok: true };
  }

  /**
   * The rendered document for the signing viewer. Served as HTML (not the PDF)
   * so the client can anchor signature fields onto real DOM nodes — the final
   * signed PDF is still produced server-side from this same template.
   */
  async getSigningDocument(token: string, password: string) {
    const letter = await this.prisma.offerLetter.findUnique({
      where: { accessToken: token },
      include: {
        application: {
          include: { job: { include: { company: true } } },
        },
      },
    });
    if (!letter) throw new NotFoundException('Offer letter not found');
    this.assertLinkActive(letter);

    const expected = this.derivePassword(letter.application);
    if (expected !== null && this.normalisePassword(password) !== expected) {
      throw new BadRequestException('Document is locked.');
    }

    const settings = await this.prisma.systemSetting.findUnique({ where: { companyId: letter.companyId } });
    const rendered = await this.generateHtmlFromSettings(
      settings, letter.application, letter.issuedAt || new Date(),
    );

    // The signing page must show the exact same revision as regeneration.  A
    // custom candidate body used to be considered only while creating the PDF,
    // while this live HTML view always went back to the company template. That
    // let a candidate sign terms different from the saved and regenerated
    // document. Keep the letterhead/footer from company settings, but render
    // the saved body and its current salary table when it exists.
    const html = letter.application.offerLetterBody?.trim()
      ? this.applySalaryTable(
          this.printableBody(letter.application.offerLetterBody),
          rendered.salaryTableHtml,
        )
      : rendered.html;
    const signedPdfUrl = letter.status === 'ACCEPTED'
      ? await this.refreshCountersignedPdf(letter.id) || letter.countersignedPdfUrl || letter.pdfUrl
      : letter.countersignedPdfUrl || letter.pdfUrl;

    return {
      html,
      header: rendered.header,
      footer: rendered.footer,
      status: letter.status,
      candidateName: letter.application.fullName,
      jobTitle: letter.application.job?.title,
      companyName: letter.application.job?.company?.name,
      signedPdfUrl,
      respondedAt: letter.respondedAt,
    };
  }

  /**
   * Recreate the signed artifact from the candidate-specific body saved with
   * the application. This also repairs offers signed before that body was used
   * by the PDF generator, without changing the signature metadata itself.
   */
  private async refreshCountersignedPdf(letterId: number): Promise<string | null> {
    const letter = await this.prisma.offerLetter.findUnique({
      where: { id: letterId },
      include: { application: { include: { job: { include: { company: true } } } } },
    });
    if (!letter || letter.status !== 'ACCEPTED' || !letter.signatureName) {
      return letter?.countersignedPdfUrl || null;
    }

    try {
      const settings = await this.prisma.systemSetting.findUnique({ where: { companyId: letter.companyId } });
      const rendered = await this.generateHtmlFromSettings(settings, letter.application, letter.issuedAt || new Date());
      let merged = letter.application.offerLetterBody?.trim()
        ? this.applySalaryTable(this.printableBody(letter.application.offerLetterBody), rendered.salaryTableHtml)
        : rendered.html;
      const signatureMark = letter.signatureImage
        ? `<img src="${letter.signatureImage}" style="max-height:56px;max-width:250px;object-fit:contain;" />`
        : `<span style="font-family:'Brush Script MT',cursive;font-size:26px;color:#1e3a8a;">${letter.signatureName}</span>`;

      merged += `
        <div style="page-break-inside:avoid; margin-top:34px; padding-top:18px; border-top:1px solid #e5e7eb; font-family:'Helvetica Neue',Arial,sans-serif; max-width:760px; margin-left:auto; margin-right:auto;">
          <p style="margin:0 0 14px; font-size:11px; color:#6b7280;">Accepted and electronically signed by the candidate:</p>
          <div style="display:inline-block; min-width:260px;">
            <div style="min-height:58px; display:flex; align-items:flex-end;">${signatureMark}</div>
            <div style="border-top:1px solid #9ca3af; padding-top:6px; margin-top:4px;">
              <p style="margin:0; font-weight:700; font-size:11.5px; color:#111827;">${letter.signatureName}</p>
              <p style="margin:2px 0 0; font-size:10px; color:#6b7280;">Signed ${letter.respondedAt?.toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}</p>
            </div>
          </div>
        </div>`;
      merged += this.buildCertificateOfCompletion({
        signatureName: letter.signatureName,
        signatureMark,
        signedAt: letter.respondedAt,
        issuedAt: letter.issuedAt,
        viewedAt: letter.viewedAt,
        unlockedAt: letter.unlockedAt,
        ip: letter.signatureIp || undefined,
        userAgent: letter.signatureUserAgent || undefined,
        companyName: letter.application.job.company.name,
        candidateEmail: letter.application.email,
        documentTitle: `Offer of Employment — ${letter.application.job.title}`,
        envelopeId: letter.accessToken,
      });
      const { buffer, isPdf } = await this.htmlToPdf(merged, rendered.header, rendered.footer);
      const countersignedPdfUrl = await this.uploadPdf(buffer, isPdf, letter.applicationId);
      if (countersignedPdfUrl) {
        await this.prisma.offerLetter.update({ where: { id: letter.id }, data: { countersignedPdfUrl } });
      }
      return countersignedPdfUrl || letter.countersignedPdfUrl;
    } catch (error) {
      this.logger.error(`Failed to refresh signed offer ${letterId}`, error);
      return letter.countersignedPdfUrl;
    }
  }

  async getByToken(token: string) {
    const letter = await this.prisma.offerLetter.findUnique({
      where: { accessToken: token },
      include: {
        application: {
          select: {
            fullName: true,
            email: true,
            phone: true,
            offeredSalary: true,
            joiningDate: true,
            job: {
              select: {
                title: true,
                type: true,
                workLocationType: true,
                company: {
                  select: {
                    name: true,
                    logoUrl: true,
                    domain: true,
                  },
                },
              },
            },
          },
        },
      },
    });
    if (!letter) throw new NotFoundException('Offer letter not found');
    this.assertLinkActive(letter);
    return letter;
  }

  async respond(
    token: string,
    decision: 'ACCEPTED' | 'DECLINED',
    signatureName?: string,
    ip?: string,
    userAgent?: string,
    signatureImage?: string,
    signatureType?: string,
  ) {
    const letter = await this.prisma.offerLetter.findUnique({ 
      where: { accessToken: token },
      include: { 
        application: { 
          include: { job: { include: { company: true, recruiter: { include: { user: true } } } } } 
        } 
      }
    });
    if (!letter) throw new NotFoundException('Offer letter not found');
    this.assertLinkActive(letter);
    if (letter.status === 'ACCEPTED' || letter.status === 'DECLINED') {
      throw new BadRequestException(`This offer has already been ${letter.status.toLowerCase()}.`);
    }

    if (decision === 'ACCEPTED') {
      if (!signatureName) throw new BadRequestException('A legally binding typed signature is required to accept this offer.');
      
      // Update with signature first
      const updatedLetter = await this.prisma.offerLetter.update({
        where: { id: letter.id },
        data: {
          status: decision,
          respondedAt: new Date(),
          signatureName,
          signatureIp: ip,
          signatureUserAgent: userAgent,
          ...(signatureImage && { signatureImage }),
          ...(signatureType && { signatureType }),
        },
      });

      // Generate Countersigned PDF
      try {
        const settings = await this.prisma.systemSetting.findUnique({ where: { companyId: letter.companyId } });
        const rendered = await this.generateHtmlFromSettings(
          settings,
          letter.application,
          letter.issuedAt || new Date(),
          { signedAt: updatedLetter.respondedAt },
        );
        // The candidate signs the exact body served by getSigningDocument().
        // Never rebuild this from the shared template here: a recruiter may
        // have saved candidate-specific edits, and the signed download must
        // preserve those terms rather than silently reverting to the default.
        let merged = letter.application.offerLetterBody?.trim()
          ? this.applySalaryTable(
              this.printableBody(letter.application.offerLetterBody),
              rendered.salaryTableHtml,
            )
          : rendered.html;

        // Signature block placed on the document itself, then a separate
        // Certificate of Completion page mirroring what DocuSign issues.
        const sigMark = signatureImage
          ? `<img src="${signatureImage}" style="max-height:56px;max-width:250px;object-fit:contain;" />`
          : `<span style="font-family:'Brush Script MT',cursive;font-size:26px;color:#1e3a8a;">${signatureName}</span>`;

        merged += `
        <div style="page-break-inside:avoid; margin-top:34px; padding-top:18px; border-top:1px solid #e5e7eb; font-family:'Helvetica Neue',Arial,sans-serif; max-width:760px; margin-left:auto; margin-right:auto;">
          <p style="margin:0 0 14px; font-size:11px; color:#6b7280;">Accepted and electronically signed by the candidate:</p>
          <div style="display:inline-block; min-width:260px;">
            <div style="min-height:58px; display:flex; align-items:flex-end;">${sigMark}</div>
            <div style="border-top:1px solid #9ca3af; padding-top:6px; margin-top:4px;">
              <p style="margin:0; font-weight:700; font-size:11.5px; color:#111827;">${signatureName}</p>
              <p style="margin:2px 0 0; font-size:10px; color:#6b7280;">Signed ${updatedLetter.respondedAt?.toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}</p>
            </div>
          </div>
        </div>`;

        merged += this.buildCertificateOfCompletion({
          signatureName,
          signatureMark: sigMark,
          signedAt: updatedLetter.respondedAt,
          issuedAt: letter.issuedAt,
          viewedAt: letter.viewedAt,
          unlockedAt: letter.unlockedAt,
          ip,
          userAgent,
          companyName: letter.application.job.company.name,
          candidateEmail: letter.application.email,
          documentTitle: `Offer of Employment — ${letter.application.job.title}`,
          envelopeId: letter.accessToken,
        });

        const { buffer, isPdf } = await this.htmlToPdf(merged, rendered.header, rendered.footer);
        const countersignedPdfUrl = await this.uploadPdf(buffer, isPdf, letter.applicationId);

        if (countersignedPdfUrl) {
          await this.prisma.offerLetter.update({
            where: { id: letter.id },
            data: { countersignedPdfUrl }
          });
        }
      } catch (e) {
        this.logger.error('Failed to generate countersigned PDF', e);
      }

      // A trainee conversion signs into the employee role directly.  The
      // existing account is retained, so deliberately do not invoke the normal
      // candidate onboarding path (it creates a second login and emails fresh
      // credentials).  The promotion is idempotent for a retried sign request.
      let sourceTraineeId: number | null = null;
      try { sourceTraineeId = JSON.parse(letter.application.answers || '{}')?.__traineeConversion?.sourceTraineeId || null; } catch { /* ordinary application */ }
      if (sourceTraineeId) {
        await this.employeesService.promoteTraineeAfterSignedOffer(
          sourceTraineeId,
          letter.applicationId,
          letter.companyId,
        );
      }

      // ─── NOTIFY RECRUITER, HR AND ADMINS ───────────────────────
      // The recruiter alone is not enough: a job may have none, and HR needs to
      // know a signature landed so onboarding can start.
      await this.notifySigningOutcome(letter, 'ACCEPTED');

      return updatedLetter;
    }

    // Handle Decline
    const updatedLetter = await this.prisma.offerLetter.update({
      where: { id: letter.id },
      data: { status: decision, respondedAt: new Date() },
    });

    await this.notifySigningOutcome(letter, 'DECLINED');

    return updatedLetter;
  }

  /**
   * Tell the two parties who act on a signature: the recruiter the job is
   * assigned to, and the company's administrators. Deliberately not every HR
   * user — an unassigned job would otherwise notify nobody, while a large HR
   * team would be spammed on every offer.
   *
   * Recipients are de-duplicated, and each delivery is caught individually so a
   * single bad address can't break the candidate's signing flow.
   */
  private async notifySigningOutcome(letter: any, outcome: 'ACCEPTED' | 'DECLINED') {
    const accepted = outcome === 'ACCEPTED';
    const name = letter.application.fullName;
    const jobTitle = letter.application.job.title;

    const admins = await this.prisma.user.findMany({
      where: {
        companyId: letter.companyId,
        status: { not: 'SUSPENDED' },
        role: { in: ['ADMIN', 'SUPERADMIN'] },
      },
      select: { id: true, email: true },
    });

    const recruiterUser = letter.application.job.recruiter?.user;
    const recipients = new Map<number, string>();
    if (recruiterUser) recipients.set(recruiterUser.id, recruiterUser.email);
    for (const a of admins) recipients.set(a.id, a.email);

    if (!recipients.size) {
      this.logger.warn(`Offer ${outcome} for application ${letter.applicationId}, but the job has no recruiter and the company has no administrator to notify`);
      return;
    }
    if (!recruiterUser) {
      this.logger.warn(`Offer ${outcome} for application ${letter.applicationId}: job "${jobTitle}" has no assigned recruiter, so only administrators were notified`);
    }

    const title = accepted ? 'Offer Accepted' : 'Offer Declined';
    const body = accepted
      ? `${name} has signed and accepted the offer for ${jobTitle}.`
      : `${name} has declined the offer for ${jobTitle}.`;
    const link = `/recruitment/candidates?applicationId=${letter.applicationId}`;

    for (const [userId, email] of recipients) {
      await this.notificationsService.createNotification(
        userId, title, body, accepted ? 'SUCCESS' : 'WARNING', link, letter.companyId,
      ).catch(e => this.logger.error(`In-app notification failed for user ${userId}`, e));

      const send = accepted
        ? this.mailService.sendOfferAcceptedEmail(email, name, jobTitle, letter.applicationId)
        : this.mailService.sendOfferDeclinedEmail(email, name, jobTitle, letter.applicationId);
      await send.catch(e => this.logger.error(`Notification email failed for ${email}`, e));
    }

    this.logger.log(`Offer ${outcome} for application ${letter.applicationId}: notified ${recipients.size} recipient(s)`);
  }
  private async generateHtmlFromSettings(
    settings: any,
    application: any,
    issuedDate?: Date,
    opts?: { keepSalaryTableToken?: boolean; signedAt?: Date | null },
  ): Promise<{ html: string; header: string; footer: string; salaryTableHtml: string }> {
    const company = application.job.company;
    const cfg = { ...CONFIG_DEFAULTS, ...((settings?.offerLetterConfig as OfferLetterConfig) || {}) };

    const fmtDate = (d?: Date | null) =>
      d ? new Date(d).toLocaleDateString('en-IN', { day: '2-digit', month: '2-digit', year: 'numeric' }) : '';

    const annualCtc = Number(application.offeredSalary) || 0;
    // Variable pay is per offer (8 Dec 2026), falling back to the company default; 0 = all fixed.
    const rawPct = application.compensationStructure?.variablePayPercent ?? cfg.variablePayPercent ?? 20;
    const variablePct = Math.max(0, Math.min(100, Number(rawPct) || 0));
    const variableAnnual = Math.round(annualCtc * variablePct / 100);
    const fixedAnnual = annualCtc - variableAnnual;
    // The Compensation Annexure wins when somebody has tailored it.
    //
    // The letter used to derive its own table from the company percentages and
    // ignore the annexure entirely, so a recruiter who adjusted a candidate's
    // structure ended up issuing two documents that disagreed about the same
    // salary. The annexure is the one a human edited, so it is the one that
    // decides; the percentage split remains the fallback for candidates nobody
    // has customised.
    const breakup = annualCtc > 0
      ? this.withVariableRow(
          this.buildBreakupFromStructure(application.compensationStructure, fixedAnnual)
            ?? this.buildSalaryBreakup(fixedAnnual, cfg),
          annualCtc, variableAnnual, variablePct)
      : [];

    // Signatory: the employee picked at generation, remembered per company.
    let signer: any = null;
    if (cfg.signatoryEmployeeId) {
      signer = await this.prisma.employee.findFirst({
        where: { id: Number(cfg.signatoryEmployeeId), companyId: company.id },
        select: { firstName: true, lastName: true, designation: { select: { name: true } } },
      });
    }
    // Point 5 (9 Dec 2026): nobody picked yet → Shaila Badar signs by default.
    if (!signer) {
      signer = await this.prisma.employee.findFirst({
        where: { companyId: company.id, firstName: { equals: 'Shaila', mode: 'insensitive' }, lastName: { equals: 'Badar', mode: 'insensitive' } },
        select: { firstName: true, lastName: true, designation: { select: { name: true } } },
      });
    }
    const stampUri = await this.getLogoDataUri(settings?.ceoStampUrl || settings?.quotationSignatureUrl || null);

    // Flat scalars so a .docx template can lay out its own annexure table.
    const salaryFields: Record<string, string> = {};
    breakup.forEach((r, i) => {
      salaryFields[`salaryRow${i + 1}Label`] = r.label;
      salaryFields[`salaryRow${i + 1}Monthly`] = this.inr(r.monthly);
      salaryFields[`salaryRow${i + 1}Annual`] = this.inr(r.annual);
    });

    const fields: Record<string, string> = {
      // Identity
      companyName: company.name,
      legalEntityName: cfg.legalEntityName || company.name,
      cin: cfg.cin || '',
      tagline: cfg.tagline || '',
      officeAddress: cfg.officeAddress || '',
      contactPhone: cfg.contactPhone || '',
      contactEmail: cfg.contactEmail || '',
      website: cfg.website || '',

      // Candidate
      candidateName: application.fullName,
      candidateAddress: application.address || application.currentLocation || '',
      candidateEmail: application.email || '',
      candidatePhone: application.phone || '',

      // Offer
      jobTitle: application.job.title,
      offeredSalary: annualCtc > 0 ? `INR ${this.inr(annualCtc)}/- CTC` : 'as discussed',
      annualCtc: this.inr(annualCtc),
      monthlyCtc: this.inr(annualCtc / 12),
      // Fixed/variable split, for templates that state one explicitly.
      fixedCtc: this.inr(fixedAnnual),
      variableCtc: this.inr(variableAnnual),
      fixedPercent: String(100 - variablePct),
      variablePercent: String(variablePct),
      payMixSentence: variablePct > 0 && annualCtc > 0
        ? `, comprising a fixed component of <strong>INR ${this.inr(fixedAnnual)}/-</strong> (${100 - variablePct}%) and a variable, performance-linked component of up to <strong>INR ${this.inr(variableAnnual)}/-</strong> (${variablePct}%), payable based on your individual and Company performance, reviewed half-yearly.`
        : '.',
      signatoryName: signer ? [signer.firstName, signer.lastName].filter(Boolean).join(' ') : '',
      signatoryDesignation: signer?.designation?.name || '',
      signatoryStamp: stampUri
        ? `<div style="margin:2px 0 4px;"><img src="${stampUri}" style="max-height:70px;max-width:180px;object-fit:contain;" /></div>`
        : '<div style="height:40px;"></div>',
      signedDate: opts?.signedAt ? fmtDate(opts.signedAt) : '____________________',
      issuedDate: fmtDate(issuedDate || new Date()),
      // Falls back to a readable phrase so a letter issued before the joining date
      // is agreed still reads correctly ("join on your date of joining at 9:30 AM").
      joiningDate: application.joiningDate ? fmtDate(application.joiningDate) : 'your date of joining',
      reportingTime: cfg.reportingTime,

      // Policy constants
      probationMonths: String(cfg.probationMonths),
      probationNoticeMonths: String(cfg.probationNoticeMonths),
      noticePeriodMonths: String(cfg.noticePeriodMonths),
      terminationNoticeMonths: String(cfg.terminationNoticeMonths),
      bondMonths: String(cfg.bondMonths),
      liquidatedDamages: this.inr(cfg.liquidatedDamages),
      casualLeaveDays: String(cfg.casualLeaveDays),
      sickLeaveDays: String(cfg.sickLeaveDays),
      workingHoursText: cfg.workingHoursText,
      monthlyWorkHours: String(cfg.monthlyWorkHours),
      healthCoverAmount: this.inr(cfg.healthCoverAmount),
      healthCoverAmountAlt: this.inr(cfg.healthCoverAmountAlt),
      costRecoveryFullMonths: String(cfg.costRecoveryFullMonths),
      costRecoveryHalfMonths: String(cfg.costRecoveryHalfMonths),
      costRecoveryHalfPercent: String(cfg.costRecoveryHalfPercent),
      trainingBondMonths: String(cfg.trainingBondMonths),

      ...salaryFields,
    };

    const logoDataUri = await this.getLogoDataUri(company?.logoUrl);
    const header = this.buildHeaderHtml(company, cfg, logoDataUri);
    const footer = this.buildFooterHtml(cfg);

    if (settings?.offerLetterTemplateDocxUrl) {
      try {
        const response = await axios.get(signIkUrl(settings.offerLetterTemplateDocxUrl), { responseType: 'arraybuffer' });
        const zip = new PizZip(response.data);
        // Docxtemplater defaults to single-brace {field} delimiters, but the whole
        // product (System Settings help text, the HTML template path) documents
        // {{field}}. Align the .docx engine with that so one syntax works everywhere.
        const doc = new Docxtemplater(zip, {
          paragraphLoop: true,
          linebreaks: true,
          delimiters: { start: '{{', end: '}}' },
        });

        doc.render(fields);
        
        const buf = doc.getZip().generate({ type: 'nodebuffer' });
        const result = await mammoth.convertToHtml({ buffer: buf });
        
        // mammoth emits semantic HTML only — Word headers/footers, fonts and table
        // borders are dropped. The letterhead is re-applied via the Puppeteer header
        // and footer templates so a .docx upload still comes out branded.
        return {
          html: `<div style="font-family: Arial, sans-serif; color: #172b4d; font-size: 12px; line-height: 1.6;">${result.value}</div>`,
          header,
          footer,
          salaryTableHtml: '',
        };
      } catch (err) {
        this.logger.error('Failed to process .docx template, falling back to HTML', err);
      }
    }

    // A Letter Template flagged for offer letters wins over the standalone HTML
    // kept in settings, so both systems share one editable source.
    const chosen = await this.prisma.letterTemplate.findFirst({
      where: { companyId: company.id, useForOfferLetter: true, isActive: true },
      select: { body: true },
    });
    const templateHtml = chosen?.body || settings?.offerLetterTemplateHtml || DEFAULT_OFFER_LETTER_TEMPLATE;
    const merged = this.mergeTemplate(templateHtml, fields);

    // The salary annexure is always part of the offer letter (4 Nov 2026: the
    // per-candidate switch was removed — it was off by default and letters went
    // out without their salary table).
    const omitAnnexure = false;
    const salaryTableHtml = omitAnnexure
      ? ''
      : breakup.length
        ? this.renderSalaryTable(breakup)
        : '<p><em>Salary details to be shared separately.</em></p>';
    // The table is HTML, so it is substituted after the plain scalar merge — in
    // both syntaxes, since a Letter Template uses ##TAGS##.
    // When the caller is going to hand this to an editor, the token stays put:
    // the annexure is a table, editors that cannot represent one silently drop
    // it, and a salary annexure that disappears because of a rich-text format
    // is not an acceptable failure for a legal document. Substituting at
    // generation instead also keeps the table live — it reflects the current
    // compensation structure rather than whatever was frozen in at edit time.
    const tableReplacement = opts?.keepSalaryTableToken
      ? SALARY_TABLE_TOKEN
      : salaryTableHtml;

    let withTable = merged
      .replace(/{{\s*salaryTable\s*}}/g, tableReplacement)
      .split('##SALARY_TABLE##').join(tableReplacement);

    // A template with no placeholder printed no annexure at all — the live
    // "Offer Letter" template is one. Same rule as an edited body
    // (applySalaryTable): a misplaced annexure beats a vanished one.
    if (withTable === merged && !omitAnnexure) {
      const section = `<section class="ol-annexure">
        <div class="ol-annexure-title">Annexure – I</div>
        <div class="ol-annexure-sub">Compensation Structure</div>
        ${tableReplacement}
        <p class="ol-annexure-note">All amounts in Indian Rupees. Income tax (TDS) and other statutory deductions are as per the law in force and the tax regime you choose.</p>
      </section>`;
      // A template that has its own "Annexure I" heading (e.g. "#Annexure I")
      // gets the table there, in place of the heading and the blank lines under
      // it. Otherwise it goes on its own page at the end.
      const heading = /(?:<p[^>]*>(?:\s|&nbsp;|<br\s*\/?>|<\/?(?:strong|b|em|u|span)[^>]*>)*<\/p>\s*)*<(p|h[1-6]|div)[^>]*>(?:\s|&nbsp;|<\/?(?:strong|b|em|u|span)[^>]*>)*#?\s*Annexure\s*(?:[-–—]\s*)?(?:I|1)\b\s*[:.]?(?:\s|&nbsp;|<\/?(?:strong|b|em|u|span)[^>]*>)*<\/\1>(?:\s*<p[^>]*>(?:\s|&nbsp;|<br\s*\/?>)*<\/p>)*/i;
      if (heading.test(merged)) {
        withTable = merged.replace(heading, section);
      } else {
        this.logger.warn('Offer letter template has no salary-table placeholder; appending the annexure at the end.');
        withTable = `${merged}${section}`;
      }
    }

    return { html: withTable, header, footer, salaryTableHtml };
  }

  /**
   * Puppeteer renders headerTemplate/footerTemplate in an isolated context with no
   * network access, so a remote <img src="https://…"> silently fails and shows a
   * broken-image icon on every page. Inlining the logo as a data URI is the only
   * reliable way to get it into the running header. Cached per URL since a single
   * letter render would otherwise refetch it, and it rarely changes.
   */
  private logoCache = new Map<string, string | null>();

  private async getLogoDataUri(logoUrl?: string | null): Promise<string | null> {
    if (!logoUrl) return null;
    if (logoUrl.startsWith('data:')) return logoUrl;      // already inlined
    if (this.logoCache.has(logoUrl)) return this.logoCache.get(logoUrl)!;

    try {
      const res = await axios.get(signIkUrl(logoUrl), { responseType: 'arraybuffer', timeout: 8000 });
      const mime = res.headers['content-type'] || 'image/png';
      const dataUri = `data:${mime};base64,${Buffer.from(res.data).toString('base64')}`;
      this.logoCache.set(logoUrl, dataUri);
      return dataUri;
    } catch (err: any) {
      // Non-fatal: the header falls back to the company name in text.
      this.logger.warn(`Could not inline company logo for the offer letter header: ${err.message}`);
      this.logoCache.set(logoUrl, null);
      return null;
    }
  }

  /**
   * Certificate of Completion — the audit page an e-sign platform appends after
   * signing. Records the envelope id, the signer, their adopted signature, and
   * the timestamped event history (sent → opened → signed) with IP and device.
   */
  private buildCertificateOfCompletion(d: {
    signatureName?: string;
    signatureMark: string;
    signedAt?: Date | null;
    issuedAt?: Date | null;
    viewedAt?: Date | null;
    unlockedAt?: Date | null;
    ip?: string;
    userAgent?: string;
    companyName: string;
    candidateEmail?: string | null;
    documentTitle: string;
    envelopeId: string;
  }): string {
    const ts = (v?: Date | null) =>
      v ? new Date(v).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'medium' }) : '—';

    const event = (label: string, when?: Date | null, detail = '') => `
      <tr>
        <td style="padding:9px 12px;border-bottom:1px solid #f3f4f6;font-weight:600;color:#111827;white-space:nowrap;">${label}</td>
        <td style="padding:9px 12px;border-bottom:1px solid #f3f4f6;color:#374151;white-space:nowrap;">${ts(when)}</td>
        <td style="padding:9px 12px;border-bottom:1px solid #f3f4f6;color:#6b7280;">${detail}</td>
      </tr>`;

    const meta = (label: string, value: string) => `
      <tr>
        <td style="padding:7px 0;color:#6b7280;width:150px;vertical-align:top;">${label}</td>
        <td style="padding:7px 0;color:#111827;font-weight:600;word-break:break-word;">${value || '—'}</td>
      </tr>`;

    return `
    <div style="page-break-before:always; font-family:'Helvetica Neue',Arial,sans-serif; max-width:760px; margin:0 auto; color:#1f2937; font-size:11px;">

      <div style="border-left:3px solid #ff5500; padding-left:12px; margin-bottom:18px;">
        <h3 style="font-size:13px; margin:0 0 3px; color:#111827; text-transform:uppercase; letter-spacing:0.07em;">Certificate of Completion</h3>
        <p style="margin:0; color:#6b7280; font-size:10.5px;">Electronic signature audit record</p>
      </div>

      <table style="width:100%; border-collapse:collapse; margin-bottom:20px; font-size:10.5px;">
        ${meta('Envelope ID', d.envelopeId)}
        ${meta('Document', d.documentTitle)}
        ${meta('Issued by', d.companyName)}
        ${meta('Signer', `${d.signatureName || '—'}${d.candidateEmail ? ` &lt;${d.candidateEmail}&gt;` : ''}`)}
        ${meta('Status', 'Completed — signed and accepted')}
      </table>

      <div style="border:1px solid #e5e7eb; border-radius:6px; padding:14px 16px; margin-bottom:20px; page-break-inside:avoid;">
        <p style="margin:0 0 10px; font-size:9.5px; text-transform:uppercase; letter-spacing:0.07em; color:#6b7280; font-weight:700;">Adopted signature</p>
        <div style="min-height:56px; display:flex; align-items:flex-end;">${d.signatureMark}</div>
        <div style="border-top:1px solid #d1d5db; margin-top:6px; padding-top:6px;">
          <p style="margin:0; font-weight:700; color:#111827;">${d.signatureName || ''}</p>
        </div>
      </div>

      <p style="margin:0 0 8px; font-size:9.5px; text-transform:uppercase; letter-spacing:0.07em; color:#6b7280; font-weight:700;">Event history</p>
      <table style="width:100%; border-collapse:collapse; border:1px solid #e5e7eb; font-size:10.5px;">
        <thead>
          <tr style="background:#f9fafb;">
            <th style="padding:9px 12px;text-align:left;border-bottom:2px solid #ff5500;font-size:9.5px;text-transform:uppercase;letter-spacing:0.06em;color:#6b7280;">Event</th>
            <th style="padding:9px 12px;text-align:left;border-bottom:2px solid #ff5500;font-size:9.5px;text-transform:uppercase;letter-spacing:0.06em;color:#6b7280;">Timestamp</th>
            <th style="padding:9px 12px;text-align:left;border-bottom:2px solid #ff5500;font-size:9.5px;text-transform:uppercase;letter-spacing:0.06em;color:#6b7280;">Details</th>
          </tr>
        </thead>
        <tbody>
          ${event('Envelope sent', d.issuedAt, 'Offer letter issued to candidate')}
          ${event('Identity verified', d.unlockedAt, 'Document password accepted')}
          ${event('Document viewed', d.viewedAt, 'Opened in signing session')}
          ${event('Signed &amp; accepted', d.signedAt, `IP ${d.ip || 'unknown'}`)}
        </tbody>
      </table>

      <p style="margin:14px 0 0; font-size:9px; color:#9ca3af; line-height:1.6;">
        Signing device: ${d.userAgent || 'Unknown'}
      </p>
      <p style="margin:8px 0 0; font-size:9px; color:#9ca3af; line-height:1.6;">
        This certificate is generated by ${d.companyName} and forms part of the signed record. The
        electronic signature above was applied by the named signer and is legally binding.
      </p>
    </div>`;
  }

  private buildHeaderHtml(company: any, cfg: any, logoDataUri?: string | null): string {
    const logo = logoDataUri
      ? `<img src="${logoDataUri}" style="height:38px;object-fit:contain;" />`
      : `<span style="font-size:15px;font-weight:700;color:#0f172a;">${company?.name || ''}</span>`;

    return `<div style="width:100%;font-family:Arial,sans-serif;padding:0 10mm;box-sizing:border-box;">
      <div style="display:flex;align-items:center;justify-content:space-between;padding-bottom:7px;">
        <div>${logo}</div>
        <div style="font-size:8px;color:#9ca3af;text-align:right;letter-spacing:0.04em;">${cfg.tagline || ''}</div>
      </div>
    </div>`;
  }

  private buildFooterHtml(cfg: any): string {
    const line1 = [cfg.legalEntityName, cfg.cin ? `CIN No. ${cfg.cin}` : '']
      .filter(Boolean)
      .join('&nbsp;&nbsp;|&nbsp;&nbsp;');
    const line2 = [cfg.contactPhone, cfg.website, cfg.contactEmail].filter(Boolean).join('&nbsp;&nbsp;|&nbsp;&nbsp;');

    return `<div style="width:100%;font-family:Arial,sans-serif;padding:0 10mm;box-sizing:border-box;font-size:7.5px;color:#475569;">
      <div style="border-top:1px solid #cbd5e1;padding-top:5px;text-align:center;">
        <div style="font-weight:700;">${line1}</div>
        <div style="margin-top:2px;">${line2}</div>
        <div style="margin-top:2px;color:#94a3b8;">${cfg.officeAddress || ''}</div>
        <div style="margin-top:3px;color:#94a3b8;">Page <span class="pageNumber"></span> of <span class="totalPages"></span></div>
      </div>
    </div>`;
  }
  /**
   * Letter Templates address the recipient with the same ##EMPLOYEE_*## tags they
   * use for staff — a candidate is simply the not-yet-hired employee — so those
   * map onto the candidate fields here. This is what lets one template serve both
   * the signed offer flow and post-hire letters.
   */
  private static readonly HASH_TAG_FIELDS: Record<string, string> = {
    '##EMPLOYEE_NAME##': 'candidateName',
    '##CANDIDATE_NAME##': 'candidateName',
    '##EMPLOYEE_ADDRESS##': 'candidateAddress',
    '##EMPLOYEE_EMAIL##': 'candidateEmail',
    '##EMPLOYEE_MOBILE##': 'candidatePhone',
    '##EMPLOYEE_DESIGNATION##': 'jobTitle',
    '##EMPLOYEE_JOINING_DATE##': 'joiningDate',
    '##COMPANY_NAME##': 'companyName',
    '##CONTACT_ADDRESS##': 'officeAddress',
    '##CURRENT_DATE##': 'issuedDate',
    '##OFFERED_CTC##': 'offeredSalary',
    '##ANNUAL_CTC##': 'annualCtc',
    '##MONTHLY_CTC##': 'monthlyCtc',
    '##FIXED_CTC##': 'fixedCtc',
    '##VARIABLE_CTC##': 'variableCtc',
    '##FIXED_PERCENT##': 'fixedPercent',
    '##VARIABLE_PERCENT##': 'variablePercent',
    // Added 8 Dec 2026 for the sign-off, pay split and acceptance date.
    '##PAY_MIX##': 'payMixSentence',
    '##SIGNATORY##': 'signatoryName',
    '##SIGNATORY_DESIGNATION##': 'signatoryDesignation',
    '##SIGNATORY_STAMP##': 'signatoryStamp',
    '##SIGNED_DATE##': 'signedDate',
    '##LEGAL_ENTITY##': 'legalEntityName',
    '##HEALTH_COVER##': 'healthCoverAmount',
    '##NOTICE_MONTHS##': 'noticePeriodMonths',
    '##JOINING_DATE##': 'joiningDate',
    '##REPORTING_TIME##': 'reportingTime',
    // Worksuite's own convention for "type the date in by hand". Templates
    // imported from there carry it literally, so resolve it like a tag.
    'XXXDATEXXX': 'joiningDate',
    // No employee record exists yet, so these have nothing to resolve to.
    '##EMPLOYEE_ID##': '',
    '##EMPLOYEE_DEPARTMENT##': '',
  };

  private mergeTemplate(html: string, fields: Record<string, string>): string {
    let out = html;
    for (const [key, value] of Object.entries(fields)) {
      out = out.replace(new RegExp(`{{\\s*${key}\\s*}}`, 'g'), value);
    }
    // Then the ##TAG## dialect used by Letter Templates.
    for (const [tag, field] of Object.entries(OfferLettersService.HASH_TAG_FIELDS)) {
      out = out.split(tag).join(field ? (fields[field] ?? '') : '');
    }
    return out;
  }

  private inr(n: number): string {
    return new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 }).format(Math.round(n || 0));
  }

  /**
   * Derives the full CTC → net-take-home breakup shown in the offer letter annexure.
   *
   * Balancing works the way payroll sheets do: Gross is whatever remains of CTC after
   * the employer's PF contribution, and "Other Allowance" absorbs the difference so the
   * component rows always sum exactly to Gross.
   */
  /**
   * The annexure's saved components as letter rows, or null when there is no
   * saved structure and the caller should fall back to the percentage split.
   *
   * Excluded components are dropped rather than shown at zero: the annexure
   * keeps a toggled-off row so its amount survives for later, but that is
   * editor state and has no business appearing in a legal document.
   *
   * The BALANCER row is not persisted — the annexure re-derives it on load —
   * so it is re-derived here too, or the letter would total short of the CTC.
   */
  private buildBreakupFromStructure(structure: any, annualCtc: number): SalaryRow[] | null {
    const components = structure?.components;
    if (!Array.isArray(components) || components.length === 0) return null;

    const included = components.filter((c: any) => c?.included !== false && c?.kind !== 'BALANCER');
    if (!included.length) return null;

    const row = (label: string, monthly: number, opts: Partial<SalaryRow> = {}): SalaryRow => ({
      label, monthly, annual: monthly * 12, ...opts,
    });

    const monthlyCtc = annualCtc / 12;
    const earnings = included.filter((c: any) => c.group === 'EARNINGS' || !c.group);
    const contributions = included.filter((c: any) => c.group === 'DEDUCTIONS');
    const withheld = included.filter((c: any) => c.group === 'EMPLOYEE_DEDUCTIONS');

    // Employee deductions sit inside gross, so they play no part in reaching
    // the CTC the balancer fills.
    const fixedTotal = [...earnings, ...contributions]
      .reduce((sum: number, c: any) => sum + (Number(c.monthly) || 0), 0);
    // Auto-balancing can be switched off on the annexure (11 Nov 2026).
    let balance = structure?.noBalancer ? 0 : Math.max(0, Math.round(monthlyCtc - fixedTotal));

    const rows: SalaryRow[] = [row('CTC', monthlyCtc, { emphasis: true, group: true })];
    rows[0].annual = annualCtc;
    const earnRows = earnings.map((c: any) => row(String(c.name), Number(c.monthly) || 0));
    // A few rupees of rounding is folded into the largest earning instead of a ₹1 row.
    if (balance > 0 && balance < 50 && earnRows.length) {
      const big = earnRows.reduce((a, b) => (b.monthly > a.monthly ? b : a));
      big.monthly += balance; big.annual = big.monthly * 12; balance = 0;
    }
    rows.push(...earnRows);
    if (balance > 0) rows.push(row('Other Allowance', balance));
    // Annual column reconciles exactly to the CTC: the last earning absorbs the rounding.
    if (!structure?.noBalancer) {
      const contribAnnual = contributions.reduce((sum: number, c: any) => sum + (Number(c.monthly) || 0) * 12, 0);
      const earnAnnual = rows.slice(1).reduce((sum, r) => sum + r.annual, 0);
      const drift = annualCtc - contribAnnual - earnAnnual;
      if (drift !== 0 && Math.abs(drift) <= 600 && rows.length > 1) rows[rows.length - 1].annual += drift;
    }

    const grossMonthly = rows.slice(1).reduce((sum, r) => sum + r.monthly, 0);
    const grossRow = row('Gross Salary', grossMonthly, { emphasis: true, group: true });
    grossRow.annual = rows.slice(1).reduce((sum, r) => sum + r.annual, 0);
    rows.push(grossRow);

    contributions.forEach((c: any) => rows.push(row(String(c.name), Number(c.monthly) || 0)));

    if (withheld.length) {
      withheld.forEach((c: any) => rows.push(row(String(c.name), Number(c.monthly) || 0)));
      const netMonthly = Math.max(
        0,
        grossMonthly - withheld.reduce((sum: number, c: any) => sum + (Number(c.monthly) || 0), 0),
      );
      rows.push(row('Net Take Home Salary', netMonthly, { emphasis: true }));
    }

    return rows;
  }

  /**
   * ESIC applies only up to a statutory monthly wage ceiling.
   *
   * Above it neither side contributes, which is why the company's own
   * structure sheet shows a dash rather than a figure on both ESIC lines for
   * salaries of this size. Encoded rather than left to the recruiter, because
   * a number typed into an inapplicable row is a wrong annexure.
   */
  private static readonly ESIC_WAGE_CEILING = 21000;

  /**
   * The company's standard salary structure, as annexure components.
   *
   * One model, two documents. The offer letter's table and the Compensation
   * Annexure used to derive salaries from different settings — the letter from
   * offerLetterConfig, the annexure from payrollSettings — so the same
   * candidate had two different Employer PF figures depending on which
   * document you opened. This is the shared definition; the annexure seeds
   * from it and the recruiter edits from there.
   *
   * "Other Allowance" is not returned: it is the balancing row, derived last
   * so the components always reconcile to the offered CTC.
   */
  async defaultAnnexureComponents(companyId: number, annualCtc: number) {
    const settings = await this.prisma.systemSetting.findUnique({ where: { companyId } });
    const cfg = { ...CONFIG_DEFAULTS, ...((settings?.offerLetterConfig as OfferLetterConfig) || {}) };

    const monthlyCtc = annualCtc / 12;
    const basic = Math.round(monthlyCtc * (cfg.basicPercentOfCtc / 100));
    const hra = Math.round(basic * (cfg.hraPercentOfBasic / 100));
    const employerPf = Math.round(cfg.pfBase * (cfg.pfPercent / 100));
    const employeePf = Math.round(cfg.pfBase * (cfg.pfPercent / 100));

    // Gross is what is left of the CTC once the employer's own contributions
    // are taken out of it — the structure sheet's "CTC − Employer PF".
    const grossApprox = monthlyCtc - employerPf;
    const esicApplies = grossApprox <= OfferLettersService.ESIC_WAGE_CEILING;
    const employerEsic = esicApplies ? Math.round(basic * (cfg.employerEsicPercent / 100)) : 0;
    const employeeEsic = esicApplies ? Math.round(basic * (cfg.employeeEsicPercent / 100)) : 0;

    return [
      { id: 'basic', name: `Basic Salary (${cfg.basicPercentOfCtc}% of CTC)`, group: 'EARNINGS', kind: 'FIXED', monthly: basic },
      { id: 'hra', name: `House Rent Allowance – HRA (${cfg.hraPercentOfBasic}% of Basic)`, group: 'EARNINGS', kind: 'FIXED', monthly: hra },
      { id: 'travelling', name: 'Travelling Allowance', group: 'EARNINGS', kind: 'FIXED', monthly: cfg.travellingAllowance },
      { id: 'medical', name: 'Medical Allowance', group: 'EARNINGS', kind: 'FIXED', monthly: cfg.medicalAllowance },
      { id: 'employer-pf', name: `Employer PF (${cfg.pfPercent}% of PF Base)`, group: 'DEDUCTIONS', kind: 'FIXED', monthly: employerPf },
      { id: 'employer-esic', name: `Employer ESIC (${cfg.employerEsicPercent}%)`, group: 'DEDUCTIONS', kind: 'FIXED', monthly: employerEsic },
      { id: 'employee-pf', name: `Employee PF (${cfg.pfPercent}% of PF Base)`, group: 'EMPLOYEE_DEDUCTIONS', kind: 'FIXED', monthly: employeePf },
      { id: 'employee-esic', name: `Employee ESIC (${cfg.employeeEsicPercent}%)`, group: 'EMPLOYEE_DEDUCTIONS', kind: 'FIXED', monthly: employeeEsic },
    ];
  }

  /**
   * A salary breakup built for the full CTC cannot sit under a Fixed CTC that
   * leaves room for variable pay — the letter would add up to more than the
   * offer. Stop with a clear message instead (8 Dec 2026).
   */
  private assertStructureFitsFixed(settings: any, application: any) {
    const cs = application.compensationStructure;
    const annualCtc = Number(application.offeredSalary) || 0;
    if (!Array.isArray(cs?.components) || !annualCtc) return;
    const cfg = { ...CONFIG_DEFAULTS, ...((settings?.offerLetterConfig as OfferLetterConfig) || {}) };
    const pct = Math.max(0, Math.min(100, Number(cs.variablePayPercent ?? cfg.variablePayPercent ?? 20) || 0));
    if (!pct) return;
    const fixedMonthly = Math.round((annualCtc - Math.round(annualCtc * pct / 100)) / 12);
    const used = cs.components
      .filter((c: any) => c?.included !== false && c?.kind !== 'BALANCER' && c?.group !== 'EMPLOYEE_DEDUCTIONS')
      .reduce((sum: number, c: any) => sum + (Number(c.monthly) || 0), 0);
    if (used > fixedMonthly + 50) {
      throw new BadRequestException(
        `The salary breakup adds up to INR ${this.inr(used)}/month, but with ${pct}% variable pay the fixed part is only INR ${this.inr(fixedMonthly)}/month. ` +
        `Set variable pay to 0%, or lower the breakup (for example Other Allowance) in the CTC structure and generate again.`,
      );
    }
  }

  /**
   * Adds the variable pay to the annexure (8 Dec 2026). The rows above are the
   * fixed part; the CTC row becomes "Fixed CTC" and a variable row plus a total
   * CTC row follow, so the table adds up to the CTC the letter states.
   */
  private withVariableRow(rows: SalaryRow[], annualCtc: number, variableAnnual: number, pct: number): SalaryRow[] {
    if (!variableAnnual || !rows.length) return rows;
    const out = rows.map(r => ({ ...r }));
    if (out[0].label === 'CTC') out[0].label = 'Fixed CTC';
    out.push(
      { label: `Variable Pay (${pct}% of CTC, performance-linked, annual)`, monthly: variableAnnual / 12, annual: variableAnnual },
      { label: 'Total CTC (Fixed + Variable)', monthly: annualCtc / 12, annual: annualCtc, emphasis: true, group: true },
    );
    return out;
  }

  private buildSalaryBreakup(annualCtc: number, cfg: Required<OfferLetterConfig> | any): SalaryRow[] {
    const monthlyCtc = annualCtc / 12;

    const basic = monthlyCtc * (cfg.basicPercentOfCtc / 100);
    const hra = basic * (cfg.hraPercentOfBasic / 100);
    const ta = cfg.travellingAllowance;
    const medical = cfg.medicalAllowance;

    const employerPf = cfg.pfBase * (cfg.pfPercent / 100);
    const employerEsic = basic * (cfg.employerEsicPercent / 100);

    const gross = monthlyCtc - employerPf;
    const other = gross - basic - hra - ta - medical;

    const employeePf = cfg.pfBase * (cfg.pfPercent / 100);
    const employeeEsic = basic * (cfg.employeeEsicPercent / 100);
    const net = gross - employeePf - employeeEsic;

    const row = (label: string, monthly: number, opts: Partial<SalaryRow> = {}): SalaryRow => ({
      label,
      monthly,
      annual: monthly * 12,
      ...opts,
    });

    return [
      row('CTC', monthlyCtc, { emphasis: true }),
      row(`Employer PF (${cfg.pfPercent}% of PF Base)`, employerPf),
      row(`Employer ESIC (${cfg.employerEsicPercent}%)`, employerEsic, { group: true }),
      row(`Basic Salary (${cfg.basicPercentOfCtc}% of CTC)`, basic),
      row(`House Rent Allowance – HRA (${cfg.hraPercentOfBasic}% of Basic)`, hra),
      row('Travelling Allowance', ta),
      row('Medical Allowance', medical),
      row('Other Allowance (Balancing)', other),
      row('Gross Salary', gross, { emphasis: true, group: true }),
      row(`Employee PF (${cfg.pfPercent}% of PF Base)`, employeePf),
      row(`Employee ESIC (${cfg.employeeEsicPercent}%)`, employeeEsic),
      row('Net Take Home Salary', net, { emphasis: true }),
    ];
  }

  private renderSalaryTable(rows: SalaryRow[]): string {
    const body = rows
      .map((r, i) => {
        // Emphasis rows (CTC / Gross / Net) get a tinted band; the rest alternate
        // subtly so long numeric columns stay easy to track across.
        const bg = r.emphasis ? 'background:#fff7ed;' : (i % 2 ? 'background:#fafafa;' : '');
        const weight = r.emphasis ? 'font-weight:700;color:#111827;' : 'color:#374151;';
        const border = r.group
          ? 'border-bottom:1.5px solid #d1d5db;'
          : 'border-bottom:1px solid #f3f4f6;';
        const num = 'text-align:right;font-variant-numeric:tabular-nums;';
        return `<tr style="${bg}">
          <td style="padding:8px 12px;${border}${weight}">${r.label}</td>
          <td style="padding:8px 12px;${border}${weight}${num}">${this.inr(r.monthly)}</td>
          <td style="padding:8px 12px;${border}${weight}${num}">${this.inr(r.annual)}</td>
        </tr>`;
      })
      .join('');

    const th = 'padding:9px 12px;border-bottom:2px solid #ff5500;font-size:9.5px;'
      + 'text-transform:uppercase;letter-spacing:0.07em;color:#6b7280;font-weight:700;';

    return `<table style="width:100%;border-collapse:collapse;font-size:10.5px;margin-top:12px;
        border:1px solid #e5e7eb;border-radius:6px;overflow:hidden;page-break-inside:avoid;">
      <thead>
        <tr style="background:#f9fafb;">
          <th style="${th}text-align:left;">Component</th>
          <th style="${th}text-align:right;width:105px;">Monthly (₹)</th>
          <th style="${th}text-align:right;width:105px;">Annual (₹)</th>
        </tr>
      </thead>
      <tbody>${body}</tbody>
    </table>`;
  }

  /**
   * The page the letter sits on: A4 sheet with margins and readable type, the
   * company logo as a faint watermark on every page, and the annexure on its
   * own page. For PDF the letterhead/footer come from Puppeteer's templates
   * (pass inlineFooter null); for the HTML fallback they are put on the sheet.
   */
  private letterShell(body: string, header?: string, inlineFooter?: string | null): string {
    if (/<html[\s>]/i.test(body)) return body;
    // Blank paragraphs (<p>&nbsp;</p>, <p><br></p>, <p><strong>&nbsp;</strong></p>)
    // become one short gap: runs of them were what left big holes in the page.
    const blank = /<p[^>]*>(?:\s|&nbsp;|<br\s*\/?>|<\/?(?:strong|b|em|span)[^>]*>)*<\/p>/gi;
    body = body.replace(blank, '<p class="ol-gap"></p>').replace(/(?:<p class="ol-gap"><\/p>\s*){2,}/g, '<p class="ol-gap ol-gap-lg"></p>');
    const logo = (header || '').match(/<img[^>]+src="([^"]+)"/i)?.[1];
    const forPdf = inlineFooter === null;
    return `<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<style>
  @page { size: A4; }
  * { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; }
  body { font-family: 'Segoe UI', 'Helvetica Neue', Arial, sans-serif; font-size: 10.5pt; line-height: 1.65; color: #1f2937; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  @media screen { body { background: #eef2f7; padding: 28px 12px; } .ol-sheet { max-width: 210mm; margin: 0 auto; background: #fff; padding: 18mm 20mm; box-shadow: 0 10px 40px rgba(15, 23, 42, .12); border-radius: 4px; } }
  @media print { .ol-sheet { padding: 0; } }
  .ol-sheet { position: relative; }
  .ol-content { position: relative; z-index: 1; }
  .ol-watermark { position: fixed; top: 50%; left: 50%; width: 62%; max-width: 520px; transform: translate(-50%, -50%) rotate(-28deg); opacity: .045; z-index: 0; pointer-events: none; }
  .ol-content p { margin: 0 0 9px; text-align: justify; }
  /* Templates use blank lines for spacing; keep one short gap, drop the rest. */
  .ol-content p:empty, .ol-content p:has(> br:only-child) { margin: 0; height: 10px; line-height: 0; overflow: hidden; }
  .ol-content p:empty + p:empty, .ol-content p:has(> br:only-child) + p:has(> br:only-child) { display: none; }
  .ol-content p.ol-gap { height: 6px; margin: 0; }
  .ol-content p.ol-gap-lg { height: 30px; }
  .ol-content h1, .ol-content h2, .ol-content h3, .ol-content h4 { color: #0f172a; margin: 18px 0 8px; line-height: 1.3; }
  .ol-content p > strong:only-child, .ol-content p > b:only-child { display: inline-block; margin-top: 8px; color: #0f172a; }
  .ol-content table { max-width: 100%; }
  .ol-inline-head { border-bottom: 2px solid #ff5500; padding-bottom: 10px; margin-bottom: 22px; }
  .ol-inline-foot { border-top: 1px solid #e5e7eb; padding-top: 10px; margin-top: 28px; font-size: 8.5pt; color: #6b7280; text-align: center; }
  .ol-annexure { page-break-before: always; break-before: page; padding-top: 4px; }
  @media screen { .ol-annexure { margin-top: 36px; padding-top: 28px; border-top: 1px dashed #cbd5e1; } }
  .ol-annexure-title { font-size: 15pt; font-weight: 700; color: #0f172a; letter-spacing: .02em; }
  .ol-annexure-sub { font-size: 9pt; text-transform: uppercase; letter-spacing: .12em; color: #ff5500; font-weight: 700; margin: 2px 0 10px; }
  .ol-annexure-note { font-size: 8.5pt; color: #6b7280; margin-top: 10px; text-align: left; }
</style></head><body>
<div class="ol-sheet">
  ${logo ? `<img class="ol-watermark" src="${logo}" alt="">` : ''}
  <div class="ol-content">
    ${forPdf ? '' : `<div class="ol-inline-head">${header || ''}</div>`}
    ${body}
    ${forPdf ? '' : `<div class="ol-inline-foot">${(inlineFooter || '').replace(/Page\s*<span class="pageNumber"><\/span>\s*of\s*<span class="totalPages"><\/span>/i, '')}</div>`}
  </div>
</div>
</body></html>`;
  }

  private async htmlToPdf(
    htmlContent: string,
    header?: string,
    footer?: string,
  ): Promise<{ buffer: Buffer; isPdf: boolean }> {
    const hasChrome = !!(header || footer);
    try {
      const puppeteer = require('puppeteer');
      // Puppeteer's own Chrome may not be downloaded (local dev): use an
      // installed Chrome when there is one, rather than falling back to HTML.
      const systemChrome = [
        process.env.PUPPETEER_EXECUTABLE_PATH,
        '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
        '/usr/bin/google-chrome',
        '/usr/bin/chromium-browser',
        '/usr/bin/chromium',
      ].find((x) => x && fs.existsSync(x));
      const launch = (executablePath?: string) => puppeteer.launch({
        headless: true,
        executablePath,
        args: ['--no-sandbox', '--disable-setuid-sandbox'],
      });
      const browser = await launch().catch((err: any) => (systemChrome ? launch(systemChrome) : Promise.reject(err)));
      const page = await browser.newPage();
      await page.setContent(this.letterShell(htmlContent, header, null), { waitUntil: 'networkidle0' });
      const pdfBuffer = await page.pdf({
        format: 'A4',
        printBackground: true,
        displayHeaderFooter: hasChrome,
        headerTemplate: header || '<span></span>',
        footerTemplate: footer || '<span></span>',
        // Extra top/bottom room so the repeating letterhead and footer bar don't
        // collide with body copy. Without header/footer the original 10mm applies.
        margin: hasChrome
          ? { top: '26mm', right: '12mm', bottom: '24mm', left: '12mm' }
          : { top: '10mm', right: '10mm', bottom: '10mm', left: '10mm' },
      });
      await browser.close();
      return { buffer: Buffer.from(pdfBuffer), isPdf: true };
    } catch (e) {
      // Degrading to raw HTML silently produced files named "offer-letter-*.html".
      // Keep the fallback (better than losing the offer) but log it as an error and
      // inline the letterhead so the artifact is still presentable.
      this.logger.error(
        'Puppeteer unavailable — offer letter falling back to HTML instead of PDF. ' +
          'Install puppeteer to restore PDF output.',
        e instanceof Error ? e.stack : String(e),
      );
      const inlined = this.letterShell(htmlContent, header, footer);
      return { buffer: Buffer.from(inlined, 'utf-8'), isPdf: false };
    }
  }

  private async uploadPdf(buffer: Buffer, isPdf: boolean, applicationId: number): Promise<string | null> {
    const privateKey = process.env.IMAGEKIT_PRIVATE_KEY;
    if (!privateKey) {
      // Local development has no ImageKit key. Persist the generated document
      // instead of falling back to an older letter URL, which could otherwise
      // make a signed download show the default template.
      const directory = path.join(process.cwd(), 'uploads', 'offer_letters');
      fs.mkdirSync(directory, { recursive: true });
      const filename = `offer-letter-${applicationId}-${Date.now()}.${isPdf ? 'pdf' : 'html'}`;
      fs.writeFileSync(path.join(directory, filename), buffer);
      const baseUrl = (process.env.PUBLIC_BASE_URL || 'http://localhost:3000').replace(/\/$/, '');
      return `${baseUrl}/uploads/offer_letters/${filename}`;
    }

    try {
      const filename = `offer-letter-${applicationId}-${Date.now()}.${isPdf ? 'pdf' : 'html'}`;
      const form = new FormData();
      form.append('file', buffer.toString('base64'));
      form.append('fileName', filename);
      form.append('folder', '/offer_letters');

      const authHeader = 'Basic ' + Buffer.from(privateKey + ':').toString('base64');
      const response = await axios.post('https://upload.imagekit.io/api/v1/files/upload', form, {
        headers: { ...form.getHeaders(), Authorization: authHeader },
      });
      return response.data.url;
    } catch (error: any) {
      this.logger.error('Failed to upload offer letter PDF', error.response?.data || error.message);
      return null;
    }
  }
}
