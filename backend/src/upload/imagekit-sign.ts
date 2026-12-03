import * as crypto from 'crypto';

/**
 * 3 Dec 2026 (DPDP Part A): ImageKit links that expire.
 *
 * Employee documents are uploaded as PRIVATE ImageKit files, which open only
 * through a signed link. Every API response passes its ImageKit links through
 * signIkUrl (see SignFileUrlsInterceptor), so screens keep working while a
 * copied or leaked link stops working after SIGNED_LINK_SECONDS.
 */
export const SIGNED_LINK_SECONDS = 10 * 60;

function endpoint(): string | null {
  const e = process.env.IMAGEKIT_URL_ENDPOINT;
  return e ? (e.endsWith('/') ? e : e + '/') : null;
}

/** Strip any old ik-t / ik-s so a link is never signed twice. */
export function unsignIkUrl(url: string): string {
  if (!url || !/[?&]ik-[ts]=/.test(url)) return url;
  const [base, q = ''] = url.split('?');
  const rest = q.split('&').filter((p) => p && !/^ik-(t|s)=/.test(p));
  return rest.length ? `${base}?${rest.join('&')}` : base;
}

export function isIkUrl(v: unknown): v is string {
  const e = endpoint();
  return !!e && typeof v === 'string' && v.startsWith(e);
}

export function signIkUrl(url: string, seconds = SIGNED_LINK_SECONDS): string {
  const e = endpoint(), key = process.env.IMAGEKIT_PRIVATE_KEY;
  if (!e || !key || !isIkUrl(url)) return url;
  const clean = unsignIkUrl(url);
  const expire = Math.floor(Date.now() / 1000) + seconds;
  const signature = crypto.createHmac('sha1', key).update(clean.replace(e, '') + expire).digest('hex');
  return `${clean}${clean.includes('?') ? '&' : '?'}ik-t=${expire}&ik-s=${signature}`;
}

/** Sign every ImageKit link inside a response (objects/arrays, depth-limited). */
export function signDeep<T>(value: T, depth = 0): T {
  if (depth > 10 || value == null) return value;
  if (typeof value === 'string') return (isIkUrl(value) ? signIkUrl(value) : value) as any;
  if (Array.isArray(value)) return value.map((v) => signDeep(v, depth + 1)) as any;
  if (typeof value === 'object') {
    // Only plain data objects are walked. Dates, Decimals, Buffers, streams and other
    // class instances pass through untouched (rebuilding them broke their JSON form).
    const proto = Object.getPrototypeOf(value);
    if (proto !== Object.prototype && proto !== null) return value;
    const out: any = {};
    for (const [k, v] of Object.entries(value as any)) out[k] = signDeep(v, depth + 1);
    return out;
  }
  return value;
}
