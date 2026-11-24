import { BadRequestException, Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { AttendanceService } from './attendance.service';
import { istDateKey } from '../common/timezone.util';

/**
 * Biometric attendance (24 Nov 2026) — eSSL eTimetrackLite cloud (Ampletrail).
 *
 * The device only gives "employee code + punch time" (no in/out flag), so per
 * person per IST day the first punch is the clock-in and the last punch (when
 * there is more than one) is the clock-out. Punches only ever widen a day:
 * an earlier app clock-in or a later app clock-out is kept.
 *
 * Settings live in .env, never in code:
 *   ESSL_SYNC_ENABLED=true          turn the 15-minute pull on
 *   ESSL_API_URL=http://etime.ampletrail.com/WebAPIService.asmx
 *   ESSL_SERIALS=UDP3261400935      comma-separated device serials
 *   ESSL_USERNAME=...  ESSL_PASSWORD=...
 *   ESSL_COMPANY_ID=1               the company the devices belong to
 */
export interface Punch { code: string; at: Date; day: string; serial: string }

const MAX_RANGE_DAYS = 31;
const SYNC_EVERY_MS = 15 * 60 * 1000;

function xmlDecode(s: string) {
  return s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCharCode(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCharCode(Number(d))).replace(/&amp;/g, '&');
}
function xmlEscape(s: string) {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
const norm = (c?: string | null) => String(c ?? '').trim().toUpperCase();

@Injectable()
export class BiometricService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(BiometricService.name);
  private timer?: NodeJS.Timeout;
  private running = false;
  private lastRun: any = null;

  constructor(private prisma: PrismaService, private attendance: AttendanceService) {}

  private config() {
    return {
      enabled: String(process.env.ESSL_SYNC_ENABLED || '').toLowerCase() === 'true',
      url: process.env.ESSL_API_URL || 'http://etime.ampletrail.com/WebAPIService.asmx',
      serials: String(process.env.ESSL_SERIALS || '').split(',').map((s) => s.trim()).filter(Boolean),
      username: process.env.ESSL_USERNAME || '',
      password: process.env.ESSL_PASSWORD || '',
      companyId: Number(process.env.ESSL_COMPANY_ID || 1),
    };
  }

  onModuleInit() {
    if (!this.config().enabled) return;
    this.timer = setInterval(() => {
      const today = istDateKey(new Date());
      const yesterday = new Date(today.getTime() - 86400000);
      this.sync(this.config().companyId, yesterday.toISOString().slice(0, 10), today.toISOString().slice(0, 10), { source: 'auto' })
        .catch((e) => this.logger.error(`Biometric sync failed: ${e.message}`));
    }, SYNC_EVERY_MS);
  }

  onModuleDestroy() { if (this.timer) clearInterval(this.timer); }

  status(companyId: number) {
    const c = this.config();
    return {
      enabled: c.enabled, configured: !!(c.serials.length && c.username && c.password),
      serials: c.serials, forThisCompany: c.companyId === companyId, running: this.running,
      lastRun: this.lastRun && this.lastRun.companyId === companyId ? this.lastRun : null,
    };
  }

  /** Raw punches from every configured device, between two IST dates (inclusive). */
  async fetchPunches(from: string, to: string): Promise<Punch[]> {
    const c = this.config();
    if (!c.serials.length || !c.username || !c.password) throw new BadRequestException('Biometric device is not set up (ESSL_* settings in .env).');
    const out: Punch[] = [];
    for (const serial of c.serials) {
      const body = `<?xml version="1.0" encoding="utf-8"?><soap:Envelope xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:xsd="http://www.w3.org/2001/XMLSchema" xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/"><soap:Body><GetTransactionsLog xmlns="http://tempuri.org/">`
        + `<FromDateTime>${from.replace(/-/g, '/')} 00:00</FromDateTime><ToDateTime>${to.replace(/-/g, '/')} 23:59</ToDateTime>`
        + `<SerialNumber>${xmlEscape(serial)}</SerialNumber><UserName>${xmlEscape(c.username)}</UserName><UserPassword>${xmlEscape(c.password)}</UserPassword>`
        + `<strDataList></strDataList></GetTransactionsLog></soap:Body></soap:Envelope>`;
      const res = await fetch(c.url, {
        method: 'POST', body, signal: AbortSignal.timeout(60000),
        headers: { 'Content-Type': 'text/xml; charset=utf-8', SOAPAction: '"http://tempuri.org/GetTransactionsLog"' },
      });
      if (!res.ok) throw new BadRequestException(`Biometric server answered ${res.status} for device ${serial}`);
      const xml = await res.text();
      const result = xmlDecode((xml.match(/<GetTransactionsLogResult>([\s\S]*?)<\/GetTransactionsLogResult>/) || [])[1] || '');
      if (/invalid|fail|authenticat/i.test(result)) throw new BadRequestException(`Biometric server: ${result}`);
      const list = xmlDecode((xml.match(/<strDataList>([\s\S]*?)<\/strDataList>/) || [])[1] || '');
      for (const line of list.split(/\r?\n/)) {
        const m = line.trim().match(/^(\S+)\s+(\d{4}-\d{2}-\d{2})\s+(\d{2}:\d{2}(?::\d{2})?)/);
        if (!m) continue;
        const at = new Date(`${m[2]}T${m[3].length === 5 ? m[3] + ':00' : m[3]}+05:30`);
        if (!Number.isNaN(at.getTime())) out.push({ code: m[1], at, day: m[2], serial });
      }
    }
    return out;
  }

  /**
   * Pull punches and write them into Attendance. dryRun reports what would
   * change without writing.
   */
  async sync(companyId: number, from: string, to: string, opts: { dryRun?: boolean; source?: string; byUserId?: number } = {}) {
    const isDay = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v || '');
    if (!isDay(from) || !isDay(to) || from > to) throw new BadRequestException('Give from and to as dates (YYYY-MM-DD).');
    if ((Date.parse(to) - Date.parse(from)) / 86400000 >= MAX_RANGE_DAYS) throw new BadRequestException(`Sync at most ${MAX_RANGE_DAYS} days at a time.`);
    if (this.config().companyId !== companyId) throw new BadRequestException('The biometric device is not linked to this company.');
    if (this.running) throw new BadRequestException('A biometric sync is already running. Try again in a minute.');
    this.running = true;
    try {
      const punches = await this.fetchPunches(from, to);
      const employees = await this.prisma.employee.findMany({
        where: { companyId },
        select: { id: true, employeeCode: true, designation: { select: { name: true } } },
      });
      const bio = await this.bioCodes(companyId);
      const byCode = new Map<string, (typeof employees)[number]>();
      for (const e of employees) if (e.employeeCode) byCode.set(norm(e.employeeCode), e);
      for (const e of employees) { const b = bio.get(e.id); if (b) byCode.set(norm(b), e); } // explicit mapping wins

      // employeeId|day -> punches
      const groups = new Map<string, { emp: (typeof employees)[number]; day: string; times: Date[] }>();
      const unmatched = new Map<string, { code: string; punches: number; lastSeen: Date }>();
      for (const p of punches) {
        const emp = byCode.get(norm(p.code));
        if (!emp) {
          const u = unmatched.get(p.code) || { code: p.code, punches: 0, lastSeen: p.at };
          u.punches++; if (p.at > u.lastSeen) u.lastSeen = p.at;
          unmatched.set(p.code, u);
          continue;
        }
        const key = `${emp.id}|${p.day}`;
        const g = groups.get(key) || { emp, day: p.day, times: [] };
        g.times.push(p.at); groups.set(key, g);
      }

      const counts = { created: 0, updated: 0, unchanged: 0, skippedLeave: 0 };
      const changes: any[] = [];
      for (const g of groups.values()) {
        g.times.sort((a, b) => a.getTime() - b.getTime());
        const first = g.times[0];
        const last = g.times.length > 1 && g.times[g.times.length - 1].getTime() - first.getTime() >= 60000 ? g.times[g.times.length - 1] : null;
        const date = new Date(`${g.day}T00:00:00.000Z`);
        const existing = await this.prisma.attendance.findUnique({ where: { employeeId_date: { employeeId: g.emp.id, date } } });
        if (existing?.status === 'ON_LEAVE') { counts.skippedLeave++; continue; }

        const clockIn = existing?.clockIn && existing.clockIn < first ? existing.clockIn : first;
        let clockOut: Date | null = existing?.clockOut ?? null;
        if (last && (!clockOut || last > clockOut)) clockOut = last;
        if (existing && existing.clockIn?.getTime() === clockIn.getTime() && (existing.clockOut?.getTime() ?? null) === (clockOut?.getTime() ?? null)) {
          counts.unchanged++; continue;
        }
        const score = await this.attendance.scoreDay(g.emp.id, companyId, date, clockIn, clockOut, g.emp.designation?.name);
        // A day already marked Present (e.g. an approved regularization) is never downgraded by a punch.
        const status = existing?.status === 'PRESENT' ? 'PRESENT' : score.status;
        changes.push({ employeeId: g.emp.id, code: bio.get(g.emp.id) || g.emp.employeeCode, day: g.day, clockIn, clockOut, status, action: existing ? 'update' : 'create' });
        if (!opts.dryRun) {
          const data = {
            clockIn, clockOut, status, isLate: score.isLate, isEarlyLeave: clockOut ? score.isEarlyLeave : false,
            shiftId: existing?.shiftId ?? score.shiftId,
            ...(clockOut && existing?.missedClockOut ? { missedClockOut: false } : {}),
          };
          await this.prisma.attendance.upsert({
            where: { employeeId_date: { employeeId: g.emp.id, date } },
            create: { employeeId: g.emp.id, date, ...data },
            update: data,
          });
        }
        if (existing) counts.updated++; else counts.created++;
      }

      const result = {
        companyId, from, to, dryRun: !!opts.dryRun, source: opts.source || 'manual', at: new Date(),
        punches: punches.length, employeeDays: groups.size, ...counts,
        unmatched: [...unmatched.values()].sort((a, b) => b.punches - a.punches),
        changes: changes.slice(0, 500),
      };
      if (!opts.dryRun) {
        this.lastRun = { ...result, changes: undefined };
        this.logger.log(`Biometric sync ${from}..${to}: ${punches.length} punches, ${counts.created} created, ${counts.updated} updated, ${unmatched.size} unmatched codes`);
      }
      return result;
    } finally {
      this.running = false;
    }
  }

  /**
   * Device codes live in Employee."biometricCode", read with raw SQL so the
   * app keeps working before that column exists (see manual-sql 2026-11-24).
   */
  private async bioCodes(companyId: number): Promise<Map<number, string>> {
    try {
      const rows = await this.prisma.$queryRawUnsafe<{ id: number; code: string }[]>(
        `SELECT id, "biometricCode" AS code FROM "Employee" WHERE "companyId" = $1 AND "biometricCode" IS NOT NULL`, companyId);
      return new Map(rows.map((r) => [Number(r.id), r.code]));
    } catch { return new Map(); }
  }

  /** Link a device code to an employee (or clear it with an empty code). */
  async mapCode(companyId: number, employeeId: number, code?: string | null) {
    const emp = await this.prisma.employee.findFirst({ where: { id: employeeId, companyId }, select: { id: true } });
    if (!emp) throw new BadRequestException('Employee not found');
    const c = String(code ?? '').trim() || null;
    const codes = await this.bioCodes(companyId);
    if (c) for (const [id, v] of codes) if (id !== employeeId && norm(v) === norm(c)) throw new BadRequestException(`Code ${c} is already linked to another employee`);
    try {
      await this.prisma.$executeRawUnsafe(`UPDATE "Employee" SET "biometricCode" = $1 WHERE id = $2`, c, employeeId);
    } catch {
      throw new BadRequestException('Run prisma/manual-sql/2026-11-24-employee-biometric-code.sql first (biometricCode column missing).');
    }
    return { id: employeeId, biometricCode: c };
  }

  /** Employees with their device code, for the mapping screen. */
  async mappings(companyId: number) {
    const people = await this.prisma.employee.findMany({
      // Active staff only (24 Nov 2026): not separated, login not suspended/inactive.
      where: {
        companyId, offboardingStatus: { not: 'SEPARATED' },
        user: { status: { notIn: ['SUSPENDED', 'INACTIVE', 'BLOCKED'] } },
      },
      select: { id: true, firstName: true, lastName: true, employeeCode: true },
      orderBy: { firstName: 'asc' },
    });
    const codes = await this.bioCodes(companyId);
    return people.map((p) => ({ ...p, biometricCode: codes.get(p.id) ?? null }));
  }
}
