import { Component, ViewChild, computed, effect, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { HotToastService } from '@ngneat/hot-toast';
import { forkJoin, of } from 'rxjs';
import { catchError, map } from 'rxjs/operators';
import {
  LucideFileText, LucideCircleCheck, LucideCalendarClock, LucideCircleAlert, LucideSearch, LucideFolder, LucideEllipsisVertical,
  LucideEye, LucidePencil, LucideUpload, LucideHistory, LucideUsers, LucideEyeOff, LucideSend, LucideTrash2, LucidePlus,
  LucideChevronRight, LucideFolderOpen, LucideFolderPlus, LucideLock, LucideDownload,
} from '@lucide/angular';
import { SearchableSelectComponent } from '../shared/components/searchable-select/searchable-select.component';
import { VaultService, VaultManageRow, VaultFolder, FOLDER_COLORS, fileSize } from '../services/vault.service';
import { VaultFileIconComponent } from './vault-file-icon';
import { VaultDocActionsComponent } from './vault-doc-actions';

/** Manage Documents (Super Admin) — mockup 3. */
@Component({
  selector: 'app-vault-manage',
  standalone: true,
  imports: [SearchableSelectComponent, 
    CommonModule, FormsModule, RouterLink, VaultFileIconComponent, VaultDocActionsComponent,
    LucideFileText, LucideCircleCheck, LucideCalendarClock, LucideCircleAlert, LucideSearch, LucideFolder, LucideEllipsisVertical,
    LucideEye, LucidePencil, LucideUpload, LucideHistory, LucideUsers, LucideEyeOff, LucideSend, LucideTrash2, LucidePlus,
    LucideChevronRight, LucideFolderOpen, LucideFolderPlus, LucideLock, LucideDownload,
  ],
  templateUrl: './vault-manage.html',
  styleUrls: ['./vault.css'],
})
export class VaultManageComponent {
  private router = inject(Router);
  @ViewChild('actions') actions!: VaultDocActionsComponent;
  private toast = inject(HotToastService);
  vault = inject(VaultService);
  colors = FOLDER_COLORS;
  fileSize = fileSize;

  tab = signal<'docs' | 'folders'>('docs');
  rows = signal<VaultManageRow[]>([]);
  kpi = signal({ total: 0, published: 0, reviewDue: 0, expired: 0, draft: 0 });
  folders = signal<VaultFolder[]>([]);
  loading = signal(true);

  search = signal('');
  folderFilter = signal<number | null>(null);
  typeFilter = signal<string | null>(null);
  statusFilter = signal<string>('');
  manageFolderOptions = computed(() => this.folderRows().map(({ f }) => ({ id: f.id, name: (f.path || [{ name: f.name }]).map((p: any) => p.name).join(' › ') })));
  /** Folders tab (16 Dec 2026): tree order, each folder then its sub-folders. */
  folderRows = computed(() => {
    const all = this.folders();
    const ids = new Set(all.map((f) => f.id));
    const out: { f: VaultFolder; level: number }[] = [];
    const add = (f: VaultFolder, level: number) => { if (out.length < 500) { out.push({ f, level }); all.filter((c) => c.parentId === f.id).forEach((c) => add(c, level + 1)); } };
    all.filter((f) => !f.parentId || !ids.has(f.parentId)).forEach((f) => add(f, 0));
    return out;
  });
  isFirstSibling(f: VaultFolder) { return this.siblings(f)[0]?.id === f.id; }
  isLastSibling(f: VaultFolder) { const s = this.siblings(f); return s[s.length - 1]?.id === f.id; }
  private siblings(f: VaultFolder) { return this.folders().filter((x) => (x.parentId || null) === (f.parentId || null)); }
  newSubFolder(f: VaultFolder) { this.vault.folderModal.set({ parentId: f.id }); }
  whoCanSee(f: VaultFolder) { this.vault.folderMembersFor.set(f); }
  readonly fileTypeOptions = [
    { id: 'pdf', name: 'PDF' },
    { id: 'excel', name: 'Excel / Sheets' },
    { id: 'word', name: 'Word / Docs' },
    { id: 'ppt', name: 'PowerPoint / Slides' },
    { id: 'image', name: 'Images' },
    { id: 'file', name: 'Other files' },
  ];
  readonly statusOptions = [
    { id: 'PUBLISHED', name: 'Published' }, { id: 'DRAFT', name: 'Draft' },
    { id: 'UNPUBLISHED', name: 'Unpublished' }, { id: 'EXPIRED', name: 'Expired' },
  ];
  kpiFilter = signal<'' | 'PUBLISHED' | 'REVIEW' | 'EXPIRED'>('');
  sortBy = signal<'title' | 'folder' | 'status' | 'opens' | 'updatedAt'>('updatedAt');
  sortDir = signal<'asc' | 'desc'>('desc');
  hasFilters = computed(() => !!(this.search() || this.folderFilter() !== null || this.typeFilter() !== null || this.statusFilter() || this.kpiFilter()));

  clearAllFilters() {
    this.search.set('');
    this.folderFilter.set(null);
    this.typeFilter.set(null);
    this.statusFilter.set('');
    this.kpiFilter.set('');
  }

  toggleSort(col: 'title' | 'folder' | 'status' | 'opens' | 'updatedAt') {
    if (this.sortBy() === col) {
      this.sortDir.set(this.sortDir() === 'asc' ? 'desc' : 'asc');
    } else {
      this.sortBy.set(col);
      this.sortDir.set(col === 'title' || col === 'folder' || col === 'status' ? 'asc' : 'desc');
    }
  }

  filtered = computed(() => {
    const q = this.search().trim().toLowerCase();
    const f = this.folderFilter();
    const t = this.typeFilter();
    const s = this.statusFilter();
    const k = this.kpiFilter();
    const col = this.sortBy();
    const dir = this.sortDir() === 'asc' ? 1 : -1;
    return this.rows()
      .filter((r) =>
        (!q || `${r.title} ${r.version?.fileName || ''} ${r.audienceLabel}`.toLowerCase().includes(q)) &&
        (!f || r.folderId === f) &&
        (!t || r.fileType === t) &&
        (!s || r.status === s) &&
        (!k || (k === 'REVIEW' ? r.reviewDue && r.status !== 'UNPUBLISHED' : r.status === k)))
      .sort((a, b) => {
        let cmp = 0;
        if (col === 'title') cmp = a.title.localeCompare(b.title, undefined, { sensitivity: 'base' });
        else if (col === 'folder') cmp = (a.folder?.name || '').localeCompare(b.folder?.name || '', undefined, { sensitivity: 'base' });
        else if (col === 'status') cmp = a.status.localeCompare(b.status);
        else if (col === 'opens') cmp = (a.opens || 0) - (b.opens || 0);
        else cmp = new Date(a.updatedAt).getTime() - new Date(b.updatedAt).getTime();
        return cmp * dir;
      });
  });

  constructor() {
    effect(() => { this.vault.changed(); this.load(); });
  }

  load() {
    this.vault.manage().subscribe({
      next: (r) => { this.rows.set(r.rows || []); this.kpi.set(r.kpi); this.loading.set(false); this.pruneSelection(); },
      error: (e) => { this.loading.set(false); this.toast.error(e?.error?.message || 'Could not load documents'); },
    });
    this.vault.folders().subscribe((f) => this.folders.set(f || []));
  }

  // ── 15 Dec 2026: tick several documents → Publish / Unpublish / Delete together ──
  selected = signal<Set<number>>(new Set());
  bulkBusy = signal(false);
  selectedRows = computed(() => this.rows().filter((r) => this.selected().has(r.id)));
  allShownSelected = computed(() => { const f = this.filtered(); return f.length > 0 && f.every((r) => this.selected().has(r.id)); });
  someShownSelected = computed(() => !this.allShownSelected() && this.filtered().some((r) => this.selected().has(r.id)));
  toPublish = computed(() => this.selectedRows().filter((r) => r.status !== 'PUBLISHED'));
  toUnpublish = computed(() => this.selectedRows().filter((r) => r.status === 'PUBLISHED'));
  isSelected(r: VaultManageRow) { return this.selected().has(r.id); }
  toggleRow(r: VaultManageRow) {
    const s = new Set(this.selected());
    s.has(r.id) ? s.delete(r.id) : s.add(r.id);
    this.selected.set(s);
  }
  toggleAllShown() {
    const s = new Set(this.selected());
    if (this.allShownSelected()) this.filtered().forEach((r) => s.delete(r.id));
    else this.filtered().forEach((r) => s.add(r.id));
    this.selected.set(s);
  }
  clearSelection() { this.selected.set(new Set()); }
  private pruneSelection() {
    const ids = new Set(this.rows().map((r) => r.id));
    this.selected.set(new Set([...this.selected()].filter((id) => ids.has(id))));
  }
  private plural(n: number) { return `${n} document${n === 1 ? '' : 's'}`; }
  bulkPublish() {
    const list = this.toPublish();
    if (!list.length) return;
    const people = list.reduce((a, r) => a + (r.audienceCount || 0), 0);
    this.actions.confirm.set({
      title: `Publish ${this.plural(list.length)}?`, ok: 'Publish', kind: 'publish',
      text: `${list.map((r) => `"${r.title}"`).join(', ')} will be visible to their audiences (${people} people in total), and they will get a notification.`,
      lead: `They will be visible to their audiences (${people} ${people === 1 ? 'person' : 'people'} in total), and they will get a notification.`,
      items: list.map((r) => r.title),
      run: () => this.runBulk(list, (id) => this.vault.publish(id), 'Published'),
    });
  }
  bulkUnpublish() {
    const list = this.toUnpublish();
    if (!list.length) return;
    this.actions.confirm.set({
      title: `Unpublish ${this.plural(list.length)}?`, ok: 'Unpublish', kind: 'unpublish',
      text: `${list.map((r) => `"${r.title}"`).join(', ')} will be hidden from everyone until published again. Nothing is deleted.`,
      lead: 'They will be hidden from everyone until published again.',
      items: list.map((r) => r.title), tip: 'Nothing is deleted — versions and history are kept.',
      run: () => this.runBulk(list, (id) => this.vault.unpublish(id), 'Unpublished'),
    });
  }
  bulkMove() {
    const list = this.selectedRows();
    if (!list.length) return;
    this.actions.openMove(list, () => this.clearSelection());
  }
  bulkDownloadZip() {
    const list = this.selectedRows();
    if (!list.length || this.bulkBusy()) return;
    this.bulkBusy.set(true);
    this.vault.downloadZip(list.map((r) => r.id)).subscribe({
      next: (blob) => {
        this.bulkBusy.set(false);
        const dateStr = new Date().toISOString().slice(0, 10);
        this.vault.saveBlob(blob, `vault-documents-${dateStr}.zip`);
        this.toast.success(`Downloaded ${this.plural(list.length)} as ZIP`);
      },
      error: () => {
        this.bulkBusy.set(false);
        this.toast.error('Could not download selected documents as ZIP');
      },
    });
  }
  bulkDelete() {
    const list = this.selectedRows();
    if (!list.length) return;
    this.actions.confirm.set({
      title: `Delete ${this.plural(list.length)}?`, ok: `Delete ${list.length}`, danger: true, kind: 'delete',
      text: `${list.map((r) => `"${r.title}"`).join(', ')} and all their versions will be deleted. This cannot be undone. (To only hide them, use Unpublish.)`,
      lead: `These ${list.length === 1 ? 'document' : list.length + ' documents'} and all their versions will be permanently deleted.`,
      items: list.map((r) => r.title), warn: 'This cannot be undone.', tip: 'To only hide them, use Unpublish instead.',
      run: () => this.runBulk(list, (id) => this.vault.remove(id), 'Deleted'),
    });
  }
  private runBulk(list: VaultManageRow[], call: (id: number) => any, verb: string) {
    this.bulkBusy.set(true);
    forkJoin(list.map((r) => call(r.id).pipe(map(() => null), catchError((e: any) => of(`${r.title}: ${e?.error?.message || 'failed'}`)))))
      .subscribe((res: any) => {
        const failed = (res as (string | null)[]).filter(Boolean) as string[];
        const ok = list.length - failed.length;
        this.bulkBusy.set(false);
        if (ok) this.toast.success(`${verb} ${this.plural(ok)}`);
        if (failed.length) this.toast.error(`${failed.length} could not be ${verb.toLowerCase()}: ${failed.join('; ')}`, { duration: 8000 });
        this.clearSelection();
        this.vault.changed.update((n) => n + 1);
      });
  }

  setKpi(k: '' | 'PUBLISHED' | 'REVIEW' | 'EXPIRED') { this.kpiFilter.set(this.kpiFilter() === k ? '' : k); this.statusFilter.set(''); }

  statusLabel(s: string) {
    return ({ DRAFT: 'Draft', PUBLISHED: 'Published', UNPUBLISHED: 'Unpublished', EXPIRED: 'Expired' } as any)[s] || s;
  }

  newDoc() { this.vault.uploadModal.set({ mode: 'new', folderId: this.folderFilter() || undefined }); }
  // Folders tab
  newFolder() { this.vault.folderModal.set({}); }
  editFolder(f: VaultFolder) { this.vault.folderModal.set({ folder: f }); }
  toggleFolderActive(f: VaultFolder) {
    const next = f.isActive === false;
    this.vault.updateFolder(f.id, { isActive: next }).subscribe({
      next: () => this.done(next ? `"${f.name}" is now active` : `"${f.name}" is now inactive — hidden from users`),
      error: (e) => this.fail(e),
    });
  }
  deleteFolder(f: VaultFolder) {
    this.actions.confirm.set({
      title: 'Delete this folder?', ok: 'Delete', danger: true, kind: 'folder',
      text: f.subfolderCount ? `"${f.name}" has ${f.subfolderCount} sub-folder(s). Move or delete them first.` : f.count ? `"${f.name}" still has ${f.count} document(s). Move or delete them first.` : `"${f.name}" is empty and will be deleted.`,
      run: () => this.vault.deleteFolder(f.id).subscribe({ next: () => this.done('Folder deleted'), error: (e) => this.fail(e) }),
    });
  }
  /** Up / down among the folders at the same level. */
  moveFolder(f: VaultFolder, dir: -1 | 1) {
    const sib = this.siblings(f);
    const i = sib.findIndex((x) => x.id === f.id), j = i + dir;
    if (j < 0 || j >= sib.length) return;
    const a = sib[i], b = sib[j];
    const all = [...this.folders()];
    const ia = all.findIndex((x) => x.id === a.id), ib = all.findIndex((x) => x.id === b.id);
    [all[ia], all[ib]] = [all[ib], all[ia]];
    this.folders.set(all);
    all.forEach((x, n) => { if (x.sortOrder !== n + 1) this.vault.updateFolder(x.id, { sortOrder: n + 1 }).subscribe(); });
    setTimeout(() => this.vault.changed.update((n) => n + 1), 400);
  }

  private done(msg: string) { this.toast.success(msg); this.vault.changed.update((n) => n + 1); }
  private fail(e: any) { this.toast.error(e?.error?.message || 'Something went wrong'); }
}
