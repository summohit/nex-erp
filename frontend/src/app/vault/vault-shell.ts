import { Component, computed, effect, ElementRef, HostListener, inject, OnDestroy, signal, ViewChild } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { NavigationEnd, Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { catchError, debounceTime, distinctUntilChanged, filter, of, Subject, switchMap, takeUntil } from 'rxjs';
import { HotToastService } from '@ngneat/hot-toast';
import {
  LucideFolderLock, LucideClock, LucideStar, LucideFolder, LucidePlus, LucideUpload, LucideFolderPlus,
  LucideSettings2, LucideSearch, LucideArrowLeft, LucideChevronDown,
} from '@lucide/angular';
import { AuthService } from '../services/auth.service';
import { VaultService, VaultDoc, VaultFolder, FOLDER_COLORS } from '../services/vault.service';
import { VaultUploadModalComponent } from './vault-upload-modal';
import { VaultFolderModalComponent } from './vault-folder-modal';
import { VaultFileIconComponent } from './vault-file-icon';

/**
 * Document Vault (14 Dec 2026): its own app in its own browser tab, with a
 * Drive-style top bar and sidebar (the user's mockups). Same login as MIRA.
 */
@Component({
  selector: 'app-vault-shell',
  standalone: true,
  imports: [
    CommonModule, FormsModule, RouterOutlet, RouterLink, RouterLinkActive,
    LucideFolderLock, LucideClock, LucideStar, LucideFolder, LucidePlus, LucideUpload, LucideFolderPlus,
    LucideSettings2, LucideSearch, LucideArrowLeft, LucideChevronDown,
    VaultUploadModalComponent, VaultFolderModalComponent, VaultFileIconComponent,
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
  newOpen = signal(false);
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
    if (!this.user()) this.auth.getMe().subscribe({ error: () => this.router.navigate(['/login'], { queryParams: { returnUrl: '/vault' } }) });
    effect(() => { this.vault.changed(); this.loadFolders(); });
    this.router.events.pipe(filter((e) => e instanceof NavigationEnd), takeUntil(this.destroy$)).subscribe(() => {
      this.newOpen.set(false);
      this.suggestOpen.set(false);
      this.activeIndex.set(-1);
    });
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

  ngOnDestroy() {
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
    if (!this.el.nativeElement.querySelector('.v-search-shell')?.contains(ev.target as Node)) {
      this.suggestOpen.set(false);
      this.searchFocused.set(false);
      this.activeIndex.set(-1);
    }
  }

  @HostListener('document:keydown', ['$event'])
  onGlobalKeydown(ev: KeyboardEvent) {
    if (ev.ctrlKey || ev.metaKey || ev.altKey) return;
    const target = ev.target as HTMLElement | null;
    if (target && (['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName) || target.isContentEditable)) return;
    if (ev.key === '/') {
      ev.preventDefault();
      this.searchInputRef?.nativeElement.focus();
      this.searchInputRef?.nativeElement.select();
    }
  }

  openUpload() { this.newOpen.set(false); this.vault.uploadModal.set({ mode: 'new' }); }
  openNewFolder() { this.newOpen.set(false); this.vault.folderModal.set({}); }
  initials() {
    const n = this.name() || 'M';
    return n.split(' ').map((p: string) => p[0]).slice(0, 2).join('').toUpperCase();
  }

  // Drag-and-drop onto left sidebar folders (Super Admin only)
  dragOverFolderId = signal<number | null>(null);

  onFolderDragOver(f: VaultFolder, ev: DragEvent) {
    const doc = this.vault.draggingDoc();
    if (!this.isSuper() || !doc || doc.folderId === f.id) return;
    ev.preventDefault();
    if (ev.dataTransfer) ev.dataTransfer.dropEffect = 'move';
    if (this.dragOverFolderId() !== f.id) this.dragOverFolderId.set(f.id);
  }

  onFolderDragLeave(f: VaultFolder) {
    if (this.dragOverFolderId() === f.id) this.dragOverFolderId.set(null);
  }

  onFolderDrop(f: VaultFolder, ev: DragEvent) {
    const doc = this.vault.draggingDoc();
    this.dragOverFolderId.set(null);
    this.vault.draggingDoc.set(null);
    if (!this.isSuper() || !doc || doc.folderId === f.id) return;
    ev.preventDefault();
    this.vault.moveDocuments([doc.id], f.id).subscribe({
      next: () => {
        this.toast.success(`Moved "${doc.title}" to ${f.name}`);
        this.vault.changed.update((n) => n + 1);
      },
      error: (e) => this.toast.error(e?.error?.message || 'Could not move that document'),
    });
  }
}
