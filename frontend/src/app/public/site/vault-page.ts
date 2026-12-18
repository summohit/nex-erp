import { AfterViewInit, Component, ElementRef, OnDestroy, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { SiteIcon } from './site-icon';
import { DemoDialog } from './demo-dialog.service';

/** Document Vault page: a mix of ClickUp's Docs and Sheets feature pages. */
@Component({
  selector: 'site-vault-page',
  standalone: true,
  imports: [RouterLink, SiteIcon],
  templateUrl: './vault-page.html',
  styleUrls: ['./site-common.css', './projects-page.css', './vault-page.css'],
})
export class VaultPage implements AfterViewInit, OnDestroy {
  demo = inject(DemoDialog);
  private host = inject(ElementRef<HTMLElement>);
  private io?: IntersectionObserver;

  files = [
    { n: 'Leave Policy 2027', t: 'PDF', v: 'v4', aud: 'Everyone', st: 'Live', c: 'r', kind: 'doc' as const, summary: '10 CL & 8 SL per year; carry-forward capped at 15 days.' },
    { n: 'Travel Allowance Rules', t: 'DOCX', v: 'v2', aud: 'Field staff', st: 'Review due', c: 'b', kind: 'doc' as const, summary: '₹9/km for approved two-wheeler visits; claims due within 7 days.' },
    { n: 'Holiday List · Noida', t: 'XLSX', v: 'v1', aud: 'Noida office', st: 'Live', c: 'g', kind: 'sheet' as const, summary: '14 gazetted & 2 restricted holidays for Noida site.' },
    { n: 'Code of Conduct', t: 'PDF', v: 'v7', aud: 'Everyone', st: 'Live', c: 'r', kind: 'doc' as const, summary: 'Requires annual acknowledgement from all active employees.' },
    { n: 'Site Safety SOP', t: 'PPTX', v: 'v3', aud: 'Engineers', st: 'Expires 31 Dec', c: 'a', kind: 'doc' as const, summary: 'PPE checklist and incident escalation steps for field engineers.' },
  ];

  sheetRows = [
    ['1', '26 Jan', 'Republic Day', 'Gazetted'],
    ['2', '14 Mar', 'Holi', 'Gazetted'],
    ['3', '15 Aug', 'Independence Day', 'Gazetted'],
    ['4', '02 Oct', 'Gandhi Jayanti', 'Gazetted'],
    ['5', '20 Oct', 'Diwali', 'Gazetted'],
  ];

  /* Hero: rows highlight one by one, and clicking any row selects and pauses auto-advance. */
  sel = signal(0);
  selPaused = signal(false);
  private selTimer = setInterval(() => {
    if (!this.selPaused()) this.sel.set((this.sel() + 1) % this.files.length);
  }, 2600);
  pickFile(i: number) { this.sel.set(i); this.selPaused.set(true); }

  /* Showcase tabs (Sheets-style), auto-advancing with keyboard support. */
  tab = signal(0);
  tabPaused = signal(false);
  private tabTimer = setInterval(() => { if (!this.tabPaused()) this.tab.set((this.tab() + 1) % 4); }, 4800);
  pickTab(i: number) { this.tab.set(i); this.tabPaused.set(true); }
  onTabKey(e: KeyboardEvent, i: number) {
    const len = this.tabs.length;
    let next = i;
    if (e.key === 'ArrowDown' || e.key === 'ArrowRight') next = (i + 1) % len;
    else if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') next = (i - 1 + len) % len;
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = len - 1;
    else return;
    e.preventDefault();
    this.pickTab(next);
    const btn = (this.host.nativeElement as HTMLElement).querySelector<HTMLButtonElement>(`#vault-tab-${next}`);
    btn?.focus();
  }

  /* Office editing preview switcher: Doc vs Sheet (Docs + Sheets mix). */
  edMode = signal<'doc' | 'sheet'>('doc');

  tabs = [
    { k: 'AUDIENCE', t: 'Every document reaches exactly the right people', b: 'Pick departments, locations, roles or grades. Anyone who matches any rule sees it, and nobody else even knows it exists.' },
    { k: 'OFFICE EDITING', t: 'Admins edit Word, Excel and PowerPoint in the browser', b: 'Admins open a Doc, Sheet or Slide right in MIRA and press Ctrl+S. Every save becomes a new version, with no downloading and re-uploading.' },
    { k: 'REVIEW & EXPIRY', t: 'Policies that remind you to update them', b: 'Set a review date and an expiry date on every document. MIRA tells you what is due before it goes out of date.' },
    { k: 'AUDIT', t: 'Know who opened what, and when', b: 'Every view, download, upload, acknowledgement and delete is logged with the person and the time, ready for any audit.' },
  ];

  /* Office editing demo: a line types itself. */
  typed = signal('');
  private typeTimer = setInterval(() => {
    const full = 'Employees may claim ₹9 per km for approved field visits.';
    const t = this.typed();
    this.typed.set(t.length < full.length ? full.slice(0, t.length + 1) : '');
  }, 70);

  plus = [
    { i: 'layers', t: 'Folders and categories', b: 'Policies, forms, SOPs and letters, neatly filed.' },
    { i: 'calendar', t: 'Version history', b: 'Name, compare and restore any earlier version.' },
    { i: 'zap', t: 'Instant search', b: 'Find any document by name, tag or owner.' },
    { i: 'phone', t: 'On the mobile app', b: 'Employees read and acknowledge policies on their phone.' },
    { i: 'lock', t: 'Super Admin control', b: 'Only Super Admins upload, edit or delete files.' },
    { i: 'file', t: 'Any file type up to 100 MB', b: 'PDF, Word, Excel, PowerPoint, images and technical files.' },
  ];

  platform = [
    { i: 'users', t: 'HRMS', b: 'Employee records', r: '/product/hrms' },
    { i: 'clock', t: 'Attendance', b: 'Biometric and GPS', r: '/product/attendance' },
    { i: 'wallet', t: 'Payroll', b: 'Salaries and payslips', r: '/product/payroll' },
    { i: 'userPlus', t: 'Recruitment', b: 'Careers page and offers', r: '/product/recruitment' },
    { i: 'folder', t: 'Projects & Tasks', b: 'Tasks and hours', r: '/product/projects' },
    { i: 'sparkles', t: 'Ask MIRA', b: 'Answers from your data', r: '/pricing' },
  ];

  faqs = [
    { q: 'Do admins need a Microsoft Office license to edit documents or sheets?', a: 'No. Admins get a built-in browser editor for Word, Excel and PowerPoint files; everyone else reads them. Press Ctrl+S and the save becomes a new version automatically.' },
    { q: 'How does watermarking work when someone views or downloads a file?', a: 'Every view of a PDF or image stamps the reader’s name, employee code and date across the page, so screenshots and printouts stay traceable without creating separate copies.' },
    { q: 'How do audience rules decide who can see a document?', a: 'Pick any combination of departments, locations, roles or grades. Anyone matching any rule sees the document on web and mobile, while everyone else never even knows it exists.' },
    { q: 'Can we require employees to acknowledge important policies?', a: 'Yes. Mark any document as a notice requiring acknowledgement—MIRA surfaces it in each person’s Suggested strip and logs who confirmed and when.' },
    { q: 'What happens to old versions when a file is updated or deleted?', a: 'Every save is stored as a separate version that Super Admins can name, open or restore in one click. Deleting a document permanently removes all its versions from storage and records it in the audit log.' },
  ];
  openQ = signal(0);
  spot(e: MouseEvent) {
    const el = e.currentTarget as HTMLElement; const r = el.getBoundingClientRect();
    el.style.setProperty('--mx', `${e.clientX - r.left}px`); el.style.setProperty('--my', `${e.clientY - r.top}px`);
  }

  ngAfterViewInit() {
    const root = this.host.nativeElement as HTMLElement;
    const reduced = typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduced || typeof IntersectionObserver === 'undefined') {
      root.querySelectorAll('[data-reveal]').forEach(el => el.classList.add('in'));
      return;
    }
    this.io = new IntersectionObserver(es => es.forEach(e => {
      if (e.isIntersecting) { e.target.classList.add('in'); this.io!.unobserve(e.target); }
    }), { threshold: 0.15 });
    root.querySelectorAll('[data-reveal]').forEach(el => this.io!.observe(el));
  }

  ngOnDestroy() {
    this.io?.disconnect();
    [this.selTimer, this.tabTimer, this.typeTimer].forEach(clearInterval);
  }
}
