import { AfterViewInit, Component, ElementRef, OnDestroy, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { SiteIcon } from './site-icon';
import { DemoDialog } from './demo-dialog.service';
import { IconName } from './site-data';

interface QA { q: string; a: string }

/**
 * The dark close of the Home page (ClickUp-style): Ask MIRA, Security, FAQ
 * and the final call to action, joined by one glowing beam. Headlines rise
 * word by word, each beam ends in a glowing orb, cards light up under the
 * cursor, and the Ask MIRA window types out real-looking questions.
 */
@Component({
  selector: 'site-dark-story',
  standalone: true,
  imports: [RouterLink, SiteIcon],
  templateUrl: './dark-story.html',
  styleUrls: ['./site-common.css', './dark-story.css'],
})
export class DarkStory implements AfterViewInit, OnDestroy {
  private host = inject(ElementRef<HTMLElement>);
  demo = inject(DemoDialog);

  words(t: string) { return t.split(' '); }

  /* ---------- Ask MIRA ---------- */
  qas: QA[] = [
    { q: 'Who is on leave tomorrow?', a: 'Three people: Meera Nair (CL), Arjun Das (SL) and Sana Khan (CL). Operations has cover for all three shifts.' },
    { q: 'What is our payroll cost this month?', a: '₹74.6L gross and ₹68.2L net for 148 people, 2.1% more than November, mostly from four new joiners.' },
    { q: 'Which projects are over their hours?', a: 'Two: Factory rollout is 18 hours over and Warehouse fit-out is 6 hours over. Most of the extra time is on wiring.' },
  ];
  qi = signal(0);
  typedQ = signal('');
  typedA = signal('');
  thinking = signal(false);

  /* ---------- Security ---------- */
  trust: { icon: IconName; title: string; body: string; tag: string }[] = [
    { icon: 'shield', title: 'Role-based access', body: 'Each role sees only what it needs. Payroll can be limited to a single person.', tag: 'Access' },
    { icon: 'lock', title: 'DPDP ready', body: 'Privacy notice, consent, data retention and breach records built in.', tag: 'Compliance' },
    { icon: 'layers', title: 'Full audit trail', body: 'Who changed what and when, on records, documents and approvals.', tag: 'Audit' },
  ];

  /* ---------- FAQ ---------- */
  faq = [
    { q: 'Do we have to use every module?', a: 'No. Start with what you need, such as attendance and payroll, and turn on more later.' },
    { q: 'Is there a mobile app?', a: 'Yes. Employees clock in, apply for leave and approve requests from Android, with iOS on the way.' },
    { q: 'How long does setup take?', a: 'Most teams are live within a week. We import your employees and set up rules with you.' },
    { q: 'Can it match our policies?', a: 'Yes. Leave, shifts, probation, salary components and approvals are all configurable.' },
    { q: 'Who can use Ask MIRA?', a: 'Ask MIRA answers from your own company data and is available to Super Admins.' },
  ];
  open = signal(0);
  toggle(i: number) { this.open.set(this.open() === i ? -1 : i); }

  /* ---------- Plumbing ---------- */
  private io?: IntersectionObserver;
  private chatIo?: IntersectionObserver;
  private timers: any[] = [];
  private chatRunning = false;
  private reduced = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

  ngAfterViewInit() {
    const root = this.host.nativeElement as HTMLElement;
    const items = Array.from(root.querySelectorAll('[data-reveal]')) as HTMLElement[];
    if (typeof IntersectionObserver === 'undefined' || this.reduced) {
      items.forEach(el => el.classList.add('in'));
      this.showAnswer(0);
      return;
    }
    this.io = new IntersectionObserver(entries => {
      for (const e of entries) if (e.isIntersecting) { e.target.classList.add('in'); this.io?.unobserve(e.target); }
    }, { threshold: 0.25 });
    items.forEach(el => this.io!.observe(el));

    const chat = root.querySelector('.chat');
    if (chat) {
      this.chatIo = new IntersectionObserver(([e]) => {
        if (e.isIntersecting && !this.chatRunning) { this.chatRunning = true; this.play(0); }
      }, { threshold: 0.4 });
      this.chatIo.observe(chat);
    }
  }

  ngOnDestroy() { this.io?.disconnect(); this.chatIo?.disconnect(); this.timers.forEach(clearTimeout); }

  /** Card spotlight follows the cursor. */
  spot(e: MouseEvent) {
    const el = e.currentTarget as HTMLElement;
    const r = el.getBoundingClientRect();
    el.style.setProperty('--mx', `${e.clientX - r.left}px`);
    el.style.setProperty('--my', `${e.clientY - r.top}px`);
  }

  pick(i: number) { this.timers.forEach(clearTimeout); this.timers = []; this.play(i); }

  private at(ms: number, fn: () => void) { this.timers.push(setTimeout(fn, ms)); }

  private showAnswer(i: number) { this.qi.set(i); this.typedQ.set(this.qas[i].q); this.typedA.set(this.qas[i].a); }

  /** Type the question, think, stream the answer word by word, then move on. */
  private play(i: number) {
    const { q, a } = this.qas[i];
    this.qi.set(i); this.typedQ.set(''); this.typedA.set(''); this.thinking.set(false);
    let t = 200;
    for (let c = 1; c <= q.length; c++) { const s = q.slice(0, c); this.at(t += 38, () => this.typedQ.set(s)); }
    this.at(t += 250, () => this.thinking.set(true));
    this.at(t += 900, () => this.thinking.set(false));
    const words = a.split(' ');
    for (let w = 1; w <= words.length; w++) { const s = words.slice(0, w).join(' '); this.at(t += 55, () => this.typedA.set(s)); }
    this.at(t + 3800, () => this.play((i + 1) % this.qas.length));
  }
}
