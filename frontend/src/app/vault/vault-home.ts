import { Component, computed, effect, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { HotToastService } from '@ngneat/hot-toast';
import { combineLatest } from 'rxjs';
import {
  LucideFolder, LucideChevronRight, LucideSearch, LucideEye, LucideDownload, LucideStar, LucideList, LucideLayoutGrid,
  LucideChevronLeft, LucideFolderOpen, LucideUpload, LucideFolderPlus, LucideEllipsisVertical,
} from '@lucide/angular';
import { AuthService } from '../services/auth.service';
import { SearchableSelectComponent } from '../shared/components/searchable-select/searchable-select.component';
import { DatePresetFilterComponent, DatePreset, DateRange } from '../shared/components/date-preset-filter/date-preset-filter';
import { VaultService, VaultManageRow, VaultDoc, VaultFolder, FOLDER_COLORS } from '../services/vault.service';
import { VaultFileIconComponent } from './vault-file-icon';
import { VaultDocActionsComponent } from './vault-doc-actions';

/** Document Vault home, a folder, Recent and Starred — one page, four views. */
@Component({
  selector: 'app-vault-home',
  standalone: true,
  imports: [
    CommonModule, FormsModule, RouterLink, VaultFileIconComponent,
    LucideFolder, LucideChevronRight, LucideSearch, LucideEye, LucideDownload, LucideStar, LucideList, LucideLayoutGrid,
    LucideChevronLeft, LucideFolderOpen, LucideUpload, LucideFolderPlus,
    SearchableSelectComponent, DatePresetFilterComponent, VaultDocActionsComponent, LucideEllipsisVertical,
  ],
  templateUrl: './vault-home.html',
  styleUrls: ['./vault.css'],
})
export class VaultHomeComponent {
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private toast = inject(HotToastService);
  vault = inject(VaultService);
  private auth = inject(AuthService);
  /** Super Admins add files and folders (14 Dec 2026: buttons on empty folders and next to the breadcrumb). */
  isSuper = computed(() => ['SUPERADMIN', 'SUPER_ADMIN'].includes(String(this.auth.currentUser()?.role || '').toUpperCase()));
  colors = FOLDER_COLORS;

  view = signal<'all' | 'recent' | 'starred' | 'folder'>('all');
  canAdd = computed(() => this.isSuper() && (this.view() === 'all' || this.view() === 'folder'));
  openUpload() { this.vault.uploadModal.set({ mode: 'new', folderId: this.folderId() ?? undefined }); }
  openNewFolder() { this.vault.folderModal.set({}); }
  folderId = signal<number | null>(null);
  folders = signal<VaultFolder[]>([]);
  docs = signal<VaultDoc[]>([]);
  loading = signal(true);
  search = signal('');
  folderFilter = signal<number | null>(null);
  /** Date filter (14 Dec 2026): the shared Any time / Today / … / Custom range dropdown, on the last update date. */
  datePreset = signal<DatePreset>('ALL');
  dateRange = signal<DateRange>(null);
  onlyNew = computed(() => this.dateRange() !== null);
  folderOptions = computed(() => this.folders().map((f) => ({ id: f.id, name: f.name })));
  readonly pageSizeOptions = [10, 25, 50].map((n) => ({ id: n, name: String(n) }));
  clearDate() { this.datePreset.set('ALL'); this.dateRange.set(null); }
  layout = signal<'list' | 'grid'>((localStorage.getItem('vault_layout') as any) || 'list');
  page = signal(1);
  pageSize = signal(10);
  busyId = signal<number | null>(null);

  folder = computed(() => this.folders().find((f) => f.id === this.folderId()) || null);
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
    return this.docs().filter((d) =>
      (!q || `${d.title} ${d.description || ''} ${d.version?.fileName || ''}`.toLowerCase().includes(q)) &&
      (!f || d.folderId === f) &&
      (!this.dateRange() || this.inRange(d.updatedAt)));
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

  constructor() {
    combineLatest([this.route.data, this.route.paramMap, this.route.queryParamMap]).subscribe(([data, params, qp]) => {
      const id = params.get('id');
      this.view.set(id ? 'folder' : (data['view'] || 'all'));
      this.folderId.set(id ? Number(id) : null);
      this.folderFilter.set(null);
      this.search.set(qp.get('q') || '');
      this.page.set(1);
      this.load();
    });
    effect(() => { if (this.vault.changed()) this.load(); });
  }

  load() {
    this.loading.set(true);
    this.vault.folders().subscribe((f) => this.folders.set(f || []));
    const v = this.view();
    this.vault.documents({ folderId: this.folderId(), view: v === 'recent' || v === 'starred' ? v : null }).subscribe({
      next: (d) => { this.docs.set(d || []); this.loading.set(false); },
      error: () => { this.docs.set([]); this.loading.set(false); },
    });
    // Super Admins get the document menu here too (14 Dec 2026): it needs the full admin row.
    if (this.isSuper()) {
      this.vault.manage().subscribe({ next: (r) => this.adminRows.set(new Map((r.rows || []).map((x) => [x.id, x]))), error: () => {} });
    }
  }
  adminRows = signal<Map<number, VaultManageRow>>(new Map());

  setLayout(l: 'list' | 'grid') { this.layout.set(l); localStorage.setItem('vault_layout', l); }
  setSearch(v: string) { this.search.set(v); this.page.set(1); }
  goPage(p: number | '…') { if (typeof p === 'number') this.page.set(p); }

  open(d: VaultDoc) { this.router.navigate(['/vault/doc', d.id]); }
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
}
