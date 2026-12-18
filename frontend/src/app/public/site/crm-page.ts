import { AfterViewInit, Component, ElementRef, OnDestroy, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { SiteIcon } from './site-icon';
import { DemoDialog } from './demo-dialog.service';

/** CRM & Sales page: inspired by ClickUp's Sales Teams page (clickup.com/teams/sales). */
@Component({
  selector: 'site-crm-page',
  standalone: true,
  imports: [RouterLink, SiteIcon],
  templateUrl: './crm-page.html',
  styleUrls: ['./site-common.css', './projects-page.css', './crm-page.css'],
})
export class CrmPage implements AfterViewInit, OnDestroy {
  demo = inject(DemoDialog);
  private host = inject(ElementRef<HTMLElement>);
  private io?: IntersectionObserver;

  /* Hero interactive workspace view switcher (Board / List / Quotations) */
  heroView = signal<'board' | 'list' | 'quotes'>('board');

  deals = [
    { name: 'Apex Infra', contact: 'R. Kapoor', stage: 'Proposal', cls: 'ip', val: '₹6.8L', owner: 'A', av: '', qt: 'QT-204', due: 'Today' },
    { name: 'Metro Grid', contact: 'S. Nair', stage: 'Won', cls: 'ok', val: '₹9.2L', owner: 'K', av: 'g', qt: 'QT-198', due: 'Closed' },
    { name: 'Kaveri Tech', contact: 'V. Joshi', stage: 'Qualified', cls: 'wait', val: '₹2.4L', owner: 'M', av: 'a', qt: 'QT-207', due: 'Tomorrow' },
    { name: 'Surya Controls', contact: 'P. Verma', stage: 'Proposal', cls: 'ip', val: '₹4.5L', owner: 'A', av: '', qt: 'QT-209', due: '20 Dec' },
  ];

  /* Section 3: Sales Reporting overlapping dual cards + 3 segmented pills */
  repTab = signal(0);
  repTabs = [
    {
      label: 'Pipeline & Forecast',
      body: 'See every open deal by stage, owner and expected close date. Spot stalled proposals before month-end and forecast revenue from real pipeline numbers.',
    },
    {
      label: 'Lead Capture',
      body: 'Publish shareable MIRA lead forms for your website, ads or trade shows. Every inquiry lands in your pipeline with source tags and an assigned owner.',
    },
    {
      label: 'Quotations & Handoff',
      body: 'Generate GST-ready branded PDF quotations in seconds, track revisions, and convert won deals directly into live Projects with zero re-typing.',
    },
  ];
  onRepKey(e: KeyboardEvent, i: number) {
    const len = this.repTabs.length;
    let next = i;
    if (e.key === 'ArrowRight') next = (i + 1) % len;
    else if (e.key === 'ArrowLeft') next = (i - 1 + len) % len;
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = len - 1;
    else return;
    e.preventDefault();
    this.repTab.set(next);
    const btn = (this.host.nativeElement as HTMLElement).querySelector<HTMLButtonElement>(`#crm-rep-${next}`);
    btn?.focus();
  }

  /* Bento Card 1: Multi-view pipeline switcher */
  bentoView = signal<'board' | 'list' | 'table'>('board');

  plus = [
    { i: 'layers', t: 'Custom deal stages', b: 'Match your exact sales funnel from inquiry to closed-won.' },
    { i: 'chart', t: 'Lead source tracking', b: 'Know which channels bring deals that actually close.' },
    { i: 'receipt', t: 'Quotation revisions', b: 'Update line items and keep every quote version logged.' },
    { i: 'bell', t: 'Follow-up reminders', b: 'Never let a hot proposal go cold in someone’s inbox.' },
    { i: 'lock', t: 'Role-based visibility', b: 'Reps see their own leads; managers see the full funnel.' },
    { i: 'file', t: 'Instant PDF & exports', b: 'Download branded quotations and pipeline reports in a click.' },
  ];

  platform = [
    { i: 'users', t: 'HRMS', b: 'Employee records', r: '/product/hrms' },
    { i: 'clock', t: 'Attendance', b: 'Biometric and GPS', r: '/product/attendance' },
    { i: 'wallet', t: 'Payroll', b: 'Salaries and payslips', r: '/product/payroll' },
    { i: 'folder', t: 'Projects & Tasks', b: 'Tasks and hours', r: '/product/projects' },
    { i: 'map', t: 'Field Visits', b: 'Live routes & claims', r: '/product/field-visits' },
    { i: 'file', t: 'Document Vault', b: 'Policies & watermarks', r: '/product/vault' },
  ];

  faqs = [
    { q: 'Can we generate GST-compliant branded quotations from MIRA?', a: 'Yes. Add line items, quantities, GST percentages, and your standard terms once—MIRA generates a clean, branded PDF quotation with auto-numbered codes (like QT-204) ready to send.' },
    { q: 'How do website or campaign leads enter the CRM?', a: 'Create public MIRA lead forms in minutes and embed or share their link. Every submission automatically creates a lead with its source tag and notifies the assigned sales rep.' },
    { q: 'What happens after a deal is marked Won?', a: 'Because Sales and Projects live in the same MIRA workspace, the client details, quotation scope and notes stay right there when your delivery team spins up the project—nothing is copied twice.' },
    { q: 'How do follow-up reminders work for open proposals?', a: 'Set a follow-up date on any lead or quotation and MIRA surfaces due follow-ups on the dashboard so no proposal goes cold in someone’s inbox.' },
    { q: 'Can sales reps only see their own leads while managers see everything?', a: 'Yes. Permissions are role-scoped so individual reps stay focused on their assigned pipeline while sales heads and admins see company-wide dashboards and forecasts.' },
  ];
  openQ = signal(0);
  spot(e: MouseEvent) {
    const el = e.currentTarget as HTMLElement; const r = el.getBoundingClientRect();
    el.style.setProperty('--mx', `${e.clientX - r.left}px`); el.style.setProperty('--my', `${e.clientY - r.top}px`);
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
    }), { threshold: 0.15 });
    root.querySelectorAll('[data-reveal]').forEach(el => this.io!.observe(el));
  }

  ngOnDestroy() {
    this.io?.disconnect();
  }
}
