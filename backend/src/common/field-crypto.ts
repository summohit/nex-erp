import * as crypto from 'crypto';

/**
 * DPDP Part D (4 Dec 2026): ID and bank numbers are stored encrypted (AES-256-GCM).
 * Key: DATA_ENCRYPTION_KEY (32 bytes, base64) in the backend .env. LOSING THE KEY
 * MEANS THESE NUMBERS CANNOT BE READ — keep a safe copy.
 * Stored form: "enc:v1:<base64(iv|tag|ciphertext)>". Values without the prefix are
 * plain (older data) and pass through decrypt unchanged, so a half-converted table works.
 */
export const ENCRYPTED_FIELDS = ['panNumber', 'passportNo', 'bankAccountNumber', 'identificationNo', 'pfNumber', 'esiNumber', 'uanNumber', 'visaNo', 'workPermitNo'];
const PREFIX = 'enc:v1:';

function key(): Buffer | null {
  const k = process.env.DATA_ENCRYPTION_KEY;
  if (!k) return null;
  const b = Buffer.from(k, 'base64');
  return b.length === 32 ? b : null;
}

export function isEncrypted(v: unknown): boolean { return typeof v === 'string' && v.startsWith(PREFIX); }

export function encryptValue(v: string | null | undefined): string | null | undefined {
  if (v == null || v === '' || isEncrypted(v)) return v;
  const k = key();
  if (!k) return v; // no key configured: store as given (never lose data)
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', k, iv);
  const ct = Buffer.concat([c.update(String(v), 'utf8'), c.final()]);
  return PREFIX + Buffer.concat([iv, c.getAuthTag(), ct]).toString('base64');
}

export function decryptValue(v: unknown): any {
  if (!isEncrypted(v)) return v;
  const k = key();
  if (!k) return v;
  try {
    const raw = Buffer.from(String(v).slice(PREFIX.length), 'base64');
    const d = crypto.createDecipheriv('aes-256-gcm', k, raw.subarray(0, 12));
    d.setAuthTag(raw.subarray(12, 28));
    return Buffer.concat([d.update(raw.subarray(28)), d.final()]).toString('utf8');
  } catch { return v; }
}

/** Encrypt the sensitive fields of a Prisma data object (in place, returns it). */
export function encryptFields<T extends Record<string, any>>(data: T): T {
  if (!data || typeof data !== 'object') return data;
  for (const f of ENCRYPTED_FIELDS) if (typeof data[f] === 'string') (data as any)[f] = encryptValue(data[f]);
  return data;
}

/** Decrypt the sensitive fields of one row (returns a copy). */
export function decryptFields<T extends Record<string, any>>(row: T): T {
  if (!row || typeof row !== 'object') return row;
  const out: any = { ...row };
  for (const f of ENCRYPTED_FIELDS) if (f in out) out[f] = decryptValue(out[f]);
  return out;
}
