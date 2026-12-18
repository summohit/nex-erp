import { Component, inject, signal, computed } from '@angular/core';
import { RouterLink } from '@angular/router';
import { SiteIcon } from './site-icon';
import { DemoDialog } from './demo-dialog.service';
import { HeroBoardComponent } from './hero-board';
import { TeamShowcase } from './team-showcase';
import { SiteReplaces } from './replaces';
import { ProductGrid } from './product-grid';
import { FlowRibbon } from './flow-ribbon';
import { DarkStory } from './dark-story';
import { ContextScene } from './context-scene';
import { HERO_BOARDS } from './hero-data';
import { PRODUCT_GROUPS, DEMO_HREF, IconName } from './site-data';
import { environment } from '../../../environments/environment';

@Component({
  selector: 'app-site-home',
  standalone: true,
  imports: [RouterLink, SiteIcon, HeroBoardComponent, TeamShowcase, SiteReplaces, ProductGrid, FlowRibbon, DarkStory, ContextScene],
  templateUrl: './home.html',
  styleUrls: ['./site-common.css', './home.css'],
})
export class SiteHome {
  demoHref = DEMO_HREF;
  demo = inject(DemoDialog);
  showSignup = environment.publicSignupEnabled;
  groups = PRODUCT_GROUPS;
  boards = HERO_BOARDS;
  boardId = signal(HERO_BOARDS[0].id);
  board = computed(() => this.boards.find(b => b.id === this.boardId())!);
  pick(id: string) { this.boardId.set(id); }


  flow: { icon: IconName; title: string; body: string }[] = [
    { icon: 'fingerprint', title: 'Clock in', body: 'Biometric, GPS or kiosk' },
    { icon: 'calendar', title: 'Leave & shifts', body: 'Rules applied automatically' },
    { icon: 'wallet', title: 'Payroll', body: 'LOP and PF worked out' },
    { icon: 'receipt', title: 'Payslip', body: 'Sent to every employee' },
  ];

  trust: { icon: IconName; title: string; body: string }[] = [
    { icon: 'shield', title: 'Role-based access', body: 'Each role sees only what it needs. Payroll can be limited to one person.' },
    { icon: 'lock', title: 'DPDP ready', body: 'Privacy notice, consent, data retention and breach records built in.' },
    { icon: 'layers', title: 'Audit trail', body: 'Who changed what and when, on records, documents and approvals.' },
  ];

  faq = [
    { q: 'Do we have to use every module?', a: 'No. Start with what you need, such as attendance and payroll, and turn on more later.' },
    { q: 'Is there a mobile app?', a: 'Yes. Employees clock in, apply for leave and approve requests from Android, with iOS on the way.' },
    { q: 'How long does setup take?', a: 'Most teams are live within a week. We import your employees and set up rules with you.' },
    { q: 'Can it match our policies?', a: 'Yes. Leave, shifts, probation, salary components and approvals are all configurable.' },
  ];
}
