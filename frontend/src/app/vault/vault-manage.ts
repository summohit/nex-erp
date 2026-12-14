import { Component, ViewChild, computed, effect, inject, signal } from '@angular/core';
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
      next: (r) => { this.rows.set(r.rows || []); this.kpi.set(r.kpi); this.loading.set(false); },
      error: (e) => { this.loading.set(false); this.toast.error(e?.error?.message || 'Could not load documents'); },
    });
    this.vault.folders().subscribe((f) => this.folders.set(f || []));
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
