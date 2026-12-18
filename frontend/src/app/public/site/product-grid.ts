import { AfterViewInit, Component, ElementRef, OnDestroy, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { SiteIcon } from './site-icon';
import { IconName } from './site-data';

type Area = 'people' | 'time' | 'money' | 'work';
interface Tile { name: string; icon: IconName; area: Area; link?: string }
interface Featured { id: string; name: string; icon: IconName; link?: string; col: number; row: number }

/**
 * "Everything your company runs on" (ClickUp-style): a wall of feature tiles
 * fading out at the edges, four large featured cards in the middle with a
 * small live preview, and a spotlight that hops from tile to tile.
 */
@Component({
  selector: 'site-product-grid',
  standalone: true,
  imports: [RouterLink, SiteIcon],
  templateUrl: './product-grid.html',
  styleUrls: ['./site-common.css', './product-grid.css'],
})
export class ProductGrid implements AfterViewInit, OnDestroy {
  private host = inject(ElementRef<HTMLElement>);

  featured: Featured[] = [
    // Staggered around the MIRA hub in the middle (cols 5-6, row 3).
    { id: 'hrms', name: 'HRMS', icon: 'users', link: 'hrms', col: 2, row: 1 },
    { id: 'payroll', name: 'Payroll', icon: 'wallet', link: 'payroll', col: 8, row: 1 },
    { id: 'attendance', name: 'Attendance', icon: 'clock', link: 'attendance', col: 3, row: 4 },
    { id: 'crm', name: 'CRM', icon: 'trending', col: 7, row: 4 },
  ];

  tiles: Tile[] = [
    { name: 'Biometric sync', area: 'time', icon: 'fingerprint', link: 'attendance' },
    { name: 'GPS clock-in', area: 'time', icon: 'map', link: 'attendance' },
    { name: 'Leave', area: 'time', icon: 'calendar', link: 'attendance' },
    { name: 'Shifts & rosters', area: 'time', icon: 'layers', link: 'attendance' },
    { name: 'Kiosk', area: 'time', icon: 'building', link: 'attendance' },
    { name: 'Payslips', area: 'money', icon: 'receipt', link: 'payroll' },
    { name: 'Full & final', area: 'money', icon: 'userMinus', link: 'payroll' },
    { name: 'Expenses', area: 'money', icon: 'wallet', link: 'payroll' },
    { name: 'Onboarding', area: 'people', icon: 'userPlus', link: 'hrms' },
    { name: 'Offboarding', area: 'people', icon: 'userMinus', link: 'hrms' },
    { name: 'Recruitment', area: 'people', icon: 'briefcase' },
    { name: 'Careers page', area: 'people', icon: 'users' },
    { name: 'Offer letters', area: 'people', icon: 'file', link: 'hrms' },
    { name: 'Letter templates', area: 'people', icon: 'file', link: 'hrms' },
    { name: 'Assets', area: 'people', icon: 'layers', link: 'hrms' },
    { name: 'Notices', area: 'people', icon: 'bell', link: 'hrms' },
    { name: 'Document Vault', area: 'work', icon: 'lock' },
    { name: 'Tasks', area: 'work', icon: 'check' },
    { name: 'Timesheets', area: 'time', icon: 'clock' },
    { name: 'Projects', area: 'work', icon: 'folder' },
    { name: 'Field visits', area: 'work', icon: 'map' },
    { name: 'Travel allowance', area: 'money', icon: 'receipt' },
    { name: 'Leads', area: 'money', icon: 'trending' },
    { name: 'Quotations', area: 'money', icon: 'file' },
    { name: 'Tickets', area: 'work', icon: 'bell' },
    { name: 'Approvals', area: 'work', icon: 'check' },
    { name: 'Reports', area: 'work', icon: 'chart' },
    { name: 'Work reports', area: 'work', icon: 'chart' },
    { name: 'Mobile app', area: 'work', icon: 'phone' },
    { name: 'Ask MIRA AI', area: 'work', icon: 'sparkles' },
    { name: 'Roles & access', area: 'people', icon: 'shield' },
    { name: 'DPDP privacy', area: 'people', icon: 'lock' },
  ];

  /** Hub-to-card lines, in % of the grid (10 cols x 5 rows). */
  lines = [
    { x: 25, y: 20 }, { x: 75, y: 20 }, { x: 35, y: 80 }, { x: 65, y: 80 },
  ];

  spot = signal(-1);
  shown = signal(false);
  private timer: any;
  private io?: IntersectionObserver;
  private reduced = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

  ngAfterViewInit() {
    if (typeof IntersectionObserver === 'undefined') { this.shown.set(true); return; }
    this.io = new IntersectionObserver(([e]) => {
      if (e.isIntersecting) { this.shown.set(true); this.run(); } else clearInterval(this.timer);
    }, { threshold: 0.2 });
    this.io.observe(this.host.nativeElement);
  }
  ngOnDestroy() { clearInterval(this.timer); this.io?.disconnect(); }

  /** Spotlight a random tile every 1.6s, never the same one twice in a row. */
  private run() {
    clearInterval(this.timer);
    if (this.reduced) return;
    this.timer = setInterval(() => {
      let n = this.spot();
      while (n === this.spot()) n = Math.floor(Math.random() * this.tiles.length);
      this.spot.set(n);
    }, 1600);
  }
}
