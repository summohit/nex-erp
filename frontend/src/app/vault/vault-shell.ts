import { Component, computed, effect, ElementRef, HostListener, inject, OnDestroy, signal, ViewChild } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { NavigationEnd, Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { catchError, debounceTime, distinctUntilChanged, filter, of, Subject, switchMap, takeUntil } from 'rxjs';
import { HotToastService } from '@ngneat/hot-toast';
import {
  LucideFolderLock, LucideClock, LucideStar, LucideFolder, LucidePlus, LucideUpload, LucideFolderPlus,
  LucideSettings2, LucideHistory, LucideSearch, LucideArrowLeft, LucideChevronDown, LucideChevronRight,
  LucideFolderOpen, LucideUsers, LucidePencil,
} from '@lucide/angular';
import { AuthService } from '../services/auth.service';
import { VaultService, VaultDoc, VaultFolder, FOLDER_COLORS } from '../services/vault.service';
import { VaultUploadModalComponent } from './vault-upload-modal';
import { VaultUploadTrayComponent } from './vault-upload-tray';
import { VaultFolderModalComponent } from './vault-folder-modal';
import { VaultFolderMembersComponent } from './vault-folder-members';
import { VaultFileIconComponent } from './vault-file-icon';

/**
 * Document Vault (14 Dec 2026): its own app in its own browser tab, with a
 * Drive-style top bar and sidebar (the user's mockups). Same login as MIRA.
 */
/** Vault tab icon: white folder with a padlock on MIRA blue. */
const VAULT_ICON = `data:image/svg+xml,%3Csvg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"%3E %3Crect width="64" height="64" rx="14" fill="%231d4ed8"/%3E %3Cpath d="M12 22a4 4 0 0 1 4-4h10l5 5h17a4 4 0 0 1 4 4v19a4 4 0 0 1-4 4H16a4 4 0 0 1-4-4z" fill="%23fff"/%3E %3Crect x="25" y="33" width="14" height="11" rx="2" fill="%231d4ed8"/%3E %3Cpath d="M28 33v-3a4 4 0 0 1 8 0v3" fill="none" stroke="%231d4ed8" stroke-width="2.6" stroke-linecap="round"/%3E%3C/svg%3E`;

@Component({
  selector: 'app-vault-shell',
  standalone: true,
  imports: [
    CommonModule, FormsModule, RouterOutlet, RouterLink, RouterLinkActive,
    LucideFolderLock, LucideClock, LucideStar, LucideFolder, LucidePlus, LucideUpload, LucideFolderPlus,
    LucideSettings2, LucideHistory, LucideSearch, LucideArrowLeft, LucideChevronDown, LucideChevronRight,
    LucideFolderOpen, LucideUsers, LucidePencil,
    VaultUploadModalComponent, VaultUploadTrayComponent, VaultFolderModalComponent, VaultFolderMembersComponent, VaultFileIconComponent,
  ],
  templateUrl: './vault-shell.html',
  styleUrls: ['./vault.css'],
})
export class VaultShellComponent implements OnDestroy {
  private auth = inject(AuthService);
  private router = inject(Router);
  private toast = inject(HotToastService);
  private el = inject(ElementRef);
  vault = inject(VaultService);
  @ViewChild('vaultSearchInput') searchInputRef?: ElementRef<HTMLInputElement>;

  user = this.auth.currentUser;
  isSuper = computed(() => ['SUPERADMIN', 'SUPER_ADMIN'].includes(String(this.user()?.role || '').toUpperCase()));
  name = computed(() => {
    const e = this.user()?.employee;
    return e ? `${e.firstName} ${e.lastName || ''}`.trim() : (this.user()?.email || '');
  });
  roleLabel = computed(() => (this.isSuper() ? 'Super Admin' : String(this.user()?.employee?.designation?.name || this.user()?.role || '').replace(/_/g, ' ')));
  folders = signal<VaultFolder[]>([]);
  collapsedIds = signal<Set<number>>(new Set());
  /** Sidebar tree (16 Dec 2026): collapsible hierarchy with depth, children flag, and branch guides. */
  folderTree = computed(() => {
    const all = this.folders();
    const collapsed = this.collapsedIds();
    const ids = new Set(all.map((f) => f.id));
    const childMap = new Map<number, VaultFolder[]>();
    for (const f of all) {
      if (f.parentId && ids.has(f.parentId)) {
        const list = childMap.get(f.parentId) || [];
        list.push(f);
        childMap.set(f.parentId, list);
      }
    }
    const out: { f: VaultFolder; level: number; hasChildren: boolean; expanded: boolean; isLast: boolean }[] = [];
    const add = (f: VaultFolder, level: number, isLast: boolean) => {
      if (out.length > 500) return;
      const children = childMap.get(f.id) || [];
      const hasChildren = children.length > 0;
      const expanded = hasChildren && !collapsed.has(f.id);
      out.push({ f, level, hasChildren, expanded, isLast });
      if (expanded) {
        children.forEach((c, idx) => add(c, level + 1, idx === children.length - 1));
      }
    };
    const roots = all.filter((f) => !f.parentId || !ids.has(f.parentId));
    roots.forEach((f, idx) => add(f, 0, idx === roots.length - 1));
    return out;
  });

  toggleFolderExpand(id: number, ev: Event) {
    ev.preventDefault();
    ev.stopPropagation();
    const next = new Set(this.collapsedIds());
    if (next.has(id)) next.delete(id);
    else next.add(id);
    this.collapsedIds.set(next);
  }

  private expandAncestorsForUrl(url: string) {
    const m = url.match(/\/vault\/folder\/(\d+)/);
    if (!m) return;
    const activeId = Number(m[1]);
    const active = this.folders().find((f) => f.id === activeId);
    if (!active?.path?.length) return;
    const collapsed = this.collapsedIds();
    const ancestorIds = active.path.slice(0, -1).map((p) => p.id);
    if (ancestorIds.some((aid) => collapsed.has(aid))) {
      const next = new Set(collapsed);
      ancestorIds.forEach((aid) => next.delete(aid));
      this.collapsedIds.set(next);
    }
  }
  newOpen = signal(false);
  drawerOpen = signal(false);
  fabOpen = signal(false);
  sideFolderMenu = signal<{ folder: VaultFolder; top: number; left: number } | null>(null);
  currentFolderId = signal<number | null>(null);
  searchQuery = signal('');
  searchFocused = signal(false);
  suggestOpen = signal(false);
  suggestLoading = signal(false);
  suggestDocs = signal<VaultDoc[]>([]);
  activeIndex = signal(-1);
  colors = FOLDER_COLORS;

  private searchInput$ = new Subject<string>();
  private destroy$ = new Subject<void>();

  matchingFolders = computed(() => {
    const q = this.searchQuery().trim().toLowerCase();
    if (!q) return [];
    return this.folders().filter((f) => f.name.toLowerCase().includes(q)).slice(0, 3);
  });

  showDropdown = computed(() => this.suggestOpen() && this.searchQuery().trim().length > 0);

  flatSuggestions = computed(() => [
    ...this.matchingFolders().map((folder) => ({ kind: 'folder' as const, folder })),
    ...this.suggestDocs().map((doc) => ({ kind: 'doc' as const, doc })),
  ]);

  constructor() {
    document.title = 'Document Vault · MIRA';
    // Vault's own tab icon (16 Dec 2026); MIRA's icons come back on leaving the Vault.
    this.savedIcons = Array.from(document.querySelectorAll<HTMLLinkElement>('link[rel~="icon"]')).map((l) => [l, l.href] as [HTMLLinkElement, string]);
    this.savedIcons.forEach(([l]) => { l.href = VAULT_ICON; l.type = 'image/svg+xml'; });
    if (!this.user()) this.auth.getMe().subscribe({ error: () => this.router.navigate(['/login'], { queryParams: { returnUrl: '/vault' } }) });
    effect(() => { this.vault.changed(); this.loadFolders(); });
    this.router.events.pipe(filter((e) => e instanceof NavigationEnd), takeUntil(this.destroy$)).subscribe((e: any) => {
      const url = e?.urlAfterRedirects || this.router.url;
      this.newOpen.set(false);
      this.drawerOpen.set(false);
      this.fabOpen.set(false);
      this.sideFolderMenu.set(null);
      this.suggestOpen.set(false);
      this.activeIndex.set(-1);
      const fm = url.match(/\/vault\/folder\/(\d+)/);
      this.currentFolderId.set(fm ? Number(fm[1]) : null);
      this.expandAncestorsForUrl(url);
    });
    const initFm = this.router.url.match(/\/vault\/folder\/(\d+)/);
    this.currentFolderId.set(initFm ? Number(initFm[1]) : null);
    this.searchInput$.pipe(
      debounceTime(180),
      distinctUntilChanged(),
      switchMap((raw) => {
        const q = raw.trim();
        if (!q) {
          this.suggestLoading.set(false);
          return of([] as VaultDoc[]);
        }
        this.suggestLoading.set(true);
        return this.vault.documents({ search: q }).pipe(catchError(() => of([] as VaultDoc[])));
      }),
      takeUntil(this.destroy$),
    ).subscribe((rows) => {
      this.suggestDocs.set((rows || []).slice(0, 6));
      this.suggestLoading.set(false);
      this.activeIndex.set(-1);
    });
  }

  private savedIcons: [HTMLLinkElement, string][] = [];

  ngOnDestroy() {
    this.savedIcons.forEach(([l, href]) => { l.href = href; l.type = 'image/png'; });
    this.destroy$.next();
    this.destroy$.complete();
  }

  loadFolders() {
    this.vault.folders().subscribe({ next: (f) => this.folders.set(f || []), error: () => this.folders.set([]) });
  }

  onSearchInput(val: string) {
    this.searchQuery.set(val);
    this.activeIndex.set(-1);
    this.suggestOpen.set(val.trim().length > 0);
    this.searchInput$.next(val);
  }

  onSearchFocus() {
    this.searchFocused.set(true);
    if (this.searchQuery().trim()) {
      this.suggestOpen.set(true);
      this.searchInput$.next(this.searchQuery());
    }
  }

  onSearchKeydown(ev: KeyboardEvent) {
    if (ev.key === 'Escape') {
      this.suggestOpen.set(false);
      this.activeIndex.set(-1);
      (ev.target as HTMLElement)?.blur();
      return;
    }
    const items = this.flatSuggestions();
    if (!this.showDropdown() || !items.length) return;
    if (ev.key === 'ArrowDown') {
      ev.preventDefault();
      this.activeIndex.update((i) => (i + 1) % items.length);
    } else if (ev.key === 'ArrowUp') {
      ev.preventDefault();
      this.activeIndex.update((i) => (i <= 0 ? items.length - 1 : i - 1));
    } else if (ev.key === 'Enter' && this.activeIndex() >= 0) {
      ev.preventDefault();
      const item = items[this.activeIndex()];
      if (item?.kind === 'folder') this.pickFolder(item.folder);
      else if (item?.kind === 'doc') this.pickDoc(item.doc);
    }
  }

  pickFolder(f: VaultFolder) {
    this.suggestOpen.set(false);
    this.searchFocused.set(false);
    this.activeIndex.set(-1);
    this.router.navigate(['/vault/folder', f.id]);
  }

  pickDoc(d: VaultDoc) {
    this.suggestOpen.set(false);
    this.searchFocused.set(false);
    this.activeIndex.set(-1);
    this.router.navigate(['/vault/doc', d.id]);
  }

  clearSearch() {
    this.searchQuery.set('');
    this.suggestDocs.set([]);
    this.suggestOpen.set(false);
    this.activeIndex.set(-1);
    this.searchInput$.next('');
    this.doSearch();
  }

  doSearch() {
    const q = this.searchQuery().trim();
    this.suggestOpen.set(false);
    this.activeIndex.set(-1);
    this.router.navigate(['/vault'], { queryParams: q ? { q } : {} });
  }

  @HostListener('document:click', ['$event'])
  onDocumentClick(ev: MouseEvent) {
    if (this.sideFolderMenu()) this.sideFolderMenu.set(null);
    if (!this.el.nativeElement.querySelector('.v-search-shell')?.contains(ev.target as Node)) {
      this.suggestOpen.set(false);
      this.searchFocused.set(false);
      this.activeIndex.set(-1);
    }
  }

  @HostListener('document:keydown', ['$event'])
  onGlobalKeydown(ev: KeyboardEvent) {
    if (ev.key === 'Escape') {
      if (this.sideFolderMenu()) { this.sideFolderMenu.set(null); return; }
      if (this.fabOpen()) { this.fabOpen.set(false); return; }
      if (this.drawerOpen()) { this.drawerOpen.set(false); return; }
    }
    if (ev.ctrlKey || ev.metaKey || ev.altKey) return;
    const target = ev.target as HTMLElement | null;
    if (target && (['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName) || target.isContentEditable)) return;
    if (ev.key === '/') {
      ev.preventDefault();
      this.searchInputRef?.nativeElement.focus();
      this.searchInputRef?.nativeElement.select();
    }
  }

  /** New → Document / Spreadsheet / Presentation (16 Dec 2026): make it, then open the editor in a new tab. */
  createBlank(kind: 'document' | 'spreadsheet' | 'presentation') {
    this.newOpen.set(false); this.fabOpen.set(false); this.drawerOpen.set(false);
    const tab = window.open('', '_blank'); // opened now so the popup blocker allows it
    this.vault.createBlank(kind, this.currentFolderId()).subscribe({
      next: (r) => {
        this.vault.changed.update((n) => n + 1);
        if (tab) tab.location.href = `/vault/edit/${r.id}`; else window.location.href = `/vault/edit/${r.id}`;
      },
      error: (e) => { tab?.close(); alert(e?.error?.message || 'Could not create the file.'); },
    });
  }
  openUpload() {
    this.newOpen.set(false);
    this.fabOpen.set(false);
    this.drawerOpen.set(false);
    const fid = this.currentFolderId();
    this.vault.uploadModal.set({ mode: 'new', folderId: fid ?? undefined });
  }
  openNewFolder() {
    this.newOpen.set(false);
    this.fabOpen.set(false);
    this.drawerOpen.set(false);
    const fid = this.currentFolderId();
    this.vault.folderModal.set(fid ? { parentId: fid } : {});
  }
  toggleDrawer(ev?: Event) { ev?.stopPropagation(); this.fabOpen.set(false); this.drawerOpen.set(!this.drawerOpen()); }
  closeDrawer() { this.drawerOpen.set(false); }
  toggleFab(ev?: Event) { ev?.stopPropagation(); this.drawerOpen.set(false); this.fabOpen.set(!this.fabOpen()); }

  openSideFolderMenu(f: VaultFolder, ev: MouseEvent) {
    ev.preventDefault();
    ev.stopPropagation();
    const menuW = 220;
    const menuH = this.isSuper() ? 220 : 100;
    const left = Math.max(12, Math.min(ev.clientX, window.innerWidth - menuW - 12));
    const top = Math.max(12, Math.min(ev.clientY, window.innerHeight - menuH - 12));
    this.sideFolderMenu.set({ folder: f, top, left });
  }
  sideOpenFolder(f: VaultFolder) {
    this.sideFolderMenu.set(null);
    this.drawerOpen.set(false);
    this.router.navigate(['/vault/folder', f.id]);
  }
  sideInspectFolder(f: VaultFolder) {
    this.sideFolderMenu.set(null);
    this.drawerOpen.set(false);
    this.router.navigate(['/vault/folder', f.id], { queryParams: { details: '1' } });
  }
  sideFolderMembers(f: VaultFolder) {
    this.sideFolderMenu.set(null);
    this.vault.folderMembersFor.set(f);
  }
  sideEditFolder(f: VaultFolder) {
    this.sideFolderMenu.set(null);
    this.vault.folderModal.set({ folder: f });
  }
  sideNewSubfolder(f: VaultFolder) {
    this.sideFolderMenu.set(null);
    this.vault.folderModal.set({ parentId: f.id });
  }
  initials() {
    const n = this.name() || 'M';
    return n.split(' ').map((p: string) => p[0]).slice(0, 2).join('').toUpperCase();
  }

  // Drag-and-drop onto left sidebar folders (Super Admin: internal doc move OR desktop file upload)
  dragOverFolderId = signal<number | null>(null);

  private isOsFileDrag(ev: DragEvent): boolean {
    if (this.vault.draggingDoc()) return false;
    return Array.from(ev.dataTransfer?.types || []).includes('Files');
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
      if (ev.dataTransfer) ev.dataTransfer.dropEffect = 'copy';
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
      this.vault.enqueueDropUpload(files, { id: f.id, name: f.name });
    }
  }
}
