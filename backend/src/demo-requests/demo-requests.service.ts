import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { MailService } from '../mail/mail.service';

const STATUSES = ['NEW', 'CONTACTED', 'CLOSED'];

/** Who hears about a new request. Comma-separated in DEMO_REQUEST_EMAILS. */
function recipients(): string[] {
  return (process.env.DEMO_REQUEST_EMAILS || 'info@ces-pl.com')
    .split(',').map(s => s.trim()).filter(Boolean);
}

const clip = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

@Injectable()
export class DemoRequestsService {
  constructor(private prisma: PrismaService, private mail: MailService) {}

  async submit(body: any, ip?: string) {
    // Honeypot: real visitors never fill this hidden field.
    if (clip(body?.website, 200)) return { ok: true };

    const data = {
      companyName: clip(body?.companyName, 200),
      contactName: clip(body?.contactName, 120),
      email: clip(body?.email, 200).toLowerCase(),
      phone: clip(body?.phone, 30),
      requirement: clip(body?.requirement, 3000) || null,
      sourcePage: clip(body?.sourcePage, 200) || null,
      ipAddress: ip ? ip.slice(0, 64) : null,
    };
    if (!data.companyName || !data.contactName || !data.email || !data.phone) {
      throw new BadRequestException('Company, name, email and phone are required.');
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(data.email)) throw new BadRequestException('Please enter a valid email.');
    if (data.phone.replace(/\D/g, '').length < 7) throw new BadRequestException('Please enter a valid phone number.');

    const saved = await this.prisma.demoRequest.create({ data });
    // Email in the background: the visitor should not wait on SMTP.
    void this.mail.sendDemoRequestEmail(recipients(), { id: saved.id, ...data });
    return { ok: true };
  }

  list(status?: string) {
    return this.prisma.demoRequest.findMany({
      where: status && STATUSES.includes(status) ? { status } : undefined,
      orderBy: { createdAt: 'desc' },
      take: 500,
    });
  }

  async update(id: number, body: any) {
    const exists = await this.prisma.demoRequest.findUnique({ where: { id } });
    if (!exists) throw new NotFoundException('Demo request not found');
    const data: any = {};
    if (body?.status !== undefined) {
      if (!STATUSES.includes(body.status)) throw new BadRequestException('Unknown status');
      data.status = body.status;
    }
    if (body?.notes !== undefined) data.notes = clip(body.notes, 3000) || null;
    return this.prisma.demoRequest.update({ where: { id }, data });
  }
}
