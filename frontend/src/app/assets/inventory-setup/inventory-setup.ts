import { AfterViewInit, Component, ElementRef, ViewChild, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import {
  LucideBox,
  LucideLayers,
  LucidePencil,
  LucidePlus,
  LucideSearch,
  LucideTag,
  LucideTrash2,
  LucideTruck,
  LucideX,
} from '@lucide/angular';
import { PageHeaderComponent } from '../../shared/components/page-header/page-header';
import { SearchableSelectComponent, SearchableSelectOption } from '../../shared/components/searchable-select/searchable-select.component';
import { StorageLocationsComponent } from './storage-locations';
import { AssetService, InventoryItem, InventoryOption, InventoryOptionType } from '../../services/asset.service';

export type SetupKey = 'category' | 'brand' | 'subcategory' | 'vendor';

export interface SetupTabConfig {
  key: SetupKey;
  title: string;
  singular: string;
  description: string;
  placeholder: string;
  icon: SetupKey;
}

export interface SetupEntryRow {
  name: string;
  itemCount: number;
  /** Whether this option is active and shown in inventory dropdowns. */
  isActive: boolean;
  /** Number of subcategories under this category (Categories tab). */
  subcategoryCount?: number;
  /** Category, for a subcategory. */
  parent?: string;
  /** Saved option id; absent when the value only exists on items. */
  id?: number;
}

interface TabFilterSnapshot {
  search: string;
  usage: 'ALL' | 'USED' | 'UNUSED';
  status: 'ALL' | 'ACTIVE' | 'INACTIVE';
  category: string;
  subcatPresence: 'ALL' | 'WITH' | 'WITHOUT';
  sort: 'AZ' | 'ZA' | 'MOST' | 'SUBCATS';
}

const TYPE_OF: Record<SetupKey, InventoryOptionType> = { category: 'CATEGORY', subcategory: 'SUBCATEGORY', brand: 'BRAND', vendor: 'VENDOR' };

const STORAGE_KEY = 'mira_inventory_setup_custom_v1';

@Component({
  selector: 'app-inventory-setup',
  standalone: true,
  imports: [
    StorageLocationsComponent,
    PageHeaderComponent,
    SearchableSelectComponent,
    CommonModule,
    FormsModule,
    LucideBox,
    LucideTag,
    LucideLayers,
    LucideTruck,
    LucidePlus,
    LucideSearch,
    LucidePencil,
    LucideTrash2,
    LucideX,
  ],
  templateUrl: './inventory-setup.html',
  styleUrls: ['./inventory-setup.css'],
})
export class InventorySetupComponent implements AfterViewInit {
  private assets = inject(AssetService);
  private router = inject(Router);

  @ViewChild('entryDialog') private entryDialogRef?: ElementRef<HTMLDialogElement>;
  @ViewChild('entryNameInput') private entryNameInputRef?: ElementRef<HTMLInputElement>;
  @ViewChild('storageLocationsComp') private storageLocationsComp?: StorageLocationsComponent;

  readonly loading = signal(true);
  readonly items = signal<InventoryItem[]>([]);
  readonly activeTab = signal<SetupKey>('category');
  readonly searchQuery = signal('');
  // Per-tab filters (21 Nov 2026)
  readonly usageFilter = signal<'ALL' | 'USED' | 'UNUSED'>('ALL');
  readonly statusFilter = signal<'ALL' | 'ACTIVE' | 'INACTIVE'>('ALL');
  readonly subcatPresenceFilter = signal<'ALL' | 'WITH' | 'WITHOUT'>('ALL');
  readonly sortBy = signal<'AZ' | 'ZA' | 'MOST' | 'SUBCATS'>('AZ');
  readonly categoryFilter = signal('');
  readonly togglingKey = signal<string | null>(null);

  private readonly savedTabFilters: Record<SetupKey, TabFilterSnapshot> = {
    category: { search: '', usage: 'ALL', status: 'ALL', category: '', subcatPresence: 'ALL', sort: 'AZ' },
    subcategory: { search: '', usage: 'ALL', status: 'ALL', category: '', subcatPresence: 'ALL', sort: 'AZ' },
    brand: { search: '', usage: 'ALL', status: 'ALL', category: '', subcatPresence: 'ALL', sort: 'AZ' },
    vendor: { search: '', usage: 'ALL', status: 'ALL', category: '', subcatPresence: 'ALL', sort: 'AZ' },
  };

  readonly statusSelectOptions = computed<SearchableSelectOption[]>(() => {
    const rows = this.entries()[this.activeTab()] || [];
    const activeCount = rows.filter((r) => r.isActive).length;
    const inactiveCount = rows.length - activeCount;
    return [
      { id: 'ALL', name: `All statuses (${rows.length})` },
      { id: 'ACTIVE', name: `Active (${activeCount})` },
      { id: 'INACTIVE', name: `Inactive (${inactiveCount})` },
    ];
  });

  readonly subcatPresenceOptions: SearchableSelectOption[] = [
    { id: 'ALL', name: 'All categories' },
    { id: 'WITH', name: 'With subcategories' },
    { id: 'WITHOUT', name: 'No subcategories' },
  ];

  readonly activeSortOptions = computed<SearchableSelectOption[]>(() => {
    const base: SearchableSelectOption[] = [
      { id: 'AZ', name: 'Name A–Z' },
      { id: 'ZA', name: 'Name Z–A' },
      { id: 'MOST', name: 'Most used' },
    ];
    if (this.activeTab() === 'category') {
      base.push({ id: 'SUBCATS', name: 'Most subcategories' });
    }
    return base;
  });

  usageCount(kind: 'ALL' | 'USED' | 'UNUSED'): number {
    const rows = this.entries()[this.activeTab()] || [];
    return kind === 'ALL' ? rows.length : rows.filter((r) => (kind === 'USED') === (r.itemCount > 0)).length;
  }
  hasFilters(): boolean {
    return !!this.searchQuery() ||
      this.usageFilter() !== 'ALL' ||
      this.statusFilter() !== 'ALL' ||
      this.subcatPresenceFilter() !== 'ALL' ||
      !!this.categoryFilter() ||
      this.sortBy() !== 'AZ';
  }
  clearFilters(): void {
    this.searchQuery.set('');
    this.usageFilter.set('ALL');
    this.statusFilter.set('ALL');
    this.subcatPresenceFilter.set('ALL');
    this.categoryFilter.set('');
    this.sortBy.set('AZ');
  }

  /** Saved lists from the server (shared by everyone). */
  readonly options = signal<InventoryOption[]>([]);
  /** Category picked for a subcategory in the add/edit window. */
  readonly draftParent = signal('');
  readonly draftActive = signal(true);
  readonly saving = signal(false);
  private editingId: number | null = null;

  /** Every entry per list: saved ones plus values already used on items. */
  readonly entries = computed<Record<SetupKey, SetupEntryRow[]>>(() => {
    const out: Record<SetupKey, SetupEntryRow[]> = { category: [], brand: [], subcategory: [], vendor: [] };
    const seen = new Set<string>();
    const code = (v: string) => String(v || '').toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_|_$/g, '');
    const k = (key: SetupKey, parent: string, name: string) => key === 'category' ? `c|${code(name)}` : `${key}|${code(parent)}|${name.toLowerCase()}`;
    // Item categories are codes (PANTRY_ITEMS); show the saved name when there is one.
    const catName = new Map(this.options().filter(o => o.type === 'CATEGORY').map(o => [code(o.name), o.name]));
    const pretty = (v: string) => catName.get(code(v)) || (/^[A-Z0-9_]+$/.test(v) ? v.toLowerCase().split('_').map(w => (w[0] || '').toUpperCase() + w.slice(1)).join(' ') : v);
    const counts = this.itemCountsByKey();
    const push = (key: SetupKey, name: string, parent = '', id?: number, isActive = true) => {
      name = String(name || '').trim(); parent = String(parent || '').trim();
      if (!name || seen.has(k(key, parent, name))) return;
      seen.add(k(key, parent, name));
      const countKey = (key === 'subcategory' ? `${code(parent)}|${name}` : key === 'category' ? code(name) : name).toLowerCase();
      out[key].push({
        name,
        parent: key === 'subcategory' ? parent : undefined,
        id,
        isActive,
        itemCount: counts[key].get(countKey) || 0,
      });
    };
    const keyOf = Object.fromEntries(Object.entries(TYPE_OF).map(([a, b]) => [b, a])) as Record<InventoryOptionType, SetupKey>;
    for (const o of this.options()) if (keyOf[o.type]) push(keyOf[o.type], o.name, o.parent, o.id, o.isActive !== false);
    for (const item of this.items()) {
      push('category', pretty(item.category || ''));
      push('brand', item.brand || '');
      push('vendor', item.supplier || '');
      push('subcategory', this.extractSubcategory(item), pretty(item.category || ''));
    }
    const subCounts = new Map<string, number>();
    for (const sub of out.subcategory) {
      const parentCode = code(sub.parent || '');
      if (parentCode) subCounts.set(parentCode, (subCounts.get(parentCode) || 0) + 1);
    }
    for (const cat of out.category) {
      cat.subcategoryCount = subCounts.get(code(cat.name)) || 0;
    }
    const cmp = (a: SetupEntryRow, b: SetupEntryRow) => (a.parent || '').localeCompare(b.parent || '', undefined, { sensitivity: 'base' }) || a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
    for (const key of Object.keys(out) as SetupKey[]) out[key].sort(cmp);
    return out;
  });

  /** Category names for the subcategory picker. */
  readonly categoryNames = computed(() => this.entries().category.map((c) => c.name));
  readonly categorySelectOptions = computed<SearchableSelectOption[]>(() =>
    this.categoryNames().map((c) => ({ id: c, name: c })),
  );
  readonly sortSelectOptions: SearchableSelectOption[] = [
    { id: 'AZ', name: 'Name A–Z' },
    { id: 'ZA', name: 'Name Z–A' },
    { id: 'MOST', name: 'Most used' },
  ];

  // Modal state
  readonly modalMode = signal<'add' | 'edit'>('add');
  readonly editingOriginal = signal<string | null>(null);
  readonly draft = signal('');
  readonly formError = signal('');

  readonly tabs: SetupTabConfig[] = [
    {
      key: 'category',
      title: 'Categories',
      singular: 'Category',
      description: 'Organize inventory by its primary classification.',
      placeholder: 'e.g. Electronics, Pantry, Furniture',
      icon: 'category',
    },
    {
      key: 'subcategory',
      title: 'Subcategories',
      singular: 'Subcategory',
      description: 'Add more detail under your inventory categories.',
      placeholder: 'e.g. Laptops, Routers, Stationery',
      icon: 'subcategory',
    },
    {
      key: 'brand',
      title: 'Brands',
      singular: 'Brand',
      description: 'Keep product brands consistent across inventory.',
      placeholder: 'e.g. Apple, Dell, Cisco, Local',
      icon: 'brand',
    },
    {
      key: 'vendor',
      title: 'Vendors',
      singular: 'Vendor',
      description: 'Maintain the suppliers you purchase inventory from.',
      placeholder: 'e.g. Local Market, Amazon Business',
      icon: 'vendor',
    },
  ];

  readonly activeTabConfig = computed<SetupTabConfig>(() => {
    const key = this.activeTab();
    return this.tabs.find((t) => t.key === key) || this.tabs[0];
  });

  readonly activeRows = computed<SetupEntryRow[]>(() => {
    const key = this.activeTab();
    const q = this.searchQuery().trim().toLowerCase();
    const usage = this.usageFilter();
    const status = this.statusFilter();
    const subPres = this.subcatPresenceFilter();
    const cat = this.categoryFilter().toLowerCase();
    const sort = this.sortBy();

    const rows = (this.entries()[key] || []).filter((r) =>
      (!q || r.name.toLowerCase().includes(q) || (r.parent || '').toLowerCase().includes(q)) &&
      (usage === 'ALL' || (usage === 'USED') === (r.itemCount > 0)) &&
      (status === 'ALL' || (status === 'ACTIVE') === r.isActive) &&
      (key !== 'category' || subPres === 'ALL' || (subPres === 'WITH') === ((r.subcategoryCount || 0) > 0)) &&
      (key !== 'subcategory' || !cat || (r.parent || '').toLowerCase() === cat),
    );

    if (sort === 'ZA') return [...rows].reverse();
    if (sort === 'MOST') return [...rows].sort((a, b) => b.itemCount - a.itemCount || a.name.localeCompare(b.name));
    if (sort === 'SUBCATS') return [...rows].sort((a, b) => (b.subcategoryCount || 0) - (a.subcategoryCount || 0) || a.name.localeCompare(b.name));
    return rows;
  });

  readonly itemCountsByKey = computed<Record<SetupKey, Map<string, number>>>(() => {
    const maps: Record<SetupKey, Map<string, number>> = {
      category: new Map(),
      brand: new Map(),
      subcategory: new Map(),
      vendor: new Map(),
    };

    const bump = (map: Map<string, number>, raw: string | null | undefined) => {
      const val = String(raw || '').trim().toLowerCase();
      if (!val) return;
      map.set(val, (map.get(val) || 0) + 1);
    };

    for (const item of this.items()) {
      bump(maps.category, String(item.category || '').toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_|_$/g, ''));
      bump(maps.brand, item.brand);
      bump(maps.vendor, item.supplier);
      const sub = this.extractSubcategory(item);
      if (sub) bump(maps.subcategory, `${String(item.category || '').toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_|_$/g, '')}|${sub}`);
    }
    return maps;
  });

  constructor() {
    this.assets.getInventoryItems().subscribe({
      next: (items) => this.items.set(items || []),
      complete: () => this.loading.set(false),
      error: () => this.loading.set(false),
    });
    this.loadOptions(true);
  }

  private loadOptions(migrate = false): void {
    this.assets.getInventoryOptions().subscribe({
      next: (opts) => {
        this.options.set(opts || []);
        if (migrate) this.migrateBrowserList();
      },
    });
  }

  /** Lists saved in this browser before the shared list existed: send them up once. */
  private migrateBrowserList(): void {
    let saved: any = null;
    try { saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null'); } catch { saved = null; }
    if (!saved) return;
    const jobs: { type: InventoryOptionType; name: string }[] = [];
    for (const key of ['category', 'brand', 'vendor'] as SetupKey[]) {
      for (const name of (Array.isArray(saved[key]) ? saved[key] : [])) jobs.push({ type: TYPE_OF[key], name: String(name) });
    }
    // Old subcategories had no category; they are not moved (pick a category when re-adding).
    let left = jobs.length;
    const done = () => { if (--left <= 0) { try { localStorage.removeItem(STORAGE_KEY); } catch {} this.loadOptions(); } };
    if (!left) { try { localStorage.removeItem(STORAGE_KEY); } catch {} return; }
    for (const j of jobs) this.assets.createInventoryOption(j).subscribe({ next: done, error: done });
  }

  ngAfterViewInit(): void {
    const dialog = this.entryDialogRef?.nativeElement;
    if (!dialog) return;

    // Fallback light-dismiss for browsers without native <dialog closedby="any">
    if (!('closedBy' in HTMLDialogElement.prototype)) {
      const outside = (e: PointerEvent) => {
        const r = dialog.getBoundingClientRect();
        return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
      };
      let pressedOutside = false;
      dialog.addEventListener('pointerdown', (e) => {
        pressedOutside = outside(e);
      });
      dialog.addEventListener('pointerup', (e) => {
        if (pressedOutside && outside(e)) {
          this.closeModal();
        }
      });
    }
  }

  private extractSubcategory(item: InventoryItem): string {
    try {
      return String(JSON.parse(item.notes || '{}')?.purchase?.subcategory || '').trim();
    } catch {
      return '';
    }
  }

  private persistCurrentTabFilters(): void {
    const key = this.activeTab();
    this.savedTabFilters[key] = {
      search: this.searchQuery(),
      usage: this.usageFilter(),
      status: this.statusFilter(),
      category: this.categoryFilter(),
      subcatPresence: this.subcatPresenceFilter(),
      sort: this.sortBy(),
    };
  }

  private restoreTabFilters(key: SetupKey): void {
    const snap = this.savedTabFilters[key];
    this.searchQuery.set(snap.search);
    this.usageFilter.set(snap.usage);
    this.statusFilter.set(snap.status);
    this.categoryFilter.set(snap.category);
    this.subcatPresenceFilter.set(snap.subcatPresence);
    this.sortBy.set(snap.sort);
  }

  /** #9: Storage locations view (separate from the four list tabs). */
  readonly showStorage = signal(false);
  readonly storageCount = computed(() =>
    this.options().filter(o => o.type === 'OFFICE' || o.type === 'AREA' || o.type === 'RACK' || o.type === 'BIN').length
  );
  reloadOptions(): void { this.loadOptions(); }
  openStorageAddModal(): void { this.storageLocationsComp?.openAddModal(); }

  selectTab(key: SetupKey): void {
    this.showStorage.set(false);
    if (this.activeTab() === key) return;
    this.persistCurrentTabFilters();
    this.activeTab.set(key);
    this.restoreTabFilters(key);
  }

  viewSubcategories(categoryName: string): void {
    this.persistCurrentTabFilters();
    this.activeTab.set('subcategory');
    this.savedTabFilters.subcategory = {
      ...this.savedTabFilters.subcategory,
      search: '',
      category: categoryName,
    };
    this.restoreTabFilters('subcategory');
  }

  rowKey(row: SetupEntryRow): string {
    return `${this.activeTab()}|${row.parent || ''}|${row.name}`;
  }

  toggleActive(row: SetupEntryRow): void {
    const rk = this.rowKey(row);
    if (this.togglingKey() === rk) return;
    const nextActive = !row.isActive;
    this.togglingKey.set(rk);

    const req = row.id
      ? this.assets.updateInventoryOption(row.id, { isActive: nextActive })
      : this.assets.createInventoryOption({
          type: TYPE_OF[this.activeTab()],
          name: row.name,
          parent: row.parent || '',
          isActive: nextActive,
        });

    req.subscribe({
      next: () => {
        this.togglingKey.set(null);
        this.loadOptions();
      },
      error: () => {
        this.togglingKey.set(null);
      },
    });
  }

  countFor(key: SetupKey): number {
    return (this.entries()[key] || []).length;
  }

  openAddModal(): void {
    this.modalMode.set('add');
    this.editingOriginal.set(null);
    this.editingId = null;
    this.draftParent.set(this.activeTab() === 'subcategory' ? this.categoryFilter() : '');
    this.draftActive.set(true);
    this.draft.set('');
    this.formError.set('');
    this.showDialog();
  }

  openEditModal(row: SetupEntryRow): void {
    const name = row.name;
    this.modalMode.set('edit');
    this.editingOriginal.set(name);
    this.editingId = row.id ?? null;
    this.draftParent.set(row.parent || '');
    this.draftActive.set(row.isActive);
    this.draft.set(name);
    this.formError.set('');
    this.showDialog();
  }

  private showDialog(): void {
    const dialog = this.entryDialogRef?.nativeElement;
    if (dialog && !dialog.open) {
      dialog.showModal();
    }
    setTimeout(() => {
      this.entryNameInputRef?.nativeElement.focus();
      if (this.modalMode() === 'edit') {
        this.entryNameInputRef?.nativeElement.select();
      }
    });
  }

  closeModal(): void {
    const dialog = this.entryDialogRef?.nativeElement;
    if (dialog?.open) {
      dialog.close();
      dialog.returnValue = '';
    }
    this.formError.set('');
    this.draft.set('');
    this.editingOriginal.set(null);
  }

  onDialogClose(): void {
    const dialog = this.entryDialogRef?.nativeElement;
    if (dialog) {
      dialog.returnValue = '';
    }
    this.formError.set('');
  }

  saveEntry(): void {
    const key = this.activeTab();
    const value = this.draft().trim();
    const parent = key === 'subcategory' ? this.draftParent().trim() : '';
    const cfg = this.activeTabConfig();
    if (!value) { this.formError.set(`Please enter a ${cfg.singular.toLowerCase()} name.`); return; }
    if (key === 'subcategory' && !parent) { this.formError.set('Choose the category this subcategory belongs to.'); return; }
    const original = this.editingOriginal();
    const duplicate = (this.entries()[key] || []).some((r) =>
      r.name.toLowerCase() === value.toLowerCase() && (r.parent || '').toLowerCase() === parent.toLowerCase() &&
      !(original && r.name.toLowerCase() === original.toLowerCase() && r.id === (this.editingId ?? undefined)));
    if (duplicate) { this.formError.set(`"${value}" already exists${parent ? ' under ' + parent : ''}.`); return; }
    const isActive = this.draftActive();
    this.saving.set(true);
    const req = this.modalMode() === 'edit' && this.editingId
      ? this.assets.updateInventoryOption(this.editingId, { name: value, parent, isActive })
      : this.assets.createInventoryOption({ type: TYPE_OF[key], name: value, parent, isActive });
    req.subscribe({
      next: () => { this.saving.set(false); this.loadOptions(); this.closeModal(); },
      error: (e) => { this.saving.set(false); this.formError.set(e?.error?.message || 'Could not save.'); },
    });
  }

  deleteEntry(row: SetupEntryRow): void {
    const cfg = this.activeTabConfig();
    if (!row.id) {
      alert(`"${row.name}" comes from ${row.itemCount} inventory item(s), so it stays in the list while those items use it.`);
      return;
    }
    const extra = this.activeTab() === 'category' ? ' Its subcategories are removed too.' : '';
    const msg = row.itemCount > 0
      ? `"${row.name}" is used by ${row.itemCount} inventory item(s). Remove it from ${cfg.title}?${extra}`
      : `Remove "${row.name}" from ${cfg.title}?${extra}`;
    if (!confirm(msg)) return;
    this.assets.deleteInventoryOption(row.id).subscribe({ next: () => this.loadOptions() });
  }

  back(): void {
    this.router.navigateByUrl('/assets/inventory');
  }
}
