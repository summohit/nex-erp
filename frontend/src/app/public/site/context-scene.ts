import { AfterViewInit, Component, ElementRef, NgZone, OnDestroy, inject, signal } from '@angular/core';
import { SiteIcon } from './site-icon';
import { DemoDialog } from './demo-dialog.service';

/**
 * Two monday.com-style scroll scenes, with MIRA content.
 * 1. "Work in one place": a giant headline, and cards from across MIRA
 *    (attendance, payroll, vault, leads, integrations) that drift in towards
 *    a phone in the middle. The phone starts as a line sketch and fills with
 *    colour as you scroll.
 * 2. "Full control": a giant headline on grey, with role permissions that
 *    switch on and an approval chain that completes as it scrolls in.
 * Scroll progress is written to CSS variables (--p, --q) outside Angular.
 */
@Component({
  selector: 'site-context-scene',
  standalone: true,
  imports: [SiteIcon],
  templateUrl: './context-scene.html',
  styleUrls: ['./site-common.css', './context-scene.css'],
})
export class ContextScene implements AfterViewInit, OnDestroy {
  private host = inject(ElementRef<HTMLElement>);
  private zone = inject(NgZone);
  demo = inject(DemoDialog);

  roles = [
    { name: 'Super Admin', perms: [1, 1, 1, 1] },
    { name: 'HR', perms: [1, 1, 0, 1] },
    { name: 'Manager', perms: [1, 0, 0, 1] },
    { name: 'Employee', perms: [1, 0, 0, 0] },
  ];
  permCols = ['Attendance', 'People', 'Payroll', 'Approvals'];
  chain = [
    { who: 'Rohit · Employee', what: 'Applied for 2 days CL' },
    { who: 'Neha · Manager', what: 'Approved' },
    { who: 'HR', what: 'Approved · balance updated' },
  ];
  full = signal(false);

  private raf = 0;
  private onScroll = () => { cancelAnimationFrame(this.raf); this.raf = requestAnimationFrame(() => this.update()); };

  ngAfterViewInit() {
    this.zone.runOutsideAngular(() => {
      addEventListener('scroll', this.onScroll, { passive: true });
      addEventListener('resize', this.onScroll);
    });
    this.update();
  }
  ngOnDestroy() { removeEventListener('scroll', this.onScroll); removeEventListener('resize', this.onScroll); cancelAnimationFrame(this.raf); }

  private update() {
    const root = this.host.nativeElement as HTMLElement;
    const vh = innerHeight;
    const scene = root.querySelector('.ctx') as HTMLElement;
    const ctl = root.querySelector('.ctl') as HTMLElement;
    if (scene) {
      const r = scene.getBoundingClientRect();
      const p = Math.min(1, Math.max(0, -r.top / Math.max(1, r.height - vh)));
      scene.style.setProperty('--p', p.toFixed(3));
    }
    if (ctl) {
      const r = ctl.getBoundingClientRect();
      const q = Math.min(1, Math.max(0, (vh - r.top) / (vh * 0.9)));
      ctl.style.setProperty('--q', q.toFixed(3));
      const on = q > 0.6;
      if (on !== this.full()) this.zone.run(() => this.full.set(on));
    }
  }
}
