import { Component, Input } from '@angular/core';
import { CommonModule } from '@angular/common';

/** Google Drive-style coloured file type icon badge (PDF / Docs / Sheets / Slides / Image / File). */
@Component({
  selector: 'app-vault-file-icon',
  standalone: true,
  imports: [CommonModule],
  template: `
    <span class="vfi" [ngClass]="'vfi-' + type" [style.width.px]="size" [style.height.px]="size" [attr.aria-label]="type">
      <!-- PDF -->
      <svg *ngIf="type === 'pdf'" viewBox="0 0 24 24" fill="none" class="vfi-svg">
        <path d="M6 2h8l6 6v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2z" fill="currentColor"/>
        <path d="M14 2v6h6" fill="rgba(255,255,255,0.35)"/>
        <text x="12" y="17" text-anchor="middle" fill="#fff" font-size="6.5" font-weight="800" font-family="Inter, sans-serif">PDF</text>
      </svg>
      <!-- Word / Docs -->
      <svg *ngIf="type === 'word'" viewBox="0 0 24 24" fill="none" class="vfi-svg">
        <path d="M6 2h8l6 6v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2z" fill="currentColor"/>
        <path d="M14 2v6h6" fill="rgba(255,255,255,0.35)"/>
        <path d="M8 12h8M8 15h8M8 18h5" stroke="#fff" stroke-width="1.7" stroke-linecap="round"/>
      </svg>
      <!-- Excel / Sheets -->
      <svg *ngIf="type === 'excel'" viewBox="0 0 24 24" fill="none" class="vfi-svg">
        <path d="M6 2h8l6 6v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2z" fill="currentColor"/>
        <path d="M14 2v6h6" fill="rgba(255,255,255,0.35)"/>
        <rect x="7.5" y="11.5" width="9" height="6.5" rx="0.8" stroke="#fff" stroke-width="1.4"/>
        <path d="M7.5 14.75h9M12 11.5v6.5" stroke="#fff" stroke-width="1.3"/>
      </svg>
      <!-- PPT / Slides -->
      <svg *ngIf="type === 'ppt'" viewBox="0 0 24 24" fill="none" class="vfi-svg">
        <path d="M6 2h8l6 6v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2z" fill="currentColor"/>
        <path d="M14 2v6h6" fill="rgba(255,255,255,0.35)"/>
        <rect x="7.5" y="11.5" width="9" height="6" rx="1" fill="#fff"/>
      </svg>
      <!-- Image -->
      <svg *ngIf="type === 'image'" viewBox="0 0 24 24" fill="none" class="vfi-svg">
        <rect x="3" y="3" width="18" height="18" rx="3" fill="currentColor"/>
        <circle cx="8.5" cy="8.5" r="1.8" fill="#fff"/>
        <path d="M4.5 18l4.8-5.2a1 1 0 0 1 1.45 0l2.75 3 2-2.1a1 1 0 0 1 1.45 0L19.5 18H4.5z" fill="rgba(255,255,255,0.92)"/>
      </svg>
      <!-- Generic File -->
      <svg *ngIf="type !== 'pdf' && type !== 'word' && type !== 'excel' && type !== 'ppt' && type !== 'image'" viewBox="0 0 24 24" fill="none" class="vfi-svg">
        <path d="M6 2h8l6 6v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2z" fill="currentColor"/>
        <path d="M14 2v6h6" fill="rgba(255,255,255,0.35)"/>
        <path d="M8 13h8M8 16.5h5" stroke="#fff" stroke-width="1.7" stroke-linecap="round"/>
      </svg>
    </span>
  `,
  styles: [`
    .vfi { display: inline-flex; align-items: center; justify-content: center; flex-shrink: 0; line-height: 1; }
    .vfi-svg { width: 100%; height: 100%; display: block; }
    .vfi-pdf { color: #ea4335; }
    .vfi-word { color: #4285f4; }
    .vfi-excel { color: #0f9d58; }
    .vfi-ppt { color: #f4b400; }
    .vfi-image { color: #a142f4; }
    .vfi-file { color: #5f6368; }
  `],
})
export class VaultFileIconComponent {
  @Input() type: string = 'file';
  @Input() size = 24;
  label() {
    return ({ pdf: 'PDF', word: 'W', excel: 'X', ppt: 'P', image: 'IMG' } as any)[this.type] || 'FILE';
  }
}
