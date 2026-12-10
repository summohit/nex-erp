import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { decryptValue, encryptValue } from '../common/field-crypto';

const HR_ROLES = ['SUPERADMIN', 'ADMIN', 'HR'];
const t = (v: any) => (v === null || v === undefined ? '' : String(v).trim());

/**
 * Bank detail change approval (10 Dec 2026, approved): the name and bank
 * details (bank, account number, IFSC) are used for salary transfers, so they
 * change only through a request the Super Admin verifies. The employee (or HR
 * for them) asks; the old details stay in use until the Super Admin approves.
 */
@Injectable()
export class BankChangeService {
  constructor(private prisma: PrismaService, private notifications: NotificationsService) {}

  private async actorName(userId: number) {
    const u = await this.prisma.user.findUnique({ where: { id: userId }, select: { email: true, employee: { select: { firstName: true, lastName: true } } } });
    return u?.employee ? [u.employee.firstName, u.employee.lastName].filter(Boolean).join(' ') : u?.email || null;
  }

  /** What a bank is likely to reject, shown to the Super Admin before approving. */
  checks(r: { newFirstName?: string | null; newLastName?: string | null; newAccountNumber?: string | null; newIfsc?: string | null }) {
    const out: string[] = [];
    const name = `${t(r.newFirstName)} ${t(r.newLastName)}`.trim();
    if (name && /[^A-Za-z0-9 ]/.test(name)) out.push('Name has symbols (dots, commas…): banks accept letters, digits and spaces only.');
    if (r.newAccountNumber && !/^\d{9,18}$/.test(r.newAccountNumber)) out.push('Account number should be 9 to 18 digits.');
    if (r.newIfsc && !/^[A-Z]{4}0[A-Z0-9]{6}$/.test(r.newIfsc)) out.push('IFSC should look like ABCD0123456 (4 letters, 0, 6 letters/digits).');
    return out;
  }

  private present(r: any) {
    const row = { ...r, oldAccountNumber: decryptValue(r.oldAccountNumber), newAccountNumber: decryptValue(r.newAccountNumber) };
    return { ...row, warnings: r.status === 'PENDING' ? this.checks(row) : [] };
  }

  /** Employee (or HR for someone) asks for a change. Only fields that differ are kept. */
  async create(companyId: number, actorUserId: number, role: string, body: any) {
    if (!body?.confirmed) throw new BadRequestException('Confirm that the details match your bank passbook or cheque.');
    const self = await this.prisma.employee.findFirst({ where: { userId: actorUserId, companyId }, select: { id: true } });
    const employeeId = body.employeeId ? Number(body.employeeId) : self?.id;
    if (!employeeId) throw new BadRequestException('Employee not found');
    if (employeeId !== self?.id && !HR_ROLES.includes(role)) throw new ForbiddenException('You can only request a change to your own details.');
    const e = await this.prisma.employee.findFirst({
      where: { id: employeeId, companyId },
      select: { id: true, firstName: true, lastName: true, bankName: true, bankAccountNumber: true, ifscCode: true, userId: true },
    });
    if (!e) throw new NotFoundException('Employee not found');
    if (await this.prisma.bankChangeRequest.findFirst({ where: { employeeId, status: 'PENDING' } })) {
      throw new BadRequestException('A change request is already waiting for the Super Admin. Cancel it first to send a new one.');
    }
    const oldAcc = t(decryptValue(e.bankAccountNumber));
    const want = {
      firstName: body.firstName !== undefined ? t(body.firstName) : undefined,
      lastName: body.lastName !== undefined ? t(body.lastName) : undefined,
      bankName: body.bankName !== undefined ? t(body.bankName) : undefined,
      accountNumber: body.accountNumber !== undefined ? t(body.accountNumber).replace(/\s+/g, '') : undefined,
      ifsc: body.ifsc !== undefined ? t(body.ifsc).toUpperCase() : undefined,
    };
    const changed = {
      firstName: want.firstName !== undefined && want.firstName !== t(e.firstName) ? want.firstName : null,
      lastName: want.lastName !== undefined && want.lastName !== t(e.lastName) ? want.lastName : null,
      bankName: want.bankName !== undefined && want.bankName !== t(e.bankName) ? want.bankName : null,
      accountNumber: want.accountNumber !== undefined && want.accountNumber !== oldAcc ? want.accountNumber : null,
      ifsc: want.ifsc !== undefined && want.ifsc !== t(e.ifscCode).toUpperCase() ? want.ifsc : null,
    };
    if (changed.firstName === '') throw new BadRequestException('First name cannot be empty.');
    if (Object.values(changed).every((v) => v === null)) throw new BadRequestException('Nothing has changed.');
    if (changed.accountNumber !== null && changed.accountNumber && !/^\d{6,20}$/.test(changed.accountNumber)) throw new BadRequestException('Account number must be digits only.');
    const created = await this.prisma.bankChangeRequest.create({
      data: {
        companyId, employeeId, requestedById: actorUserId, requestedByName: await this.actorName(actorUserId),
        oldFirstName: e.firstName, oldLastName: e.lastName, oldBankName: e.bankName, oldAccountNumber: e.bankAccountNumber, oldIfsc: e.ifscCode,
        newFirstName: changed.firstName, newLastName: changed.lastName, newBankName: changed.bankName,
        newAccountNumber: changed.accountNumber !== null ? (encryptValue(changed.accountNumber) as string) : null,
        newIfsc: changed.ifsc,
        proofUrl: t(body.proofUrl) || null, note: t(body.note) || null,
      },
    });
    const supers = await this.prisma.user.findMany({ where: { companyId, role: 'SUPERADMIN', status: 'ACTIVE' }, select: { id: true } });
    const who = [e.firstName, e.lastName].filter(Boolean).join(' ');
    for (const s of supers) {
      await this.notifications.createNotification(s.id, 'Bank / name change to verify', `${who} asked to change their ${this.whatChanged(changed)}.`, 'INFO', '/account-controls', companyId).catch(() => undefined);
    }
    return this.present(created);
  }

  private whatChanged(c: any) {
    const parts = [c.firstName !== null || c.lastName !== null ? 'name' : '', c.bankName !== null ? 'bank' : '', c.accountNumber !== null ? 'account number' : '', c.ifsc !== null ? 'IFSC' : ''].filter(Boolean);
    return parts.join(', ') || 'details';
  }

  /** The person's own requests (or HR looking at one person). */
  async forEmployee(companyId: number, actorUserId: number, role: string, employeeId?: number) {
    const self = await this.prisma.employee.findFirst({ where: { userId: actorUserId, companyId }, select: { id: true } });
    const id = employeeId || self?.id;
    if (!id) return [];
    if (id !== self?.id && !HR_ROLES.includes(role)) throw new ForbiddenException('Not allowed');
    const rows = await this.prisma.bankChangeRequest.findMany({ where: { companyId, employeeId: id }, orderBy: { createdAt: 'desc' }, take: 20 });
    return rows.map((r) => this.present(r));
  }

  /** Super Admin: every request, newest first (pending first). */
  async list(companyId: number, role: string, status?: string) {
    if (role !== 'SUPERADMIN') throw new ForbiddenException('Only the Super Admin verifies bank changes.');
    const rows = await this.prisma.bankChangeRequest.findMany({
      where: { companyId, ...(status ? { status } : {}) },
      orderBy: [{ createdAt: 'desc' }],
      take: 300,
    });
    const emps = await this.prisma.employee.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.employeeId))] } }, select: { id: true, firstName: true, lastName: true, employeeCode: true, avatarUrl: true } });
    const by = new Map(emps.map((e) => [e.id, e]));
    return rows
      .sort((a, b) => (a.status === 'PENDING' ? 0 : 1) - (b.status === 'PENDING' ? 0 : 1))
      .map((r) => {
        const e = by.get(r.employeeId);
        return { ...this.present(r), employeeName: e ? [e.firstName, e.lastName].filter(Boolean).join(' ') : null, employeeCode: e?.employeeCode ?? null, avatarUrl: e?.avatarUrl ?? null };
      });
  }

  async approve(companyId: number, role: string, actorUserId: number, id: number) {
    if (role !== 'SUPERADMIN') throw new ForbiddenException('Only the Super Admin verifies bank changes.');
    const r = await this.prisma.bankChangeRequest.findFirst({ where: { id, companyId } });
    if (!r) throw new NotFoundException('Request not found');
    if (r.status !== 'PENDING') throw new BadRequestException('This request has already been decided.');
    const data: any = {};
    if (r.newFirstName !== null) data.firstName = r.newFirstName;
    if (r.newLastName !== null) data.lastName = r.newLastName || null;
    if (r.newBankName !== null) data.bankName = r.newBankName || null;
    if (r.newAccountNumber !== null) data.bankAccountNumber = r.newAccountNumber || null; // already encrypted
    if (r.newIfsc !== null) data.ifscCode = r.newIfsc || null;
    if (r.newAccountNumber !== null || r.newIfsc !== null || r.newBankName !== null) data.bankVerifiedAt = new Date();
    const name = await this.actorName(actorUserId);
    await this.prisma.$transaction([
      this.prisma.employee.update({ where: { id: r.employeeId }, data }),
      this.prisma.bankChangeRequest.update({ where: { id }, data: { status: 'APPROVED', reviewedById: actorUserId, reviewedByName: name, reviewedAt: new Date() } }),
    ]);
    await this.tell(r, 'Bank / name change approved', 'Your requested change has been verified and saved.');
    return { ok: true };
  }

  async reject(companyId: number, role: string, actorUserId: number, id: number, reason: string) {
    if (role !== 'SUPERADMIN') throw new ForbiddenException('Only the Super Admin verifies bank changes.');
    const why = t(reason);
    if (!why) throw new BadRequestException('Give a reason for rejecting.');
    const r = await this.prisma.bankChangeRequest.findFirst({ where: { id, companyId } });
    if (!r) throw new NotFoundException('Request not found');
    if (r.status !== 'PENDING') throw new BadRequestException('This request has already been decided.');
    await this.prisma.bankChangeRequest.update({ where: { id }, data: { status: 'REJECTED', rejectReason: why, reviewedById: actorUserId, reviewedByName: await this.actorName(actorUserId), reviewedAt: new Date() } });
    await this.tell(r, 'Bank / name change rejected', `Reason: ${why}`);
    return { ok: true };
  }

  async cancel(companyId: number, actorUserId: number, role: string, id: number) {
    const r = await this.prisma.bankChangeRequest.findFirst({ where: { id, companyId } });
    if (!r) throw new NotFoundException('Request not found');
    if (r.requestedById !== actorUserId && !HR_ROLES.includes(role)) throw new ForbiddenException('Only the person who asked can cancel it.');
    if (r.status !== 'PENDING') throw new BadRequestException('Only a pending request can be cancelled.');
    await this.prisma.bankChangeRequest.update({ where: { id }, data: { status: 'CANCELLED' } });
    return { ok: true };
  }

  private async tell(r: { employeeId: number; requestedById: number; companyId: number }, title: string, msg: string) {
    const e = await this.prisma.employee.findUnique({ where: { id: r.employeeId }, select: { userId: true } });
    const to = new Set([e?.userId, r.requestedById].filter((x): x is number => !!x));
    for (const u of to) await this.notifications.createNotification(u, title, msg, 'INFO', '/profile', r.companyId).catch(() => undefined);
  }
}
