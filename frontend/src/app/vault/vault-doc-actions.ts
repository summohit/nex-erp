import { VaultVersionPanelComponent } from './vault-version-panel';
import { Component, HostListener, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { HotToastService } from '@ngneat/hot-toast';
import {
  LucideEye, LucidePencil, LucideUpload, LucideHistory, LucideUsers, LucideEyeOff, LucideSend, LucideTrash2, LucideDownload, LucideSearch, LucideFolder, LucideStar,
} from '@lucide/angular';
import { VaultService, VaultDoc, VaultManageRow, VaultAudienceDetail, VaultAckTracker, VaultFolder, FOLDER_COLORS, fileSize } from '../services/vault.service';
import { VaultFileIconComponent } from './vault-file-icon';

/**
 * The Super Admin's document menu (View, Edit details & audience, Upload new
 * version, Version history, Who opened it, Publish/Unpublish, Delete) with its
 * drawer, confirm pop-up, Move to folder pop-up, and Audience pop-up. Shared by
 * Manage Documents and the My Vault lists (14 Dec 2026).
 */
@Component({
  selector: 'app-vault-doc-actions',
  standalone: true,
  imports: [CommonModule, FormsModule, VaultFileIconComponent, VaultVersionPanelComponent, LucideEye, LucidePencil, LucideUpload, LucideHistory, LucideUsers, LucideEyeOff, LucideSend, LucideTrash2, LucideDownload, LucideSearch, LucideFolder, LucideStar],
  templateUrl: './vault-doc-actions.html',
  styleUrls: ['./vault.css'],
})
export class VaultDocActionsComponent {
  /** Move dialog: show a sub-folder's full path (16 Dec 2026). */
  pathName = (p: { name: string }) => p.name;
  folderPath(f: { name: string; path?: { name: string }[] }) { return (f.path?.length ? f.path : [{ name: f.name }]).map((p) => p.name).join(' › '); }
  private router = inject(Router);
  private toast = inject(HotToastService);
  vault = inject(VaultService);
  fileSize = fileSize;
  colors = FOLDER_COLORS;

  private row = signal<VaultManageRow | null>(null);
  menuPos = signal<{ top: number; left: number }>({ top: 0, left: 0 });
  drawer = signal<null | { kind: 'versions' | 'log'; row: VaultManageRow; items: any[]; loading: boolean }>(null);
  /**
   * Confirm pop-up. `text` is the plain message; the optional fields only shape
   * how it is shown (icon, list of affected documents, warning and tip lines).
   */
  confirm = signal<null | {
    title: string; text: string; danger?: boolean; ok: string; run: () => void;
    kind?: 'delete' | 'publish' | 'unpublish' | 'folder';
    lead?: string; items?: string[]; warn?: string; tip?: string;
  }>(null);
  busyDownload = signal<number | null>(null);
  menuRow = computed(() => this.row());
  docExtras = signal<null | { doc?: VaultDoc | null; onStar?: () => void; onDownload?: () => void; onDetails?: () => void }>(null);
  userMenu = signal<null | { doc: VaultDoc; onStar?: () => void; onDownload?: () => void; onDetails?: () => void }>(null);

  // Read Acknowledgment Tracker modal (Super Admin)
  ackModal = signal<null | { row: VaultManageRow; loading: boolean; reminding: boolean; tab: 'pending' | 'acknowledged'; data: VaultAckTracker | null }>(null);
  ackSearch = signal('');
  filteredAckList = computed(() => {
    const m = this.ackModal();
    if (!m?.data) return [];
    const list = m.tab === 'pending' ? m.data.pending : m.data.acknowledged;
    const q = this.ackSearch().trim().toLowerCase();
    if (!q) return list;
    return list.filter((u) => `${u.name} ${u.code || ''} ${u.designation || ''} ${u.department || ''}`.toLowerCase().includes(q));
  });

  showAcknowledgments(r: VaultManageRow, ev?: MouseEvent) {
    ev?.stopPropagation();
    this.closeMenu();
    this.ackSearch.set('');
    this.ackModal.set({ row: r, loading: true, reminding: false, tab: 'pending', data: null });
    this.vault.acknowledgments(r.id).subscribe({
      next: (data) => this.ackModal.update((m) => (m && m.row.id === r.id ? {
        ...m,
        loading: false,
        data,
        tab: data.pendingCount > 0 ? 'pending' : 'acknowledged',
      } : m)),
      error: (e) => {
        this.ackModal.set(null);
        this.fail(e);
      },
    });
  }

  setAckTab(tab: 'pending' | 'acknowledged') {
    this.ackModal.update((m) => (m ? { ...m, tab } : m));
  }

  remindUnread() {
    const m = this.ackModal();
    if (!m?.data || m.reminding || !m.data.pendingCount) return;
    this.ackModal.set({ ...m, reminding: true });
    this.vault.remindUnread(m.row.id).subscribe({
      next: (res) => {
        this.ackModal.update((cur) => (cur ? { ...cur, reminding: false } : cur));
        this.toast.success(`Sent reminder to ${res.reminded} unread ${res.reminded === 1 ? 'person' : 'people'}`);
      },
      error: (e) => {
        this.ackModal.update((cur) => (cur ? { ...cur, reminding: false } : cur));
        this.fail(e);
      },
    });
  }

  ackPercent(d: VaultAckTracker): number {
    return d.total > 0 ? Math.round((d.acknowledgedCount / d.total) * 100) : 0;
  }

  // "View all users" audience modal
  audienceModal = signal<null | { row: VaultManageRow; loading: boolean; data: VaultAudienceDetail | null }>(null);
  audienceSearch = signal('');
  filteredAudienceUsers = computed(() => {
    const m = this.audienceModal();
    const users = m?.data?.users || [];
    const q = this.audienceSearch().trim().toLowerCase();
    if (!q) return users;
    return users.filter((u) =>
      `${u.name} ${u.code || ''} ${u.designation || ''} ${u.department || ''}`.toLowerCase().includes(q));
  });

  initials(name: string) {
    return String(name || '?').split(' ').filter(Boolean).map((w) => w[0]).slice(0, 2).join('').toUpperCase() || '?';
  }

  audTone(type?: string | null) {
    const t = String(type || '').toLowerCase();
    if (t.includes('department')) return 'dept';
    if (t.includes('manager') || t === 'pms') return 'pm';
    if (t.includes('named') || t.includes('people')) return 'people';
    if (t.includes('custom')) return 'custom';
    return 'all';
  }

  showAudience(r: VaultManageRow, ev?: MouseEvent) {
    ev?.stopPropagation();
    this.row.set(null);
    this.audienceSearch.set('');
    this.audienceModal.set({ row: r, loading: true, data: null });
    this.vault.audienceMembers(r.id).subscribe({
      next: (data) => this.audienceModal.update((m) => (m && m.row.id === r.id ? { ...m, loading: false, data } : m)),
      error: (e) => {
        this.audienceModal.set(null);
        this.fail(e);
      },
    });
  }

  /** Opens the menu under the clicked button (fixed position, so tables don't clip it). */
  open(r: VaultManageRow | null | undefined, ev: MouseEvent) {
    ev.stopPropagation();
    if (!r) return;
    if (this.row()?.id === r.id) { this.closeMenu(); return; }
    this.userMenu.set(null);
    this.docExtras.set(null);
    const b = (ev.currentTarget as HTMLElement).getBoundingClientRect();
    const h = 330;
    const top = b.bottom + h > window.innerHeight ? Math.max(8, b.top - h) : b.bottom + 4;
    this.menuPos.set({ top, left: Math.max(8, b.right - 230) });
    this.row.set(r);
  }

  /** Opens a viewport-clamped context menu on right-click (Super Admin or regular user). */
  openContextMenu(ev: MouseEvent, opts: { adminRow?: VaultManageRow | null; doc?: VaultDoc | null; onStar?: () => void; onDownload?: () => void; onDetails?: () => void }) {
    ev.preventDefault();
    ev.stopPropagation();
    const menuW = 236;
    const estH = opts.adminRow ? 420 : 175;
    const left = Math.max(8, Math.min(ev.clientX, window.innerWidth - menuW - 8));
    const top = Math.max(8, Math.min(ev.clientY, window.innerHeight - estH - 8));
    this.menuPos.set({ top, left });
    if (opts.adminRow) {
      this.userMenu.set(null);
      this.docExtras.set({ doc: opts.doc ?? null, onStar: opts.onStar, onDownload: opts.onDownload, onDetails: opts.onDetails });
      this.row.set(opts.adminRow);
    } else if (opts.doc) {
      this.row.set(null);
      this.docExtras.set(null);
      this.userMenu.set({ doc: opts.doc, onStar: opts.onStar, onDownload: opts.onDownload, onDetails: opts.onDetails });
    }
  }

  openDoc(id: number) {
    this.closeMenu();
    this.router.navigate(['/vault/doc', id]);
  }

  runContextDownload(r?: VaultManageRow | null) {
    const ex = this.docExtras();
    const u = this.userMenu();
    this.closeMenu();
    if (ex?.onDownload) ex.onDownload();
    else if (u?.onDownload) u.onDownload();
    else if (r) this.download(r);
  }

  runContextStar() {
    const ex = this.docExtras();
    const u = this.userMenu();
    this.closeMenu();
    if (ex?.onStar) ex.onStar();
    else if (u?.onStar) u.onStar();
  }

  runContextDetails() {
    const ex = this.docExtras();
    const u = this.userMenu();
    this.closeMenu();
    if (ex?.onDetails) ex.onDetails();
    else if (u?.onDetails) u.onDetails();
  }

  async copyLink(id: number) {
    this.closeMenu();
    const ok = await this.vault.copyDocLink(id);
    if (ok) this.toast.success('Document link copied');
    else this.toast.error('Could not copy link');
  }

  @HostListener('document:click') closeMenu() {
    this.row.set(null);
    this.userMenu.set(null);
    this.docExtras.set(null);
  }

  @HostListener('document:keydown.escape') onEsc() {
    this.closeMenu();
    if (this.renameModal() && !this.renameModal()!.busy) this.renameModal.set(null);
  }

  // Quick Rename modal (Google Drive-style)
  renameModal = signal<null | { row: VaultManageRow; title: string; busy: boolean; error?: string }>(null);

  openRename(r: VaultManageRow) {
    this.closeMenu();
    this.renameModal.set({ row: r, title: r.title || '', busy: false });
    setTimeout(() => {
      const inp = document.getElementById('v-rename-input') as HTMLInputElement | null;
      if (inp) { inp.focus(); inp.select(); }
    });
  }

  setRenameTitle(v: string) {
    this.renameModal.update((m) => (m ? { ...m, title: v, error: undefined } : m));
  }

  confirmRename() {
    const m = this.renameModal();
    const next = m?.title.trim() || '';
    if (!m || m.busy || !next) return;
    if (next === m.row.title.trim()) { this.renameModal.set(null); return; }
    this.renameModal.set({ ...m, busy: true, error: undefined });
    this.vault.update(m.row.id, { title: next }).subscribe({
      next: () => {
        this.renameModal.set(null);
        this.done(`Renamed to "${next}"`);
      },
      error: (e) => {
        const msg = e?.error?.message || 'Could not rename document';
        this.renameModal.update((cur) => (cur ? { ...cur, busy: false, error: msg } : cur));
        this.toast.error(msg);
      },
    });
  }

  // Move to folder modal
  moveModal = signal<null | {
    docs: { id: number; title: string; folderId: number }[];
    folders: VaultFolder[];
    targetId: number | null;
    loading: boolean;
    busy: boolean;
    onDone?: () => void;
  }>(null);

  openMove(docs: { id: number; title: string; folderId: number }[], onDone?: () => void) {
    this.row.set(null);
    if (!docs.length) return;
    this.moveModal.set({ docs, folders: [], targetId: null, loading: true, busy: false, onDone });
    this.vault.folders().subscribe({
      next: (folders) => this.moveModal.update((m) => (m ? { ...m, folders: folders || [], loading: false } : m)),
      error: (e) => {
        this.moveModal.set(null);
        this.fail(e);
      },
    });
  }

  isCurrentFolder(folderId: number): boolean {
    const m = this.moveModal();
    return !!m && m.docs.length > 0 && m.docs.every((d) => d.folderId === folderId);
  }

  pickMoveFolder(folderId: number) {
    if (this.isCurrentFolder(folderId)) return;
    this.moveModal.update((m) => (m ? { ...m, targetId: folderId } : m));
  }

  confirmMove() {
    const m = this.moveModal();
    if (!m || !m.targetId || m.busy) return;
    this.moveModal.set({ ...m, busy: true });
    this.vault.moveDocuments(m.docs.map((d) => d.id), m.targetId).subscribe({
      next: (res) => {
        const msg = m.docs.length === 1
          ? `Moved "${m.docs[0].title}" to ${res.folderName}`
          : `Moved ${res.moved} document${res.moved === 1 ? '' : 's'} to ${res.folderName}`;
        this.moveModal.set(null);
        m.onDone?.();
        this.done(msg);
      },
      error: (e) => {
        this.moveModal.update((cur) => (cur ? { ...cur, busy: false } : cur));
        this.fail(e);
      },
    });
  }

  view(r: VaultManageRow) { this.row.set(null); this.router.navigate(['/vault/doc', r.id]); }
  edit(r: VaultManageRow) { this.row.set(null); this.vault.uploadModal.set({ mode: 'edit', doc: r }); }
  newVersion(r: VaultManageRow) { this.row.set(null); this.vault.uploadModal.set({ mode: 'version', doc: r }); }

  togglePin(r: VaultManageRow) {
    this.row.set(null);
    const next = !r.isPinned;
    this.vault.pin(r.id, next).subscribe({
      next: () => this.done(next ? 'Pinned to My Vault' : 'Unpinned from My Vault'),
      error: (e) => this.fail(e),
    });
  }

  download(r: VaultManageRow, versionId?: number, name?: string) {
    this.busyDownload.set(versionId || r.id);
    this.vault.file(r.id, true, versionId).subscribe({
      next: (b) => { this.busyDownload.set(null); this.vault.saveBlob(b, name || r.version?.fileName || r.title); },
      error: () => { this.busyDownload.set(null); this.toast.error('Could not download the file'); },
    });
  }

  /** Version history (16 Dec 2026): the Google Drive-style panel; picking a version opens it in the viewer. */
  versionsFor = signal<VaultManageRow | null>(null);
  showVersions(r: VaultManageRow) {
    this.row.set(null);
    this.versionsFor.set(r);
  }
  openVersion(r: VaultManageRow, versionId: number | null) {
    this.versionsFor.set(null);
    window.location.href = `/vault/doc/${r.id}${versionId ? `?v=${versionId}` : ''}`;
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
      title: 'Publish this document?', ok: 'Publish', kind: 'publish',
      text: `"${r.title}" will be visible to ${r.audienceCount} ${r.audienceCount === 1 ? 'person' : 'people'} (${r.audienceLabel}), and they will get a notification.`,
      lead: `It will be visible to ${r.audienceCount} ${r.audienceCount === 1 ? 'person' : 'people'} (${r.audienceLabel}), and they will get a notification.`,
      items: [r.title],
      run: () => this.vault.publish(r.id).subscribe({ next: () => this.done('Published'), error: (e) => this.fail(e) }),
    });
  }
  unpublish(r: VaultManageRow) {
    this.row.set(null);
    this.confirm.set({
      title: 'Unpublish this document?', ok: 'Unpublish', kind: 'unpublish',
      text: `"${r.title}" will be hidden from everyone until you publish it again. Nothing is deleted.`,
      lead: 'It will be hidden from everyone until you publish it again.',
      items: [r.title], tip: 'Nothing is deleted — versions and history are kept.',
      run: () => this.vault.unpublish(r.id).subscribe({ next: () => this.done('Unpublished'), error: (e) => this.fail(e) }),
    });
  }
  remove(r: VaultManageRow) {
    this.row.set(null);
    this.confirm.set({
      title: 'Delete this document?', ok: 'Delete', danger: true, kind: 'delete',
      text: `"${r.title}" and all its versions will be deleted. This cannot be undone. (If you only want to hide it, use Unpublish.)`,
      lead: 'This document and all its versions will be permanently deleted.',
      items: [r.title], warn: 'This cannot be undone.', tip: 'If you only want to hide it, use Unpublish instead.',
      run: () => this.vault.remove(r.id).subscribe({ next: () => this.done('Deleted'), error: (e) => this.fail(e) }),
    });
  }
  runConfirm() { const c = this.confirm(); this.confirm.set(null); c?.run(); }

  private done(msg: string) { this.toast.success(msg); this.vault.changed.update((n) => n + 1); }
  private fail(e: any) { this.toast.error(e?.error?.message || 'Something went wrong'); }
}
