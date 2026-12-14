import { Component, computed, effect, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { NavigationEnd, Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { filter } from 'rxjs';
import {
  LucideFolderLock, LucideClock, LucideStar, LucideFolder, LucidePlus, LucideUpload, LucideFolderPlus,
  LucideSettings2, LucideSearch, LucideArrowLeft, LucideChevronDown,
} from '@lucide/angular';
import { AuthService } from '../services/auth.service';
import { VaultService, VaultFolder, FOLDER_COLORS } from '../services/vault.service';
import { VaultUploadModalComponent } from './vault-upload-modal';
import { VaultFolderModalComponent } from './vault-folder-modal';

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
    VaultUploadModalComponent, VaultFolderModalComponent,
  ],
  templateUrl: './vault-shell.html',
  styleUrls: ['./vault.css'],
})
export class VaultShellComponent {
  private auth = inject(AuthService);
  private router = inject(Router);
  vault = inject(VaultService);

  user = this.auth.currentUser;
  isSuper = computed(() => ['SUPERADMIN', 'SUPER_ADMIN'].includes(String(this.user()?.role || '').toUpperCase()));
  name = computed(() => {
    const e = this.user()?.employee;
    return e ? `${e.firstName} ${e.lastName || ''}`.trim() : (this.user()?.email || '');
  });
  roleLabel = computed(() => (this.isSuper() ? 'Super Admin' : String(this.user()?.employee?.designation?.name || this.user()?.role || '').replace(/_/g, ' ')));
  folders = signal<VaultFolder[]>([]);
  newOpen = signal(false);
  search = '';
  colors = FOLDER_COLORS;

  constructor() {
    document.title = 'Document Vault · MIRA';
    if (!this.user()) this.auth.getMe().subscribe({ error: () => this.router.navigate(['/login'], { queryParams: { returnUrl: '/vault' } }) });
    effect(() => { this.vault.changed(); this.loadFolders(); });
    this.router.events.pipe(filter((e) => e instanceof NavigationEnd)).subscribe(() => this.newOpen.set(false));
  }

  loadFolders() {
    this.vault.folders().subscribe({ next: (f) => this.folders.set(f || []), error: () => this.folders.set([]) });
  }

  doSearch() {
    const q = this.search.trim();
    this.router.navigate(['/vault'], { queryParams: q ? { q } : {} });
  }

  openUpload() { this.newOpen.set(false); this.vault.uploadModal.set({ mode: 'new' }); }
  openNewFolder() { this.newOpen.set(false); this.vault.folderModal.set({}); }
  initials() {
    const n = this.name() || 'M';
    return n.split(' ').map((p: string) => p[0]).slice(0, 2).join('').toUpperCase();
  }
}
