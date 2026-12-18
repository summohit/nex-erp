import { Component, OnDestroy, OnInit, input, signal } from '@angular/core';
import { SiteIcon } from './site-icon';
import { IconName } from './site-data';

interface Nav { icon: IconName; label: string; count?: number }

/**
 * The big app window under a product hero (ClickUp feature-page style).
 * Same chrome for every product; the main area plays a small live loop
 * that fits the product: a joiner moving through onboarding, clock-ins
 * arriving, a payroll run completing.
 */
@Component({
  selector: 'site-product-app',
  standalone: true,
  imports: [SiteIcon],
  templateUrl: './product-app.html',
  styleUrls: ['./site-common.css', './product-app.css'],
})
export class ProductApp implements OnInit, OnDestroy {
  slug = input.required<string>();
  tick = signal(0);
  private timer: any;

  nav: Record<string, Nav[]> = {
    hrms: [
      { icon: 'users', label: 'Directory', count: 148 }, { icon: 'userPlus', label: 'Onboarding', count: 3 },
      { icon: 'userMinus', label: 'Offboarding', count: 1 }, { icon: 'file', label: 'Documents' },
      { icon: 'layers', label: 'Assets' }, { icon: 'bell', label: 'Notices' },
    ],
    attendance: [
      { icon: 'clock', label: 'Today', count: 142 }, { icon: 'layers', label: 'Roster' },
      { icon: 'calendar', label: 'Leave', count: 6 }, { icon: 'check', label: 'Regularise', count: 2 },
      { icon: 'map', label: 'Field visits' }, { icon: 'fingerprint', label: 'Devices' },
    ],
    payroll: [
      { icon: 'wallet', label: 'Payroll runs' }, { icon: 'receipt', label: 'Payslips', count: 148 },
      { icon: 'chart', label: 'Salary structure' }, { icon: 'userMinus', label: 'Full & final', count: 1 },
      { icon: 'file', label: 'Expenses', count: 4 }, { icon: 'shield', label: 'Bank changes' },
    ],
  };

  /* HRMS */
  steps = ['Offer accepted', 'Profile filled', 'Documents checked', 'Laptop assigned', 'Login created'];
  people = [
    { n: 'Karan Shah', r: 'Site Engineer', d: 'Operations', s: 'Active', c: 'b' },
    { n: 'Meera Nair', r: 'HR Executive', d: 'HR', s: 'Active', c: 'g' },
    { n: 'Arjun Das', r: 'Accountant', d: 'Finance', s: 'Probation', c: 'a' },
    { n: 'Sana Khan', r: 'Sales Lead', d: 'Sales', s: 'Active', c: 'p' },
  ];

  /* Attendance */
  punches = [
    { n: 'Karan Shah', t: '09:41', how: 'GPS · Noida site', c: 'b' },
    { n: 'Meera Nair', t: '09:28', how: 'Biometric · Office', c: 'g' },
    { n: 'Rohit Verma', t: '09:52', how: 'Kiosk · Plant 2', c: 'a', late: true },
    { n: 'Sana Khan', t: '09:15', how: 'GPS · Client visit', c: 'p' },
    { n: 'Dev Malhotra', t: '09:33', how: 'Biometric · Office', c: 'b' },
  ];

  /* Payroll */
  run = ['Attendance locked', 'LOP & leave', 'PF, ESI, TDS', 'Review exceptions', 'Mark paid'];
  depts = [{ n: 'Operations', v: 28.4, w: 92 }, { n: 'Engineering', v: 18.1, w: 64 }, { n: 'Sales', v: 12.6, w: 46 }, { n: 'Finance & HR', v: 9.1, w: 34 }];

  ngOnInit() {
    const reduced = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (reduced) { this.tick.set(9); return; }
    this.timer = setInterval(() => this.tick.set((this.tick() + 1) % 9), 1100);
  }
  ngOnDestroy() { clearInterval(this.timer); }
}
