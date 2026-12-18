import { AfterViewInit, Component, ElementRef, OnDestroy, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { SiteIcon } from './site-icon';
import { DemoDialog } from './demo-dialog.service';

export interface LiveJourney {
  id: string;
  name: string;
  init: string;
  av: string;
  role: string;
  site: string;
  stage: 'On the road' | 'On site' | 'Returning' | 'Ended';
  cls: 'ip' | 'ok' | 'wait' | 'dn';
  start: string;
  km: string;
  dur: string;
  claim: string;
  photo: boolean;
  path: string;
  pinX: number;
  pinY: number;
}

/** Field Visits page: inspired by ClickUp Sprints' layout & visual rhythm. */
@Component({
  selector: 'site-field-visits-page',
  standalone: true,
  imports: [RouterLink, SiteIcon],
  templateUrl: './field-visits-page.html',
  styleUrls: ['./site-common.css', './projects-page.css', './field-visits-page.css'],
})
export class FieldVisitsPage implements AfterViewInit, OnDestroy {
  demo = inject(DemoDialog);
  private host = inject(ElementRef<HTMLElement>);
  private io?: IntersectionObserver;

  journeys: LiveJourney[] = [
    {
      id: 'FV-1042', name: 'Karan Shah', init: 'K', av: '', role: 'Field Engineer',
      site: 'Honda Plant · Manesar', stage: 'On site', cls: 'ok',
      start: '09:18 AM', km: '24.6 km', dur: '2h 15m', claim: '₹221', photo: true,
      path: 'M24 128 C 72 118, 92 64, 152 68 S 220 34, 268 42', pinX: 268, pinY: 42,
    },
    {
      id: 'FV-1043', name: 'Rohit Verma', init: 'R', av: 'a', role: 'Site Supervisor',
      site: 'Okhla Phase III · Plant B', stage: 'On the road', cls: 'ip',
      start: '10:05 AM', km: '14.2 km', dur: '52m', claim: '₹128', photo: false,
      path: 'M24 116 C 64 92, 112 114, 158 76 S 214 54, 248 62', pinX: 158, pinY: 76,
    },
    {
      id: 'FV-1044', name: 'Meera Nair', init: 'M', av: 'g', role: 'Client Delivery',
      site: 'Noida Sector 62 · Tower C', stage: 'Returning', cls: 'wait',
      start: '08:50 AM', km: '31.4 km', dur: '3h 10m', claim: '₹283', photo: true,
      path: 'M24 52 C 74 44, 118 98, 178 96 S 232 122, 268 112', pinX: 178, pinY: 96,
    },
    {
      id: 'FV-1045', name: 'Arjun Das', init: 'A', av: '', role: 'Service Tech',
      site: 'Gurugram Cyber Hub', stage: 'Ended', cls: 'dn',
      start: '08:15 AM', km: '19.8 km', dur: '2h 40m', claim: '₹178', photo: true,
      path: 'M24 120 C 80 70, 144 46, 206 58 S 246 88, 268 78', pinX: 268, pinY: 78,
    },
  ];

  sel = signal(0);
  selPaused = signal(false);
  private selTimer = setInterval(() => {
    if (!this.selPaused()) this.sel.set((this.sel() + 1) % this.journeys.length);
  }, 3000);
  pickJourney(i: number) { this.sel.set(i); this.selPaused.set(true); }

  /* Sprints-style Reporting section (overlapping dual cards + 3 segmented pills) */
  repTab = signal(0);
  repTabs = [
    {
      label: 'Live Routes & Km',
      body: 'See how your field team is pacing across the day with live route curves and recorded kilometres. Spot delays early and verify every stop without a single follow-up call.',
    },
    {
      label: 'Site Proof',
      body: 'Every client arrival captures a live camera photo stamped with GPS coordinates and time. Office geofences bypass automatically so approved field days count as present.',
    },
    {
      label: 'Claims & Pacing',
      body: 'Compare daily distance across projects and roll verified kilometres straight into monthly travel allowance—no odometer photos on WhatsApp and no manual Excel sheets.',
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
    const btn = (this.host.nativeElement as HTMLElement).querySelector<HTMLButtonElement>(`#fv-rep-${next}`);
    btn?.focus();
  }

  /* Bento stage filter demo */
  stageTab = signal<'road' | 'site' | 'return'>('site');

  /* Weekly distance velocity chart (Sprints-style) */
  weekBars = [
    { d: 'Mon', km: 28, h: 52 },
    { d: 'Tue', km: 42, h: 78 },
    { d: 'Wed', km: 35, h: 65 },
    { d: 'Thu', km: 54, h: 96 },
    { d: 'Fri', km: 46, h: 84 },
    { d: 'Sat', km: 21, h: 40 },
  ];

  /* Sprints-style automated rituals showcase */
  autoTab = signal(0);
  autoPaused = signal(false);
  private autoTimer = setInterval(() => {
    if (!this.autoPaused()) this.autoTab.set((this.autoTab() + 1) % 3);
  }, 5000);
  pickAuto(i: number) { this.autoTab.set(i); this.autoPaused.set(true); }
  onAutoKey(e: KeyboardEvent, i: number) {
    const len = this.rituals.length;
    let next = i;
    if (e.key === 'ArrowDown' || e.key === 'ArrowRight') next = (i + 1) % len;
    else if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') next = (i - 1 + len) % len;
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = len - 1;
    else return;
    e.preventDefault();
    this.pickAuto(next);
    const btn = (this.host.nativeElement as HTMLElement).querySelector<HTMLButtonElement>(`#fv-tab-${next}`);
    btn?.focus();
  }

  rituals = [
    {
      k: 'AUTO-ACTIVATE',
      t: 'Approved visits unlock on the day automatically',
      b: 'Once a manager approves FV-1042, MIRA activates it that morning, bypasses the office geofence, and marks field attendance the second the journey starts.',
    },
    {
      k: 'SMART ALERTS',
      t: 'Spot quiet phones and unclosed visits early',
      b: 'MIRA flags a journey if a phone goes quiet mid-route and nudges field staff to tap End journey before they head home.',
    },
    {
      k: 'PAYROLL & PROJECT ROLLUP',
      t: 'Kilometres and photos flow straight into claims',
      b: 'Every visit links to a project code. Recorded km, duration and site photos roll up to project logs and travel allowance with zero manual sheets.',
    },
  ];

  plus = [
    { i: 'folder', t: 'Linked to project codes', b: 'Every visit rolls up under the client and project it served.' },
    { i: 'calendar', t: 'Past-day route playback', b: 'Pick any earlier date to inspect routes, stops and timings.' },
    { i: 'shield', t: 'Leave conflict checks', b: 'Stops overlapping leave and field visit requests automatically.' },
    { i: 'phone', t: 'Built for the MIRA app', b: 'One tap to Start journey, capture live photo and End journey.' },
    { i: 'clock', t: 'Attendance synced', b: 'Approved field days count as present with zero regularisations.' },
    { i: 'receipt', t: 'Exportable visit logs', b: 'Filter by person, stage or date and export verified km reports.' },
  ];

  platform = [
    { i: 'users', t: 'HRMS', b: 'Employee records', r: '/product/hrms' },
    { i: 'clock', t: 'Attendance', b: 'Biometric and GPS', r: '/product/attendance' },
    { i: 'wallet', t: 'Payroll', b: 'Salaries and payslips', r: '/product/payroll' },
    { i: 'userPlus', t: 'Recruitment', b: 'Careers page and offers', r: '/product/recruitment' },
    { i: 'folder', t: 'Projects & Tasks', b: 'Tasks and hours', r: '/product/projects' },
    { i: 'file', t: 'Document Vault', b: 'Policies and watermarks', r: '/product/vault' },
  ];

  faqs = [
    { q: 'Does MIRA track employee phones after work hours?', a: 'Never. Phones share their GPS route strictly between tapping Start journey and End journey for an approved visit. The moment the visit ends, tracking stops.' },
    { q: 'What happens if a field engineer loses mobile signal at a plant or basement?', a: 'The MIRA app buffers route points and check-in timestamps on the device and syncs them automatically when signal returns. Managers also see a "Gone quiet" indicator if a phone stops reporting.' },
    { q: 'How does Field Visits work with Attendance and Leave?', a: 'Approved field visits automatically bypass the office geofence and count toward daily attendance, while blocking conflicting leave requests for the same date.' },
    { q: 'How is distance calculated for travel allowance?', a: 'MIRA computes recorded kilometres along the actual journey between Start and End, attaches site check-in photos as proof, and rolls up totals per employee and project for claims.' },
    { q: 'Can managers replay routes and stops from earlier dates?', a: 'Yes. Pick any past date in Live Field Visits or the Field Visit Log to review the recorded route, site photos, timings and kilometres logged.' },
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
    [this.selTimer, this.autoTimer].forEach(clearInterval);
  }
}
