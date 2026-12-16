import { Injectable, inject, signal } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable, of } from 'rxjs';
import { tap } from 'rxjs/operators';
import { environment } from '../../environments/environment';

/** Document Vault (14 Dec 2026). See docs/Document-Vault-Design.md. */
export type VaultFileType = 'pdf' | 'word' | 'excel' | 'ppt' | 'image' | 'file';

export interface VaultFolder {
  id: number; name: string; color: string; sortOrder: number; count: number; isActive?: boolean;
  /** Sub-folders (16 Dec 2026) */
  parentId?: number | null; depth?: number; path?: { id: number; name: string }[];
  totalCount?: number; subfolderCount?: number;
  /** Super Admin only: own audience (null = same as parent) and what it reaches. */
  audience?: VaultAudience | null;
  audienceSummary?: { type: string; label: string; count: number; preview: { id: number; name: string; avatarUrl: string | null }[]; inherited: boolean };
}
export interface VaultFolderMembers { id: number; name: string; path: string[]; count: number; users: { id: number; name: string; code: string | null; avatarUrl: string | null; designation: string | null; department: string | null }[]; }

export interface VaultAudience {
  everyone?: boolean;
  departmentIds?: number[];
  designationIds?: number[];
  roles?: string[];
  allPMs?: boolean;
  projectIds?: number[];
  pmIds?: number[];
  employeeIds?: number[];
  /** Only me (16 Dec 2026): private to its owner. */
  onlyMe?: boolean;
  ownerId?: number | null;
}

export interface VaultDoc {
  id: number;
  title: string;
  /** Search results (16 Dec 2026): where it matched, and the text around a match inside the file. */
  matchIn?: 'title' | 'content';
  matchSnippet?: string | null;
  description?: string | null;
  folderId: number;
  folder: { id: number; name: string; color: string; isActive?: boolean } | null;
  allowDownload: boolean;
  version: { no: number; fileName: string; mimeType?: string; sizeBytes: number; uploadedAt: string; uploadedByName?: string | null } | null;
  fileType: VaultFileType;
  updatedAt: string;
  updatedByName?: string | null;
  isNew: boolean;
  starred: boolean;
  isPinned?: boolean;
  pinnedAt?: string | null;
}

export interface VaultAudiencePreview {
  id: number;
  name: string;
  avatarUrl?: string | null;
}

export interface VaultAudienceDetail {
  id: number;
  title: string;
  audienceType: string;
  audienceLabel: string;
  count: number;
  users: {
    id: number;
    name: string;
    code?: string | null;
    avatarUrl?: string | null;
    designation?: string | null;
    department?: string | null;
  }[];
}

export interface VaultManageRow extends VaultDoc {
  status: 'DRAFT' | 'PUBLISHED' | 'UNPUBLISHED' | 'EXPIRED';
  audience: VaultAudience;
  audienceType?: string;
  audienceLabel: string;
  audienceCount: number;
  audiencePreview?: VaultAudiencePreview[];
  reviewDate?: string | null;
  expiryDate?: string | null;
  reviewDue: boolean;
  opens: number;
}

export interface VaultAudienceOptions {
  departments: { id: number; name: string }[];
  designations: { id: number; name: string }[];
  roles: string[];
  projects: { id: number; name: string; code: string | null }[];
  people: { id: number; name: string; code?: string | null; avatarUrl?: string | null; designation?: string | null; department?: string | null; isPM?: boolean }[];
}

export interface VaultWhatsNewItem {
  id: number; title: string;
  folder: { id: number; name: string; color: string; isActive?: boolean } | null;
  fileType: 'pdf' | 'word' | 'excel' | 'ppt' | 'image' | 'file';
  versionNo: number; kind: 'NEW' | 'UPDATED'; at: string; opened: boolean;
  /** Super Admin only: unique openers since publish/update vs total audience. */
  openedByCount?: number;
  audienceCount?: number;
}
export interface VaultWhatsNew { items: VaultWhatsNewItem[]; total?: number; unopened: number; }

export interface VaultOfficePreview {
  kind: 'docx' | 'xlsx' | 'pptx' | 'unsupported';
  html?: string;
  sheets?: { name: string; rows: string[][]; totalRows: number; truncated: boolean }[];
  slides?: { index: number; title: string; lines: string[] }[];
  message?: string;
}

export interface VaultThumb {
  /** 'stamped-pdf' (server only): a view-only image, sent as its watermarked PDF; drawn as 'pdf-blob'. */
  kind: 'image' | 'xlsx' | 'docx' | 'pptx' | 'pdf' | 'pdf-blob' | 'stamped-pdf' | 'icon';
  dataUrl?: string;
  blobUrl?: string;
  sheetName?: string;
  rows?: string[][];
  title?: string;
  lines?: string[];
}

export interface VaultAuditRow {
  id: number; at: string; actorId: number | null; actorName: string | null; actorAvatarUrl: string | null;
  action: string; targetType: 'DOCUMENT' | 'FOLDER'; targetId: number | null; targetName: string | null; path: string | null; details: string | null;
}
export interface VaultAuditResult { total: number; page: number; size: number; keptDays: number; rows: VaultAuditRow[]; people: { id: number; name: string }[]; }

@Injectable({ providedIn: 'root' })
export class VaultService {
  private http = inject(HttpClient);
  private api = `${environment.apiUrl}/vault`;
  /** Bumped after an upload/edit so the shell's folder counts refresh. */
  changed = signal(0);
  /** Shared unread count for the header Document Vault badge and dashboard card. */
  unopenedCount = signal(0);
  /** The Add / Edit / New version pop-up, opened from anywhere in the vault. */
  uploadModal = signal<null | { mode: 'new' | 'edit' | 'version'; doc?: VaultManageRow; folderId?: number }>(null);
  /** The New folder / Rename folder pop-up. */
  folderModal = signal<null | { folder?: VaultFolder; parentId?: number | null }>(null);
  /** "Who can see this folder" pop-up (Super Admin). */
  folderMembersFor = signal<VaultFolder | null>(null);
  /** Active dragged document for drag-and-drop onto folders. */
  draggingDoc = signal<null | { id: number; title: string; folderId: number }>(null);

  folders() { return this.http.get<VaultFolder[]>(`${this.api}/folders`); }
  documents(q: { folderId?: number | null; view?: 'recent' | 'starred' | null; search?: string } = {}) {
    const p: any = {};
    if (q.folderId) p.folderId = q.folderId;
    if (q.view) p.view = q.view;
    if (q.search) p.search = q.search;
    return this.http.get<VaultDoc[]>(`${this.api}/documents`, { params: p });
  }
  document(id: number) { return this.http.get<VaultDoc>(`${this.api}/documents/${id}`); }
  star(id: number, on: boolean) { return this.http.post<{ starred: boolean }>(`${this.api}/documents/${id}/star`, { on }); }
  file(id: number, download = false, versionId?: number) {
    const p: any = {};
    if (download) p.download = '1';
    if (versionId) p.versionId = versionId;
    return this.http.get(`${this.api}/documents/${id}/file`, { params: p, responseType: 'blob' });
  }
  downloadZip(documentIds: number[]) {
    return this.http.post(`${this.api}/documents/download-zip`, { documentIds }, { responseType: 'blob' });
  }
  officePreview(id: number) {
    return this.http.get<VaultOfficePreview>(`${this.api}/documents/${id}/preview`);
  }

  // Concurrency-limited (max 3 in-flight) + in-memory cached grid thumbnail loader
  private thumbCache = new Map<string, VaultThumb>();
  private thumbActive = 0;
  private readonly MAX_THUMB_CONCURRENCY = 3;
  private thumbQueue: { run: () => void; cancel: () => void }[] = [];

  loadThumbnail(docId: number, versionNo: number, fileType?: string): Observable<VaultThumb> {
    const key = `${docId}:${versionNo}`;
    const cached = this.thumbCache.get(key);
    if (cached) return of(cached);

    return new Observable<VaultThumb>((subscriber) => {
      let httpSub: any = null;
      let started = false;

      const finish = () => {
        if (started) {
          this.thumbActive = Math.max(0, this.thumbActive - 1);
          this.pumpThumbQueue();
        }
      };

      const storeAndEmit = (val: VaultThumb) => {
        if (this.thumbCache.size >= 300) {
          const oldest = this.thumbCache.keys().next().value;
          if (oldest !== undefined) {
            const old = this.thumbCache.get(oldest);
            if (old?.blobUrl) URL.revokeObjectURL(old.blobUrl);
            this.thumbCache.delete(oldest);
          }
        }
        this.thumbCache.set(key, val);
        subscriber.next(val);
        subscriber.complete();
        finish();
      };

      const entry = {
        run: () => {
          started = true;
          this.thumbActive++;
          if (fileType === 'pdf') {
            httpSub = this.http.get(`${this.api}/documents/${docId}/pdf-thumb`, {
              params: { v: String(versionNo) },
              responseType: 'blob',
            }).subscribe({
              next: (blob) => {
                const blobUrl = URL.createObjectURL(blob);
                storeAndEmit({ kind: 'pdf-blob', blobUrl });
              },
              error: () => storeAndEmit({ kind: 'icon' }),
            });
          } else {
            httpSub = this.http.get<VaultThumb>(`${this.api}/documents/${docId}/thumbnail`, { params: { v: String(versionNo) } }).subscribe({
              next: (res) => {
                // View-only image (16 Dec 2026): the server sends the stamped PDF instead.
                if (res?.kind === 'stamped-pdf' && res.dataUrl) {
                  try {
                    const bin = atob(res.dataUrl.split(',')[1] || '');
                    const buf = new Uint8Array(bin.length);
                    for (let i = 0; i < bin.length; i++) buf[i] = bin.charCodeAt(i);
                    storeAndEmit({ kind: 'pdf-blob', blobUrl: URL.createObjectURL(new Blob([buf], { type: 'application/pdf' })) });
                  } catch { storeAndEmit({ kind: 'icon' }); }
                  return;
                }
                storeAndEmit(res || { kind: 'icon' });
              },
              error: () => storeAndEmit({ kind: 'icon' }),
            });
          }
        },
        cancel: () => {
          if (httpSub) httpSub.unsubscribe();
        },
      };

      if (this.thumbActive < this.MAX_THUMB_CONCURRENCY) {
        entry.run();
      } else {
        this.thumbQueue.push(entry);
      }

      return () => {
        const idx = this.thumbQueue.indexOf(entry);
        if (idx >= 0) this.thumbQueue.splice(idx, 1);
        entry.cancel();
        if (started && httpSub && !httpSub.closed) finish();
      };
    });
  }

  private pumpThumbQueue() {
    while (this.thumbActive < this.MAX_THUMB_CONCURRENCY && this.thumbQueue.length > 0) {
      const next = this.thumbQueue.shift();
      next?.run();
    }
  }

  /** Vault audit (Super Admin, 16 Dec 2026). */
  audit(q: { from?: string; to?: string; actorId?: number | null; action?: string; type?: string; search?: string; page?: number; size?: number }) {
    const p: any = {};
    Object.entries(q).forEach(([k, v]) => { if (v !== undefined && v !== null && v !== '') p[k] = String(v); });
    return this.http.get<VaultAuditResult>(`${this.api}/audit`, { params: p });
  }

  /** Dashboard card + header badge (15 Dec 2026): new or updated for me in the last 14 days. */
  whatsNew() {
    return this.http.get<VaultWhatsNew>(`${this.api}/whats-new`).pipe(
      tap((r) => this.unopenedCount.set(r?.unopened || 0)),
    );
  }

  // Super Admin
  manage() { return this.http.get<{ rows: VaultManageRow[]; kpi: { total: number; published: number; reviewDue: number; expired: number; draft: number } }>(`${this.api}/manage`); }
  audienceOptions() { return this.http.get<VaultAudienceOptions>(`${this.api}/audience-options`); }
  audienceCount(audience: VaultAudience, folderId?: number | null) { return this.http.post<{ count: number; total: number; folderCount?: number }>(`${this.api}/audience-count`, { audience, folderId: folderId || undefined }); }
  folderMembers(id: number) { return this.http.get<VaultFolderMembers>(`${this.api}/folders/${id}/audience`); }
  createFolder(name: string, color: string, extra: { parentId?: number | null; audience?: VaultAudience | null } = {}) { return this.http.post<VaultFolder>(`${this.api}/folders`, { name, color, ...extra }); }
  updateFolder(id: number, body: { name?: string; color?: string; sortOrder?: number; isActive?: boolean; parentId?: number | null; audience?: VaultAudience | null | 'inherit' }) { return this.http.put(`${this.api}/folders/${id}`, body); }
  deleteFolder(id: number) { return this.http.delete(`${this.api}/folders/${id}`); }
  create(form: FormData) { return this.http.post<{ id: number; status: string }>(`${this.api}/documents`, form); }
  update(id: number, body: any) { return this.http.put<{ id: number; status: string }>(`${this.api}/documents/${id}`, body); }
  newVersion(id: number, form: FormData) { return this.http.post<{ id: number; versionNo: number }>(`${this.api}/documents/${id}/versions`, form); }
  versions(id: number) { return this.http.get<any[]>(`${this.api}/documents/${id}/versions`); }
  log(id: number) { return this.http.get<any[]>(`${this.api}/documents/${id}/log`); }
  audienceMembers(id: number) { return this.http.get<VaultAudienceDetail>(`${this.api}/documents/${id}/audience`); }
  moveDocuments(documentIds: number[], folderId: number) {
    return this.http.post<{ moved: number; folderId: number; folderName: string }>(`${this.api}/documents/move`, { documentIds, folderId });
  }
  publish(id: number) { return this.http.patch(`${this.api}/documents/${id}/publish`, {}); }
  unpublish(id: number) { return this.http.patch(`${this.api}/documents/${id}/unpublish`, {}); }
  pin(id: number, pinned: boolean) { return this.http.patch<{ id: number; isPinned: boolean }>(`${this.api}/documents/${id}/pin`, { pinned }); }
  remove(id: number) { return this.http.delete(`${this.api}/documents/${id}`); }

  /** Save a blob with a file name. */
  saveBlob(blob: Blob, name: string) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = name; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  }

  /** Copy direct link to a Vault document (enforces audience permissions when opened). */
  async copyDocLink(id: number): Promise<boolean> {
    const url = `${window.location.origin}/vault/doc/${id}`;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(url);
        return true;
      }
    } catch {}
    try {
      const ta = document.createElement('textarea');
      ta.value = url;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      document.body.removeChild(ta);
      return ok;
    } catch {
      return false;
    }
  }
}

export const FOLDER_COLORS: Record<string, { bg: string; fg: string; chip: string }> = {
  blue: { bg: '#e0efff', fg: '#3b82f6', chip: '#eff6ff' },
  purple: { bg: '#efe7ff', fg: '#a78bfa', chip: '#f5f3ff' },
  green: { bg: '#dcfce7', fg: '#22c55e', chip: '#f0fdf4' },
  yellow: { bg: '#fef3c7', fg: '#fbbf24', chip: '#fffbeb' },
  red: { bg: '#fee2e2', fg: '#f87171', chip: '#fef2f2' },
  teal: { bg: '#ccfbf1', fg: '#14b8a6', chip: '#f0fdfa' },
};

export function fileSize(bytes?: number | null): string {
  const b = Number(bytes) || 0;
  if (b < 1024) return `${b} B`;
  if (b < 1024 * 1024) return `${Math.round(b / 1024)} KB`;
  return `${(b / 1024 / 1024).toFixed(1)} MB`;
}
