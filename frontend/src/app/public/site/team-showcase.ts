import { AfterViewInit, Component, ElementRef, OnDestroy, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { SiteIcon } from './site-icon';
import { DemoDialog } from './demo-dialog.service';
import { TEAM_SHOWS } from './team-data';
import { TEAM_VIEWS, SHIFT } from './team-views';

const STEP_MS = 8000;

/**
 * "Built for every team": a pill tab per team that auto-advances (with a
 * progress fill) until the visitor picks one. Each tab replays its board:
 * timeline bars grow in, then teammates' updates pop in one by one.
 */
@Component({
  selector: 'site-team-showcase',
  standalone: true,
  imports: [RouterLink, SiteIcon],
  templateUrl: './team-showcase.html',
  styleUrls: ['./site-common.css', './team-showcase.css'],
})
export class TeamShowcase implements AfterViewInit, OnDestroy {
  private host = inject(ElementRef<HTMLElement>);
  demo = inject(DemoDialog);

  shows = TEAM_SHOWS;
  views = TEAM_VIEWS;
  shift = SHIFT as Record<string, { label: string; color: string }>;
  activeId = signal(TEAM_SHOWS[0].id);
  show = computed(() => this.shows.find(s => s.id === this.activeId())!);
  /** Wrapped in an array so @for re-creates the board and its animations replay. */
  current = computed(() => [this.show()]);

  auto = signal(true);
  inView = signal(false);
  private timer: any;
  private io?: IntersectionObserver;

  ngAfterViewInit() {
    if (typeof IntersectionObserver === 'undefined') { this.inView.set(true); this.schedule(); return; }
    this.io = new IntersectionObserver(([e]) => {
      this.inView.set(e.isIntersecting);
      if (e.isIntersecting) this.schedule(); else clearTimeout(this.timer);
    }, { threshold: 0.35 });
    this.io.observe(this.host.nativeElement);
  }

  ngOnDestroy() { clearTimeout(this.timer); this.io?.disconnect(); }

  pick(id: string) {
    this.auto.set(false);
    clearTimeout(this.timer);
    this.activeId.set(id);
  }

  private schedule() {
    clearTimeout(this.timer);
    if (!this.auto()) return;
    this.timer = setTimeout(() => {
      const i = this.shows.findIndex(s => s.id === this.activeId());
      this.activeId.set(this.shows[(i + 1) % this.shows.length].id);
      this.schedule();
    }, STEP_MS);
  }

  barLeft(start: number, cols: number) { return (start / cols) * 100; }
  barWidth(span: number, cols: number) { return (span / cols) * 100; }
}
