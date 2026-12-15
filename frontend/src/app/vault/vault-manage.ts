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
  statusFilter = signal<string>('');
  manageFolderOptions = computed(() => this.folders().map((f: any) => ({ id: f.id, name: f.name })));
  readonly statusOptions = [
    { id: 'PUBLISHED', name: 'Published' }, { id: 'DRAFT', name: 'Draft' },
    { id: 'UNPUBLISHED', name: 'Unpublished' }, { id: 'EXPIRED', name: 'Expired' },
  ];
  kpiFilter = signal<'' | 'PUBLISHED' | 'REVIEW' | 'EXPIRED'>('');


  filtered = computed(() => {
    const q = this.search().trim().toLowerCase();
    const f = this.folderFilter();
    const s = this.statusFilter();
    const k = this.kpiFilter();
    return this.rows().filter((r) =>
      (!q || `${r.title} ${r.version?.fileName || ''} ${r.audienceLabel}`.toLowerCase().includes(q)) &&
      (!f || r.folderId === f) &&
      (!s || r.status === s) &&
      (!k || (k === 'REVIEW' ? r.reviewDue && r.status !== 'UNPUBLISHED' : r.status === k)));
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
  renameFolder(f: VaultFolder) { this.vault.folderModal.set({ folder: f }); }
  deleteFolder(f: VaultFolder) {
    this.actions.confirm.set({
      title: 'Delete this folder?', ok: 'Delete', danger: true, kind: 'folder',
      text: f.count ? `"${f.name}" still has ${f.count} document(s). Move or delete them first.` : `"${f.name}" is empty and will be deleted.`,
      run: () => this.vault.deleteFolder(f.id).subscribe({ next: () => this.done('Folder deleted'), error: (e) => this.fail(e) }),
    });
  }
  moveFolder(f: VaultFolder, dir: -1 | 1) {
    const list = [...this.folders()];
    const i = list.findIndex((x) => x.id === f.id), j = i + dir;
    if (j < 0 || j >= list.length) return;
    [list[i], list[j]] = [list[j], list[i]];
    this.folders.set(list);
    list.forEach((x, n) => { if (x.sortOrder !== n + 1) this.vault.updateFolder(x.id, { sortOrder: n + 1 }).subscribe(); });
    setTimeout(() => this.vault.changed.update((n) => n + 1), 400);
  }

  private done(msg: string) { this.toast.success(msg); this.vault.changed.update((n) => n + 1); }
  private fail(e: any) { this.toast.error(e?.error?.message || 'Something went wrong'); }
}
