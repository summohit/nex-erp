import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import { map } from 'rxjs/operators';
import { decryptValue } from '../common/field-crypto';

/**
 * DPDP Part D (3 Dec 2026): PAN, passport and bank account numbers leave the API
 * masked (XXXXXX1234) for everyone except the person themselves. The Super Admin
 * reveals one with "Show" (GET /privacy/unmask), which is logged.
 * Masked values sent back in a save are dropped, so they never overwrite the real number.
 */
export const SENSITIVE_FIELDS = ['panNumber', 'passportNo', 'bankAccountNumber', 'identificationNo', 'pfNumber', 'esiNumber', 'uanNumber', 'visaNo', 'workPermitNo'];
export const maskValue = (v: string) => (v.length <= 4 ? 'X'.repeat(v.length) : 'X'.repeat(Math.max(4, v.length - 4)) + v.slice(-4));
const looksMasked = (v: any) => typeof v === 'string' && /^X{3,}/.test(v);

function maskDeep(value: any, me: number | null, depth = 0): any {
  if (depth > 10 || value == null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map((v) => maskDeep(v, me, depth + 1));
  const proto = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) return value;
  // An employee record: has an employee code or names, and its own user id.
  const isEmployee = ('employeeCode' in value || 'firstName' in value) && ('userId' in value || 'id' in value);
  const own = isEmployee && me != null && value.userId === me;
  const out: any = {};
  for (const [k, v] of Object.entries(value)) {
    const plain = SENSITIVE_FIELDS.includes(k) ? decryptValue(v) : v; // stored encrypted (4 Dec 2026)
    if (isEmployee && !own && SENSITIVE_FIELDS.includes(k) && typeof plain === 'string' && plain) out[k] = maskValue(plain);
    else if (SENSITIVE_FIELDS.includes(k)) out[k] = plain;
    else out[k] = maskDeep(v, me, depth + 1);
  }
  if (isEmployee && !own && SENSITIVE_FIELDS.some((f) => typeof value[f] === 'string' && value[f])) out.sensitiveMasked = true;
  return out;
}

function stripMasked(body: any, depth = 0) {
  if (!body || typeof body !== 'object' || depth > 6) return;
  for (const k of Object.keys(body)) {
    if (SENSITIVE_FIELDS.includes(k) && looksMasked(body[k])) delete body[k];
    else if (typeof body[k] === 'object') stripMasked(body[k], depth + 1);
  }
}

@Injectable()
export class MaskSensitiveInterceptor implements NestInterceptor {
  intercept(ctx: ExecutionContext, next: CallHandler) {
    const req = ctx.switchToHttp().getRequest();
    if (req?.body && typeof req.body === 'object') stripMasked(req.body);
    const me = req?.user?.sub ?? null;
    return next.handle().pipe(map((body) => (body && typeof body === 'object' ? maskDeep(body, me) : body)));
  }
}
