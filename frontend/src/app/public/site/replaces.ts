import { AfterViewInit, Component, ElementRef, OnDestroy, inject, signal } from '@angular/core';
import { SiteIcon } from './site-icon';
import { IconName } from './site-data';

/**
 * "MIRA replaces" band: the old tools appear as tiles, get crossed out one by
 * one, and the MIRA card lights up. Plays once when it scrolls into view.
 */
@Component({
  selector: 'site-replaces',
  standalone: true,
  imports: [SiteIcon],
  template: `
  <section class="rp" [class.play]="play()">
    <div class="wrap rp-grid">
      <div class="rp-copy">
        <span class="eyebrow">Retire the patchwork</span>
        <h2>Five tools and a WhatsApp group, <span>replaced by one.</span></h2>
        <p>Everything your team juggles today lives in MIRA, on one login, with one set of numbers.</p>
      </div>

      <div class="rp-visual">
        <ul class="tiles">
          @for (t of tools; track t.name; let i = $index) {
            <li [style.--d]="i">
              <span class="ti"><site-icon [name]="t.icon" [size]="18" /></span>
              <span class="tn"><b>{{ t.name }}</b><small>{{ t.was }}</small></span>
              <span class="x" aria-hidden="true">✕</span>
            </li>
          }
        </ul>

        <svg class="flow" viewBox="0 0 60 200" preserveAspectRatio="none" aria-hidden="true">
          <path d="M0 20 C 30 20, 30 100, 60 100" /><path d="M0 100 L 60 100" /><path d="M0 180 C 30 180, 30 100, 60 100" />
        </svg>

        <div class="mira">
          <img src="/mira-small-logo.png" alt="" />
          <b>MIRA</b>
          <small>One workspace</small>
          <ul>
            <li><site-icon name="check" [size]="14" [stroke]="2.6" />One login</li>
            <li><site-icon name="check" [size]="14" [stroke]="2.6" />One source of truth</li>
            <li><site-icon name="check" [size]="14" [stroke]="2.6" />Works on mobile</li>
          </ul>
        </div>
      </div>
    </div>
  </section>`,
  styleUrls: ['./site-common.css', './replaces.css'],
})
export class SiteReplaces implements AfterViewInit, OnDestroy {
  private host = inject(ElementRef<HTMLElement>);
  play = signal(false);
  private io?: IntersectionObserver;

  tools: { icon: IconName; name: string; was: string }[] = [
    { icon: 'fingerprint', name: 'Attendance register', was: 'Paper & device exports' },
    { icon: 'wallet', name: 'Payroll spreadsheet', was: 'Excel, every month' },
    { icon: 'calendar', name: 'Leave tracker', was: 'Shared sheet' },
    { icon: 'bell', name: 'Approvals', was: 'WhatsApp threads' },
    { icon: 'trending', name: 'Separate CRM', was: 'Another login' },
    { icon: 'folder', name: 'Shared drives', was: 'Files everywhere' },
  ];

  ngAfterViewInit() {
    if (typeof IntersectionObserver === 'undefined') { this.play.set(true); return; }
    this.io = new IntersectionObserver(([e]) => {
      if (e.isIntersecting) { this.play.set(true); this.io?.disconnect(); }
    }, { threshold: 0.4 });
    this.io.observe(this.host.nativeElement);
  }
  ngOnDestroy() { this.io?.disconnect(); }
}
