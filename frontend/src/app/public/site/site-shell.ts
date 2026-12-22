import { Component, HostListener, computed, effect, signal, inject, DestroyRef } from '@angular/core';
import { Router, RouterLink, RouterOutlet, NavigationEnd } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { filter } from 'rxjs';
import { SiteIcon } from './site-icon';
import { DemoDialog } from './demo-dialog.service';
import { DemoModal } from './demo-modal';
import { PRODUCT_GROUPS, DEMO_HREF, IconName } from './site-data';
import { environment } from '../../../environments/environment';
import { getAccessToken, getRefreshToken } from '../../core/token-storage';

export interface MegaPreview {
  key: string;
  tag: string;
  icon: IconName;
  title: string;
  winTitle: string;
  winBadge: string;
  slug?: string;
  ctaLabel: string;
  soon?: boolean;
}

const MEGA_PREVIEWS: Record<string, MegaPreview> = {
  all: {
    key: 'all',
    tag: 'All-in-one platform',
    icon: 'sparkles',
    title: 'One workspace for HR, payroll, sales & projects',
    winTitle: 'Acme Industries',
    winBadge: 'Live',
    ctaLabel: 'Book a demo',
  },
  hrms: {
    key: 'hrms',
    tag: 'People · HRMS',
    icon: 'users',
    title: 'Every employee, offer letter to final settlement',
    winTitle: 'Employee Directory',
    winBadge: '148 active',
    slug: 'hrms',
    ctaLabel: 'Explore HRMS',
  },
  attendance: {
    key: 'attendance',
    tag: 'People · Attendance',
    icon: 'clock',
    title: 'Know who’s in, without asking',
    winTitle: 'Today · Attendance',
    winBadge: 'Real-time',
    slug: 'attendance',
    ctaLabel: 'Explore Attendance',
  },
  payroll: {
    key: 'payroll',
    tag: 'People · Payroll',
    icon: 'wallet',
    title: 'Salaries done in one afternoon',
    winTitle: 'December Payroll',
    winBadge: '148 staff',
    slug: 'payroll',
    ctaLabel: 'Explore Payroll',
  },
  recruitment: {
    key: 'recruitment',
    tag: 'People · Recruitment',
    icon: 'userPlus',
    title: 'Every application becomes a hire',
    winTitle: 'Site Engineer · Noida',
    winBadge: '214 applied',
    slug: 'recruitment',
    ctaLabel: 'Explore Recruitment',
  },
  projects: {
    key: 'projects',
    tag: 'Work · Projects',
    icon: 'folder',
    title: 'Projects and tasks that deliver on time',
    winTitle: 'Projects · List',
    winBadge: '12 active',
    slug: 'projects',
    ctaLabel: 'Explore Projects',
  },
  'field-visits': {
    key: 'field-visits',
    tag: 'Work · Field Visits',
    icon: 'map',
    title: 'Live routes and verified travel claims',
    winTitle: 'Field Route · Karan',
    winBadge: 'Live',
    slug: 'field-visits',
    ctaLabel: 'Explore Field Visits',
  },
  vault: {
    key: 'vault',
    tag: 'Work · Document Vault',
    icon: 'file',
    title: 'Every policy & sheet, in the right hands',
    winTitle: 'HR Policies & Sheets',
    winBadge: 'New',
    slug: 'vault',
    ctaLabel: 'Explore Document Vault',
  },
  crm: {
    key: 'crm',
    tag: 'Revenue · CRM & Sales',
    icon: 'trending',
    title: 'Leads, deals and quotations in one flow',
    winTitle: 'Sales Pipeline',
    winBadge: 'Live',
    slug: 'crm',
    ctaLabel: 'Explore CRM & Sales',
  },
  mobile: {
    key: 'mobile',
    tag: 'Revenue · Mobile App',
    icon: 'phone',
    title: 'Clock-in, approvals & Vault on the go',
    winTitle: 'MIRA Mobile',
    winBadge: 'Live',
    slug: 'mobile',
    ctaLabel: 'Explore Mobile App',
  },
};

/** Shared top menu and footer for every public marketing page. */
@Component({
  selector: 'app-site-shell',
  standalone: true,
  imports: [RouterOutlet, RouterLink, SiteIcon, DemoModal],
  templateUrl: './site-shell.html',
  styleUrls: ['./site-common.css', './site-shell.css'],
})
export class SiteShell {
  private router = inject(Router);

  /** Chat, Vault and Mobile have their own top-bar links, so the Features menu leaves them out (22 Dec 2026). */
  groups = PRODUCT_GROUPS.map(g => ({ ...g, items: g.items.filter(p => !['vault', 'mobile', 'chat'].includes(p.slug)) })).filter(g => g.items.length);
  demoHref = DEMO_HREF;
  demo = inject(DemoDialog);
  showSignup = environment.publicSignupEnabled;
  year = new Date().getFullYear();

  scrolled = signal(false);
  menuOpen = signal(false);
  mobileOpen = signal(false);
  mobilePanel = signal<'main' | 'products'>('main');

  toggleMobile() {
    this.mobilePanel.set('main');
    this.mobileOpen.set(!this.mobileOpen());
  }
  hoveredSlug = signal<string | null>(null);

  activePreview = computed<MegaPreview>(() => {
    const slug = this.hoveredSlug();
    return (slug && MEGA_PREVIEWS[slug]) ? MEGA_PREVIEWS[slug] : MEGA_PREVIEWS['all'];
  });

  setMenu(open: boolean) {
    this.menuOpen.set(open);
    if (!open) this.hoveredSlug.set(null);
  }

  constructor() {
    // A remembered, signed-in visitor goes straight to their workspace.
    if (this.router.url === '/' && (getAccessToken() || getRefreshToken())) {
      queueMicrotask(() => this.router.navigateByUrl('/dashboard'));
    }
    effect(() => {
      if (typeof document !== 'undefined') { const v = this.mobileOpen() ? 'hidden' : ''; document.body.style.overflow = v; document.documentElement.style.overflow = v; }
    });
    this.router.events
      .pipe(filter(e => e instanceof NavigationEnd), takeUntilDestroyed(inject(DestroyRef)))
      .subscribe(() => {
        this.setMenu(false);
        this.mobileOpen.set(false);
        if (typeof window !== 'undefined') window.scrollTo({ top: 0 });
      });
  }

  @HostListener('window:scroll')
  onScroll() { this.scrolled.set(window.scrollY > 8); }

  @HostListener('document:keydown.escape')
  onEsc() { this.setMenu(false); this.mobileOpen.set(false); }
}
