import { Component, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { HotToastService } from '@ngneat/hot-toast';
import { Subject, debounceTime, switchMap, catchError, of, from, concatMap, map, toArray } from 'rxjs';
import {
  LucideCloudUpload, LucideUsers, LucideBuilding2, LucideLayers, LucideUserCog, LucideBriefcase, LucideUser, LucideInfo, LucideLock,
} from '@lucide/angular';
import { SearchableSelectComponent } from '../shared/components/searchable-select/searchable-select.component';
import { VaultService, VaultAudience, VaultAudienceOptions, VaultFolder, fileSize } from '../services/vault.service';

/** Kept simple (14 Dec 2026): Everyone, Departments, Project Managers, Named people. */
type Kind = 'departments' | 'pms' | 'people';
type PickRow = { id: any; name: string; sub?: string | null; avatarUrl?: string | null; person?: boolean };

/** Add / Edit / New version of a document (Super Admin) — the mockup's "Add Document to Vault". */
/** File types the Vault accepts; keep in step with VAULT_EXTENSIONS on the server. */
export const VAULT_ACCEPT = [
  '.pdf', '.doc', '.docx', '.xls', '.xlsx', '.ppt', '.pptx', '.png', '.jpg', '.jpeg', '.webp', '.gif', '.svg', '.heic',
  '.txt', '.md', '.rtf', '.log', '.cfg', '.conf', '.ini', '.json', '.xml', '.yaml', '.yml', '.csv',
  '.zip', '.rar', '.7z', '.tar', '.gz', '.vsdx', '.vsd', '.drawio', '.pkt', '.pcap', '.pcapng', '.eml', '.msg',
];
const VAULT_BIG = ['.zip', '.rar', '.7z', '.tar', '.gz', '.pcap', '.pcapng'];
const VAULT_DOWNLOAD_ONLY = ['.svg', '.heic', '.zip', '.rar', '.7z', '.tar', '.gz', '.vsdx', '.vsd', '.drawio', '.pkt', '.pcap', '.pcapng', '.eml', '.msg'];

@Component({
  selector: 'app-vault-upload-modal',
  standalone: true,
  imports: [SearchableSelectComponent, CommonModule, FormsModule, LucideCloudUpload, LucideUsers, LucideBuilding2, LucideLayers, LucideUserCog, LucideBriefcase, LucideUser, LucideInfo, LucideLock],
  templateUrl: './vault-upload-modal.html',
  styleUrls: ['./vault.css'],
})
export class VaultUploadModalComponent {
  private vault = inject(VaultService);
  private toast = inject(HotToastService);

  state = this.vault.uploadModal()!;
  mode = this.state.mode;
  doc = this.state.doc || null;
  folders = signal<VaultFolder[]>([]);
  opts = signal<VaultAudienceOptions | null>(null);

  files = signal<File[]>([]);
  file = computed(() => this.files()[0] || null);
  isMulti = computed(() => this.mode === 'new' && this.files().length > 1);
  uploadProgress = signal<{ done: number; total: number } | null>(null);
  dragging = signal(false);
  title = this.doc?.title || '';
  folderPickOptions = computed(() => this.folders().map((f: any) => ({ id: f.id, name: (f.path || [{ name: f.name }]).map((p: any) => p.name).join(' › ') })));
  folderId: number | null = this.doc?.folderId || this.state.folderId || null;
  description = this.doc?.description || '';
  allowDownload = this.doc?.allowDownload ?? false;
  reviewDate = this.doc?.reviewDate ? String(this.doc.reviewDate).slice(0, 10) : '';
  expiryDate = this.doc?.expiryDate ? String(this.doc.expiryDate).slice(0, 10) : '';
  isNotice = !!this.doc?.isNotice;
  requireAck = !!this.doc?.requireAck;
  noticeMessage = this.doc?.noticeMessage || '';
  activeTab = signal<'details' | 'access' | 'notice'>('details');
  note = '';

  onNoticeToggle(checked: boolean) {
    this.isNotice = checked;
    if (checked && !this.requireAck) this.requireAck = true;
  }

  // Audience
  everyone = signal(this.doc ? !!this.doc.audience?.everyone : false);
  /** Only me (16 Dec 2026): nobody else sees it. */
  onlyMe = signal(this.doc ? !!this.doc.audience?.onlyMe : true); // new documents start private (16 Dec 2026)
  sel = {
    departments: signal<number[]>(this.doc?.audience?.departmentIds || []),
    designations: signal<number[]>(this.doc?.audience?.designationIds || []),
    roles: signal<string[]>(this.doc?.audience?.roles || []),
    pms: signal<number[]>(this.doc?.audience?.pmIds || []),
    people: signal<number[]>(this.doc?.audience?.employeeIds || []),
  };
  allPMs = signal(!!this.doc?.audience?.allPMs);
  openKind = signal<Kind | null>(null);
  private pinnedIds = signal<Set<any>>(new Set());
  filterText = signal('');
  count = signal<{ count: number; total: number; folderCount?: number } | null>(null);
  busy = signal(false);
  private countReq = new Subject<VaultAudience>();

  tiles: { kind: Kind; label: string; icon: string }[] = [
    { kind: 'departments', label: 'Departments', icon: 'dept' },
    { kind: 'pms', label: 'Project Managers', icon: 'pm' },
    { kind: 'people', label: 'Named people', icon: 'person' },
  ];

  constructor() {
    this.vault.folders().subscribe((f) => {
      this.folders.set(f || []);
      if (!this.folderId && f?.length) this.folderId = f[0].id;
    });
    if (this.mode !== 'version') this.vault.audienceOptions().subscribe((o) => this.opts.set(o));
    this.countReq.pipe(debounceTime(250), switchMap((a) => this.vault.audienceCount(a, this.folderId).pipe(catchError(() => of(null))))).subscribe((c) => this.count.set(c));
    if (this.mode !== 'version') this.refreshCount();
    // When editing a document with a specific audience, open its active tab immediately with selected items pinned on top.
    if (this.mode === 'edit' && !this.everyone() && !this.onlyMe()) {
      const initial: Kind | null =
        this.sel.people().length ? 'people'
        : this.sel.departments().length ? 'departments'
        : (this.allPMs() || this.sel.pms().length) ? 'pms'
        : null;
      if (initial) {
        this.pinnedIds.set(new Set(this.selFor(initial)()));
        this.openKind.set(initial);
      }
    }
  }

  heading() { return this.mode === 'new' ? 'Add Document to Vault' : this.mode === 'edit' ? 'Edit document' : 'Upload new version'; }
  sub() {
    return this.mode === 'new' ? 'Upload a file, add details, and set who can access it.'
      : this.mode === 'edit' ? 'Change the details, audience or access. The file stays the same.'
      : `"${this.doc?.title}" — readers will see the new file; the old one stays in version history.`;
  }

  audience(): VaultAudience {
    if (this.onlyMe()) return { onlyMe: true };
    if (this.everyone()) return { everyone: true };
    return {
      // Designations / roles / projects aren't offered any more; an older
      // document's picks there are kept as they were.
      departmentIds: this.sel.departments(), designationIds: this.sel.designations(), roles: this.sel.roles(),
      allPMs: this.allPMs(), projectIds: this.doc?.audience?.projectIds || [], pmIds: this.sel.pms(), employeeIds: this.sel.people(),
    };
  }
  refreshCount() { this.countReq.next(this.audience()); }

  kindCount(k: Kind): number {
    if (k === 'pms') return (this.allPMs() ? 1 : 0) + this.sel.pms().length;
    return (this.sel as any)[k]().length;
  }
  hasPicks = computed(() =>
    this.sel.departments().length + this.sel.designations().length + this.sel.roles().length + this.sel.pms().length + this.sel.people().length + (this.doc?.audience?.projectIds?.length || 0) + (this.allPMs() ? 1 : 0) > 0);

  /** The dropdown's current choice. Groups can still be combined: pick each in turn. */
  audMode = computed<'onlyMe' | 'everyone' | Kind>(() =>
    this.onlyMe() ? 'onlyMe' : this.everyone() ? 'everyone' : (this.openKind() || this.firstPickedKind() || 'departments'));
  private firstPickedKind(): Kind | null {
    return (['departments', 'pms', 'people'] as Kind[]).find((k) => this.kindCount(k) > 0) || null;
  }
  audOpen = signal(false);
  /** Menu floats above the pop-up (not clipped by its scroll area); opens upward when there is no room below. */
  audPos = signal<{ top?: number; bottom?: number; left: number; width: number; maxH: number } | null>(null);
  toggleAud(ev: MouseEvent) {
    if (this.audOpen()) { this.audOpen.set(false); return; }
    const r = (ev.currentTarget as HTMLElement).getBoundingClientRect();
    const below = window.innerHeight - r.bottom - 12, above = r.top - 12;
    const up = below < 300 && above > below;
    this.audPos.set(up
      ? { bottom: window.innerHeight - r.top + 6, left: r.left, width: r.width, maxH: Math.min(420, above) }
      : { top: r.bottom + 6, left: r.left, width: r.width, maxH: Math.min(420, below) });
    this.audOpen.set(true);
  }
  audModes: ('onlyMe' | 'everyone' | Kind)[] = ['onlyMe', 'everyone', 'departments', 'pms', 'people'];
  audLabel(m: string) {
    return ({ onlyMe: 'Only me', everyone: 'Everyone', departments: 'Departments', pms: 'Project Managers', people: 'Named people' } as any)[m] || m;
  }
  audDesc(m: string) {
    return ({
      onlyMe: 'Private. Nobody else can see it',
      everyone: 'All active employees',
      departments: 'Everyone in the departments you pick',
      pms: 'All PMs, or the ones you pick',
      people: 'Only the people you pick',
    } as any)[m] || '';
  }
  setAudMode(m: string) {
    if (m === 'onlyMe') return this.pickOnlyMe();
    if (m === 'everyone') return this.pickEveryone();
    const k = m as Kind;
    if (this.openKind() !== k) this.pickKind(k); else { this.onlyMe.set(false); this.everyone.set(false); }
  }
  picksSummary() {
    return this.tiles.filter((t) => this.kindCount(t.kind)).map((t) => `${t.label} (${this.kindCount(t.kind)})`).join(', ');
  }
  pickOnlyMe() { this.onlyMe.set(true); this.everyone.set(false); this.openKind.set(null); this.refreshCount(); }
  pickEveryone() { this.onlyMe.set(false); this.everyone.set(true); this.openKind.set(null); this.refreshCount(); }
  pickKind(k: Kind) {
    this.onlyMe.set(false);
    this.everyone.set(false);
    this.filterText.set('');
    const next = this.openKind() === k ? null : k;
    this.pinnedIds.set(next ? new Set(this.selFor(next)()) : new Set());
    this.openKind.set(next);
    this.refreshCount();
  }

  /** Memoised rows for the open audience picker so Angular never recreates DOM nodes mid-click.
   *  Selected items are pinned to the top when the picker opens so they are immediately visible during edit. */
  visibleList = computed<PickRow[]>(() => {
    const k = this.openKind();
    const o = this.opts();
    if (!k || !o) return [];
    const t = this.filterText().trim().toLowerCase();
    const pinned = this.pinnedIds();
    const person = (p: VaultAudienceOptions['people'][number]): PickRow =>
      ({ id: p.id, name: p.name, sub: [p.designation, p.department].filter(Boolean).join(' · ') || p.code, avatarUrl: p.avatarUrl, person: true });
    let rows: PickRow[] =
      k === 'departments' ? [...o.departments]
      : k === 'pms' ? o.people.filter((p) => p.isPM).map(person)
      : o.people.map(person);
    if (t) rows = rows.filter((r) => `${r.name} ${r.sub || ''}`.toLowerCase().includes(t));
    if (pinned.size) {
      rows = [...rows].sort((a, b) => Number(pinned.has(b.id)) - Number(pinned.has(a.id)));
    }
    return rows;
  });

  trackByRow = (_: number, r: PickRow) => r.id;
  private selFor(k: Kind) {
    return (this.sel as any)[k];
  }
  initials(name: string) {
    return String(name || '?').split(' ').filter(Boolean).map((w) => w[0]).slice(0, 2).join('').toUpperCase();
  }
  isOn(k: Kind, id: any) { return this.selFor(k)().includes(id); }
  toggle(k: Kind, id: any) {
    const s = this.selFor(k);
    s.set(s().includes(id) ? s().filter((x: any) => x !== id) : [...s(), id]);
    this.refreshCount();
  }
  toggleAllPMs() { this.allPMs.set(!this.allPMs()); this.refreshCount(); }
  clearKind(k: Kind) { this.selFor(k).set([]); if (k === 'pms') this.allPMs.set(false); this.refreshCount(); }

  // File(s)
  onFile(ev: Event) {
    const input = ev.target as HTMLInputElement;
    const list = input.files ? Array.from(input.files) : [];
    if (list.length) this.addFiles(list);
    input.value = '';
  }
  onDrop(ev: DragEvent) {
    ev.preventDefault(); this.dragging.set(false);
    const list = ev.dataTransfer?.files ? Array.from(ev.dataTransfer.files) : [];
    if (list.length) this.addFiles(list);
  }
  private addFiles(list: File[]) {
    const valid: File[] = [];
    let oversized = 0;
    let blocked = 0;
    for (const f of list) {
      const ext = '.' + (f.name.toLowerCase().split('.').pop() || '');
      if (!VAULT_ACCEPT.includes(ext)) blocked++;
      else if (f.size > (VAULT_BIG.includes(ext) ? 100 : 25) * 1024 * 1024) oversized++;
      else valid.push(f);
    }
    if (blocked) this.toast.error(`${blocked} file(s) skipped: that type is not allowed in the Vault.`);
    if (oversized) this.toast.error(`${oversized} file(s) skipped: max 25 MB, or 100 MB for ZIP and captures.`);
    if (!valid.length) return;

    if (this.mode !== 'new') {
      this.files.set([valid[0]]);
      return;
    }

    const existing = this.files();
    const seen = new Set(existing.map((f) => `${f.name}::${f.size}`));
    const merged = [...existing];
    for (const f of valid) {
      const key = `${f.name}::${f.size}`;
      if (!seen.has(key) && merged.length < 20) {
        seen.add(key);
        merged.push(f);
      }
    }
    if (existing.length + valid.length > 20) {
      this.toast.error('You can upload up to 20 files at once.');
    }
    this.files.set(merged);
    if (merged.length === 1 && !this.title.trim()) {
      this.title = merged[0].name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ');
    }
  }
  removeFile(idx: number, ev: Event) {
    ev.preventDefault();
    ev.stopPropagation();
    this.files.update((xs) => xs.filter((_, i) => i !== idx));
  }
  fileSize = fileSize;
  acceptList = VAULT_ACCEPT.join(',');
  /** Archives, captures, Visio etc. can't be shown in the Vault, so download must stay on. */
  needsDownload() {
    const names = this.files().length ? this.files().map((f) => f.name) : [this.doc?.version?.fileName || ''];
    const only = names.some((n) => VAULT_DOWNLOAD_ONLY.includes('.' + (n.toLowerCase().split('.').pop() || '')));
    if (only && !this.allowDownload) setTimeout(() => (this.allowDownload = true));
    return only;
  }
  viewOnlyNotPdf() {
    if (this.allowDownload) return false;
    if (this.files().length) return this.files().some((f) => /\.(doc|ppt)$/i.test(f.name));
    const n = this.doc?.version?.fileName || '';
    return /\.(doc|ppt)$/i.test(n);
  }

  close() { if (!this.busy()) this.vault.uploadModal.set(null); }

  save(publish: boolean) {
    if (this.busy()) return;
    if (this.mode !== 'edit' && !this.files().length) { this.toast.error('Choose at least one file to upload.'); return; }
    if (this.mode !== 'version') {
      if (!this.isMulti() && !this.title.trim()) { this.toast.error('Give the document a title.'); return; }
      if (!this.folderId) { this.toast.error('Choose a folder.'); return; }
      if (!this.onlyMe() && !this.everyone() && !this.hasPicks()) { this.toast.error('Choose who can see this document, or pick Everyone.'); return; }
    }
    this.busy.set(true);
    const done = (msg: string) => {
      this.toast.success(msg);
      this.vault.changed.update((n) => n + 1);
      this.vault.uploadModal.set(null);
    };
    const fail = (e: any) => { this.busy.set(false); this.uploadProgress.set(null); this.toast.error(e?.error?.message || 'Could not save'); };

    if (this.mode === 'version') {
      const fd = new FormData();
      fd.append('file', this.file()!);
      if (this.note.trim()) fd.append('note', this.note.trim());
      this.vault.newVersion(this.doc!.id, fd).subscribe({ next: (r) => done(`Version ${r.versionNo} uploaded`), error: fail });
      return;
    }
    if (this.mode === 'edit') {
      this.vault.update(this.doc!.id, {
        title: this.title.trim(), folderId: this.folderId, description: this.description.trim() || null,
        allowDownload: this.allowDownload, audience: this.audience(),
        reviewDate: this.reviewDate || null, expiryDate: this.expiryDate || null,
        isNotice: this.isNotice, requireAck: this.requireAck,
        noticeMessage: (this.isNotice || this.requireAck) ? (this.noticeMessage.trim() || null) : null,
        publish,
      }).subscribe({ next: () => done(publish ? 'Saved and published' : 'Changes saved'), error: fail });
      return;
    }

    const buildForm = (f: File, docTitle: string) => {
      const fd = new FormData();
      fd.append('file', f);
      fd.append('title', docTitle);
      fd.append('folderId', String(this.folderId));
      fd.append('description', this.description.trim());
      fd.append('allowDownload', String(this.allowDownload));
      fd.append('audience', JSON.stringify(this.audience()));
      if (this.reviewDate) fd.append('reviewDate', this.reviewDate);
      if (this.expiryDate) fd.append('expiryDate', this.expiryDate);
      fd.append('isNotice', String(this.isNotice));
      fd.append('requireAck', String(this.requireAck));
      if ((this.isNotice || this.requireAck) && this.noticeMessage.trim()) {
        fd.append('noticeMessage', this.noticeMessage.trim());
      }
      fd.append('publish', String(publish));
      return fd;
    };

    const chosen = this.files();
    if (chosen.length === 1) {
      this.vault.create(buildForm(chosen[0], this.title.trim())).subscribe({
        next: () => done(publish ? 'Published — the audience has been notified' : 'Saved as draft'),
        error: fail,
      });
      return;
    }

    // Multi-file sequential upload with live progress counter
    this.uploadProgress.set({ done: 0, total: chosen.length });
    from(chosen).pipe(
      concatMap((f) => {
        const autoTitle = f.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim() || f.name;
        return this.vault.create(buildForm(f, autoTitle)).pipe(
          map(() => ({ ok: true, name: f.name })),
          catchError((e) => of({ ok: false, name: f.name, err: e?.error?.message || 'failed' })),
          map((res) => {
            this.uploadProgress.update((p) => (p ? { ...p, done: p.done + 1 } : p));
            return res;
          }),
        );
      }),
      toArray(),
    ).subscribe((results) => {
      this.busy.set(false);
      this.uploadProgress.set(null);
      const okCount = results.filter((r) => r.ok).length;
      const failed = results.filter((r) => !r.ok);
      if (okCount) {
        this.vault.changed.update((n) => n + 1);
        this.toast.success(publish ? `Uploaded & published ${okCount} documents` : `Saved ${okCount} documents as drafts`);
      }
      if (failed.length) {
        this.toast.error(`${failed.length} file(s) failed: ${failed.map((f) => f.name).join(', ')}`, { duration: 7000 });
      }
      if (!failed.length) this.vault.uploadModal.set(null);
    });
  }
}
