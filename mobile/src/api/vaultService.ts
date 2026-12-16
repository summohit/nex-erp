import { apiClient } from './apiClient';

/** Document Vault on mobile (16 Dec 2026). Read-only: the same rules as the web decide what each person sees. */
export type VaultFileType = 'pdf' | 'word' | 'excel' | 'ppt' | 'image' | 'text' | 'archive' | 'file';
export interface VaultFolder {
  id: number; name: string; color: string; sortOrder: number; count: number;
  parentId?: number | null; depth?: number; path?: { id: number; name: string }[];
  totalCount?: number; subfolderCount?: number;
}
export interface VaultDoc {
  id: number; title: string; description?: string | null;
  matchIn?: 'title' | 'content'; matchSnippet?: string | null;
  folderId: number; folder: { id: number; name: string; color: string } | null;
  allowDownload: boolean;
  version: { no: number; fileName: string; mimeType?: string; sizeBytes: number; uploadedAt: string } | null;
  fileType: VaultFileType; updatedAt: string; isNew: boolean; starred: boolean;
  isPinned?: boolean; status?: string; audience?: any; reviewDate?: string | null; expiryDate?: string | null;
}
export interface VaultNewItem { id: number; title: string; fileType: VaultFileType; kind: 'NEW' | 'UPDATED'; at: string; opened: boolean; folder: { name: string; color: string } | null }

export interface VaultAiSummary { points: string[]; actions: string[]; partial?: boolean; fromImage?: boolean; at?: string }

export const vaultService = {
  folders: () => apiClient.get<VaultFolder[]>('/vault/folders').then((r) => r.data || []),
  documents: (q: { folderId?: number; view?: string; search?: string }) =>
    apiClient.get<VaultDoc[]>('/vault/documents', { params: q }).then((r) => (Array.isArray(r.data) ? r.data : (r.data as any)?.items || [])),
  whatsNew: () => apiClient.get<{ items: VaultNewItem[]; unopened: number; total?: number }>('/vault/whats-new').then((r) => r.data),
  detail: (id: number) => apiClient.get<VaultDoc>(`/vault/documents/${id}`).then((r) => r.data),
  star: (id: number, on: boolean) => apiClient.post(`/vault/documents/${id}/star`, { on }),
  /** AI summary (16 Dec 2026): saved one (summary null if none), or make it. */
  aiSummary: (id: number) => apiClient.get<{ summary: VaultAiSummary | null; versionNo: number }>(`/vault/documents/${id}/summary`).then((r) => r.data),
  summarize: (id: number, refresh = false) => apiClient.post<{ summary: VaultAiSummary; versionNo: number }>(`/vault/documents/${id}/summary`, {}, { params: refresh ? { refresh: 1 } : {}, timeout: 60000 }).then((r) => r.data),
  officePreview: (id: number) => apiClient.get<any>(`/vault/documents/${id}/preview`).then((r) => r.data),

  // ── Super Admin (16 Dec 2026): the same calls the web Vault makes ──
  update: (id: number, body: any) => apiClient.put(`/vault/documents/${id}`, body).then((r) => r.data),
  publish: (id: number) => apiClient.patch(`/vault/documents/${id}/publish`, {}),
  unpublish: (id: number) => apiClient.patch(`/vault/documents/${id}/unpublish`, {}),
  pin: (id: number, pinned: boolean) => apiClient.patch(`/vault/documents/${id}/pin`, { pinned }),
  remove: (id: number) => apiClient.delete(`/vault/documents/${id}`),
  move: (documentIds: number[], folderId: number) => apiClient.post('/vault/documents/move', { documentIds, folderId }).then((r) => r.data),
  versions: (id: number) => apiClient.get<any[]>(`/vault/documents/${id}/versions`).then((r) => r.data || []),
  log: (id: number) => apiClient.get<any[]>(`/vault/documents/${id}/log`).then((r) => r.data || []),
  manage: () => apiClient.get<{ rows: any[]; kpi: any }>('/vault/manage').then((r) => r.data),
  audit: (q: Record<string, any>) => apiClient.get<any>('/vault/audit', { params: q }).then((r) => r.data),
  createFolder: (body: { name: string; color: string; parentId?: number | null; audience?: any }) => apiClient.post('/vault/folders', body).then((r) => r.data),
  updateFolder: (id: number, body: any) => apiClient.put(`/vault/folders/${id}`, body).then((r) => r.data),
  deleteFolder: (id: number) => apiClient.delete(`/vault/folders/${id}`),
  folderMembers: (id: number) => apiClient.get<any>(`/vault/folders/${id}/audience`).then((r) => r.data),
};
