import { Component, OnDestroy, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { DomSanitizer, SafeResourceUrl } from '@angular/platform-browser';
import { HotToastService } from '@ngneat/hot-toast';
import { LucideArrowLeft, LucideDownload, LucideStar, LucideChevronRight, LucideFolderOpen, LucideLock, LucideMaximize, LucideFileText } from '@lucide/angular';
import { AuthService } from '../services/auth.service';
import { VaultService, VaultDoc, FOLDER_COLORS, fileSize } from '../services/vault.service';
import { VaultFileIconComponent } from './vault-file-icon';

/**
 * The document viewer (mockup 4). The server sends the file already stamped
 * with the reader's name and date when it is view only. PDFs and images show
 * in the browser's own viewer with its toolbar hidden; Word/Excel/PowerPoint
 * can't be shown in a browser, so those offer Download (when allowed).
 */
@Component({
  selector: 'app-vault-viewer',
  standalone: true,
  imports: [CommonModule, RouterLink, VaultFileIconComponent, LucideArrowLeft, LucideDownload, LucideStar, LucideChevronRight, LucideFolderOpen, LucideLock, LucideMaximize, LucideFileText],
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
  error = signal<string | null>(null);
  loadingFile = signal(false);
  frameUrl = signal<SafeResourceUrl | null>(null);
  imageUrl = signal<string | null>(null);
  downloading = signal(false);
  private blobUrl: string | null = null;

  canPreview = computed(() => ['pdf', 'image'].includes(this.doc()?.fileType || ''));
  readerName = computed(() => {
    const e = this.auth.currentUser()?.employee;
    return e ? `${e.firstName} ${e.lastName || ''}`.trim() : '';
  });

  constructor() {
    this.route.paramMap.subscribe((p) => this.load(Number(p.get('id'))));
  }

  load(id: number) {
    this.doc.set(null); this.error.set(null); this.frameUrl.set(null); this.imageUrl.set(null);
    this.revoke();
    this.vault.document(id).subscribe({
      next: (d) => {
        this.doc.set(d);
        document.title = `${d.title} · Document Vault`;
        if (this.canPreview()) this.loadFile(d);
      },
      error: () => this.error.set('This document is not available to you, or it has been removed.'),
    });
  }

  private loadFile(d: VaultDoc) {
    this.loadingFile.set(true);
    this.vault.file(d.id).subscribe({
      next: (blob) => {
        this.loadingFile.set(false);
        this.blobUrl = URL.createObjectURL(blob);
        // A view-only image comes back as a stamped PDF.
        if (blob.type === 'application/pdf') this.frameUrl.set(this.sanitizer.bypassSecurityTrustResourceUrl(`${this.blobUrl}#toolbar=0&navpanes=1&view=FitH`));
        else this.imageUrl.set(this.blobUrl);
      },
      error: () => { this.loadingFile.set(false); this.error.set('Could not open the file. Please try again.'); },
    });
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

  fullscreen() {
    const el = document.querySelector('.vw-stage') as HTMLElement | null;
    el?.requestFullscreen?.();
  }

  back() {
    if (history.length > 1) history.back();
    else this.router.navigate(['/vault']);
  }

  private revoke() { if (this.blobUrl) { URL.revokeObjectURL(this.blobUrl); this.blobUrl = null; } }
  ngOnDestroy() { this.revoke(); }
}
