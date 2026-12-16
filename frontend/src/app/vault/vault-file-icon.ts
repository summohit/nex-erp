import { Component, Input } from '@angular/core';
import { CommonModule } from '@angular/common';

type IconKind =
  | 'pdf' | 'word' | 'excel' | 'ppt' | 'image' | 'text' | 'archive'
  | 'email' | 'vector' | 'network' | 'audio' | 'video' | 'db' | 'cert' | 'file';

const FALLBACK_COLORS = [
  '#2563eb', '#7c3aed', '#0d9488', '#d97706', '#e11d48', '#0284c7', '#4f46e5', '#059669',
];

/** Google Drive-style coloured file type icon badge with extension-aware colors & glyphs. */
@Component({
  selector: 'app-vault-file-icon',
  standalone: true,
  imports: [CommonModule],
  template: `
    <span class="vfi"
          [ngClass]="'vfi-' + resolvedKind()"
          [style.width.px]="size"
          [style.height.px]="size"
          [style.color]="resolvedColor()"
          [attr.aria-label]="cleanExt() || type">
      <!-- PDF -->
      <svg *ngIf="resolvedKind() === 'pdf'" [attr.width]="size" [attr.height]="size" viewBox="0 0 24 24" fill="none" class="vfi-svg">
        <path d="M6 2h8l6 6v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2z" fill="currentColor"/>
        <path d="M14 2v6h6" fill="rgba(255,255,255,0.35)"/>
        <text x="12" y="17" text-anchor="middle" fill="#fff" font-size="6.5" font-weight="800" font-family="Inter, sans-serif">PDF</text>
      </svg>

      <!-- Word / Docs -->
      <svg *ngIf="resolvedKind() === 'word'" [attr.width]="size" [attr.height]="size" viewBox="0 0 24 24" fill="none" class="vfi-svg">
        <path d="M6 2h8l6 6v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2z" fill="currentColor"/>
        <path d="M14 2v6h6" fill="rgba(255,255,255,0.35)"/>
        <path d="M8 12h8M8 15h8M8 18h5" stroke="#fff" stroke-width="1.7" stroke-linecap="round"/>
      </svg>

      <!-- Excel / Sheets -->
      <svg *ngIf="resolvedKind() === 'excel'" [attr.width]="size" [attr.height]="size" viewBox="0 0 24 24" fill="none" class="vfi-svg">
        <path d="M6 2h8l6 6v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2z" fill="currentColor"/>
        <path d="M14 2v6h6" fill="rgba(255,255,255,0.35)"/>
        <rect x="7.5" y="11.5" width="9" height="6.5" rx="0.8" stroke="#fff" stroke-width="1.4"/>
        <path d="M7.5 14.75h9M12 11.5v6.5" stroke="#fff" stroke-width="1.3"/>
      </svg>

      <!-- PPT / Slides -->
      <svg *ngIf="resolvedKind() === 'ppt'" [attr.width]="size" [attr.height]="size" viewBox="0 0 24 24" fill="none" class="vfi-svg">
        <path d="M6 2h8l6 6v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2z" fill="currentColor"/>
        <path d="M14 2v6h6" fill="rgba(255,255,255,0.35)"/>
        <rect x="7.5" y="11.5" width="9" height="6" rx="1" fill="#fff"/>
      </svg>

      <!-- Image -->
      <svg *ngIf="resolvedKind() === 'image'" [attr.width]="size" [attr.height]="size" viewBox="0 0 24 24" fill="none" class="vfi-svg">
        <rect x="3" y="3" width="18" height="18" rx="3" fill="currentColor"/>
        <circle cx="8.5" cy="8.5" r="1.8" fill="#fff"/>
        <path d="M4.5 18l4.8-5.2a1 1 0 0 1 1.45 0l2.75 3 2-2.1a1 1 0 0 1 1.45 0L19.5 18H4.5z" fill="rgba(255,255,255,0.92)"/>
      </svg>

      <!-- Text / Code / Config -->
      <svg *ngIf="resolvedKind() === 'text'" [attr.width]="size" [attr.height]="size" viewBox="0 0 24 24" fill="none" class="vfi-svg">
        <path d="M6 2h8l6 6v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2z" fill="currentColor"/>
        <path d="M14 2v6h6" fill="rgba(255,255,255,0.35)"/>
        <path d="M9.5 12l-2 2.5 2 2.5M14.5 12l2 2.5-2 2.5" stroke="#fff" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>
      </svg>

      <!-- Archive (ZIP, TAR, GZ, RAR, 7Z) -->
      <svg *ngIf="resolvedKind() === 'archive'" [attr.width]="size" [attr.height]="size" viewBox="0 0 24 24" fill="none" class="vfi-svg">
        <path d="M6 2h8l6 6v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2z" fill="currentColor"/>
        <path d="M14 2v6h6" fill="rgba(255,255,255,0.35)"/>
        <path d="M11 4.5h2M11 7h2M11 9.5h2M11 12h2" stroke="#fff" stroke-width="1.4" stroke-linecap="round"/>
        <rect x="10.2" y="14" width="3.6" height="4.5" rx="0.9" fill="#fff"/>
      </svg>

      <!-- Email (EML, MSG, MBOX) -->
      <svg *ngIf="resolvedKind() === 'email'" [attr.width]="size" [attr.height]="size" viewBox="0 0 24 24" fill="none" class="vfi-svg">
        <path d="M6 2h8l6 6v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2z" fill="currentColor"/>
        <path d="M14 2v6h6" fill="rgba(255,255,255,0.35)"/>
        <rect x="7.2" y="11.5" width="9.6" height="6.8" rx="1.1" stroke="#fff" stroke-width="1.4"/>
        <path d="M7.6 12.2l4.4 3.2 4.4-3.2" stroke="#fff" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/>
      </svg>

      <!-- Vector / Diagram (SVG, DRAWIO, FIG, AI, VSDX) -->
      <svg *ngIf="resolvedKind() === 'vector'" [attr.width]="size" [attr.height]="size" viewBox="0 0 24 24" fill="none" class="vfi-svg">
        <path d="M6 2h8l6 6v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2z" fill="currentColor"/>
        <path d="M14 2v6h6" fill="rgba(255,255,255,0.35)"/>
        <circle cx="9" cy="17" r="1.6" fill="#fff"/>
        <circle cx="15" cy="17" r="1.6" fill="#fff"/>
        <circle cx="12" cy="11.5" r="1.6" fill="#fff"/>
        <path d="M9.8 15.6L11.4 13M14.2 15.6L12.6 13" stroke="#fff" stroke-width="1.35" stroke-linecap="round"/>
      </svg>

      <!-- Network / Packet Capture (PCAP, PCAPNG, HAR) -->
      <svg *ngIf="resolvedKind() === 'network'" [attr.width]="size" [attr.height]="size" viewBox="0 0 24 24" fill="none" class="vfi-svg">
        <path d="M6 2h8l6 6v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2z" fill="currentColor"/>
        <path d="M14 2v6h6" fill="rgba(255,255,255,0.35)"/>
        <path d="M7 15h2.2l1.4-3.2 2.4 5.4 1.6-3.2H17" stroke="#fff" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>
      </svg>

      <!-- Audio -->
      <svg *ngIf="resolvedKind() === 'audio'" [attr.width]="size" [attr.height]="size" viewBox="0 0 24 24" fill="none" class="vfi-svg">
        <path d="M6 2h8l6 6v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2z" fill="currentColor"/>
        <path d="M14 2v6h6" fill="rgba(255,255,255,0.35)"/>
        <path d="M11 16.8V11.2l4.5-1v5.2" stroke="#fff" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>
        <circle cx="9.6" cy="16.8" r="1.4" fill="#fff"/>
        <circle cx="14.1" cy="15.6" r="1.4" fill="#fff"/>
      </svg>

      <!-- Video -->
      <svg *ngIf="resolvedKind() === 'video'" [attr.width]="size" [attr.height]="size" viewBox="0 0 24 24" fill="none" class="vfi-svg">
        <path d="M6 2h8l6 6v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2z" fill="currentColor"/>
        <path d="M14 2v6h6" fill="rgba(255,255,255,0.35)"/>
        <path d="M10 11.4l5.4 3.3-5.4 3.3v-6.6z" fill="#fff"/>
      </svg>

      <!-- Database / Data -->
      <svg *ngIf="resolvedKind() === 'db'" [attr.width]="size" [attr.height]="size" viewBox="0 0 24 24" fill="none" class="vfi-svg">
        <path d="M6 2h8l6 6v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2z" fill="currentColor"/>
        <path d="M14 2v6h6" fill="rgba(255,255,255,0.35)"/>
        <ellipse cx="12" cy="12" rx="4" ry="1.5" stroke="#fff" stroke-width="1.35"/>
        <path d="M8 12v4.8c0 .83 1.8 1.5 4 1.5s4-.67 4-1.5V12M8 14.4c0 .83 1.8 1.5 4 1.5s4-.67 4-1.5" stroke="#fff" stroke-width="1.35"/>
      </svg>

      <!-- Security / Cert / Binary -->
      <svg *ngIf="resolvedKind() === 'cert'" [attr.width]="size" [attr.height]="size" viewBox="0 0 24 24" fill="none" class="vfi-svg">
        <path d="M6 2h8l6 6v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2z" fill="currentColor"/>
        <path d="M14 2v6h6" fill="rgba(255,255,255,0.35)"/>
        <path d="M12 10.6l4 1.6v2.6c0 2.1-1.7 3.7-4 4.3-2.3-.6-4-2.2-4-4.3v-2.6l4-1.6z" stroke="#fff" stroke-width="1.4" stroke-linejoin="round"/>
      </svg>

      <!-- Generic / Other Unsupported File (shows short ext badge inside page when large) -->
      <svg *ngIf="resolvedKind() === 'file'" [attr.width]="size" [attr.height]="size" viewBox="0 0 24 24" fill="none" class="vfi-svg">
        <path d="M6 2h8l6 6v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2z" fill="currentColor"/>
        <path d="M14 2v6h6" fill="rgba(255,255,255,0.35)"/>
        <path *ngIf="size < 36 || !shortBadge()" d="M8 13h8M8 16.5h5" stroke="#fff" stroke-width="1.7" stroke-linecap="round"/>
        <text *ngIf="size >= 36 && shortBadge()" x="12" y="16.8" text-anchor="middle" fill="#fff" font-size="5.6" font-weight="800" font-family="Inter, sans-serif">{{ shortBadge() }}</text>
      </svg>
    </span>
  `,
  styles: [`
    .vfi { display: inline-flex; align-items: center; justify-content: center; flex-shrink: 0; line-height: 1; }
    .vfi-svg { width: 100% !important; height: 100% !important; display: block; }
  `],
})
export class VaultFileIconComponent {
  @Input() type: string = 'file';
  @Input() ext?: string | null;
  @Input() fileName?: string | null;
  @Input() size = 24;

  cleanExt(): string {
    if (this.ext) return this.ext.replace(/^\./, '').toLowerCase();
    const fn = this.fileName || '';
    const dot = fn.lastIndexOf('.');
    return dot > -1 && dot < fn.length - 1 ? fn.slice(dot + 1).toLowerCase() : '';
  }

  shortBadge(): string {
    const e = this.cleanExt().toUpperCase();
    return e && e.length <= 4 ? e : '';
  }

  resolvedKind(): IconKind {
    const e = this.cleanExt();
    if (['eml', 'msg', 'mbox'].includes(e)) return 'email';
    if (['svg', 'drawio', 'vsdx', 'ai', 'eps', 'fig', 'sketch', 'xd', 'psd'].includes(e)) return 'vector';
    if (['pcap', 'pcapng', 'cap', 'har'].includes(e)) return 'network';
    if (['mp3', 'wav', 'ogg', 'flac', 'm4a', 'aac'].includes(e)) return 'audio';
    if (['mp4', 'mov', 'avi', 'mkv', 'webm', 'm4v'].includes(e)) return 'video';
    if (['db', 'sqlite', 'sqlite3', 'sql', 'bak', 'dump', 'mdb'].includes(e)) return 'db';
    if (['pem', 'crt', 'cer', 'key', 'p12', 'pfx', 'jks', 'exe', 'dmg', 'pkg', 'apk', 'iso'].includes(e)) return 'cert';
    if (['zip', 'tar', 'gz', 'tgz', 'rar', '7z', 'bz2', 'xz'].includes(e)) return 'archive';

    if (['pdf', 'word', 'excel', 'ppt', 'image', 'text', 'archive'].includes(this.type)) {
      return this.type as IconKind;
    }
    return 'file';
  }

  resolvedColor(): string {
    const kind = this.resolvedKind();
    const map: Record<Exclude<IconKind, 'file'>, string> = {
      pdf: '#ea4335',
      word: '#4285f4',
      excel: '#0f9d58',
      ppt: '#f4b400',
      image: '#a142f4',
      text: '#0891b2',
      archive: '#d97706',
      email: '#0284c7',
      vector: '#7c3aed',
      network: '#0d9488',
      audio: '#db2777',
      video: '#dc2626',
      db: '#4f46e5',
      cert: '#475569',
    };
    if (kind !== 'file') return map[kind];
    const e = this.cleanExt();
    if (!e) return '#5f6368';
    let h = 0;
    for (let i = 0; i < e.length; i++) h = (h * 31 + e.charCodeAt(i)) >>> 0;
    return FALLBACK_COLORS[h % FALLBACK_COLORS.length];
  }
}
