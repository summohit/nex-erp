import { useCallback, useEffect, useState } from 'react';
import { apiClient } from '../../api/apiClient';

/**
 * 11 Dec 2026: shared pieces for the app's Assets pages (same API as the web).
 *
 * The web keeps extra item details inside InventoryItem.notes as a trailing
 * `[[inventory-purchase:{json}]]` block: subcategory, serial units, AMC,
 * low-stock level, monthly limit, box/carton breakdown. Every save here MUST
 * go through `buildNotes`, which keeps the parts the app does not edit, or
 * those details would be lost.
 */
export type Unit = { no: string; serial?: string };
export type Amc = { vendor: string; start: string; end: string; cost: number; contractUrl?: string; contractName?: string };
export type Purchase = {
  unitCount?: number; itemsPerUnit?: number; purchaseMode?: 'UNIT' | 'BOX'; pricePerQty?: number; orderedQty?: number;
  amc?: Amc | null; monthlyLimit?: number | null; lowStockAt?: number | null; totalAmount?: number; subcategory?: string;
  units?: Unit[]; keepLocation?: boolean; [k: string]: any;
};
export type Item = {
  id: number; name: string; brand?: string; category: string; itemType: 'ASSET' | 'CONSUMABLE'; unit: string; quantity: number; unitCost: number;
  purchaseDate?: string; supplier?: string; batchNumber?: string; location?: string; model?: string; serialNumber?: string; warrantyExpiry?: string;
  expiryDate?: string; notes?: string; imageUrls?: string[]; status: 'ACTIVE' | 'IN_REPAIR' | 'RETIRED'; netAssigned: number; returned: number;
  consumed: number; expired: number; available: number; totalValue: number; statusLabel?: string; lowStock: boolean; lowStockThreshold?: number;
  inventorySerial?: string; createdAt?: string;
};
export type Txn = {
  id: number; type: string; quantity: number; date: string; purpose?: string; reason?: string; assigneeText?: string; expectedReturnDate?: string;
  conditionOnReturn?: string; createdAt?: string; item?: { id: number; name: string; category: string; unit: string; itemType: string; notes?: string };
  employee?: { id: number; firstName: string; lastName: string; employeeCode?: string; avatarUrl?: string; department?: { name: string }; designation?: { name: string } };
  linkedReturns?: { id: number; quantity: number }[]; createdBy?: { email?: string };
};
export type Option = { id: number; type: string; name: string; parent: string; isActive?: boolean };

const RX = /\[\[inventory-purchase:(.*?)\]\]\s*$/s;
export function splitNotes(notes?: string | null): { text: string; data: Purchase } {
  const s = String(notes || '');
  const m = s.match(RX);
  if (!m) return { text: s.trim(), data: {} };
  let data: Purchase = {};
  try { data = JSON.parse(m[1]) || {}; } catch { data = {}; }
  return { text: s.replace(RX, '').trim(), data };
}
/** Notes text + the kept data block, with `patch` applied on top. */
export function buildNotes(text: string, data: Purchase, patch: Partial<Purchase> = {}): string {
  const merged = { ...data, ...patch };
  const t = String(text || '').trim();
  return `${t}${t ? '\n' : ''}[[inventory-purchase:${JSON.stringify(merged)}]]`;
}

export const pretty = (v?: string) => (v || '').replace(/_/g, ' ').toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());
export const money = (n: number) => `₹${Math.round(Number(n) || 0).toLocaleString('en-IN')}`;
export const day = (d?: string | null) => (d ? new Date(d).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '');
export const today = () => new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
export const errMsg = (e: any, d = 'Please try again.') => { const m = e?.response?.data?.message; return Array.isArray(m) ? m.join('\n') : m || d; };
export const outstanding = (t: Txn) => t.quantity - (t.linkedReturns || []).reduce((s, r) => s + r.quantity, 0);
export const fullName = (e: any) => (e ? `${e.firstName} ${e.lastName || ''}`.trim() : '');
export const holder = (t: Txn) => fullName(t.employee) || t.assigneeText || '—';
export const unitOf = (purpose?: string | null) => { const m = String(purpose || '').match(/Card no:\s*([^\n|]+)/i); return m ? m[1].trim() : null; };
export const isDate = (v: string) => !v || /^\d{4}-\d{2}-\d{2}$/.test(v);
export const amcDaysLeft = (i: Item): number | null => {
  const a = splitNotes(i.notes).data.amc;
  if (!a?.end) return null;
  const end = new Date(`${a.end}T00:00:00`).getTime();
  const t = new Date(); t.setHours(0, 0, 0, 0);
  return Math.round((end - t.getTime()) / 86400000);
};
/** Per-item price of a purchase: restocks keep their own rate ("unitCost:<rate>"). */
export const txnPrice = (t: Txn, item?: Item | null) => { const m = String(t.reason || '').match(/unitCost:([\d.]+)/); return m ? Number(m[1]) : item?.unitCost || 0; };

export const ACTIONS = ['ADD', 'EDIT', 'ASSIGN', 'RETURN', 'STOCK', 'DELETE'] as const;
export type AssetActionName = (typeof ACTIONS)[number];
export const ACTION_LABEL: Record<string, string> = { ADD: 'Add', EDIT: 'Edit', ASSIGN: 'Assign', RETURN: 'Take back', STOCK: 'Change stock', DELETE: 'Delete' };

/** What I may do in Assets (the server checks again on every call). */
export function useAssetAccess() {
  const [actions, setActions] = useState<string[] | null>(null);
  const reload = useCallback(() => {
    apiClient.get('/assets/access/me').then(({ data }) => setActions(data?.actions || [])).catch(() => setActions([]));
  }, []);
  useEffect(() => { reload(); }, [reload]);
  const can = useCallback((a: AssetActionName) => !!actions?.includes(a), [actions]);
  return { actions, can, reload };
}

/** Upload one picked file; returns its URL. */
export async function uploadFile(file: { uri: string; fileName?: string; type?: string; name?: string }): Promise<string> {
  const form = new FormData();
  form.append('file', { uri: file.uri, name: file.fileName || file.name || `photo-${Date.now()}.jpg`, type: file.type || 'image/jpeg' } as any);
  const { data } = await apiClient.post('/upload', form, { headers: { 'Content-Type': 'multipart/form-data' }, timeout: 120000 });
  return data?.url || data?.fileUrl || data?.path;
}

export const DEFAULT_CATEGORIES = ['LAPTOP', 'DESKTOP', 'MONITOR', 'PRINTER', 'PERIPHERAL', 'MOBILE', 'SOFTWARE', 'FURNITURE', 'PANTRY', 'STATIONERY', 'HOUSEKEEPING', 'OTHER'];
export const UNITS = ['units', 'pcs', 'packets', 'boxes', 'cartons', 'bottles', 'pairs', 'sets', 'kg', 'litres', 'reams', 'rolls'];
export const STATUSES: Item['status'][] = ['ACTIVE', 'IN_REPAIR', 'RETIRED'];

/** "Office: X | Storage: Y | Level 2: Z | Level 3: W" ↔ parts (same as the web). */
export function parseLocation(loc?: string | null) {
  const r = { office: '', a1: '', a2: '', a3: '' };
  if (!loc) return r;
  for (const p of String(loc).split(' | ').map((x) => x.trim())) {
    if (p.startsWith('Office: ')) r.office = p.slice(8);
    else if (p.startsWith('Storage: ')) r.a1 = p.slice(9);
    else if (p.startsWith('Level 2: ')) r.a2 = p.slice(9);
    else if (p.startsWith('Level 3: ')) r.a3 = p.slice(9);
  }
  if (!r.office && !r.a1 && !r.a2 && !r.a3) r.a1 = String(loc);
  return r;
}
export function formatLocation(p: { office: string; a1: string; a2: string; a3: string }) {
  const parts = [p.office && `Office: ${p.office.trim()}`, p.a1 && `Storage: ${p.a1.trim()}`, p.a2 && `Level 2: ${p.a2.trim()}`, p.a3 && `Level 3: ${p.a3.trim()}`].filter(Boolean);
  return parts.length ? parts.join(' | ') : null;
}
export const shortLocation = (loc?: string | null) => { const p = parseLocation(loc); return [p.office, p.a1, p.a2, p.a3].filter(Boolean).join(' › '); };
