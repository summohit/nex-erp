import { Injectable, inject, signal } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { environment } from '../../environments/environment';

/** Document Vault (14 Dec 2026). See docs/Document-Vault-Design.md. */
export type VaultFileType = 'pdf' | 'word' | 'excel' | 'ppt' | 'image' | 'file';

export interface VaultFolder { id: number; name: string; color: string; sortOrder: number; count: number; }

export interface VaultAudience {
  everyone?: boolean;
  departmentIds?: number[];
  designationIds?: number[];
  roles?: string[];
  allPMs?: boolean;
  projectIds?: number[];
  pmIds?: number[];
  employeeIds?: number[];
}

export interface VaultDoc {
  id: number;
  title: string;
  description?: string | null;
  folderId: number;
  folder: { id: number; name: string; color: string } | null;
  allowDownload: boolean;
  version: { no: number; fileName: string; mimeType?: string; sizeBytes: number; uploadedAt: string; uploadedByName?: string | null } | null;
  fileType: VaultFileType;
  updatedAt: string;
  updatedByName?: string | null;
  isNew: boolean;
  starred: boolean;
}

export interface VaultManageRow extends VaultDoc {
  status: 'DRAFT' | 'PUBLISHED' | 'UNPUBLISHED' | 'EXPIRED';
  audience: VaultAudience;
  audienceLabel: string;
  audienceCount: number;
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

@Injectable({ providedIn: 'root' })
export class VaultService {
  private http = inject(HttpClient);
  private api = `${environment.apiUrl}/vault`;
  /** Bumped after an upload/edit so the shell's folder counts refresh. */
  changed = signal(0);
  /** The Add / Edit / New version pop-up, opened from anywhere in the vault. */
  uploadModal = signal<null | { mode: 'new' | 'edit' | 'version'; doc?: VaultManageRow; folderId?: number }>(null);
  /** The New folder / Rename folder pop-up. */
  folderModal = signal<null | { folder?: VaultFolder }>(null);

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

  // Super Admin
  manage() { return this.http.get<{ rows: VaultManageRow[]; kpi: { total: number; published: number; reviewDue: number; expired: number; draft: number } }>(`${this.api}/manage`); }
  audienceOptions() { return this.http.get<VaultAudienceOptions>(`${this.api}/audience-options`); }
  audienceCount(audience: VaultAudience) { return this.http.post<{ count: number; total: number }>(`${this.api}/audience-count`, { audience }); }
  createFolder(name: string, color: string) { return this.http.post<VaultFolder>(`${this.api}/folders`, { name, color }); }
  updateFolder(id: number, body: { name?: string; color?: string; sortOrder?: number }) { return this.http.put(`${this.api}/folders/${id}`, body); }
  deleteFolder(id: number) { return this.http.delete(`${this.api}/folders/${id}`); }
  create(form: FormData) { return this.http.post<{ id: number; status: string }>(`${this.api}/documents`, form); }
  update(id: number, body: any) { return this.http.put<{ id: number; status: string }>(`${this.api}/documents/${id}`, body); }
  newVersion(id: number, form: FormData) { return this.http.post<{ id: number; versionNo: number }>(`${this.api}/documents/${id}/versions`, form); }
  versions(id: number) { return this.http.get<any[]>(`${this.api}/documents/${id}/versions`); }
  log(id: number) { return this.http.get<any[]>(`${this.api}/documents/${id}/log`); }
  publish(id: number) { return this.http.patch(`${this.api}/documents/${id}/publish`, {}); }
  unpublish(id: number) { return this.http.patch(`${this.api}/documents/${id}/unpublish`, {}); }
  remove(id: number) { return this.http.delete(`${this.api}/documents/${id}`); }

  /** Save a blob with a file name. */
  saveBlob(blob: Blob, name: string) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = name; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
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
