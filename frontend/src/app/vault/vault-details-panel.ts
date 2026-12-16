import { VaultAiSummaryComponent } from './vault-ai-summary';
import { Component, EventEmitter, Input, Output, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { LucideFolder, LucideEye, LucideDownload, LucideLock, LucideUsers, LucidePencil, LucideFolderOpen } from '@lucide/angular';
import { VaultService, VaultDoc, VaultFolder, VaultManageRow, FOLDER_COLORS, fileSize } from '../services/vault.service';
import { VaultFileIconComponent } from './vault-file-icon';

/** Collapsible Google Drive-style File & Folder Details (ⓘ) side inspector panel. */
@Component({
  selector: 'app-vault-details-panel',
  standalone: true,
  imports: [CommonModule, VaultAiSummaryComponent, VaultFileIconComponent, LucideFolder, LucideEye, LucideDownload, LucideLock, LucideUsers, LucidePencil, LucideFolderOpen],
  templateUrl: './vault-details-panel.html',
  styleUrls: ['./vault.css'],
})
export class VaultDetailsPanelComponent {
  private vault = inject(VaultService);
  fileSize = fileSize;
  colors = FOLDER_COLORS;

  docSig = signal<VaultDoc | null>(null);
  folderSig = signal<VaultFolder | null>(null);
  adminRowSig = signal<VaultManageRow | null>(null);
  isSuperSig = signal(false);

  @Input() set doc(v: VaultDoc | null) {
    const prevId = this.docSig()?.id ?? null;
    this.docSig.set(v);
    if ((v?.id ?? null) !== prevId) {
      this.activity.set([]);
      this.loadedActivityDocId = null;
      if (this.tab() === 'activity' && this.isSuperSig() && v) {
        this.loadActivity(v.id);
      }
    }
  }
  @Input() set folder(v: VaultFolder | null) { this.folderSig.set(v); }
  @Input() set adminRow(v: VaultManageRow | null) { this.adminRowSig.set(v); }
  @Input() set isSuper(v: boolean) { this.isSuperSig.set(!!v); }

  @Output() close = new EventEmitter<void>();
  @Output() openDoc = new EventEmitter<VaultDoc>();
  @Output() downloadDoc = new EventEmitter<VaultDoc>();
  @Output() copyLinkDoc = new EventEmitter<VaultDoc>();
  @Output() viewAudience = new EventEmitter<VaultManageRow>();
  @Output() viewAcknowledgments = new EventEmitter<VaultManageRow>();
  @Output() openFolder = new EventEmitter<VaultFolder>();
  @Output() viewFolderMembers = new EventEmitter<VaultFolder>();
  @Output() editFolder = new EventEmitter<VaultFolder>();

  tab = signal<'details' | 'activity'>('details');
  activity = signal<any[]>([]);
  activityLoading = signal(false);
  private loadedActivityDocId: number | null = null;

  selectTab(t: 'details' | 'activity') {
    this.tab.set(t);
    const d = this.docSig();
    if (t === 'activity' && this.isSuperSig() && d && this.loadedActivityDocId !== d.id) {
      this.loadActivity(d.id);
    }
  }

  private loadActivity(docId: number) {
    this.activityLoading.set(true);
    this.vault.log(docId).subscribe({
      next: (items) => {
        if (this.docSig()?.id === docId) {
          this.activity.set(items || []);
          this.loadedActivityDocId = docId;
        }
        this.activityLoading.set(false);
      },
      error: () => this.activityLoading.set(false),
    });
  }

  typeLabel(ft?: string) {
    return ({
      pdf: 'PDF document',
      excel: 'Excel spreadsheet',
      word: 'Word document',
      ppt: 'PowerPoint presentation',
      image: 'Image',
    } as Record<string, string>)[ft || ''] || 'Document';
  }

  statusLabel(s?: string) {
    return ({ DRAFT: 'Draft', PUBLISHED: 'Published', UNPUBLISHED: 'Unpublished', EXPIRED: 'Expired' } as Record<string, string>)[s || ''] || s || '';
  }

  fileExt(d: VaultDoc): string {
    const name = d.version?.fileName || '';
    const dot = name.lastIndexOf('.');
    if (dot > -1 && dot < name.length - 1) return name.slice(dot + 1).toUpperCase();
    return (d.fileType || 'FILE').toUpperCase();
  }

  uniqueReaders(): number {
    return new Set(this.activity().map((i) => i.code || i.name)).size;
  }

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

  cleanLabel(label?: string | null) {
    return String(label || '').replace(/\s*\.\s*$/, '').trim() || 'Everyone';
  }

  folderPathLabel(f: VaultFolder): string {
    const parents = (f.path || []).slice(0, -1).map((p) => p.name);
    return parents.length ? `My Vault › ${parents.join(' › ')}` : 'My Vault';
  }
}
