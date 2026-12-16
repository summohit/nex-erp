import { AfterViewInit, ChangeDetectionStrategy, Component, ElementRef, Input, OnDestroy, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { DomSanitizer, SafeResourceUrl } from '@angular/platform-browser';
import { Subscription } from 'rxjs';
import { VaultDoc, VaultService, VaultThumb } from '../services/vault.service';
import { VaultFileIconComponent } from './vault-file-icon';

/**
 * Viewport-lazy Google Drive-style card thumbnail.
 * Uses IntersectionObserver + VaultService's 3-slot concurrency queue and
 * in-memory cache so grids with hundreds of documents stay 60fps and never chop.
 */
@Component({
  selector: 'app-vault-card-thumb',
  standalone: true,
  imports: [CommonModule, VaultFileIconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="v-thumb-root">
      <!-- Loading shimmer -->
      <div class="v-gcard-sheet v-thumb-loading" *ngIf="loading()">
        <span class="v-thumb-shimmer-ico"></span>
        <div class="v-gcard-lines" aria-hidden="true">
          <span></span><span></span><span class="short"></span>
        </div>
      </div>

      <ng-container *ngIf="!loading() && thumb() as t; else fallbackSheet">
        <!-- Real Image Thumbnail -->
        <img *ngIf="t.kind === 'image' && t.dataUrl"
             [src]="t.dataUrl"
             [alt]="doc.title"
             class="v-thumb-img"
             loading="lazy"
             decoding="async">

        <!-- Real Visual Page-1 PDF Thumbnail (works for both text & scanned PDFs) -->
        <iframe *ngIf="t.kind === 'pdf-blob' && safePdfUrl()"
                [src]="safePdfUrl()"
                class="v-thumb-pdf-frame"
                tabindex="-1"
                scrolling="no"
                title=""></iframe>

        <!-- Miniature Excel / Sheets Grid -->
        <div class="v-thumb-sheet" *ngIf="t.kind === 'xlsx' && t.rows?.length">
          <div class="v-thumb-sheet-bar"></div>
          <table class="v-thumb-grid" aria-hidden="true">
            <tr *ngFor="let row of t.rows; let ri = index" [class.is-head]="ri === 0">
              <td *ngFor="let cell of row">{{ cell }}</td>
            </tr>
          </table>
        </div>

        <!-- Miniature Word / PDF Document Page -->
        <div class="v-thumb-doc" *ngIf="(t.kind === 'docx' || t.kind === 'pdf') && t.lines?.length" [class.is-pdf]="t.kind === 'pdf'">
          <div class="v-thumb-doc-bar"></div>
          <div class="v-thumb-doc-lines">
            <div *ngFor="let line of t.lines; let li = index" [class.is-first]="li === 0">{{ line }}</div>
          </div>
        </div>

        <!-- Miniature PowerPoint Slide -->
        <div class="v-thumb-ppt" *ngIf="t.kind === 'pptx' && t.title">
          <div class="v-thumb-ppt-bar"></div>
          <div class="v-thumb-ppt-title">{{ t.title }}</div>
          <ul class="v-thumb-ppt-list" *ngIf="t.lines?.length">
            <li *ngFor="let l of t.lines">{{ l }}</li>
          </ul>
        </div>

        <!-- Fallback when kind === 'icon' (Google Drive-style clean centered file icon) -->
        <div class="v-thumb-icon-stage" *ngIf="t.kind === 'icon'">
          <app-vault-file-icon [type]="doc.fileType" [ext]="ext()" [size]="58" class="v-thumb-big-ico"></app-vault-file-icon>
        </div>
      </ng-container>

      <ng-template #fallbackSheet>
        <div class="v-thumb-icon-stage" *ngIf="!loading()">
          <app-vault-file-icon [type]="doc.fileType" [ext]="ext()" [size]="58" class="v-thumb-big-ico"></app-vault-file-icon>
        </div>
      </ng-template>
    </div>
  `,
  styleUrls: ['./vault.css'],
  styles: [`
    .v-thumb-icon-stage {
      width: 100%;
      height: 100%;
      display: grid;
      place-items: center;
      background: #ffffff;
      border-radius: 10px;
    }
    .v-thumb-big-ico {
      transition: transform 0.16s ease;
    }
    :host-context(.v-gcard:hover) .v-thumb-big-ico {
      transform: scale(1.05);
    }
  `],
})
export class VaultCardThumbComponent implements AfterViewInit, OnDestroy {
  /** The file's extension, shown on the card when there is no picture of it. */
  ext() { const n = this.doc?.version?.fileName || ''; return n.includes('.') ? n.split('.').pop()!.toLowerCase() : ''; }
  private vault = inject(VaultService);
  private sanitizer = inject(DomSanitizer);
  private el = inject(ElementRef<HTMLElement>);

  @Input({ required: true }) doc!: VaultDoc;

  thumb = signal<VaultThumb | null>(null);
  safePdfUrl = signal<SafeResourceUrl | null>(null);
  loading = signal(false);

  private observer: IntersectionObserver | null = null;
  private sub: Subscription | null = null;
  private requested = false;

  ngAfterViewInit() {
    if (typeof IntersectionObserver === 'undefined') {
      this.fetch();
      return;
    }
    this.observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          this.observer?.disconnect();
          this.observer = null;
          this.fetch();
        }
      },
      { rootMargin: '120px' },
    );
    this.observer.observe(this.el.nativeElement);
  }

  private fetch() {
    if (this.requested || !this.doc) return;
    this.requested = true;
    this.loading.set(true);
    this.sub = this.vault.loadThumbnail(this.doc.id, this.doc.version?.no || 1, this.doc.fileType).subscribe({
      next: (t) => {
        this.thumb.set(t);
        if (t.kind === 'pdf-blob' && t.blobUrl) {
          this.safePdfUrl.set(
            this.sanitizer.bypassSecurityTrustResourceUrl(`${t.blobUrl}#page=1&toolbar=0&navpanes=0&scrollbar=0&view=FitH`),
          );
        }
        this.loading.set(false);
      },
      error: () => {
        this.thumb.set({ kind: 'icon' });
        this.loading.set(false);
      },
    });
  }

  ngOnDestroy() {
    this.observer?.disconnect();
    this.sub?.unsubscribe();
  }
}
