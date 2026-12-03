import { StorageLocationsComponent } from './inventory-setup/storage-locations';
import { environment } from '../../environments/environment';
import { HttpClient } from '@angular/common/http';
import { InventoryOptionDialogComponent } from './inventory-option-dialog/inventory-option-dialog';
import { DatePresetFilterComponent, DatePreset, DateRange, inDateRange } from '../shared/components/date-preset-filter/date-preset-filter';
import { PageHeaderComponent } from '../shared/components/page-header/page-header';
import { Component, OnInit, inject, signal, computed , ViewChild} from '@angular/core';
import { CommonModule, DatePipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { AgGridModule } from 'ag-grid-angular';
import { ColDef } from 'ag-grid-community';
import { MatMenuModule } from '@angular/material/menu';
import { AssetService, Asset, AssetAssignment, HardwareRequest, InventoryItem, InventoryTransaction } from '../services/asset.service';
import { EmployeeService, Employee } from '../services/employee.service';
import { UploadService } from '../services/upload.service';
import { AuthService } from '../services/auth.service';
import { PermissionsService } from '../services/permissions.service';
import { HotToastService } from '@ngneat/hot-toast';
import {
  LucideLaptop,
  LucidePlus,
  LucideSearch,
  LucideFilter,
  LucideUserCheck,
  LucideCheckCircle,
  LucideMoreHorizontal,
  LucideX,
  LucideClock,
  LucideUploadCloud,
  LucideImage,
  LucidePackage,
  LucideLayers,
  LucideDownload,
  LucideRotateCcw,
  LucideAlertTriangle,
  LucideArchive,
  LucideIndianRupee,
  LucideSettings,
  LucideArrowRight,
  LucideChevronDown
} from '@lucide/angular';

import { AssetActionCellRendererComponent } from '../shared/components/asset-action-cell-renderer.component';
import { SearchableSelectComponent, SearchableSelectOption } from '../shared/components/searchable-select/searchable-select.component';
import { SkeletonComponent } from '../shared/components/skeleton/skeleton.component';
import { RoleService } from '../services/role.service';
import { DialogService } from '../shared/services/dialog.service';

const ADD_NEW_CATEGORY_ID = '__ADD_NEW_CATEGORY__';

interface AssetFormErrors {
  name?: string;
  quantity?: string;
  cost?: string;
}

function getCategoryClass(cat: string): string {
  const c = (cat || '').toLowerCase();
  if (['laptop', 'desktop', 'monitor', 'printer', 'software', 'mobile', 'peripheral'].includes(c)) {
    return `cat-${c}`;
  }
  if (['furniture', 'pantry', 'stationery', 'housekeeping'].includes(c)) {
    return `cat-${c}`;
  }
  return 'cat-default';
}

function getStatusClass(status: string): string {
  const s = (status || '').toLowerCase().replace('_', '-');
  return `status-${s}`;
}

function getConditionClass(cond: string): string {
  const c = (cond || '').toLowerCase().replace('_', '-');
  return `cond-${c}`;
}

function getUrgencyClass(urgency: string): string {
  const u = (urgency || '').toLowerCase();
  return `urgency-${u}`;
}

const CONSUMABLE_CATEGORIES = ['PANTRY', 'STATIONERY', 'HOUSEKEEPING'];
const IT_CATEGORIES = ['LAPTOP', 'DESKTOP', 'MONITOR', 'PRINTER', 'PERIPHERAL', 'MOBILE'];

@Component({
  selector: 'app-assets',
  standalone: true,
  imports: [
    StorageLocationsComponent,
    PageHeaderComponent,
    InventoryOptionDialogComponent,
    DatePresetFilterComponent,
    CommonModule,
    FormsModule,
    AgGridModule,
    MatMenuModule,
    LucideLaptop,
    LucidePlus,
    LucideSearch,
    LucideFilter,
    LucideUserCheck,
    LucideCheckCircle,
    LucideX,
    LucideClock,
    LucideUploadCloud,
    LucideImage,
    LucidePackage,
    LucideLayers,
    LucideDownload,
    LucideRotateCcw,
    LucideAlertTriangle,
    LucideArchive,
    LucideIndianRupee,
    LucideMoreHorizontal,
    LucideSettings,
    LucideArrowRight,
    LucideChevronDown,
    SearchableSelectComponent,
    SkeletonComponent
  ],
  providers: [DatePipe],
  templateUrl: './assets.html',
  styleUrls: ['./assets.css']
})
export class AssetsComponent implements OnInit {
  private assetService = inject(AssetService);
  private http = inject(HttpClient);
  private roles = inject(RoleService);
  private employeeService = inject(EmployeeService);
  private uploadService = inject(UploadService);
  private authService = inject(AuthService);
  private permissionsService = inject(PermissionsService);
  private dialog = inject(DialogService);
  private toast = inject(HotToastService);
  private route = inject(ActivatedRoute);
  private router = inject(Router);

  // State Signals
  activeTab = signal<'inventory' | 'assignments' | 'requests'>('inventory');

  // Tab-level permissions (only relevant for non-admin roles)
  canViewInventory = signal(true);
  canViewAssignments = signal(true);
  canViewRequests = signal(true);
  assets = signal<Asset[]>([]);
  assignments = signal<AssetAssignment[]>([]);
  requests = signal<HardwareRequest[]>([]);
  employees = signal<Employee[]>([]);

  // Product/Batch Inventory state
  inventoryItems = signal<InventoryItem[]>([]);
  inventoryPurchases = signal<InventoryTransaction[]>([]);
  inventoryPage = signal<'STOCK' | 'ADDITIONS' | 'AMC'>('STOCK');

  /** #14: items whose issued qty this month is over their monthly limit. */
  overLimitItems = computed(() => this.inventoryItems().filter(i => i.overMonthlyLimit));

  /** Assign form: true when this assignment pushes the month over the limit. */
  get invAssignOverLimit(): boolean {
    const item = this.selectedItem();
    if (!item?.monthlyLimit) return false;
    return (item.monthIssued || 0) + this.invAssignUnits > item.monthlyLimit;
  }

  /** #7 (23 Nov 2026): every item under AMC, soonest renewal first. */
  amcFilter = signal<'ALL' | 'DUE' | 'EXPIRED' | 'ACTIVE'>('ALL');
  amcRows = computed(() => this.inventoryItems()
    .map(item => ({ item, amc: this.inventoryAmc(item), days: this.amcDaysLeft(item) }))
    .filter(r => r.amc.amcEnabled)
    .sort((a, b) => (a.days ?? 99999) - (b.days ?? 99999)));
  amcDueCount = computed(() => this.amcRows().filter(r => r.days !== null && r.days >= 0 && r.days <= 30).length);
  amcExpiredCount = computed(() => this.amcRows().filter(r => r.days !== null && r.days < 0).length);
  filteredAmcRows = computed(() => {
    const f = this.amcFilter();
    return this.amcRows().filter(r =>
      f === 'ALL' ? true :
      f === 'DUE' ? r.days !== null && r.days >= 0 && r.days <= 30 :
      f === 'EXPIRED' ? r.days !== null && r.days < 0 :
      r.days === null || r.days > 30);
  });
  amcStatus(days: number | null): { label: string; cls: string } {
    if (days === null) return { label: 'No end date', cls: 'amc-ok' };
    if (days < 0) return { label: `Expired ${-days}d ago`, cls: 'amc-expired' };
    if (days === 0) return { label: 'Ends today', cls: 'amc-due' };
    if (days <= 30) return { label: `Renew in ${days}d`, cls: 'amc-due' };
    return { label: 'Active', cls: 'amc-ok' };
  }
  openAmcPage(filter: 'ALL' | 'DUE' | 'EXPIRED' | 'ACTIVE' = 'ALL') {
    this.inventoryPage.set('AMC');
    this.amcFilter.set(filter);
  }
  inventoryAssignments = signal<any[]>([]);
  inventoryLoading = signal<boolean>(false);
  requestsLoading = signal<boolean>(false);
  assignmentsLoading = signal<boolean>(false);
  requestActionLoading = signal<boolean>(false);

  readonly maxUploadFiles = 5;
  readonly maxUploadFileSizeMb = 20;
  readonly maxUploadFileSizeBytes = this.maxUploadFileSizeMb * 1024 * 1024;

  // Category configuration (category-aware fields)
  readonly categories: { value: string; label: string }[] = [
    { value: 'PANTRY', label: 'Pantry Items' },
    { value: 'STATIONERY', label: 'Stationery' },
    { value: 'HOUSEKEEPING', label: 'Housekeeping' },
    { value: 'FURNITURE', label: 'Furniture' },
    { value: 'LAPTOP', label: 'Laptop' },
    { value: 'DESKTOP', label: 'Desktop' },
    { value: 'MONITOR', label: 'Monitor' },
    { value: 'PRINTER', label: 'Printer' },
    { value: 'PERIPHERAL', label: 'Keyboard / Mouse' },
    { value: 'MOBILE', label: 'Mobile / Tablet' },
    { value: 'OTHER', label: 'Other' }
  ];
  customInventoryCategories = signal<{ value: string; label: string }[]>([]);
  inventoryCategories = computed(() => {
    const usedCategories = this.inventoryItems()
      .map(item => String(item.category || '').trim().toUpperCase())
      .filter(Boolean)
      .map(value => ({ value, label: this.categoryLabel(value) }));
    // Names from Inventory Setup win over names guessed from the code ("ID_ACCESS" → "ID & Access").
    const all = [...this.customInventoryCategories(), ...this.categories, ...usedCategories];
    return all.filter((category, index) => all.findIndex(item => item.value === category.value) === index);
  });
  isAddingInventoryCategory = signal(false);
  newInventoryCategoryName = signal('');
  customInventorySubcategories = signal<Record<string, string[]>>({});
  isAddingInventorySubcategory = signal(false);
  newInventorySubcategoryName = signal('');
  customInventoryBrands = signal<string[]>([]);
  customInventoryVendors = signal<string[]>([]);
  inventoryBrands = computed(() => this.uniqueInventoryValues([
    ...this.inventoryItems().map(item => item.brand || ''),
    ...this.customInventoryBrands()
  ]));
  /** #6 inline filter bar options. */
  inventoryBrandFilterOptions = computed(() => this.inventoryBrands().map(name => ({ id: name, name })));
  inventoryVendorFilterOptions = computed(() => this.inventoryVendors().map(name => ({ id: name, name })));
  readonly inventoryItemTypeFilterOptions = [{ id: 'CONSUMABLE', name: 'Consumable / Perishable' }, { id: 'ASSET', name: 'Durable Asset' }];
  readonly inventoryStockFilterOptions = [{ id: 'AVAILABLE', name: 'Available' }, { id: 'ASSIGNED', name: 'Assigned out' }, { id: 'LOW_STOCK', name: 'Low stock' }, { id: 'OUT_OF_STOCK', name: 'Out of stock' }];
  readonly inventoryExpiryFilterOptions = [{ id: 'NO_EXPIRY', name: 'No expiry' }, { id: 'EXPIRING', name: 'Expiring soon' }, { id: 'EXPIRED', name: 'Expired' }];
  inventoryVendors = computed(() => this.uniqueInventoryValues([
    ...this.inventoryItems().map(item => item.supplier || ''),
    ...this.customInventoryVendors()
  ]));
  isAddingInventoryBrand = signal(false);
  isAddingInventoryVendor = signal(false);
  isAddingInventoryOffice = signal(false);
  newInventoryBrandName = signal('');
  newInventoryVendorName = signal('');
  newInventoryOfficeName = signal('');
  customInventoryOffices = signal<string[]>([]);
  /** Every option incl. inactive — the storage modal needs the full tree. */
  allInventoryOptions = signal<any[]>([]);

  /** Storage modal saved an office tree: refresh lists and pick that office. */
  onStorageModalSaved(office: string) {
    this.loadInventoryOptions();
    if (office && this.invItemForm.office !== office) this.setStorageLevel(0, office);
  }

  /** Offices switched off in Inventory Setup → Storage Locations. */
  inactiveStorageOffices = signal<string[]>([]);
  inventoryOffices = computed(() => {
    const off = new Set(this.inactiveStorageOffices().map(n => n.toLowerCase()));
    // Only offices set up in Inventory Setup → Storage Locations; the office
    // already saved on the item being edited stays visible so it isn't lost.
    return this.uniqueInventoryValues([
      ...this.inventoryOptionsRaw().filter(o => o.type === 'OFFICE').map(o => o.name),
      ...this.customInventoryOffices(),
    ]).filter(n => !off.has(n.toLowerCase()));
  });

  /** #9: children of a storage path from Inventory Setup, plus the value already on the item. */
  storageChildOptions(level: 'AREA' | 'RACK' | 'BIN'): SearchableSelectOption[] {
    const f = this.invItemForm;
    const path = level === 'AREA' ? [f.office] : level === 'RACK' ? [f.office, f.storageAddress1] : [f.office, f.storageAddress1, f.storageAddress2];
    if (path.some(p => !String(p || '').trim())) return [];
    const parent = path.map(p => String(p).trim()).join(' › ');
    const names = this.inventoryOptionsRaw().filter(o => o.type === level && o.parent === parent).map(o => o.name);
    const current = level === 'AREA' ? f.storageAddress1 : level === 'RACK' ? f.storageAddress2 : f.storageAddress3;
    if (current && !names.includes(current)) names.push(current);
    return names.sort((a, b) => a.localeCompare(b, undefined, { numeric: true })).map(n => ({ id: n, name: n }));
  }

  /** Raw purchase JSON stored in an item's notes. */
  private purchaseRaw(item: InventoryItem): any {
    const m = String(item.notes || '').match(/\[\[inventory-purchase:(.*?)\]\]\s*$/s);
    if (!m) return null;
    try { return JSON.parse(m[1]); } catch { return null; }
  }

  /**
   * Remembered storage (24 Nov 2026): the newest item marked "Always keep this
   * item here" with the same name, else the same category + sub category.
   */
  get rememberedStorageSource(): InventoryItem | null {
    const f = this.invItemForm;
    if (f.id != null) return null;
    const kept = this.inventoryItems()
      .filter(i => i.location && this.purchaseRaw(i)?.keepLocation === true)
      .sort((a, b) => b.id - a.id);
    const name = String(f.name || '').trim().toLowerCase();
    if (name) {
      const byName = kept.find(i => String(i.name || '').trim().toLowerCase() === name);
      if (byName) return byName;
    }
    const sub = String(f.subcategory || '').trim().toLowerCase();
    if (f.category && sub) {
      return kept.find(i => i.category === f.category && String(this.purchaseRaw(i)?.subcategory || '').trim().toLowerCase() === sub) || null;
    }
    return null;
  }

  /** Where the auto-filled location came from, for the hint under Storage. */
  storageFilledFrom: InventoryItem | null = null;

  /** Fill Office → Bin from the remembered item, unless the user already chose a place. */
  applyRememberedStorage() {
    const f = this.invItemForm;
    if (f.id != null) return;
    const manual = (f.office || f.storageAddress1) && !this.storageFilledFrom;
    if (manual) return;
    const src = this.rememberedStorageSource;
    if (!src) {
      if (this.storageFilledFrom) { this.setStorageLevel(0, null); this.storageFilledFrom = null; }
      return;
    }
    if (this.storageFilledFrom?.id === src.id) return;
    const loc = this.parseStorageLocation(src.location);
    // Same place as the saved item, level by level (each dropdown keeps a saved
    // value visible even when it is not in Storage Locations).
    this.setStorageLevel(0, loc.office || null);
    if (loc.address1) this.setStorageLevel(1, loc.address1);
    if (loc.address1 && loc.address2) this.setStorageLevel(2, loc.address2);
    if (loc.address1 && loc.address2 && loc.address3) this.setStorageLevel(3, loc.address3);
    f.keepLocation = true;
    this.storageFilledFrom = src;
  }

  /** The user picked a place by hand: stop auto-filling over it. */
  onStorageEdited(level: 0 | 1 | 2 | 3, value: string | null) {
    this.setStorageLevel(level, value);
    this.storageFilledFrom = null;
  }

  /** Changing a level clears the levels below it. */
  setStorageLevel(level: 0 | 1 | 2 | 3, value: string | null) {
    const f = this.invItemForm;
    const v = value || '';
    if (level === 0) { if (f.office !== v) { f.storageAddress1 = ''; f.storageAddress2 = ''; f.storageAddress3 = ''; } f.office = v; }
    if (level === 1) { if (f.storageAddress1 !== v) { f.storageAddress2 = ''; f.storageAddress3 = ''; } f.storageAddress1 = v; }
    if (level === 2) { if (f.storageAddress2 !== v) f.storageAddress3 = ''; f.storageAddress2 = v; }
    if (level === 3) f.storageAddress3 = v;
  }
  readonly unitOptions = ['units', 'pcs', 'packets', 'boxes', 'bottles', 'pairs', 'sets', 'kg', 'litres'];

  // User Auth Role
  currentUser = signal<any>(null);
  // ── 3 Dec 2026: per-person Assets actions, given by the Super Admin ──
  myAssetActions = signal<string[]>([]);
  /** Shows the management screens: Super Admin, or anyone given at least one action. */
  isAdmin = computed(() => this.currentUser()?.role === 'SUPERADMIN' || this.myAssetActions().length > 0);
  can(a: string): boolean { return this.currentUser()?.role === 'SUPERADMIN' || this.myAssetActions().includes(a); }
  private need(a: string): boolean {
    if (this.can(a)) return true;
    const what: any = { ADD: 'add', EDIT: 'edit', ASSIGN: 'assign', RETURN: 'take back', STOCK: 'change stock', DELETE: 'delete' };
    this.toast.error(a === 'DELETE' ? 'Only the Super Admin can delete in Assets.' : `You don't have permission to ${what[a]} in Assets. Ask the Super Admin.`);
    return false;
  }
  // Super Admin: who may do what
  accessOpen = signal(false);
  accessSaving = signal(false);
  accessPeople = signal<{ employeeId: number; name: string; code?: string; avatarUrl?: string; actions: string[] }[]>([]);
  accessPick: number | null = null;
  readonly accessActions = [
    { key: 'ADD', label: 'Add', tip: 'Add items, devices and categories' },
    { key: 'EDIT', label: 'Edit', tip: 'Change item, device and assignment details' },
    { key: 'ASSIGN', label: 'Assign', tip: 'Give items or devices to people' },
    { key: 'RETURN', label: 'Return', tip: 'Take items back, mark returned or damaged' },
    { key: 'STOCK', label: 'Stock', tip: 'Purchases, adjust, consume, expire, import' },
  ];
  accessEmployeeOptions = computed<SearchableSelectOption[]>(() => {
    const taken = new Set(this.accessPeople().map((p) => p.employeeId));
    return this.employees()
      .filter((e: any) => !taken.has(e.id))
      .map((e: any) => {
        const name = `${e.firstName} ${e.lastName || ''}`.trim();
        const sub = [e.designation?.name || e.designation, e.department?.name || e.department]
          .filter((v: any) => v && typeof v === 'string')
          .join(' · ');
        return {
          id: e.id,
          name,
          tag: e.employeeCode || undefined,
          subtitle: sub || undefined,
          avatarUrl: e.avatarUrl || undefined,
          avatarText: !e.avatarUrl ? name.split(/\s+/).filter(Boolean).slice(0, 2).map((w: string) => w[0]).join('').toUpperCase() : undefined,
        };
      });
  });
  accessInitials(name?: string) {
    return (name || '?').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase();
  }
  openAccess() {
    this.accessOpen.set(true);
    this.http.get<any>(`${environment.apiUrl}/assets/access`).subscribe({ next: (r) => this.accessPeople.set(r?.people || []), error: () => this.toast.error('Could not load Assets access') });
  }
  addAccessPerson(id: any) {
    const e: any = this.employees().find((x: any) => x.id === Number(id));
    if (!e) return;
    this.accessPeople.update((l) => [...l, { employeeId: e.id, name: `${e.firstName} ${e.lastName || ''}`.trim(), code: e.employeeCode, avatarUrl: e.avatarUrl, actions: ['ADD', 'EDIT', 'ASSIGN', 'RETURN', 'STOCK'] }]);
    this.accessPick = e.id;
    setTimeout(() => { this.accessPick = null; });
  }
  toggleAccess(id: number, a: string) {
    this.accessPeople.update((l) => l.map((p) => p.employeeId !== id ? p : { ...p, actions: p.actions.includes(a) ? p.actions.filter((x) => x !== a) : [...p.actions, a] }));
  }
  removeAccessPerson(id: number) { this.accessPeople.update((l) => l.filter((p) => p.employeeId !== id)); }
  saveAccess() {
    this.accessSaving.set(true);
    this.http.put<any>(`${environment.apiUrl}/assets/access`, { people: this.accessPeople().map((p) => ({ employeeId: p.employeeId, actions: p.actions })) }).subscribe({
      next: (r) => { this.accessSaving.set(false); this.accessPeople.set(r?.people || []); this.toast.success('Assets access saved'); this.accessOpen.set(false); },
      error: (e) => { this.accessSaving.set(false); this.toast.error(e?.error?.message || 'Could not save'); },
    });
  }
  loadMyAssetAccess() {
    this.http.get<{ actions: string[] }>(`${environment.apiUrl}/assets/access/me`).subscribe({ next: (r) => this.myAssetActions.set(r?.actions || []), error: () => this.myAssetActions.set([]) });
  }
  isSuperAdmin = computed(() => this.roles.isSuperAdmin());

  // Legacy KPI Metrics (requests tab)
  pendingRequestsCount = computed(() => this.requests().filter(r => r.status === 'PENDING').length);
  highPriorityRequestsCount = computed(() => this.requests().filter(r => r.status === 'PENDING' && r.urgency === 'HIGH').length);
  fulfilledRequestsCount = computed(() => this.requests().filter(r => r.status === 'FULFILLED').length);

  // Inventory KPI Metrics
  invTotalItems = computed(() => this.inventoryItems().length);
  invTotalUnits = computed(() => this.inventoryItems().reduce((s, i) => s + (i.quantity || 0), 0));
  invAvailableUnits = computed(() => this.inventoryItems().reduce((s, i) => s + (i.available || 0), 0));
  invAssignedUnits = computed(() => this.inventoryItems().reduce((s, i) => s + (i.netAssigned || 0), 0));
  invLowStockCount = computed(() => this.inventoryItems().filter(i => i.lowStock).length);
  invExpiringCount = computed(() => this.inventoryItems().filter(i => i.expiringSoon && i.statusLabel !== 'Expired').length);
  invExpiredCount = computed(() => this.inventoryItems().filter(i => i.statusLabel === 'Expired').length);
  invTotalValue = computed(() => this.inventoryItems().reduce((s, i) => s + (i.totalValue || 0), 0));
  inventoryKpiFilter = signal<'ALL' | 'AVAILABLE' | 'ASSIGNED' | 'LOW_STOCK' | 'EXPIRING' | 'EXPIRED' | 'VALUE'>('ALL');
  isInventoryFilterOpen = signal(false);
  inventoryFilters = signal({
    dateRange: 'ALL', category: '', subcategory: '', brand: '', supplier: '', itemType: '', stock: 'ALL', expiry: 'ALL'
  });
  inventorySubcategoryFilterOptions = computed<SearchableSelectOption[]>(() => {
    const selectedCategory = this.inventoryFilters().category || '';
    return this.subcategoriesForCategory(selectedCategory).map(name => ({ id: name, name }));
  });
  filteredInventoryItems = computed(() => {
    let items = this.inventoryItems();
    switch (this.inventoryKpiFilter()) {
      case 'AVAILABLE': items = items.filter(item => item.available > 0); break;
      case 'ASSIGNED': items = items.filter(item => item.netAssigned > 0); break;
      case 'LOW_STOCK': items = items.filter(item => item.lowStock); break;
      case 'EXPIRING': items = items.filter(item => item.expiringSoon && item.statusLabel !== 'Expired'); break;
      case 'EXPIRED': items = items.filter(item => item.statusLabel === 'Expired'); break;
      case 'VALUE': items = items.filter(item => item.totalValue > 0); break;
    }
    const filters = this.inventoryFilters();
    return items.filter(item => this.matchesInventoryFilters(item, filters));
  });

  setInventoryKpiFilter(filter: 'ALL' | 'AVAILABLE' | 'ASSIGNED' | 'LOW_STOCK' | 'EXPIRING' | 'EXPIRED' | 'VALUE') {
    this.inventoryKpiFilter.set(this.inventoryKpiFilter() === filter ? 'ALL' : filter);
  }

  updateInventoryFilter(field: string, value: string) {
    this.inventoryFilters.update(filters => {
      const next = { ...filters, [field]: value || '' };
      if (field === 'category') {
        const validSubs = this.subcategoriesForCategory(next.category);
        if (next.subcategory && !validSubs.includes(next.subcategory)) {
          next.subcategory = '';
        }
      }
      return next;
    });
  }

  clearInventoryFilters() {
    this.inventoryDatePreset.set('ALL'); this.inventoryDateRange.set(null);
    this.restockDatePreset.set('ALL'); this.restockDateRange.set(null);
    this.inventoryFilters.set({ dateRange: 'ALL', category: '', subcategory: '', brand: '', supplier: '', itemType: '', stock: 'ALL', expiry: 'ALL' });
    this.inventoryKpiFilter.set('ALL');
    this.searchQuery.set('');
  }

  get activeInventoryFilterCount(): number {
    const filters = this.inventoryFilters();
    return Object.values(filters).filter(value => value && value !== 'ALL').length + (this.inventoryKpiFilter() === 'ALL' ? 0 : 1);
  }

  private matchesInventoryFilters(item: InventoryItem, filters: { dateRange: string; category: string; subcategory: string; brand: string; supplier: string; itemType: string; stock: string; expiry: string }): boolean {
    if (filters.category && item.category !== filters.category) return false;
    if (filters.subcategory && (this.inventoryPurchase(item).subcategory || '') !== filters.subcategory) return false;
    if (filters.brand && item.brand !== filters.brand) return false;
    if (filters.supplier && item.supplier !== filters.supplier) return false;
    if (filters.itemType && item.itemType !== filters.itemType) return false;
    if (filters.stock === 'AVAILABLE' && item.available <= 0) return false;
    if (filters.stock === 'ASSIGNED' && item.netAssigned <= 0) return false;
    if (filters.stock === 'LOW_STOCK' && !item.lowStock) return false;
    if (filters.stock === 'OUT_OF_STOCK' && item.available > 0) return false;
    if (filters.expiry === 'NO_EXPIRY' && item.expiryDate) return false;
    if (filters.expiry === 'EXPIRING' && (!item.expiringSoon || item.statusLabel === 'Expired')) return false;
    if (filters.expiry === 'EXPIRED' && item.statusLabel !== 'Expired') return false;
    if (!this.matchesInventoryDateRange(item.purchaseDate, filters.dateRange)) return false;
    if (this.inventoryDateRange() && !inDateRange(item.purchaseDate, this.inventoryDateRange())) return false;
    // Newly stocked (24 Nov 2026): the item's latest restock falls in the range.
    if (this.restockDateRange()) {
      const last = this.lastRestockDate().get(item.id);
      if (!last || !inDateRange(last, this.restockDateRange())) return false;
    }
    return true;
  }

  private matchesInventoryDateRange(dateValue: string | undefined, range: string): boolean {
    if (range === 'ALL') return true;
    if (!dateValue) return false;
    const date = new Date(dateValue); date.setHours(0, 0, 0, 0);
    const now = new Date(); now.setHours(0, 0, 0, 0);
    if (range === 'TODAY') return date.getTime() === now.getTime();
    if (range === 'THIS_WEEK') { const start = new Date(now); start.setDate(now.getDate() - ((now.getDay() + 6) % 7)); const end = new Date(start); end.setDate(start.getDate() + 6); return date >= start && date <= end; }
    if (range === 'THIS_MONTH') return date.getMonth() === now.getMonth() && date.getFullYear() === now.getFullYear();
    if (range === 'THIS_YEAR') return date.getFullYear() === now.getFullYear();
    if (range === 'LAST_MONTH') { const last = new Date(now.getFullYear(), now.getMonth() - 1, 1); return date.getMonth() === last.getMonth() && date.getFullYear() === last.getFullYear(); }
    const days = range === 'LAST_7_DAYS' ? 7 : range === 'LAST_60_DAYS' ? 60 : range === 'LAST_90_DAYS' ? 90 : 365;
    const start = new Date(now); start.setDate(now.getDate() - days);
    return date >= start && date <= now;
  }

  // Standard date filter (21 Nov 2026): same button as other list pages.
  inventoryDatePreset = signal<DatePreset>('ALL'); inventoryDateRange = signal<DateRange>(null);
  restockDatePreset = signal<DatePreset>('ALL'); restockDateRange = signal<DateRange>(null);
  /** Latest restock (not the first purchase) per item. */
  lastRestockDate = computed(() => {
    const map = new Map<number, string>();
    for (const tx of this.inventoryPurchases()) {
      if (tx.purpose === 'Initial Purchase' || !tx.date) continue;
      const d = String(tx.date);
      const prev = map.get(tx.itemId);
      if (!prev || d > prev) map.set(tx.itemId, d);
    }
    return map;
  });
  assignmentDatePreset = signal<DatePreset>('ALL'); assignmentDateRange = signal<DateRange>(null);
  requestDatePreset = signal<DatePreset>('ALL'); requestDateRange = signal<DateRange>(null);

  // Filter Query
  searchQuery = signal<string>('');
  /** Search (25 Nov 2026): items whose name matches come first, then other matches (category, brand…). */
  rankedInventoryItems = computed(() => {
    const list = this.filteredInventoryItems();
    const q = this.searchQuery().trim().toLowerCase();
    if (!q) return list;
    const rank = (n: string) => { const x = String(n || '').toLowerCase(); return x.startsWith(q) ? 0 : x.includes(q) ? 1 : 2; };
    return list.map((item, i) => ({ item, i, r: rank(item.name) })).sort((a, b) => a.r - b.r || a.i - b.i).map(x => x.item);
  });
  inventoryViewMode = signal<'grouped' | 'tracked'>('grouped');

  // Available Assets for assignment dropdown (legacy hardware request fulfillment)
  availableAssets = computed(() => this.assets().filter(a => a.status === 'AVAILABLE'));
  // Individually tracked devices live alongside stock-ledger inventory. A returned
  // device is immediately visible here with its new AVAILABLE / IN_REPAIR status.
  trackedAssetsInInventory = computed(() => this.assets().filter(asset => asset.status !== 'RETIRED'));

  // ===== Item Detail Modal =====
  isItemDetailOpen = signal<boolean>(false);
  detailItemId = signal<number | null>(null);
  detailTxns = signal<InventoryTransaction[]>([]);
  detailLoading = signal<boolean>(false);
  detailTab = signal<'ALL' | 'AVAILABLE' | 'PURCHASE' | 'ASSIGNMENT' | 'RETURN' | 'CONSUMPTION' | 'EXPIRED' | 'ADJUSTMENT'>('ALL');

  selectedItem = computed(() => this.inventoryItems().find(i => i.id === this.detailItemId()) || null);
  /** Numbered units of the open item / the item being assigned (25 Nov 2026). */
  itemUnits = signal<{ no: string; serial: string | null; out: any }[]>([]);
  drawerUnits = signal<{ no: string; serial: string | null; out: any }[]>([]);
  /** Item form: "Track each unit by version" (25 Nov 2026). */
  get itemHadVersions(): boolean {
    const it = this.invItemForm.id != null ? this.inventoryItems().find(i => i.id === this.invItemForm.id) : null;
    return !!it && (this.purchaseRaw(it)?.units?.length || 0) > 0;
  }
  get filledItemUnits(): number { return (this.invItemForm.unitRows || []).filter((r: any) => String(r.no || '').trim()).length; }
  onTrackVersionsChange(on: boolean) {
    this.invItemForm.trackVersions = on;
    if (on) { this.invItemForm.purchaseMode = 'UNIT'; this.invItemForm.itemsPerUnit = 1; if (!this.invItemForm.unitRows?.length) this.invItemForm.unitRows = [{ no: '', serial: '' }]; this.onItemUnitsChanged(); }
    delete this.inventoryFormErrors['unitRows'];
  }
  onItemUnitsChanged() {
    delete this.inventoryFormErrors['unitRows'];
    if (this.invItemForm.id == null && this.invItemForm.trackVersions) this.invItemForm.quantity = this.filledItemUnits || null;
  }
  addItemUnitRow() { (this.invItemForm.unitRows ||= []).push({ no: '', serial: '' }); }
  removeItemUnitRow(i: number) { this.invItemForm.unitRows.splice(i, 1); if (!this.invItemForm.unitRows.length) this.addItemUnitRow(); this.onItemUnitsChanged(); }
  /** Versions saved with the item: existing list kept; new rows when switching it on. */
  private unitsForSave(): any[] | undefined {
    const f = this.invItemForm;
    const it = f.id != null ? this.inventoryItems().find(i => i.id === f.id) : null;
    const existing = it ? this.purchaseRaw(it)?.units : undefined;
    if (existing?.length) return existing;
    if (!f.trackVersions) return undefined;
    return (f.unitRows || []).map((r: any) => ({ no: String(r.no || '').trim(), ...(String(r.serial || '').trim() ? { serial: String(r.serial).trim() } : {}) })).filter((u: any) => u.no);
  }

  /** Restock of a numbered item: quantity follows the numbers typed. */
  onRestockUnitsChanged() {
    const rows = this.invRestockForm.unitRows || [];
    this.invRestockForm.quantity = rows.filter((r: any) => String(r.no || '').trim()).length || null;
  }
  addRestockUnitRow() { (this.invRestockForm.unitRows ||= []).push({ no: '', serial: '' }); }
  removeRestockUnitRow(i: number) { this.invRestockForm.unitRows.splice(i, 1); if (!this.invRestockForm.unitRows.length) this.addRestockUnitRow(); this.onRestockUnitsChanged(); }
  freeUnits(list: { no: string; out: any }[]) { return list.filter(u => !u.out).map(u => ({ id: u.no, name: u.no })); }
  hasUnits(item: InventoryItem | null | undefined): boolean { return !!item && (this.purchaseRaw(item)?.units?.length || 0) > 0; }
  loadItemUnits(itemId: number | null | undefined, target: 'item' | 'drawer' = 'item') {
    const set = (v: any[]) => (target === 'item' ? this.itemUnits : this.drawerUnits).set(v);
    set([]);
    if (!itemId) return;
    const item = this.inventoryItems().find(i => i.id === itemId);
    if (!this.hasUnits(item)) return;
    this.assetService.getInventoryUnits(itemId).subscribe({ next: set, error: () => set([]) });
  }

  /** #16: stock left after each transaction, replayed oldest → newest. */
  txnRemaining = computed(() => {
    const order = [...this.detailTxns()].sort((a, b) =>
      new Date(a.date).getTime() - new Date(b.date).getTime() ||
      new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime() || a.id - b.id);
    const map = new Map<number, number>();
    let stock = 0;
    for (const t of order) {
      const q = Number(t.quantity) || 0;
      if (t.type === 'PURCHASE' || t.type === 'RETURN' || t.type === 'ADJUSTMENT') stock += q;
      else stock -= q; // ASSIGNMENT, CONSUMPTION, EXPIRED
      map.set(t.id, Math.max(0, stock));
    }
    return map;
  });

  /**
   * Per-item price of a purchase (24 Nov 2026): restocks save their own rate
   * ("unitCost:<rate>"); older entries were at the item's original price.
   */
  txnUnitPrice(t: { reason?: string | null; type?: string }, item: InventoryItem | null | undefined): number {
    const m = String(t?.reason || '').match(/^unitCost:([\d.]+)$/);
    if (m) return Number(m[1]);
    if (!item) return 0;
    const p = this.inventoryPurchase(item);
    const items = (Number(p.unitCount) || 0) * (Number(p.itemsPerUnit) || 1);
    return items > 0 && p.totalAmount > 0 ? p.totalAmount / items : (Number(item.unitCost) || 0);
  }

  /** Unit price × quantity, at that purchase's own rate. */
  txnAmount(t: InventoryTransaction): number {
    return Math.abs(Number(t.quantity) || 0) * this.txnUnitPrice(t as any, this.selectedItem());
  }

  // ── Stock overview money (26 Nov 2026, point 6) ──
  /** Items whose purchase rows are open in the Stock overview. */
  expandedStockItems = signal<Set<number>>(new Set());
  /** All assignments of an inventory item, newest first (26 Nov 2026). */
  itemAssignmentsOf(itemId: number): any[] {
    return this.inventoryAssignments()
      .filter((t: any) => Number(t.itemId ?? t.item?.id) === Number(itemId))
      .sort((a: any, b: any) => String(b.date).localeCompare(String(a.date)));
  }
  /** People (or places) holding the item right now, with how many each. */
  itemHolders(itemId: number): { key: string; name: string; initials: string; avatar: string | null; qty: number }[] {
    const map = new Map<string, { key: string; name: string; initials: string; avatar: string | null; qty: number }>();
    for (const t of this.itemAssignmentsOf(itemId)) {
      const out = this.outstandingOf(t);
      if (out <= 0) continue;
      const e = t.employee;
      const name = e ? `${e.firstName || ''} ${e.lastName || ''}`.trim() : (t.assigneeText || 'Someone');
      const key = e?.id ? `E${e.id}` : `T${name}`;
      const cur = map.get(key) || { key, name, initials: name.split(/\s+/).map((w: string) => w[0] || '').join('').slice(0, 2).toUpperCase(), avatar: e?.avatarUrl || e?.user?.avatarUrl || null, qty: 0 };
      cur.qty += out;
      map.set(key, cur);
    }
    return [...map.values()].sort((a, b) => b.qty - a.qty);
  }
  /** The item whose "Assigned to" list is open. */
  holdersItem = signal<InventoryItem | null>(null);
  /** Big lists (26 Nov 2026): search, status filter, and 50 rows at a time. */
  holdersQuery = signal('');
  holdersStatus = signal<string>('ALL');
  holdersLimit = signal(50);
  openHolders(item: InventoryItem) {
    this.holdersQuery.set(''); this.holdersStatus.set('ALL'); this.holdersLimit.set(50);
    this.holdersItem.set(item);
  }
  holderStatusCounts = computed(() => {
    const c: Record<string, number> = { ALL: 0, 'With them': 0, 'Part returned': 0, Overdue: 0, Returned: 0 };
    for (const r of this.holderRows()) { c['ALL']++; c[r.status] = (c[r.status] || 0) + 1; }
    return c;
  });
  filteredHolderRows = computed(() => {
    const q = this.holdersQuery().trim().toLowerCase();
    const st = this.holdersStatus();
    return this.holderRows().filter(r =>
      (st === 'ALL' || r.status === st) &&
      (!q || `${r.name} ${r.sub}`.toLowerCase().includes(q)));
  });
  holderRows = computed(() => {
    const item = this.holdersItem();
    if (!item) return [];
    const today = new Date().toISOString().slice(0, 10);
    return this.itemAssignmentsOf(item.id).map((t: any) => {
      const out = this.outstandingOf(t);
      const returned = (t.linkedReturns || []).reduce((s: number, r: any) => s + (Number(r.quantity) || 0), 0);
      const lastReturn = (t.linkedReturns || []).map((r: any) => r.date).filter(Boolean).sort().slice(-1)[0] || null;
      const due = t.expectedReturnDate ? String(t.expectedReturnDate).slice(0, 10) : null;
      const status = out <= 0 ? 'Returned' : (due && due < today ? 'Overdue' : returned > 0 ? 'Part returned' : 'With them');
      const e = t.employee;
      return {
        name: e ? `${e.firstName || ''} ${e.lastName || ''}`.trim() : (t.assigneeText || 'Someone'),
        sub: e ? (e.designation?.name || e.employeeCode || '') : 'Location / other',
        avatar: e?.avatarUrl || null,
        qty: Number(t.quantity) || 0, out, returned,
        date: t.date, due, lastReturn, status,
      };
    });
  });

  /** Sorting would pull purchase rows away from their item, so close them. */
  collapseStockRows() { if (this.expandedStockItems().size) this.expandedStockItems.set(new Set()); }
  toggleStockItem(id: number) {
    const next = new Set(this.expandedStockItems());
    next.has(id) ? next.delete(id) : next.add(id);
    this.expandedStockItems.set(next);
  }

  /** Every purchase of an item (first purchase and restocks) with its amount,
      inside the "Newly stocked" date range when one is picked. */
  stockPurchasesOf(item: InventoryItem): { date: string; kind: string; qty: number; rate: number; amount: number; supplier: string }[] {
    const range = this.restockDateRange();
    return this.inventoryPurchases()
      .filter(tx => tx.itemId === item.id && tx.type === 'PURCHASE' && (!range || inDateRange(tx.date, range)))
      .map(tx => {
        const initial = tx.purpose === 'Initial Purchase';
        const qty = Math.abs(Number(tx.quantity) || 0);
        const rate = this.txnUnitPrice(tx as any, item);
        const amount = initial ? (this.inventoryPurchase(item).totalAmount || qty * rate) : qty * rate;
        const supplier = String(tx.assigneeText || '').replace(/^Vendor:\s*/, '') || item.supplier || '';
        return { date: String(tx.date || ''), kind: initial ? 'First purchase' : 'Restock', qty, rate: qty ? amount / qty : rate, amount, supplier };
      })
      .sort((a, b) => b.date.localeCompare(a.date));
  }
  stockPaid(item: InventoryItem): number {
    return Math.round(this.stockPurchasesOf(item).reduce((s, p) => s + p.amount, 0) * 100) / 100;
  }

  /** Grid rows: each item, followed by its purchase rows when expanded. */
  stockGridRows = computed(() => {
    const open = this.expandedStockItems();
    // Re-draw rows when assignments change, so "Assigned to" stays current (26 Nov 2026).
    this.restockDateRange(); this.inventoryPurchases(); this.inventoryAssignments();
    const rows: any[] = [];
    for (const item of this.rankedInventoryItems()) {
      rows.push(item);
      if (open.has(item.id)) rows.push({ ...item, __detail: true, __purchases: this.stockPurchasesOf(item) });
    }
    return rows;
  });

  /** Footer under the Stock overview: what the shown items cost. */
  stockTotals = computed(() => {
    this.restockDateRange(); this.inventoryPurchases();
    let amount = 0, purchases = 0, pieces = 0;
    for (const item of this.rankedInventoryItems()) {
      for (const p of this.stockPurchasesOf(item)) { amount += p.amount; purchases++; pieces += p.qty; }
    }
    return { items: this.rankedInventoryItems().length, purchases, pieces, amount: Math.round(amount * 100) / 100 };
  });

  isStockDetailRow = (params: any) => !!params?.rowNode?.data?.__detail;
  stockDetailRenderer = (params: any): string => {
    const list = (params.data?.__purchases || []) as ReturnType<AssetsComponent['stockPurchasesOf']>;
    const itemName = this.escapeHtml(params.data?.name || 'Item');
    const code = params.data?.id != null ? this.inventoryCode(params.data.id) : '';
    if (!list.length) {
      return `
        <div class="stock-detail">
          <div class="stock-detail-card">
            <div class="stock-detail-empty">No purchases recorded for <b>${itemName}</b> in this period.</div>
          </div>
        </div>`;
    }
    const rows = list.map((p, idx) => `
      <tr>
        <td class="sd-col-idx"><span class="sd-idx">${idx + 1}</span></td>
        <td class="sd-col-date"><span class="sd-date">${this.fmtDate(p.date)}</span></td>
        <td class="sd-col-type"><span class="stock-detail-kind ${p.kind === 'Restock' ? 'is-restock' : ''}">${p.kind}</span></td>
        <td class="sd-col-supplier"><span class="sd-supplier-chip">${this.escapeHtml(p.supplier || '—')}</span></td>
        <td class="num sd-col-qty"><b>${p.qty}</b> <small>${this.escapeHtml(params.data?.unit || 'pcs')}</small></td>
        <td class="num sd-col-rate">${this.fmtMoney(p.rate)}</td>
        <td class="num sd-col-amount"><b class="sd-amount-val">${this.fmtMoney(p.amount)}</b></td>
      </tr>`).join('');
    const total = list.reduce((s, p) => s + p.amount, 0);
    const totalQty = list.reduce((s, p) => s + p.qty, 0);
    return `
      <div class="stock-detail">
        <div class="stock-detail-card">
          <div class="stock-detail-head">
            <div class="stock-detail-title">
              <span class="stock-detail-eyebrow">Purchase &amp; Restock Ledger</span>
              <strong>${itemName}</strong>
              ${code ? `<span class="inv-code-badge">${code}</span>` : ''}
            </div>
            <div class="stock-detail-head-pills">
              <span class="sd-summary-pill"><b>${list.length}</b> ${list.length === 1 ? 'entry' : 'entries'}</span>
              <span class="sd-summary-pill"><b>${totalQty}</b> ${this.escapeHtml(params.data?.unit || 'pieces')} stocked</span>
              <span class="sd-summary-pill is-total">Total Paid: <b>${this.fmtMoney(total)}</b></span>
            </div>
          </div>
          <div class="stock-detail-table-wrap">
            <table>
              <thead>
                <tr>
                  <th class="sd-col-idx">#</th>
                  <th class="sd-col-date">Date</th>
                  <th class="sd-col-type">Entry Type</th>
                  <th class="sd-col-supplier">Supplier / Vendor</th>
                  <th class="num sd-col-qty">Pieces</th>
                  <th class="num sd-col-rate">Rate / Piece</th>
                  <th class="num sd-col-amount">Line Amount</th>
                </tr>
              </thead>
              <tbody>${rows}</tbody>
              <tfoot>
                <tr>
                  <td colspan="4" class="sd-foot-label">
                    <span>Item Purchase Summary (${list.length} ${list.length === 1 ? 'purchase' : 'purchases'})</span>
                  </td>
                  <td class="num sd-foot-qty"><b>${totalQty}</b> <small>${this.escapeHtml(params.data?.unit || 'pcs')}</small></td>
                  <td class="num sd-foot-rate">—</td>
                  <td class="num sd-foot-total"><span class="sd-total-pill">${this.fmtMoney(total)}</span></td>
                </tr>
              </tfoot>
            </table>
          </div>
        </div>
      </div>`;
  };

  /** Time the entry was recorded, e.g. "3:42 PM". */
  fmtTime(d?: string | Date | null): string {
    if (!d) return '';
    const x = new Date(d);
    return Number.isNaN(x.getTime()) ? '' : x.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', hour12: true });
  }

  filteredDetailTxns = computed(() => {
    const tab = this.detailTab();
    const txns = this.detailTxns();
    switch (tab) {
      case 'AVAILABLE': return txns.filter(t => t.type === 'PURCHASE' || t.type === 'RETURN' || (t.type === 'ADJUSTMENT' && t.quantity > 0));
      case 'PURCHASE': return txns.filter(t => t.type === 'PURCHASE');
      case 'ASSIGNMENT': return txns.filter(t => t.type === 'ASSIGNMENT');
      case 'RETURN': return txns.filter(t => t.type === 'RETURN');
      case 'CONSUMPTION': return txns.filter(t => t.type === 'CONSUMPTION');
      case 'EXPIRED': return txns.filter(t => t.type === 'EXPIRED');
      case 'ADJUSTMENT': return txns.filter(t => t.type === 'ADJUSTMENT');
      default: return txns;
    }
  });

  filterTransactionsFromKpi(tab: 'ALL' | 'AVAILABLE' | 'PURCHASE' | 'ASSIGNMENT' | 'RETURN' | 'CONSUMPTION' | 'EXPIRED') {
    this.detailTab.set(tab);
  }

  // ===== Inventory Item Form (Add/Edit) =====
  isInvItemFormOpen = signal(false);
  savingItem = signal(false);
  inventoryFormStep = signal<1 | 2 | 3 | 4>(1);
  invItemForm: any = this.emptyItemForm();
  inventoryFormErrors: Record<string, string> = {};

  get isItCategory(): boolean {
    return IT_CATEGORIES.includes(this.invItemForm.category);
  }
  /** #10: durable assets (and IT items) carry a manufacturer serial / IMEI, model and warranty. */
  get showDurableFields(): boolean {
    return this.isItCategory || this.invItemForm.itemType === 'ASSET';
  }
  /** Preview of the next Inventory ID (highest loaded id + 1); the saved id is final. */
  get nextInventoryCode(): string {
    const max = this.inventoryItems().reduce((m, i) => Math.max(m, Number(i.id) || 0), 0);
    return this.inventoryCode(max + 1);
  }
  /** #2/#10: read-only tracking code, generated from the item id (no manual entry). */
  inventoryCode(id: number | null | undefined): string {
    return id != null ? `INV-${String(id).padStart(4, '0')}` : '';
  }
  get showConsumableFields(): boolean {
    return this.invItemForm.itemType === 'CONSUMABLE';
  }
  /** #8: total = Received Qty × price per box/unit (no manual total). */
  get invTotalCostPreview(): number {
    return Math.round((Number(this.invItemForm.quantity) || 0) * (Number(this.invItemForm.pricePerQty) || 0) * 100) / 100;
  }
  get invTotalQuantityPreview(): number {
    const perBox = this.invItemForm.purchaseMode === 'BOX' ? (Number(this.invItemForm.itemsPerUnit) || 0) : 1;
    return (Number(this.invItemForm.quantity) || 0) * perBox;
  }
  get invCostPerUnitPreview(): number {
    const units = Number(this.invItemForm.quantity) || 0;
    return units > 0 ? this.invTotalCostPreview / units : 0;
  }
  get invCostPerItemPreview(): number {
    const items = this.invTotalQuantityPreview;
    return items > 0 ? this.invTotalCostPreview / items : 0;
  }

  // ===== Assign / Return / Consume / Expire / Adjust modals =====
  isInvAssignOpen = signal(false);
  invAssignSubmitting = signal(false);
  invAssignImageUploading = signal(false);
  invAssignError = signal('');
  invAssignForm: any = {};

  isInvReturnOpen = signal(false);
  invReturnSubmitting = signal(false);
  invReturnError = signal('');
  invReturnTarget = signal<InventoryTransaction | null>(null);
  invReturnMax = signal(0);

  isTxnCheckOpen = signal(false);
  checkedTxn = signal<InventoryTransaction | null>(null);
  invReturnForm: any = {};

  isInvConsumeOpen = signal(false);
  invConsumeSubmitting = signal(false);
  invConsumeError = signal('');
  invConsumeForm: any = {};

  isInvExpireOpen = signal(false);
  invExpireSubmitting = signal(false);
  invExpireError = signal('');
  invExpireForm: any = {};

  isInvAdjustOpen = signal(false);
  isInvRestockOpen = signal(false);
  invRestockSubmitting = signal(false);
  invRestockError = signal('');
  invRestockForm: any = {};
  invAdjustSubmitting = signal(false);
  invAdjustError = signal('');
  invAdjustForm: any = {};
  invAdjustNewTotal = computed(() => {
    const item = this.selectedItem();
    if (!item) return 0;
    return Math.max(0, item.quantity + (Number(this.invAdjustForm.delta) || 0));
  });

  importing = signal(false);

  // Drawer & Modal States (legacy flows)
  isAssignDrawerOpen = signal<boolean>(false);
  isAssignmentItemPickerOpen = signal(false);
  editingAssignmentId = signal<number | null>(null);
  editingAssignmentAsset = signal<Asset | null>(null);
  isAssetDrawerOpen = signal<boolean>(false);
  isReturnModalOpen = signal<boolean>(false);
  isRequestDrawerOpen = signal<boolean>(false);
  isRequestDetailOpen = signal<boolean>(false);
  selectedRequest = signal<HardwareRequest | null>(null);
  isAssignmentDetailOpen = signal(false);
  selectedAssignment = signal<any | null>(null);
  isFulfillModalOpen = signal<boolean>(false);
  isRejectModalOpen = signal<boolean>(false);
  isAddCategoryModalOpen = signal<boolean>(false);
  newCategoryName = signal<string>('');

  // Categories: standard set + any custom categories already used by this company
  private readonly standardCategories: SearchableSelectOption[] = [
    { id: 'LAPTOP', name: 'Laptop' },
    { id: 'DESKTOP', name: 'Desktop' },
    { id: 'MONITOR', name: 'Monitor' },
    { id: 'PERIPHERAL', name: 'Peripheral (Keyboard/Mouse)' },
    { id: 'SOFTWARE', name: 'Software License' },
    { id: 'MOBILE', name: 'Mobile / Tablet' }
  ];
  customCategories = signal<string[]>([]);
  categoryOptions = computed<SearchableSelectOption[]>(() => {
    const custom = this.customCategories()
      .filter(c => !this.standardCategories.some(s => s.id === c))
      .map(c => ({ id: c, name: c }));
    return [...this.standardCategories, ...custom, { id: ADD_NEW_CATEGORY_ID, name: '+ Add New Category' }];
  });

  // Detail Modal
  isDetailModalOpen = signal<boolean>(false);
  detailAsset = signal<Asset | null>(null);

  openDetailModal(asset: Asset) {
    this.detailAsset.set(asset);
    this.isDetailModalOpen.set(true);
  }

  closeDetailModal() {
    this.isDetailModalOpen.set(false);
    this.detailAsset.set(null);
  }

  getDetailImages(): string[] {
    const a = this.detailAsset();
    if (!a?.images) return [];
    try { return typeof a.images === 'string' ? JSON.parse(a.images as any) : a.images; } catch { return []; }
  }

  getDetailTags(): string[] {
    const a = this.detailAsset();
    if (!a?.tags) return [];
    try { return typeof a.tags === 'string' ? JSON.parse(a.tags as any) : a.tags; } catch { return []; }
  }

  // Image Lightbox & Edit Request States
  previewImages = signal<string[]>([]);
  activeImageIndex = signal<number>(0);
  editingRequestId = signal<number | null>(null);

  rejectForm = {
    requestId: 0,
    rejectionReason: ''
  };

  // Form Objects
  assetForm = {
    id: 0,
    assetTag: '',
    name: '',
    category: 'LAPTOP',
    quantity: 1,
    brand: '',
    model: '',
    serialNumber: '',
    purchaseDate: new Date().toISOString().split('T')[0],
    cost: 0,
    warrantyExpiry: '',
    images: [] as string[],
    location: '',
    notes: '',
    tags: [] as string[],
    status: 'AVAILABLE',
    ram: '',
    storage: '',
    processor: ''
  };
  tagInput = '';

  assetFormErrors: AssetFormErrors = {};
  isSaving = false;

  assignForm = {
    assignmentSource: 'INVENTORY' as 'INVENTORY' | 'ASSET',
    assetId: 0,
    inventoryItemId: 0,
    quantity: 1,
    employeeId: 0,
    recipientType: 'EMPLOYEE' as 'EMPLOYEE' | 'LOCATION' | 'CLIENT',
    personOrLocation: '',
    clientName: '',
    clientCompany: '',
    clientEmail: '',
    clientPhone: '',
    assignmentLocation: '',
    expectedReturnDate: '',
    noReturnDate: false,
    issueBy: 'UNIT' as 'UNIT' | 'BOX',
    assignedDate: new Date().toISOString().split('T')[0],
    conditionOnAssign: 'GOOD',
    notes: '',
    assetImageUrl: '',
    unitNo: '',
  };

  returnForm = {
    assignmentId: 0,
    returnDate: new Date().toISOString().split('T')[0],
    conditionOnReturn: 'GOOD',
    assetNextStatus: 'AVAILABLE',
    notes: ''
  };

  requestForm = {
    requestType: 'NEW_DEVICE',
    category: '',
    subcategory: '',
    urgency: 'MEDIUM',
    subject: '',
    reason: '',
    neededBy: '',
    workLocation: '',
    preferredSpecs: '',
    budget: '',
    images: [] as string[]
  };

  isSelfRequest(data: any): boolean {
    if (!data || !this.currentUser()) return false;
    const currentUserId = this.currentUser()?.id;
    const currentEmpId = this.currentUser()?.employee?.id;
    const reqUserId = data.employee?.userId || data.employee?.user?.id;
    const reqEmpId = data.employeeId || data.employee?.id;
    return (!!currentUserId && reqUserId === currentUserId) || (!!currentEmpId && reqEmpId === currentEmpId);
  }

  fulfillForm = {
    requestId: 0,
    fulfilledAssetId: 0,
    rejectionReason: ''
  };

  // AG Grid Default Column Def
  defaultColDef: ColDef = {
    sortable: true,
    filter: true,
    resizable: true
  };
  paginationPageSize = 10;
  paginationPageSizeOptions = [10, 20, 50];

  // ==========================================
  // FORMATTERS & HELPERS
  // ==========================================
  fmtMoney(n?: number | null): string {
    if (n === null || n === undefined || isNaN(n)) return '-';
    return `\u20B9${n.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
  }

  fmtDate(d?: string | Date | null): string {
    if (!d) return '-';
    const date = new Date(d);
    if (isNaN(date.getTime())) return '-';
    return date.toLocaleDateString('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric' }).replace(/\//g, '-');
  }

  outstandingOf(t: InventoryTransaction): number {
    const returned = (t.linkedReturns || []).reduce((s, r) => s + (r.quantity || 0), 0);
    return Math.max(0, (t.quantity || 0) - returned);
  }

  txnParty(t: InventoryTransaction): string {
    if (t.employee) return `${t.employee.firstName} ${t.employee.lastName}`;
    if (t.assigneeText) return t.assigneeText;
    return '-';
  }

  openTxnCheck(t: InventoryTransaction) {
    this.checkedTxn.set(t);
    this.isTxnCheckOpen.set(true);
  }

  transactionAssetImages(transaction: InventoryTransaction): string[] {
    const imageUrl = transaction.type === 'ASSIGNMENT' ? transaction.reason?.trim() : '';
    return imageUrl && /^https?:\/\//i.test(imageUrl) ? [imageUrl] : [];
  }

  viewTransactionAssetMedia(transaction: InventoryTransaction) {
    const images = this.transactionAssetImages(transaction);
    if (!images.length) {
      this.toast.info('No asset images or documents have been uploaded for this assignment yet');
      return;
    }
    this.openImageViewer(images, 0);
  }

  returnConditionLabel(c?: string | null): string {
    return c ? c.replace(/_/g, ' ') : 'Not recorded';
  }

  returnConditionClass(c?: string | null): string {
    return getConditionClass(c || '');
  }

  creatorName(t: InventoryTransaction): string {
    if (!t.createdBy) return '-';
    return (t.createdBy.email || '').split('@')[0] || '-';
  }

  typeBadgeClass(t: InventoryTransaction): string {
    switch (t.type) {
      case 'PURCHASE': return 'txn-purchase';
      case 'ASSIGNMENT': return 'txn-assigned';
      case 'RETURN': return 'txn-returned';
      case 'CONSUMPTION': return 'txn-consumed';
      case 'EXPIRED': return 'txn-expired';
      default: return 'txn-adjustment';
    }
  }

  typeLabel(t: InventoryTransaction): string {
    switch (t.type) {
      case 'PURCHASE': return 'PURCHASE';
      case 'ASSIGNMENT': return 'ASSIGNED';
      case 'RETURN': return 'RETURNED';
      case 'CONSUMPTION': return 'CONSUMED';
      case 'EXPIRED': return 'EXPIRED';
      case 'ADJUSTMENT': return t.quantity > 0 ? 'ADDED STOCK' : 'REMOVED STOCK';
      default: return t.type;
    }
  }

  statusClassFor(label: string): string {
    switch (label) {
      case 'In Stock': return 'status-in-stock';
      case 'Partially Assigned': return 'status-partially-assigned';
      case 'Fully Assigned': return 'status-fully-assigned';
      case 'Expired': return 'status-expired';
      case 'Out of Stock': return 'status-out-of-stock';
      case 'Under Repair': return 'status-in-repair';
      default: return 'status-retired';
    }
  }

  getCatBadgeClass(cat?: string): string {
    return getCategoryClass(cat || '');
  }

  getAssignmentRowId = (params: any) => params.data?.key || String(params.data?.id || '');

  private emptyItemForm() {
    return {
      imageUrls: [] as string[],
      id: null as number | null,
      name: '',
      category: 'PANTRY',
      subcategory: '',
      itemType: 'CONSUMABLE',
      brand: '',
      unit: 'packets',
      quantity: null as number | null,
      itemsPerUnit: 1,
      purchaseMode: 'UNIT' as 'UNIT' | 'BOX',
      pricePerQty: null as number | null,
      orderedQty: null as number | null,
      lowStockEnabled: false,
      lowStockAt: null as number | null,
      monthlyLimit: null as number | null,
      amcEnabled: false,
      amcVendor: '',
      amcStart: '',
      amcEnd: '',
      amcCost: null as number | null,
      amcContractUrl: '',
      amcContractName: '',
      totalPurchaseAmount: null as number | null,
      unitCost: null as number | null,
      purchaseDate: new Date().toISOString().split('T')[0],
      supplier: '',
      batchNumber: '',
      expiryDate: '',
      noExpiry: false,
      office: '',
      storageAddress1: '',
      storageAddress2: '',
      storageAddress3: '',
      keepLocation: false,
      trackVersions: false,
      unitRows: [{ no: '', serial: '' }],
      model: '',
      serialNumber: '',
      warrantyExpiry: '',
      notes: ''
    };
  }

  onCategoryChange() {
    const cat = this.invItemForm.category;
    this.invItemForm.subcategory = '';
    if (CONSUMABLE_CATEGORIES.includes(cat)) {
      this.invItemForm.itemType = 'CONSUMABLE';
      if (!this.unitOptions.includes(this.invItemForm.unit)) this.invItemForm.unit = 'packets';
    } else if (IT_CATEGORIES.includes(cat)) {
      this.invItemForm.itemType = 'ASSET';
      this.invItemForm.unit = 'units';
    } else if (cat === 'FURNITURE') {
      this.invItemForm.itemType = 'ASSET';
      this.invItemForm.unit = 'pcs';
    }
  }

  startAddingInventoryCategory() {
    this.newInventoryCategoryName.set('');
    this.isAddingInventoryCategory.set(true);
  }

  cancelAddingInventoryCategory() {
    this.isAddingInventoryCategory.set(false);
    this.newInventoryCategoryName.set('');
  }

  addInventoryCategory() {
    const label = this.newInventoryCategoryName().trim();
    if (!label) {
      this.toast.error('Please enter a category name');
      return;
    }

    const value = label.toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_|_$/g, '');
    if (!value) {
      this.toast.error('Please enter a valid category name');
      return;
    }

    if (!this.inventoryCategories().some(category => category.value === value)) {
      this.customInventoryCategories.update(categories => [...categories, { value, label }]);
    }
    this.saveInventoryOption('CATEGORY', label);
    this.invItemForm.category = value;
    this.onCategoryChange();
    this.cancelAddingInventoryCategory();
  }

  inventorySubcategories(category = this.invItemForm.category): string[] {
    if (!category) return [];
    const saved = this.inventoryItems()
      .filter(item => item.category === category)
      .map(item => this.inventoryPurchase(item).subcategory || '')
      .filter(Boolean);
    const custom = this.customInventorySubcategories()[category] || [];
    return [...new Set([...saved, ...custom])].sort((a, b) => a.localeCompare(b));
  }

  inventoryCategorySelectOptions = computed<SearchableSelectOption[]>(() =>
    this.inventoryCategories().map(category => ({ id: category.value, name: category.label })),
  );

  inventorySubcategorySelectOptions(): SearchableSelectOption[] {
    return this.inventorySubcategories().map(name => ({ id: name, name }));
  }

  inventoryBrandSelectOptions = computed<SearchableSelectOption[]>(() =>
    this.inventoryBrands().map(name => ({ id: name, name })),
  );

  inventoryVendorSelectOptions = computed<SearchableSelectOption[]>(() =>
    this.inventoryVendors().map(name => ({ id: name, name })),
  );

  inventoryItemTypeSelectOptions = computed<SearchableSelectOption[]>(() => [
    { id: 'CONSUMABLE', name: 'Consumable / Perishable' },
    { id: 'ASSET', name: 'Durable Asset' },
  ]);

  inventoryUnitSelectOptions = computed<SearchableSelectOption[]>(() =>
    this.unitOptions.map(name => ({ id: name, name })),
  );

  startAddingInventorySubcategory() {
    if (!this.invItemForm.category) {
      this.toast.error('Select a category first');
      return;
    }
    this.newInventorySubcategoryName.set('');
    this.isAddingInventorySubcategory.set(true);
  }

  cancelAddingInventorySubcategory() {
    this.isAddingInventorySubcategory.set(false);
    this.newInventorySubcategoryName.set('');
  }

  addInventorySubcategory() {
    const subcategory = this.newInventorySubcategoryName().trim();
    const category = this.invItemForm.category;
    if (!subcategory) {
      this.toast.error('Please enter a sub category name');
      return;
    }
    this.customInventorySubcategories.update(values => ({
      ...values,
      [category]: [...new Set([...(values[category] || []), subcategory])]
    }));
    // Saved under its category for everyone (category name, not the code).
    const catLabel = this.inventoryCategories().find(c => c.value === category)?.label || category;
    this.saveInventoryOption('SUBCATEGORY', subcategory, catLabel);
    this.invItemForm.subcategory = subcategory;
    this.cancelAddingInventorySubcategory();
  }

  startAddingInventoryBrand() {
    this.newInventoryBrandName.set('');
    this.isAddingInventoryBrand.set(true);
  }

  addInventoryBrand() {
    const brand = this.newInventoryBrandName().trim();
    if (!brand) {
      this.toast.error('Please enter a brand name');
      return;
    }
    if (!this.inventoryBrands().some(value => value.toLowerCase() === brand.toLowerCase())) {
      this.customInventoryBrands.update(values => [...values, brand]);
      this.saveInventoryOption('BRAND', brand);
    }
    this.invItemForm.brand = brand;
    this.isAddingInventoryBrand.set(false);
  }

  startAddingInventoryVendor() {
    this.newInventoryVendorName.set('');
    this.isAddingInventoryVendor.set(true);
  }

  addInventoryVendor() {
    const vendor = this.newInventoryVendorName().trim();
    if (!vendor) {
      this.toast.error('Please enter a vendor name');
      return;
    }
    if (!this.inventoryVendors().some(value => value.toLowerCase() === vendor.toLowerCase())) {
      this.customInventoryVendors.update(values => [...values, vendor]);
      this.saveInventoryOption('VENDOR', vendor);
    }
    this.invItemForm.supplier = vendor;
    this.isAddingInventoryVendor.set(false);
  }

  startAddingInventoryOffice() {
    this.newInventoryOfficeName.set('');
    this.isAddingInventoryOffice.set(true);
  }

  addInventoryOffice() {
    const office = this.newInventoryOfficeName().trim();
    if (!office) {
      this.toast.error('Please enter an office name');
      return;
    }
    if (!this.inventoryOffices().some(value => value.toLowerCase() === office.toLowerCase())) {
      this.customInventoryOffices.update(values => [...values, office]);
      this.saveInventoryOption('OFFICE', office);
    }
    this.setStorageLevel(0, office);
    this.isAddingInventoryOffice.set(false);
  }

  formatStorageLocation(): string | null {
    const f = this.invItemForm;
    const parts = [
      f.office && `Office: ${String(f.office).trim()}`,
      f.storageAddress1 && `Storage: ${String(f.storageAddress1).trim()}`,
      f.storageAddress2 && `Level 2: ${String(f.storageAddress2).trim()}`,
      f.storageAddress3 && `Level 3: ${String(f.storageAddress3).trim()}`
    ].filter(Boolean);
    return parts.length ? parts.join(' | ') : null;
  }

  private parseStorageLocation(location?: string | null): { office: string; address1: string; address2: string; address3: string } {
    const result = { office: '', address1: '', address2: '', address3: '' };
    if (!location) return result;
    const parts = String(location).split(' | ').map(part => part.trim());
    for (const part of parts) {
      if (part.startsWith('Office: ')) result.office = part.slice(8);
      else if (part.startsWith('Storage: ')) result.address1 = part.slice(9);
      else if (part.startsWith('Level 2: ')) result.address2 = part.slice(9);
      else if (part.startsWith('Level 3: ')) result.address3 = part.slice(9);
    }
    if (!result.office && !result.address1 && !result.address2 && !result.address3) result.address1 = String(location);
    return result;
  }

  private uniqueInventoryValues(values: string[]): string[] {
    return values
      .map(value => String(value || '').trim())
      .filter(Boolean)
      .filter((value, index, list) => list.findIndex(item => item.toLowerCase() === value.toLowerCase()) === index)
      .sort((a, b) => a.localeCompare(b));
  }

  private categoryLabel(value: string): string {
    return value.toLowerCase().split('_').map(word => word.charAt(0).toUpperCase() + word.slice(1)).join(' ');
  }

  // ==========================================
  // INVENTORY GRID
  // ==========================================
  /** "20223 · Software Engineer · Software Development" for person cards. */
  personLine(e: any): string {
    return [e?.employeeCode, e?.designation?.name, e?.department?.name].filter(v => !!v).join(' · ') || 'Employee';
  }

  catLabel(cat?: string): string {
    const c = String(cat || '').toUpperCase();
    if (!c) return '-';
    const found = this.inventoryCategories().find(x => x.value === c);
    return found ? found.label : c;
  }

  private escapeHtml(v: any): string {
    return String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' } as any)[c]);
  }

  itemImagesOf(item: any): string[] {
    if (!item) return [];
    const dedupe = (arr: any[]): string[] => {
      const seen = new Set<string>();
      const out: string[] = [];
      for (const u of arr) {
        if (typeof u !== 'string') continue;
        const trimmed = u.trim();
        if (!trimmed || seen.has(trimmed)) continue;
        seen.add(trimmed);
        out.push(trimmed);
      }
      return out;
    };
    const direct = item.imageUrls ?? item.images;
    if (Array.isArray(direct) && direct.length) {
      return dedupe(direct);
    }
    if (typeof direct === 'string' && direct.trim()) {
      try {
        const parsed = JSON.parse(direct);
        if (Array.isArray(parsed)) return dedupe(parsed);
      } catch {
        if (/^https?:\/\//i.test(direct.trim())) return [direct.trim()];
      }
    }
    const id = item.id ?? item.itemId;
    if (id != null) {
      const match = this.inventoryItems().find((x: any) => x.id === id) as any;
      if (Array.isArray(match?.imageUrls) && match.imageUrls.length) {
        return dedupe(match.imageUrls);
      }
    }
    return [];
  }

  private renderTableThumb(images: string[], label: string): string {
    if (images.length > 0) {
      const cover = this.escapeHtml(images[0]);
      const extra = images.length > 1
        ? `<span class="inv-thumb-count">+${images.length - 1}</span>`
        : '';
      return `
        <button type="button" class="inv-table-thumb has-img" data-open-images="1" title="View ${images.length} photo(s) of ${this.escapeHtml(label)}">
          <img src="${cover}" alt="${this.escapeHtml(label)}" loading="lazy" />
          ${extra}
        </button>
      `;
    }
    return `
      <span class="inv-table-thumb is-empty" aria-hidden="true">
        <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
          <rect x="3" y="3" width="18" height="18" rx="2" ry="2"></rect>
          <circle cx="8.5" cy="8.5" r="1.5"></circle>
          <polyline points="21 15 16 10 5 21"></polyline>
        </svg>
      </span>
    `;
  }

  /** "Office: Sector-135 Noida | Storage: Unit No. 901-902 | Level 2: Cabinet-2" → "Noida · 901-902 · Cabinet-2". */
  shortLocation(location: string | null | undefined): string {
    const parts = String(location || '').split('|').map(p => p.trim()).filter(Boolean);
    const short = parts.map(p => {
      const i = p.indexOf(':');
      const key = i > -1 ? p.slice(0, i).trim().toLowerCase() : '';
      let val = (i > -1 ? p.slice(i + 1) : p).trim();
      if (key === 'office') val = val.split(/\s+/).pop() || val;
      if (key === 'storage') val = val.replace(/^unit\s*no\.?\s*/i, '');
      return val;
    }).filter(Boolean);
    return short.join(' · ') || String(location || '');
  }

  invRowHeight = (params: any): number => {
    if (params?.data?.__detail) {
      const count = (params.data.__purchases || []).length;
      if (!count) return 96;
      return 118 + 38 * count;
    }
    const nameLen = String(params?.data?.name || '').length;
    return nameLen > 34 ? 76 : 66;
  };

  private inventoryExpiryCell(item: InventoryItem): string {
    if (!item.expiryDate) return '<span class="expiry-chip expiry-none">No expiry</span>';
    const expiry = new Date(item.expiryDate);
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const days = Math.ceil((expiry.getTime() - today.getTime()) / 86400000);
    if (days < 0) return `<span class="expiry-chip expiry-overdue">Expired ${this.fmtDate(item.expiryDate)}</span>`;
    if (days <= 30) return `<span class="expiry-chip expiry-soon">${this.fmtDate(item.expiryDate)} · ${days}d</span>`;
    return `<span class="expiry-chip expiry-ok">${this.fmtDate(item.expiryDate)}</span>`;
  }

  inventoryColDefs: ColDef[] = [
    {
      headerName: 'Item & Inventory No.',
      field: 'name',
      flex: 2.45,
      minWidth: 230,
      valueGetter: (p: any) => `${p.data?.name || ''} ${this.inventoryCode(p.data?.id)} ${p.data?.serialNumber || ''} ${p.data?.location || ''}`.trim(),
      cellRenderer: (params: any) => {
        if (!params.data) return '';
        const name = this.escapeHtml(params.data.name || '-');
        const imgs = this.itemImagesOf(params.data);
        const thumb = this.renderTableThumb(imgs, params.data.name || 'Item');
        const code = params.data.id != null
          ? `<span class="inv-code-badge">${this.inventoryCode(params.data.id)}</span>`
          : '';
        // Point 10 (26 Nov 2026): a short storage tag; the full path is on hover.
        const loc = params.data.location
          ? `<div class="cell-subtitle-row"><span class="inv-loc-tag" title="${this.escapeHtml(params.data.location)}">${this.escapeHtml(this.shortLocation(params.data.location))}</span></div>`
          : '';
        return `
          <div class="inv-item-cell" title="${name}">
            ${thumb}
            <div class="cell-stacked inv-item-copy">
              <div class="inv-item-head">
                <a class="cell-title-bold inv-item-name inv-item-link" href="/assets/inventory?item=${params.data.id}" draggable="false">${name}</a>
                ${code}
              </div>
              ${loc}
            </div>
          </div>
        `;
      },
      onCellClicked: (params: any) => {
        const target = params.event?.target as HTMLElement;
        if (target?.closest('[data-open-images]')) {
          params.event?.stopPropagation?.();
          const imgs = this.itemImagesOf(params.data);
          if (imgs.length) this.openImageViewer(imgs, 0);
          return;
        }
        if (target?.closest('[data-view-detail]')) {
          this.openDetailModal(params.data);
        }
      }
    },
    {
      headerName: 'Category & Brand',
      field: 'category',
      flex: 1.15,
      minWidth: 120,
      valueGetter: (p: any) => `${this.catLabel(p.data?.category)} ${p.data?.brand || ''}`.trim(),
      cellRenderer: (params: any) => {
        const raw = String(params.data?.category || '');
        const catHtml = raw
          ? `<span class="cat-badge ${getCategoryClass(raw)}">${this.escapeHtml(this.catLabel(raw))}</span>`
          : '<span class="inv-muted">-</span>';
        const brand = params.data?.brand
          ? `<span class="inv-brand-sub">${this.escapeHtml(params.data.brand)}</span>`
          : '';
        return `<div class="cell-stacked inv-cat-stack">${catHtml}${brand}</div>`;
      }
    },
    {
      headerName: 'Stock',
      field: 'quantity',
      flex: 1.25,
      minWidth: 135,
      filter: 'agNumberColumnFilter',
      cellRenderer: (params: any) => {
        if (!params.data) return '-';
        const qty = params.data.quantity ?? 0;
        const avail = params.data.available ?? 0;
        const out = params.data.netAssigned ?? 0;
        const availCls = avail <= 0 ? 'is-zero' : 'is-in';
        const outCls = out > 0 ? 'is-out' : 'is-muted';
        return `
          <div class="inv-stock-cell">
            <span class="inv-stock-total">${qty} <small>total</small></span>
            <div class="inv-stock-pills">
              <span class="inv-stock-pill ${availCls}">${avail} in</span>
              <span class="inv-stock-pill ${outCls}">${out} out</span>
            </div>
          </div>
        `;
      }
    },
    {
      // 26 Nov 2026: who holds this item — avatars, +N, click for the full list.
      headerName: 'Assigned to',
      colId: 'assignees',
      flex: 1.05,
      minWidth: 140,
      sortable: false,
      valueGetter: (p: any) => (p.data && !p.data.__detail ? this.itemHolders(p.data.id).length : 0),
      cellRenderer: (params: any) => {
        if (!params.data) return '';
        const holders = this.itemHolders(params.data.id);
        const total = this.itemAssignmentsOf(params.data.id).length;
        if (!holders.length) {
          return total
            ? `<button type="button" class="inv-holders-btn is-empty" data-assignees title="No one holds it now · ${total} past assignment${total === 1 ? '' : 's'}"><span class="inv-holders-none">Returned</span><small>View ${total}</small></button>`
            : '<span class="inv-muted">—</span>';
        }
        const shown = holders.slice(0, 3).map(h => {
          const tip = this.escapeHtml(`${h.name} · ${h.qty} ${this.unitWord(params.data)}`);
          return h.avatar
            ? `<img class="inv-holder-av" src="${this.escapeHtml(h.avatar)}" alt="" title="${tip}">`
            : `<span class="inv-holder-av is-initials" title="${tip}">${this.escapeHtml(h.initials)}</span>`;
        }).join('');
        const more = holders.length > 3 ? `<span class="inv-holder-av is-more">+${holders.length - 3}</span>` : '';
        return `<button type="button" class="inv-holders-btn" data-assignees title="See who has it">
          <span class="inv-holder-stack">${shown}${more}</span>
          <small>${holders.length} ${holders.length === 1 ? 'person' : 'people'}</small>
        </button>`;
      }
    },
    {
      headerName: 'Total Price & History',
      colId: 'paid',
      flex: 1.25,
      minWidth: 165,
      valueGetter: (p: any) => (p.data && !p.data.__detail ? this.stockPaid(p.data) : 0),
      cellRenderer: (params: any) => {
        if (!params.data) return '';
        const list = this.stockPurchasesOf(params.data);
        const n = list.length;
        const totalPaid = params.value || 0;
        const unitRate = Number(params.data.unitCost) || 0;
        const open = this.expandedStockItems().has(params.data.id);
        return `<button type="button" class="stock-paid-btn${open ? ' is-open' : ''}" data-expand title="${open ? 'Hide purchase history' : 'Click to view purchase breakdown'}">
          <span class="stock-paid-chevron" aria-hidden="true">›</span>
          <span class="stock-paid-copy">
            <span class="stock-paid-top">
              <b class="stock-paid-amount">${this.fmtMoney(totalPaid)}</b>
              ${unitRate > 0 ? `<span class="stock-paid-rate">${this.fmtMoney(unitRate)}/pc</span>` : ''}
            </span>
            <small>${n} purchase${n === 1 ? '' : 's'} · <span class="stock-paid-action">${open ? 'Hide' : 'History'}</span></small>
          </span>
        </button>`;
      }
    },
    {
      headerName: 'Purchased',
      field: 'purchaseDate',
      flex: 0.85,
      minWidth: 96,
      valueFormatter: () => '',
      valueGetter: (p: any) => p.data?.purchaseDate || '',
      cellRenderer: (params: any) => `<span class="inv-date-text">${this.fmtDate(params.value)}</span>`
    },
    {
      headerName: 'Expiry',
      field: 'expiryDate',
      flex: 0.9,
      minWidth: 102,
      valueGetter: (p: any) => p.data?.expiryDate || '',
      cellRenderer: (params: any) => this.inventoryExpiryCell(params.data as InventoryItem)
    },
    {
      headerName: 'Actions',
      field: 'actions',
      width: 84,
      minWidth: 80,
      maxWidth: 92,
      flex: 0,
      sortable: false,
      filter: false,
      cellRenderer: AssetActionCellRendererComponent,
      cellRendererParams: {
        onViewDetails: (data: InventoryItem) => this.openItemDetail(data.id),
        onAddStock: (data: InventoryItem) => this.openRestockForItem(data.id),
        editLabel: 'Edit Item',
        onEdit: (data: InventoryItem) => this.openEditItemModal(data),
        onAssign: (data: InventoryItem) => this.openDetailThenAssign(data.id),
        onDelete: (data: InventoryItem) => this.deleteInventoryItem(data),
        canEdit: () => this.can('EDIT'),
        canDelete: () => this.isSuperAdmin(),
        deleteLabel: 'Delete Item'
      }
    }
  ];

  assetInventoryColDefs: ColDef[] = [
    {
      headerName: 'Asset', field: 'name', flex: 1.85, minWidth: 230,
      cellRenderer: (params: any) => {
        const asset = params.data as Asset;
        if (!asset) return '';
        const imgs = this.itemImagesOf(asset);
        const thumb = this.renderTableThumb(imgs, asset.name || 'Asset');
        return `<div class="inv-item-cell">${thumb}<div class="cell-stacked inv-item-copy"><div class="cell-title-bold">${this.escapeHtml(asset.name)}</div><div class="cell-subtitle-row"><span class="tag-mono">${this.escapeHtml(asset.assetTag)}</span>${asset.model ? `<span>${this.escapeHtml(asset.model)}</span>` : ''}</div></div></div>`;
      },
      onCellClicked: (params: any) => {
        const target = params.event?.target as HTMLElement;
        if (target?.closest('[data-open-images]')) {
          params.event?.stopPropagation?.();
          const imgs = this.itemImagesOf(params.data);
          if (imgs.length) this.openImageViewer(imgs, 0);
        }
      }
    },
    { headerName: 'Category', field: 'category', flex: 1, minWidth: 125, cellRenderer: (params: any) => `<span class="cat-badge ${getCategoryClass(params.value || '')}">${this.catLabel(params.value)}</span>` },
    { headerName: 'Brand', field: 'brand', flex: 0.9, minWidth: 110, valueGetter: (p: any) => p.data?.brand || '—' },
    { headerName: 'Serial Number', field: 'serialNumber', flex: 1.1, minWidth: 145, valueGetter: (p: any) => p.data?.serialNumber || '—' },
    {
      headerName: 'Status', field: 'status', flex: 0.95, minWidth: 125,
      cellRenderer: (params: any) => {
        const status = String(params.value || 'AVAILABLE');
        const label = status.replace(/_/g, ' ');
        const css = status === 'AVAILABLE' ? 'status-available' : status === 'ASSIGNED' ? 'status-assigned' : 'status-repair';
        return `<span class="status-pill ${css}"><span class="status-dot"></span>${label}</span>`;
      }
    },
    {
      headerName: 'Actions', field: 'actions', width: 96, sortable: false, filter: false, pinned: 'right',
      cellRenderer: AssetActionCellRendererComponent,
      cellRendererParams: {
        onViewDetails: (asset: Asset) => this.openDetailModal(asset),
        onEdit: (asset: Asset) => this.openEditAssetDrawer(asset),
        onAssign: (asset: Asset) => this.openAssignDrawer(asset.id),
        onDelete: (asset: Asset) => this.deleteAsset(asset),
        canEdit: () => this.can('EDIT'),
        canDelete: () => this.isSuperAdmin()
      }
    }
  ];

  onInventoryRowClicked(event: any) {
    if (!event?.data || event.data.__detail) return;
    const ev = event.event as MouseEvent | undefined;
    if ((ev?.target as HTMLElement | null)?.closest('a.inv-item-link')) {
      // Cmd/Ctrl/Shift-click: the browser opens the item in a new tab.
      if (ev && (ev.ctrlKey || ev.metaKey || ev.shiftKey || ev.button === 1)) return;
      ev?.preventDefault();
    }
    if ((event.event?.target as HTMLElement | null)?.closest('[data-expand]')) {
      this.toggleStockItem(event.data.id);
      return;
    }
    if ((event.event?.target as HTMLElement | null)?.closest('[data-assignees]')) {
      this.openHolders(event.data);
      return;
    }
    if (event.column?.getColId() === 'actions') return;
    if ((event.event?.target as HTMLElement | null)?.closest('[data-open-images]')) return;
    this.openItemDetail(event.data.id);
  }

  onTrackedAssetRowClicked(event: any) {
    if (!event?.data || event.column?.getColId() === 'actions') return;
    if ((event.event?.target as HTMLElement | null)?.closest('[data-open-images]')) return;
    this.openDetailModal(event.data);
  }

  // ==========================================
  // ASSIGNMENTS GRID (merged legacy + inventory)
  // ==========================================
  unifiedAssignments = computed(() => {
    const itemById = new Map<number, InventoryItem>();
    this.inventoryItems().forEach(i => itemById.set(i.id, i));
    const invRows = this.inventoryAssignments().map((t: any) => {
      const linkedItem = itemById.get(Number(t.itemId || t.item?.id));
      const subcatSource = t.item?.notes ? t.item : linkedItem;
      const subcategory = subcatSource ? (this.inventoryPurchase(subcatSource).subcategory || '') : '';
      // Point 6 (26 Nov 2026): value of what the person still holds.
      const unitPrice = linkedItem ? (Number(linkedItem.unitCost) || this.txnUnitPrice({}, linkedItem)) : 0;
      return {
        source: 'INVENTORY',
        unitPrice,
        heldValue: Math.round(this.outstandingOf(t) * unitPrice * 100) / 100,
        key: `I${t.id}`,
        id: t.id,
        itemName: t.item?.name || '-',
        category: t.item?.category || linkedItem?.category || '',
        subcategory,
        unit: t.item?.unit || 'units',
        quantity: Number(t.quantity ?? 0),
        returnedQty: (t.linkedReturns || []).reduce((s: number, r: any) => s + (r.quantity || 0), 0),
        outstanding: this.outstandingOf(t),
        lastCondition: (t.linkedReturns || []).map((r: any) => r.conditionOnReturn).filter((c: any) => !!c).slice(-1)[0] || null,
        employee: t.employee || null,
        versionNo: (String(t.purpose || '').match(/^Card no: (.+)$/m) || [])[1] || null,
        assigneeText: t.assigneeText || null,
        inventorySerial: this.inventoryCode(t.itemId) || '-',
        assignedDate: t.date,
        expectedReturnDate: t.expectedReturnDate || null,
        assignmentImageUrl: t.reason || null,
        purpose: t.purpose || t.assigneeText || '',
        createdBy: t.createdBy || null,
        status: this.outstandingOf(t) > 0 ? 'ACTIVE' : 'RETURNED'
      };
    });
    const legacyRows = this.assignments().map(a => ({
      source: 'ASSET',
      unitPrice: Number((a.asset as any)?.cost) || 0,
      heldValue: a.status === 'ACTIVE' ? (Number((a.asset as any)?.cost) || 0) : 0,
      key: `A${a.id}`,
      id: a.id,
      assetId: a.assetId,
      itemAsset: a.asset,
      category: a.asset?.category || '',
      subcategory: (a.asset as any)?.subcategory || '',
      employeeId: a.employeeId,
      employee: a.employee || null,
      assignedDate: a.assignedDate,
      returnDate: a.returnDate || null,
      conditionOnAssign: a.conditionOnAssign,
      notes: a.notes,
      createdBy: (a as any).createdBy || null,
      outstanding: 0,
      quantity: 1,
      returnedQty: 0,
      lastCondition: null,
      status: a.status
    }));
    return [...invRows, ...legacyRows].sort(
      (a, b) => new Date(b.assignedDate).getTime() - new Date(a.assignedDate).getTime()
    );
  });

  asgActiveCount = computed(() => this.unifiedAssignments().filter(r => r.status === 'ACTIVE').length);
  asgUnitsOut = computed(() =>
    this.unifiedAssignments()
      .filter(r => r.source === 'INVENTORY' && r.status === 'ACTIVE')
      .reduce((s, r) => s + (Number(r.outstanding) || 0), 0)
  );
  asgDevicesOut = computed(() => this.unifiedAssignments().filter(r => r.source === 'ASSET' && r.status === 'ACTIVE').length);
  asgOverdueCount = computed(() => this.unifiedAssignments().filter(r => this.isOverdueRow(r)).length);
  assignmentKpiFilter = signal<'ALL' | 'ACTIVE' | 'INVENTORY_UNITS' | 'ASSET_DEVICES' | 'OVERDUE'>('ALL');

  isOverdueRow(r: any): boolean {
    if (!r || r.status !== 'ACTIVE' || r.source !== 'INVENTORY' || !r.expectedReturnDate) return false;
    const due = new Date(r.expectedReturnDate);
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    return !isNaN(due.getTime()) && due.getTime() < today.getTime();
  }

  assignmentQuery = signal('');

  // ── Point 5 (27 Nov 2026): per-person asset report with filters + export ──
  isPersonReportOpen = signal(false);
  personReportKey = signal<string | null>(null);
  personReportStatus = signal<'ALL' | 'WITH' | 'RETURNED' | 'OVERDUE'>('ALL');
  personReportCategory = signal<string | null>(null);
  personReportQuery = signal('');
  personReportPreset = signal<DatePreset>('ALL');
  personReportRange = signal<DateRange>(null);
  private personKeyOf(r: any): string {
    return r.employee?.id ? `E${r.employee.id}` : `T${(r.assigneeText || 'Unassigned').trim()}`;
  }
  private personNameOf(r: any): string {
    return r.employee ? `${r.employee.firstName || ''} ${r.employee.lastName || ''}`.trim() : (r.assigneeText || 'Unassigned');
  }
  /** Everyone who has ever been given something, with what they hold now. */
  personReportPeople = computed<SearchableSelectOption[]>(() => {
    const map = new Map<string, { id: string; name: string; code: string; avatar: string | null; held: number; pieces: number }>();
    for (const r of this.unifiedAssignments() as any[]) {
      const id = this.personKeyOf(r);
      const heldQty = r.source === 'INVENTORY' ? Number(r.outstanding || 0) : (r.status === 'ACTIVE' ? 1 : 0);
      const cur = map.get(id) || {
        id,
        name: this.personNameOf(r),
        code: r.employee?.employeeCode || (r.employee ? '' : 'Person / Location'),
        avatar: r.employee?.avatarUrl || null,
        held: 0,
        pieces: 0,
      };
      cur.held += r.heldValue || 0;
      cur.pieces += Math.max(0, heldQty);
      map.set(id, cur);
    }
    return [...map.values()]
      .sort((a, b) => b.held - a.held || a.name.localeCompare(b.name))
      .map(p => ({
        id: p.id,
        name: p.name,
        tag: p.code && p.code !== 'Person / Location' ? p.code : undefined,
        subtitle: p.code === 'Person / Location' ? 'Person / Location' : (p.pieces > 0 ? `${p.pieces} pcs currently held` : 'No active items'),
        avatarUrl: p.avatar || undefined,
        avatarText: !p.avatar ? p.name.split(/\s+/).map(w => w[0]).join('').slice(0, 2).toUpperCase() : undefined,
        badge: p.held > 0 ? this.fmtMoney(p.held) : undefined,
        badgeType: p.held > 0 ? 'info' : 'neutral',
      }));
  });
  /** 1 Dec 2026 (#5): quick picks — people holding something, most value first. */
  personReportHolders = computed(() => {
    const map = new Map<string, { id: string; name: string; avatar: string | null; held: number; pieces: number }>();
    for (const r of this.unifiedAssignments() as any[]) {
      const held = r.source === 'INVENTORY' ? Number(r.outstanding || 0) : (r.status === 'ACTIVE' ? 1 : 0);
      if (held <= 0) continue;
      const id = this.personKeyOf(r);
      const cur = map.get(id) || { id, name: this.personNameOf(r), avatar: r.employee?.avatarUrl || null, held: 0, pieces: 0 };
      cur.held += r.heldValue || 0; cur.pieces += held;
      map.set(id, cur);
    }
    return [...map.values()].sort((a, b) => b.held - a.held || b.pieces - a.pieces).slice(0, 16);
  });
  /** The picked person's card: photo, ID, designation. */
  personReportPerson = computed(() => {
    const key = this.personReportKey();
    if (!key) return null;
    const r: any = (this.unifiedAssignments() as any[]).find(x => this.personKeyOf(x) === key);
    if (!r) return null;
    const e = r.employee;
    return { name: this.personNameOf(r), code: e?.employeeCode || '', avatar: e?.avatarUrl || null,
      designation: e?.designation?.name || e?.designation || '', department: e?.department?.name || e?.department || '',
      isEmployee: !!e, sub: [e?.employeeCode, e?.designation?.name || e?.designation, e?.department?.name || e?.department].filter((v: any) => v && typeof v === 'string').join(' · '), initials: this.personNameOf(r).split(/\s+/).map((w: string) => w[0]).join('').slice(0, 2).toUpperCase() };
  });
  personReportCategories = computed(() => {
    const set = new Set<string>();
    for (const r of this.unifiedAssignments() as any[]) if (r.category) set.add(r.category);
    return [...set].sort().map(c => ({ id: c, name: this.catLabel(c) }));
  });
  openPersonReport(personName?: string) {
    this.personReportStatus.set('ALL'); this.personReportCategory.set(null); this.personReportQuery.set('');
    this.personReportPreset.set('ALL'); this.personReportRange.set(null);
    const match = personName ? this.personReportPeople().find(p => p.name.split(' · ')[0] === personName) : null;
    this.personReportKey.set(match?.id ?? null);
    this.isPersonReportOpen.set(true);
  }
  personReportRows = computed(() => {
    const key = this.personReportKey();
    if (!key) return [];
    const st = this.personReportStatus(), cat = this.personReportCategory(), range = this.personReportRange();
    const q = this.personReportQuery().trim().toLowerCase();
    return (this.unifiedAssignments() as any[])
      .filter(r => this.personKeyOf(r) === key)
      .map(r => {
        const qty = Number(r.quantity) || 1;
        const held = r.source === 'INVENTORY' ? Number(r.outstanding || 0) : (r.status === 'ACTIVE' ? 1 : 0);
        const returned = r.source === 'INVENTORY' ? Number(r.returnedQty || 0) : (r.status === 'ACTIVE' ? 0 : 1);
        const overdue = this.isOverdueRow(r);
        const status = overdue ? 'Overdue' : held <= 0 ? 'Returned' : returned > 0 ? 'Part returned' : 'With them';
        const rate = Number(r.unitPrice) || 0;
        return {
          item: this.assignmentItemName(r), code: r.source === 'INVENTORY' ? r.inventorySerial : (r.itemAsset?.assetTag || ''),
          category: this.catLabel(r.category), rawCategory: r.category || '',
          qty, held, returned, assigned: r.assignedDate, due: r.expectedReturnDate || r.returnDate || null,
          status, rate, valueGiven: Math.round(qty * rate * 100) / 100, valueHeld: Math.round(held * rate * 100) / 100,
          location: r.assignmentLocation || '', photo: r.assignmentImageUrl || null, notes: r.purpose || r.notes || '',
        };
      })
      .filter(x => st === 'ALL' || (st === 'WITH' && x.held > 0 && x.status !== 'Overdue') || (st === 'RETURNED' && x.status === 'Returned') || (st === 'OVERDUE' && x.status === 'Overdue'))
      .filter(x => !cat || x.rawCategory === cat)
      .filter(x => !range || inDateRange(x.assigned, range))
      .filter(x => !q || `${x.item} ${x.code}`.toLowerCase().includes(q))
      .sort((a, b) => String(b.assigned).localeCompare(String(a.assigned)));
  });
  personReportTotals = computed(() => {
    const rows = this.personReportRows();
    const sum = (f: (r: any) => number) => Math.round(rows.reduce((s, r) => s + f(r), 0) * 100) / 100;
    return {
      lines: rows.length, given: sum(r => r.valueGiven), held: sum(r => r.valueHeld),
      returnedValue: sum(r => r.returned * r.rate), overdue: rows.filter(r => r.status === 'Overdue').length,
      piecesHeld: rows.reduce((s, r) => s + r.held, 0),
    };
  });
  exportPersonReport() {
    const person = this.personReportPeople().find(p => p.id === this.personReportKey());
    if (!person) return;
    const t = this.personReportTotals();
    const esc = (v: any) => { const s = String(v ?? ''); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
    const lines = [
      ['Asset report', person.name].map(esc).join(','),
      ['Generated', new Date().toLocaleString('en-IN')].map(esc).join(','),
      ['Total value given', t.given, 'Still with them', t.held, 'Returned value', t.returnedValue, 'Overdue items', t.overdue].map(esc).join(','),
      '',
      ['Item', 'Inventory no / tag', 'Category', 'Qty given', 'Still held', 'Returned', 'Assigned on', 'Return by', 'Status', 'Rate (₹)', 'Value given (₹)', 'Value held (₹)'].map(esc).join(','),
      ...this.personReportRows().map(r => [r.item, r.code, r.category, r.qty, r.held, r.returned, this.fmtDate(r.assigned), r.due ? this.fmtDate(r.due) : 'No return date', r.status, r.rate, r.valueGiven, r.valueHeld].map(esc).join(',')),
    ];
    const blob = new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `Asset-report-${person.name.split(' · ')[0].replace(/[^\w]+/g, '-')}-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }
  assignmentQuickFilter = signal<'ALL' | 'ACTIVE' | 'DUE_7' | 'OVERDUE'>('ALL');
  reqQuery = signal('');
  isAssignmentFilterOpen = signal(false);
  isRequestFilterOpen = signal(false);
  assignmentFilters = signal({ dateRange: 'ALL', assignedFrom: '', assignedTo: '', source: 'ALL', status: 'ALL', employeeId: '', item: '', category: '', subcategory: '', quantity: 'ALL', condition: 'ALL', due: 'ALL', expectedFrom: '', expectedTo: '' });
  requestFilters = signal({ dateRange: 'ALL', status: 'ALL', requestType: 'ALL', category: '', subcategory: '', urgency: 'ALL' });

  assignmentCategories = computed(() => {
    const invCats = this.inventoryCategories().map(c => c.value);
    const asgCats = this.unifiedAssignments().map(r => (r as any).category || '').filter(Boolean);
    return [...new Set([...invCats, ...asgCats])].sort((a, b) => this.catLabel(a).localeCompare(this.catLabel(b)));
  });

  assignmentCategoryFilterOptions = computed<SearchableSelectOption[]>(() =>
    this.assignmentCategories().map(value => ({ id: value, name: this.catLabel(value) }))
  );

  assignmentSubcategoryFilterOptions = computed<SearchableSelectOption[]>(() => {
    const selectedCategory = this.assignmentFilters().category || '';
    const fromAsg = this.unifiedAssignments()
      .filter(r => !selectedCategory || (r as any).category === selectedCategory)
      .map(r => (r as any).subcategory || '')
      .filter(Boolean);
    const combined = [...new Set([...this.subcategoriesForCategory(selectedCategory), ...fromAsg])].sort((a, b) => a.localeCompare(b));
    return combined.map(name => ({ id: name, name }));
  });

  assignmentFilterEmployees = computed(() => {
    const seen = new Map<number, any>();
    this.unifiedAssignments().forEach(row => {
      if (row.employee?.id) seen.set(row.employee.id, row.employee);
    });
    return [...seen.values()];
  });

  requestCategories = computed(() => {
    const invCats = this.inventoryCategories().map(c => c.value);
    const reqCats = this.requests().map(r => r.category).filter(Boolean);
    return [...new Set([...invCats, ...reqCats])].sort((a, b) => this.catLabel(a).localeCompare(this.catLabel(b)));
  });

  requestCategoryFilterOptions = computed<SearchableSelectOption[]>(() =>
    this.requestCategories().map(value => ({ id: value, name: this.catLabel(value) }))
  );

  private subcategoriesForCategory(category: string): string[] {
    const fromItems = this.inventoryItems()
      .filter(item => !category || item.category === category)
      .map(item => this.inventoryPurchase(item).subcategory || '')
      .filter(Boolean);
    const customMap = this.customInventorySubcategories();
    const fromCustom = category
      ? (customMap[category] || [])
      : Object.values(customMap).flat();
    const fromRequests = this.requests()
      .filter(r => !category || r.category === category)
      .map(r => r.requestDetails?.subcategory || '')
      .filter(Boolean);
    return [...new Set([...fromItems, ...fromCustom, ...fromRequests])].sort((a, b) => a.localeCompare(b));
  }

  requestSubcategoryFilterOptions = computed<SearchableSelectOption[]>(() => {
    const selectedCategory = this.requestFilters().category || '';
    return this.subcategoriesForCategory(selectedCategory).map(name => ({ id: name, name }));
  });

  readonly requestTypeSelectOptions: SearchableSelectOption[] = [
    { id: 'NEW_DEVICE', name: 'New Device', subtitle: 'Request a brand-new item or device' },
    { id: 'REPLACEMENT', name: 'Replacement', subtitle: 'Replace faulty or outdated equipment' },
    { id: 'REPAIR', name: 'Repair / Maintenance', subtitle: 'Fix an issue with current hardware' },
    { id: 'PERIPHERAL', name: 'Accessory / Peripheral', subtitle: 'Charger, keyboard, mouse, headset, etc.' }
  ];

  readonly requestUrgencySelectOptions: SearchableSelectOption[] = [
    { id: 'LOW', name: 'Low — Within 2 Weeks', badge: 'Low', badgeType: 'neutral' },
    { id: 'MEDIUM', name: 'Medium — Within 3-5 Days', badge: 'Medium', badgeType: 'warning' },
    { id: 'HIGH', name: 'High — Urgent / Work Stopped', badge: 'High', badgeType: 'danger' }
  ];

  /** Point 6 (26 Nov 2026): value held per person, for the rows the filters show. */
  showAllHolders = signal(false);
  isHeldValueModalOpen = signal(false);
  heldValueSearch = signal('');
  heldValueByPerson = computed(() => {
    const map = new Map<string, {
      key: string;
      name: string;
      employeeId?: number;
      avatarUrl?: string;
      code?: string;
      role?: string;
      department?: string;
      assignmentsCount: number;
      items: number;
      value: number;
      topItems: string[];
    }>();
    for (const row of this.filteredAssignments() as any[]) {
      const isOut = row.status === 'ACTIVE' && (row.source === 'INVENTORY' ? Number(row.outstanding || 0) > 0 : true);
      if (!isOut && !(row.heldValue > 0)) continue;
      const emp = row.employee;
      const name = emp ? `${emp.firstName || ''} ${emp.lastName || ''}`.trim() : (row.assigneeText || 'Unassigned');
      const key = emp?.id ? `E${emp.id}` : `T${name}`;
      const cur = map.get(key) || {
        key,
        name,
        employeeId: emp?.id,
        avatarUrl: emp?.avatarUrl || emp?.user?.avatarUrl || '',
        code: emp?.employeeCode || '',
        role: emp?.designation?.name || '',
        department: emp?.department?.name || '',
        assignmentsCount: 0,
        items: 0,
        value: 0,
        topItems: [] as string[]
      };
      cur.assignmentsCount += 1;
      cur.items += row.source === 'INVENTORY' ? Number(row.outstanding || 0) : 1;
      cur.value = Math.round((cur.value + (Number(row.heldValue) || 0)) * 100) / 100;
      const itemLabel = this.assignmentItemName(row);
      if (itemLabel && !cur.topItems.includes(itemLabel)) cur.topItems.push(itemLabel);
      map.set(key, cur);
    }
    const people = [...map.values()].sort((a, b) => b.value - a.value || b.items - a.items);
    const totalItems = people.reduce((s, p) => s + p.items, 0);
    return { people, totalItems, total: Math.round(people.reduce((s, p) => s + p.value, 0) * 100) / 100 };
  });

  filteredHeldValuePeople = computed(() => {
    const q = this.heldValueSearch().trim().toLowerCase();
    const list = this.heldValueByPerson().people;
    if (!q) return list;
    return list.filter(p =>
      p.name.toLowerCase().includes(q) ||
      (p.code && p.code.toLowerCase().includes(q)) ||
      (p.role && p.role.toLowerCase().includes(q)) ||
      (p.department && p.department.toLowerCase().includes(q)) ||
      p.topItems.some(i => i.toLowerCase().includes(q))
    );
  });

  filteredAssignments = computed(() => {
    const filters = this.assignmentFilters();
    let assignments = this.unifiedAssignments();
    switch (this.assignmentKpiFilter()) {
      case 'ACTIVE': assignments = assignments.filter(row => row.status === 'ACTIVE'); break;
      case 'INVENTORY_UNITS': assignments = assignments.filter(row => row.source === 'INVENTORY' && row.status === 'ACTIVE'); break;
      case 'ASSET_DEVICES': assignments = assignments.filter(row => row.source === 'ASSET' && row.status === 'ACTIVE'); break;
      case 'OVERDUE': assignments = assignments.filter(row => this.isOverdueRow(row)); break;
    }
    switch (this.assignmentQuickFilter()) {
      case 'ACTIVE': assignments = assignments.filter(row => row.status === 'ACTIVE'); break;
      case 'DUE_7': assignments = assignments.filter(row => {
        const expected = (row as any).expectedReturnDate;
        return !!expected && this.isDueWithinDays(expected, 7);
      }); break;
      case 'OVERDUE': assignments = assignments.filter(row => this.isOverdueRow(row)); break;
    }
    return assignments.filter(row => {
      // Inventory rows have an expected return date; device rows retain their
      // return date. The combined grid intentionally supports both shapes.
      const returnDate = (row as { expectedReturnDate?: string; returnDate?: string }).expectedReturnDate
        || (row as { returnDate?: string }).returnDate;
      if (filters.source !== 'ALL' && row.source !== filters.source) return false;
      if (filters.category && ((row as any).category || '') !== filters.category) return false;
      if (filters.subcategory && ((row as any).subcategory || '') !== filters.subcategory) return false;
      const itemText = `${this.assignmentItemName(row)} ${(row as any).itemAsset?.assetTag || ''}`.toLowerCase();
      if (filters.item && !itemText.includes(filters.item.toLowerCase().trim())) return false;
      if (filters.employeeId && String(row.employee?.id || '') !== filters.employeeId) return false;
      const outstandingQty = row.source === 'INVENTORY' ? Number(row.outstanding ?? 0) : 1;
      if (filters.quantity === 'ONE' && outstandingQty !== 1) return false;
      if (filters.quantity === 'MULTIPLE' && outstandingQty <= 1) return false;
      const condition = row.source === 'INVENTORY' ? (row.lastCondition || '') : ((row as any).conditionOnAssign || '');
      if (filters.condition === 'NOT_RECORDED' && condition) return false;
      if (filters.condition !== 'ALL' && filters.condition !== 'NOT_RECORDED' && condition !== filters.condition) return false;
      if (filters.status === 'ACTIVE' && row.status !== 'ACTIVE') return false;
      if (filters.status === 'RETURNED' && row.status !== 'RETURNED') return false;
      if (filters.status === 'OVERDUE' && !this.isOverdueRow(row)) return false;
      if (filters.due === 'OVERDUE' && !this.isOverdueRow(row)) return false;
      if (filters.due === 'DUE_7' && (!returnDate || !this.isDueWithinDays(returnDate, 7))) return false;
      if (filters.due === 'DUE_30' && (!returnDate || !this.isDueWithinDays(returnDate, 30))) return false;
      if (['THIS_WEEK', 'THIS_MONTH', 'THIS_YEAR'].includes(filters.due) && (!returnDate || !this.matchesInventoryDateRange(returnDate, filters.due))) return false;
      if (filters.due === 'NO_DUE' && returnDate) return false;
      if (filters.dateRange === 'CUSTOM' && !this.matchesCustomDateRange(row.assignedDate, filters.assignedFrom, filters.assignedTo)) return false;
      if (filters.due === 'CUSTOM' && !this.matchesCustomDateRange(returnDate, filters.expectedFrom, filters.expectedTo)) return false;
      if (this.assignmentDateRange() && !inDateRange(row.assignedDate, this.assignmentDateRange())) return false;
      return this.matchesInventoryDateRange(row.assignedDate, filters.dateRange);
    });
  });

  filteredRequests = computed(() => {
    const filters = this.requestFilters();
    return this.requests().filter(request => {
      if (filters.status !== 'ALL' && request.status !== filters.status) return false;
      if (filters.requestType !== 'ALL' && request.requestType !== filters.requestType) return false;
      if (filters.category && request.category !== filters.category) return false;
      if (filters.subcategory && (request.requestDetails?.subcategory || '') !== filters.subcategory) return false;
      if (filters.urgency !== 'ALL' && request.urgency !== filters.urgency) return false;
      if (this.requestDateRange() && !inDateRange(request.createdAt, this.requestDateRange())) return false;
      return this.matchesInventoryDateRange(request.createdAt, filters.dateRange);
    });
  });

  get activeAssignmentFilterCount(): number {
    return Object.values(this.assignmentFilters()).filter(value => value && value !== 'ALL').length
      + (this.assignmentKpiFilter() === 'ALL' ? 0 : 1)
      + (this.assignmentQuickFilter() === 'ALL' ? 0 : 1);
  }

  get activeRequestFilterCount(): number {
    return Object.values(this.requestFilters()).filter(value => value && value !== 'ALL').length;
  }

  updateAssignmentFilter(field: string, value: string) {
    this.assignmentFilters.update(filters => {
      const next = { ...filters, [field]: value || '' };
      if (field === 'category') {
        const validSubs = this.subcategoriesForCategory(next.category);
        if (next.subcategory && !validSubs.includes(next.subcategory)) {
          next.subcategory = '';
        }
      }
      return next;
    });
  }

  setAssignmentKpiFilter(filter: 'ALL' | 'ACTIVE' | 'INVENTORY_UNITS' | 'ASSET_DEVICES' | 'OVERDUE') {
    this.assignmentKpiFilter.set(this.assignmentKpiFilter() === filter ? 'ALL' : filter);
  }

  setAssignmentQuickFilter(filter: 'ALL' | 'ACTIVE' | 'DUE_7' | 'OVERDUE') {
    this.assignmentQuickFilter.set(this.assignmentQuickFilter() === filter ? 'ALL' : filter);
  }

  updateRequestFilter(field: string, value: string) {
    this.requestFilters.update(filters => {
      const next = { ...filters, [field]: value || '' };
      if (field === 'category') {
        const validSubs = this.subcategoriesForCategory(next.category);
        if (next.subcategory && !validSubs.includes(next.subcategory)) {
          next.subcategory = '';
        }
      }
      return next;
    });
  }

  setRequestQuickFilter(field: 'status' | 'urgency', value: string) {
    this.requestFilters.update(filters => ({ ...filters, [field]: filters[field] === value ? 'ALL' : value }));
  }

  clearAssignmentFilters() {
    this.assignmentDatePreset.set('ALL'); this.assignmentDateRange.set(null);
    this.assignmentFilters.set({ dateRange: 'ALL', assignedFrom: '', assignedTo: '', source: 'ALL', status: 'ALL', employeeId: '', item: '', category: '', subcategory: '', quantity: 'ALL', condition: 'ALL', due: 'ALL', expectedFrom: '', expectedTo: '' });
    this.assignmentKpiFilter.set('ALL');
    this.assignmentQuickFilter.set('ALL');
  }

  clearRequestFilters() {
    this.requestDatePreset.set('ALL'); this.requestDateRange.set(null);
    this.requestFilters.set({ dateRange: 'ALL', status: 'ALL', requestType: 'ALL', category: '', subcategory: '', urgency: 'ALL' });
  }

  private isDueWithinDays(dateValue: string, days: number): boolean {
    const date = new Date(dateValue); date.setHours(0, 0, 0, 0);
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const end = new Date(today); end.setDate(today.getDate() + days);
    return !isNaN(date.getTime()) && date >= today && date <= end;
  }

  private matchesCustomDateRange(dateValue: string | undefined | null, from: string, to: string): boolean {
    if (!dateValue) return false;
    const date = new Date(dateValue); date.setHours(0, 0, 0, 0);
    if (isNaN(date.getTime())) return false;
    if (from) { const start = new Date(from); start.setHours(0, 0, 0, 0); if (date < start) return false; }
    if (to) { const end = new Date(to); end.setHours(23, 59, 59, 999); if (date > end) return false; }
    return !!(from || to);
  }

  asgRowHeight = (params: any): number => {
    const nameLen = String(params?.data?.itemName || params?.data?.itemAsset?.name || '').length;
    return nameLen > 34 ? 76 : 64;
  };

  onAssignmentRowClicked(event: any) {
    if (!event?.data) return;
    if (event.column?.getColId() === 'actions') return;
    this.openAssignmentDetail(event.data);
  }

  openAssignmentDetail(assignment: any) {
    this.selectedAssignment.set(assignment);
    this.isAssignmentDetailOpen.set(true);
  }

  closeAssignmentDetail() {
    this.isAssignmentDetailOpen.set(false);
    this.selectedAssignment.set(null);
  }

  assignmentStatusLabel(assignment: any): string {
    return this.isOverdueRow(assignment) ? 'OVERDUE' : assignment?.status === 'ACTIVE' ? 'ASSIGNED' : 'RETURNED';
  }

  assignmentStatusClass(assignment: any): string {
    return this.isOverdueRow(assignment) ? 'status-overdue' : assignment?.status === 'ACTIVE' ? 'status-assigned' : 'status-returned';
  }

  assignmentItemName(assignment: any): string {
    return assignment?.source === 'INVENTORY' ? assignment.itemName : assignment?.itemAsset?.name || 'Asset';
  }

  assignmentLocation(assignment: any): string | null {
    const match = String(assignment?.purpose || assignment?.notes || '').match(/(?:^|\n)Assignment location:\s*(.+)/i);
    return match?.[1]?.trim() || null;
  }

  assignmentNotes(assignment: any): string | null {
    const details = String(assignment?.purpose || assignment?.notes || '').trim();
    return details || null;
  }

  returnAssignmentFromDetail() {
    if (!this.need('RETURN')) return;
    const row = this.selectedAssignment();
    if (!row || row.status !== 'ACTIVE' || !this.isAdmin()) return;
    this.closeAssignmentDetail();
    if (row.source === 'INVENTORY') {
      const txn = this.inventoryAssignments().find((t: any) => t.id === row.id);
      if (txn) this.openInvReturnModal(txn);
    } else {
      this.openReturnModal(row.id);
    }
  }

  editAssignmentFromDetail() {
    const row = this.selectedAssignment();
    if (!row || row.source !== 'ASSET' || row.status !== 'ACTIVE') return;
    this.closeAssignmentDetail();
    this.openEditAssignment(row);
  }

  async deleteAssignmentFromDetail() {
    if (!this.need('DELETE')) return;
    const row = this.selectedAssignment();
    if (!row || row.source !== 'ASSET' || row.status !== 'ACTIVE') return;
    this.closeAssignmentDetail();
    await this.deleteAssignment(row);
  }

  assignmentsColDefs: ColDef[] = [
    {
      headerName: 'Inventory No.',
      field: 'inventorySerial',
      minWidth: 112,
      maxWidth: 128,
      flex: 0.75,
      valueGetter: (p: any) => p.data?.source === 'INVENTORY' ? (p.data?.inventorySerial || '-') : (p.data?.itemAsset?.assetTag || '-'),
      cellRenderer: (params: any) => `<span class="tag-mono inventory-serial">${params.value || '-'}</span>`
    },
    {
      headerName: 'Item / Asset',
      field: 'itemName',
      flex: 1.85,
      minWidth: 215,
      cellRenderer: (params: any) => {
        const d = params.data;
        if (!d) return '-';
        if (d.source === 'INVENTORY') {
          const catClass = getCategoryClass(d.category);
          const unitWord = d.unit || 'units';
          return `
            <div class="cell-stacked asg-item-stack">
              <div class="cell-title-bold asg-item-title" title="${this.escapeHtml(d.itemName)}">${this.escapeHtml(d.itemName)}</div>
              <div class="cell-subtitle-row asg-pill-row">
                <span class="tag-mono">${d.outstanding ?? 0} of ${d.quantity ?? 0} ${this.escapeHtml(unitWord)} out</span>
                ${d.category ? `<span class="cat-badge ${catClass}">${this.escapeHtml(this.catLabel(d.category))}</span>` : ''}${d.versionNo ? `<span class="cat-badge asg-ver-badge">Ver ${this.escapeHtml(d.versionNo)}</span>` : ''}
              </div>
            </div>
          `;
        }
        const a = d.itemAsset;
        if (!a) return '-';
        const catClass = getCategoryClass(a.category || '');
        return `
          <div class="cell-stacked asg-item-stack">
            <div class="cell-title-bold asg-item-title" title="${this.escapeHtml(a.name)}">${this.escapeHtml(a.name)}</div>
            <div class="cell-subtitle-row asg-pill-row">
              <span class="tag-mono">${this.escapeHtml(a.assetTag)}</span>
              ${a.category ? `<span class="cat-badge ${catClass}">${this.escapeHtml(a.category)}</span>` : ''}
            </div>
          </div>
        `;
      }
    },
    {
      headerName: 'Assigned Employee',
      field: 'employee',
      flex: 1.55,
      minWidth: 195,
      cellRenderer: (params: any) => {
        const emp = params.data?.employee;
        if (!emp) {
          const rec = params.data?.assigneeText || params.data?.purpose || 'Unlinked recipient';
          return `
            <div class="cell-user-avatar-row">
              <div class="avatar-circle-sm">L</div>
              <div class="user-text-stack">
                <div class="cell-title-bold">${this.escapeHtml(rec)}</div>
                <div class="user-dept">Location / External</div>
              </div>
            </div>
          `;
        }
        const initial = emp.firstName ? emp.firstName.charAt(0).toUpperCase() : 'U';
        const fullName = `${emp.firstName || ''} ${emp.lastName || ''}`.trim();
        const dept = [emp.employeeCode, emp.designation?.name || emp.department?.name].filter(Boolean).join(' · ') || 'Employee';
        const avatarUrl = emp.avatarUrl || emp.user?.avatarUrl;

        const avatarHtml = avatarUrl
          ? `<img src="${avatarUrl}" class="grid-person-avatar" />`
          : `<div class="avatar-circle-sm">${initial}</div>`;

        return `
          <div class="cell-user-avatar-row">
            ${avatarHtml}
            <div class="user-text-stack">
              <a class="cell-title-bold profile-name-link" href="/employees/${emp.id}/profile" target="_blank" rel="noopener" onclick="event.stopPropagation()" title="Open ${this.escapeHtml(fullName)}'s profile">${this.escapeHtml(fullName)}</a>
              <div class="user-dept" title="${this.escapeHtml(dept)}">${this.escapeHtml(dept)}</div>
            </div>
          </div>
        `;
      }
    },
    {
      headerName: 'Assigned Date',
      field: 'assignedDate',
      flex: 0.9,
      minWidth: 108,
      valueGetter: (p: any) => p.data?.assignedDate || '',
      cellRenderer: (params: any) => `<span class="inv-date-text">${this.fmtDate(params.value)}</span>`
    },
    {
      headerName: 'Value Held',
      colId: 'heldValue',
      field: 'heldValue',
      flex: 0.9,
      minWidth: 106,
      filter: 'agNumberColumnFilter',
      cellRenderer: (params: any) => {
        const d = params.data;
        if (!d) return '';
        if (!(d.heldValue > 0)) return `<span class="inv-muted">${d.unitPrice > 0 ? '₹0' : 'No price'}</span>`;
        return `<div class="cell-stacked asg-value-stack"><b class="asg-held-val">${this.fmtMoney(d.heldValue)}</b><small class="asg-unit-rate">${this.fmtMoney(d.unitPrice)} each</small></div>`;
      }
    },
    {
      headerName: 'Qty',
      field: 'quantity',
      flex: 0.55,
      minWidth: 68,
      maxWidth: 86,
      valueGetter: (p: any) => {
        const d = p.data;
        if (!d) return '';
        return d.source === 'INVENTORY'
          ? `${Number(d.outstanding ?? 0)}/${Number(d.quantity ?? 0)}`
          : '1';
      },
      cellRenderer: (params: any) => `<span class="asg-qty-pill">${params.value || '—'}</span>`
    },
    {
      headerName: 'Condition',
      field: 'conditionOnAssign',
      flex: 0.8,
      minWidth: 96,
      cellRenderer: (params: any) => {
        const d = params.data;
        if (!d) return '-';
        const cond = d.source === 'INVENTORY' ? d.lastCondition : d.conditionOnAssign;
        if (!cond) return '<span class="inv-muted">&#8212;</span>';
        const condClass = getConditionClass(cond);
        return `<span class="badge-condition ${condClass}">${String(cond).replace(/_/g, ' ')}</span>`;
      }
    },
    {
      headerName: 'Return / Due',
      field: 'expectedReturnDate',
      flex: 0.95,
      minWidth: 112,
      valueGetter: (p: any) => {
        const d = p.data;
        if (!d) return '';
        return d.source === 'INVENTORY' ? (d.expectedReturnDate || '') : (d.returnDate || '');
      },
      cellRenderer: (params: any) => {
        const d = params.data;
        if (!params.value && d?.status !== 'ACTIVE') return '<span class="inv-muted">-</span>';
        if (!params.value) return '<span class="inv-muted">No due date</span>';
        const overdue = this.isOverdueRow(d);
        const dateHtml = this.fmtDate(params.value);
        return overdue
          ? `<div class="due-stack"><span>${dateHtml}</span><span class="badge-overdue-mini">OVERDUE</span></div>`
          : `<span class="inv-date-text">${dateHtml}</span>`;
      }
    },
    {
      headerName: 'Status',
      field: 'status',
      flex: 0.95,
      minWidth: 116,
      cellRenderer: (params: any) => {
        const d = params.data || {};
        const active = d.status === 'ACTIVE';
        const overdue = this.isOverdueRow(d);
        const statusClass = overdue ? 'status-overdue' : (active ? 'status-assigned' : 'status-returned');
        const label = overdue ? 'OVERDUE' : (active ? 'ASSIGNED' : 'RETURNED');
        let extra = '';
        if (d.source === 'INVENTORY' && Number(d.returnedQty) > 0) {
          extra = `<div class="ret-mini">${d.returnedQty} returned</div>`;
        }
        return `
          <div class="asg-status-cell">
            <span class="status-round ${statusClass}">
              <span class="status-dot"></span>
              ${label}
            </span>
            ${extra}
          </div>
        `;
      }
    },
    {
      headerName: 'Actions',
      field: 'actions',
      width: 76,
      minWidth: 72,
      maxWidth: 84,
      sortable: false,
      filter: false,
      pinned: 'right',
      cellRenderer: AssetActionCellRendererComponent,
      cellRendererParams: {
        onViewDetails: (row: any) => this.openAssignmentDetail(row),
        onEdit: (row: any) => this.openEditAssignment(row),
        canEdit: (row: any) => !!row && row.source === 'ASSET' && row.status === 'ACTIVE' && this.isAdmin(),
        editLabel: 'Edit assignment',
        onReturn: (row: any) => {
          if (row.status !== 'ACTIVE' || !this.isAdmin()) return;
          if (row.source === 'INVENTORY') {
            const txn = this.inventoryAssignments().find((t: any) => t.id === row.id);
            if (txn) this.openInvReturnModal(txn);
          } else {
            this.openReturnModal(row.id);
          }
        },
        canReturn: (row: any) => !!row && row.status === 'ACTIVE' && this.can('RETURN'),
        returnLabel: 'Return assignment',
        onDelete: (row: any) => this.deleteAssignment(row),
        canDelete: (row: any) => !!row && row.source === 'ASSET' && row.status === 'ACTIVE' && this.isSuperAdmin(),
        deleteLabel: 'Delete assignment'
      }
    }
  ];

  // AG Grid Hardware Requests Columns
  requestsColDefs: ColDef[] = [
    {
      headerName: 'Requested By',
      field: 'employee',
      valueFormatter: (p) => p.value ? (p.value.lastName ? `${p.value.firstName} ${p.value.lastName}` : p.value.firstName) : '',
      flex: 1.4,
      cellStyle: { display: 'flex', alignItems: 'center', lineHeight: 'normal' },
      cellRenderer: (params: any) => {
        const emp = params.data?.employee;
        if (!emp) return '-';
        const initial = emp.firstName ? emp.firstName.charAt(0).toUpperCase() : 'U';
        const avatarUrl = emp.avatarUrl || emp.user?.avatarUrl;
        const dept = [emp.employeeCode, emp.designation?.name || emp.department?.name].filter(Boolean).join(' · ') || 'Employee';

        const avatarHtml = avatarUrl
            ? `<img src="${avatarUrl}" class="grid-person-avatar" />`
            : `<div class="avatar-circle-sm">${initial}</div>`;
        const profileUrl = emp.id ? `/employees/${emp.id}/profile` : '';

        return `
          <div class="cell-user-avatar-row">
            ${avatarHtml}
            <div class="user-text-stack">
              ${profileUrl ? `<a class="cell-title-bold profile-name-link" href="${profileUrl}" target="_blank" rel="noopener" onclick="event.stopPropagation()" title="Open profile">${emp.firstName} ${emp.lastName}</a>` : `<div class="cell-title-bold">${emp.firstName} ${emp.lastName}</div>`}
              <div class="user-dept">${dept}</div>
            </div>
          </div>
        `;
      }
    },
    {
      headerName: 'Request Details & Category',
      field: 'reason',
      flex: 1.75,
      valueGetter: (p: any) => `${p.data?.subject || ''} ${p.data?.reason || ''} ${this.catLabel(p.data?.category)} ${p.data?.requestDetails?.subcategory || ''}`.trim(),
      cellStyle: { display: 'flex', alignItems: 'center', lineHeight: 'normal' },
      cellRenderer: (params: any) => {
        if (!params.data) return '-';
        const catClass = getCategoryClass(params.data.category);
        const catText = this.escapeHtml(this.catLabel(params.data.category) || params.data.category || 'Other');
        const sub = params.data.requestDetails?.subcategory
          ? `<span class="req-subcat-pill">${this.escapeHtml(params.data.requestDetails.subcategory)}</span>`
          : '';
        const title = this.escapeHtml(params.data.subject || params.data.reason || 'Hardware Request');
        return `
          <div class="request-summary">
            <div class="request-summary-title" title="${title}">${title}</div>
            <div class="request-summary-meta">
              <span class="cat-badge ${catClass}">${catText}</span>
              ${sub}
              <span class="request-type-label">${this.escapeHtml((params.data.requestType || 'NEW_DEVICE').replace('_', ' '))}</span>
            </div>
          </div>
        `;
      }
    },
    {
      headerName: 'Urgency',
      field: 'urgency',
      flex: 0.9,
      cellStyle: { display: 'flex', alignItems: 'center', lineHeight: 'normal' },
      cellRenderer: (params: any) => {
        const u = params.value || 'MEDIUM';
        const urgencyClass = getUrgencyClass(u);
        return `<span class="badge-condition ${urgencyClass}">${u}</span>`;
      }
    },
    {
      headerName: 'Attachments',
      field: 'images',
      flex: 1.1,
      minWidth: 130,
      cellStyle: { display: 'flex', alignItems: 'center', lineHeight: 'normal' },
      cellRenderer: (params: any) => {
        let imgs: string[] = [];
        if (params.value) {
          try {
            imgs = typeof params.value === 'string' ? JSON.parse(params.value) : params.value;
          } catch (e) { imgs = []; }
        }
        if (!imgs || imgs.length === 0) return '<span class="inv-muted">No photos</span>';

        return `
          <div class="cell-user-avatar-row grid-attachment-trigger" title="Click to view full photos">
            <img src="${imgs[0]}" class="grid-attachment-thumb" />
            <span class="grid-attachment-count">${imgs.length} photo(s)</span>
          </div>
        `;
      },
      onCellClicked: (params: any) => {
        let imgs: string[] = [];
        if (params.value) {
          try {
            imgs = typeof params.value === 'string' ? JSON.parse(params.value) : params.value;
          } catch (e) { imgs = []; }
        }
        if (imgs && imgs.length > 0) {
          this.openImageViewer(imgs, 0);
        }
      }
    },
    {
      headerName: 'Submitted Date',
      field: 'createdAt',
      flex: 1,
      cellStyle: { display: 'flex', alignItems: 'center', lineHeight: 'normal' },
      valueFormatter: (params: any) => params.value ? this.fmtDate(params.value) : '-'
    },
    {
      headerName: 'Status',
      field: 'status',
      flex: 1.2,
      cellStyle: { display: 'flex', alignItems: 'center', lineHeight: 'normal' },
      cellRenderer: (params: any) => {
        const s = params.value || 'PENDING';
        const statusClass = getStatusClass(s);
        const reasonHtml = s === 'REJECTED' && params.data?.rejectionReason
          ? `<div class="grid-reject-reason" title="${params.data.rejectionReason}">Reason: ${params.data.rejectionReason}</div>`
          : '';
        return `
          <div class="cell-stacked">
            <span class="status-round ${statusClass}">
              <span class="status-dot"></span>
              ${s}
            </span>
            ${reasonHtml}
          </div>
        `;
      }
    },
    {
      headerName: 'Actions',
      field: 'actions',
      width: 90,
      sortable: false,
      filter: false,
      pinned: 'right',
      cellRenderer: AssetActionCellRendererComponent,
      cellRendererParams: {
        editLabel: 'Edit Request',
        canEdit: (data: HardwareRequest) => this.isSuperAdmin() || (data.status === 'PENDING' && this.isSelfRequest(data)),
        onEdit: (data: HardwareRequest) => this.openEditRequestDrawer(data),
        canCancel: (data: HardwareRequest) => data.status === 'PENDING' && this.isSelfRequest(data),
        onCancel: (data: HardwareRequest) => this.cancelRequest(data.id),
        deleteLabel: 'Delete Request',
        canDelete: () => this.isSuperAdmin(),
        onDelete: (data: HardwareRequest) => this.deleteHardwareRequest(data),
        canApprove: (data: HardwareRequest) => data.status === 'PENDING' && this.isAdmin() && (!this.isSelfRequest(data) || this.isSuperAdmin()),
        onApprove: (data: HardwareRequest) => {
          if (data.status === 'PENDING' && this.isAdmin()) {
            this.openFulfillModal(data.id);
          }
        },
        canReject: (data: HardwareRequest) => data.status === 'PENDING' && this.isAdmin() && (!this.isSelfRequest(data) || this.isSuperAdmin()),
        onReject: (data: HardwareRequest) => {
          if (data.status === 'PENDING' && this.isAdmin()) {
            this.openRejectModal(data.id);
          }
        }
      }
    }
  ];

  /** Same code the Add Item form gives a category ("Pantry Items" -> PANTRY_ITEMS). */
  private catCode(label: string): string { return String(label || '').toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_|_$/g, ''); }

  inventoryOptionsRaw = signal<any[]>([]);
  @ViewChild('optionDialog') optionDialog?: InventoryOptionDialogComponent;
  /** Which form field the add-window is filling. */
  private optionTarget: 'CATEGORY' | 'SUBCATEGORY' | 'BRAND' | 'VENDOR' = 'CATEGORY';

  /** "+ Add …" in the item form opens the Inventory Setup window on top (21 Nov 2026). */
  openOptionDialog(type: 'CATEGORY' | 'SUBCATEGORY' | 'BRAND' | 'VENDOR') {
    if (!this.need('ADD')) return;
    this.optionTarget = type;
    const currentLabel = this.inventoryCategories().find(c => c.value === this.invItemForm.category)?.label || '';
    this.optionDialog?.open(type, {
      categories: this.inventoryCategories().map(c => c.label),
      parent: type === 'SUBCATEGORY' ? currentLabel : '',
      existing: this.inventoryOptionsRaw(),
    });
  }

  onOptionSaved(o: { type: string; name: string; parent: string }) {
    this.loadInventoryOptions();
    if (o.type === 'CATEGORY') {
      const value = this.catCode(o.name);
      this.customInventoryCategories.update(list => list.some(c => c.value === value) ? list : [...list, { value, label: o.name }]);
      this.invItemForm.category = value; this.onCategoryChange();
    } else if (o.type === 'SUBCATEGORY') {
      const value = this.catCode(o.parent);
      this.customInventorySubcategories.update(m => ({ ...m, [value]: [...new Set([...(m[value] || []), o.name])] }));
      if (this.invItemForm.category !== value) {
        this.customInventoryCategories.update(list => list.some(c => c.value === value) ? list : [...list, { value, label: o.parent }]);
        this.invItemForm.category = value; this.onCategoryChange();
      }
      this.invItemForm.subcategory = o.name;
    } else if (o.type === 'BRAND') {
      this.customInventoryBrands.update(v => v.includes(o.name) ? v : [...v, o.name]);
      (this.invItemForm as any).brand = o.name;
    } else {
      this.customInventoryVendors.update(v => v.includes(o.name) ? v : [...v, o.name]);
      (this.invItemForm as any).supplier = o.name;
    }
    this.toast.success(`${o.name} added`);
  }

  /** Shared Inventory Setup lists (21 Nov 2026): feed the Add Item dropdowns. */
  loadInventoryOptions() {
    this.assetService.getInventoryOptions().subscribe({
      next: (opts) => {
        const active = (opts || []).filter(o => o.isActive !== false);
        this.allInventoryOptions.set(opts || []);
        this.inactiveStorageOffices.set((opts || []).filter(o => o.type === 'OFFICE' && o.isActive === false).map(o => o.name));
        this.inventoryOptionsRaw.set(active);
        const cats = active.filter(o => o.type === 'CATEGORY').map(o => ({ value: this.catCode(o.name), label: o.name }));
        this.customInventoryCategories.set(cats.filter((c, i) => c.value && cats.findIndex(x => x.value === c.value) === i));
        const subs: Record<string, string[]> = {};
        for (const o of active.filter(o => o.type === 'SUBCATEGORY')) {
          const k = this.catCode(o.parent); (subs[k] = subs[k] || []).push(o.name);
        }
        this.customInventorySubcategories.set(subs);
        this.customInventoryBrands.set(active.filter(o => o.type === 'BRAND').map(o => o.name));
        this.customInventoryVendors.set(active.filter(o => o.type === 'VENDOR').map(o => o.name));
      },
      error: () => undefined,
    });
  }

  private saveInventoryOption(type: 'CATEGORY' | 'SUBCATEGORY' | 'BRAND' | 'VENDOR' | 'OFFICE', name: string, parent = '') {
    this.assetService.createInventoryOption({ type, name, parent }).subscribe({ next: () => this.loadInventoryOptions(), error: () => undefined });
  }

  ngOnInit() {
    this.loadMyAssetAccess();
    this.loadInventoryOptions();
    // Point 19 (26 Nov 2026): /assets/inventory?item=<id> opens that item, so a
    // name opened in a new tab lands on the item.
    const linkedItem = Number(this.route.snapshot.queryParamMap.get('item'));
    if (linkedItem > 0) setTimeout(() => this.openItemDetail(linkedItem), 0);
    const setUserAndLoadPerms = (user: any) => {
      this.currentUser.set(user);
      if (!this.isAdmin()) {
        // Non-admin roles: check which sub-tabs are permitted
        this.permissionsService.getAllPermissions(user?.role || 'EMPLOYEE').subscribe(perms => {
          const has = (mod: string) => perms.some(p => p.module === mod && (p.action === 'VIEW' || p.action === 'MANAGE'));
          this.canViewInventory.set(has('assets/inventory'));
          this.canViewAssignments.set(has('assets/assignments'));
          this.canViewRequests.set(has('assets/requests'));

          // Redirect away from the active tab if it's now forbidden
          const active = this.activeTab();
          if (active === 'inventory' && !this.canViewInventory()) {
            const fallback = this.canViewAssignments() ? 'assignments' : this.canViewRequests() ? 'requests' : null;
            if (fallback) this.setTab(fallback as any);
          } else if (active === 'assignments' && !this.canViewAssignments()) {
            const fallback = this.canViewInventory() ? 'inventory' : this.canViewRequests() ? 'requests' : null;
            if (fallback) this.setTab(fallback as any);
          }
        });
      }
    };

    const user = this.authService.currentUser();
    if (user) {
      setUserAndLoadPerms(user);
    } else {
      this.authService.getMe().subscribe(u => setUserAndLoadPerms(u));
    }

    this.route.params.subscribe(params => {
      if (params['tab']) {
        this.activeTab.set(params['tab'] as 'inventory' | 'assignments' | 'requests');
      }
    });

    this.route.queryParams.subscribe(params => {
      const setup = params['setup'];
      if (!['category', 'brand', 'subcategory', 'vendor'].includes(setup)) return;
      this.activeTab.set('inventory');
      this.openAddItemModal();
      if (setup === 'category') this.startAddingInventoryCategory();
      if (setup === 'brand') this.startAddingInventoryBrand();
      if (setup === 'subcategory') this.startAddingInventorySubcategory();
      if (setup === 'vendor') this.startAddingInventoryVendor();
    });

    this.loadAllData();
  }

  setTab(tab: 'inventory' | 'assignments' | 'requests') {
    this.activeTab.set(tab);
    this.router.navigate(['/assets', tab]);
  }

  onHardwareRequestRowClicked(event: any) {
    if (!event?.data) return;
    this.selectedRequest.set(event.data);
    this.isRequestDetailOpen.set(true);
  }

  closeRequestDetail() {
    this.isRequestDetailOpen.set(false);
    this.selectedRequest.set(null);
  }

  requestImages(request: HardwareRequest): string[] {
    if (!request?.images) return [];
    try { return typeof request.images === 'string' ? JSON.parse(request.images) : request.images; } catch { return []; }
  }

  loadAllData() {
    this.loadInventory();
    this.assetService.getAllAssets().subscribe(res => this.assets.set(res));
    
    this.assignmentsLoading.set(true);
    this.assetService.getAssignments().subscribe({
      next: res => this.assignments.set(res),
      complete: () => this.assignmentsLoading.set(false),
      error: () => this.assignmentsLoading.set(false)
    });
    
    this.assetService.getInventoryAssignments().subscribe(res => this.inventoryAssignments.set(res));
    
    this.requestsLoading.set(true);
    this.assetService.getHardwareRequests().subscribe({
      next: res => this.requests.set(res),
      complete: () => this.requestsLoading.set(false),
      error: () => this.requestsLoading.set(false)
    });
    
    this.employeeService.getEmployeesBasicList().subscribe(res => this.employees.set(res));
    this.assetService.getCategories().subscribe(res => this.customCategories.set(res || []));
  }

  onCategorySelected(value: string | null) {
    if (value === ADD_NEW_CATEGORY_ID) {
      this.newCategoryName.set('');
      this.isAddCategoryModalOpen.set(true);
      return;
    }
    if (!value) return; // category is required; ignore the select's clear option
    this.assetForm.category = value;
  }

  confirmAddCategory() {
    const name = this.newCategoryName().trim();
    if (!name) {
      this.toast.error('Please enter a category name');
      return;
    }
    const code = name.toUpperCase();
    this.assetForm.category = code;
    if (!this.customCategories().includes(code) && !this.standardCategories.some(s => s.id === code)) {
      this.customCategories.update(list => [...list, code]);
    }
    this.isAddCategoryModalOpen.set(false);
  }

  // 1. Asset Drawer Actions
  openAddAssetDrawer() {
    this.assetForm = {
      id: 0,
      assetTag: '',
      name: '',
      category: 'LAPTOP',
      quantity: 1,
      brand: '',
      model: '',
      serialNumber: '',
      purchaseDate: new Date().toISOString().split('T')[0],
      cost: 0,
      warrantyExpiry: '',
      images: [],
      location: '',
      notes: '',
      tags: [],
      status: 'AVAILABLE',
      ram: '',
      storage: '',
      processor: ''
    };
    this.tagInput = '';
    this.assetFormErrors = {};
    this.isAssetDrawerOpen.set(true);
  }

  openEditAssetDrawer(asset: Asset) {
    if (!this.need('EDIT')) return;
    let tags: string[] = [];
    if (asset.tags) {
      try {
        tags = typeof asset.tags === 'string' ? JSON.parse(asset.tags) : asset.tags;
      } catch (e) { tags = []; }
    }
    this.assetForm = {
      id: asset.id,
      assetTag: asset.assetTag,
      name: asset.name,
      category: asset.category,
      quantity: asset.quantity ?? 1,
      brand: asset.brand || '',
      model: asset.model || '',
      serialNumber: asset.serialNumber || '',
      purchaseDate: asset.purchaseDate ? asset.purchaseDate.split('T')[0] : '',
      cost: asset.cost || 0,
      warrantyExpiry: asset.warrantyExpiry ? asset.warrantyExpiry.split('T')[0] : '',
      images: asset.images ? [...asset.images] : [],
      location: asset.location || '',
      notes: asset.notes || '',
      tags: tags,
      status: asset.status,
      ram: asset.ram || '',
      storage: asset.storage || '',
      processor: asset.processor || ''
    };
    this.tagInput = '';
    this.assetFormErrors = {};
    this.isAssetDrawerOpen.set(true);
  }

  addTag() {
    const value = this.tagInput.trim();
    if (!value) return;
    if (!this.assetForm.tags.includes(value)) {
      this.assetForm.tags.push(value);
    }
    this.tagInput = '';
  }

  removeTag(index: number) {
    this.assetForm.tags.splice(index, 1);
  }

  /** Images still uploading on the Add Asset form (26 Nov 2026): shown as
      loading tiles, and Save waits for them. */
  pendingAssetUploads = signal(0);

  onFileSelected(event: any) {
    const files: FileList = event.target.files;
    if (!files || files.length === 0) return;

    if (files.length > this.maxUploadFiles) {
      this.toast.error(`You can upload a maximum of ${this.maxUploadFiles} images at a time. Please remove ${files.length - this.maxUploadFiles} file(s) and try again.`);
      event.target.value = '';
      return;
    }

    Array.from(files).forEach(file => {
      if (file.size > this.maxUploadFileSizeBytes) {
        this.toast.error(`"${file.name}" is too large (${this.formatFileSize(file.size)}). Maximum allowed size is ${this.maxUploadFileSizeMb}MB.`);
        return;
      }

      this.pendingAssetUploads.update(n => n + 1);
      this.uploadService.uploadFile(file).subscribe({
        next: (res) => {
          if (res?.url) {
            this.assetForm.images.push(res.url);
            this.toast.success(`Image uploaded`);
          }
        },
        error: (err) => this.toast.error(this.getUploadErrorMessage(err, file.name))
      }).add(() => this.pendingAssetUploads.update(n => Math.max(0, n - 1)));
    });
    event.target.value = '';
  }

  loadInventory() {
    this.inventoryLoading.set(true);
    this.assetService.getInventoryPurchases().subscribe({ next: rows => this.inventoryPurchases.set(rows) });
    // Who holds each item, for the Stock overview "Assigned to" column (26 Nov 2026).
    this.assetService.getInventoryAssignments().subscribe({ next: rows => this.inventoryAssignments.set(rows), error: () => {} });
    this.assetService.getInventoryItems().subscribe({
      next: res => {
        this.inventoryItems.set(res);
        this.inventoryLoading.set(false);
      },
      error: () => {
        this.toast.error('Failed to load inventory');
        this.inventoryLoading.set(false);
      }
    });
  }

  private formatFileSize(bytes: number): string {
    if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)}MB`;
    return `${Math.ceil(bytes / 1024)}KB`;
  }

  private getUploadErrorMessage(err: any, fileName: string): string {
    if (err?.status === 0) {
      return `Failed to upload "${fileName}": network error. Check your connection and try again.`;
    }
    if (err?.status === 413) {
      return `"${fileName}" is too large. Maximum allowed size is ${this.maxUploadFileSizeMb}MB.`;
    }
    const backendMessage = err?.error?.message;
    if (backendMessage) {
      return `Failed to upload "${fileName}": ${Array.isArray(backendMessage) ? backendMessage.join(', ') : backendMessage}`;
    }
    return `Failed to upload "${fileName}". Please try again.`;
  }

  /** Reload inventory list + refresh detail modal if open */
  refreshInventoryData() {
    this.loadInventory();
    const openId = this.detailItemId();
    if (openId != null) {
      this.loadItemTransactions(openId);
    }
    this.assetService.getInventoryAssignments().subscribe(res => this.inventoryAssignments.set(res));
  }

  removeImage(index: number) {
    this.assetForm.images.splice(index, 1);
  }

  saveAsset() {
    if (this.pendingAssetUploads() > 0) { this.toast.info('Wait for the images to finish uploading.'); return; }
    this.validateAssetForm();
    if (Object.keys(this.assetFormErrors).length > 0) {
      this.toast.error('Please fix the highlighted fields below.');
      this.focusFirstAssetError();
      return;
    }
    if (this.isSaving) return;
    this.isSaving = true;

    if (this.assetForm.id > 0) {
      this.assetService.updateAsset(this.assetForm.id, this.assetForm).subscribe({
        next: () => {
          this.isSaving = false;
          this.toast.success('Asset updated successfully');
          this.isAssetDrawerOpen.set(false);
          this.loadAllData();
        },
        error: (err) => {
          this.isSaving = false;
          this.toast.error(err.error?.message || 'Failed to update asset');
        }
      });
    } else {
      this.assetService.createAsset(this.assetForm).subscribe({
        next: () => {
          this.isSaving = false;
          this.toast.success('Asset created successfully');
          this.isAssetDrawerOpen.set(false);
          this.loadAllData();
        },
        error: (err) => {
          this.isSaving = false;
          this.toast.error(err.error?.message || 'Failed to create asset');
        }
      });
    }
  }

  // ==========================================
  // ITEM DETAIL MODAL
  // ==========================================
  openItemDetail(itemId: number) {
    this.detailItemId.set(itemId);
    this.loadItemUnits(itemId);
    this.detailTab.set('ALL');
    this.isItemDetailOpen.set(true);
    this.loadItemTransactions(itemId);
  }

  loadItemTransactions(itemId: number) {
    this.detailLoading.set(true);
    this.assetService.getInventoryTransactions(itemId).subscribe({
      next: res => {
        this.detailTxns.set(res);
        this.detailLoading.set(false);
      },
      error: () => {
        this.toast.error('Failed to load transaction history');
        this.detailLoading.set(false);
      }
    });
  }

  closeItemDetail() {
    this.isItemDetailOpen.set(false);
    this.detailItemId.set(null);
    this.detailTxns.set([]);
  }

  openDetailThenAssign(itemId: number) {
    if (!this.need('ASSIGN')) return;
    this.openItemDetail(itemId);
    setTimeout(() => this.openInvAssignModal(), 50);
  }

  invRestockErrors: Record<string, string> = {};
  private readonly restockFieldOrder = ['quantity', 'purchaseDate', 'supplier', 'unitCost'];

  get invRestockTotalCostPreview(): number {
    const qty = Number(this.invRestockForm?.quantity);
    const cost = Number(this.invRestockForm?.unitCost);
    if (!Number.isFinite(qty) || qty <= 0 || !Number.isFinite(cost) || cost < 0) return 0;
    return qty * cost;
  }

  get invRestockTodayYmd(): string {
    return this.toYmdDate(new Date());
  }

  get restockVendorSelectOptions(): SearchableSelectOption[] {
    const base = this.inventoryVendorSelectOptions();
    const cur = (this.invRestockForm?.supplier || '').trim();
    if (cur && !base.some(o => String(o.id).toLowerCase() === cur.toLowerCase())) {
      return [{ id: cur, name: cur }, ...base];
    }
    return base;
  }

  clearRestockError(field: string) {
    if (this.invRestockErrors[field]) delete this.invRestockErrors[field];
    this.invRestockError.set('');
  }

  resetRestockUnitCost() {
    const item = this.selectedItem();
    if (!item) return;
    this.invRestockForm.unitCost = item.unitCost || 0;
    this.clearRestockError('unitCost');
  }

  openInvRestockModal() {
    if (!this.need('STOCK')) return;
    const item = this.selectedItem();
    if (!item) return;
    this.invRestockForm = {
      quantity: null,
      purchaseDate: this.toYmdDate(new Date()),
      supplier: item.supplier || '',
      unitCost: item.unitCost || 0,
      notes: '',
      unitNumbersText: '',
      unitRows: [{ no: '', serial: '' }]
    };
    this.invRestockErrors = {};
    this.invRestockError.set('');
    this.isInvRestockOpen.set(true);
  }

  get restockPriceMismatch(): boolean {
    const item = this.selectedItem();
    if (!item) return false;
    const raw = this.invRestockForm?.unitCost;
    if (raw === null || raw === undefined || String(raw).trim() === '') return false;
    return Math.abs(Number(raw) - Number(item.unitCost)) > 0.0001;
  }

  /** #13: existing item with the same name + category (+ brand when both have one). */
  get invDuplicateItem(): InventoryItem | null {
    const f = this.invItemForm;
    if (f.id != null) return null;
    const name = String(f.name || '').trim().toLowerCase();
    if (name.length < 2) return null;
    const brand = String(f.brand || '').trim().toLowerCase();
    return this.inventoryItems().find(i =>
      String(i.name || '').trim().toLowerCase() === name &&
      i.category === f.category &&
      (!brand || !i.brand || String(i.brand).trim().toLowerCase() === brand)) || null;
  }

  /** "Add stock instead": close the new-item form and open restock for the match. */
  restockDuplicate() {
    const dup = this.invDuplicateItem;
    if (!dup) return;
    this.isInvItemFormOpen.set(false);
    this.openRestockForItem(dup.id);
  }

  openRestockForItem(itemId: number) {
    if (!this.need('STOCK')) return;
    this.detailItemId.set(itemId);
    this.loadItemUnits(itemId);
    this.openInvRestockModal();
  }

  private validateInvRestockForm(): boolean {
    const item = this.selectedItem();
    if (!item) return false;
    const f = this.invRestockForm;
    const errors: Record<string, string> = {};

    const rawQty = f.quantity;
    const qty = Number(rawQty);
    if (rawQty === null || rawQty === undefined || String(rawQty).trim() === '') {
      errors['quantity'] = 'Please enter the quantity to add.';
    } else if (!Number.isFinite(qty) || qty < 1 || !Number.isInteger(qty)) {
      errors['quantity'] = 'Enter a valid whole number (at least 1).';
    }

    const dateStr = (f.purchaseDate || '').trim();
    const todayYmd = this.toYmdDate(new Date());
    if (!dateStr) {
      errors['purchaseDate'] = 'Please select the purchase date.';
    } else if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr) || Number.isNaN(new Date(`${dateStr}T00:00:00`).getTime())) {
      errors['purchaseDate'] = 'Enter a valid purchase date.';
    } else if (dateStr > todayYmd) {
      errors['purchaseDate'] = 'Purchase date cannot be in the future.';
    }

    const rawCost = f.unitCost;
    if (rawCost === null || rawCost === undefined || String(rawCost).trim() === '' || Number.isNaN(Number(rawCost)) || Number(rawCost) < 0) {
      errors['unitCost'] = 'Enter a valid cost per item.';
    }

    this.invRestockErrors = errors;
    return Object.keys(errors).length === 0;
  }

  private focusFirstRestockError() {
    const firstField = this.restockFieldOrder.find((field) => !!this.invRestockErrors[field]);
    if (!firstField) return;
    setTimeout(() => {
      const container = document.querySelector(`[data-restock-field="${firstField}"]`) as HTMLElement | null;
      if (!container) return;
      container.scrollIntoView({ behavior: 'smooth', block: 'center' });
      const focusable = container.querySelector('input:not([disabled]), textarea:not([disabled]), select:not([disabled]), .select-trigger, button') as HTMLElement | null;
      focusable?.focus();
    }, 40);
  }

  submitInvRestock() {
    const item = this.selectedItem();
    if (!item || this.invRestockSubmitting()) return;
    this.invRestockError.set('');

    if (!this.validateInvRestockForm()) {
      this.focusFirstRestockError();
      return;
    }

    const quantity = Number(this.invRestockForm.quantity);
    this.invRestockSubmitting.set(true);
    const unitNumbers = this.hasUnits(item)
      ? (this.invRestockForm.unitRows || []).map((r: any) => ({ no: String(r.no || '').trim(), serial: String(r.serial || '').trim() || undefined })).filter((r: any) => r.no)
      : undefined;
    const { unitNumbersText, unitRows, ...restockData } = this.invRestockForm;
    this.assetService.addInventoryPurchase(item.id, { ...restockData, quantity, unitNumbers }).subscribe({
      next: () => {
        this.toast.success(`${quantity} ${item.unit} added to ${item.name}`);
        this.loadItemUnits(item.id);
        this.invRestockSubmitting.set(false);
        this.invRestockErrors = {};
        this.isInvRestockOpen.set(false);
        this.refreshInventoryData();
      },
      error: (err) => {
        const msg = err.error?.message || 'Could not add stock. Please review and try again.';
        this.invRestockError.set(msg);
        if (/price|cost/i.test(msg)) {
          this.invRestockErrors = { ...this.invRestockErrors, unitCost: msg };
          this.focusFirstRestockError();
        } else if (/quantity|unit/i.test(msg)) {
          this.invRestockErrors = { ...this.invRestockErrors, quantity: msg };
          this.focusFirstRestockError();
        } else if (/date/i.test(msg)) {
          this.invRestockErrors = { ...this.invRestockErrors, purchaseDate: msg };
          this.focusFirstRestockError();
        }
        this.invRestockSubmitting.set(false);
      }
    });
  }

  // ==========================================
  // ADD / EDIT INVENTORY ITEM
  // ==========================================
  openAddItemModal() {
    if (!this.need('ADD')) return;
    this.invItemForm = this.emptyItemForm();
    this.storageFilledFrom = null;
    this.inventoryFormErrors = {};
    this.inventoryFormStep.set(1);
    this.isInvItemFormOpen.set(true);
  }

  openEditItemModal(item: InventoryItem) {
    if (!this.need('EDIT')) return;
    const storage = this.parseStorageLocation(item.location);
    this.storageFilledFrom = null;
    this.invItemForm = {
      imageUrls: [...((item as any).imageUrls || [])],
      id: item.id,
      name: item.name,
      category: item.category,
      subcategory: this.inventoryPurchase(item).subcategory || '',
      itemType: item.itemType,
      brand: item.brand || '',
      unit: item.unit || 'units',
      quantity: this.inventoryPurchase(item).unitCount,
      itemsPerUnit: this.inventoryPurchase(item).itemsPerUnit,
      purchaseMode: this.inventoryPurchase(item).purchaseMode,
      pricePerQty: this.inventoryPurchase(item).pricePerQty,
      orderedQty: this.inventoryPurchase(item).orderedQty,
      lowStockEnabled: this.inventoryPurchase(item).lowStockAt != null,
      lowStockAt: this.inventoryPurchase(item).lowStockAt,
      monthlyLimit: item.monthlyLimit ?? null,
      ...this.inventoryAmc(item),
      totalPurchaseAmount: this.inventoryPurchase(item).totalAmount,
      unitCost: item.unitCost,
      purchaseDate: item.purchaseDate ? new Date(item.purchaseDate).toISOString().split('T')[0] : '',
      supplier: item.supplier || '',
      batchNumber: item.batchNumber || '',
      expiryDate: item.expiryDate ? new Date(item.expiryDate).toISOString().split('T')[0] : '',
      noExpiry: !item.expiryDate,
      office: storage.office,
      storageAddress1: storage.address1,
      storageAddress2: storage.address2,
      storageAddress3: storage.address3,
      keepLocation: this.purchaseRaw(item)?.keepLocation === true,
      trackVersions: (this.purchaseRaw(item)?.units?.length || 0) > 0,
      unitRows: [{ no: '', serial: '' }],
      model: item.model || '',
      serialNumber: item.serialNumber || '',
      warrantyExpiry: item.warrantyExpiry ? new Date(item.warrantyExpiry).toISOString().split('T')[0] : '',
      notes: this.inventoryNotes(item)
    };
    this.inventoryFormErrors = {};
    this.inventoryFormStep.set(1);
    this.isInvItemFormOpen.set(true);
  }

  private officeOptionsCache: { key: string; list: SearchableSelectOption[] } = { key: '', list: [] };
  /** Setup offices + the office already saved on the item being edited. */
  inventoryOfficeSelectOptions(): SearchableSelectOption[] {
    const names = [...this.inventoryOffices()];
    const current = String(this.invItemForm?.office || '').trim();
    if (current && !names.some(n => n.toLowerCase() === current.toLowerCase())) names.push(current);
    const key = names.join('|');
    if (key !== this.officeOptionsCache.key) this.officeOptionsCache = { key, list: names.map(o => ({ id: o, name: o })) };
    return this.officeOptionsCache.list;
  }

  private readonly inventoryFieldStepMap: Record<string, 1 | 2 | 3 | 4> = {
    category: 1,
    name: 1,
    quantity: 2,
    totalPurchaseAmount: 2,
    pricePerQty: 2,
    orderedQty: 2,
    lowStockAt: 4,
    monthlyLimit: 4,
    amcStart: 4,
    amcEnd: 4,
    amcCost: 4,
    itemsPerUnit: 2,
    purchaseDate: 2,
    office: 3,
    expiryDate: 4,
    warrantyExpiry: 4,
  };

  private readonly inventoryFieldOrder = [
    'category',
    'name',
    'quantity',
    'orderedQty',
    'lowStockAt',
    'monthlyLimit',
    'amcStart',
    'amcEnd',
    'amcCost',
    'pricePerQty',
    'totalPurchaseAmount',
    'itemsPerUnit',
    'purchaseDate',
    'office',
    'expiryDate',
    'warrantyExpiry',
  ];

  stepHasError(step: 1 | 2 | 3 | 4): boolean {
    return Object.keys(this.inventoryFormErrors).some(
      (field) => !!this.inventoryFormErrors[field] && this.inventoryFieldStepMap[field] === step,
    );
  }

  goToInventoryFormStep(target: 1 | 2 | 3 | 4) {
    const current = this.inventoryFormStep();
    if (target === current) return;
    if (target > current) {
      if (!this.validateInventoryStep(current)) {
        this.focusFirstInventoryError(current);
        return;
      }
    }
    this.inventoryFormStep.set(target);
  }

  private validateInventoryStep(step: 1 | 2 | 3 | 4): boolean {
    const f = this.invItemForm;
    if (step === 1) {
      delete this.inventoryFormErrors['category'];
      delete this.inventoryFormErrors['name'];
      if (!f.category) this.inventoryFormErrors['category'] = 'Please select a category.';
      const trimmedName = String(f.name || '').trim();
      // Item Name is optional (24 Nov 2026): blank uses Sub Category, else Category.
      if (trimmedName && trimmedName.length < 2) this.inventoryFormErrors['name'] = 'Item name must be at least 2 characters.';
      return !this.inventoryFormErrors['category'] && !this.inventoryFormErrors['name'];
    }
    if (step === 2) {
      delete this.inventoryFormErrors['quantity'];
      delete this.inventoryFormErrors['totalPurchaseAmount'];
      delete this.inventoryFormErrors['pricePerQty'];
      delete this.inventoryFormErrors['itemsPerUnit'];
      if (f.id == null && (f.quantity == null || Number(f.quantity) < 1 || !Number.isInteger(Number(f.quantity)))) {
        this.inventoryFormErrors['quantity'] = 'Enter a whole number of units (at least 1).';
      }
      if (f.pricePerQty == null || String(f.pricePerQty).trim() === '' || Number.isNaN(Number(f.pricePerQty)) || Number(f.pricePerQty) < 0) {
        this.inventoryFormErrors['pricePerQty'] = 'Enter a valid price (0 or more).';
      }
      if (f.purchaseMode !== 'BOX') f.itemsPerUnit = 1;
      delete this.inventoryFormErrors['orderedQty'];
      if (f.orderedQty != null && String(f.orderedQty).trim() !== '' && (!Number.isInteger(Number(f.orderedQty)) || Number(f.orderedQty) < 1)) {
        this.inventoryFormErrors['orderedQty'] = 'Enter a whole number (at least 1) or leave blank.';
      }
      if (f.id == null && f.purchaseMode === 'BOX' && (f.itemsPerUnit == null || !Number.isInteger(Number(f.itemsPerUnit)) || Number(f.itemsPerUnit) < 1)) {
        this.inventoryFormErrors['itemsPerUnit'] = 'Enter how many pieces are in each box (at least 1).';
      }
      delete this.inventoryFormErrors['unitRows'];
      if (f.trackVersions && !this.itemHadVersions) {
        const nos = (f.unitRows || []).map((r: any) => String(r.no || '').trim()).filter(Boolean);
        const dup = nos.find((n: string, i: number) => nos.indexOf(n) !== i);
        if (!nos.length) this.inventoryFormErrors['unitRows'] = 'Enter at least one version.';
        else if (dup) this.inventoryFormErrors['unitRows'] = `Version ${dup} is entered twice.`;
        else if (f.id != null && nos.length !== Number(f.quantity)) this.inventoryFormErrors['unitRows'] = `Enter exactly ${f.quantity} version(s) — one for each unit in stock.`;
      }
      return !this.inventoryFormErrors['quantity'] && !this.inventoryFormErrors['orderedQty'] && !this.inventoryFormErrors['pricePerQty'] && !this.inventoryFormErrors['itemsPerUnit'] && !this.inventoryFormErrors['unitRows'];
    }
    if (step === 4) {
      delete this.inventoryFormErrors['lowStockAt'];
      delete this.inventoryFormErrors['monthlyLimit'];
      if (f.monthlyLimit != null && String(f.monthlyLimit).trim() !== '' && (!Number.isInteger(Number(f.monthlyLimit)) || Number(f.monthlyLimit) < 1)) {
        this.inventoryFormErrors['monthlyLimit'] = 'Enter a whole number (at least 1) or leave blank.';
      }
      for (const k of ['amcStart', 'amcEnd', 'amcCost']) delete this.inventoryFormErrors[k];
      if (this.showDurableFields && f.amcEnabled) {
        if (!f.amcStart) this.inventoryFormErrors['amcStart'] = 'Enter the AMC start date.';
        if (!f.amcEnd) this.inventoryFormErrors['amcEnd'] = 'Enter the AMC end date.';
        else if (f.amcStart && f.amcEnd < f.amcStart) this.inventoryFormErrors['amcEnd'] = 'AMC end date cannot be before the start date.';
        if (f.amcCost != null && String(f.amcCost).trim() !== '' && Number(f.amcCost) < 0) this.inventoryFormErrors['amcCost'] = 'Cost cannot be negative.';
      }
      if (f.lowStockEnabled && (!Number.isInteger(Number(f.lowStockAt)) || Number(f.lowStockAt) < 1)) {
        this.inventoryFormErrors['lowStockAt'] = 'Enter the alert level (a whole number, at least 1).';
      }
      delete this.inventoryFormErrors['expiryDate'];
      delete this.inventoryFormErrors['warrantyExpiry'];
      if (f.itemType === 'CONSUMABLE' && !f.noExpiry && !f.expiryDate) {
        this.inventoryFormErrors['expiryDate'] = 'Enter an expiry date or check "No expiry date".';
      } else if (!f.noExpiry && f.expiryDate && f.purchaseDate && f.expiryDate < f.purchaseDate) {
        this.inventoryFormErrors['expiryDate'] = 'Expiry date cannot be earlier than the purchase date.';
      }
      if (this.showDurableFields && f.warrantyExpiry && f.purchaseDate && f.warrantyExpiry < f.purchaseDate) {
        this.inventoryFormErrors['warrantyExpiry'] = 'Warranty expiry cannot be earlier than the purchase date.';
      }
      return !this.inventoryFormErrors['expiryDate'] && !this.inventoryFormErrors['warrantyExpiry'] && !this.inventoryFormErrors['lowStockAt'] && !this.inventoryFormErrors['monthlyLimit'] && !this.inventoryFormErrors['amcStart'] && !this.inventoryFormErrors['amcEnd'] && !this.inventoryFormErrors['amcCost'];
    }
    return true;
  }

  private focusFirstInventoryError(preferredStep?: 1 | 2 | 3 | 4) {
    const firstField =
      (preferredStep
        ? this.inventoryFieldOrder.find(
            (field) => this.inventoryFieldStepMap[field] === preferredStep && !!this.inventoryFormErrors[field],
          )
        : undefined) ||
      this.inventoryFieldOrder.find((field) => !!this.inventoryFormErrors[field]);

    if (!firstField) return;
    const targetStep = this.inventoryFieldStepMap[firstField] || 1;
    if (this.inventoryFormStep() !== targetStep) {
      this.inventoryFormStep.set(targetStep);
    }

    setTimeout(() => {
      const container = document.querySelector(`[data-inv-field="${firstField}"]`) as HTMLElement | null;
      if (!container) return;
      container.scrollIntoView({ behavior: 'smooth', block: 'center' });
      const focusable = container.querySelector('input:not([disabled]), textarea:not([disabled]), select:not([disabled]), .select-trigger, button') as HTMLElement | null;
      focusable?.focus();
    }, 50);
  }

  nextInventoryFormStep() {
    const step = this.inventoryFormStep();
    if (!this.validateInventoryStep(step)) {
      this.focusFirstInventoryError(step);
      return;
    }
    if (step < 4) this.inventoryFormStep.set((step + 1) as 1 | 2 | 3 | 4);
  }

  previousInventoryFormStep() {
    const step = this.inventoryFormStep();
    if (step > 1) this.inventoryFormStep.set((step - 1) as 1 | 2 | 3 | 4);
  }

  clearInventoryError(field: string) {
    if (this.inventoryFormErrors[field]) delete this.inventoryFormErrors[field];
  }

  private validateInventoryForm(): boolean {
    this.inventoryFormErrors = {};
    const ok1 = this.validateInventoryStep(1);
    const ok2 = this.validateInventoryStep(2);
    const ok4 = this.validateInventoryStep(4);
    if (!ok1 || !ok2 || !ok4) {
      this.focusFirstInventoryError();
      return false;
    }
    return true;
  }

  // ── Item images (21 Nov 2026) ──
  uploadingImages = signal(false);
  /** How many item images are still uploading, for the loading tiles (26 Nov 2026). */
  pendingItemUploads = signal(0);
  onItemImagesSelected(ev: Event) {
    const input = ev.target as HTMLInputElement;
    const files = Array.from(input.files || []); input.value = '';
    const room = 10 - (this.invItemForm.imageUrls?.length || 0);
    const pick = files.filter(f => f.type.startsWith('image/')).slice(0, room);
    const tooBig = pick.filter(f => f.size > 5 * 1024 * 1024);
    if (tooBig.length) this.toast.error(`${tooBig.length} image(s) over 5 MB were skipped`);
    const ok = pick.filter(f => f.size <= 5 * 1024 * 1024);
    if (files.length > room) this.toast.error('Up to 10 images per item');
    if (!ok.length) return;
    this.uploadingImages.set(true);
    this.pendingItemUploads.update(n => n + ok.length);
    let left = ok.length;
    for (const f of ok) {
      const fd = new FormData(); fd.append('file', f);
      this.http.post<{ url: string }>(`${environment.apiUrl}/upload`, fd).subscribe({
        next: (r) => { if (r?.url) this.invItemForm.imageUrls = [...(this.invItemForm.imageUrls || []), r.url]; },
        error: () => this.toast.error(`Could not upload ${f.name}`),
      }).add(() => {
        this.pendingItemUploads.update(n => Math.max(0, n - 1));
        if (--left <= 0) this.uploadingImages.set(false);
      });
    }
  }
  removeItemImage(i: number) { this.invItemForm.imageUrls = (this.invItemForm.imageUrls || []).filter((_: any, j: number) => j !== i); }
  makeCoverImage(i: number) { const a = [...(this.invItemForm.imageUrls || [])]; const [x] = a.splice(i, 1); this.invItemForm.imageUrls = [x, ...a]; }
  openImage(url: string) { window.open(url, '_blank', 'noopener'); }

  /** Name used when Item Name is left blank: Sub Category, else Category. */
  get invNameFallback(): string {
    const f = this.invItemForm;
    const cat = this.inventoryCategories().find(c => c.value === f.category)?.label || f.category;
    return String(f.subcategory || '').trim() || String(cat || '').trim();
  }

  /** Box purchases (26 Nov 2026): the rate can be typed per box or per piece;
      the form always stores the box rate. */
  rateBasis: 'box' | 'piece' = 'box';
  setRateBasis(b: 'box' | 'piece') { this.rateBasis = b; }
  rateInput(): number | null {
    const f = this.invItemForm;
    if (f.pricePerQty == null || f.pricePerQty === '') return null;
    if (f.purchaseMode !== 'BOX' || this.rateBasis === 'box') return f.pricePerQty;
    const per = Number(f.itemsPerUnit) || 1;
    return Math.round((Number(f.pricePerQty) / per) * 100) / 100;
  }
  onRateInput(v: any) {
    const f = this.invItemForm;
    if (v === null || v === '' || v === undefined) f.pricePerQty = null;
    else if (f.purchaseMode === 'BOX' && this.rateBasis === 'piece') f.pricePerQty = Math.round(Number(v) * (Number(f.itemsPerUnit) || 1) * 100) / 100;
    else f.pricePerQty = v;
    this.clearInventoryError('pricePerQty');
  }

  saveInventoryItem(addAnother = false) {
    if (this.uploadingImages()) { this.toast.info('Wait for the images to finish uploading.'); return; }
    const f = this.invItemForm;
    if (!this.validateInventoryForm()) return;

    const payload: any = {
      name: f.name.trim() || this.invNameFallback,
      category: f.category,
      itemType: f.itemType,
      brand: f.brand,
      unit: f.unit,
      unitCost: this.invCostPerItemPreview,
      purchaseDate: f.purchaseDate || null,
      supplier: f.supplier,
      batchNumber: f.batchNumber,
      expiryDate: f.noExpiry ? null : (f.expiryDate || null),
      location: this.formatStorageLocation(),
      model: this.showDurableFields ? f.model : null,
      serialNumber: this.showDurableFields ? f.serialNumber : null,
      warrantyExpiry: this.showDurableFields ? (f.warrantyExpiry || null) : null,
      notes: this.notesWithPurchaseBreakdown(f.notes),
      imageUrls: f.imageUrls || []
    };

    this.savingItem.set(true);
    if (f.id != null) {
      delete payload.quantity;
      this.assetService.updateInventoryItem(f.id, payload).subscribe({
        next: () => {
          this.toast.success('Item updated successfully');
          this.savingItem.set(false);
          this.isInvItemFormOpen.set(false);
          this.refreshInventoryData();
        },
        error: (err) => {
          this.toast.error(err.error?.message || 'Failed to update item');
          this.savingItem.set(false);
        }
      });
    } else {
      payload.quantity = this.invTotalQuantityPreview;
      this.assetService.createInventoryItem(payload).subscribe({
        next: () => {
          this.toast.success('Item added to inventory');
          this.savingItem.set(false);
          this.refreshInventoryData();
          if (addAnother) {
            // #13: keep the bill context (vendor, date, office) for the next line item.
            // 26 Nov 2026: also keep how it was bought (box / carton + pieces each).
            const keep: any = { supplier: f.supplier, purchaseDate: f.purchaseDate, office: f.office };
            if (f.purchaseMode === 'BOX' && !f.trackVersions) { keep.purchaseMode = 'BOX'; keep.itemsPerUnit = f.itemsPerUnit; }
            this.storageFilledFrom = null;
    this.invItemForm = { ...this.emptyItemForm(), ...keep };
            this.inventoryFormErrors = {};
            setTimeout(() => document.querySelector('.inventory-item-form-body')?.scrollTo({ top: 0, behavior: 'smooth' }), 0);
          } else {
            this.isInvItemFormOpen.set(false);
          }
        },
        error: (err) => {
          this.toast.error(err.error?.message || 'Failed to create item');
          this.savingItem.set(false);
        }
      });
    }
  }

  inventoryPurchase(item: InventoryItem): { unitCount: number; itemsPerUnit: number; purchaseMode: 'UNIT' | 'BOX'; pricePerQty: number; orderedQty: number; lowStockAt: number | null; totalAmount: number; subcategory?: string } {
    const match = String(item.notes || '').match(/\[\[inventory-purchase:(.*?)\]\]\s*$/s);
    if (match) {
      try {
        const data = JSON.parse(match[1]);
        return {
          unitCount: Number(data.unitCount) || item.quantity || 0,
          itemsPerUnit: Number(data.itemsPerUnit) || 1,
          purchaseMode: data.purchaseMode === 'BOX' || (!data.purchaseMode && Number(data.itemsPerUnit) > 1) ? 'BOX' : 'UNIT',
          lowStockAt: Number(data.lowStockAt) > 0 ? Math.floor(Number(data.lowStockAt)) : null,
          orderedQty: Number(data.orderedQty) || Number(data.unitCount) || item.quantity || 0,
          pricePerQty: data.pricePerQty != null ? Number(data.pricePerQty) : ((Number(data.totalAmount) || 0) / ((Number(data.unitCount) || item.quantity) || 1)),
          totalAmount: Number(data.totalAmount) || item.totalValue || 0,
          subcategory: typeof data.subcategory === 'string' ? data.subcategory : ''
        };
      } catch { /* fall through to legacy values */ }
    }
    return { unitCount: item.quantity || 0, itemsPerUnit: 1, purchaseMode: 'UNIT', pricePerQty: item.unitCost || 0, orderedQty: item.quantity || 0, lowStockAt: null, totalAmount: item.totalValue || 0, subcategory: '' };
  }

  /** Initial purchase amount plus every restock (restocks are locked to the item's unit cost). */
  inventoryTotalPaid(item: InventoryItem): number {
    const restocked = this.inventoryPurchases()
      .filter(tx => tx.itemId === item.id && tx.purpose !== 'Initial Purchase')
      .reduce((sum, tx) => sum + (Number(tx.quantity) || 0) * this.txnUnitPrice(tx as any, item), 0);
    return this.inventoryPurchase(item).totalAmount + restocked;
  }

  /** #11: AMC details saved in the item's purchase note. */
  inventoryAmc(item: InventoryItem) {
    const empty = { amcEnabled: false, amcVendor: '', amcStart: '', amcEnd: '', amcCost: null as number | null, amcContractUrl: '', amcContractName: '' };
    const match = String(item.notes || '').match(/\[\[inventory-purchase:(.*?)\]\]\s*$/s);
    if (!match) return empty;
    try {
      const a = JSON.parse(match[1])?.amc;
      if (!a) return empty;
      return { amcEnabled: true, amcVendor: a.vendor || '', amcStart: a.start || '', amcEnd: a.end || '', amcCost: a.cost ?? null, amcContractUrl: a.contractUrl || '', amcContractName: a.contractName || '' };
    } catch { return empty; }
  }

  /** Days until AMC ends (negative = expired), or null when no AMC. */
  amcDaysLeft(item: InventoryItem): number | null {
    const a = this.inventoryAmc(item);
    if (!a.amcEnabled || !a.amcEnd) return null;
    const end = new Date(`${a.amcEnd}T00:00:00`); const today = new Date(); today.setHours(0, 0, 0, 0);
    return Math.round((end.getTime() - today.getTime()) / 86400000);
  }

  amcContractUploading = signal(false);
  onAmcContractSelected(event: Event) {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;
    if (file.size > this.maxUploadFileSizeBytes) {
      this.toast.error(`"${file.name}" is too large. Maximum allowed size is ${this.maxUploadFileSizeMb}MB.`);
      input.value = '';
      return;
    }
    this.amcContractUploading.set(true);
    this.uploadService.uploadFile(file).subscribe({
      next: (res) => {
        if (res?.url) {
          this.invItemForm.amcContractUrl = res.url;
          this.invItemForm.amcContractName = file.name;
          this.toast.success('AMC contract uploaded');
        }
        this.amcContractUploading.set(false);
      },
      error: (err) => { this.toast.error(this.getUploadErrorMessage(err, file.name)); this.amcContractUploading.set(false); },
    });
    input.value = '';
  }

  inventoryNotes(item: InventoryItem): string {
    return String(item.notes || '').replace(/\s*\[\[inventory-purchase:.*?\]\]\s*$/s, '').trim();
  }

  private notesWithPurchaseBreakdown(notes: string): string {
    const userNotes = String(notes || '').trim();
    const data = JSON.stringify({
      unitCount: Number(this.invItemForm.quantity) || 0,
      itemsPerUnit: Number(this.invItemForm.itemsPerUnit) || 1,
      purchaseMode: this.invItemForm.purchaseMode === 'BOX' ? 'BOX' : 'UNIT',
      pricePerQty: Number(this.invItemForm.pricePerQty) || 0,
      orderedQty: Number(this.invItemForm.orderedQty) || Number(this.invItemForm.quantity) || 0,
      amc: this.showDurableFields && this.invItemForm.amcEnabled ? {
        vendor: String(this.invItemForm.amcVendor || '').trim(),
        start: this.invItemForm.amcStart || '',
        end: this.invItemForm.amcEnd || '',
        cost: Number(this.invItemForm.amcCost) || 0,
        contractUrl: this.invItemForm.amcContractUrl || '',
        contractName: this.invItemForm.amcContractName || '',
      } : null,
      monthlyLimit: Number(this.invItemForm.monthlyLimit) > 0 ? Math.floor(Number(this.invItemForm.monthlyLimit)) : null,
      lowStockAt: this.invItemForm.lowStockEnabled && Number(this.invItemForm.lowStockAt) > 0 ? Math.floor(Number(this.invItemForm.lowStockAt)) : null,
      totalAmount: this.invTotalCostPreview,
      subcategory: String(this.invItemForm.subcategory || '').trim(),
      units: this.unitsForSave(),
      keepLocation: !!this.invItemForm.keepLocation && !!this.formatStorageLocation()
    });
    return `${userNotes}${userNotes ? '\n' : ''}[[inventory-purchase:${data}]]`;
  }

  private validateAssetForm() {
    this.assetFormErrors = {};

    if (!this.assetForm.name?.trim()) {
      this.assetFormErrors.name = 'Asset name is required.';
    }

    const qty = Number(this.assetForm.quantity);
    if (this.assetForm.quantity == null || isNaN(qty) || qty < 1) {
      this.assetFormErrors.quantity = 'Quantity must be at least 1.';
    }

    const cost = Number(this.assetForm.cost);
    if (!isNaN(cost) && cost < 0) {
      this.assetFormErrors.cost = 'Cost cannot be negative.';
    }
  }

  clearAssetError(field: keyof AssetFormErrors) {
    if (this.assetFormErrors[field]) {
      delete this.assetFormErrors[field];
    }
  }

  private focusFirstAssetError() {
    const order: (keyof AssetFormErrors)[] = ['name', 'quantity', 'cost'];
    const first = order.find(k => !!this.assetFormErrors[k]);
    if (!first) return;

    setTimeout(() => {
      const el = document.getElementById(`asset-field-${first}`);
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        const input = el.querySelector('input, select, textarea') as HTMLElement | null;
        input?.focus({ preventScroll: true });
      }
    }, 60);
  }

  deleteAsset(asset: Asset) {
    if (!this.need('DELETE')) return;
    if (asset.status === 'ASSIGNED') {
      this.toast.error('Deletion blocked due to active assignment. Must archive or return first.');
      return;
    }
    if (!confirm(`Are you sure you want to delete ${asset.name} from inventory?`)) return;
    this.assetService.deleteAsset(asset.id).subscribe({
      next: () => {
        this.toast.success('Asset deleted');
        this.loadAllData();
      },
      error: (err) => this.toast.error(err.error?.message || 'Failed to delete asset')
    });
  }

  deleteInventoryItem(item: InventoryItem) {
    if (!this.need('DELETE')) return;
    if ((item.netAssigned || 0) > 0) {
      this.toast.error(`${item.netAssigned} unit(s) still assigned. Record returns before deleting.`);
      return;
    }
    if (!confirm(`Delete "${item.name}" and its full transaction history? This cannot be undone.`)) return;
    this.assetService.deleteInventoryItem(item.id).subscribe({
      next: () => {
        this.toast.success('Item deleted');
        if (this.detailItemId() === item.id) this.closeItemDetail();
        this.refreshInventoryData();
      },
      error: (err) => this.toast.error(err.error?.message || 'Failed to delete item')
    });
  }

  setItemStatus(item: InventoryItem, status: 'ACTIVE' | 'IN_REPAIR' | 'RETIRED') {
    if (!this.need('EDIT')) return;
    this.assetService.setInventoryItemStatus(item.id, status).subscribe({
      next: () => {
        this.toast.success(status === 'IN_REPAIR' ? 'Marked under repair' : status === 'RETIRED' ? 'Item retired' : 'Item marked active');
        this.refreshInventoryData();
      },
      error: (err) => this.toast.error(err.error?.message || 'Failed to update status')
    });
  }

  // ==========================================
  // ASSIGN UNITS (+ button)
  // ==========================================
  invAssignErrors: Record<string, string> = {};
  private readonly assignFieldOrder = [
    'employeeId',
    'assigneeText',
    'clientName',
    'companyName',
    'clientEmail',
    'clientPhone',
    'quantity',
    'date',
    'expectedReturnDate'
  ];

  assignEmployeeOptions = computed<SearchableSelectOption[]>(() =>
    (this.employees() || []).map((emp: any) => {
      const fullName = `${emp.firstName || ''} ${emp.lastName || ''}`.trim() || emp.email || `Employee #${emp.id}`;
      const initials = fullName.split(/\s+/).filter(Boolean).slice(0, 2).map((p: string) => p[0]).join('').toUpperCase() || 'EM';
      const dept = emp.department?.name || emp.designation?.name || 'Employee';
      const code = emp.employeeCode ? `#${emp.employeeCode}` : '';
      return {
        id: emp.id,
        name: fullName,
        subtitle: code ? `${dept} · ${code}` : dept,
        avatarUrl: emp.avatarUrl || undefined,
        avatarText: emp.avatarUrl ? undefined : initials
      };
    })
  );

  floor(n: number): number { return Math.floor(n); }

  /** #8: units in one box for this item (1 when bought per unit). */
  /** Why "by box" is off for an item (26 Nov 2026). */
  boxOffReason(item: InventoryItem | null | undefined): string {
    return this.assignUnitsPerBox(item) > 1 ? '' : 'Boxes are off: this item was bought as single pieces, so it has no box size. Pick "Box / carton" when stocking to give it out by box.';
  }
  assignUnitsPerBox(item: InventoryItem | null | undefined): number {
    if (!item) return 1;
    const p = this.inventoryPurchase(item);
    return p.purchaseMode === 'BOX' ? Math.max(1, p.itemsPerUnit) : 1;
  }
  /** Units actually issued: boxes × units per box when issuing by box. */
  get invAssignUnits(): number {
    const qty = Number(this.invAssignForm.quantity) || 0;
    return this.invAssignForm.issueBy === 'BOX' ? qty * this.assignUnitsPerBox(this.selectedItem()) : qty;
  }

  get invAssignRemainingPreview(): number | null {
    const item = this.selectedItem();
    const qty = this.invAssignUnits;
    if (!item || !qty || !Number.isFinite(qty) || qty < 1) return null;
    return item.available - qty;
  }

  private toYmdDate(val: any): string {
    if (!val) return '';
    if (typeof val === 'string' && /^\d{4}-\d{2}-\d{2}/.test(val)) return val.slice(0, 10);
    const d = new Date(val);
    if (Number.isNaN(d.getTime())) return '';
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }

  setAssignMode(mode: 'EMPLOYEE' | 'LOCATION' | 'CLIENT') {
    this.invAssignForm.mode = mode;
    ['employeeId', 'assigneeText', 'clientName', 'companyName', 'clientEmail', 'clientPhone'].forEach(k => delete this.invAssignErrors[k]);
    this.invAssignError.set('');
  }

  clearAssignError(field: string) {
    if (this.invAssignErrors[field]) delete this.invAssignErrors[field];
    this.invAssignError.set('');
  }

  onAssignDateChange() {
    this.clearAssignError('date');
    const f = this.invAssignForm;
    if (f.date && f.expectedReturnDate && f.expectedReturnDate < f.date) {
      this.invAssignErrors['expectedReturnDate'] = 'Expected return date cannot be before the assignment date.';
    } else if (this.invAssignErrors['expectedReturnDate']) {
      delete this.invAssignErrors['expectedReturnDate'];
    }
  }

  onExpectedReturnDateChange() {
    this.clearAssignError('expectedReturnDate');
    const f = this.invAssignForm;
    if (f.expectedReturnDate && f.date && f.expectedReturnDate < f.date) {
      this.invAssignErrors['expectedReturnDate'] = 'Expected return date cannot be before the assignment date.';
    }
  }

  private validateInvAssignForm(): boolean {
    const item = this.selectedItem();
    if (!item) return false;
    const f = this.invAssignForm;
    const errors: Record<string, string> = {};

    // 1. Recipient validation
    if (f.mode === 'EMPLOYEE') {
      if (!f.employeeId) errors['employeeId'] = 'Please select an employee to assign this item to.';
    } else if (f.mode === 'LOCATION') {
      if (!f.assigneeText?.trim()) errors['assigneeText'] = 'Please enter a person name or location.';
    } else if (f.mode === 'CLIENT') {
      if (!f.clientName?.trim()) errors['clientName'] = 'Please enter the client contact name.';
      if (!f.companyName?.trim()) errors['companyName'] = 'Please enter the client company name.';
      if (f.clientEmail?.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(f.clientEmail.trim())) {
        errors['clientEmail'] = 'Enter a valid email address (e.g. name@company.com).';
      }
      if (f.clientPhone?.trim() && f.clientPhone.replace(/\D/g, '').length < 7) {
        errors['clientPhone'] = 'Enter a valid phone number (at least 7 digits).';
      }
    }

    // 2. Quantity validation
    const rawQty = f.quantity;
    const qty = Number(rawQty);
    if (rawQty === null || rawQty === undefined || String(rawQty).trim() === '') {
      errors['quantity'] = 'Please enter the quantity to assign.';
    } else if (!Number.isFinite(qty) || qty < 1 || !Number.isInteger(qty)) {
      errors['quantity'] = 'Enter a valid whole number (at least 1).';
    } else if (this.invAssignUnits > item.available) {
      errors['quantity'] = f.issueBy === 'BOX'
        ? `Cannot assign ${qty} box(es) = ${this.invAssignUnits} units: only ${item.available} available.`
        : `Cannot assign ${qty}: only ${item.available} ${item.unit || 'unit(s)'} available.`;
    }

    // 3. Assignment Date validation
    const dateStr = (f.date || '').trim();
    if (!dateStr) {
      errors['date'] = 'Please select an assignment date.';
    } else if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr) || Number.isNaN(new Date(`${dateStr}T00:00:00`).getTime())) {
      errors['date'] = 'Enter a valid assignment date.';
    } else if (item.purchaseDate) {
      const purchaseYmd = this.toYmdDate(item.purchaseDate);
      if (purchaseYmd && dateStr < purchaseYmd) {
        errors['date'] = `Assignment date cannot be earlier than the purchase date (${this.fmtDate(item.purchaseDate)}).`;
      }
    }

    // 4. Expected Return Date validation (optional, validated when entered)
    const retStr = (f.expectedReturnDate || '').trim();
    if (retStr) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(retStr) || Number.isNaN(new Date(`${retStr}T00:00:00`).getTime())) {
        errors['expectedReturnDate'] = 'Enter a valid expected return date.';
      } else if (dateStr && !errors['date'] && retStr < dateStr) {
        errors['expectedReturnDate'] = 'Expected return date cannot be before the assignment date.';
      }
    }

    // Point 7 (26 Nov 2026): a return date is required unless "No return date" is ticked.
    if (!f.noReturnDate && !retStr && !errors['expectedReturnDate']) {
      errors['expectedReturnDate'] = 'Pick the expected return date, or tick "No return date".';
    }
    if (f.noReturnDate) delete errors['expectedReturnDate'];

    this.invAssignErrors = errors;
    return Object.keys(errors).length === 0;
  }

  private focusFirstAssignError() {
    const firstField = this.assignFieldOrder.find((field) => !!this.invAssignErrors[field]);
    if (!firstField) return;
    setTimeout(() => {
      const container = document.querySelector(`[data-assign-field="${firstField}"]`) as HTMLElement | null;
      if (!container) return;
      container.scrollIntoView({ behavior: 'smooth', block: 'center' });
      const focusable = container.querySelector('input:not([disabled]), textarea:not([disabled]), select:not([disabled]), .select-trigger, button') as HTMLElement | null;
      focusable?.focus();
    }, 40);
  }

  openInvAssignModal() {
    if (!this.need('ASSIGN')) return;
    const item = this.selectedItem();
    if (!item) return;
    if (item.available <= 0) {
      this.toast.error(`No units of "${item.name}" available to assign`);
      return;
    }
    this.invAssignForm = {
      mode: 'EMPLOYEE',
      employeeId: null,
      assigneeText: '',
      clientName: '',
      companyName: '',
      clientEmail: '',
      clientPhone: '',
      quantity: null,
      issueBy: 'UNIT',
      date: this.toYmdDate(new Date()),
      assignmentLocation: '',
      expectedReturnDate: '',
      purpose: '',
      assignmentImageUrl: '',
      unitNo: ''
    };
    this.loadItemUnits(item.id);
    if (this.hasUnits(item)) this.invAssignForm.quantity = 1;
    this.invAssignErrors = {};
    this.invAssignError.set('');
    this.isInvAssignOpen.set(true);
  }

  submitInvAssign() {
    const item = this.selectedItem();
    if (!item || this.invAssignSubmitting() || this.invAssignImageUploading()) return;
    this.invAssignError.set('');

    if (!this.validateInvAssignForm()) {
      this.focusFirstAssignError();
      return;
    }

    const f = this.invAssignForm;
    const qty = this.invAssignUnits;

    const payload: any = {
      quantity: qty,
      issueBy: f.issueBy === 'BOX' ? 'BOX' : 'UNIT',
      date: f.date || this.toYmdDate(new Date()),
      purpose: f.purpose,
      assignmentLocation: f.assignmentLocation?.trim() || undefined,
      assignmentImageUrl: f.assignmentImageUrl || undefined,
      unitNo: f.unitNo || undefined,
      clientDetails: f.mode === 'CLIENT'
        ? [
            `Client contact: ${f.clientName.trim()}`,
            `Company: ${f.companyName.trim()}`,
            f.clientEmail?.trim() ? `Email: ${f.clientEmail.trim()}` : '',
            f.clientPhone?.trim() ? `Phone: ${f.clientPhone.trim()}` : ''
          ].filter(Boolean).join(' | ')
        : undefined
    };
    if (f.mode === 'EMPLOYEE') payload.employeeId = Number(f.employeeId);
    else payload.assigneeText = f.mode === 'CLIENT'
      ? `Client: ${f.clientName.trim()} · ${f.companyName.trim()}`
      : f.assigneeText.trim();

    payload.expectedReturnDate = f.expectedReturnDate || null;

    this.invAssignSubmitting.set(true);
    this.assetService.assignInventoryItem(item.id, payload).subscribe({
      next: () => {
        this.toast.success(`${qty} ${item.unit || 'unit(s)'} of "${item.name}" assigned`);
        this.loadItemUnits(item.id);
        this.invAssignSubmitting.set(false);
        this.invAssignErrors = {};
        this.isInvAssignOpen.set(false);
        this.refreshInventoryData();
      },
      error: (err) => {
        const msg = err.error?.message || 'Failed to assign item. Please review the form and try again.';
        this.invAssignError.set(msg);
        if (/quantity|available|stock/i.test(msg)) {
          this.invAssignErrors = { ...this.invAssignErrors, quantity: msg };
          this.focusFirstAssignError();
        } else if (/return/i.test(msg)) {
          this.invAssignErrors = { ...this.invAssignErrors, expectedReturnDate: msg };
          this.focusFirstAssignError();
        } else if (/date/i.test(msg)) {
          this.invAssignErrors = { ...this.invAssignErrors, date: msg };
          this.focusFirstAssignError();
        } else if (/employee/i.test(msg)) {
          this.invAssignErrors = { ...this.invAssignErrors, employeeId: msg };
          this.focusFirstAssignError();
        }
        this.invAssignSubmitting.set(false);
      }
    });
  }

  onInvAssignmentImageSelected(event: Event) {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      this.toast.error('Please choose an image file');
      input.value = '';
      return;
    }
    if (file.size > this.maxUploadFileSizeBytes) {
      this.toast.error(`"${file.name}" is too large. Maximum allowed size is ${this.maxUploadFileSizeMb}MB.`);
      input.value = '';
      return;
    }
    this.invAssignImageUploading.set(true);
    this.uploadService.uploadFile(file).subscribe({
      next: (res) => {
        if (res?.url) {
          this.invAssignForm.assignmentImageUrl = res.url;
          this.toast.success('Assignment photo uploaded');
        }
        this.invAssignImageUploading.set(false);
      },
      error: (err) => {
        this.toast.error(this.getUploadErrorMessage(err, file.name));
        this.invAssignImageUploading.set(false);
      }
    });
    input.value = '';
  }

  removeInvAssignmentImage() {
    this.invAssignForm.assignmentImageUrl = '';
  }

  // ==========================================
  // RETURN UNITS
  // ==========================================
  openInvReturnModal(txn: InventoryTransaction) {
    if (!this.need('RETURN')) return;
    const max = this.outstandingOf(txn);
    if (max <= 0) {
      this.toast.info('This assignment has been fully returned');
      return;
    }
    this.invReturnTarget.set(txn);
    this.invReturnMax.set(max);
    this.invReturnForm = {
      quantity: max,
      returnDate: new Date().toISOString().split('T')[0],
      conditionOnReturn: 'GOOD',
      notes: ''
    };
    this.invReturnError.set('');
    this.isInvReturnOpen.set(true);
  }

  submitInvReturn() {
    const target = this.invReturnTarget();
    if (!target) return;
    const qty = Number(this.invReturnForm.quantity);

    if (!qty || qty < 1 || !Number.isInteger(qty)) {
      this.invReturnError.set('Enter a valid whole-number quantity');
      return;
    }
    if (qty > this.invReturnMax()) {
      this.invReturnError.set(`Only ${this.invReturnMax()} unit(s) are outstanding on this assignment`);
      return;
    }

    this.invReturnSubmitting.set(true);
    this.assetService.returnInventoryUnits(target.id, {
      quantity: qty,
      returnDate: this.invReturnForm.returnDate || new Date().toISOString().split('T')[0],
      conditionOnReturn: this.invReturnForm.conditionOnReturn,
      notes: this.invReturnForm.notes
    }).subscribe({
      next: () => {
        this.toast.success(`${qty} unit(s) returned to stock`);
        this.invReturnSubmitting.set(false);
        this.isInvReturnOpen.set(false);
        this.refreshInventoryData();
      },
      error: (err) => {
        this.invReturnError.set(err.error?.message || 'Failed to record return');
        this.invReturnSubmitting.set(false);
      }
    });
  }

  // ==========================================
  // CONSUME / EXPIRE / ADJUST
  // ==========================================
  openInvConsumeModal() {
    if (!this.need('STOCK')) return;
    const item = this.selectedItem();
    if (!item) return;
    if (item.itemType !== 'CONSUMABLE') {
      this.toast.error('Consumption applies to consumable items only');
      return;
    }
    if (item.available <= 0) {
      this.toast.error('No units available to consume');
      return;
    }
    this.invConsumeForm = { quantity: null, date: new Date().toISOString().split('T')[0], purpose: '' };
    this.invConsumeError.set('');
    this.isInvConsumeOpen.set(true);
  }

  submitInvConsume() {
    const item = this.selectedItem();
    if (!item) return;
    const qty = Number(this.invConsumeForm.quantity);
    if (!qty || qty < 1 || !Number.isInteger(qty)) {
      this.invConsumeError.set('Enter a valid whole-number quantity');
      return;
    }
    if (qty > item.available) {
      this.invConsumeError.set(`Cannot consume ${qty}: only ${item.available} unit(s) available`);
      return;
    }

    this.invConsumeSubmitting.set(true);
    this.assetService.consumeInventoryItem(item.id, {
      quantity: qty,
      date: this.invConsumeForm.date,
      purpose: this.invConsumeForm.purpose
    }).subscribe({
      next: () => {
        this.toast.success(`${qty} unit(s) recorded as consumed`);
        this.invConsumeSubmitting.set(false);
        this.isInvConsumeOpen.set(false);
        this.refreshInventoryData();
      },
      error: (err) => {
        this.invConsumeError.set(err.error?.message || 'Failed to record consumption');
        this.invConsumeSubmitting.set(false);
      }
    });
  }

  openInvExpireModal() {
    if (!this.need('STOCK')) return;
    const item = this.selectedItem();
    if (!item) return;
    if (item.available <= 0) {
      this.toast.error('No units available to mark expired');
      return;
    }
    this.invExpireForm = {
      quantity: item.available,
      date: new Date().toISOString().split('T')[0],
      reason: ''
    };
    this.invExpireError.set('');
    this.isInvExpireOpen.set(true);
  }

  submitInvExpire() {
    const item = this.selectedItem();
    if (!item) return;
    const qty = Number(this.invExpireForm.quantity);
    if (!qty || qty < 1 || !Number.isInteger(qty)) {
      this.invExpireError.set('Enter a valid whole-number quantity');
      return;
    }
    if (qty > item.available) {
      this.invExpireError.set(`Only ${item.available} unit(s) available`);
      return;
    }

    this.invExpireSubmitting.set(true);
    this.assetService.expireInventoryItem(item.id, {
      quantity: qty,
      date: this.invExpireForm.date,
      reason: this.invExpireForm.reason
    }).subscribe({
      next: () => {
        this.toast.success(`${qty} unit(s) marked as expired`);
        this.invExpireSubmitting.set(false);
        this.isInvExpireOpen.set(false);
        this.refreshInventoryData();
      },
      error: (err) => {
        this.invExpireError.set(err.error?.message || 'Failed to record expiry');
        this.invExpireSubmitting.set(false);
      }
    });
  }

  openInvAdjustModal() {
    if (!this.need('STOCK')) return;
    const item = this.selectedItem();
    if (!item) return;
    this.invAdjustForm = { delta: null, reason: '' };
    this.invAdjustError.set('');
    this.isInvAdjustOpen.set(true);
  }

  submitInvAdjust() {
    const item = this.selectedItem();
    if (!item) return;
    const delta = Number(this.invAdjustForm.delta);
    if (!delta || !Number.isInteger(delta)) {
      this.invAdjustError.set('Enter a non-zero whole number (use minus for removal)');
      return;
    }
    if (delta < 0 && Math.abs(delta) > item.available) {
      this.invAdjustError.set(`Only ${item.available} unit(s) available to remove`);
      return;
    }

    this.invAdjustSubmitting.set(true);
    this.assetService.adjustInventoryStock(item.id, {
      delta,
      reason: this.invAdjustForm.reason
    }).subscribe({
      next: () => {
        this.toast.success(`Stock adjusted by ${delta > 0 ? '+' : ''}${delta}`);
        this.invAdjustSubmitting.set(false);
        this.isInvAdjustOpen.set(false);
        this.refreshInventoryData();
      },
      error: (err) => {
        this.invAdjustError.set(err.error?.message || 'Failed to adjust stock');
        this.invAdjustSubmitting.set(false);
      }
    });
  }

  // ==========================================
  // CSV IMPORT
  // ==========================================
  onImportFileSelected(event: any) {
    if (!this.need('STOCK')) return;
    const file: File = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    if (!file.name.toLowerCase().endsWith('.csv')) {
      this.toast.error('Please upload a .csv file');
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      try {
        const rows = this.parseCsvText(String(reader.result || ''));
        if (rows.length === 0) {
          this.toast.error('No valid rows found. Use the template format.');
          return;
        }
        this.importing.set(true);
        this.assetService.importInventoryItems(rows).subscribe({
          next: (res) => {
            this.importing.set(false);
            if (res.created > 0) {
              this.toast.success(`Imported ${res.created} item(s)` + (res.failed ? `, ${res.failed} failed` : ''));
            } else {
              this.toast.error(`Import failed for all ${res.failed} row(s)`);
            }
            if (res.errors?.length) {
              console.warn('Import errors:', res.errors);
            }
            this.refreshInventoryData();
          },
          error: (err) => {
            this.importing.set(false);
            this.toast.error(err.error?.message || 'Import failed');
          }
        });
      } catch (e) {
        this.toast.error('Could not read the CSV file');
      }
    };
    reader.readAsText(file);
  }

  downloadImportTemplate() {
    const csv = [
      'name,brand,category,item_type,unit,quantity,unit_cost,purchase_date,supplier,batch_number,expiry_date,location,notes',
      'Parle Monaco Biscuit,Parle,PANTRY,CONSUMABLE,packets,10,50,2026-08-20,Metro Store,BATCH-001,2026-11-20,Pantry - Ground Floor,Sample row - delete before import',
      'Dell Latitude 5440,Dell,LAPTOP,ASSET,units,2,65000,2026-07-15,Computer Depot,,,IT Storage Room,'
    ].join('\n');

    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = 'inventory_import_template.csv';
    link.click();
    URL.revokeObjectURL(link.href);
  }

  private parseCsvText(text: string): any[] {
    const lines = text.replace(/\r/g, '').split('\n').filter(l => l.trim().length > 0);
    if (lines.length < 2) return [];

    const parseLine = (line: string): string[] => {
      const out: string[] = [];
      let cur = '';
      let inQ = false;
      for (let i = 0; i < line.length; i++) {
        const ch = line[i];
        if (inQ) {
          if (ch === '"') {
            if (line[i + 1] === '"') { cur += '"'; i++; }
            else inQ = false;
          } else cur += ch;
        } else {
          if (ch === '"') inQ = true;
          else if (ch === ',') { out.push(cur); cur = ''; }
          else cur += ch;
        }
      }
      out.push(cur);
      return out.map(s => s.trim());
    };

    const headers = parseLine(lines[0]).map(h => h.toLowerCase().replace(/[^a-z]/g, ''));
    const idx = (...names: string[]) => headers.findIndex(h => names.includes(h));

    const iName = idx('name', 'itemname', 'item');
    if (iName === -1) throw new Error('Missing "name" column');

    const map = {
      brand: idx('brand'),
      category: idx('category'),
      itemType: idx('itemtype', 'type'),
      unit: idx('unit', 'units'),
      quantity: idx('quantity', 'qty'),
      unitCost: idx('unitcost', 'cost', 'price'),
      purchaseDate: idx('purchasedate', 'date'),
      supplier: idx('supplier', 'vendor'),
      batchNumber: idx('batchnumber', 'batch'),
      expiryDate: idx('expirydate', 'expiry'),
      location: idx('location', 'storage'),
      notes: idx('notes')
    };

    const normCat = (v: string): string => {
      const up = (v || '').trim().toUpperCase().replace(/[\s-]+/g, '_');
      const found = this.categories.find(c => c.value === up);
      if (found) return found.value;
      const alias: any = {
        'PANTRY_ITEMS': 'PANTRY', 'PANTRY_ITEM': 'PANTRY',
        'KEYBOARD_MOUSE': 'PERIPHERAL', 'MOBILE_TABLET': 'MOBILE',
        'LAPTOPS': 'LAPTOP', 'PRINTERS': 'PRINTER', 'MONITORS': 'MONITOR'
      };
      return alias[up] || 'OTHER';
    };

    const toDate = (v: string): string | null => {
      if (!v) return null;
      const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(v);
      if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
      const dmy = /^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})$/.exec(v);
      if (dmy) {
        const mm = dmy[2].padStart(2, '0'), dd = dmy[1].padStart(2, '0');
        return `${dmy[3]}-${mm}-${dd}`;
      }
      return null;
    };

    const rows: any[] = [];
    for (let r = 1; r < lines.length; r++) {
      const cells = parseLine(lines[r]);
      const name = cells[iName];
      if (!name) continue;
      const get = (i: number) => (i >= 0 ? cells[i] : '');
      const category = normCat(get(map.category));
      const autoType = CONSUMABLE_CATEGORIES.includes(category)
        ? 'CONSUMABLE'
        : (IT_CATEGORIES.includes(category) || category === 'FURNITURE') ? 'ASSET' : 'CONSUMABLE';
      const itRaw = get(map.itemType).toUpperCase();

      rows.push({
        name,
        brand: get(map.brand) || null,
        category,
        itemType: itRaw === 'ASSET' || itRaw === 'CONSUMABLE' ? itRaw : autoType,
        unit: get(map.unit) || (autoType === 'ASSET' ? 'units' : 'packets'),
        quantity: parseInt(get(map.quantity), 10) || 0,
        unitCost: parseFloat(get(map.unitCost)) || 0,
        purchaseDate: toDate(get(map.purchaseDate)),
        supplier: get(map.supplier) || null,
        batchNumber: get(map.batchNumber) || null,
        expiryDate: toDate(get(map.expiryDate)),
        location: get(map.location) || null,
        notes: get(map.notes) || null
      });
    }
    return rows;
  }

  // ==========================================
  // Assignment Drawer Actions (Inventory items + Tracked devices)
  // ==========================================
  assignItemSearch = signal('');
  drawerAssignErrors: Record<string, string> = {};
  drawerAssignError = signal('');
  drawerAssignSubmitting = signal(false);
  drawerAssignImageUploading = signal(false);
  private readonly drawerAssignFieldOrder = [
    'item',
    'employeeId',
    'personOrLocation',
    'clientName',
    'clientCompany',
    'clientEmail',
    'clientPhone',
    'assignedDate',
    'quantity',
    'expectedReturnDate'
  ];

  filteredDrawerInventoryItems = computed(() => {
    const q = this.assignItemSearch().trim().toLowerCase();
    const list = this.inventoryItems();
    if (!q) return list;
    return list.filter(i =>
      [i.name, i.brand, i.category, this.inventoryCode(i.id), i.serialNumber, i.unit].some(v => String(v || '').toLowerCase().includes(q))
    );
  });

  filteredDrawerAvailableAssets = computed(() => {
    const q = this.assignItemSearch().trim().toLowerCase();
    const list = this.availableAssets();
    if (!q) return list;
    return list.filter(a =>
      [a.name, a.assetTag, a.brand, a.category, a.serialNumber, a.model].some(v => String(v || '').toLowerCase().includes(q))
    );
  });

  selectedDrawerInventoryItem(): InventoryItem | undefined {
    if (this.assignForm.assignmentSource !== 'INVENTORY') return undefined;
    return this.inventoryItems().find(i => i.id === Number(this.assignForm.inventoryItemId));
  }

  selectedDrawerAsset(): Asset | undefined {
    if (this.assignForm.assignmentSource !== 'ASSET') return undefined;
    return this.assets().find(a => a.id === Number(this.assignForm.assetId));
  }

  drawerHeaderImages(): string[] {
    if (this.editingAssignmentId()) return this.itemImagesOf(this.editingAssignmentAsset());
    return this.assignForm.assignmentSource === 'INVENTORY'
      ? this.itemImagesOf(this.selectedDrawerInventoryItem())
      : this.itemImagesOf(this.selectedDrawerAsset());
  }

  get drawerRemainingPreview(): number | null {
    const item = this.selectedDrawerInventoryItem();
    const qty = this.drawerAssignPieces;
    if (!item || !qty || !Number.isFinite(qty) || qty < 1) return null;
    return item.available - qty;
  }
  /** Point 8 (26 Nov 2026): pieces actually handed over (boxes × pieces each when by box). */
  get drawerAssignPieces(): number {
    const qty = Number(this.assignForm.quantity) || 0;
    return this.assignForm.issueBy === 'BOX' ? qty * this.assignUnitsPerBox(this.selectedDrawerInventoryItem()) : qty;
  }
  /** "5 boxes · 60 pcs", or "4 boxes + 3 pcs" when a box is open; just "60 pcs" for loose items. */
  /** The item's own unit ("packets", "pcs"…), so labels match the big number (26 Nov 2026). */
  unitWord(item: InventoryItem | null | undefined): string {
    return String(item?.unit || '').trim() || 'pcs';
  }
  /** "5 boxes · 60 packets", or "4 boxes + 3 packets" when a box is open; just "60 packets" for loose items. */
  piecesLabel(item: InventoryItem | null | undefined, pieces: number): string {
    const per = this.assignUnitsPerBox(item);
    const n = Math.max(0, Number(pieces) || 0);
    const u = this.unitWord(item);
    if (per <= 1) return `${n} ${u}`;
    const boxes = Math.floor(n / per), loose = n % per;
    if (!loose) return `${boxes} box${boxes === 1 ? '' : 'es'} · ${n} ${u}`;
    return `${boxes} box${boxes === 1 ? '' : 'es'} + ${loose} ${u} (${n} ${u})`;
  }


  setDrawerRecipientType(type: 'EMPLOYEE' | 'LOCATION' | 'CLIENT') {
    this.assignForm.recipientType = type;
    ['employeeId', 'personOrLocation', 'clientName', 'clientCompany', 'clientEmail', 'clientPhone'].forEach(k => delete this.drawerAssignErrors[k]);
    this.drawerAssignError.set('');
  }

  clearDrawerAssignError(field: string) {
    if (this.drawerAssignErrors[field]) delete this.drawerAssignErrors[field];
    this.drawerAssignError.set('');
  }

  onDrawerAssignedDateChange() {
    this.clearDrawerAssignError('assignedDate');
    const f = this.assignForm;
    if (f.assignedDate && f.expectedReturnDate && f.expectedReturnDate < f.assignedDate) {
      this.drawerAssignErrors['expectedReturnDate'] = 'Expected return date cannot be before the assignment date.';
    } else if (this.drawerAssignErrors['expectedReturnDate']) {
      delete this.drawerAssignErrors['expectedReturnDate'];
    }
  }

  /** "No return date" ticked: clear and switch off Expected Return (26 Nov 2026). */
  onNoReturnDateChange(form: any, errors: Record<string, string>, on: boolean) {
    form.noReturnDate = on;
    if (on) form.expectedReturnDate = '';
    delete errors['expectedReturnDate'];
  }

  onDrawerExpectedReturnChange() {
    this.clearDrawerAssignError('expectedReturnDate');
    const f = this.assignForm;
    if (f.expectedReturnDate && f.assignedDate && f.expectedReturnDate < f.assignedDate) {
      this.drawerAssignErrors['expectedReturnDate'] = 'Expected return date cannot be before the assignment date.';
    }
  }

  private focusFirstDrawerAssignError() {
    const firstField = this.drawerAssignFieldOrder.find(f => !!this.drawerAssignErrors[f]);
    if (!firstField) return;
    setTimeout(() => {
      const container = document.querySelector(`[data-drawer-assign-field="${firstField}"]`) as HTMLElement | null;
      if (!container) return;
      container.scrollIntoView({ behavior: 'smooth', block: 'center' });
      const focusable = container.querySelector('input:not([disabled]), textarea:not([disabled]), select:not([disabled]), .select-trigger, .assignment-picker-trigger, button') as HTMLElement | null;
      focusable?.focus();
    }, 40);
  }

  private validateDrawerAssignForm(isEdit = false): boolean {
    const f = this.assignForm;
    const errors: Record<string, string> = {};

    if (!isEdit) {
      if (f.assignmentSource === 'INVENTORY') {
        const item = this.selectedDrawerInventoryItem();
        if (!item) {
          errors['item'] = 'Please select an inventory item or device.';
        } else if (item.available <= 0) {
          errors['item'] = `"${item.name}" is currently out of stock.`;
        }
      } else {
        if (!f.assetId || !this.selectedDrawerAsset()) {
          errors['item'] = 'Please select an available device to assign.';
        }
      }
    }

    if (isEdit || f.recipientType === 'EMPLOYEE') {
      if (!f.employeeId) errors['employeeId'] = 'Please select an employee.';
    } else if (f.recipientType === 'LOCATION') {
      if (!f.personOrLocation?.trim()) errors['personOrLocation'] = 'Please enter a person name or location.';
      if (f.assignmentSource === 'ASSET' && !f.employeeId) {
        errors['employeeId'] = 'Please select a responsible employee for this device.';
      }
    } else if (f.recipientType === 'CLIENT') {
      if (!f.clientName?.trim()) errors['clientName'] = 'Please enter the client contact name.';
      if (!f.clientCompany?.trim()) errors['clientCompany'] = 'Please enter the client company name.';
      if (f.clientEmail?.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(f.clientEmail.trim())) {
        errors['clientEmail'] = 'Enter a valid email address (e.g. name@company.com).';
      }
      if (f.clientPhone?.trim() && f.clientPhone.replace(/\D/g, '').length < 7) {
        errors['clientPhone'] = 'Enter a valid phone number (at least 7 digits).';
      }
      if (f.assignmentSource === 'ASSET' && !f.employeeId) {
        errors['employeeId'] = 'Please select a responsible employee for this device.';
      }
    }

    if (!isEdit && f.assignmentSource === 'INVENTORY') {
      const item = this.selectedDrawerInventoryItem();
      const rawQty = f.quantity;
      const qty = Number(rawQty);
      if (rawQty === null || rawQty === undefined || String(rawQty).trim() === '') {
        errors['quantity'] = 'Please enter the quantity to assign.';
      } else if (!Number.isFinite(qty) || qty < 1 || !Number.isInteger(qty)) {
        errors['quantity'] = 'Enter a valid whole number (at least 1).';
      } else if (item && this.drawerAssignPieces > item.available) {
        errors['quantity'] = f.issueBy === 'BOX'
          ? `Cannot assign ${qty} boxes (${this.drawerAssignPieces} ${this.unitWord(item)}): only ${this.piecesLabel(item, item.available)} available.`
          : `Cannot assign ${qty}: only ${item.available} pcs available.`;
      }
    }

    const dateStr = (f.assignedDate || '').trim();
    if (!dateStr) {
      errors['assignedDate'] = 'Please select an assignment date.';
    } else if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr) || Number.isNaN(new Date(`${dateStr}T00:00:00`).getTime())) {
      errors['assignedDate'] = 'Enter a valid assignment date.';
    } else if (!isEdit && f.assignmentSource === 'INVENTORY') {
      const item = this.selectedDrawerInventoryItem();
      if (item?.purchaseDate) {
        const purchaseYmd = this.toYmdDate(item.purchaseDate);
        if (purchaseYmd && dateStr < purchaseYmd) {
          errors['assignedDate'] = `Assignment date cannot be earlier than the purchase date (${this.fmtDate(item.purchaseDate)}).`;
        }
      }
    }

    if (!isEdit) {
      const retStr = (f.expectedReturnDate || '').trim();
      if (retStr) {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(retStr) || Number.isNaN(new Date(`${retStr}T00:00:00`).getTime())) {
          errors['expectedReturnDate'] = 'Enter a valid expected return date.';
        } else if (dateStr && !errors['assignedDate'] && retStr < dateStr) {
          errors['expectedReturnDate'] = 'Expected return date cannot be before the assignment date.';
        }
      }
    }

    // Point 7 (26 Nov 2026): new assignments need a return date unless "No return date" is ticked.
    if (!isEdit && !f.noReturnDate && !String(f.expectedReturnDate || '').trim() && !errors['expectedReturnDate']) {
      errors['expectedReturnDate'] = 'Pick the expected return date, or tick "No return date".';
    }
    if (f.noReturnDate) delete errors['expectedReturnDate'];

    this.drawerAssignErrors = errors;
    return Object.keys(errors).length === 0;
  }

  // ── 1 Dec 2026 (#3): invoice-style lines — one row per item, each with its own
  // quantity, date, location, return date, notes and photo; total at the bottom.
  invLines = signal<{ key: number; itemId: number | null; issueBy: 'UNIT' | 'BOX'; qty: number | null; unitNo: string; units: { no: string; out: any }[];
    date: string; returnDate: string; noReturn: boolean; location: string; notes: string; photoUrl: string; uploading: boolean }[]>([]);
  private invLineKey = 0;
  invLinesError = signal('');
  trackLineKey = (_: number, l: { key: number }) => l.key;
  invLinesMode(): boolean { return this.assignForm.assignmentSource === 'INVENTORY' && !this.editingAssignmentId(); }
  private blankInvLine(prev?: any) {
    return { key: ++this.invLineKey, itemId: null, issueBy: 'UNIT' as const, qty: 1, unitNo: '', units: [],
      date: prev?.date || new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10), returnDate: '', noReturn: false,
      location: prev?.location || '', notes: '', photoUrl: '', uploading: false };
  }
  resetInvLines() { this.invLines.set([this.blankInvLine()]); this.invLinesError.set(''); }
  addInvLine() { const l = this.invLines(); this.invLines.set([...l, this.blankInvLine(l[l.length - 1])]); }
  removeInvLine(key: number) { const l = this.invLines().filter(x => x.key !== key); this.invLines.set(l.length ? l : [this.blankInvLine()]); }
  patchInvLine(key: number, patch: any) { this.invLines.update(l => l.map(x => x.key === key ? { ...x, ...patch } : x)); this.invLinesError.set(''); }
  invItemOptions = computed<SearchableSelectOption[]>(() => this.inventoryItems().filter(i => i.available > 0)
    .map(i => {
      const imgs = this.itemImagesOf(i);
      const subtitle = [i.brand, this.catLabel(i.category)].filter(Boolean).join(' · ');
      return {
        id: i.id,
        name: i.name,
        tag: this.inventoryCode(i.id),
        subtitle: subtitle || undefined,
        badge: `${this.piecesLabel(i, i.available)} left`,
        badgeType: i.available <= 5 ? 'warning' : 'success',
        avatarUrl: imgs.length ? imgs[0] : undefined,
        meta: i.location || undefined
      };
    }));
  lineItem(l: { itemId: number | null }) { return l.itemId ? this.inventoryItems().find(i => i.id === l.itemId) || null : null; }
  setInvLineItem(key: number, itemId: any) {
    const id = Number(itemId) || null;
    const item = id ? this.inventoryItems().find(i => i.id === id) : null;
    this.patchInvLine(key, { itemId: id, issueBy: 'UNIT', qty: 1, unitNo: '', units: [] });
    if (item && this.hasUnits(item)) this.assetService.getInventoryUnits(item.id).subscribe({ next: (u: any[]) => this.patchInvLine(key, { units: u || [] }), error: () => undefined });
  }
  linePieces(l: any): number {
    const item = this.lineItem(l); const q = Number(l.qty) || 0;
    if (!item) return 0;
    if (this.hasUnits(item)) return l.unitNo ? 1 : 0;
    return l.issueBy === 'BOX' ? q * this.assignUnitsPerBox(item) : q;
  }
  lineRate(l: any): number { const item = this.lineItem(l); return item ? (Number(item.unitCost) || this.txnUnitPrice({}, item) || 0) : 0; }
  lineValue(l: any): number { return Math.round(this.linePieces(l) * this.lineRate(l) * 100) / 100; }
  invLinesTotal(): number { return Math.round(this.invLines().reduce((s, l) => s + this.lineValue(l), 0) * 100) / 100; }
  invLinesCount(): number { return this.invLines().filter(l => l.itemId).length; }
  /** Problem with one line, or '' (stock is checked across lines of the same item). */
  lineProblem(l: any): string {
    const item = this.lineItem(l);
    if (!item) return 'Pick an item';
    if (this.hasUnits(item) && !l.unitNo) return 'Pick a version';
    const pieces = this.linePieces(l);
    if (pieces < 1) return 'Enter a quantity';
    const all = this.invLines().filter(x => x.itemId === l.itemId).reduce((s, x) => s + this.linePieces(x), 0);
    if (all > item.available) return `Only ${item.available} ${this.unitWord(item)} available`;
    if (!l.date) return 'Pick the date';
    if (!l.noReturn && !l.returnDate) return 'Return date or "No return"';
    if (!l.noReturn && l.returnDate < l.date) return 'Return before assignment date';
    return '';
  }
  onInvLinePhoto(key: number, ev: Event) {
    const input = ev.target as HTMLInputElement; const file = input.files?.[0]; input.value = '';
    if (!file) return;
    this.patchInvLine(key, { uploading: true });
    this.uploadService.uploadFile(file).subscribe({
      next: (res: any) => this.patchInvLine(key, { photoUrl: res?.url || '', uploading: false }),
      error: () => { this.patchInvLine(key, { uploading: false }); this.toast.error('Photo upload failed'); },
    });
  }
  private submitInvLines() {
    const f = this.assignForm;
    if (f.recipientType === 'EMPLOYEE' && !f.employeeId) { this.invLinesError.set('Pick the employee'); return; }
    if (f.recipientType === 'LOCATION' && !f.personOrLocation.trim()) { this.invLinesError.set('Enter the person or location'); return; }
    if (f.recipientType === 'CLIENT' && !f.clientName.trim()) { this.invLinesError.set('Enter the client contact name'); return; }
    const lines = this.invLines().filter(l => l.itemId || l.notes || l.photoUrl);
    if (!lines.length) { this.invLinesError.set('Add at least one item'); return; }
    const bad = lines.map((l, i) => ({ i, p: this.lineProblem(l) })).find(x => x.p);
    if (bad) { this.invLinesError.set(`Line ${bad.i + 1}: ${bad.p}`); return; }
    if (lines.some(l => l.uploading)) { this.invLinesError.set('Wait for the photos to finish uploading'); return; }
    const payload: any = {
      date: lines[0].date,
      clientDetails: f.recipientType === 'CLIENT' ? [
        `Client contact: ${f.clientName.trim()}`,
        f.clientCompany.trim() ? `Company: ${f.clientCompany.trim()}` : '',
        f.clientEmail.trim() ? `Email: ${f.clientEmail.trim()}` : '',
        f.clientPhone.trim() ? `Phone: ${f.clientPhone.trim()}` : ''
      ].filter(Boolean).join(' | ') : undefined,
      lines: lines.map(l => {
        const item = this.lineItem(l)!;
        return { itemId: l.itemId, quantity: this.linePieces(l), issueBy: this.hasUnits(item) ? 'UNIT' : l.issueBy, unitNo: l.unitNo || undefined,
          date: l.date, expectedReturnDate: l.noReturn ? undefined : l.returnDate, noReturnDate: l.noReturn,
          assignmentLocation: l.location.trim() || undefined, purpose: l.notes.trim() || undefined, assignmentImageUrl: l.photoUrl || undefined };
      }),
    };
    if (f.recipientType === 'EMPLOYEE') payload.employeeId = Number(f.employeeId);
    else payload.assigneeText = f.recipientType === 'CLIENT' ? `Client: ${f.clientName.trim()}${f.clientCompany.trim() ? ` · ${f.clientCompany.trim()}` : ''}` : f.personOrLocation.trim();
    this.drawerAssignSubmitting.set(true);
    this.assetService.assignInventoryBatch(payload).subscribe({
      next: (res) => {
        this.toast.success(`${res.count} item${res.count === 1 ? '' : 's'} assigned · ${this.fmtMoney(res.totalValue)}`);
        this.drawerAssignSubmitting.set(false);
        this.resetInvLines();
        this.isAssignDrawerOpen.set(false);
        this.refreshInventoryData();
        this.loadAllData();
      },
      error: err => { this.invLinesError.set(err.error?.message || 'Failed to assign the items'); this.drawerAssignSubmitting.set(false); },
    });
  }

  // ── Point 4 (27 Nov 2026): several items to one person in one go ──
  assignCart = signal<{ key: number; itemId: number; name: string; image: string | null; quantity: number; label: string; issueBy: 'UNIT' | 'BOX'; unitNo: string;
    expectedReturnDate: string; noReturnDate: boolean; rate: number; value: number }[]>([]);
  private cartKey = 0;
  cartTotal = computed(() => Math.round(this.assignCart().reduce((s, l) => s + l.value, 0) * 100) / 100);
  /** Pieces of an item already in the list, so stock is checked across lines. */
  private cartPiecesOf(itemId: number): number {
    return this.assignCart().filter(l => l.itemId === itemId).reduce((s, l) => s + l.quantity, 0);
  }
  /** Add the item, quantity and return date currently filled in as a line, then clear them for the next item. */
  addCurrentToCart(): boolean {
    this.drawerAssignError.set('');
    if (!this.validateDrawerAssignForm(false)) { this.focusFirstDrawerAssignError(); return false; }
    const item = this.selectedDrawerInventoryItem();
    if (!item) return false;
    const pieces = this.drawerAssignPieces;
    if (this.cartPiecesOf(item.id) + pieces > item.available) {
      this.drawerAssignErrors = { ...this.drawerAssignErrors, quantity: `Only ${item.available} ${this.unitWord(item)} available, ${this.cartPiecesOf(item.id)} already in the list.` };
      return false;
    }
    const f = this.assignForm;
    const rate = Number(item.unitCost) || this.txnUnitPrice({}, item) || 0;
    const label = f.issueBy === 'BOX' ? `${f.quantity} box(es) (${pieces} ${this.unitWord(item)})` : `${pieces} ${this.unitWord(item)}`;
    this.assignCart.update(c => [...c, {
      key: ++this.cartKey, itemId: item.id, name: item.name, image: this.itemImagesOf(item)[0] || null,
      quantity: pieces, label, issueBy: f.issueBy === 'BOX' ? 'BOX' : 'UNIT', unitNo: f.unitNo || '',
      expectedReturnDate: f.noReturnDate ? '' : (f.expectedReturnDate || ''), noReturnDate: !!f.noReturnDate,
      rate, value: Math.round(pieces * rate * 100) / 100,
    }]);
    // Ready for the next item; the person, date, location and notes stay.
    f.inventoryItemId = 0; f.quantity = 1; f.issueBy = 'UNIT'; f.unitNo = ''; f.expectedReturnDate = ''; f.noReturnDate = false;
    this.drawerAssignErrors = {};
    // Back up to the item picker so the next item can be chosen straight away.
    setTimeout(() => {
      const el = document.querySelector('[data-drawer-assign-field="item"]') as HTMLElement | null;
      el?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      (el?.querySelector('.assignment-picker-trigger') as HTMLElement | null)?.focus();
    }, 40);
    return true;
  }
  removeCartLine(key: number) { this.assignCart.update(c => c.filter(l => l.key !== key)); }

  private submitAssignCart() {
    // A filled-in current item is added too; an empty one is fine.
    if (this.selectedDrawerInventoryItem() && !this.addCurrentToCart()) return;
    const f = this.assignForm;
    if (!this.validateDrawerAssignForm(false)) {
      // Only the person, date and photo matter now; item fields belong to the list lines.
      ['item', 'quantity', 'expectedReturnDate', 'unitNo'].forEach(k => delete this.drawerAssignErrors[k]);
      if (Object.keys(this.drawerAssignErrors).length) { this.focusFirstDrawerAssignError(); return; }
    }
    const payload: any = {
      date: f.assignedDate,
      assignmentLocation: f.assignmentLocation.trim() || undefined,
      purpose: f.notes.trim() || undefined,
      assignmentImageUrl: f.assetImageUrl || undefined,
      clientDetails: f.recipientType === 'CLIENT' ? [
        `Client contact: ${f.clientName.trim()}`,
        f.clientCompany.trim() ? `Company: ${f.clientCompany.trim()}` : '',
        f.clientEmail.trim() ? `Email: ${f.clientEmail.trim()}` : '',
        f.clientPhone.trim() ? `Phone: ${f.clientPhone.trim()}` : ''
      ].filter(Boolean).join(' | ') : undefined,
      lines: this.assignCart().map(l => ({ itemId: l.itemId, quantity: l.quantity, issueBy: l.issueBy, unitNo: l.unitNo || undefined, expectedReturnDate: l.expectedReturnDate || undefined, noReturnDate: l.noReturnDate })),
    };
    if (f.recipientType === 'EMPLOYEE') payload.employeeId = Number(f.employeeId);
    else payload.assigneeText = f.recipientType === 'CLIENT' ? `Client: ${f.clientName.trim()}${f.clientCompany.trim() ? ` · ${f.clientCompany.trim()}` : ''}` : f.personOrLocation.trim();
    this.drawerAssignSubmitting.set(true);
    this.assetService.assignInventoryBatch(payload).subscribe({
      next: (res) => {
        this.toast.success(`${res.count} items assigned · ${this.fmtMoney(res.totalValue)}`);
        this.drawerAssignSubmitting.set(false);
        this.assignCart.set([]);
        this.isAssignDrawerOpen.set(false);
        this.refreshInventoryData();
        this.loadAllData();
      },
      error: err => {
        this.drawerAssignError.set(err.error?.message || 'Failed to assign the items');
        this.drawerAssignSubmitting.set(false);
      }
    });
  }

  openAssignDrawer(assetId?: number) {
    if (!this.need('ASSIGN')) return;
    this.assignCart.set([]);
    this.resetInvLines();
    this.editingAssignmentId.set(null);
    this.editingAssignmentAsset.set(null);
    const firstInStockInv = this.inventoryItems().find(i => i.available > 0) || this.inventoryItems()[0];
    this.assignForm = {
      assignmentSource: assetId ? 'ASSET' : (firstInStockInv ? 'INVENTORY' : 'ASSET'),
      assetId: assetId || (this.availableAssets()[0]?.id || 0),
      inventoryItemId: assetId ? 0 : (firstInStockInv?.id || 0),
      quantity: 1,
      employeeId: 0,
      recipientType: 'EMPLOYEE',
      personOrLocation: '',
      clientName: '',
      clientCompany: '',
      clientEmail: '',
      clientPhone: '',
      assignmentLocation: '',
      expectedReturnDate: '',
      noReturnDate: false,
      issueBy: 'UNIT',
      assignedDate: this.toYmdDate(new Date()),
      conditionOnAssign: 'GOOD',
      notes: '',
      assetImageUrl: '',
      unitNo: ''
    };
    this.assignItemSearch.set('');
    this.drawerAssignErrors = {};
    this.drawerAssignError.set('');
    this.drawerAssignSubmitting.set(false);
    this.drawerAssignImageUploading.set(false);
    this.isAssignmentItemPickerOpen.set(false);
    this.isAssignDrawerOpen.set(true);
  }

  assignmentPickerLabel(): string {
    if (this.assignForm.assignmentSource === 'INVENTORY') {
      return this.inventoryItems().find(i => i.id === Number(this.assignForm.inventoryItemId))?.name || 'Select an inventory item';
    }
    const asset = this.assets().find(a => a.id === Number(this.assignForm.assetId));
    return asset ? `[${asset.assetTag}] ${asset.name}` : 'Select a tracked device';
  }

  assignmentInventoryAvailable(): number {
    return this.inventoryItems().find(i => i.id === Number(this.assignForm.inventoryItemId))?.available || 0;
  }

  selectAssignmentInventoryItem(item: InventoryItem) {
    if (item.available < 1) return;
    this.assignForm.assignmentSource = 'INVENTORY';
    this.assignForm.inventoryItemId = item.id;
    this.assignForm.unitNo = '';
    this.loadItemUnits(item.id, 'drawer');
    this.assignForm.issueBy = 'UNIT';
    if (this.hasUnits(item)) this.assignForm.quantity = 1;
    this.assignForm.quantity = Math.min(Math.max(1, Number(this.assignForm.quantity) || 1), item.available);
    this.assignItemSearch.set('');
    this.clearDrawerAssignError('item');
    this.clearDrawerAssignError('quantity');
    this.clearDrawerAssignError('assignedDate');
    this.isAssignmentItemPickerOpen.set(false);
  }

  selectAssignmentTrackedAsset(asset: Asset) {
    this.assignForm.assignmentSource = 'ASSET';
    this.assignForm.assetId = asset.id;
    this.assignItemSearch.set('');
    this.clearDrawerAssignError('item');
    this.isAssignmentItemPickerOpen.set(false);
  }

  submitAssign() {
    if (this.drawerAssignSubmitting() || this.drawerAssignImageUploading()) return;
    this.drawerAssignError.set('');
    if (this.invLinesMode()) { this.submitInvLines(); return; }
    if (this.assignForm.assignmentSource === 'INVENTORY' && this.assignCart().length) { this.submitAssignCart(); return; }

    if (!this.validateDrawerAssignForm(false)) {
      this.focusFirstDrawerAssignError();
      return;
    }

    const form = this.assignForm;
    if (form.assignmentSource === 'INVENTORY') {
      const item = this.selectedDrawerInventoryItem()!;
      const quantity = this.drawerAssignPieces;
      const payload: any = {
        quantity,
        issueBy: form.issueBy === 'BOX' ? 'BOX' : 'UNIT',
        date: form.assignedDate,
        expectedReturnDate: form.expectedReturnDate || undefined,
        assignmentLocation: form.assignmentLocation.trim() || undefined,
        purpose: form.notes.trim() || undefined,
        assignmentImageUrl: form.assetImageUrl || undefined,
        unitNo: form.unitNo || undefined,
        clientDetails: form.recipientType === 'CLIENT' ? [
          `Client contact: ${form.clientName.trim()}`,
          form.clientCompany.trim() ? `Company: ${form.clientCompany.trim()}` : '',
          form.clientEmail.trim() ? `Email: ${form.clientEmail.trim()}` : '',
          form.clientPhone.trim() ? `Phone: ${form.clientPhone.trim()}` : ''
        ].filter(Boolean).join(' | ') : undefined
      };
      if (form.recipientType === 'EMPLOYEE') payload.employeeId = Number(form.employeeId);
      else payload.assigneeText = form.recipientType === 'CLIENT' ? `Client: ${form.clientName.trim()}${form.clientCompany.trim() ? ` · ${form.clientCompany.trim()}` : ''}` : form.personOrLocation.trim();

      this.drawerAssignSubmitting.set(true);
      this.assetService.assignInventoryItem(item.id, payload).subscribe({
        next: () => {
          this.toast.success(`${form.issueBy === 'BOX' ? form.quantity + ' box(es) (' + quantity + ' pcs)' : quantity + ' pcs'} of "${item.name}" assigned`);
          this.drawerAssignSubmitting.set(false);
          this.isAssignDrawerOpen.set(false);
          this.refreshInventoryData();
          this.loadAllData();
        },
        error: err => {
          const msg = err.error?.message || 'Failed to assign inventory item';
          this.drawerAssignError.set(msg);
          if (/quantity|available|stock/i.test(msg)) this.drawerAssignErrors = { ...this.drawerAssignErrors, quantity: msg };
          else if (/return/i.test(msg)) this.drawerAssignErrors = { ...this.drawerAssignErrors, expectedReturnDate: msg };
          else if (/date/i.test(msg)) this.drawerAssignErrors = { ...this.drawerAssignErrors, assignedDate: msg };
          else if (/employee/i.test(msg)) this.drawerAssignErrors = { ...this.drawerAssignErrors, employeeId: msg };
          this.focusFirstDrawerAssignError();
          this.drawerAssignSubmitting.set(false);
        }
      });
      return;
    }

    const assignmentDetails = [
      form.recipientType === 'LOCATION' ? `Person / Location: ${form.personOrLocation.trim()}` : '',
      form.recipientType === 'CLIENT' ? `Client: ${form.clientName.trim()}${form.clientCompany.trim() ? ` (${form.clientCompany.trim()})` : ''}${form.clientEmail.trim() ? ` · Email: ${form.clientEmail.trim()}` : ''}${form.clientPhone.trim() ? ` · Phone: ${form.clientPhone.trim()}` : ''}` : '',
      form.assignmentLocation.trim() ? `Assignment location: ${form.assignmentLocation.trim()}` : '',
      form.expectedReturnDate ? `Expected return: ${form.expectedReturnDate}` : ''
    ].filter(Boolean);
    const notes = [form.notes.trim(), ...assignmentDetails].filter(Boolean).join('\n');

    this.drawerAssignSubmitting.set(true);
    this.assetService.assignAsset({
      assetId: form.assetId,
      employeeId: form.employeeId,
      assignedDate: form.assignedDate,
      conditionOnAssign: form.conditionOnAssign,
      notes,
      assetImageUrl: form.assetImageUrl
    }).subscribe({
      next: () => {
        this.toast.success('Asset assigned successfully');
        this.drawerAssignSubmitting.set(false);
        this.isAssignDrawerOpen.set(false);
        this.loadAllData();
      },
      error: (err) => {
        this.drawerAssignError.set(err.error?.message || 'Failed to assign asset');
        this.drawerAssignSubmitting.set(false);
      }
    });
  }

  onAssetAssignmentImageSelected(event: Event) {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      this.toast.error('Please choose an image file');
      input.value = '';
      return;
    }
    if (file.size > this.maxUploadFileSizeBytes) {
      this.toast.error(`"${file.name}" is too large. Maximum allowed size is ${this.maxUploadFileSizeMb}MB.`);
      input.value = '';
      return;
    }
    this.drawerAssignImageUploading.set(true);
    this.uploadService.uploadFile(file).subscribe({
      next: (res) => {
        if (res?.url) {
          this.assignForm.assetImageUrl = res.url;
          this.toast.success('Asset photo uploaded');
        }
        this.drawerAssignImageUploading.set(false);
      },
      error: (err) => {
        this.toast.error(this.getUploadErrorMessage(err, file.name));
        this.drawerAssignImageUploading.set(false);
      }
    });
    input.value = '';
  }

  removeAssetAssignmentImage() {
    this.assignForm.assetImageUrl = '';
  }

  openEditAssignment(assignment: any) {
    if (!assignment || assignment.source !== 'ASSET' || assignment.status !== 'ACTIVE') return;
    this.editingAssignmentId.set(assignment.id);
    this.editingAssignmentAsset.set(assignment.itemAsset || this.assets().find(asset => asset.id === assignment.assetId) || null);
    this.assignForm = {
      assignmentSource: 'ASSET',
      assetId: assignment.assetId,
      inventoryItemId: 0,
      quantity: 1,
      employeeId: assignment.employeeId,
      recipientType: 'EMPLOYEE',
      personOrLocation: '',
      clientName: '',
      clientCompany: '',
      clientEmail: '',
      clientPhone: '',
      assignmentLocation: '',
      expectedReturnDate: '',
      noReturnDate: false,
      issueBy: 'UNIT',
      assignedDate: this.toDateInput(assignment.assignedDate),
      conditionOnAssign: assignment.conditionOnAssign || 'GOOD',
      notes: assignment.notes || '',
      assetImageUrl: '',
      unitNo: ''
    };
    this.drawerAssignErrors = {};
    this.drawerAssignError.set('');
    this.drawerAssignSubmitting.set(false);
    this.isAssignDrawerOpen.set(true);
  }

  submitAssignmentChanges() {
    const assignmentId = this.editingAssignmentId();
    if (!assignmentId || this.drawerAssignSubmitting()) return;
    this.drawerAssignError.set('');
    if (!this.validateDrawerAssignForm(true)) {
      this.focusFirstDrawerAssignError();
      return;
    }
    const { employeeId, assignedDate, conditionOnAssign, notes } = this.assignForm;
    this.drawerAssignSubmitting.set(true);
    this.assetService.updateAssignment(assignmentId, { employeeId, assignedDate, conditionOnAssign, notes }).subscribe({
      next: () => {
        this.toast.success('Assignment updated successfully');
        this.drawerAssignSubmitting.set(false);
        this.closeAssignmentDrawer();
        this.loadAllData();
      },
      error: (err) => {
        this.drawerAssignError.set(err.error?.message || 'Failed to update assignment');
        this.drawerAssignSubmitting.set(false);
      }
    });
  }

  async deleteAssignment(assignment: any) {
    if (!this.need('DELETE')) return;
    if (!assignment || assignment.source !== 'ASSET' || assignment.status !== 'ACTIVE') return;
    const name = assignment.itemAsset?.name || 'this assignment';
    const confirmed = await this.dialog.confirm(
      `Delete the assignment for "${name}"? The asset will be returned to available inventory. This cannot be undone.`,
      'Delete assignment',
      'Delete',
      'Cancel',
      'danger'
    );
    if (!confirmed) return;
    this.assetService.deleteAssignment(assignment.id).subscribe({
      next: () => {
        this.toast.success('Assignment deleted and asset returned to inventory');
        this.loadAllData();
      },
      error: (err) => this.toast.error(err.error?.message || 'Failed to delete assignment')
    });
  }

  private toDateInput(value: string | Date | undefined): string {
    if (!value) return new Date().toISOString().split('T')[0];
    const date = new Date(value);
    return isNaN(date.getTime()) ? new Date().toISOString().split('T')[0] : date.toISOString().split('T')[0];
  }

  closeAssignmentDrawer() {
    this.isAssignDrawerOpen.set(false);
    this.editingAssignmentId.set(null);
    this.editingAssignmentAsset.set(null);
  }

  openReturnModal(assignmentId: number) {
    if (!this.need('RETURN')) return;
    this.returnForm = {
      assignmentId,
      returnDate: new Date().toISOString().split('T')[0],
      conditionOnReturn: 'GOOD',
      assetNextStatus: 'AVAILABLE',
      notes: ''
    };
    this.isReturnModalOpen.set(true);
  }

  submitReturn() {
    this.assetService.returnAsset(this.returnForm.assignmentId, this.returnForm).subscribe({
      next: () => {
        this.toast.success('Asset returned to stock');
        this.isReturnModalOpen.set(false);
        this.loadAllData();
      },
      error: (err) => this.toast.error(err.error?.message || 'Failed to return asset')
    });
  }

  // ==========================================
  // Image Viewer Lightbox Methods
  // ==========================================
  openImageViewer(images: string[], index = 0) {
    if (!images || images.length === 0) return;
    this.previewImages.set(images);
    this.activeImageIndex.set(index);
  }

  closeImageViewer() {
    this.previewImages.set([]);
    this.activeImageIndex.set(0);
  }

  prevImage() {
    if (this.activeImageIndex() > 0) {
      this.activeImageIndex.update(i => i - 1);
    }
  }

  nextImage() {
    if (this.activeImageIndex() < this.previewImages().length - 1) {
      this.activeImageIndex.update(i => i + 1);
    }
  }

  // ==========================================
  // Hardware Request Actions
  // ==========================================
  requestFormErrors: Record<string, string> = {};
  requestFormError = signal('');
  requestSubmitting = signal(false);
  requestImagesUploading = signal(false);
  private readonly requestFieldOrder = ['requestType', 'category', 'subcategory', 'urgency', 'neededBy', 'subject', 'reason'];

  requestFormCategoryOptions(): SearchableSelectOption[] {
    const base = this.inventoryCategorySelectOptions();
    const cur = (this.requestForm?.category || '').trim();
    if (cur && !base.some(o => o.id === cur)) {
      return [{ id: cur, name: this.catLabel(cur) }, ...base];
    }
    return base;
  }

  requestFormSubcategoryOptions(): SearchableSelectOption[] {
    const cat = (this.requestForm?.category || '').trim();
    if (!cat) return [];
    const list = this.subcategoriesForCategory(cat);
    const cur = (this.requestForm?.subcategory || '').trim();
    const merged = cur && !list.includes(cur) ? [cur, ...list] : list;
    return merged.map(name => ({ id: name, name }));
  }

  onRequestCategoryChange(value: string) {
    this.requestForm.category = value || '';
    const validSubs = this.subcategoriesForCategory(this.requestForm.category);
    if (this.requestForm.subcategory && !validSubs.includes(this.requestForm.subcategory)) {
      this.requestForm.subcategory = '';
    }
    this.clearRequestFormError('category');
  }

  clearRequestFormError(field: string) {
    if (this.requestFormErrors[field]) delete this.requestFormErrors[field];
    this.requestFormError.set('');
  }

  onRequestNeededByChange() {
    this.clearRequestFormError('neededBy');
    const val = (this.requestForm.neededBy || '').trim();
    const todayYmd = this.toYmdDate(new Date());
    if (val && val < todayYmd) {
      this.requestFormErrors['neededBy'] = 'Needed-by date cannot be in the past.';
    }
  }

  private validateRequestForm(): boolean {
    const f = this.requestForm;
    const errors: Record<string, string> = {};

    if (!f.requestType) errors['requestType'] = 'Please select a request type.';
    if (!f.category?.trim()) errors['category'] = 'Please select a category.';
    if (!f.urgency) errors['urgency'] = 'Please select an urgency level.';

    const neededStr = (f.neededBy || '').trim();
    if (neededStr) {
      const todayYmd = this.toYmdDate(new Date());
      if (!/^\d{4}-\d{2}-\d{2}$/.test(neededStr) || Number.isNaN(new Date(`${neededStr}T00:00:00`).getTime())) {
        errors['neededBy'] = 'Enter a valid needed-by date.';
      } else if (neededStr < todayYmd) {
        errors['neededBy'] = 'Needed-by date cannot be in the past.';
      }
    }

    const subj = (f.subject || '').trim();
    if (!subj) {
      errors['subject'] = 'Please enter a short subject for your request.';
    } else if (subj.length < 3) {
      errors['subject'] = 'Subject must be at least 3 characters.';
    }

    const reason = (f.reason || '').trim();
    if (!reason) {
      errors['reason'] = 'Please provide a reason or justification.';
    } else if (reason.length < 5) {
      errors['reason'] = 'Justification must be at least 5 characters.';
    }

    this.requestFormErrors = errors;
    return Object.keys(errors).length === 0;
  }

  private focusFirstRequestError() {
    const firstField = this.requestFieldOrder.find(f => !!this.requestFormErrors[f]);
    if (!firstField) return;
    setTimeout(() => {
      const container = document.querySelector(`[data-req-field="${firstField}"]`) as HTMLElement | null;
      if (!container) return;
      container.scrollIntoView({ behavior: 'smooth', block: 'center' });
      const focusable = container.querySelector('input:not([disabled]), textarea:not([disabled]), select:not([disabled]), .select-trigger, button') as HTMLElement | null;
      focusable?.focus();
    }, 40);
  }

  openRequestDrawer() {
    this.editingRequestId.set(null);
    this.requestForm = {
      requestType: 'NEW_DEVICE',
      category: '',
      subcategory: '',
      urgency: 'MEDIUM',
      subject: '',
      reason: '',
      neededBy: '',
      workLocation: '',
      preferredSpecs: '',
      budget: '',
      images: []
    };
    this.requestFormErrors = {};
    this.requestFormError.set('');
    this.requestSubmitting.set(false);
    this.requestImagesUploading.set(false);
    this.isRequestDrawerOpen.set(true);
  }

  openEditRequestDrawer(data: HardwareRequest) {
    this.closeRequestDetail();
    this.editingRequestId.set(data.id);
    let imgs: string[] = [];
    if (data.images) {
      try {
        imgs = typeof data.images === 'string' ? JSON.parse(data.images) : data.images;
      } catch (e) { imgs = []; }
    }
    this.requestForm = {
      requestType: data.requestType || 'NEW_DEVICE',
      category: data.category || '',
      subcategory: data.requestDetails?.subcategory || '',
      urgency: data.urgency || 'MEDIUM',
      subject: data.subject || '',
      reason: data.reason || '',
      neededBy: data.requestDetails?.neededBy || '',
      workLocation: data.requestDetails?.workLocation || '',
      preferredSpecs: data.requestDetails?.preferredSpecs || '',
      budget: data.requestDetails?.budget || '',
      images: [...imgs]
    };
    this.requestFormErrors = {};
    this.requestFormError.set('');
    this.requestSubmitting.set(false);
    this.requestImagesUploading.set(false);
    this.isRequestDrawerOpen.set(true);
  }

  cancelRequest(requestId: number) {
    if (!confirm('Are you sure you want to cancel this hardware request?')) return;

    this.assetService.cancelHardwareRequest(requestId).subscribe({
      next: () => {
        this.toast.success('Hardware request cancelled');
        this.loadAllData();
      },
      error: (err) => this.toast.error(err.error?.message || 'Failed to cancel request')
    });
  }

  async deleteHardwareRequest(request: HardwareRequest) {
    const confirmed = await this.dialog.confirm(
      `This will permanently remove “${request.subject || request.reason || 'Hardware Request'}”. This action cannot be undone.`,
      'Delete hardware request?',
      'Delete request',
      'Keep request',
      'danger'
    );
    if (!confirmed) return;

    this.assetService.cancelHardwareRequest(request.id).subscribe({
      next: () => {
        this.closeRequestDetail();
        this.toast.success('Hardware request deleted');
        this.loadAllData();
      },
      error: (err) => this.toast.error(err.error?.message || 'Failed to delete request')
    });
  }

  onRequestFileSelected(event: any) {
    const files: FileList = event.target.files;
    if (!files || files.length === 0) return;

    const room = this.maxUploadFiles - this.requestForm.images.length;
    if (room <= 0) {
      this.toast.error(`Maximum of ${this.maxUploadFiles} attachments reached.`);
      event.target.value = '';
      return;
    }

    const picked = Array.from(files).slice(0, room);
    if (files.length > room) {
      this.toast.error(`You can attach up to ${this.maxUploadFiles} files total.`);
    }

    const valid = picked.filter(file => {
      if (file.size > this.maxUploadFileSizeBytes) {
        this.toast.error(`"${file.name}" is too large (${this.formatFileSize(file.size)}). Maximum allowed size is ${this.maxUploadFileSizeMb}MB.`);
        return false;
      }
      return true;
    });
    if (!valid.length) {
      event.target.value = '';
      return;
    }

    let left = valid.length;
    this.requestImagesUploading.set(true);
    valid.forEach(file => {
      this.uploadService.uploadFile(file).subscribe({
        next: (res) => {
          if (res?.url) {
            this.requestForm.images.push(res.url);
            this.toast.success('Attachment uploaded');
          }
        },
        error: (err) => this.toast.error(this.getUploadErrorMessage(err, file.name))
      }).add(() => {
        if (--left <= 0) this.requestImagesUploading.set(false);
      });
    });
    event.target.value = '';
  }

  removeRequestImage(index: number) {
    this.requestForm.images.splice(index, 1);
  }

  submitRequest() {
    if (this.requestSubmitting() || this.requestImagesUploading()) return;
    this.requestFormError.set('');

    if (!this.validateRequestForm()) {
      this.focusFirstRequestError();
      return;
    }

    const editId = this.editingRequestId();
    this.requestSubmitting.set(true);
    const req$ = editId
      ? this.assetService.updateHardwareRequest(editId, this.requestForm)
      : this.assetService.createHardwareRequest(this.requestForm);

    req$.subscribe({
      next: () => {
        this.toast.success(editId ? 'Hardware request updated successfully' : 'Hardware request submitted successfully');
        this.requestSubmitting.set(false);
        this.isRequestDrawerOpen.set(false);
        this.editingRequestId.set(null);
        this.loadAllData();
      },
      error: (err) => {
        const msg = err.error?.message || (editId ? 'Failed to update request' : 'Failed to submit request');
        this.requestFormError.set(msg);
        this.requestSubmitting.set(false);
      }
    });
  }

  openFulfillModal(requestId: number) {
    if (!this.need('ASSIGN')) return;
    this.fulfillForm = {
      requestId,
      fulfilledAssetId: this.availableAssets()[0]?.id || 0,
      rejectionReason: ''
    };
    this.isFulfillModalOpen.set(true);
  }

  openRejectModal(requestId: number) {
    this.rejectForm = {
      requestId,
      rejectionReason: ''
    };
    this.isRejectModalOpen.set(true);
  }

  submitReject() {
    const reason = this.rejectForm.rejectionReason.trim();
    if (!reason) {
      this.toast.error('Please enter a rejection reason');
      return;
    }

    if (reason.length > 100) {
      this.toast.error('Rejection reason cannot exceed 100 characters');
      return;
    }

    this.updateRequestStatus(this.rejectForm.requestId, 'REJECTED', reason);
    this.isRejectModalOpen.set(false);
  }

  updateRequestStatus(requestId: number, status: 'APPROVED' | 'REJECTED' | 'FULFILLED', rejectionReason?: string, fulfilledAssetId?: number) {
    this.requestActionLoading.set(true);
    this.assetService.updateHardwareRequestStatus(requestId, { status, rejectionReason, fulfilledAssetId }).subscribe({
      next: () => {
        this.toast.success(`Request marked as ${status.toLowerCase()}`);
        this.isFulfillModalOpen.set(false);
        this.loadAllData();
        this.requestActionLoading.set(false);
      },
      error: (err) => {
        this.toast.error(err.error?.message || 'Failed to update request');
        this.requestActionLoading.set(false);
      }
    });
  }
}
