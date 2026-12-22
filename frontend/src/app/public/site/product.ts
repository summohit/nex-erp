import { Component, ElementRef, OnDestroy, computed, effect, inject, signal } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { map } from 'rxjs';
import { SiteIcon } from './site-icon';
import { DemoDialog } from './demo-dialog.service';
import { SiteMock } from './site-mock';
import { ProductApp } from './product-app';
import { ProjectsPage } from './projects-page';
import { VaultPage } from './vault-page';
import { FieldVisitsPage } from './field-visits-page';
import { CrmPage } from './crm-page';
import { MobilePage } from './mobile-page';
import { ChatPage } from './chat-page';
import { PRODUCTS, PRODUCT_GROUPS, DEMO_HREF, NavProduct } from './site-data';
import { environment } from '../../../environments/environment';

/** One template for every product page; content comes from PRODUCTS. */
@Component({
  selector: 'app-site-product',
  standalone: true,
  imports: [RouterLink, SiteIcon, SiteMock, ProductApp, ProjectsPage, VaultPage, FieldVisitsPage, CrmPage, MobilePage, ChatPage],
  templateUrl: './product.html',
  styleUrls: ['./site-common.css', './product.css'],
})
export class SiteProduct implements OnDestroy {
  private host = inject(ElementRef<HTMLElement>);
  private io?: IntersectionObserver;
  private router = inject(Router);
  demoHref = DEMO_HREF;
  demo = inject(DemoDialog);
  showSignup = environment.publicSignupEnabled;

  slug = toSignal(inject(ActivatedRoute).paramMap.pipe(map(p => p.get('slug') ?? '')), { initialValue: '' });

  page = computed(() => {
    const p = PRODUCTS[this.slug()];
    if (!p && this.slug() && !['projects', 'vault', 'field-visits', 'crm', 'mobile', 'chat'].includes(this.slug())) queueMicrotask(() => this.router.navigateByUrl('/'));
    return p;
  });

  /** Short, ClickUp-style headline per product; '|' splits the two lines. */
  private titles: Record<string, string> = {
    recruitment: 'Every application|becomes a hire',
    hrms: 'Hire, manage and exit|without the paperwork',
    attendance: 'Know who’s in,|without asking',
    payroll: 'Salaries done|in one afternoon',
  };
  private bodies: Record<string, { body: string; note: string }> = {
    hrms: { body: 'Offer letters, joining forms, documents, assets and exits live on one employee profile. New joiners fill in their own details; HR just reviews and approves.', note: 'Employees imported for you · Self-service onboarding' },
    attendance: { body: 'Biometric, GPS, kiosk or a live photo. The roster decides the day off, leave rules apply themselves, and month-end needs no arguments.', note: 'Works with your biometric devices · Android app included' },
    payroll: { body: 'Attendance and leave flow straight into the run. MIRA works out LOP, PF and TDS, flags what needs a look, and sends every payslip when you mark it paid.', note: 'Indian payroll rules built in · Payslips by email and app' },
  };
  private howMap: Record<string, { t: string; b: string }[]> = {
    recruitment: [
      { t: 'Publish the opening', b: 'Add the role, location and questions. It goes live on your careers page.' },
      { t: 'Candidates apply', b: 'They fill the form and upload a CV from any phone. Every application lands in the pipeline.' },
      { t: 'Interview and decide', b: 'Move them through stages; interviewers add feedback on the same profile.' },
      { t: 'Offer and hire', b: 'The offer letter goes out with a 7-day link. Hired candidates start onboarding.' },
    ],
    hrms: [
      { t: 'Send the offer', b: 'Pick a letter template; CTC and joining date fill in. The candidate accepts from a link.' },
      { t: 'Joiner fills the profile', b: 'They log in with a temporary password and add personal, bank and emergency details plus documents.' },
      { t: 'HR reviews each section', b: 'Approve or send back section by section. Laptop and assets are assigned against the record.' },
      { t: 'Exit in seven steps', b: 'Resignation, manager and HR approval, clearance, asset recovery and F&F, with login off on the last day.' },
    ],
    attendance: [
      { t: 'Set shifts and rosters', b: 'Create shifts, assign them in bulk, and let the roster decide who is off which day.' },
      { t: 'Employees clock in', b: 'Biometric, GPS within a geofence, a kiosk, or a live photo for field staff. Off days block clock-in.' },
      { t: 'Leave and fixes flow in', b: 'Leave requests and regularisations go to the manager. Approved days count as present.' },
      { t: 'Month closes itself', b: 'Late marks, half days and LOP are worked out and handed straight to payroll.' },
    ],
    payroll: [
      { t: 'Set salary structures', b: 'Basic, HRA, allowances, PF and ESI as components you configure, per employee or by grade.' },
      { t: 'Lock attendance', b: 'The month’s attendance and leave come in. LOP is calculated, with no exports or formulas.' },
      { t: 'Review exceptions', b: 'MIRA flags new joiners, exits, bank changes and anything unusual before you pay.' },
      { t: 'Mark paid', b: 'Payslips go to every inbox and the app. Paid rows lock, and re-runs only touch what changed.' },
    ],
  };
  how = computed(() => this.howMap[this.slug()] ?? []);

  private roleMap: Record<string, { icon: any; who: string; pts: string[] }[]> = {
    recruitment: [
      { icon: 'shield', who: 'HR team', pts: ['All openings in one place', 'Pipeline by stage', 'Offers from templates'] },
      { icon: 'users', who: 'Hiring managers', pts: ['See their own roles', 'Leave interview feedback', 'Pick who moves on'] },
      { icon: 'phone', who: 'Candidates', pts: ['Apply in a minute', 'Accept the offer online', 'Onboard on first login'] },
    ],
    hrms: [
      { icon: 'shield', who: 'HR team', pts: ['One profile per person', 'Section-by-section review', 'Letters from templates'] },
      { icon: 'users', who: 'Managers', pts: ['See their team only', 'Approve exits and assets', 'Reporting lines kept current'] },
      { icon: 'phone', who: 'Employees', pts: ['Fill their own details', 'Download letters any time', 'Raise requests from the app'] },
    ],
    attendance: [
      { icon: 'shield', who: 'HR team', pts: ['Live view of who’s in', 'Bulk shift changes', 'No month-end disputes'] },
      { icon: 'users', who: 'Managers', pts: ['Approve leave in one tap', 'Fix missed punches', 'Plan the team roster'] },
      { icon: 'phone', who: 'Employees', pts: ['Clock in from the phone', 'See leave balances', 'Request regularisation'] },
    ],
    payroll: [
      { icon: 'shield', who: 'Super Admin', pts: ['Only you see salaries', 'Approve bank changes', 'Mark the run paid'] },
      { icon: 'chart', who: 'Finance', pts: ['LOP handed over automatically', 'Cost by department', 'Employer PF in reports'] },
      { icon: 'phone', who: 'Employees', pts: ['Payslip in the app', 'Download past months', 'Know every deduction'] },
    ],
  };
  roles = computed(() => this.roleMap[this.slug()] ?? []);
  roleIdx = signal(0);
  rolePaused = signal(false);
  private roleTimer = setInterval(() => { if (!this.rolePaused()) this.roleIdx.set((this.roleIdx() + 1) % 3); }, 5000);
  pickRole(i: number) { this.roleIdx.set(i); this.rolePaused.set(true); }
  private roleBodies: Record<string, string[]> = {
    attendance: [
      'Every punch from every device, site and phone lands on one live board. HR sees who is in, late or on leave by department, without calling anyone.',
      'Leave, regularisations and shift swaps for their own team arrive in one list. One tap approves, and the day is counted correctly straight away.',
      'Clock in from the phone with GPS or a live photo, see leave balances, and apply for leave in seconds, all without a form or a register.',
    ],
    payroll: [
      'Only the Super Admin sees and edits salaries. They review exceptions, approve bank changes and mark the run paid, with every step logged.',
      'Finance gets LOP handed over automatically and cost by department, with employer PF in the reports, but never individual salary details.',
      'Every employee gets their payslip in the app and by email the moment the run is paid, with every earning and deduction explained.',
    ],
  };
  roleBody(i: number) { return this.roleBodies[this.slug()]?.[i] ?? ''; }
  private roleIo?: IntersectionObserver;

  private moreFaq: Record<string, { q: string; a: string }[]> = {
    hrms: [{ q: 'Can employees update their own details?', a: 'Yes. Changes to sensitive fields like bank details go to HR for approval first.' }, { q: 'Is it DPDP compliant?', a: 'MIRA includes a privacy notice, consent, retention rules and breach records.' }],
    attendance: [{ q: 'Can employees see their own attendance?', a: 'Yes. Each person sees their punches, late marks and leave balances on the web and the app.' }, { q: 'Can someone clock in on a day off?', a: 'No. The roster decides off days, and clock-in is blocked on a day marked off.' }],
    payroll: [{ q: 'Are payslips emailed?', a: 'Yes. Each payslip goes to the employee by email as a PDF and is also on the app.' }, { q: 'What about full & final?', a: 'F&F covers the last salary and asset recovery, tracked to close within 45 days.' }],
  };
  faqs = computed(() => [...(this.page()?.faq ?? []), ...(this.moreFaq[this.slug()] ?? [])]);

  heroBody = computed(() => this.bodies[this.slug()]?.body ?? this.page()?.heroBody ?? '');
  heroNote = computed(() => this.bodies[this.slug()]?.note ?? 'Set up in a week · Your data imported for you');
  bigTitle = computed(() => this.titles[this.slug()] ?? this.page()?.heroTitle ?? '');

  private statMap: Record<string, { icon: any; value: number; suffix: string; label: string }[]> = {
    hrms: [{ icon: 'userMinus', value: 7, suffix: '', label: 'step exit flow with F&F' }, { icon: 'users', value: 1, suffix: '', label: 'record per employee' }, { icon: 'userPlus', value: 15, suffix: ' min', label: 'to onboard a joiner' }, { icon: 'lock', value: 100, suffix: '%', label: 'documents in one vault' }],
    attendance: [{ icon: 'fingerprint', value: 4, suffix: '', label: 'ways to clock in' }, { icon: 'check', value: 1, suffix: ' tap', label: 'to approve a regularisation' }, { icon: 'calendar', value: 30, suffix: ' sec', label: 'to apply for leave' }, { icon: 'clock', value: 24, suffix: '/7', label: 'live attendance view' }],
    recruitment: [{ icon: 'file', value: 214, suffix: '', label: 'applications this month' }, { icon: 'clock', value: 1, suffix: ' min', label: 'to apply from a phone' }, { icon: 'receipt', value: 7, suffix: ' days', label: 'offer link stays open' }, { icon: 'userPlus', value: 0, suffix: '', label: 'details typed twice' }],
    payroll: [{ icon: 'receipt', value: 1, suffix: ' click', label: 'to send every payslip' }, { icon: 'userMinus', value: 45, suffix: ' days', label: 'F&F tracked to close' }, { icon: 'zap', value: 0, suffix: '', label: 'manual LOP maths' }, { icon: 'shield', value: 4, suffix: '', label: 'deductions built in: LOP, PF, ESI, PT' }],
  };
  /* Recruitment hero: a name types itself and the count ticks up. */
  formTick = signal(0);
  typedName = signal('');
  private formTimer = setInterval(() => {
    const full = 'Priya Menon'; const n = this.typedName();
    if (n.length < full.length) this.typedName.set(full.slice(0, n.length + 1));
    else { this.typedName.set(''); this.formTick.set(this.formTick() + 1); }
  }, 180);

  openQ = signal(0);
  spot(e: MouseEvent) {
    const el = e.currentTarget as HTMLElement; const r = el.getBoundingClientRect();
    el.style.setProperty('--mx', `${e.clientX - r.left}px`); el.style.setProperty('--my', `${e.clientY - r.top}px`);
  }
  stats = computed(() => this.statMap[this.slug()] ?? []);

  constructor() {
    effect(() => { this.slug(); setTimeout(() => this.observe(), 60); });
  }
  ngOnDestroy() { this.io?.disconnect(); clearInterval(this.roleTimer); clearInterval(this.formTimer); this.roleIo?.disconnect(); }

  /** Reveal sections as they scroll in, and count the stat numbers up. */
  private observe() {
    this.io?.disconnect();
    const root = this.host.nativeElement as HTMLElement;
    const els = Array.from(root.querySelectorAll('[data-reveal]')) as HTMLElement[];
    const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const show = (el: HTMLElement) => {
      el.classList.add('in');
      el.querySelectorAll<HTMLElement>('.num').forEach(n => {
        const to = +(n.dataset['to'] ?? 0);
        if (reduced) { n.textContent = String(to); return; }
        const t0 = performance.now();
        const step = (t: number) => { const k = Math.min(1, (t - t0) / 1200); n.textContent = String(Math.round(to * (1 - Math.pow(1 - k, 3)))); if (k < 1) requestAnimationFrame(step); };
        requestAnimationFrame(step);
      });
    };
    if (typeof IntersectionObserver === 'undefined' || reduced) { els.forEach(show); return; }
    els.forEach(e => e.classList.remove('in'));
    this.io = new IntersectionObserver(es => es.forEach(e => { if (e.isIntersecting) { show(e.target as HTMLElement); this.io!.unobserve(e.target); } }), { threshold: 0.2 });
    els.forEach(e => this.io!.observe(e));

    this.roleIo?.disconnect();
    const steps = Array.from(root.querySelectorAll<HTMLElement>('.mv-step'));
    if (steps.length) {
      this.rolePaused.set(true);
      this.roleIo = new IntersectionObserver(es => es.forEach(e => {
        if (e.isIntersecting) this.roleIdx.set(+(e.target as HTMLElement).dataset['role']!);
      }), { rootMargin: '-45% 0px -45% 0px' });
      steps.forEach(st => this.roleIo!.observe(st));
    }
  }

  related = computed<NavProduct[]>(() => {
    const all = PRODUCT_GROUPS.flatMap(g => g.items);
    return (this.page()?.related ?? []).map(s => all.find(a => a.slug === s)!).filter(Boolean);
  });
}
