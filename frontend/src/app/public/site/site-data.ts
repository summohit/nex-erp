/**
 * Content for the public SaaS site (Home, Pricing, product pages).
 * Pages are templates; everything a marketer would change lives here.
 *
 * DRAFT values are marked `draft: true` and show a small "Draft" tag on the
 * page until real numbers are confirmed.
 */

/** Where "Book a demo" goes until a contact page exists. */
export const SALES_EMAIL = 'ces.techteam@gmail.com';
export const DEMO_HREF = `mailto:${SALES_EMAIL}?subject=MIRA%20demo%20request`;

export type IconName =
  | 'folderLock' | 'users' | 'clock' | 'wallet' | 'briefcase' | 'trending' | 'folder' | 'map'
  | 'file' | 'shield' | 'phone' | 'sparkles' | 'check' | 'arrow' | 'chart'
  | 'calendar' | 'userPlus' | 'userMinus' | 'fingerprint' | 'lock' | 'zap'
  | 'building' | 'layers' | 'bell' | 'receipt';

export interface NavProduct {
  slug: string;
  name: string;
  blurb: string;
  icon: IconName;
  /** false = no page yet; shown in the menu as "Soon". */
  live: boolean;
}

export interface NavGroup {
  title: string;
  items: NavProduct[];
}

export const PRODUCT_GROUPS: NavGroup[] = [
  {
    title: 'People',
    items: [
      { slug: 'hrms', name: 'HRMS', blurb: 'Employee records, onboarding, exits', icon: 'users', live: true },
      { slug: 'attendance', name: 'Attendance & Leave', blurb: 'Biometric, GPS, shifts, leave', icon: 'clock', live: true },
      { slug: 'payroll', name: 'Payroll', blurb: 'Salary, PF, payslips, F&F', icon: 'wallet', live: true },
      { slug: 'recruitment', name: 'Recruitment', blurb: 'Careers page, pipeline, offers', icon: 'userPlus', live: true },
    ],
  },
  {
    title: 'Work',
    items: [
      { slug: 'projects', name: 'Projects & Tasks', blurb: 'Tasks, timesheets, hours', icon: 'folder', live: true },
      { slug: 'field-visits', name: 'Field Visits', blurb: 'Live routes, travel allowance', icon: 'map', live: true },
      { slug: 'vault', name: 'Document Vault', blurb: 'Policies, versions, watermark', icon: 'file', live: true },
    ],
  },
  {
    title: 'Revenue',
    items: [
      { slug: 'crm', name: 'CRM & Sales', blurb: 'Leads, deals, quotations', icon: 'trending', live: true },
      { slug: 'mobile', name: 'Mobile app', blurb: 'Clock-in and approvals on the go', icon: 'phone', live: true },
    ],
  },
];

/* ------------------------------------------------------------------ */
/* Product pages                                                       */
/* ------------------------------------------------------------------ */

/** The small product-window drawn beside each feature. */
export type Mock =
  | { kind: 'table'; title: string; cols: string[]; rows: string[][]; status?: number }
  | { kind: 'stats'; title: string; stats: { label: string; value: string }[]; bars: number[] }
  | { kind: 'steps'; title: string; steps: { label: string; state: 'done' | 'now' | 'next' }[] }
  | { kind: 'slip'; title: string; lines: { label: string; value: string; neg?: boolean }[]; total: string };

export interface FeatureRow {
  eyebrow: string;
  title: string;
  body: string;
  points: string[];
  mock: Mock;
}

export interface ProductPage {
  slug: string;
  name: string;
  icon: IconName;
  heroTitle: string;
  heroBody: string;
  /** Before / after framing under the hero. */
  before: string[];
  after: string[];
  heroMock: Mock;
  rows: FeatureRow[];
  grid: { icon: IconName; title: string; body: string }[];
  related: string[];
  faq: { q: string; a: string }[];
}

export const PRODUCTS: Record<string, ProductPage> = {
  hrms: {
    slug: 'hrms',
    name: 'HRMS',
    icon: 'users',
    heroTitle: 'Every employee, from offer letter to final settlement',
    heroBody:
      'One record per person that onboarding, attendance, payroll and exit all read from. HR stops copying data between sheets.',
    before: ['Joining forms on paper and WhatsApp', 'Documents scattered across inboxes', 'Exits handled by memory'],
    after: ['Employees fill their own profile on first login', 'Documents stored and checked against the record', 'A 7-step exit flow with clearance and F&F'],
    heroMock: {
      kind: 'table',
      title: 'Employee directory',
      cols: ['Name', 'Department', 'Manager', 'Status'],
      rows: [
        ['Ananya Rao', 'Engineering', 'R. Mehta', 'Active'],
        ['Karan Shah', 'Sales', 'P. Iyer', 'Probation'],
        ['Meera Nair', 'Finance', 'S. Kapoor', 'Active'],
        ['Rohit Verma', 'Operations', 'R. Mehta', 'Notice'],
      ],
      status: 3,
    },
    rows: [
      {
        eyebrow: 'Onboarding',
        title: 'New joiners set themselves up',
        body: 'Start onboarding and the employee gets a sign-in by email. They fill personal, bank and emergency details; HR reviews each section before the account opens.',
        points: ['Section-by-section HR review', 'Offer letters with expiring links', 'Probation tracked by employee type'],
        mock: {
          kind: 'steps',
          title: 'Onboarding · Karan Shah',
          steps: [
            { label: 'Offer accepted', state: 'done' },
            { label: 'Personal details', state: 'done' },
            { label: 'Bank & PAN', state: 'now' },
            { label: 'Documents', state: 'next' },
            { label: 'HR approval', state: 'next' },
          ],
        },
      },
      {
        eyebrow: 'Records',
        title: 'One profile everything reads from',
        body: 'Roles, reporting managers, shifts, assets and documents sit on the same record, so a change in one place shows up in attendance, payroll and approvals.',
        points: ['Reporting lines drive approvals', 'Asset assignment and recovery', 'Letters generated from templates'],
        mock: {
          kind: 'stats',
          title: 'Profile completion',
          stats: [
            { label: 'Complete', value: '86%' },
            { label: 'Docs pending', value: '14' },
            { label: 'On probation', value: '9' },
          ],
          bars: [40, 62, 55, 78, 70, 86],
        },
      },
      {
        eyebrow: 'Offboarding',
        title: 'Exits that close every loop',
        body: 'Resignation moves from manager to HR to final approval. Assets are recovered, sign-in turns off on the last working day and F&F is worked out from the last salary.',
        points: ['Manager → HR → final approval', 'Login switched off at last working day', 'F&F within 45 days'],
        mock: {
          kind: 'steps',
          title: 'Exit · Rohit Verma',
          steps: [
            { label: 'Resignation', state: 'done' },
            { label: 'Manager approval', state: 'done' },
            { label: 'Asset recovery', state: 'now' },
            { label: 'F&F settlement', state: 'next' },
          ],
        },
      },
    ],
    grid: [
      { icon: 'userPlus', title: 'Self-service onboarding', body: 'Joiners fill their own forms.' },
      { icon: 'file', title: 'Letter templates', body: 'Offer, CTC and relieving letters.' },
      { icon: 'layers', title: 'Assets', body: 'Assign, track and recover.' },
      { icon: 'bell', title: 'Notices', body: 'Company announcements with filters.' },
      { icon: 'shield', title: 'Role-based access', body: 'Each role sees only its data.' },
      { icon: 'lock', title: 'DPDP ready', body: 'Privacy notice, consent, retention.' },
    ],
    related: ['attendance', 'payroll'],
    faq: [
      { q: 'Can we import our existing employees?', a: 'Yes. We import from your current tool or spreadsheet, including reporting lines and assets.' },
      { q: 'Who can see salary details?', a: 'Only the roles you allow. Salary editing can be limited to a single top-level admin.' },
      { q: 'Does it handle probation?', a: 'Yes. Probation length is set per employee type, and leave rules change on confirmation.' },
    ],
  },

  recruitment: {
    slug: 'recruitment',
    name: 'Recruitment',
    icon: 'userPlus',
    heroTitle: 'Every application becomes a hire',
    heroBody: 'Your careers page collects applications, routes them to the right hiring manager, and turns the chosen candidate into an employee without re-typing a thing.',
    before: ['CVs lost in inboxes and WhatsApp', 'Interview feedback on paper', 'Offer letters typed in Word'],
    after: ['One careers page with your openings', 'Pipeline from Applied to Hired', 'Offer letter sent the moment you pick them'],
    heroMock: { kind: 'table', title: 'Pipeline', cols: ['Candidate', 'Role', 'Stage', 'Status'], rows: [['Priya Menon', 'Site Engineer', 'Interview', 'Active']] },
    rows: [
      {
        eyebrow: 'Careers page',
        title: 'Openings that apply for themselves',
        body: 'Publish a job and it appears on your careers page with its own application form. Candidates upload a CV and answer your questions in a minute.',
        points: ['Branded careers page', 'Custom questions per role', 'CV upload from any phone'],
        mock: { kind: 'stats', title: 'This month', stats: [{ label: 'Applications', value: '214' }, { label: 'Open roles', value: '9' }, { label: 'Hired', value: '6' }], bars: [40, 62, 55, 80, 70, 92] },
      },
      {
        eyebrow: 'Pipeline',
        title: 'Every candidate, one stage at a time',
        body: 'Move candidates from Applied to Screening, Interview, Offered and Hired. Interviewers leave feedback on the profile, so decisions are quick and fair.',
        points: ['Stage-by-stage pipeline', 'Interview feedback in one place', 'Filter by role and stage'],
        mock: { kind: 'steps', title: 'Priya Menon · Site Engineer', steps: [{ label: 'Applied', state: 'done' }, { label: 'Screening', state: 'done' }, { label: 'Interview', state: 'now' }, { label: 'Offered', state: 'next' }, { label: 'Hired', state: 'next' }] },
      },
      {
        eyebrow: 'Offer to joining',
        title: 'From offer to first login',
        body: 'Mark a candidate Offered and the offer letter goes out by email with a 7-day link. Once they accept and you mark them Hired, onboarding starts on its own.',
        points: ['Offer letters from templates', '7-day acceptance link', 'Hired candidates flow into HRMS'],
        mock: { kind: 'table', title: 'Offers', cols: ['Candidate', 'Role', 'Sent', 'Status'], rows: [['Priya Menon', 'Site Engineer', '12 Dec', 'Accepted'], ['Rahul Jain', 'Accountant', '14 Dec', 'Pending'], ['Nisha Rao', 'Sales Lead', '15 Dec', 'Accepted']], status: 3 },
      },
    ],
    grid: [
      { icon: 'building', title: 'Careers page', body: 'Your openings, on your own page.' },
      { icon: 'file', title: 'Application forms', body: 'Custom questions per role.' },
      { icon: 'layers', title: 'Pipeline stages', body: 'Applied to Hired, at a glance.' },
      { icon: 'users', title: 'Interview feedback', body: 'Every interviewer, one profile.' },
      { icon: 'receipt', title: 'Offer letters', body: 'Sent by email with a 7-day link.' },
      { icon: 'userPlus', title: 'Straight to onboarding', body: 'Hired candidates become employees.' },
    ],
    related: ['hrms', 'payroll'],
    faq: [
      { q: 'Do we get our own careers page?', a: 'Yes. Your open roles appear on a careers page that you can link from your website.' },
      { q: 'Can candidates apply from a phone?', a: 'Yes. The application form works on any phone, including CV upload.' },
      { q: 'What happens after we hire someone?', a: 'Marking a candidate Hired creates their employee record and starts self-service onboarding.' },
    ],
  },
  attendance: {
    slug: 'attendance',
    name: 'Attendance & Leave',
    icon: 'clock',
    heroTitle: 'Attendance you can trust, without chasing anyone',
    heroBody:
      'Biometric devices, GPS clock-in, kiosks and live photos feed one attendance record. Shifts, rosters and leave rules decide the rest.',
    before: ['Registers and buddy punching', 'Month-end arguments over late marks', 'Leave balances in a spreadsheet'],
    after: ['Biometric, GPS, kiosk and selfie clock-in', 'Regularisation with manager approval', 'Leave accrues and caps by itself'],
    heroMock: {
      kind: 'table',
      title: 'Today · Attendance',
      cols: ['Employee', 'In', 'Source', 'Status'],
      rows: [
        ['Ananya Rao', '09:02', 'Biometric', 'Present'],
        ['Karan Shah', '09:41', 'GPS · Noida', 'Late'],
        ['Meera Nair', '—', '—', 'On leave'],
        ['Rohit Verma', '08:55', 'Kiosk', 'Present'],
      ],
      status: 3,
    },
    rows: [
      {
        eyebrow: 'Clock-in',
        title: 'Every way your team works',
        body: 'Office devices sync automatically. Field staff clock in with GPS and a live photo, and a shared kiosk handles sites without a device.',
        points: ['Biometric device sync', 'GPS with live photo', 'PIN kiosk for shared sites'],
        mock: {
          kind: 'stats',
          title: 'This week',
          stats: [
            { label: 'On time', value: '92%' },
            { label: 'Late', value: '17' },
            { label: 'Absent', value: '4' },
          ],
          bars: [88, 91, 85, 94, 92, 60],
        },
      },
      {
        eyebrow: 'Shifts & rosters',
        title: 'Rosters decide who works when',
        body: 'Assign shifts one by one or in bulk. The roster decides off days, so nobody can clock in on a day off and comp-off is only earned where it should be.',
        points: ['Bulk shift assignment', 'Roster-based off days', 'Comp-off for approved field visits'],
        mock: {
          kind: 'table',
          title: 'Roster · Week 51',
          cols: ['Employee', 'Mon', 'Tue', 'Sat'],
          rows: [
            ['Ananya Rao', 'General', 'General', 'Off'],
            ['Karan Shah', 'Field', 'Field', 'Half'],
            ['Rohit Verma', 'Night', 'Night', 'Off'],
          ],
        },
      },
      {
        eyebrow: 'Leave',
        title: 'Leave rules that run themselves',
        body: 'CL and SL accrue every month up to their caps. Requests go to the reporting manager, and year-end CL can be paid out on request.',
        points: ['Monthly accrual with caps', 'Manager approval in one tap', 'Year-end payout requests'],
        mock: {
          kind: 'table',
          title: 'Leave requests',
          cols: ['Employee', 'Type', 'Days', 'Status'],
          rows: [
            ['Meera Nair', 'CL', '2', 'Approved'],
            ['Karan Shah', 'SL', '1', 'Pending'],
            ['Ananya Rao', 'CL', '0.5', 'Approved'],
          ],
          status: 3,
        },
      },
    ],
    grid: [
      { icon: 'fingerprint', title: 'Biometric sync', body: 'Devices push punches automatically.' },
      { icon: 'map', title: 'GPS clock-in', body: 'With location and live photo.' },
      { icon: 'calendar', title: 'Holiday calendars', body: 'Per location and company.' },
      { icon: 'check', title: 'Regularisation', body: 'Approved days count as present.' },
      { icon: 'building', title: 'Work from client site', body: 'Clock in from anywhere allowed.' },
      { icon: 'chart', title: 'Reports', body: 'Late, absent and hours at a glance.' },
    ],
    related: ['payroll', 'hrms'],
    faq: [
      { q: 'Which biometric devices work?', a: 'Most devices that offer a cloud or push API. We check your model during setup.' },
      { q: 'Can field staff clock in from a client site?', a: 'Yes, with GPS and a live photo. You choose who may clock in away from the office.' },
      { q: 'Does attendance flow into payroll?', a: 'Yes. Present days, leave and loss of pay go straight into the month’s salary run.' },
    ],
  },

  payroll: {
    slug: 'payroll',
    name: 'Payroll',
    icon: 'wallet',
    heroTitle: 'Salaries done in one afternoon, straight from attendance',
    heroBody:
      'Salary structures, PF, loss of pay and reimbursements come together in one run. Payslips go out and full & final settlements follow the same rules.',
    before: ['Exporting attendance into Excel', 'Manual LOP and PF maths', 'Payslips made one by one'],
    after: ['Attendance and leave flow in directly', 'PF and LOP calculated for you', 'Payslips for everyone in one click'],
    heroMock: {
      kind: 'slip',
      title: 'Payslip · November 2026',
      lines: [
        { label: 'Basic', value: '₹32,000' },
        { label: 'HRA', value: '₹16,000' },
        { label: 'Special allowance', value: '₹9,500' },
        { label: 'PF (employee)', value: '−₹3,840', neg: true },
        { label: 'LOP · 1 day', value: '−₹1,917', neg: true },
      ],
      total: '₹51,743',
    },
    rows: [
      {
        eyebrow: 'Salary run',
        title: 'One run for the whole company',
        body: 'Generate the month, review exceptions, mark it paid. Rows already paid are never regenerated, and inactive employees stay out.',
        points: ['Attendance and LOP pulled in', 'Paid rows locked', 'Re-run only what changed'],
        mock: {
          kind: 'stats',
          title: 'November run',
          stats: [
            { label: 'Employees', value: '148' },
            { label: 'Net pay', value: '₹68.2L' },
            { label: 'Exceptions', value: '3' },
          ],
          bars: [70, 72, 71, 75, 78, 80],
        },
      },
      {
        eyebrow: 'Compliance',
        title: 'PF and deductions handled',
        body: 'Employee and employer PF, loss of pay and recoveries are worked out from the structure you set. Every rule is configurable.',
        points: ['Configurable salary components', 'Employer PF in cost reports', 'Bank detail changes need approval'],
        mock: {
          kind: 'table',
          title: 'Deductions',
          cols: ['Employee', 'PF', 'LOP', 'Net'],
          rows: [
            ['Ananya Rao', '₹3,840', '—', '₹53,660'],
            ['Karan Shah', '₹2,880', '₹1,250', '₹37,870'],
            ['Meera Nair', '₹4,320', '—', '₹60,180'],
          ],
        },
      },
      {
        eyebrow: 'Full & final',
        title: 'Settlements that follow the rules',
        body: 'When someone leaves, F&F takes their last salary, adjusts leave and recovers assets. The account freezes so nothing changes after settlement.',
        points: ['Last salary + asset recovery', 'Leave balance set to zero', 'Account frozen after settlement'],
        mock: {
          kind: 'steps',
          title: 'F&F · Rohit Verma',
          steps: [
            { label: 'Last salary', state: 'done' },
            { label: 'Leave adjusted', state: 'done' },
            { label: 'Asset recovery', state: 'now' },
            { label: 'Paid & frozen', state: 'next' },
          ],
        },
      },
    ],
    grid: [
      { icon: 'receipt', title: 'Payslips', body: 'PDF payslips for everyone at once.' },
      { icon: 'shield', title: 'Restricted access', body: 'Payroll visible only to who you choose.' },
      { icon: 'zap', title: 'Fast re-runs', body: 'Regenerate without touching paid rows.' },
      { icon: 'wallet', title: 'Reimbursements', body: 'Approved expenses added to pay.' },
      { icon: 'chart', title: 'Cost reports', body: 'CTC, employer PF and trends.' },
      { icon: 'lock', title: 'Bank change approval', body: 'No silent account switches.' },
    ],
    related: ['attendance', 'hrms'],
    faq: [
      { q: 'Can we keep our own salary structure?', a: 'Yes. Components, percentages and rules are all configurable per company.' },
      { q: 'Who can see payroll?', a: 'Only the people you allow. Many companies restrict it to one admin.' },
      { q: 'What if attendance changes after payroll is run?', a: 'Regenerate the run. Rows already marked paid stay as they are.' },
    ],
  },
};

/* ------------------------------------------------------------------ */
/* Pricing                                                             */
/* ------------------------------------------------------------------ */

export interface Plan {
  name: string;
  tagline: string;
  /** Per user per month, in rupees. null = contact sales. */
  monthly: number | null;
  yearly: number | null;
  popular?: boolean;
  includesPrev?: string;
  features: string[];
  cta: string;
}

/** DRAFT: replace with confirmed prices and plan contents. */
export const PRICING_DRAFT = true;

export const PLANS: Plan[] = [
  {
    name: 'Starter',
    tagline: 'For small teams getting off spreadsheets',
    monthly: 99,
    yearly: 79,
    features: ['Employee directory', 'Attendance with GPS clock-in', 'Leave management', 'Mobile app', 'Email support'],
    cta: 'Book a demo',
  },
  {
    name: 'Growth',
    tagline: 'For companies running HR and payroll together',
    monthly: 199,
    yearly: 159,
    popular: true,
    includesPrev: 'Starter',
    features: ['Payroll and payslips', 'Biometric device sync', 'Self-service onboarding', 'Offboarding and F&F', 'Document Vault'],
    cta: 'Book a demo',
  },
  {
    name: 'Business',
    tagline: 'For teams that also sell and deliver projects',
    monthly: 349,
    yearly: 279,
    includesPrev: 'Growth',
    features: ['CRM, quotations and sales', 'Projects, tasks and timesheets', 'Field visits and travel allowance', 'Recruitment and careers page', 'Priority support'],
    cta: 'Book a demo',
  },
  {
    name: 'Enterprise',
    tagline: 'For large or multi-company groups',
    monthly: null,
    yearly: null,
    includesPrev: 'Business',
    features: ['Multiple companies', 'Dedicated onboarding', 'Custom roles and reports', 'Data import from your old tool', 'Uptime commitment'],
    cta: 'Contact sales',
  },
];

/** Comparison table: value per plan, in PLANS order. true/false or text. */
export const COMPARE: { section: string; rows: { label: string; values: (boolean | string)[] }[] }[] = [
  {
    section: 'People',
    rows: [
      { label: 'Employee directory', values: [true, true, true, true] },
      { label: 'Self-service onboarding', values: [false, true, true, true] },
      { label: 'Offboarding and F&F', values: [false, true, true, true] },
      { label: 'Recruitment and careers page', values: [false, false, true, true] },
    ],
  },
  {
    section: 'Time',
    rows: [
      { label: 'GPS clock-in with photo', values: [true, true, true, true] },
      { label: 'Biometric device sync', values: [false, true, true, true] },
      { label: 'Shifts and rosters', values: [true, true, true, true] },
      { label: 'Leave accrual and payout', values: [true, true, true, true] },
    ],
  },
  {
    section: 'Money',
    rows: [
      { label: 'Payroll and payslips', values: [false, true, true, true] },
      { label: 'Expenses and reimbursements', values: [false, true, true, true] },
      { label: 'CRM and quotations', values: [false, false, true, true] },
    ],
  },
  {
    section: 'Work',
    rows: [
      { label: 'Projects, tasks and timesheets', values: [false, false, true, true] },
      { label: 'Field visits', values: [false, false, true, true] },
      { label: 'Document Vault', values: [false, true, true, true] },
    ],
  },
  {
    section: 'Admin & support',
    rows: [
      { label: 'Role-based access', values: [true, true, true, true] },
      { label: 'Multiple companies', values: [false, false, false, true] },
      { label: 'Support', values: ['Email', 'Email & chat', 'Priority', 'Dedicated'] },
    ],
  },
];

export const PRICING_FAQ = [
  { q: 'Is there a free trial?', a: 'Yes. Book a demo and we set up a trial workspace with your own data.' },
  { q: 'How is billing counted?', a: 'Per active employee per month. People who have left stop counting after their last working day.' },
  { q: 'Can we change plans later?', a: 'Yes, upgrade or downgrade at any time. Your data stays where it is.' },
  { q: 'Do you help move from our old tool?', a: 'Yes. We import employees, assets and history from spreadsheets or your current software.' },
  { q: 'Where is our data stored?', a: 'On our own managed servers, encrypted in transit, with role-based access and audit logs.' },
];
