import { Component, HostListener, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { Router } from '@angular/router';
import { HotToastService } from '@ngneat/hot-toast';
import {
  LucideEye, LucidePencil, LucideUpload, LucideHistory, LucideUsers, LucideEyeOff, LucideSend, LucideTrash2, LucideDownload,
} from '@lucide/angular';
import { VaultService, VaultManageRow, fileSize } from '../services/vault.service';

/**
 * The Super Admin's document menu (View, Edit details & audience, Upload new
 * version, Version history, Who opened it, Publish/Unpublish, Delete) with its
 * drawer and confirm pop-up. Shared by Manage Documents and the My Vault lists
 * (14 Dec 2026), so admins don't have to go to Manage Documents for these.
 */
@Component({
  selector: 'app-vault-doc-actions',
  standalone: true,
  imports: [CommonModule, LucideEye, LucidePencil, LucideUpload, LucideHistory, LucideUsers, LucideEyeOff, LucideSend, LucideTrash2, LucideDownload],
  templateUrl: './vault-doc-actions.html',
  styleUrls: ['./vault.css'],
})
export class VaultDocActionsComponent {
  private router = inject(Router);
  private toast = inject(HotToastService);
  vault = inject(VaultService);
  fileSize = fileSize;

  private row = signal<VaultManageRow | null>(null);
  menuPos = signal<{ top: number; left: number }>({ top: 0, left: 0 });
  drawer = signal<null | { kind: 'versions' | 'log'; row: VaultManageRow; items: any[]; loading: boolean }>(null);
  confirm = signal<null | { title: string; text: string; danger?: boolean; ok: string; run: () => void }>(null);
  busyDownload = signal<number | null>(null);
  menuRow = computed(() => this.row());

  /** Opens the menu under the clicked button (fixed position, so tables don't clip it). */
  open(r: VaultManageRow | null | undefined, ev: MouseEvent) {
    ev.stopPropagation();
    if (!r) return;
    if (this.row()?.id === r.id) { this.row.set(null); return; }
    const b = (ev.currentTarget as HTMLElement).getBoundingClientRect();
    const h = 330;
    const top = b.bottom + h > window.innerHeight ? Math.max(8, b.top - h) : b.bottom + 4;
    this.menuPos.set({ top, left: Math.max(8, b.right - 230) });
    this.row.set(r);
  }
  @HostListener('document:click') closeMenu() { this.row.set(null); }

  view(r: VaultManageRow) { this.row.set(null); this.router.navigate(['/vault/doc', r.id]); }
  edit(r: VaultManageRow) { this.row.set(null); this.vault.uploadModal.set({ mode: 'edit', doc: r }); }
  newVersion(r: VaultManageRow) { this.row.set(null); this.vault.uploadModal.set({ mode: 'version', doc: r }); }

  download(r: VaultManageRow, versionId?: number, name?: string) {
    this.busyDownload.set(versionId || r.id);
    this.vault.file(r.id, true, versionId).subscribe({
      next: (b) => { this.busyDownload.set(null); this.vault.saveBlob(b, name || r.version?.fileName || r.title); },
      error: () => { this.busyDownload.set(null); this.toast.error('Could not download the file'); },
    });
  }

  showVersions(r: VaultManageRow) {
    this.row.set(null);
    this.drawer.set({ kind: 'versions', row: r, items: [], loading: true });
    this.vault.versions(r.id).subscribe({
      next: (v) => this.drawer.update((d) => (d ? { ...d, items: v, loading: false } : d)),
      error: () => this.drawer.update((d) => (d ? { ...d, loading: false } : d)),
    });
  }
  showLog(r: VaultManageRow) {
    this.row.set(null);
    this.drawer.set({ kind: 'log', row: r, items: [], loading: true });
    this.vault.log(r.id).subscribe({
      next: (v) => this.drawer.update((d) => (d ? { ...d, items: v, loading: false } : d)),
      error: () => this.drawer.update((d) => (d ? { ...d, loading: false } : d)),
    });
  }
  uniqueReaders(items: any[]) { return new Set(items.map((i) => i.code || i.name)).size; }

  publish(r: VaultManageRow) {
    this.row.set(null);
    this.confirm.set({
      title: 'Publish this document?', ok: 'Publish',
      text: `"${r.title}" will be visible to ${r.audienceCount} ${r.audienceCount === 1 ? 'person' : 'people'} (${r.audienceLabel}), and they will get a notification.`,
      run: () => this.vault.publish(r.id).subscribe({ next: () => this.done('Published'), error: (e) => this.fail(e) }),
    });
  }
  unpublish(r: VaultManageRow) {
    this.row.set(null);
    this.confirm.set({
      title: 'Unpublish this document?', ok: 'Unpublish',
      text: `"${r.title}" will be hidden from everyone until you publish it again. Nothing is deleted.`,
      run: () => this.vault.unpublish(r.id).subscribe({ next: () => this.done('Unpublished'), error: (e) => this.fail(e) }),
    });
  }
  remove(r: VaultManageRow) {
    this.row.set(null);
    this.confirm.set({
      title: 'Delete this document?', ok: 'Delete', danger: true,
      text: `"${r.title}" and all its versions will be deleted. This cannot be undone. (If you only want to hide it, use Unpublish.)`,
      run: () => this.vault.remove(r.id).subscribe({ next: () => this.done('Deleted'), error: (e) => this.fail(e) }),
    });
  }
  runConfirm() { const c = this.confirm(); this.confirm.set(null); c?.run(); }

  private done(msg: string) { this.toast.success(msg); this.vault.changed.update((n) => n + 1); }
  private fail(e: any) { this.toast.error(e?.error?.message || 'Something went wrong'); }
}
