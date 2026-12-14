import { Component, HostListener, computed, effect, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { HotToastService } from '@ngneat/hot-toast';
import {
  LucideFileText, LucideCircleCheck, LucideCalendarClock, LucideCircleAlert, LucideSearch, LucideFolder, LucideEllipsisVertical,
  LucideEye, LucidePencil, LucideUpload, LucideHistory, LucideUsers, LucideEyeOff, LucideSend, LucideTrash2, LucidePlus,
  LucideChevronRight, LucideFolderOpen, LucideFolderPlus, LucideLock, LucideDownload,
} from '@lucide/angular';
import { SearchableSelectComponent } from '../shared/components/searchable-select/searchable-select.component';
import { VaultService, VaultManageRow, VaultFolder, FOLDER_COLORS, fileSize } from '../services/vault.service';
import { VaultFileIconComponent } from './vault-file-icon';

/** Manage Documents (Super Admin) — mockup 3. */
@Component({
  selector: 'app-vault-manage',
  standalone: true,
  imports: [SearchableSelectComponent, 
    CommonModule, FormsModule, RouterLink, VaultFileIconComponent,
    LucideFileText, LucideCircleCheck, LucideCalendarClock, LucideCircleAlert, LucideSearch, LucideFolder, LucideEllipsisVertical,
    LucideEye, LucidePencil, LucideUpload, LucideHistory, LucideUsers, LucideEyeOff, LucideSend, LucideTrash2, LucidePlus,
    LucideChevronRight, LucideFolderOpen, LucideFolderPlus, LucideLock, LucideDownload,
  ],
  templateUrl: './vault-manage.html',
  styleUrls: ['./vault.css'],
})
export class VaultManageComponent {
  private router = inject(Router);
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

  menuFor = signal<number | null>(null);
  menuPos = signal<{ top: number; left: number }>({ top: 0, left: 0 });
  drawer = signal<null | { kind: 'versions' | 'log'; row: VaultManageRow; items: any[]; loading: boolean }>(null);
  confirm = signal<null | { title: string; text: string; danger?: boolean; ok: string; run: () => void }>(null);
  busyDownload = signal<number | null>(null);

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
      next: (r) => { this.rows.set(r.rows || []); this.kpi.set(r.kpi); this.loading.set(false); },
      error: (e) => { this.loading.set(false); this.toast.error(e?.error?.message || 'Could not load documents'); },
    });
    this.vault.folders().subscribe((f) => this.folders.set(f || []));
  }

  setKpi(k: '' | 'PUBLISHED' | 'REVIEW' | 'EXPIRED') { this.kpiFilter.set(this.kpiFilter() === k ? '' : k); this.statusFilter.set(''); }

  statusLabel(s: string) {
    return ({ DRAFT: 'Draft', PUBLISHED: 'Published', UNPUBLISHED: 'Unpublished', EXPIRED: 'Expired' } as any)[s] || s;
  }

  // Row menu (fixed position so it isn't clipped by the table)
  openMenu(r: VaultManageRow, ev: MouseEvent) {
    ev.stopPropagation();
    if (this.menuFor() === r.id) { this.menuFor.set(null); return; }
    const b = (ev.currentTarget as HTMLElement).getBoundingClientRect();
    const h = 330;
    const top = b.bottom + h > window.innerHeight ? Math.max(8, b.top - h) : b.bottom + 4;
    this.menuPos.set({ top, left: Math.max(8, b.right - 230) });
    this.menuFor.set(r.id);
  }
  @HostListener('document:click') closeMenu() { this.menuFor.set(null); }
  menuRow = computed(() => this.rows().find((r) => r.id === this.menuFor()) || null);

  newDoc() { this.vault.uploadModal.set({ mode: 'new', folderId: this.folderFilter() || undefined }); }
  view(r: VaultManageRow) { this.menuFor.set(null); this.router.navigate(['/vault/doc', r.id]); }
  edit(r: VaultManageRow) { this.menuFor.set(null); this.vault.uploadModal.set({ mode: 'edit', doc: r }); }
  newVersion(r: VaultManageRow) { this.menuFor.set(null); this.vault.uploadModal.set({ mode: 'version', doc: r }); }

  download(r: VaultManageRow, versionId?: number, name?: string) {
    this.busyDownload.set(versionId || r.id);
    this.vault.file(r.id, true, versionId).subscribe({
      next: (b) => { this.busyDownload.set(null); this.vault.saveBlob(b, name || r.version?.fileName || r.title); },
      error: () => { this.busyDownload.set(null); this.toast.error('Could not download the file'); },
    });
  }

  showVersions(r: VaultManageRow) {
    this.menuFor.set(null);
    this.drawer.set({ kind: 'versions', row: r, items: [], loading: true });
    this.vault.versions(r.id).subscribe({
      next: (v) => this.drawer.update((d) => (d ? { ...d, items: v, loading: false } : d)),
      error: () => this.drawer.update((d) => (d ? { ...d, loading: false } : d)),
    });
  }
  showLog(r: VaultManageRow) {
    this.menuFor.set(null);
    this.drawer.set({ kind: 'log', row: r, items: [], loading: true });
    this.vault.log(r.id).subscribe({
      next: (v) => this.drawer.update((d) => (d ? { ...d, items: v, loading: false } : d)),
      error: () => this.drawer.update((d) => (d ? { ...d, loading: false } : d)),
    });
  }
  uniqueReaders(items: any[]) { return new Set(items.map((i) => i.code || i.name)).size; }

  publish(r: VaultManageRow) {
    this.menuFor.set(null);
    this.confirm.set({
      title: 'Publish this document?', ok: 'Publish',
      text: `"${r.title}" will be visible to ${r.audienceCount} ${r.audienceCount === 1 ? 'person' : 'people'} (${r.audienceLabel}), and they will get a notification.`,
      run: () => this.vault.publish(r.id).subscribe({ next: () => this.done('Published'), error: (e) => this.fail(e) }),
    });
  }
  unpublish(r: VaultManageRow) {
    this.menuFor.set(null);
    this.confirm.set({
      title: 'Unpublish this document?', ok: 'Unpublish',
      text: `"${r.title}" will be hidden from everyone until you publish it again. Nothing is deleted.`,
      run: () => this.vault.unpublish(r.id).subscribe({ next: () => this.done('Unpublished'), error: (e) => this.fail(e) }),
    });
  }
  remove(r: VaultManageRow) {
    this.menuFor.set(null);
    this.confirm.set({
      title: 'Delete this document?', ok: 'Delete', danger: true,
      text: `"${r.title}" and all its versions will be deleted. This cannot be undone. (If you only want to hide it, use Unpublish.)`,
      run: () => this.vault.remove(r.id).subscribe({ next: () => this.done('Deleted'), error: (e) => this.fail(e) }),
    });
  }
  runConfirm() { const c = this.confirm(); this.confirm.set(null); c?.run(); }

  // Folders tab
  newFolder() { this.vault.folderModal.set({}); }
  renameFolder(f: VaultFolder) { this.vault.folderModal.set({ folder: f }); }
  deleteFolder(f: VaultFolder) {
    this.confirm.set({
      title: 'Delete this folder?', ok: 'Delete', danger: true,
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
