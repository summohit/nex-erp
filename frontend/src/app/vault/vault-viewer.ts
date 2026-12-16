import { VaultAiSummaryComponent } from './vault-ai-summary';
import { combineLatest } from 'rxjs';
import { VaultVersionPanelComponent } from './vault-version-panel';
import { Component, HostListener, OnDestroy, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { DomSanitizer, SafeHtml, SafeResourceUrl } from '@angular/platform-browser';
import { HotToastService } from '@ngneat/hot-toast';
import { LucideDownload, LucideStar, LucideLock, LucideMaximize, LucideFileText, LucideChevronLeft, LucideChevronRight, LucideFolder } from '@lucide/angular';
import { AuthService } from '../services/auth.service';
import { VaultService, VaultDoc, VaultOfficePreview, FOLDER_COLORS, fileSize } from '../services/vault.service';
import { VaultFileIconComponent } from './vault-file-icon';

/**
 * Google Drive-style dark immersive Document Viewer.
 * Supports PDF, Images, Word (.docx), Excel (.xlsx/.xls), and PowerPoint (.pptx),
 * with zoom controls, prev/next folder navigation, keyboard shortcuts (Esc, ←, →, +, -),
 * copy link, star, download, and view-only watermarking.
 */
@Component({
  selector: 'app-vault-viewer',
  standalone: true,
  imports: [
    CommonModule, RouterLink, VaultFileIconComponent, VaultAiSummaryComponent, VaultVersionPanelComponent,
    LucideDownload, LucideStar, LucideLock, LucideMaximize, LucideFileText, LucideChevronLeft, LucideChevronRight, LucideFolder,
  ],
  templateUrl: './vault-viewer.html',
  styleUrls: ['./vault.css'],
})
export class VaultViewerComponent implements OnDestroy {
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private toast = inject(HotToastService);
  private sanitizer = inject(DomSanitizer);
  private auth = inject(AuthService);
  vault = inject(VaultService);
  colors = FOLDER_COLORS;
  fileSize = fileSize;

  doc = signal<VaultDoc | null>(null);
  siblings = signal<VaultDoc[]>([]);
  error = signal<string | null>(null);
  loadingFile = signal(false);
  frameUrl = signal<SafeResourceUrl | null>(null);
  imageUrl = signal<string | null>(null);
  officePreview = signal<VaultOfficePreview | null>(null);
  docxHtml = signal<SafeHtml | null>(null);
  activeSheet = signal(0);
  zoom = signal(100);
  downloading = signal(false);
  copied = signal(false);
  /** AI summary side card (16 Dec 2026). */
  aiOpen = signal(false);
  /** OnlyOffice (16 Dec 2026): Super Admin can edit Office and text files. */
  canEdit = computed(() => {
    const role = String(this.auth.currentUser()?.role || '').toUpperCase();
    const ext = (this.doc()?.version?.fileName || '').toLowerCase().split('.').pop() || '';
    return ['SUPERADMIN', 'SUPER_ADMIN'].includes(role) && ['docx', 'xlsx', 'pptx', 'doc', 'xls', 'ppt', 'odt', 'ods', 'odp', 'csv', 'txt', 'rtf'].includes(ext);
  });
  openEditor() { window.open(`/vault/edit/${this.doc()!.id}`, '_blank'); }
  private blobUrl: string | null = null;
  private copyTimer: any = null;
  private loadedFolderId: number | null = null;

  isOffice = computed(() => ['word', 'excel', 'ppt', 'text'].includes(this.doc()?.fileType || ''));
  canPreview = computed(() => ['pdf', 'image', 'word', 'excel', 'ppt', 'text'].includes(this.doc()?.fileType || ''));
  canZoom = computed(() => {
    const t = this.doc()?.fileType || '';
    return t === 'image' || t === 'word' || t === 'excel' || t === 'ppt';
  });
  currentSheet = computed(() => {
    const sheets = this.officePreview()?.sheets || [];
    return sheets[this.activeSheet()] || sheets[0] || null;
  });
  readerName = computed(() => {
    const e = this.auth.currentUser()?.employee;
    return e ? `${e.firstName} ${e.lastName || ''}`.trim() : '';
  });

  siblingIndex = computed(() => {
    const id = this.doc()?.id;
    return id ? this.siblings().findIndex((s) => s.id === id) : -1;
  });
  prevDoc = computed(() => {
    const i = this.siblingIndex();
    return i > 0 ? this.siblings()[i - 1] : null;
  });
  nextDoc = computed(() => {
    const i = this.siblingIndex();
    return i >= 0 && i < this.siblings().length - 1 ? this.siblings()[i + 1] : null;
  });

  constructor() {
    // ?v=<versionId> shows an older version (Super Admin, version history).
    combineLatest([this.route.paramMap, this.route.queryParamMap]).subscribe(([p, q]) => {
      this.viewVersion.set(q.get('v') ? Number(q.get('v')) : null);
      this.load(Number(p.get('id')));
    });
  }

  // ── Version history (16 Dec 2026) ──
  isSuper = computed(() => ['SUPERADMIN', 'SUPER_ADMIN'].includes(String(this.auth.currentUser()?.role || '').toUpperCase()));
  viewVersion = signal<number | null>(null);
  versionsOpen = signal(false);
  oldVersion = signal<{ versionNo: number; uploadedAt: string; uploadedByName: string | null; label: string | null } | null>(null);
  showVersion(versionId: number | null) {
    this.router.navigate([], { relativeTo: this.route, queryParams: { v: versionId || null }, queryParamsHandling: 'merge', replaceUrl: true });
  }
  restoreShown() {
    const v = this.viewVersion(); const d = this.doc();
    if (!v || !d || !confirm(`Restore v${this.oldVersion()?.versionNo}? It becomes the newest version; nothing is deleted.`)) return;
    this.vault.restoreVersion(d.id, v).subscribe({
      next: (r) => { this.toast.success(`Restored as v${r.versionNo}`); this.showVersion(null); },
      error: (e) => this.toast.error(e?.error?.message || 'Could not restore this version.'),
    });
  }

  load(id: number) {
    this.doc.set(null); this.error.set(null); this.frameUrl.set(null); this.imageUrl.set(null);
    this.officePreview.set(null); this.docxHtml.set(null); this.activeSheet.set(0); this.zoom.set(100);
    this.revoke();
    this.vault.document(id).subscribe({
      next: (d) => {
        this.doc.set(d);
        document.title = `${d.title} · Document Vault`;
        if (d.folderId && this.loadedFolderId !== d.folderId) {
          this.loadedFolderId = d.folderId;
          this.vault.documents({ folderId: d.folderId }).subscribe({
            next: (rows) => this.siblings.set(rows || []),
            error: () => this.siblings.set([]),
          });
        }
        const v = this.viewVersion();
        this.oldVersion.set(null);
        if (v) this.vault.versions(d.id).subscribe((rows) => {
          const r = (rows || []).find((x: any) => x.id === v);
          if (r && !r.current) this.oldVersion.set(r);
        });
        if (this.isOffice()) this.loadOfficePreview(d);
        else if (this.canPreview()) this.loadFile(d);
      },
      error: () => this.error.set('This document is not available to you, or it has been removed.'),
    });
  }

  private loadOfficePreview(d: VaultDoc) {
    this.loadingFile.set(true);
    this.vault.officePreview(d.id, this.viewVersion()).subscribe({
      next: (p) => {
        this.loadingFile.set(false);
        this.officePreview.set(p);
        this.activeSheet.set(0);
        if (p.kind === 'docx') {
          this.docxHtml.set(this.sanitizer.bypassSecurityTrustHtml(p.html || ''));
        }
      },
      error: () => {
        this.loadingFile.set(false);
        this.error.set('Could not render an inline preview for this file.');
      },
    });
  }

  private loadFile(d: VaultDoc) {
    this.loadingFile.set(true);
    this.vault.file(d.id, false, this.viewVersion() || undefined).subscribe({
      next: (blob) => {
        this.loadingFile.set(false);
        this.blobUrl = URL.createObjectURL(blob);
        if (blob.type === 'application/pdf') this.frameUrl.set(this.sanitizer.bypassSecurityTrustResourceUrl(`${this.blobUrl}#toolbar=0&navpanes=1&view=FitH`));
        else this.imageUrl.set(this.blobUrl);
      },
      error: () => { this.loadingFile.set(false); this.error.set('Could not open the file. Please try again.'); },
    });
  }

  colLetter(index: number): string {
    let n = index;
    let s = '';
    while (n >= 0) {
      s = String.fromCharCode((n % 26) + 65) + s;
      n = Math.floor(n / 26) - 1;
    }
    return s;
  }

  zoomIn() { this.zoom.update((z) => Math.min(200, z + 15)); }
  zoomOut() { this.zoom.update((z) => Math.max(55, z - 15)); }
  resetZoom() { this.zoom.set(100); }

  private returnUrl: string | null = (typeof history !== 'undefined' && (history.state as any)?.returnUrl) || null;

  goSibling(target: VaultDoc | null) {
    if (!target) return;
    this.router.navigate(['/vault/doc', target.id], { replaceUrl: true, state: { returnUrl: this.returnUrl } });
  }

  printDoc() {
    if (!this.doc()?.allowDownload) return;
    window.print();
  }

  download() {
    const d = this.doc(); if (!d) return;
    this.downloading.set(true);
    this.vault.file(d.id, true).subscribe({
      next: (b) => { this.downloading.set(false); this.vault.saveBlob(b, d.version?.fileName || d.title); },
      error: () => { this.downloading.set(false); this.toast.error('Could not download that document'); },
    });
  }

  toggleStar() {
    const d = this.doc(); if (!d) return;
    this.vault.star(d.id, !d.starred).subscribe({ next: (r) => this.doc.set({ ...d, starred: r.starred }), error: () => this.toast.error('Could not update the star') });
  }

  async copyLink() {
    const d = this.doc(); if (!d) return;
    const ok = await this.vault.copyDocLink(d.id);
    if (ok) {
      this.copied.set(true);
      clearTimeout(this.copyTimer);
      this.copyTimer = setTimeout(() => this.copied.set(false), 1800);
      this.toast.success('Document link copied');
    } else {
      this.toast.error('Could not copy link');
    }
  }

  fullscreen() {
    const el = document.querySelector('.gdv-root') as HTMLElement | null;
    if (document.fullscreenElement) document.exitFullscreen?.();
    else el?.requestFullscreen?.();
  }

  ackBusy = signal(false);

  acknowledgeDoc() {
    const d = this.doc();
    if (!d || d.acknowledged || this.ackBusy()) return;
    this.ackBusy.set(true);
    this.vault.acknowledge(d.id).subscribe({
      next: () => {
        this.ackBusy.set(false);
        this.doc.update((cur) => (cur ? { ...cur, acknowledged: true } : cur));
        this.toast.success('Thank you — your read acknowledgment has been recorded.');
        this.vault.changed.update((c) => c + 1);
      },
      error: (e) => {
        this.ackBusy.set(false);
        this.toast.error(e?.error?.message || 'Could not record acknowledgment');
      },
    });
  }

  back() {
    if (document.fullscreenElement) document.exitFullscreen?.();
    if (this.returnUrl) {
      this.router.navigateByUrl(this.returnUrl);
      return;
    }
    const fId = this.doc()?.folderId;
    if (fId) this.router.navigate(['/vault/folder', fId]);
    else this.router.navigate(['/vault']);
  }

  @HostListener('document:keydown', ['$event'])
  onKeydown(ev: KeyboardEvent) {
    const t = ev.target as HTMLElement | null;
    if (t && (['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName) || t.isContentEditable)) return;
    if (ev.key === 'Escape') { this.back(); }
    else if (ev.key === 'ArrowLeft' && this.prevDoc()) { ev.preventDefault(); this.goSibling(this.prevDoc()); }
    else if (ev.key === 'ArrowRight' && this.nextDoc()) { ev.preventDefault(); this.goSibling(this.nextDoc()); }
    else if ((ev.key === '+' || ev.key === '=') && this.canZoom()) { ev.preventDefault(); this.zoomIn(); }
    else if (ev.key === '-' && this.canZoom()) { ev.preventDefault(); this.zoomOut(); }
    else if (ev.key === '0' && this.canZoom()) { ev.preventDefault(); this.resetZoom(); }
  }

  private revoke() { if (this.blobUrl) { URL.revokeObjectURL(this.blobUrl); this.blobUrl = null; } }
  ngOnDestroy() { clearTimeout(this.copyTimer); this.revoke(); }
}
