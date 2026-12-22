import { AfterViewInit, Component, ElementRef, NgZone, OnDestroy, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { NgTemplateOutlet } from '@angular/common';
import { SiteIcon } from './site-icon';
import { IconName } from './site-data';
import { DemoDialog } from './demo-dialog.service';

interface ChatFeature { id: string; tab: string; icon: IconName; eye: string; title: string; lead: string; pts: string[] }

/**
 * MIRA Chat product page (22 Dec 2026). Layout pattern: centred hero, auto-rotating feature
 * tabs, alternating feature sections with animated product visuals (CSS-only loops),
 * roles, security, comparison, FAQ, closing CTA. Content from docs/marketing/mira-chat-content.
 */
@Component({
  selector: 'site-chat-page',
  standalone: true,
  imports: [RouterLink, SiteIcon, NgTemplateOutlet],
  templateUrl: './chat-page.html',
  styleUrls: ['./site-common.css', './chat-page-dark.css', './chat-page.css'],
})
export class ChatPage implements AfterViewInit, OnDestroy {
  demo = inject(DemoDialog);
  private host = inject(ElementRef<HTMLElement>);
  private zone = inject(NgZone);
  private io?: IntersectionObserver;
  private timer?: ReturnType<typeof setInterval>;

  readonly TAB_MS = 7000;
  activeTab = signal(0);
  tabPaused = signal(false);
  openFaq = signal<number | null>(0);

  metrics = [
    { val: '1 app', label: 'Chat, calls, meetings and HR together' },
    { val: 'Up to 25', label: 'People on one group call' },
    { val: '50 MB', label: 'Per file, kept as long as you need' },
    { val: '2 clicks', label: 'From a message to a project task' },
  ];

  marquee: { icon: IconName; t: string }[] = [
    { icon: 'users', t: 'Group for every site' }, { icon: 'folder', t: 'Message → Task' }, { icon: 'sparkles', t: 'Catch me up' },
    { icon: 'phone', t: 'One-click calls' }, { icon: 'calendar', t: 'Meet with RSVP' }, { icon: 'lock', t: 'Private Assistant' },
    { icon: 'bell', t: 'Remind me about this' }, { icon: 'file', t: '50 MB files' }, { icon: 'zap', t: 'Scheduled send' },
    { icon: 'check', t: 'Clocked-in status' }, { icon: 'layers', t: 'Rewrite in Hindi' }, { icon: 'trending', t: 'Live MIRA link cards' },
  ];

  problems: { icon: IconName; title: string; desc: string }[] = [
    { icon: 'phone', title: 'Scattered', desc: 'Personal phone numbers, five apps and no single record of what was said.' },
    { icon: 'lock', title: 'Unsafe', desc: 'People who left the company still sit in work groups and read everything.' },
    { icon: 'folder', title: 'Lost', desc: '"Can you do this by Friday?" scrolls away and never becomes a task.' },
    { icon: 'users', title: 'Blind', desc: 'Leave, attendance and projects live somewhere else, so chat knows nothing.' },
  ];

  features: ChatFeature[] = [
    { id: 'chats', tab: 'Chats & groups', icon: 'users', eye: 'CHATS AND GROUPS', title: 'Message anyone in your company, without sharing phone numbers',
      lead: '1:1 chats and groups for teams, projects and sites. Only active employees appear, and anyone who leaves loses access the same day.',
      pts: ['Replies, reactions, edit, forward, pin and save', 'Rich text: bold, bullets, headings, and pasted formatting kept', 'Files and photos up to 50 MB, voice messages, link previews', 'Unread counts, favourites, mute, archive and filters', 'Scheduled send and ⌘K search across people, groups and messages'] },
    { id: 'calls', tab: 'Calls', icon: 'phone', eye: 'AUDIO AND VIDEO CALLS', title: 'Call from any chat in one click',
      lead: 'No meeting link and no extra app. 1:1 or groups of up to 25, running on MIRA’s own servers.',
      pts: ['Camera, microphone and screen share', 'Chat, files and reactions during the call', 'Add people mid-call', 'Ringing alerts, missed-call records and call history', 'Calls are never recorded'] },
    { id: 'meet', tab: 'Meet', icon: 'clock', eye: 'MIRA MEET', title: 'Schedule meetings the way you schedule work',
      lead: 'Share a link now or book for later, see who is free, and keep RSVPs and attendance in one place.',
      pts: ['Repeat daily, weekly or monthly', 'Free / busy view before you book', 'RSVP, attendance and a pop-up 2 minutes before start', 'Outside guests wait in a lobby until the host lets them in', 'Invites by bell, email and a chat card'] },
    { id: 'task', tab: 'Message → Task', icon: 'folder', eye: 'MESSAGE → TASK', title: 'When work is asked for in chat, make it a task before it scrolls away',
      lead: 'On any message choose ⋯ → Make a task, pick the project, and the full task form opens with the message filled in.',
      pts: ['Sender, time and a link back to the chat are added for you', 'Your approval rules apply: PM and Super Admin tasks go live, others wait', 'A task card appears under the message with number, owner, due date and status', 'The card updates as the task moves'] },
    { id: 'ai', tab: 'MIRA AI', icon: 'file', eye: 'MIRA AI IN CHAT', title: 'Less reading, better writing',
      lead: 'Catch up on a long chat in one click, get reply ideas when you need them, and rewrite drafts before you send.',
      pts: ['Catch me up: decisions, open questions and who owes what', 'Reply ideas: three short replies that fit the conversation', 'Rewrite: polite, friendly, formal or shorter', 'Fix spelling, or switch between Hindi and English', 'Undo if you prefer the original'] },
    { id: 'assistant', tab: 'Assistant', icon: 'lock', eye: 'MIRA ASSISTANT', title: 'Your own HR helpdesk, pinned at the top of Chat',
      lead: 'Ask in plain words and get answers from your own leave, attendance and shift records and from company policies, with the source shown.',
      pts: ['“How many CL do I have?”, “What’s my shift?”, “What is the WFH rule?”', 'Managers can ask about their own team’s leave and attendance', 'Read-only: it links you to the right page instead of changing data', 'Private: nobody, not even the Super Admin, reads your questions', 'If it doesn’t know, it says “please ask HR” instead of guessing'] },
  ];

  extras: { icon: IconName; title: string; desc: string }[] = [
    { icon: 'trending', title: 'MIRA link cards', desc: 'Paste a project, task, ticket, lead or Vault link and it becomes a live card with current status.' },
    { icon: 'clock', title: 'Reminders', desc: '“Remind me about this” on any message, with repeats, early warnings, pop-up, bell and email.' },
    { icon: 'users', title: 'Knows your people', desc: 'Clocked in, on leave or offline next to every name, plus designation and manager on the profile card.' },
    { icon: 'phone', title: 'Works everywhere', desc: 'Opens in its own window, light and dark mode, phone-friendly. Mobile app chat is coming soon.' },
  ];

  roles = [
    { who: 'Employees', what: 'One place to ask, share and call. Leave balance and policy answers from the Assistant.' },
    { who: 'Managers and PMs', what: 'Turn requests into tasks, see team leave and attendance, run meetings with RSVP and attendance.' },
    { who: 'HR', what: 'Fewer “how many leaves do I have?” questions. Leavers lose access automatically.' },
    { who: 'Leadership', what: 'Company conversations stay on company systems, with an audit trail.' },
  ];

  security = [
    { title: 'Company-owned', desc: 'Messages and files are stored on your MIRA servers, not on personal phones.' },
    { title: 'Access follows HR', desc: 'Only active employees. Access ends when someone leaves.' },
    { title: 'Private by design', desc: 'Assistant questions and personal reminders stay private.' },
    { title: 'No call recording', desc: 'Calls run on MIRA’s own servers and are never recorded.' },
    { title: 'Secure sign-in', desc: 'Two-step sign-in and session sign-out across MIRA.' },
  ];

  compare: { f: string; m: string; w: string; t: string; ws: 'y' | 'n' | 'm'; ts: 'y' | 'n' | 'm' }[] = [
    { f: 'No personal phone numbers shared', m: 'Yes', w: 'No', ws: 'n', t: 'Yes', ts: 'y' },
    { f: 'Leavers removed automatically', m: 'Same day, from HR', w: 'Manual', ws: 'n', t: 'Needs IT set-up', ts: 'm' },
    { f: 'Calls and meetings included', m: 'Yes', w: 'Calls only', ws: 'm', t: 'Yes', ts: 'y' },
    { f: 'Message → task with approvals', m: 'Built in', w: 'No', ws: 'n', t: 'Through add-ons', ts: 'm' },
    { f: 'Leave and clock-in status of colleagues', m: 'Built in', w: 'No', ws: 'n', t: 'Presence only', ts: 'm' },
    { f: 'HR policy and leave answers', m: 'MIRA Assistant', w: 'No', ws: 'n', t: 'Separate bots', ts: 'm' },
    { f: 'Links show live MIRA status', m: 'Yes', w: 'No', ws: 'n', t: 'No', ts: 'n' },
    { f: 'Data on company servers', m: 'Yes', w: 'No', ws: 'n', t: 'Vendor cloud', ts: 'm' },
    { f: 'Extra licence cost', m: 'Included with MIRA', w: 'Free', ws: 'y', t: 'Per user, per month', ts: 'm' },
  ];

  faqs = [
    { q: 'Is MIRA Chat an extra cost?', a: 'No. Chat, calls, Meet and the Assistant are included with MIRA.' },
    { q: 'Can people outside the company join?', a: 'Guests can join MIRA Meet meetings through a lobby, and the host lets them in. Chat itself is for employees only.' },
    { q: 'What happens when an employee leaves?', a: 'Their access ends with their MIRA login, so they no longer see company chats.' },
    { q: 'Are calls recorded?', a: 'No. Calls run on MIRA’s own servers and are not recorded.' },
    { q: 'Can the Assistant make changes, like applying leave?', a: 'No. It only reads your records and links you to the right page.' },
    { q: 'Is there a mobile app?', a: 'Chat on the MIRA mobile app is coming soon. Today it works in the browser, including on phones.' },
    { q: 'How big can files be?', a: 'Up to 50 MB per file.' },
  ];

  pickTab(i: number) { this.activeTab.set(i); this.restartTimer(); }
  spot(e: MouseEvent) {
    const el = e.currentTarget as HTMLElement; const r = el.getBoundingClientRect();
    el.style.setProperty('--mx', `${e.clientX - r.left}px`); el.style.setProperty('--my', `${e.clientY - r.top}px`);
  }
  /** 3D tilt on feature visuals, following the pointer. */
  tilt(e: MouseEvent) {
    const el = e.currentTarget as HTMLElement; const r = el.getBoundingClientRect();
    const x = (e.clientX - r.left) / r.width - .5, y = (e.clientY - r.top) / r.height - .5;
    el.style.setProperty('--rx', `${(-y * 6).toFixed(2)}deg`); el.style.setProperty('--ry', `${(x * 8).toFixed(2)}deg`);
  }
  untilt(e: MouseEvent) { const el = e.currentTarget as HTMLElement; el.style.setProperty('--rx', '0deg'); el.style.setProperty('--ry', '0deg'); }
  toggleFaq(i: number) { this.openFaq.set(this.openFaq() === i ? null : i); }

  private restartTimer() {
    clearInterval(this.timer);
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    this.zone.runOutsideAngular(() => {
      this.timer = setInterval(() => {
        if (this.tabPaused()) return;
        this.zone.run(() => this.activeTab.set((this.activeTab() + 1) % this.features.length));
      }, this.TAB_MS);
    });
  }

  ngAfterViewInit() {
    this.restartTimer();
    const els: HTMLElement[] = Array.from(this.host.nativeElement.querySelectorAll('[data-reveal], .anim'));
    this.io = new IntersectionObserver((entries) => {
      for (const e of entries) {
        // Visuals loop only while on screen; reveal happens once.
        (e.target as HTMLElement).classList.add('seen');
        (e.target as HTMLElement).classList.toggle('play', e.isIntersecting);
        if (e.isIntersecting) (e.target as HTMLElement).classList.add('in');
      }
    }, { threshold: 0.2 });
    els.forEach((el) => this.io!.observe(el));
  }

  ngOnDestroy() { clearInterval(this.timer); this.io?.disconnect(); }
}
