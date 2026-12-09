import { ViewChild, ElementRef, Component, OnInit, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { DomSanitizer, SafeHtml, SafeResourceUrl } from '@angular/platform-browser';
import { FormsModule } from '@angular/forms';
import { HotToastService } from '@ngneat/hot-toast';
import { QuillModule } from 'ngx-quill';
import {
  LucidePlus,
  LucideX,
  LucideSearch,
  LucideTrash2,
  LucideEye,
  LucideFileText,
  LucideSend,
  LucideCode,
  LucideChevronDown,
  LucideEdit3,
  LucidePrinter,
  LucideCheck,
  LucideCalendar,
  LucideUser,
  LucideSparkles,
  LucideMail,
  LucidePhone,
  LucideCopy,
  LucideCheckCircle2,
  LucideClock,
  LucideMoreHorizontal
} from '@lucide/angular';
import { MatMenuModule } from '@angular/material/menu';
import { LettersService, LetterTemplate, MergeTag, GeneratedLetter } from '../../services/letters.service';
import { EmployeeService } from '../../services/employee.service';

type Tab = 'templates' | 'issued';

import { PageHeaderComponent } from '../../shared/components/page-header/page-header';
@Component({
  selector: 'app-letter-templates',
  standalone: true,
  imports: [PageHeaderComponent, 
    CommonModule, FormsModule, QuillModule, MatMenuModule, LucidePlus, LucideX, LucideSearch,
    LucideTrash2, LucideEye, LucideFileText, LucideSend, LucideCode,
    LucideChevronDown, LucideEdit3, LucidePrinter,
    LucideCheck, LucideCalendar, LucideUser, LucideSparkles,
    LucideMail, LucidePhone, LucideCopy, LucideClock, LucideMoreHorizontal
  ],
  templateUrl: './letter-templates.html',
  styleUrls: ['./letter-templates.css'],
})
export class LetterTemplatesComponent implements OnInit {
  private lettersService = inject(LettersService);
  private employeeService = inject(EmployeeService);
  private toast = inject(HotToastService);
  private sanitizer = inject(DomSanitizer);

  activeTab = signal<Tab>('templates');
  loading = signal(false);

  templates = signal<LetterTemplate[]>([]);
  letters = signal<GeneratedLetter[]>([]);
  mergeTags = signal<MergeTag[]>([]);
  employees = signal<any[]>([]);
  search = signal('');

  // Editor
  editorOpen = signal(false);
  editorMode = signal<'create' | 'edit'>('create');
  editingId = signal<number | null>(null);
  form: any = { title: '', body: '', description: '', isActive: true };

  // Generate
  generateOpen = signal(false);
  genForm: any = { templateId: null, employeeId: null, signatoryEmployeeId: null, title: '' };
  genPreview = signal<string>('');
  // 5 Dec 2026: every tag in the letter as an editable field, plus free text edit.
  genFields = signal<any[]>([]);
  genMissing = signal<string[]>([]);
  genOverrides: Record<string, string> = {};
  genEditText = signal(false);
  private genKey = '';
  @ViewChild('genEditSheet') genEditSheet?: ElementRef<HTMLElement>;

  // Searchable Target Employee Dropdown State
  targetEmpDropdownOpen = signal(false);
  targetEmpSearch = signal('');

  // Searchable Signatory Dropdown State
  signatoryDropdownOpen = signal(false);
  signatorySearch = signal('');

  filteredTargetEmployees = computed(() => {
    const q = this.targetEmpSearch().toLowerCase().trim();
    const list = this.employees();
    if (!q) return list;
    return list.filter(e => {
      const fn = (e.firstName || '').toLowerCase();
      const ln = (e.lastName || '').toLowerCase();
      const full = `${fn} ${ln}`.trim();
      const code = (e.employeeCode || '').toLowerCase();
      const dept = (e.department?.name || '').toLowerCase();
      const desig = (e.designation?.name || '').toLowerCase();
      return full.includes(q) || fn.includes(q) || ln.includes(q) || code.includes(q) || dept.includes(q) || desig.includes(q);
    });
  });

  filteredSignatories = computed(() => {
    const q = this.signatorySearch().toLowerCase().trim();
    const list = this.employees();
    if (!q) return list;
    return list.filter(e => {
      const fn = (e.firstName || '').toLowerCase();
      const ln = (e.lastName || '').toLowerCase();
      const full = `${fn} ${ln}`.trim();
      const code = (e.employeeCode || '').toLowerCase();
      const dept = (e.department?.name || '').toLowerCase();
      return full.includes(q) || fn.includes(q) || ln.includes(q) || code.includes(q) || dept.includes(q);
    });
  });

  // Read-only view of an issued letter
  viewOpen = signal(false);
  viewLetter = signal<GeneratedLetter | null>(null);

  // Read-only view of a template, tags left visible as written
  templateViewOpen = signal(false);
  templateView = signal<LetterTemplate | null>(null);

  /** The visual editor is the default; HTML source is there when it's needed. */
  editorView = signal<'rich' | 'html'>('rich');

  // Worksuite's templates were authored in Quill, so its classes round-trip.
  readonly quillModules = {
    toolbar: [
      [{ header: [1, 2, 3, false] }],
      ['bold', 'italic', 'underline', 'strike'],
      [{ color: [] }, { background: [] }],
      [{ list: 'ordered' }, { list: 'bullet' }],
      [{ align: [] }],
      [{ indent: '-1' }, { indent: '+1' }],
      ['blockquote', 'link'],
      ['clean'],
    ],
  };

  tagGroups = computed(() => {
    const groups = new Map<string, MergeTag[]>();
    for (const t of this.mergeTags()) {
      (groups.get(t.group) || groups.set(t.group, []).get(t.group)!).push(t);
    }
    return [...groups.entries()].map(([name, tags]) => ({ name, tags }));
  });

  templateStatusFilter = signal<'all' | 'active' | 'inactive'>('all');

  filteredTemplates = computed(() => {
    const q = this.search().toLowerCase().trim();
    const status = this.templateStatusFilter();
    let list = this.templates();

    if (status === 'active') {
      list = list.filter(t => t.isActive);
    } else if (status === 'inactive') {
      list = list.filter(t => !t.isActive);
    }

    if (!q) return list;
    return list.filter(t =>
      t.title.toLowerCase().includes(q) ||
      (t.description || '').toLowerCase().includes(q)
    );
  });

  issuedStatusFilter = signal<'all' | 'signed' | 'awaiting' | 'regular'>('all');

  issuedStats = computed(() => {
    const list = this.letters();
    const signed = list.filter(l => l.isSigned).length;
    const awaiting = list.filter(l => l.source === 'OFFER' && !l.isSigned).length;
    const regular = list.filter(l => l.source !== 'OFFER').length;
    return { total: list.length, signed, awaiting, regular };
  });

  filteredLetters = computed(() => {
    const q = this.search().toLowerCase().trim();
    const status = this.issuedStatusFilter();
    let list = this.letters();

    if (status === 'signed') {
      list = list.filter(l => l.isSigned);
    } else if (status === 'awaiting') {
      list = list.filter(l => l.source === 'OFFER' && !l.isSigned);
    } else if (status === 'regular') {
      list = list.filter(l => l.source !== 'OFFER');
    }

    if (!q) return list;
    return list.filter(l => {
      const titleMatch = l.title.toLowerCase().includes(q);
      const tmplMatch = (l.template?.title || '').toLowerCase().includes(q);
      const nameMatch = `${l.employee.firstName || ''} ${l.employee.lastName || ''}`.toLowerCase().includes(q);
      const codeMatch = (l.employee.employeeCode || '').toLowerCase().includes(q);
      const emailMatch = (this.getEmail(l) || '').toLowerCase().includes(q);
      const phoneMatch = (this.getPhone(l) || '').toLowerCase().includes(q);
      const roleMatch = (this.getRoleOrDesignation(l) || '').toLowerCase().includes(q);
      const deptMatch = (l.employee.department || '').toLowerCase().includes(q);
      return titleMatch || tmplMatch || nameMatch || codeMatch || emailMatch || phoneMatch || roleMatch || deptMatch;
    });
  });

  clearSearch() {
    this.search.set('');
  }

  getInitials(firstName?: string, lastName?: string): string {
    const f = (firstName || '').trim();
    const l = (lastName || '').trim();
    if (f && l) return `${f[0]}${l[0]}`.toUpperCase();
    if (f) return f.slice(0, 2).toUpperCase();
    return 'EM';
  }

  getAvatarBg(name?: string): string {
    if (!name) return '#6366F1';
    const colors = ['#2A97D8', '#6366F1', '#6b3fd6', '#8B5CF6', '#10B981', '#6b3fd6', '#06B6D4', '#3B82F6'];
    let hash = 0;
    for (let i = 0; i < name.length; i++) {
      hash = name.charCodeAt(i) + ((hash << 5) - hash);
    }
    return colors[Math.abs(hash) % colors.length];
  }

  getSelectedEmployee(): any {
    if (!this.genForm.employeeId) return null;
    return this.employees().find(e => e.id === this.genForm.employeeId) || null;
  }

  toggleTargetEmpDropdown() {
    this.targetEmpDropdownOpen.set(!this.targetEmpDropdownOpen());
    if (this.targetEmpDropdownOpen()) {
      this.targetEmpSearch.set('');
      this.signatoryDropdownOpen.set(false);
    }
  }

  selectTargetEmployee(employeeId: number) {
    this.genForm.employeeId = employeeId;
    this.targetEmpDropdownOpen.set(false);
    this.refreshPreview();
  }

  clearTargetEmployee(event: MouseEvent) {
    event.stopPropagation();
    this.genForm.employeeId = null;
    this.targetEmpDropdownOpen.set(false);
    this.refreshPreview();
  }

  toggleSignatoryDropdown() {
    this.signatoryDropdownOpen.set(!this.signatoryDropdownOpen());
    if (this.signatoryDropdownOpen()) {
      this.signatorySearch.set('');
      this.targetEmpDropdownOpen.set(false);
    }
  }

  selectSignatory(employeeId: number | null) {
    this.genForm.signatoryEmployeeId = employeeId;
    this.signatoryDropdownOpen.set(false);
    this.refreshPreview();
  }

  clearSignatory(event: MouseEvent) {
    event.stopPropagation();
    this.genForm.signatoryEmployeeId = null;
    this.signatoryDropdownOpen.set(false);
    this.refreshPreview();
  }

  getSelectedSignatory(): any {
    if (!this.genForm.signatoryEmployeeId) return null;
    return this.employees().find(e => e.id === this.genForm.signatoryEmployeeId) || null;
  }

  ngOnInit() {
    this.loadTemplates();
    this.lettersService.getLetters().subscribe({
      next: l => this.letters.set(l),
      error: () => {}
    });
    this.lettersService.getMergeTags().subscribe({ next: t => this.mergeTags.set(t) });
    this.employeeService.getEmployees().subscribe({
      next: (e: any) => this.employees.set(e || []),
      error: () => this.employees.set([]),
    });
  }

  setTab(tab: Tab) {
    this.activeTab.set(tab);
    if (tab === 'issued' && !this.letters().length) this.loadLetters();
  }

  loadTemplates() {
    this.loading.set(true);
    this.lettersService.getTemplates().subscribe({
      next: t => { this.templates.set(t); this.loading.set(false); },
      error: () => { this.toast.error('Failed to load templates'); this.loading.set(false); },
    });
  }

  loadLetters() {
    this.loading.set(true);
    this.lettersService.getLetters().subscribe({
      next: l => { this.letters.set(l); this.loading.set(false); },
      error: () => { this.toast.error('Failed to load letters'); this.loading.set(false); },
    });
  }

  /** The tag palette differs per scope: candidate templates get offer fields. */
  loadTagsForScope(scope: string) {
    this.lettersService.getMergeTags(scope).subscribe({
      next: t => this.mergeTags.set(t),
    });
  }

  onScopeChange(scope: string) {
    this.form.scope = scope;
    if (scope !== 'CANDIDATE') this.form.useForOfferLetter = false;
    this.loadTagsForScope(scope);
  }

  /** Only employee-scope templates can be issued to an employee by hand. */
  employeeTemplates = computed(() =>
    this.templates().filter(t => (t.scope || 'EMPLOYEE') !== 'CANDIDATE'));

  employeeName(e: any): string {
    return `${e.firstName || ''} ${e.lastName || ''}`.trim();
  }

  // ── template editor ─────────────────────────────────────────────────────
  openCreate() {
    this.editorMode.set('create');
    this.editingId.set(null);
    this.form = { title: '', body: '', description: '', isActive: true, autoOnOnboarding: false, scope: 'EMPLOYEE', useForOfferLetter: false };
    this.loadTagsForScope('EMPLOYEE');
    this.editorView.set('rich');
    this.editorOpen.set(true);
  }

  openEdit(t: LetterTemplate) {
    this.editorMode.set('edit');
    this.editingId.set(t.id);
    // The list response omits the body, so fetch the full record.
    this.lettersService.getTemplate(t.id).subscribe({
      next: full => {
        this.form = {
          title: full.title, body: full.body,
          description: full.description || '', isActive: full.isActive,
          autoOnOnboarding: !!full.autoOnOnboarding,
          scope: full.scope || 'EMPLOYEE',
          useForOfferLetter: !!full.useForOfferLetter,
        };
        this.loadTagsForScope(full.scope || 'EMPLOYEE');
        this.editorView.set('rich');
        this.editorOpen.set(true);
      },
      error: () => this.toast.error('Failed to load template'),
    });
  }

  closeEditor() {
    this.editorOpen.set(false);
    this.editingId.set(null);
  }

  private quillRef: any = null;

  onEditorCreated(q: any) {
    this.quillRef = q;
  }

  insertTag(tag: string) {
    if (this.editorView() === 'rich' && this.quillRef) {
      const range = this.quillRef.getSelection(true);
      const at = range ? range.index : this.quillRef.getLength();
      this.quillRef.insertText(at, tag, 'user');
      this.quillRef.setSelection(at + tag.length, 0);
      return;
    }
    const el = document.getElementById('letter-body') as HTMLTextAreaElement | null;
    if (!el) { this.form.body = (this.form.body || '') + tag; return; }
    const start = el.selectionStart ?? el.value.length;
    const end = el.selectionEnd ?? start;
    this.form.body = el.value.slice(0, start) + tag + el.value.slice(end);
    setTimeout(() => { el.focus(); el.setSelectionRange(start + tag.length, start + tag.length); });
  }

  openTemplateView(t: LetterTemplate) {
    this.lettersService.getTemplate(t.id).subscribe({
      next: full => { this.templateView.set(full); this.templateViewOpen.set(true); },
      error: () => this.toast.error('Failed to load template'),
    });
  }

  closeTemplateView() {
    this.templateViewOpen.set(false);
    this.templateView.set(null);
  }

  editFromView() {
    const t = this.templateView();
    this.closeTemplateView();
    if (t) this.openEdit(t);
  }

  generateFromView() {
    const t = this.templateView();
    this.closeTemplateView();
    if (t) this.openGenerate(t);
  }

  /**
   * Letter bodies carry inline styles and alignment classes that Angular's HTML
   * sanitizer strips, which would flatten every preview. The content is authored
   * by admins behind the same permission that gates this whole page, so it is
   * rendered as trusted — treat that as the boundary if the permission widens.
   */
  trustHtml(html: string | undefined | null): SafeHtml {
    return this.sanitizer.bypassSecurityTrustHtml(html || '');
  }

  /** Wrap merge tags so they stand out in the read-only template preview. */
  highlightTags(body: string | undefined | null): SafeHtml {
    // 5 Dec 2026: imported templates glue words with &nbsp; / nowrap, so lines
    // ran off the page. The preview lets them wrap like normal text.
    const wrapped = (body || '')
      .replace(/&nbsp;|\u00a0/g, ' ')
      .replace(/white-space\s*:\s*(nowrap|pre)[^;"']*;?/gi, '');
    return this.trustHtml(wrapped.replace(/##[A-Z_]+##/g,
      m => `<span class="tag-mark">${m}</span>`));
  }

  saveTemplate() {
    if (!this.form.title?.trim()) { this.toast.error('Title is required'); return; }
    const id = this.editingId();
    const req = id
      ? this.lettersService.updateTemplate(id, this.form)
      : this.lettersService.createTemplate(this.form);
    req.subscribe({
      next: () => {
        this.toast.success(id ? 'Template updated' : 'Template created');
        this.closeEditor();
        this.loadTemplates();
      },
      error: (e) => this.toast.error(e.error?.message || 'Failed to save template'),
    });
  }

  deleteTemplate(t: LetterTemplate) {
    const used = t._count?.letters || 0;
    const warn = used
      ? `\n\n${used} issued letter(s) used this template. They keep their saved copy and are not deleted.`
      : '';
    if (!confirm(`Delete "${t.title}"?${warn}`)) return;
    this.lettersService.deleteTemplate(t.id).subscribe({
      next: () => { this.toast.success('Template deleted'); this.loadTemplates(); },
      error: (e) => this.toast.error(e.error?.message || 'Failed to delete'),
    });
  }

  // ── generate ────────────────────────────────────────────────────────────
  openGenerate(t?: LetterTemplate) {
    this.genForm = {
      templateId: t?.id ?? this.employeeTemplates()[0]?.id ?? null,
      employeeId: null, signatoryEmployeeId: null, title: '',
    };
    this.targetEmpDropdownOpen.set(false);
    this.targetEmpSearch.set('');
    this.signatoryDropdownOpen.set(false);
    this.signatorySearch.set('');
    this.genPreview.set('');
    this.generateOpen.set(true);
  }

  /** Value for a date input (yyyy-mm-dd) from "15 Jun 2026". */
  fieldDateValue(v: string): string {
    const d = v ? new Date(v) : null;
    return d && !isNaN(d.getTime()) ? `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` : '';
  }

  setField(f: any, raw: string) {
    let v = raw;
    if (f.type === 'date' && raw) {
      const d = new Date(raw + 'T00:00:00');
      v = d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
    }
    this.genOverrides = { ...this.genOverrides, [f.tag]: v };
    this.refreshPreview();
  }

  resetField(f: any) {
    const { [f.tag]: _, ...rest } = this.genOverrides;
    this.genOverrides = rest;
    this.refreshPreview();
  }

  isOverridden(f: any): boolean { return f.tag in this.genOverrides; }

  toggleEditText() {
    if (this.genEditText() && !confirm('Stop editing the text? Your text changes will be lost and the letter re-rendered from the fields.')) return;
    this.genEditText.set(!this.genEditText());
    if (!this.genEditText()) this.refreshPreview();
  }

  closeGenerate() {
    this.generateOpen.set(false);
    this.targetEmpDropdownOpen.set(false);
    this.signatoryDropdownOpen.set(false);
    this.genPreview.set('');
  }

  refreshPreview() {
    const { templateId, employeeId, signatoryEmployeeId } = this.genForm;
    if (!templateId || !employeeId) { this.genPreview.set(''); this.genFields.set([]); return; }
    // A different person or template starts from their own data again.
    const key = `${templateId}-${employeeId}-${signatoryEmployeeId || ''}`;
    if (key !== this.genKey) { this.genKey = key; this.genOverrides = {}; this.genEditText.set(false); }
    this.lettersService.preview({
      templateId: +templateId, employeeId: +employeeId,
      signatoryEmployeeId: signatoryEmployeeId ? +signatoryEmployeeId : undefined,
      overrides: this.genOverrides,
    }).subscribe({
      next: r => { this.genPreview.set(r.body); this.genFields.set(r.fields || []); this.genMissing.set(r.missing || []); },
      error: (e) => this.toast.error(e.error?.message || 'Preview failed'),
    });
  }

  submitGenerate() {
    const { templateId, employeeId, signatoryEmployeeId, title } = this.genForm;
    if (!templateId || !employeeId) { this.toast.error('Pick a template and an employee'); return; }
    const missing = this.genMissing();
    if (missing.length && !confirm(`These are empty and will be left blank in the letter:\n\n• ${missing.join('\n• ')}\n\nGenerate anyway?`)) return;
    const finalBody = this.genEditText() ? this.genEditSheet?.nativeElement.innerHTML : undefined;
    this.lettersService.generate({
      templateId: +templateId, employeeId: +employeeId,
      signatoryEmployeeId: signatoryEmployeeId ? +signatoryEmployeeId : undefined,
      title: title?.trim() || undefined,
      overrides: this.genOverrides,
      finalBody,
    }).subscribe({
      next: (created: any) => {
        this.toast.success('Letter generated');
        this.closeGenerate();
        this.setTab('issued');
        this.loadLetters();
        // 5 Dec 2026: straight on to emailing it.
        if (created?.id) this.openSend(created);
      },
      error: (e) => this.toast.error(e.error?.message || 'Failed to generate letter'),
    });
  }

  // ── issued letters ──────────────────────────────────────────────────────
  openLetter(l: GeneratedLetter) {
    this.lettersService.getLetter(l.id, l.source).subscribe({
      next: full => {
        this.viewLetter.set(full); this.viewOpen.set(true);
        // 5 Dec 2026: show the official PDF (letterhead, logo, stamp) inside the popup.
        if (full.source !== 'OFFER') this.loadViewPdf(full.id);
      },
      error: () => this.toast.error('Failed to load letter'),
    });
  }

  viewPdfUrl = signal<SafeResourceUrl | null>(null);
  viewPdfState = signal<'idle' | 'loading' | 'error'>('idle');
  private viewPdfRaw: string | null = null;

  private loadViewPdf(id: number) {
    this.viewPdfState.set('loading');
    this.lettersService.letterPdf(id).subscribe({
      next: (blob) => {
        if (!this.viewOpen()) return;
        this.viewPdfRaw = URL.createObjectURL(blob);
        this.viewPdfUrl.set(this.sanitizer.bypassSecurityTrustResourceUrl(this.viewPdfRaw + '#toolbar=0&view=FitH'));
        this.viewPdfState.set('idle');
      },
      error: () => this.viewPdfState.set('error'),
    });
  }

  closeLetter() {
    this.viewOpen.set(false); this.viewLetter.set(null);
    this.viewPdfUrl.set(null); this.viewPdfState.set('idle');
    if (this.viewPdfRaw) { URL.revokeObjectURL(this.viewPdfRaw); this.viewPdfRaw = null; }
  }

  printLetter() {
    const l = this.viewLetter();
    if (!l) return;
    // An offer letter exists only as a PDF, so open that rather than an empty page.
    if (l.source === 'OFFER') {
      if (l.pdfUrl) window.open(l.pdfUrl, '_blank');
      else this.toast.error('No PDF is attached to this offer letter');
      return;
    }
    this.openOfficialPdf(l.id);
  }

  /** 5 Dec 2026: the official PDF (logo letterhead + stamp), same as the email. */
  openOfficialPdf(id: number) {
    const w = window.open('', '_blank');
    if (w) w.document.write('<p style="font-family:Arial;padding:24px;color:#64748b">Preparing the letter…</p>');
    this.lettersService.letterPdf(id).subscribe({
      next: (blob) => {
        const url = URL.createObjectURL(blob);
        if (w) w.location.href = url; else window.open(url, '_blank');
      },
      error: () => { w?.close(); this.toast.error('Could not create the PDF'); },
    });
  }

  // ── send by email (5 Dec 2026) ──
  sendFor = signal<any | null>(null);
  sending = signal(false);
  sendTo = '';
  sendCc = '';

  openSend(l: { id: number }) {
    this.lettersService.sendOptions(l.id).subscribe({
      next: (o) => {
        const last = o.history?.[0]?.to;
        this.sendTo = last || o.personalEmail || o.workEmail || '';
        this.sendCc = '';
        this.sendFor.set({ id: l.id, ...o, history: o.history || [] });
      },
      error: (e) => this.toast.error(e.error?.message || 'Could not open send'),
    });
  }

  closeSend() { this.sendFor.set(null); }

  /** Point 6 (9 Dec 2026): Sent / Failed / Not sent, from the latest attempt. */
  emailStatus(sends?: { status?: string }[] | null): 'SENT' | 'FAILED' | 'NONE' {
    if (!sends?.length) return 'NONE';
    return sends[0].status === 'FAILED' ? 'FAILED' : 'SENT';
  }
  wasSent(sf: any) { return (sf?.history || []).some((h: any) => h.status !== 'FAILED'); }

  submitSend(force = false) {
    const sf = this.sendFor();
    if (!sf) return;
    const cc = this.sendCc.split(',').map((x) => x.trim()).filter(Boolean);
    // Already delivered once: make the resend a deliberate choice.
    if (!force && this.wasSent(sf)) {
      if (!confirm(`This letter was already sent. Send it again to ${this.sendTo.trim()}?`)) return;
      force = true;
    }
    this.sending.set(true);
    this.lettersService.sendLetter(sf.id, this.sendTo.trim(), cc, force).subscribe({
      next: () => {
        this.sending.set(false);
        this.toast.success(`${this.wasSent(sf) ? 'Resent' : 'Sent'} to ${this.sendTo.trim()}`);
        this.closeSend();
        this.loadLetters();
      },
      error: (e) => {
        this.sending.set(false);
        if (e?.status === 409 && confirm(`${e.error?.message}\n\nSend it again?`)) { this.submitSend(true); return; }
        if (e?.status !== 409) this.toast.error(e.error?.message || 'Could not send the letter');
        this.loadLetters();
      },
    });
  }

  deleteLetter(l: GeneratedLetter) {
    if (l.source === 'OFFER') {
      this.toast.error('Offer letters are managed from the candidate record.');
      return;
    }
    if (!confirm(`Delete the "${l.title}" issued to ${l.employee.firstName} ${l.employee.lastName}?`)) return;
    this.lettersService.deleteLetter(l.id, l.source).subscribe({
      next: () => { this.toast.success('Letter deleted'); this.loadLetters(); },
      error: () => this.toast.error('Failed to delete letter'),
    });
  }

  getEmail(letter: GeneratedLetter | null | undefined): string | null {
    if (!letter) return null;
    return letter.employee?.email || letter.candidateEmail || null;
  }

  getPhone(letter: GeneratedLetter | null | undefined): string | null {
    if (!letter) return null;
    return letter.employee?.phone || letter.candidatePhone || null;
  }

  getRoleOrDesignation(letter: GeneratedLetter | null | undefined): string | null {
    if (!letter) return null;
    return letter.employee?.designation || letter.jobTitle || letter.employee?.department || null;
  }

  copiedText = signal<string | null>(null);

  copyText(text: string | null | undefined, label: string, event?: MouseEvent) {
    if (event) event.stopPropagation();
    if (!text) return;
    navigator.clipboard.writeText(text).then(() => {
      this.toast.success(`${label} copied to clipboard`);
      this.copiedText.set(text);
      setTimeout(() => {
        if (this.copiedText() === text) this.copiedText.set(null);
      }, 2000);
    }).catch(() => {
      this.toast.error(`Failed to copy ${label.toLowerCase()}`);
    });
  }

  printDirectLetter(l: GeneratedLetter, event?: MouseEvent) {
    if (event) event.stopPropagation();
    if (l.source === 'OFFER') {
      if (l.pdfUrl) {
        window.open(l.pdfUrl, '_blank');
      } else {
        this.lettersService.getLetter(l.id, l.source).subscribe({
          next: full => {
            if (full.pdfUrl) window.open(full.pdfUrl, '_blank');
            else this.toast.error('No PDF attached to this offer letter');
          },
          error: () => this.toast.error('Failed to load letter PDF')
        });
      }
      return;
    }
    this.openOfficialPdf(l.id);
  }

  countTags(body: string): number {
    return (body?.match(/##[A-Z_]+##/g) || []).length;
  }
}
