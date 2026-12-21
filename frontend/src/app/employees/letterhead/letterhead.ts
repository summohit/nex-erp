import { Component, OnInit, computed, effect, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { HttpClient } from '@angular/common/http';
import { DomSanitizer, SafeHtml, SafeResourceUrl } from '@angular/platform-browser';
import { HotToastService } from '@ngneat/hot-toast';
import { AgGridModule } from 'ag-grid-angular';
import { AllCommunityModule, ColDef, GridOptions, ModuleRegistry } from 'ag-grid-community';
import { QuillModule } from 'ngx-quill';
import {
  LucideAlertTriangle, LucideCalendar, LucideCheck, LucideDownload, LucideEye, LucideMail, LucideSend, LucideExternalLink, LucideFileText, LucideImage, LucidePenTool, LucidePlus, LucideRefreshCw, LucideSearch, LucideTrash2, LucideUpload, LucideX,
} from '@lucide/angular';
import { environment } from '../../../environments/environment';
import { SearchableSelectComponent, SearchableSelectOption } from '../../shared/components/searchable-select/searchable-select.component';
import { ActionCellRendererComponent } from '../../shared/components/action-cell-renderer.component';
import { PageHeaderComponent } from '../../shared/components/page-header/page-header';
import { DatePresetFilterComponent, DatePreset, DateRange, inDateRange } from '../../shared/components/date-preset-filter/date-preset-filter';

ModuleRegistry.registerModules([AllCommunityModule]);

interface Dept { id: number; name: string; code: string }
interface Sig { id: number; name: string; designation: string | null; imageUrl: string }
interface Letter {
  id: number; departmentId: number; department: string; refNo: string; title: string; body: string;
  letterDate: string; toName: string | null; toAddress: string | null; signatory: string | null;
  signatoryTitle: string | null; signatureId: number | null; createdBy: string; createdAt: string;
}
interface Form {
  id?: number; departmentId: number | null; title: string; letterDate: string; toName: string; toAddress: string;
  body: string; signatureId: number | null; signatory: string; signatoryTitle: string;
}

/** Letterhead generator (21 Dec 2026): Super Admin only, free-form official letters. */
@Component({
  selector: 'app-letterhead',
  standalone: true,
  host: { '(document:keydown.escape)': 'onEsc()' },
  imports: [SearchableSelectComponent, 
    CommonModule, FormsModule, AgGridModule, QuillModule, PageHeaderComponent, DatePresetFilterComponent,
    LucideAlertTriangle, LucideCalendar, LucideCheck, LucideDownload, LucideEye, LucideMail, LucideSend, LucideExternalLink, LucideFileText, LucideImage, LucidePenTool, LucidePlus, LucideRefreshCw, LucideSearch, LucideTrash2, LucideUpload, LucideX,
  ],
  templateUrl: './letterhead.html',
  styleUrl: './letterhead.css',
})
export class LetterheadComponent implements OnInit {
  private http = inject(HttpClient);
  private sanitizer = inject(DomSanitizer);
  private toast = inject(HotToastService);
  private api = `${environment.apiUrl}/letterheads`;

  depts = signal<Dept[]>([]);
  sigs = signal<Sig[]>([]);
  deptOpts = computed<SearchableSelectOption[]>(() => this.depts().map((d) => ({ id: d.id, name: d.name, tag: d.code })));
  sigOpts = computed<SearchableSelectOption[]>(() => this.sigs().map((x) => ({ id: x.id, name: x.name, subtitle: x.designation || undefined, avatarUrl: x.imageUrl })));
  rows = signal<Letter[]>([]);
  loading = signal(false);

  fDept = signal<number | null>(null);
  fSearch = signal('');
  datePreset = signal<DatePreset>('ALL');
  dateRange = signal<DateRange>(null);
  activeTab = signal<'all' | 'signed' | 'month'>('all');

  private isCurrentMonth(iso: string): boolean {
    if (!iso) return false;
    const d = new Date(iso);
    const now = new Date();
    return d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth();
  }

  thisMonthCount = computed(() => this.rows().filter((r) => this.isCurrentMonth(r.letterDate)).length);
  signedCount = computed(() => this.rows().filter((r) => !!r.signatureId || !!r.signatory).length);

  hasActiveFilters = computed(() => !!this.fSearch().trim() || this.fDept() !== null || this.datePreset() !== 'ALL' || this.activeTab() !== 'all');

  shown = computed(() => {
    const d = this.fDept();
    const q = this.fSearch().trim().toLowerCase();
    const range = this.dateRange();
    const tab = this.activeTab();
    return this.rows().filter((r) => {
      if (d && r.departmentId !== d) return false;
      if (q && ![r.refNo, r.title, r.toName || '', r.createdBy, r.department].some((x) => x.toLowerCase().includes(q))) return false;
      if (range && !inDateRange(r.letterDate, range)) return false;
      if (tab === 'signed' && !r.signatureId && !r.signatory) return false;
      if (tab === 'month' && !this.isCurrentMonth(r.letterDate)) return false;
      return true;
    });
  });

  resetFilters() {
    this.fSearch.set('');
    this.fDept.set(null);
    this.datePreset.set('ALL');
    this.dateRange.set(null);
    this.activeTab.set('all');
  }

  onEsc() {
    if (this.confirmDel()) { this.confirmDel.set(null); return; }
    if (this.showSigs()) { this.showSigs.set(false); return; }
    if (this.form()) this.form.set(null);
  }

  form = signal<Form | null>(null);
  nextRef = signal('');
  saving = signal(false);
  showSigs = signal(false);
  sigForm = { name: '', designation: '' };
  sigFile: File | null = null;
  sigPreview = signal<string | null>(null);
  sigDragging = signal(false);
  sigUploading = signal(false);
  confirmDel = signal<Letter | null>(null);

  readonly quillModules = {
    toolbar: [
      [{ header: [2, 3, false] }],
      ['bold', 'italic', 'underline'],
      [{ list: 'ordered' }, { list: 'bullet' }],
      [{ align: [] }],
      ['link'], ['clean'],
    ],
  };

  columnDefs: ColDef<Letter>[] = [
    { headerName: 'Ref no.', field: 'refNo', width: 190, cellClass: 'lh-ref' },
    { headerName: 'Letter', field: 'title', flex: 2, minWidth: 220 },
    { headerName: 'Department', field: 'department', width: 170 },
    { headerName: 'To', field: 'toName', flex: 1, minWidth: 160, valueFormatter: (p) => p.value || '—' },
    { headerName: 'Date', field: 'letterDate', width: 130, valueFormatter: (p) => this.fmt(p.value) },
    { headerName: 'Created by', field: 'createdBy', width: 160 },
    {
      // 21 Dec 2026: same ⋯ action menu as Employee Directory.
      headerName: 'Actions', colId: 'actions', width: 68, minWidth: 68, flex: 0, sortable: false, resizable: false, pinned: 'right',
      cellRenderer: ActionCellRendererComponent,
      cellRendererParams: {
        extraActions: [{ label: 'View PDF', onClick: (d: Letter) => this.pdf(d) }, { label: 'Download PDF', onClick: (d: Letter) => this.download(d) }, { label: 'Send by email', onClick: (d: Letter) => this.openMail(d) }],
        onEdit: (d: Letter) => this.edit(d),
        onDelete: (d: Letter) => this.confirmDel.set(d),
        deleteLabel: 'Delete',
      },
    },
  ];
  defaultColDef: ColDef = { sortable: true, resizable: true };
  gridOptions: GridOptions = { suppressCellFocus: true, overlayNoRowsTemplate: '<span class="lh-empty">No letters yet. Click “New letter” to write one.</span>' };

  ngOnInit() {
    this.http.get<Dept[]>(`${this.api}/departments`).subscribe({ next: (d) => this.depts.set(d), error: (e) => this.err(e) });
    this.loadSigs();
    this.load();
  }

  load() {
    this.loading.set(true);
    this.http.get<Letter[]>(this.api).subscribe({
      next: (r) => { this.rows.set(r); this.loading.set(false); },
      error: (e) => { this.loading.set(false); this.err(e); },
    });
  }
  inlineDrag = signal(false);
  inlineBusy = signal(false);
  inlineDrop(ev: DragEvent) {
    ev.preventDefault(); this.inlineDrag.set(false);
    const f = ev.dataTransfer?.files?.[0];
    if (f) this.inlineSend(f);
  }
  inlineUpload(ev: Event, input: HTMLInputElement) {
    const f = (ev.target as HTMLInputElement).files?.[0];
    input.value = '';
    if (f) this.inlineSend(f);
  }
  /** Saves the image to the signature list (named after the signatory, else the file) and picks it on this letter. */
  private inlineSend(f: File) {
    if (!/^image\/(png|jpeg|webp)$/.test(f.type)) { this.toast.error('Use a PNG, JPG or WebP image.'); return; }
    if (f.size > 2 * 1024 * 1024) { this.toast.error('The image can be up to 2 MB.'); return; }
    const form = this.form();
    const name = form?.signatory?.trim() ? `${form.signatory.trim()} signature` : f.name.replace(/\.[^.]+$/, '');
    const fd = new FormData();
    fd.append('name', name);
    fd.append('designation', form?.signatoryTitle?.trim() || '');
    fd.append('file', f);
    this.inlineBusy.set(true);
    this.http.post<Sig>(`${this.api}/signatures`, fd).subscribe({
      next: (s) => {
        this.inlineBusy.set(false);
        this.sigs.set([...this.sigs(), s].sort((a, b) => a.name.localeCompare(b.name)));
        this.pickSig(s.id);
        this.toast.success('Signature saved and added to this letter');
      },
      error: (e) => { this.inlineBusy.set(false); this.err(e); },
    });
  }

  loadSigs() { this.http.get<Sig[]>(`${this.api}/signatures`).subscribe({ next: (s) => this.sigs.set(s), error: () => {} }); }

  fmt(v: string) { return v ? new Date(v).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : ''; }
  private today() { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; }
  private err(e: any) { this.toast.error(e?.error?.message || 'Something went wrong.'); }

  openNew() {
    this.nextRef.set('');
    this.form.set({ departmentId: null, title: '', letterDate: this.today(), toName: '', toAddress: '', body: '', signatureId: null, signatory: '', signatoryTitle: '' });
  }
  edit(r: Letter) {
    this.nextRef.set(r.refNo);
    this.form.set({
      id: r.id, departmentId: r.departmentId, title: r.title, letterDate: r.letterDate.slice(0, 10), toName: r.toName || '',
      toAddress: r.toAddress || '', body: r.body, signatureId: r.signatureId, signatory: r.signatory || '', signatoryTitle: r.signatoryTitle || '',
    });
  }
  // ── live preview (21 Dec 2026) ──
  live = signal(localStorage.getItem('lhLivePreview') === '1');
  liveHtml = signal<SafeHtml>('');
  liveBusy = signal(false);
  private liveTimer: any = null;
  private liveSeq = 0;
  toggleLive() { this.live.set(!this.live()); localStorage.setItem('lhLivePreview', this.live() ? '1' : '0'); }
  private liveEffect = effect(() => {
    const f = this.form(), on = this.live(), ref = this.nextRef();
    clearTimeout(this.liveTimer);
    if (!f || !on) return;
    this.liveTimer = setTimeout(() => this.drawLive({ ...f, refNo: f.id ? ref : '' }), 450);
  });
  private drawLive(body: any) {
    const seq = ++this.liveSeq;
    this.liveBusy.set(true);
    this.http.post(`${this.api}/preview`, body, { responseType: 'text' }).subscribe({
      next: (html) => { if (seq !== this.liveSeq) return; this.liveHtml.set(this.sanitizer.bypassSecurityTrustHtml(html)); this.liveBusy.set(false); },
      error: () => { if (seq === this.liveSeq) this.liveBusy.set(false); },
    });
  }

  // ── email (21 Dec 2026) ──
  mailFor = signal<Letter | null>(null);
  mailForm = { to: '', cc: '', bcc: '', replyTo: '', subject: '', message: '' };
  mailShowCc = signal(false);
  mailSending = signal(false);
  mailHistory = signal<any[]>([]);
  openMail(r: Letter) {
    this.mailForm = {
      to: '', cc: '', bcc: '', replyTo: '', subject: `${r.title} — ${r.refNo}`,
      message: `Dear ${r.toName || 'Sir/Madam'},\n\nPlease find attached ${r.title} (Ref: ${r.refNo}).\n\nRegards,\n${r.signatory || ''}${r.signatoryTitle ? '\n' + r.signatoryTitle : ''}`.replace(/\n+$/, ''),
    };
    this.mailShowCc.set(false);
    this.mailHistory.set([]);
    this.mailFor.set(r);
    this.http.get<any[]>(`${this.api}/${r.id}/emails`).subscribe({ next: (h) => this.mailHistory.set(h), error: () => {} });
  }
  sendMail() {
    const r = this.mailFor();
    if (!r) return;
    if (!this.mailForm.to.trim()) { this.toast.error('Add at least one email in To.'); return; }
    this.mailSending.set(true);
    this.http.post<{ ok: boolean; history: any[] }>(`${this.api}/${r.id}/send`, this.mailForm).subscribe({
      next: (res) => { this.mailSending.set(false); this.mailHistory.set(res.history || []); this.toast.success('Email sent with the PDF attached'); this.mailFor.set(null); },
      error: (e) => { this.mailSending.set(false); this.err(e); },
    });
  }
  joinList(v: any) { return Array.isArray(v) ? v.join(', ') : ''; }

  patch(p: Partial<Form>) { const f = this.form(); if (f) this.form.set({ ...f, ...p }); }

  pickDept(id: number | null) {
    this.patch({ departmentId: id });
    this.nextRef.set('');
    if (id) this.http.get<{ refNo: string }>(`${this.api}/next-ref`, { params: { departmentId: id } }).subscribe({ next: (r) => this.nextRef.set(r.refNo), error: () => {} });
  }
  /** Picking a saved signature fills the name and designation when they are empty. */
  pickSig(id: number | null) {
    const s = this.sigs().find((x) => x.id === id);
    const f = this.form();
    this.patch({ signatureId: id, signatory: f?.signatory || s?.name || '', signatoryTitle: f?.signatoryTitle || s?.designation || '' });
  }
  sigOf(id: number | null) { return this.sigs().find((x) => x.id === id) || null; }

  save(thenPdf = false) {
    const f = this.form();
    if (!f) return;
    if (!f.departmentId) { this.toast.error('Pick a department.'); return; }
    if (!f.title.trim()) { this.toast.error('Enter the letter name.'); return; }
    if (!f.body.replace(/<[^>]*>/g, '').trim()) { this.toast.error('Write the letter.'); return; }
    this.saving.set(true);
    const req = f.id ? this.http.patch<Letter>(`${this.api}/${f.id}`, f) : this.http.post<Letter>(this.api, f);
    req.subscribe({
      next: (r) => {
        this.saving.set(false);
        this.form.set(null);
        this.toast.success(f.id ? 'Letter updated' : `Saved as ${r.refNo}`);
        this.load();
        if (thenPdf) this.pdf(r);
      },
      error: (e) => { this.saving.set(false); this.err(e); },
    });
  }

  // 21 Dec 2026: View PDF opens an in-page preview with Download; Download PDF saves straight away.
  preview = signal<{ letter: Letter; url: SafeResourceUrl | null; raw: string | null; blob: Blob | null } | null>(null);
  private fileName(r: Letter) { return `${r.refNo.replace(/\//g, '-')}-${r.title.replace(/[^\w]+/g, '-').slice(0, 60)}.pdf`; }
  private fetchPdf(r: Letter) { return this.http.get(`${this.api}/${r.id}/pdf`, { responseType: 'blob' }); }

  pdf(r: Letter) {
    this.preview.set({ letter: r, url: null, raw: null, blob: null });
    this.fetchPdf(r).subscribe({
      next: (b) => {
        const raw = URL.createObjectURL(b);
        if (this.preview()?.letter.id !== r.id) { URL.revokeObjectURL(raw); return; }
        this.preview.set({ letter: r, url: this.sanitizer.bypassSecurityTrustResourceUrl(raw), raw, blob: b });
      },
      error: (e) => { this.preview.set(null); this.err(e); },
    });
  }
  closePreview() {
    const p = this.preview();
    if (p?.raw) URL.revokeObjectURL(p.raw);
    this.preview.set(null);
  }
  private saveBlob(b: Blob, r: Letter) {
    const url = URL.createObjectURL(b);
    const a = document.createElement('a');
    a.href = url; a.download = this.fileName(r);
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  }
  downloadPreview() { const p = this.preview(); if (p?.blob) this.saveBlob(p.blob, p.letter); }
  download(r: Letter) {
    const t = this.toast.loading('Preparing PDF…');
    this.fetchPdf(r).subscribe({
      next: (b) => { t.close(); this.saveBlob(b, r); },
      error: (e) => { t.close(); this.err(e); },
    });
  }

  doDelete() {
    const r = this.confirmDel();
    if (!r) return;
    this.http.delete(`${this.api}/${r.id}`).subscribe({
      next: () => { this.confirmDel.set(null); this.toast.success(`${r.refNo} deleted`); this.load(); },
      error: (e) => this.err(e),
    });
  }

  onSigFile(ev: Event) {
    const f = (ev.target as HTMLInputElement).files?.[0] || null;
    this.setSigFile(f);
  }
  onSigDrop(ev: DragEvent) {
    ev.preventDefault();
    this.sigDragging.set(false);
    const f = ev.dataTransfer?.files?.[0] || null;
    if (f && /^image\/(png|jpeg|webp)$/.test(f.type)) this.setSigFile(f);
    else if (f) this.toast.error('Please drop a PNG, JPG, or WebP image.');
  }
  private setSigFile(f: File | null) {
    const prev = this.sigPreview();
    if (prev) URL.revokeObjectURL(prev);
    this.sigFile = f;
    this.sigPreview.set(f ? URL.createObjectURL(f) : null);
  }
  clearSigFile(input?: HTMLInputElement) {
    this.setSigFile(null);
    if (input) input.value = '';
  }
  addSig(input: HTMLInputElement) {
    if (!this.sigForm.name.trim()) { this.toast.error('Give it a name.'); return; }
    if (!this.sigFile) { this.toast.error('Choose an image.'); return; }
    const fd = new FormData();
    fd.append('name', this.sigForm.name.trim());
    fd.append('designation', this.sigForm.designation.trim());
    fd.append('file', this.sigFile);
    this.sigUploading.set(true);
    this.http.post<Sig>(`${this.api}/signatures`, fd).subscribe({
      next: () => { this.sigUploading.set(false); this.sigForm = { name: '', designation: '' }; this.clearSigFile(input); this.toast.success('Signature saved'); this.loadSigs(); },
      error: (e) => { this.sigUploading.set(false); this.err(e); },
    });
  }
  removeSig(s: Sig) {
    this.http.delete(`${this.api}/signatures/${s.id}`).subscribe({ next: () => { this.toast.success('Removed'); this.loadSigs(); }, error: (e) => this.err(e) });
  }
}
