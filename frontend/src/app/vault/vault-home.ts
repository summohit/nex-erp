import { Component, computed, effect, ElementRef, HostListener, inject, signal, ViewChild } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { HotToastService } from '@ngneat/hot-toast';
import { combineLatest, forkJoin, of } from 'rxjs';
import { catchError, map } from 'rxjs/operators';
import {
  LucideFolder, LucideChevronRight, LucideSearch, LucideEye, LucideDownload, LucideStar, LucideList, LucideLayoutGrid,
  LucideChevronLeft, LucideFolderOpen, LucideUpload, LucideFolderPlus, LucideEllipsisVertical, LucideUsers, LucidePencil,
} from '@lucide/angular';
import { AuthService } from '../services/auth.service';
import { SearchableSelectComponent } from '../shared/components/searchable-select/searchable-select.component';
import { DatePresetFilterComponent, DatePreset, DateRange } from '../shared/components/date-preset-filter/date-preset-filter';
import { VaultService, VaultManageRow, VaultDoc, VaultFolder, FOLDER_COLORS, VaultSuggestion } from '../services/vault.service';
import { VaultFileIconComponent } from './vault-file-icon';
import { VaultDocActionsComponent } from './vault-doc-actions';
import { VaultDetailsPanelComponent } from './vault-details-panel';
import { VaultCardThumbComponent } from './vault-card-thumb';

/** Document Vault home, a folder, Recent and Starred — one page, four views. */
@Component({
  selector: 'app-vault-home',
  standalone: true,
  imports: [
    CommonModule, FormsModule, RouterLink, VaultFileIconComponent,
    LucideFolder, LucideChevronRight, LucideSearch, LucideEye, LucideDownload, LucideStar, LucideList, LucideLayoutGrid,
    LucideChevronLeft, LucideFolderOpen, LucideUpload, LucideFolderPlus,
    SearchableSelectComponent, DatePresetFilterComponent, VaultDocActionsComponent, VaultDetailsPanelComponent, VaultCardThumbComponent, LucideEllipsisVertical, LucideUsers, LucidePencil,
  ],
  templateUrl: './vault-home.html',
  styleUrls: ['./vault.css'],
})
export class VaultHomeComponent {
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private toast = inject(HotToastService);
  private el = inject(ElementRef);
  vault = inject(VaultService);
  @ViewChild('actions') actions!: VaultDocActionsComponent;
  private auth = inject(AuthService);
  /** Super Admins add files and folders (14 Dec 2026: buttons on empty folders and next to the breadcrumb). */
  isSuper = computed(() => ['SUPERADMIN', 'SUPER_ADMIN'].includes(String(this.auth.currentUser()?.role || '').toUpperCase()));
  colors = FOLDER_COLORS;

  view = signal<'all' | 'recent' | 'starred' | 'folder'>('all');
  canAdd = computed(() => this.isSuper() && (this.view() === 'all' || this.view() === 'folder'));
  canAddSubfolder = computed(() => this.canAdd() && this.view() === 'folder' && (this.folder()?.depth || 1) < 3);
  openUpload() { this.vault.uploadModal.set({ mode: 'new', folderId: this.folderId() ?? undefined }); }
  /** In a folder, "New folder" makes a sub-folder there (while there is room: 3 levels). */
  openNewFolder() { const f = this.folder(); this.vault.folderModal.set({ parentId: f && (f.depth || 1) < 3 ? f.id : null }); }
  openFolderMembers(f: VaultFolder, ev?: Event) { ev?.preventDefault(); ev?.stopPropagation(); this.folderMenu.set(null); this.vault.folderMembersFor.set(f); }
  editFolder(f: VaultFolder, ev?: Event) { ev?.preventDefault(); ev?.stopPropagation(); this.folderMenu.set(null); this.vault.folderModal.set({ folder: f }); }
  newSubfolderIn(f: VaultFolder, ev?: Event) { ev?.preventDefault(); ev?.stopPropagation(); this.folderMenu.set(null); this.vault.folderModal.set({ parentId: f.id }); }
  openFolderRoute(f: VaultFolder, ev?: Event) { ev?.preventDefault(); ev?.stopPropagation(); this.folderMenu.set(null); this.router.navigate(['/vault/folder', f.id]); }
  hasCustomAudience(f: VaultFolder): boolean {
    const a = f.audienceSummary;
    if (!a) return false;
    return !a.inherited && String(a.type || '').toLowerCase() !== 'everyone';
  }
  folderColor(id: number): string {
    const f = this.folders().find((x) => x.id === id);
    return (f && this.colors[f.color]?.fg) || '#5f6368';
  }
  cleanAudienceLabel(label?: string | null): string {
    return String(label || '').replace(/\s*\.\s*$/, '').trim() || 'Everyone';
  }
  folderId = signal<number | null>(null);
  folders = signal<VaultFolder[]>([]);
  docs = signal<VaultDoc[]>([]);
  loading = signal(true);
  search = signal('');
  folderFilter = signal<number | null>(null);
  typeFilter = signal<string | null>(null);
  readonly fileTypeOptions = [
    { id: 'pdf', name: 'PDF' },
    { id: 'excel', name: 'Excel / Sheets' },
    { id: 'word', name: 'Word / Docs' },
    { id: 'ppt', name: 'PowerPoint / Slides' },
    { id: 'image', name: 'Images' },
    { id: 'text', name: 'Text & configs' },
    { id: 'archive', name: 'Archives (ZIP…)' },
    { id: 'file', name: 'Other files' },
  ];
  /** Drive-style sort choices (16 Dec 2026). */
  readonly sortOptions = [
    { id: 'updatedAt:desc', name: 'Newest first' },
    { id: 'updatedAt:asc', name: 'Oldest first' },
    { id: 'title:asc', name: 'Name (A to Z)' },
    { id: 'title:desc', name: 'Name (Z to A)' },
    { id: 'size:desc', name: 'Largest first' },
    { id: 'size:asc', name: 'Smallest first' },
    { id: 'type:asc', name: 'File type' },
    { id: 'folder:asc', name: 'Folder' },
  ];
  sortKey = computed(() => `${this.sortBy()}:${this.sortDir()}`);
  setSort(v: string | null) {
    const [col, dir] = String(v || 'updatedAt:desc').split(':') as any;
    this.sortBy.set(col);
    this.sortDir.set(dir);
    this.goPage(1);
  }
  sortBy = signal<'title' | 'folder' | 'version' | 'updatedAt' | 'size' | 'type'>('updatedAt');
  sortDir = signal<'asc' | 'desc'>('desc');
  /** Date filter (14 Dec 2026): the shared Any time / Today / … / Custom range dropdown, on the last update date. */
  datePreset = signal<DatePreset>('ALL');
  dateRange = signal<DateRange>(null);
  onlyNew = computed(() => this.dateRange() !== null);
  hasFilters = computed(() => !!(this.search() || this.folderFilter() !== null || this.typeFilter() !== null || this.onlyNew()));
  folderOptions = computed(() => this.folders().map((f) => ({ id: f.id, name: f.name })));
  readonly pageSizeOptions = [10, 25, 50].map((n) => ({ id: n, name: String(n) }));
  clearDate() { this.datePreset.set('ALL'); this.dateRange.set(null); }
  clearAllFilters() {
    this.setSearch('');
    this.folderFilter.set(null);
    this.typeFilter.set(null);
    this.clearDate();
    this.page.set(1);
    this.selectedIndex.set(-1);
  }
  toggleSort(col: 'title' | 'folder' | 'version' | 'updatedAt' | 'size' | 'type') {
    if (this.sortBy() === col) {
      this.sortDir.set(this.sortDir() === 'asc' ? 'desc' : 'asc');
    } else {
      this.sortBy.set(col);
      this.sortDir.set(col === 'title' || col === 'folder' ? 'asc' : 'desc');
    }
    this.goPage(1);
  }
  layout = signal<'list' | 'grid'>((localStorage.getItem('vault_layout') as any) || 'list');
  page = signal(1);
  pageSize = signal(10);
  busyId = signal<number | null>(null);
  selectedIndex = signal(-1);
  detailsOpen = signal(false);
  inspectedDocId = signal<number | null>(null);
  inspectedFolderId = signal<number | null>(null);
  folderMenu = signal<{ folder: VaultFolder; top: number; left: number } | null>(null);
  audPopover = signal<{ row: VaultManageRow; top: number; left: number } | null>(null);
  hoverPreview = signal<{ doc: VaultDoc; top: number; left: number } | null>(null);
  private hoverTimer: any = null;

  cleanFileName(s?: string | null) {
    return String(s || '').replace(/\u00e2\u0080\u00af|\u202f/g, ' ');
  }

  onRowNameEnter(d: VaultDoc, ev: MouseEvent) {
    clearTimeout(this.hoverTimer);
    const el = ev.currentTarget as HTMLElement | null;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    this.hoverTimer = setTimeout(() => {
      const cardW = 244;
      const cardH = 205;
      const left = Math.max(12, Math.min(rect.left + 12, window.innerWidth - cardW - 12));
      const top = rect.bottom + 8 + cardH > window.innerHeight
        ? Math.max(12, rect.top - cardH - 8)
        : rect.bottom + 8;
      this.hoverPreview.set({ doc: d, top, left });
    }, 220);
  }

  onRowNameLeave() {
    clearTimeout(this.hoverTimer);
    this.hoverTimer = null;
    if (this.hoverPreview()) this.hoverPreview.set(null);
  }
  inspectedDoc = computed(() => {
    const id = this.inspectedDocId();
    return id ? (this.docs().find((d) => d.id === id) || null) : null;
  });
  inspectedFolder = computed(() => {
    const id = this.inspectedFolderId();
    if (id) return this.folders().find((f) => f.id === id) || null;
    if (!this.inspectedDocId() && this.view() === 'folder') return this.folder();
    return null;
  });
  inspectedAdminRow = computed(() => {
    const id = this.inspectedDocId();
    return id ? (this.adminRows().get(id) || null) : null;
  });

  // Multi-select for bulk ZIP download & Super Admin bulk move
  selectedIds = signal<Set<number>>(new Set());
  bulkZipBusy = signal(false);
  selectedDocs = computed(() => this.docs().filter((d) => this.selectedIds().has(d.id)));
  downloadableSelected = computed(() => this.selectedDocs().filter((d) => this.isSuper() || d.allowDownload));
  allShownSelected = computed(() => {
    const s = this.shown();
    return s.length > 0 && s.every((d) => this.selectedIds().has(d.id));
  });
  someShownSelected = computed(() => !this.allShownSelected() && this.shown().some((d) => this.selectedIds().has(d.id)));

  isSelected(d: VaultDoc) { return this.selectedIds().has(d.id); }
  toggleSelect(d: VaultDoc, ev?: Event) {
    ev?.stopPropagation();
    const s = new Set(this.selectedIds());
    s.has(d.id) ? s.delete(d.id) : s.add(d.id);
    this.selectedIds.set(s);
  }
  toggleAllShown() {
    const s = new Set(this.selectedIds());
    if (this.allShownSelected()) this.shown().forEach((d) => s.delete(d.id));
    else this.shown().forEach((d) => s.add(d.id));
    this.selectedIds.set(s);
  }
  clearSelection() { this.selectedIds.set(new Set()); }

  bulkDownloadZip() {
    const list = this.downloadableSelected();
    if (!list.length || this.bulkZipBusy()) return;
    this.bulkZipBusy.set(true);
    this.vault.downloadZip(list.map((d) => d.id)).subscribe({
      next: (blob) => {
        this.bulkZipBusy.set(false);
        const dateStr = new Date().toISOString().slice(0, 10);
        this.vault.saveBlob(blob, `vault-documents-${dateStr}.zip`);
        this.toast.success(`Downloaded ${list.length} ${list.length === 1 ? 'document' : 'documents'} as ZIP`);
      },
      error: () => {
        this.bulkZipBusy.set(false);
        this.toast.error('Could not download selected documents as ZIP');
      },
    });
  }

  /** Delete the ticked documents (Super Admin), same confirm as Manage Documents. */
  bulkDeleteSelected() {
    const list = this.selectedDocs();
    if (!this.isSuper() || !list.length) return;
    const n = list.length, word = n === 1 ? 'document' : 'documents';
    this.actions.confirm.set({
      title: `Delete ${n} ${word}?`, ok: `Delete ${n}`, danger: true, kind: 'delete',
      text: `${list.map((d) => `"${d.title}"`).join(', ')} and all their versions will be deleted. This cannot be undone.`,
      lead: `${n === 1 ? 'This document' : `These ${n} documents`} and all their versions will be permanently deleted, files included.`,
      items: list.map((d) => d.title), warn: 'This cannot be undone.', tip: 'To only hide them, use Unpublish in Manage Documents.',
      run: () => {
        this.bulkZipBusy.set(true);
        forkJoin(list.map((d) => this.vault.remove(d.id).pipe(map(() => null), catchError((e: any) => of(`${d.title}: ${e?.error?.message || 'failed'}`)))))
          .subscribe((res: any[]) => {
            this.bulkZipBusy.set(false);
            const failed = res.filter(Boolean), ok = n - failed.length;
            if (ok) this.toast.success(`Deleted ${ok} ${ok === 1 ? 'document' : 'documents'}`);
            if (failed.length) this.toast.error(`${failed.length} could not be deleted: ${failed.join('; ')}`, { duration: 8000 });
            this.clearSelection();
            this.vault.changed.update((x) => x + 1);
          });
      },
    } as any);
  }

  bulkMoveSelected() {
    const list = this.selectedDocs();
    if (!this.isSuper() || !list.length) return;
    this.actions.openMove(list.map((d) => ({ id: d.id, title: d.title, folderId: d.folderId })), () => this.clearSelection());
  }

  folder = computed(() => this.folders().find((f) => f.id === this.folderId()) || null);
  /** Folder cards: top-level folders on the home page, sub-folders inside a folder (16 Dec 2026). */
  shownFolders = computed(() => {
    const v = this.view();
    if (v === 'all') return this.folders().filter((f) => !f.parentId);
    if (v === 'folder') return this.folders().filter((f) => f.parentId === this.folderId());
    return [];
  });
  /** Breadcrumb above the current folder (without the folder itself). */
  crumbs = computed(() => (this.folder()?.path || []).slice(0, -1));
  folderFileCount(f: VaultFolder) { return f.totalCount ?? f.count; }
  itemSummary = computed(() => {
    const foldersCount = !this.hasFilters() ? this.shownFolders().length : 0;
    const filesCount = this.filtered().length;
    const parts: string[] = [];
    if (foldersCount > 0) {
      const word = this.view() === 'folder' ? (foldersCount === 1 ? 'subfolder' : 'subfolders') : (foldersCount === 1 ? 'folder' : 'folders');
      parts.push(`${foldersCount} ${word}`);
    }
    if (filesCount > 0) {
      parts.push(`${filesCount} ${filesCount === 1 ? 'file' : 'files'}`);
    }
    return parts.join(' · ');
  });
  pinnedDocs = computed(() =>
    this.docs()
      .filter((d) => d.isPinned)
      .sort((a, b) => new Date(b.pinnedAt || b.updatedAt).getTime() - new Date(a.pinnedAt || a.updatedAt).getTime()));
  title = computed(() => {
    const v = this.view();
    if (v === 'recent') return 'Recent';
    if (v === 'starred') return 'Starred';
    if (v === 'folder') return this.folder()?.name || 'Folder';
    return 'Document Vault';
  });
  subtitle = computed(() => {
    const v = this.view();
    if (v === 'recent') return 'Documents you opened recently.';
    if (v === 'starred') return 'Documents you starred, for quick access.';
    if (v === 'folder') return 'Documents in this folder that are shared with you.';
    return 'Company policies, verifications, SOPs and key business documents shared with you.';
  });

  filtered = computed(() => {
    const q = this.search().trim().toLowerCase();
    const f = this.folderFilter();
    const t = this.typeFilter();
    const col = this.sortBy();
    const dir = this.sortDir() === 'asc' ? 1 : -1;
    return this.docs()
      .filter((d) =>
        (!q || `${d.title} ${d.description || ''} ${d.version?.fileName || ''}`.toLowerCase().includes(q)) &&
        (!f || d.folderId === f) &&
        (!t || d.fileType === t) &&
        (!this.dateRange() || this.inRange(d.updatedAt)))
      .sort((a, b) => {
        let cmp = 0;
        if (col === 'title') cmp = a.title.localeCompare(b.title, undefined, { sensitivity: 'base' });
        else if (col === 'folder') cmp = (a.folder?.name || '').localeCompare(b.folder?.name || '', undefined, { sensitivity: 'base' });
        else if (col === 'version') cmp = (a.version?.no || 1) - (b.version?.no || 1);
        else if (col === 'size') cmp = (a.version?.sizeBytes || 0) - (b.version?.sizeBytes || 0);
        else if (col === 'type') cmp = (a.version?.fileName?.split('.').pop() || '').localeCompare(b.version?.fileName?.split('.').pop() || '') || a.title.localeCompare(b.title);
        else cmp = (new Date(a.updatedAt).getTime() - new Date(b.updatedAt).getTime()) || (a.id - b.id);
        return cmp * dir;
      });
  });
  private inRange(iso: string): boolean {
    const r = this.dateRange();
    if (!r) return true;
    const t = new Date(iso).getTime();
    return t >= r.from.getTime() && t <= r.to.getTime();
  }

  pages = computed(() => Math.max(1, Math.ceil(this.filtered().length / this.pageSize())));
  shown = computed(() => {
    const p = Math.min(this.page(), this.pages());
    return this.filtered().slice((p - 1) * this.pageSize(), p * this.pageSize());
  });
  pageNumbers = computed(() => {
    const n = this.pages(), p = this.page();
    const out: (number | '…')[] = [];
    for (let i = 1; i <= n; i++) {
      if (i === 1 || i === n || Math.abs(i - p) <= 1) out.push(i);
      else if (out[out.length - 1] !== '…') out.push('…');
    }
    return out;
  });

  private lastLoadKey = '';

  constructor() {
    combineLatest([this.route.data, this.route.paramMap, this.route.queryParamMap]).subscribe(([data, params, qp]) => {
      const id = params.get('id');
      const nextView = id ? 'folder' : (data['view'] || 'all');
      const nextFolderId = id ? Number(id) : null;
      const nextQ = qp.get('q') || '';
      const qpPage = Math.max(1, Number(qp.get('page')) || 1);
      const qpSize = Number(qp.get('size'));
      if ([10, 25, 50].includes(qpSize)) this.pageSize.set(qpSize);

      const loadKey = `${nextView}:${nextFolderId ?? ''}:${nextQ}`;
      const routeChanged = loadKey !== this.lastLoadKey;
      this.lastLoadKey = loadKey;

      this.view.set(nextView);
      this.folderId.set(nextFolderId);
      this.search.set(nextQ);
      this.page.set(qpPage);

      if (id && qp.get('details') === '1') {
        this.inspectedFolderId.set(Number(id));
        this.inspectedDocId.set(null);
        this.detailsOpen.set(true);
      }

      if (routeChanged) {
        this.folderFilter.set(null);
        this.typeFilter.set(null);
        this.selectedIndex.set(-1);
        this.folderMenu.set(null);
        this.audPopover.set(null);
        this.onRowNameLeave();
        if (!(id && qp.get('details') === '1')) {
          this.inspectedFolderId.set(null);
          this.inspectedDocId.set(null);
        }
        this.clearSelection();
        this.load();
      }
    });
    effect(() => { if (this.vault.changed()) this.load(); });
    // Ensure adminRows loads even when auth.currentUser() resolves after initial route init.
    effect(() => {
      this.vault.changed();
      if (this.isSuper()) this.loadAdminRows();
    });
  }

  private loadAdminRows() {
    this.vault.manage().subscribe({
      next: (r) => this.adminRows.set(new Map((r.rows || []).map((x) => [x.id, x]))),
      error: () => {},
    });
  }

  // "Suggested for you" (16 Dec 2026): ack-pending notices + new in my department.
  // × hides one on this browser until that document changes again.
  suggestions = signal<VaultSuggestion[]>([]);
  private hiddenSugg = signal<Record<string, true>>(JSON.parse(localStorage.getItem('vault_sugg_hidden') || '{}'));
  shownSuggestions = computed(() => this.suggestions().filter((s) => !this.hiddenSugg()[`${s.id}:${s.reasonAt}`]));
  hideSuggestion(s: VaultSuggestion, ev: Event) {
    ev.stopPropagation();
    const next = { ...this.hiddenSugg(), [`${s.id}:${s.reasonAt}`]: true as const };
    this.hiddenSugg.set(next);
    localStorage.setItem('vault_sugg_hidden', JSON.stringify(next));
  }
  suggestionReason(s: VaultSuggestion) {
    if (s.reason === 'ACK') return 'Needs your acknowledgment';
    const days = Math.floor((Date.now() - new Date(s.reasonAt).getTime()) / 86400000);
    const when = days <= 0 ? 'today' : days === 1 ? 'yesterday' : `${days} days ago`;
    return `${s.updated ? 'Updated' : 'Added'} ${when} for your department`;
  }

  load() {
    this.loading.set(true);
    if (this.view() === 'all') this.vault.suggested().subscribe({ next: (s) => this.suggestions.set(s || []), error: () => this.suggestions.set([]) });
    this.vault.folders().subscribe((f) => this.folders.set(f || []));
    const v = this.view();
    this.vault.documents({ folderId: this.folderId(), view: v === 'recent' || v === 'starred' ? v : null }).subscribe({
      next: (d) => { this.docs.set(d || []); this.loading.set(false); },
      error: () => { this.docs.set([]); this.loading.set(false); },
    });
  }
  adminRows = signal<Map<number, VaultManageRow>>(new Map());

  setLayout(l: 'list' | 'grid') { this.layout.set(l); localStorage.setItem('vault_layout', l); }
  setSearch(v: string) { this.search.set(v); this.page.set(1); this.selectedIndex.set(-1); }
  goPage(p: number | '…') {
    if (typeof p !== 'number') return;
    const clamped = Math.max(1, Math.min(p, this.pages()));
    this.page.set(clamped);
    this.selectedIndex.set(-1);
    this.syncPageQuery(clamped, this.pageSize());
  }

  setPageSize(n: number) {
    this.pageSize.set(n);
    this.page.set(1);
    this.selectedIndex.set(-1);
    this.syncPageQuery(1, n);
  }

  private syncPageQuery(p: number, size: number) {
    this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { page: p > 1 ? p : null, size: size !== 10 ? size : null },
      queryParamsHandling: 'merge',
      replaceUrl: true,
    });
  }

  onDocContextMenu(d: VaultDoc, ev: MouseEvent) {
    this.actions.openContextMenu(ev, {
      adminRow: this.isSuper() ? (this.adminRows().get(d.id) || null) : null,
      doc: d,
      onStar: () => this.toggleStar(d),
      onDownload: d.allowDownload ? () => this.download(d) : undefined,
      onDetails: () => this.inspectDoc(d),
    });
  }

  openFolderMenu(f: VaultFolder, ev: MouseEvent) {
    ev.preventDefault();
    ev.stopPropagation();
    const menuW = 220;
    const menuH = this.isSuper() ? 220 : 100;
    let left: number;
    let top: number;
    if (ev.type === 'contextmenu') {
      left = Math.min(ev.clientX, window.innerWidth - menuW - 12);
      top = Math.min(ev.clientY, window.innerHeight - menuH - 12);
    } else {
      const rect = (ev.currentTarget as HTMLElement).getBoundingClientRect();
      left = Math.max(12, Math.min(rect.right - menuW, window.innerWidth - menuW - 12));
      top = rect.bottom + 6 + menuH > window.innerHeight ? Math.max(12, rect.top - menuH - 6) : rect.bottom + 6;
    }
    this.folderMenu.set({ folder: f, top, left });
  }

  closeFolderMenu() {
    this.folderMenu.set(null);
  }

  toggleAudPopover(r: VaultManageRow, ev: MouseEvent) {
    ev.preventDefault();
    ev.stopPropagation();
    this.folderMenu.set(null);
    if (this.audPopover()?.row.id === r.id) {
      this.audPopover.set(null);
      return;
    }
    const rect = (ev.currentTarget as HTMLElement).getBoundingClientRect();
    const popW = 248;
    const popH = 220;
    const left = Math.max(12, Math.min(rect.left, window.innerWidth - popW - 12));
    const top = rect.bottom + 8 + popH > window.innerHeight ? Math.max(12, rect.top - popH - 8) : rect.bottom + 8;
    this.audPopover.set({ row: r, top, left });
  }

  openAudModalFromPopover(r: VaultManageRow, ev: MouseEvent) {
    ev.stopPropagation();
    this.audPopover.set(null);
    this.actions.showAudience(r, ev);
  }

  toggleDetailsPanel() {
    if (!this.detailsOpen() && !this.inspectedDocId() && !this.inspectedFolderId()) {
      if (this.view() === 'folder' && this.folder()) {
        this.inspectedFolderId.set(this.folder()!.id);
      } else {
        const target = this.shown()[this.selectedIndex()] || this.shown()[0] || null;
        if (target) this.inspectedDocId.set(target.id);
      }
    }
    this.detailsOpen.set(!this.detailsOpen());
  }

  inspectDoc(d: VaultDoc, ev?: Event) {
    ev?.stopPropagation();
    this.folderMenu.set(null);
    this.inspectedFolderId.set(null);
    this.inspectedDocId.set(d.id);
    this.detailsOpen.set(true);
  }

  inspectFolder(f: VaultFolder, ev?: Event) {
    ev?.preventDefault();
    ev?.stopPropagation();
    this.folderMenu.set(null);
    this.inspectedDocId.set(null);
    this.inspectedFolderId.set(f.id);
    this.detailsOpen.set(true);
  }

  @HostListener('document:click')
  onDocClickCloseFolderMenu() {
    if (this.folderMenu()) this.folderMenu.set(null);
    if (this.audPopover()) this.audPopover.set(null);
  }

  @HostListener('document:keydown', ['$event'])
  onListKeydown(ev: KeyboardEvent) {
    if (ev.key === 'Escape') {
      if (this.folderMenu()) { this.folderMenu.set(null); return; }
      if (this.audPopover()) { this.audPopover.set(null); return; }
    }
    if (ev.ctrlKey || ev.metaKey || ev.altKey) return;
    if (this.vault.uploadModal() || this.vault.folderModal()) return;
    if (this.actions?.confirm() || this.actions?.moveModal() || this.actions?.audienceModal() || this.actions?.drawer()) return;
    const target = ev.target as HTMLElement | null;
    if (target && (['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName) || target.isContentEditable)) return;

    const items = this.shown();
    if (!items.length) return;

    if (ev.key === 'ArrowDown') {
      ev.preventDefault();
      const next = this.selectedIndex() < 0 ? 0 : Math.min(items.length - 1, this.selectedIndex() + 1);
      this.selectedIndex.set(next);
      this.scrollKbItem(next);
    } else if (ev.key === 'ArrowUp') {
      ev.preventDefault();
      const next = this.selectedIndex() <= 0 ? 0 : this.selectedIndex() - 1;
      this.selectedIndex.set(next);
      this.scrollKbItem(next);
    } else if (ev.key === 'Enter' && this.selectedIndex() >= 0 && items[this.selectedIndex()]) {
      ev.preventDefault();
      this.open(items[this.selectedIndex()]);
    } else if (ev.key === 'Escape' && this.selectedIndex() >= 0) {
      this.selectedIndex.set(-1);
    }
  }

  private scrollKbItem(idx: number) {
    setTimeout(() => this.el.nativeElement.querySelector(`[data-kb-idx="${idx}"]`)?.scrollIntoView({ block: 'nearest' }));
  }

  open(d: VaultDoc) { this.router.navigate(['/vault/doc', d.id], { state: { returnUrl: this.router.url } }); }
  trackByDoc = (_: number, d: VaultDoc) => `${d.id}:${d.version?.no || 1}`;
  async copyLink(d: VaultDoc, ev?: Event) {
    ev?.stopPropagation();
    const ok = await this.vault.copyDocLink(d.id);
    if (ok) this.toast.success(`Link copied for "${d.title}"`);
    else this.toast.error('Could not copy link');
  }
  download(d: VaultDoc, ev?: Event) {
    ev?.stopPropagation();
    this.busyId.set(d.id);
    this.vault.file(d.id, true).subscribe({
      next: (b) => { this.busyId.set(null); this.vault.saveBlob(b, d.version?.fileName || d.title); },
      error: () => { this.busyId.set(null); this.toast.error('Could not download that document'); },
    });
  }
  toggleStar(d: VaultDoc, ev?: Event) {
    ev?.stopPropagation();
    this.vault.star(d.id, !d.starred).subscribe({
      next: (r) => {
        this.docs.update((xs) => xs.map((x) => (x.id === d.id ? { ...x, starred: r.starred } : x)).filter((x) => this.view() !== 'starred' || x.starred));
      },
      error: () => this.toast.error('Could not update the star'),
    });
  }

  unpin(d: VaultDoc, ev: Event) {
    ev.stopPropagation();
    this.vault.pin(d.id, false).subscribe({
      next: () => {
        this.toast.success(`Unpinned "${d.title}"`);
        this.vault.changed.update((n) => n + 1);
      },
      error: () => this.toast.error('Could not unpin document'),
    });
  }

  // Drag-and-drop onto folder cards / page (Super Admin: internal doc move OR desktop file upload)
  dragOverFolderId = signal<number | null>(null);
  fileDragOver = signal(false);
  private fileDragDepth = 0;

  private isOsFileDrag(ev: DragEvent): boolean {
    if (this.vault.draggingDoc()) return false;
    return Array.from(ev.dataTransfer?.types || []).includes('Files');
  }

  dropTargetFolder = computed<VaultFolder | null>(() => {
    const hoverId = this.dragOverFolderId();
    if (hoverId) return this.folders().find((f) => f.id === hoverId) || null;
    if (this.view() === 'folder' && this.folder()) return this.folder();
    return this.folders().find((f) => f.isActive !== false) || this.folders()[0] || null;
  });

  onPageDragEnter(ev: DragEvent) {
    if (!this.isSuper() || !this.isOsFileDrag(ev)) return;
    ev.preventDefault();
    this.fileDragDepth++;
    if (!this.fileDragOver()) this.fileDragOver.set(true);
  }

  onPageDragOver(ev: DragEvent) {
    if (!this.isSuper() || !this.isOsFileDrag(ev)) return;
    ev.preventDefault();
    if (ev.dataTransfer) ev.dataTransfer.dropEffect = 'copy';
    if (!this.fileDragOver()) this.fileDragOver.set(true);
  }

  onPageDragLeave(ev: DragEvent) {
    if (!this.isSuper() || !this.fileDragOver()) return;
    ev.preventDefault();
    this.fileDragDepth = Math.max(0, this.fileDragDepth - 1);
    if (this.fileDragDepth === 0) {
      this.fileDragOver.set(false);
      this.dragOverFolderId.set(null);
    }
  }

  onPageDrop(ev: DragEvent) {
    if (!this.isSuper()) return;
    const files = Array.from(ev.dataTransfer?.files || []);
    this.fileDragDepth = 0;
    this.fileDragOver.set(false);
    this.dragOverFolderId.set(null);
    if (!files.length || this.vault.draggingDoc()) return;
    ev.preventDefault();
    const target = this.view() === 'folder' && this.folder()
      ? this.folder()
      : (this.folders().find((f) => f.isActive !== false) || this.folders()[0] || null);
    if (!target) {
      this.toast.error('Create a folder first before dropping files');
      return;
    }
    this.vault.enqueueDropUpload(files, { id: target.id, name: target.name });
    if (this.view() === 'folder' && this.folderId() === target.id && this.page() !== 1) {
      this.goPage(1);
    }
  }

  onDocDragStart(d: VaultDoc, ev: DragEvent) {
    if (!this.isSuper()) return;
    this.vault.draggingDoc.set({ id: d.id, title: d.title, folderId: d.folderId });
    if (ev.dataTransfer) {
      ev.dataTransfer.effectAllowed = 'move';
      ev.dataTransfer.setData('text/plain', String(d.id));
    }
  }

  onDocDragEnd() {
    this.vault.draggingDoc.set(null);
    this.dragOverFolderId.set(null);
  }

  onFolderDragOver(f: VaultFolder, ev: DragEvent) {
    if (!this.isSuper()) return;
    const doc = this.vault.draggingDoc();
    if (doc && doc.folderId !== f.id) {
      ev.preventDefault();
      if (ev.dataTransfer) ev.dataTransfer.dropEffect = 'move';
      if (this.dragOverFolderId() !== f.id) this.dragOverFolderId.set(f.id);
      return;
    }
    if (this.isOsFileDrag(ev)) {
      ev.preventDefault();
      ev.stopPropagation();
      if (ev.dataTransfer) ev.dataTransfer.dropEffect = 'copy';
      if (!this.fileDragOver()) this.fileDragOver.set(true);
      if (this.dragOverFolderId() !== f.id) this.dragOverFolderId.set(f.id);
    }
  }

  onFolderDragLeave(f: VaultFolder) {
    if (this.dragOverFolderId() === f.id) this.dragOverFolderId.set(null);
  }

  onFolderDrop(f: VaultFolder, ev: DragEvent) {
    const doc = this.vault.draggingDoc();
    this.dragOverFolderId.set(null);
    this.vault.draggingDoc.set(null);
    if (!this.isSuper()) return;
    if (doc && doc.folderId !== f.id) {
      ev.preventDefault();
      this.vault.moveDocuments([doc.id], f.id).subscribe({
        next: () => {
          this.toast.success(`Moved "${doc.title}" to ${f.name}`);
          this.vault.changed.update((n) => n + 1);
        },
        error: (e) => this.toast.error(e?.error?.message || 'Could not move that document'),
      });
      return;
    }
    const files = Array.from(ev.dataTransfer?.files || []);
    if (files.length) {
      ev.preventDefault();
      ev.stopPropagation();
      this.fileDragDepth = 0;
      this.fileDragOver.set(false);
      this.vault.enqueueDropUpload(files, { id: f.id, name: f.name });
    }
  }
}
