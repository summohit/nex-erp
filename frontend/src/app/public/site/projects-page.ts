import { AfterViewInit, Component, ElementRef, OnDestroy, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { SiteIcon } from './site-icon';
import { DemoDialog } from './demo-dialog.service';

type Task = { n: string; code: string; who: string; c: string; pri: 'High' | 'Normal' | 'Low'; hrs: string };

/** Projects & Tasks page, laid out like ClickUp's project-management page. */
@Component({
  selector: 'site-projects-page',
  standalone: true,
  imports: [RouterLink, SiteIcon],
  templateUrl: './projects-page.html',
  styleUrls: ['./site-common.css', './projects-page.css'],
})
export class ProjectsPage implements AfterViewInit, OnDestroy {
  demo = inject(DemoDialog);
  private host = inject(ElementRef<HTMLElement>);
  private io?: IntersectionObserver;

  groups: { s: string; cls: string; tasks: Task[] }[] = [
    { s: 'To do', cls: 'td', tasks: [
      { n: 'Site survey · Block B', code: 'PRJ/1225/04', who: 'A', c: 'b', pri: 'Normal', hrs: '4h' },
      { n: 'Share BOQ with client', code: 'PRJ/1225/07', who: 'R', c: 'g', pri: 'Low', hrs: '2h' },
    ] },
    { s: 'In progress', cls: 'ip', tasks: [
      { n: 'Install AHU · Floor 3', code: 'PRJ/1225/04', who: 'K', c: 'a', pri: 'High', hrs: '18h' },
      { n: 'Commissioning checklist', code: 'PRJ/1225/02', who: 'M', c: 'b', pri: 'High', hrs: '6h' },
    ] },
    { s: 'In review', cls: 'ir', tasks: [
      { n: 'Upload site photos', code: 'PRJ/1225/02', who: 'S', c: 'g', pri: 'Normal', hrs: '1h' },
    ] },
    { s: 'Done', cls: 'dn', tasks: [
      { n: 'Handover documents', code: 'PRJ/1125/19', who: 'D', c: 'a', pri: 'Normal', hrs: '3h' },
    ] },
  ];

  /* Hero: MIRA keeps adding a task, then assigning and prioritising it. */
  aiStep = signal(0);
  private aiTimer = setInterval(() => this.aiStep.set((this.aiStep() + 1) % 4), 1700);

  /* Pillar 1 view switcher (List / Board / Timeline). */
  view = signal(0);
  private viewTimer = setInterval(() => this.view.set((this.view() + 1) % 3), 3200);

  pillars = [
    {
      eye: 'PROJECT PLANNING AND SETUP', h1: 'Plan and launch any project', h2: 'with ease',
      body: 'Turn a won order into a project with a code, a client, a budget of hours and a team, so the first task is assigned on day one.',
      cards: [
        { k: 'views', t: 'List, Board and Timeline for every project', b: 'Site teams like the board, managers like the timeline. Everyone works on the same tasks.' },
        { k: 'code', t: 'Project codes keep every hour traceable', b: 'Each project gets a code, a client and a location, so tasks, tickets and timesheets always roll up to the right job.' },
        { k: 'est', t: 'Resource estimates before you start', b: 'Plan hours by role and compare them with actuals as the work happens.' },
        { k: 'tpl', t: 'Templates for repeat work', b: 'Installation, AMC visits or audits start from the same checklist every time.' },
        { k: 'ms', t: 'Milestones clients understand', b: 'Group tasks into stages with due dates you can share.' },
      ],
    },
    {
      eye: 'COLLABORATION AND DELIVERY', h1: 'Collaborate and finish projects', h2: 'faster',
      body: 'Engineers update tasks from the site, managers approve from their phone, and clients raise tickets that land in the right queue.',
      cards: [
        { k: 'ev', t: 'Tasks closed with proof', b: 'Photos, documents and notes attached from the phone, so “done” means done.' },
        { k: 'tk', t: 'Tickets with owners and SLAs', b: 'Client issues become tickets with an assignee, a due date and a full history.' },
        { k: 'due', t: 'Due dates that move with approval', b: 'Changing a deadline asks the project manager first.' },
        { k: 'mob', t: 'The whole project on the phone', b: 'Assign, update and log hours from the MIRA app.' },
        { k: 'fv', t: 'Field visits linked to the job', b: 'Visits, routes and travel allowance tied to the project.' },
      ],
    },
    {
      eye: 'REPORTING AND TRACKING', h1: 'Track hours, cost and delivery', h2: 'every day',
      body: 'Know which projects are on track, who is overloaded and where the hours went, without asking for a status update.',
      cards: [
        { k: 'dash', t: 'Dashboards for every project', b: 'Open tasks, overdue work, hours used against estimate and tickets by status in one view.' },
        { k: 'wl', t: 'Workload by person', b: 'See who has too much before it becomes a missed date.' },
        { k: 'ts', t: 'Timesheets from real work', b: 'Hours logged on tasks become the timesheet, with no extra form.' },
        { k: 'oh', t: 'Over-hours alerts', b: 'Tasks running past their estimate are flagged early.' },
        { k: 'nr', t: 'Nightly work report', b: 'Each evening: hours, tasks, tickets and evidence, by person.' },
      ],
    },
  ];

  templates = [
    { t: 'Site installation', b: 'Survey, install, commission, hand over', c: 'b' },
    { t: 'AMC service visit', b: 'Schedule, visit, report, close ticket', c: 'g' },
    { t: 'Client delivery', b: 'Kick-off, milestones, sign-off', c: 'a' },
    { t: 'IT rollout', b: 'Plan, configure, train, go live', c: 'b' },
    { t: 'Internal audit', b: 'Checklist, evidence, findings', c: 'g' },
    { t: 'New office setup', b: 'Vendors, assets, people, move-in', c: 'a' },
  ];

  faqs = [
    { q: 'How do project codes keep tasks, tickets and hours connected?', a: 'Every project gets a unique code (like PRJ/1225/04) linked to its client, location and hour budget. Tasks, client tickets, field visits and timesheets all roll up under that code automatically.' },
    { q: 'Can site engineers attach photos and close tasks from the mobile app?', a: 'Yes. Engineers open assigned tasks on the MIRA Android app, attach live site photos or documents as proof, log hours and mark the work ready for review.' },
    { q: 'How do logged task hours become timesheets?', a: 'Hours logged against tasks and tickets automatically populate each employee’s daily and weekly timesheet—no separate spreadsheet or double entry at month-end.' },
    { q: 'What happens when a task runs over its estimated hours?', a: 'MIRA flags over-hours tasks early on the project dashboard and highlights them in the nightly work report so managers can step in before margins slip.' },
    { q: 'Can we turn repeat installations or AMC visits into templates?', a: 'Yes. Save any checklist of stages, tasks and role estimates as a project template and spin up new client jobs in seconds.' },
  ];
  openQ = signal(0);
  spot(e: MouseEvent) {
    const el = e.currentTarget as HTMLElement; const r = el.getBoundingClientRect();
    el.style.setProperty('--mx', `${e.clientX - r.left}px`); el.style.setProperty('--my', `${e.clientY - r.top}px`);
  }

  ngAfterViewInit() {
    const root = this.host.nativeElement as HTMLElement;
    this.io = new IntersectionObserver(es => es.forEach(e => {
      if (e.isIntersecting) { e.target.classList.add('in'); this.io!.unobserve(e.target); }
    }), { threshold: 0.15 });
    root.querySelectorAll('[data-reveal]').forEach(el => this.io!.observe(el));
  }

  ngOnDestroy() {
    this.io?.disconnect();
    clearInterval(this.aiTimer);
    clearInterval(this.viewTimer);
  }
}
