import { AfterViewInit, Component, ElementRef, OnDestroy, inject, signal } from '@angular/core';
import { SiteIcon } from './site-icon';
import { IconName } from './site-data';

interface Stage {
  icon: IconName;
  title: string;
  strong: string;
  rest: string;
  tip: string;
  /** Node position on the ribbon, in viewBox units (1200 x 300). */
  x: number;
  y: number;
}

/** The ribbon: tangled on the left (the old way), smooth through MIRA's four steps. */
const PATH =
  'M -10 150 C 60 150, 90 70, 160 80 C 240 92, 230 220, 150 215 C 70 210, 90 95, 190 100 ' +
  'C 270 104, 280 190, 230 195 C 180 200, 220 140, 300 145 C 360 148, 380 150, 412 150 ' +
  'C 520 150, 540 140, 637 140 C 740 140, 760 150, 862 150 C 960 150, 990 140, 1087 140 ' +
  'C 1150 140, 1180 142, 1210 142';

/**
 * "From clock-in to payslip" (ClickUp-style): a ribbon that starts as a knot
 * of registers, sheets and WhatsApp, then runs clean through four steps.
 * The ribbon draws itself in, a dot keeps travelling along it, the steps
 * light up in turn, and hovering a step (or the old way) takes over.
 */
@Component({
  selector: 'site-flow-ribbon',
  standalone: true,
  imports: [SiteIcon],
  templateUrl: './flow-ribbon.html',
  styleUrls: ['./site-common.css', './flow-ribbon.css'],
})
export class FlowRibbon implements AfterViewInit, OnDestroy {
  private host = inject(ElementRef<HTMLElement>);
  path = PATH;

  stages: Stage[] = [
    { icon: 'fingerprint', title: 'Clock in', strong: 'Biometric, GPS or kiosk,', rest: 'with a live photo for field staff.', tip: 'Karan · 09:41 · GPS Noida', x: 412, y: 150 },
    { icon: 'calendar', title: 'Leave & shifts', strong: 'Rosters and leave rules', rest: 'applied before anyone asks.', tip: 'CL approved · Late regularised', x: 637, y: 140 },
    { icon: 'wallet', title: 'Payroll', strong: 'LOP, PF and expenses', rest: 'worked out in one run.', tip: 'Net pay ₹51,743 calculated', x: 862, y: 150 },
    { icon: 'receipt', title: 'Payslip', strong: 'In every inbox and app', rest: 'the minute you mark it paid.', tip: 'Payslips sent to 148 people', x: 1087, y: 140 },
  ];

  /** The knot: old tools and the questions they cause. */
  oldTools: { icon: IconName; x: number; y: number; label: string }[] = [
    { icon: 'file', x: 92, y: 62, label: 'Spreadsheet' },
    { icon: 'phone', x: 228, y: 120, label: 'WhatsApp' },
    { icon: 'clock', x: 120, y: 222, label: 'Register' },
  ];
  questions = [
    { text: 'Which sheet is the latest?', x: 2, y: 4 },
    { text: 'Who approved this leave?', x: 14, y: 26 },
    { text: 'Was Karan late on the 14th?', x: 4, y: 78 },
  ];

  /** -1 = the old way, 0..3 = a step. */
  active = signal(0);
  shown = signal(false);
  private paused = false;
  private timer: any;
  private io?: IntersectionObserver;
  private reduced = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

  ngAfterViewInit() {
    if (typeof IntersectionObserver === 'undefined') { this.shown.set(true); return; }
    this.io = new IntersectionObserver(([e]) => {
      if (e.isIntersecting) { this.shown.set(true); this.cycle(); } else clearInterval(this.timer);
    }, { threshold: 0.3 });
    this.io.observe(this.host.nativeElement);
  }
  ngOnDestroy() { clearInterval(this.timer); this.io?.disconnect(); }

  focus(i: number) { this.paused = true; this.active.set(i); }
  blur() { this.paused = false; }

  /** Without hover: the old way, then each step, round and round. */
  private cycle() {
    clearInterval(this.timer);
    if (this.reduced) return;
    this.timer = setInterval(() => {
      if (this.paused) return;
      this.active.set(this.active() >= 3 ? -1 : this.active() + 1);
    }, 2600);
  }

  /** Connector from a node down to its column (column line sits 90 units left). */
  connector(s: Stage) { return `${s.x},${s.y + 28} ${s.x - 90},${s.y + 100} ${s.x - 90},300`; }
}
