import { AfterViewInit, Component, ElementRef, OnDestroy, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { SiteIcon } from './site-icon';
import { SALES_EMAIL } from './site-data';
import { environment } from '../../../environments/environment';

interface CountryOpt {
  code: string;
  label: string;
  dial: string;
}

/** Connect with sales page: enhanced MondayCRM-style form + unified MIRA dark FAQ & beam CTA. */
@Component({
  selector: 'app-site-connect-sales',
  standalone: true,
  imports: [FormsModule, RouterLink, SiteIcon],
  templateUrl: './connect-sales.html',
  styleUrls: ['./site-common.css', './projects-page.css', './connect-sales.css'],
})
export class ConnectSalesPage implements AfterViewInit, OnDestroy {
  private router = inject(Router);
  private host = inject(ElementRef<HTMLElement>);
  private io?: IntersectionObserver;

  salesEmail = SALES_EMAIL;

  countries: CountryOpt[] = [
    { code: 'IN', label: 'India (भारत)', dial: '+91 ' },
    { code: 'AE', label: 'UAE', dial: '+971 ' },
    { code: 'SG', label: 'Singapore', dial: '+65 ' },
    { code: 'US', label: 'United States', dial: '+1 ' },
    { code: 'GB', label: 'United Kingdom', dial: '+44 ' },
    { code: 'OTHER', label: 'Other', dial: '+' },
  ];

  sizes = ['1-19', '20-49', '50-99', '100-250', '251-1500', '1500+'];

  highlights = [
    'Watch MIRA in action, fit to your HR, payroll and delivery process',
    'See how MIRA AI handles admin work so your team moves faster',
    'Get tailored pricing based on your team size and needs',
  ];

  badges = [
    { top: '2026', title: 'Built for India', sub: 'PF · ESI · TDS · GST', tone: 'bl', icon: 'building' },
    { top: 'PRIVACY', title: 'DPDP Ready', sub: 'Consent & Audit', tone: 'gr', icon: 'shield' },
    { top: 'MOBILE', title: 'GPS & Photo', sub: 'Android Live', tone: 'tl', icon: 'map' },
    { top: 'SETUP', title: 'Guided Go-Live', sub: 'Free Migration', tone: 'am', icon: 'zap' },
  ];

  callSteps = [
    { n: '01', title: 'Map your current workflow', body: 'Share what you use today—biometric devices, Excel payroll, or scattered forms.' },
    { n: '02', title: 'Live walkthrough on your structure', body: 'A focused 30-minute call showing your shifts, leave rules, payroll and modules.' },
    { n: '03', title: 'Clear rollout plan & quote', body: 'Leave with an exact per-employee quote and a 1-week migration plan.' },
  ];

  faqs = [
    { q: 'How quickly will the sales team get back to me?', a: 'We respond within one working day—usually within a few hours during Indian business hours (Mon–Sat)—with a link to pick a 30-minute slot.' },
    { q: 'Will the demo be generic or tailored to our company?', a: 'Every walkthrough is built around your team size, attendance setup (biometric, GPS or kiosk), payroll components and the modules you want to run.' },
    { q: 'Can we try MIRA with our own data before committing?', a: 'Yes. After our call, we can set up a guided trial workspace with your employee list, shifts and policies so your team can test it hands-on.' },
    { q: 'Do you help migrate employees and data from spreadsheets or our old software?', a: 'Yes. Guided data import—employees, reporting lines, assets and policies—is included so your team can go live in about a week.' },
    { q: 'Can we start with HRMS & Payroll and add Projects, Vault or CRM later?', a: 'Absolutely. Every module reads the same employee record, so you can start with what you need today and turn on additional modules anytime.' },
  ];
  openQ = signal(0);
  spot(e: MouseEvent) {
    const el = e.currentTarget as HTMLElement; const r = el.getBoundingClientRect();
    el.style.setProperty('--mx', `${e.clientX - r.left}px`); el.style.setProperty('--my', `${e.clientY - r.top}px`);
  }

  form = {
    firstName: '',
    lastName: '',
    email: '',
    jobTitle: '',
    country: 'IN',
    phone: '+91 ',
    companyName: '',
    companySize: '',
    helpText: '',
    website: '', // honeypot
  };

  sending = signal(false);
  sent = signal(false);
  error = signal('');
  tried = signal(false);
  touched = new Set<string>();

  onCountryChange(code: string) {
    this.form.country = code;
    const match = this.countries.find(c => c.code === code);
    if (!match) return;
    const digitsOnly = this.form.phone.replace(/^\+\d*\s*/, '');
    this.form.phone = `${match.dial}${digitsOnly}`;
  }

  get emailOk() { return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(this.form.email.trim()); }
  get phoneOk() { return this.form.phone.replace(/\D/g, '').length >= 7; }

  get errors(): Record<'firstName' | 'lastName' | 'email' | 'phone' | 'companyName' | 'companySize', string> {
    const f = this.form;
    return {
      firstName: f.firstName.trim() ? '' : 'Please enter your first name.',
      lastName: f.lastName.trim() ? '' : 'Please enter your last name.',
      email: !f.email.trim() ? 'Please enter your work email.' : this.emailOk ? '' : 'Enter a valid work email.',
      phone: !f.phone.trim() ? 'Please enter a phone number.' : this.phoneOk ? '' : 'Enter a valid phone number.',
      companyName: f.companyName.trim() ? '' : 'Please enter your company name.',
      companySize: f.companySize ? '' : 'Please select your company size.',
    };
  }

  show(field: 'firstName' | 'lastName' | 'email' | 'phone' | 'companyName' | 'companySize') {
    return (this.tried() || this.touched.has(field)) ? this.errors[field] : '';
  }

  get valid() { return Object.values(this.errors).every(e => !e); }

  scrollToForm(e: Event) {
    e.preventDefault();
    const el = (this.host.nativeElement as HTMLElement).querySelector<HTMLElement>('.cs-card');
    el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    setTimeout(() => el?.querySelector<HTMLInputElement>('input[name="firstName"]')?.focus(), 350);
  }

  reset() {
    this.sent.set(false);
    this.tried.set(false);
    this.error.set('');
    this.touched.clear();
    this.form = {
      firstName: '',
      lastName: '',
      email: '',
      jobTitle: '',
      country: 'IN',
      phone: '+91 ',
      companyName: '',
      companySize: '',
      helpText: '',
      website: '',
    };
  }

  async submit() {
    this.tried.set(true);
    this.error.set('');
    if (!this.valid) {
      setTimeout(() => (document.querySelector('.cs-card [aria-invalid="true"]') as HTMLElement | null)?.focus(), 0);
      return;
    }
    if (this.sending()) return;
    this.sending.set(true);
    try {
      const metaParts = [
        this.form.jobTitle.trim() ? `Job title: ${this.form.jobTitle.trim()}` : '',
        this.form.companySize ? `Company size: ${this.form.companySize}` : '',
        this.form.helpText.trim(),
      ].filter(Boolean);

      const res = await fetch(`${environment.apiUrl}/public/demo-requests`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          companyName: this.form.companyName.trim(),
          contactName: `${this.form.firstName.trim()} ${this.form.lastName.trim()}`.trim(),
          email: this.form.email.trim(),
          phone: this.form.phone.trim(),
          requirement: metaParts.join(' · '),
          website: this.form.website,
          sourcePage: this.router.url,
        }),
      });
      if (res.status === 429) throw new Error('Too many requests. Please try again in a few minutes.');
      if (!res.ok) {
        const j = await res.json().catch(() => null);
        throw new Error(j?.message || 'Something went wrong. Please try again.');
      }
      this.sent.set(true);
    } catch (e: any) {
      this.error.set(e?.message || 'Could not send. Please check your connection.');
    } finally {
      this.sending.set(false);
    }
  }

  ngAfterViewInit() {
    const root = this.host.nativeElement as HTMLElement;
    const reduced = typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduced || typeof IntersectionObserver === 'undefined') {
      root.querySelectorAll('[data-reveal]').forEach(el => el.classList.add('in'));
      return;
    }
    this.io = new IntersectionObserver(es => es.forEach(e => {
      if (e.isIntersecting) { e.target.classList.add('in'); this.io!.unobserve(e.target); }
    }), { threshold: 0.12 });
    root.querySelectorAll('[data-reveal]').forEach(el => this.io!.observe(el));
  }

  ngOnDestroy() {
    this.io?.disconnect();
  }
}
