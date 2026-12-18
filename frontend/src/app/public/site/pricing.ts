import { AfterViewInit, Component, ElementRef, OnDestroy, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { SiteIcon } from './site-icon';
import { DemoDialog } from './demo-dialog.service';
import { PLANS, COMPARE, PRICING_FAQ, PRICING_DRAFT, DEMO_HREF, Plan } from './site-data';

@Component({
  selector: 'app-site-pricing',
  standalone: true,
  imports: [RouterLink, SiteIcon],
  templateUrl: './pricing.html',
  styleUrls: ['./site-common.css', './projects-page.css', './pricing.css'],
})
export class SitePricing implements AfterViewInit, OnDestroy {
  private host = inject(ElementRef<HTMLElement>);
  private io?: IntersectionObserver;

  plans = PLANS;
  compare = COMPARE;
  faq = PRICING_FAQ;
  draft = PRICING_DRAFT;
  demoHref = DEMO_HREF;
  demo = inject(DemoDialog);

  cycle = signal<'monthly' | 'yearly'>('yearly');
  teamSize = signal(50);
  teamPresets = [25, 50, 100, 250];

  /* Collapsible comparison sections (all open by default, ClickUp Pricing style) */
  closedSecs = signal<Record<string, boolean>>({});
  toggleSec(name: string) {
    this.closedSecs.update(cur => ({ ...cur, [name]: !cur[name] }));
  }
  isSecOpen(name: string) { return !this.closedSecs()[name]; }

  openQ = signal(0);
  spot(e: MouseEvent) {
    const el = e.currentTarget as HTMLElement; const r = el.getBoundingClientRect();
    el.style.setProperty('--mx', `${e.clientX - r.left}px`); el.style.setProperty('--my', `${e.clientY - r.top}px`);
  }

  price(p: Plan): number | null {
    return this.cycle() === 'yearly' ? p.yearly : p.monthly;
  }

  monthlyTotal(p: Plan): string {
    const unit = this.price(p);
    if (unit === null) return 'Custom';
    return '₹' + (unit * this.teamSize()).toLocaleString('en-IN');
  }

  /** Largest yearly saving across plans, for the toggle label. */
  saving = Math.max(
    ...PLANS.filter(p => p.monthly && p.yearly).map(p => Math.round((1 - p.yearly! / p.monthly!) * 100)),
  );

  isBool(v: boolean | string): v is boolean { return typeof v === 'boolean'; }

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
