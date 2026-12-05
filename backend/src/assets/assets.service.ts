import { Injectable, NotFoundException, BadRequestException, ForbiddenException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { MailService } from '../mail/mail.service';

@Injectable()
export class AssetsService {
  constructor(
    private prisma: PrismaService,
    private notificationsService: NotificationsService,
    private mailService: MailService,
  ) {}

  /**
   * Point 9 (26 Nov 2026): email the employee who got an item, admins on CC.
   * Runs in the background; a mail problem never blocks the assignment.
   */
  private notifyAssigned(companyId: number, employeeId: number | null | undefined, byUserId: number | null | undefined,
    details: { itemName: string; inventoryNo?: string; category?: string | null; quantityLabel: string; date: Date; expectedReturn?: Date | null; location?: string | null; notes?: string | null; photoUrl?: string | null;
      /** Several items in one email (27 Nov 2026, point 4). */
      items?: { itemName: string; inventoryNo?: string; quantityLabel: string; expectedReturn?: Date | null; value?: number }[]; totalValue?: number }) {
    if (!employeeId) return;
    void (async () => {
      const [employee, admins, by, company] = await Promise.all([
        this.prisma.employee.findFirst({ where: { id: employeeId, companyId }, select: { firstName: true, lastName: true, user: { select: { email: true } } } }),
        this.prisma.user.findMany({ where: { companyId, role: { in: ['ADMIN', 'SUPERADMIN'] }, status: 'ACTIVE' }, select: { email: true } }),
        byUserId ? this.prisma.user.findFirst({ where: { id: byUserId }, select: { email: true, employee: { select: { firstName: true, lastName: true } } } }) : null,
        this.prisma.company.findFirst({ where: { id: companyId }, select: { name: true } }),
      ]);
      const to = employee?.user?.email;
      if (!to) return;
      const fmt = (d?: Date | null) => (d ? d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' }) : null);
      const money = (n: number) => `₹${Math.round(n).toLocaleString('en-IN')}`;
      const byName = by?.employee ? `${by.employee.firstName} ${by.employee.lastName || ''}`.trim() : by?.email || null;
      await this.mailService.sendAssetAssignedEmail(to, admins.map(a => a.email), {
        companyName: company?.name,
        recipientName: `${employee!.firstName} ${employee!.lastName || ''}`.trim(),
        itemName: details.itemName,
        inventoryNo: details.inventoryNo,
        category: details.category ? details.category.replace(/_/g, ' ').toLowerCase().replace(/\b\w/g, c => c.toUpperCase()) : undefined,
        quantityLabel: details.quantityLabel,
        assignedOn: fmt(details.date)!,
        expectedReturn: fmt(details.expectedReturn),
        location: details.location,
        notes: details.notes,
        photoUrl: details.photoUrl,
        assignedBy: byName,
        items: details.items?.map(i => ({ itemName: i.itemName, inventoryNo: i.inventoryNo, quantityLabel: i.quantityLabel, returnBy: fmt(i.expectedReturn), value: i.value != null ? money(i.value) : null })),
        totalValue: details.totalValue != null ? money(details.totalValue) : null,
      });
    })().catch(() => { /* logged by the mail service */ });
  }

  /** Keeps the new subject/justification split compatible with existing databases. */
  private packRequestText(subject: string, reason: string, details?: { subcategory?: string; neededBy?: string; workLocation?: string; preferredSpecs?: string; budget?: string }): string {
    const allowed = details ? {
      subcategory: details.subcategory,
      neededBy: details.neededBy,
      workLocation: details.workLocation,
      preferredSpecs: details.preferredSpecs,
      budget: details.budget,
    } : {};
    const cleanDetails = Object.fromEntries(Object.entries(allowed).filter(([, value]) => typeof value === 'string' && value.trim()));
    const metadata = Object.keys(cleanDetails).length ? `\n[REQUEST_DETAILS]\n${JSON.stringify(cleanDetails)}` : '';
    return `[SUBJECT] ${subject.trim()}\n[JUSTIFICATION]\n${reason.trim()}${metadata}`;
  }

  private unpackRequestText(reason: string): { subject?: string; reason: string; requestDetails?: { subcategory?: string; neededBy?: string; workLocation?: string; preferredSpecs?: string; budget?: string } } {
    const match = /^\[SUBJECT\]\s*(.*?)\n\[JUSTIFICATION\]\n([\s\S]*)$/.exec(reason || '');
    if (!match) return { reason };
    const marker = '\n[REQUEST_DETAILS]\n';
    const markerIndex = match[2].lastIndexOf(marker);
    if (markerIndex < 0) return { subject: match[1], reason: match[2] };
    try {
      return { subject: match[1], reason: match[2].slice(0, markerIndex), requestDetails: JSON.parse(match[2].slice(markerIndex + marker.length)) };
    } catch { return { subject: match[1], reason: match[2] }; }
  }

  private presentHardwareRequest<T extends { reason: string }>(request: T): T & { subject?: string; requestDetails?: { subcategory?: string; neededBy?: string; workLocation?: string; preferredSpecs?: string; budget?: string } } {
    const content = this.unpackRequestText(request.reason);
    // Older records stored only a long reason. Give them a compact, readable
    // title so the details drawer never uses the entire justification as its heading.
    const legacySubject = content.reason.replace(/\s+/g, ' ').trim().slice(0, 72).replace(/[,:;\-\s]+$/, '');
    return { ...request, reason: content.reason, subject: content.subject || legacySubject || undefined, requestDetails: content.requestDetails };
  }

  // ==========================================
  // 1. ASSET INVENTORY
  // ==========================================
  async getAllAssets(companyId: number) {
    const assets = await this.prisma.asset.findMany({
      where: { companyId },
      include: {
        assignments: {
          where: { status: 'ACTIVE' },
          include: {
            employee: {
              select: {
                id: true,
                firstName: true,
                lastName: true,
                department: { select: { name: true } }
              }
            }
          }
        }
      },
      orderBy: { createdAt: 'desc' }
    });

    return assets.map(a => ({
      ...a,
      images: a.images ? (typeof a.images === 'string' && a.images.startsWith('[') ? JSON.parse(a.images) : [a.images]) : [],
      tags: a.tags ? (a.tags.startsWith('[') ? JSON.parse(a.tags) : [a.tags]) : []
    }));
  }

  private readonly standardCategories = ['LAPTOP', 'DESKTOP', 'MONITOR', 'PERIPHERAL', 'SOFTWARE', 'MOBILE'];

  async getCategories(companyId: number) {
    const distinctRows = await this.prisma.asset.findMany({
      where: { companyId },
      select: { category: true },
      distinct: ['category']
    });
    const custom = distinctRows
      .map(r => r.category)
      .filter(c => c && !this.standardCategories.includes(c));

    return [...this.standardCategories, ...custom];
  }

  async createAsset(companyId: number, data: any) {
    let assetTag = data.assetTag ? String(data.assetTag).trim() : '';
    if (!assetTag) {
      const count = await this.prisma.asset.count({ where: { companyId } });
      const year = new Date().getFullYear();
      assetTag = `AST-${year}-${(count + 1).toString().padStart(3, '0')}`;
    }

    const existing = await this.prisma.asset.findFirst({
      where: { companyId, assetTag: { equals: assetTag, mode: 'insensitive' } }
    });
    if (existing) {
      throw new BadRequestException('Asset tag must be unique');
    }

    const imagesStr = Array.isArray(data.images) ? JSON.stringify(data.images) : (data.images || null);
    const tagsStr = Array.isArray(data.tags) ? JSON.stringify(data.tags) : (data.tags || null);

    const asset = await this.prisma.asset.create({
      data: {
        companyId,
        assetTag,
        name: data.name,
        category: data.category || 'LAPTOP',
        quantity: data.quantity ? parseInt(data.quantity, 10) : 1,
        brand: data.brand,
        model: data.model,
        serialNumber: data.serialNumber,
        purchaseDate: data.purchaseDate ? new Date(data.purchaseDate) : null,
        cost: data.cost ? parseFloat(data.cost) : null,
        warrantyExpiry: data.warrantyExpiry ? new Date(data.warrantyExpiry) : null,
        images: imagesStr,
        location: data.location || null,
        notes: data.notes || null,
        tags: tagsStr,
        status: data.status || 'AVAILABLE',
        ram: data.ram,
        storage: data.storage,
        processor: data.processor
      }
    });

    return {
      ...asset,
      images: asset.images ? (asset.images.startsWith('[') ? JSON.parse(asset.images) : [asset.images]) : [],
      tags: asset.tags ? (asset.tags.startsWith('[') ? JSON.parse(asset.tags) : [asset.tags]) : []
    };
  }

  async updateAsset(companyId: number, id: number, data: any) {
    const asset = await this.prisma.asset.findFirst({ where: { id, companyId } });
    if (!asset) throw new NotFoundException('Asset not found');

    let assetTag = data.assetTag !== undefined && data.assetTag !== null && data.assetTag !== ''
      ? String(data.assetTag).trim()
      : asset.assetTag;

    if (assetTag !== asset.assetTag) {
      const existing = await this.prisma.asset.findFirst({
        where: { companyId, assetTag: { equals: assetTag, mode: 'insensitive' }, NOT: { id } }
      });
      if (existing) {
        throw new BadRequestException('Asset tag must be unique');
      }
    }

    const imagesStr = Array.isArray(data.images) ? JSON.stringify(data.images) : (data.images !== undefined ? data.images : undefined);
    const tagsStr = Array.isArray(data.tags) ? JSON.stringify(data.tags) : (data.tags !== undefined ? data.tags : undefined);

    const updated = await this.prisma.asset.update({
      where: { id },
      data: {
        assetTag,
        name: data.name,
        category: data.category,
        quantity: data.quantity !== undefined && data.quantity !== null && data.quantity !== '' ? parseInt(data.quantity, 10) : undefined,
        brand: data.brand,
        model: data.model,
        serialNumber: data.serialNumber,
        purchaseDate: data.purchaseDate ? new Date(data.purchaseDate) : undefined,
        cost: data.cost ? parseFloat(data.cost) : undefined,
        warrantyExpiry: data.warrantyExpiry ? new Date(data.warrantyExpiry) : undefined,
        images: imagesStr,
        location: data.location !== undefined ? data.location : undefined,
        notes: data.notes !== undefined ? data.notes : undefined,
        tags: tagsStr,
        status: data.status,
        ram: data.ram,
        storage: data.storage,
        processor: data.processor
      }
    });

    return {
      ...updated,
      images: updated.images ? (updated.images.startsWith('[') ? JSON.parse(updated.images) : [updated.images]) : [],
      tags: updated.tags ? (updated.tags.startsWith('[') ? JSON.parse(updated.tags) : [updated.tags]) : []
    };
  }

  async deleteAsset(companyId: number, id: number) {
    const asset = await this.prisma.asset.findFirst({ where: { id, companyId } });
    if (!asset) throw new NotFoundException('Asset not found');

    const activeAssignments = await this.prisma.assetAssignment.findMany({
      where: { assetId: id, companyId, status: 'ACTIVE' }
    });
    if (activeAssignments.length > 0) {
      throw new BadRequestException('Deletion blocked due to active assignment. Must archive or return first.');
    }

    return this.prisma.asset.delete({ where: { id } });
  }

  // ==========================================
  // 2. ASSET ASSIGNMENTS
  // ==========================================
  async getAssignments(companyId: number) {
    return this.prisma.assetAssignment.findMany({
      where: { companyId },
      include: {
        asset: true,
        employee: {
          include: {
            department: true,
            designation: true
          }
        }
      },
      orderBy: { createdAt: 'desc' }
    });
  }

  async assignAsset(companyId: number, data: { assetId: number; employeeId: number; assignedDate?: string; conditionOnAssign?: string; notes?: string; assetImageUrl?: string }, byUserId?: number) {
    const asset = await this.prisma.asset.findFirst({ where: { id: data.assetId, companyId } });
    if (!asset) throw new NotFoundException('Asset not found');

    const employee = await this.prisma.employee.findFirst({ where: { id: data.employeeId, companyId } });
    if (!employee) throw new NotFoundException('Employee not found');

    // Create Assignment
    const assignment = await this.prisma.assetAssignment.create({
      data: {
        companyId,
        assetId: data.assetId,
        employeeId: data.employeeId,
        assignedDate: data.assignedDate ? new Date(data.assignedDate) : new Date(),
        conditionOnAssign: data.conditionOnAssign || 'GOOD',
        notes: data.notes,
        status: 'ACTIVE'
      }
    });

    // Update asset status and retain an assignment photo in its top-level gallery.
    let currentImages: string[] = [];
    try { currentImages = asset.images ? JSON.parse(asset.images) : []; } catch { currentImages = []; }
    const imageUrl = data.assetImageUrl?.trim();
    if (imageUrl && !currentImages.includes(imageUrl)) currentImages.push(imageUrl);
    await this.prisma.asset.update({
      where: { id: data.assetId },
      data: { status: 'ASSIGNED', ...(imageUrl ? { images: JSON.stringify(currentImages) } : {}) }
    });

    this.notifyAssigned(companyId, data.employeeId, byUserId, {
      itemName: asset.name, inventoryNo: asset.assetTag || undefined, category: asset.category,
      quantityLabel: '1 device', date: assignment.assignedDate, expectedReturn: null,
      notes: data.notes || null, photoUrl: imageUrl || null,
    });
    return assignment;
  }

  async returnAsset(companyId: number, id: number, data: { returnDate?: string; conditionOnReturn?: string; assetNextStatus?: string; notes?: string }) {
    const assignment = await this.prisma.assetAssignment.findFirst({ where: { id, companyId } });
    if (!assignment) throw new NotFoundException('Assignment record not found');
    if (assignment.status !== 'ACTIVE') throw new BadRequestException('This assignment has already been returned');

    const nextStatus = data.assetNextStatus || (data.conditionOnReturn === 'NEEDS_REPAIR' ? 'IN_REPAIR' : 'AVAILABLE');

    // The assignment record and the device availability must always change together.
    const updatedAssignment = await this.prisma.$transaction(async (tx) => {
      const returned = await tx.assetAssignment.update({
        where: { id },
        data: {
          status: 'RETURNED',
          returnDate: data.returnDate ? new Date(data.returnDate) : new Date(),
          conditionOnReturn: data.conditionOnReturn || 'GOOD',
          notes: data.notes ? `${assignment.notes || ''}\n[Return Notes]: ${data.notes}` : assignment.notes
        }
      });
      await tx.asset.update({
        where: { id: assignment.assetId },
        data: { status: nextStatus }
      });
      return returned;
    });

    return updatedAssignment;
  }

  async updateAssignment(companyId: number, id: number, data: { employeeId?: number; assignedDate?: string; conditionOnAssign?: string; notes?: string }) {
    const assignment = await this.prisma.assetAssignment.findFirst({ where: { id, companyId } });
    if (!assignment) throw new NotFoundException('Assignment record not found');
    if (assignment.status !== 'ACTIVE') throw new BadRequestException('Only active assignments can be edited');

    if (data.employeeId && data.employeeId !== assignment.employeeId) {
      const employee = await this.prisma.employee.findFirst({ where: { id: data.employeeId, companyId } });
      if (!employee) throw new NotFoundException('Employee not found');
    }

    return this.prisma.assetAssignment.update({
      where: { id },
      data: {
        ...(data.employeeId ? { employeeId: data.employeeId } : {}),
        ...(data.assignedDate ? { assignedDate: new Date(data.assignedDate) } : {}),
        ...(data.conditionOnAssign ? { conditionOnAssign: data.conditionOnAssign } : {}),
        ...(data.notes !== undefined ? { notes: data.notes } : {})
      }
    });
  }

  async deleteAssignment(companyId: number, id: number) {
    const assignment = await this.prisma.assetAssignment.findFirst({ where: { id, companyId } });
    if (!assignment) throw new NotFoundException('Assignment record not found');

    await this.prisma.$transaction(async (tx) => {
      await tx.assetAssignment.delete({ where: { id } });
      // Deleting an active record releases the serialised asset back to stock.
      if (assignment.status === 'ACTIVE') {
        await tx.asset.update({ where: { id: assignment.assetId }, data: { status: 'AVAILABLE' } });
      }
    });

    return { message: 'Assignment deleted successfully' };
  }

  // ==========================================
  // 3. HARDWARE REQUESTS
  // ==========================================
  async getHardwareRequests(companyId: number, userId?: number, userRole?: string) {
    const isPrivileged = userRole === 'SUPERADMIN' || userRole === 'ADMIN' || userRole === 'HR';

    let whereClause: any = { companyId };
    if (!isPrivileged && userId) {
      const employee = await this.prisma.employee.findFirst({ where: { userId, companyId } });
      if (employee) {
        whereClause.employeeId = employee.id;
      }
    }

    const requests = await this.prisma.hardwareRequest.findMany({
      where: whereClause,
      include: {
        employee: {
          include: {
            department: true,
            designation: true
          }
        },
        fulfilledAsset: true,
        approvedBy: {
          include: {
            employee: {
              select: { firstName: true, lastName: true }
            }
          }
        }
      },
      orderBy: { createdAt: 'desc' }
    });
    return requests.map(request => this.presentHardwareRequest(request));
  }

  async createHardwareRequest(companyId: number, userId: number, data: { requestType: string; category: string; subcategory?: string; urgency: string; subject: string; reason: string; neededBy?: string; workLocation?: string; preferredSpecs?: string; budget?: string; images?: string[] }) {
    const employee = await this.prisma.employee.findFirst({ where: { userId, companyId } });
    if (!employee) throw new NotFoundException('Employee profile not found');

    const imagesStr = data.images && data.images.length > 0 ? (Array.isArray(data.images) ? JSON.stringify(data.images) : data.images) : null;

    const created = await this.prisma.hardwareRequest.create({
      data: {
        companyId,
        employeeId: employee.id,
        requestType: data.requestType || 'NEW_DEVICE',
        category: data.category || 'LAPTOP',
        urgency: data.urgency || 'MEDIUM',
        reason: this.packRequestText(data.subject, data.reason, data),
        images: imagesStr,
        status: 'PENDING'
      }
    });

    const name = `${employee.firstName ?? ''} ${employee.lastName ?? ''}`.trim() || 'An employee';
    const urgent = (data.urgency || '').toUpperCase() === 'HIGH';
    await this.notificationsService
      .notifyApprovers({
        companyId,
        roles: ['SUPERADMIN', 'ADMIN', 'HR'],
        excludeUserId: userId,
        title: urgent ? 'Urgent Hardware Request' : 'New Hardware Request',
        message: `${name} requested ${(data.category || 'hardware').toLowerCase()}: ${data.subject}`,
        type: 'ACTION_REQUIRED',
        linkUrl: '/assets/requests',
      })
      .catch(() => { /* the request is saved; the alert is best-effort */ });

    return this.presentHardwareRequest(created);
  }

  async updateHardwareRequest(companyId: number, id: number, userId: number, userRole: string, data: { requestType?: string; category?: string; subcategory?: string; urgency?: string; subject?: string; reason?: string; neededBy?: string; workLocation?: string; preferredSpecs?: string; budget?: string; images?: string[] }) {
    const request = await this.prisma.hardwareRequest.findFirst({
      where: { id, companyId },
      include: { employee: true }
    });
    if (!request) throw new NotFoundException('Hardware request not found');

    const isSuperAdmin = userRole === 'SUPERADMIN';
    if (!isSuperAdmin && request.employee.userId !== userId) {
      throw new ForbiddenException('You can only edit your own hardware request');
    }

    if (!isSuperAdmin && request.status !== 'PENDING') {
      throw new BadRequestException('Only pending requests can be edited');
    }

    const imagesStr = data.images && data.images.length > 0 ? (Array.isArray(data.images) ? JSON.stringify(data.images) : data.images) : null;
    const currentContent = this.unpackRequestText(request.reason);

    const updated = await this.prisma.hardwareRequest.update({
      where: { id },
      data: {
        requestType: data.requestType || request.requestType,
        category: data.category || request.category,
        urgency: data.urgency || request.urgency,
        reason: this.packRequestText(data.subject?.trim() || currentContent.subject || '', data.reason?.trim() || currentContent.reason, {
          subcategory: data.subcategory !== undefined ? data.subcategory : currentContent.requestDetails?.subcategory,
          neededBy: data.neededBy ?? currentContent.requestDetails?.neededBy,
          workLocation: data.workLocation ?? currentContent.requestDetails?.workLocation,
          preferredSpecs: data.preferredSpecs ?? currentContent.requestDetails?.preferredSpecs,
          budget: data.budget ?? currentContent.requestDetails?.budget,
        }),
        images: imagesStr
      }
    });
    return this.presentHardwareRequest(updated);
  }

  async cancelHardwareRequest(companyId: number, id: number, userId: number, userRole?: string, canDelete = false) {
    const request = await this.prisma.hardwareRequest.findFirst({
      where: { id, companyId },
      include: { employee: true }
    });
    if (!request) throw new NotFoundException('Hardware request not found');

    const canManageRequests = userRole === 'SUPERADMIN' || canDelete;
    if (!canManageRequests && request.employee.userId !== userId) {
      throw new ForbiddenException('You can only cancel your own hardware request');
    }

    if (!canManageRequests && request.status !== 'PENDING') {
      throw new BadRequestException('Only pending requests can be cancelled');
    }

    return this.prisma.hardwareRequest.delete({ where: { id } });
  }

  async updateHardwareRequestStatus(companyId: number, id: number, userId: number, userRole: string, data: { status: string; rejectionReason?: string; fulfilledAssetId?: number }) {
    const request = await this.prisma.hardwareRequest.findFirst({ 
      where: { id, companyId },
      include: { employee: true }
    });
    if (!request) throw new NotFoundException('Hardware request not found');

    // Deciding requests is for the people who see everyone's (see
    // getHardwareRequests). It used to be open to any employee.
    if (!['SUPERADMIN', 'ADMIN', 'HR'].includes(userRole)) {
      throw new ForbiddenException('Only HR and administrators can decide hardware requests');
    }
    if (request.employee.userId === userId && userRole !== 'SUPERADMIN') {
      throw new ForbiddenException('You cannot approve or reject your own hardware request');
    }

    if (data.status === 'REJECTED' && data.rejectionReason && data.rejectionReason.length > 100) {
      throw new BadRequestException('Rejection reason cannot exceed 100 characters');
    }

    const updated = await this.prisma.hardwareRequest.update({
      where: { id },
      data: {
        status: data.status,
        rejectionReason: data.rejectionReason,
        fulfilledAssetId: data.fulfilledAssetId || null,
        approvedById: userId
      }
    });

    // If FULFILLED and asset selected, automatically assign asset to requesting employee
    if (data.status === 'FULFILLED' && data.fulfilledAssetId) {
      await this.assignAsset(companyId, {
        assetId: data.fulfilledAssetId,
        employeeId: request.employeeId,
        conditionOnAssign: 'GOOD',
        notes: `Fulfilled via Hardware Request #${request.id}`
      });
    }

    // Tell the requester what happened — the request list is the only other
    // place this shows up, and nobody refreshes it on the off chance.
    if (request.employee.userId && request.employee.userId !== userId) {
      const item = `${request.category || 'hardware'} request`.toLowerCase();
      const copy: Record<string, { title: string; body: string; type: string }> = {
        APPROVED:  { title: 'Hardware Request Approved',  body: `Your ${item} has been approved.`, type: 'SUCCESS' },
        REJECTED:  { title: 'Hardware Request Rejected',  body: `Your ${item} was rejected.`,      type: 'WARNING' },
        FULFILLED: { title: 'Hardware Request Fulfilled', body: `Your ${item} has been fulfilled and the asset assigned to you.`, type: 'SUCCESS' },
      };
      const entry = copy[data.status];
      if (entry) {
        const body = data.rejectionReason ? `${entry.body} Reason: ${data.rejectionReason}` : entry.body;
        await this.notificationsService
          .createNotification(request.employee.userId, entry.title, body, entry.type, '/assets/requests', companyId)
          .catch(() => { /* the decision is recorded; the alert is best-effort */ });
      }
    }

    return updated;
  }

  // ==========================================
  // 4. PRODUCT/BATCH INVENTORY (transaction-based)
  // ==========================================

  private parseDate(value: any): Date | null {
    if (!value) return null;
    const d = new Date(value);
    return isNaN(d.getTime()) ? null : d;
  }

  private toInt(value: any, fallback = 0): number {
    const n = parseInt(value, 10);
    return isNaN(n) ? fallback : n;
  }

  private toFloat(value: any, fallback = 0): number {
    const n = parseFloat(value);
    return isNaN(n) ? fallback : n;
  }

  private computeMetrics(item: { quantity: number }, txns: { type: string; quantity: number }[]) {
    let grossAssigned = 0, returned = 0, consumed = 0, expired = 0;
    for (const t of txns) {
      switch (t.type) {
        case 'ASSIGNMENT': grossAssigned += t.quantity; break;
        case 'RETURN': returned += t.quantity; break;
        case 'CONSUMPTION': consumed += t.quantity; break;
        case 'EXPIRED': expired += t.quantity; break;
      }
    }
    const netAssigned = Math.max(0, grossAssigned - returned);
    const available = Math.max(0, item.quantity - netAssigned - consumed - expired);
    return { grossAssigned, netAssigned, returned, consumed, expired, available };
  }

  private deriveStatus(item: { status: string; expiryDate?: Date | null; itemType: string; quantity: number }, m: ReturnType<AssetsService['computeMetrics']>) {
    if (item.status === 'IN_REPAIR') return 'Under Repair';
    if (item.status === 'RETIRED') return 'Retired';

    if (item.itemType === 'CONSUMABLE' && item.expiryDate) {
      const today = new Date(); today.setHours(0, 0, 0, 0);
      if (new Date(item.expiryDate) < today && m.available > 0) return 'Expired';
    }
    if (m.available <= 0) return m.netAssigned > 0 ? 'Fully Assigned' : 'Out of Stock';
    if (m.netAssigned > 0) return 'Partially Assigned';
    return 'In Stock';
  }

  private customLowStockThreshold(notes?: string | null): number | null {
    const match = String(notes || '').match(/\[\[inventory-purchase:(.*?)\]\]\s*$/s);
    if (!match) return null;
    try {
      const n = Number(JSON.parse(match[1])?.lowStockAt);
      return Number.isFinite(n) && n > 0 ? Math.floor(n) : null;
    } catch { return null; }
  }

  /** #14 (23 Nov 2026): optional monthly usage limit saved in the item's purchase note. */
  private monthlyUsageLimit(notes?: string | null): number | null {
    const match = String(notes || '').match(/\[\[inventory-purchase:(.*?)\]\]\s*$/s);
    if (!match) return null;
    try {
      const n = Number(JSON.parse(match[1])?.monthlyLimit);
      return Number.isFinite(n) && n > 0 ? Math.floor(n) : null;
    } catch { return null; }
  }

  private decorateItem(item: any, txns: { type: string; quantity: number; date?: Date }[]) {
    const metrics = this.computeMetrics(item, txns);
    // Issued this calendar month = assigned + consumed (returns don't undo usage).
    const monthStart = new Date(); monthStart.setDate(1); monthStart.setHours(0, 0, 0, 0);
    const monthIssued = txns
      .filter(t => (t.type === 'ASSIGNMENT' || t.type === 'CONSUMPTION') && t.date && new Date(t.date) >= monthStart)
      .reduce((sum, t) => sum + (t.quantity || 0), 0);
    const monthlyLimit = this.monthlyUsageLimit(item.notes);
    // #15 (23 Nov 2026): a per-item "low stock alert" threshold (saved in the
    // purchase note by the item form) wins over the default 20% rule.
    const customLow = this.customLowStockThreshold(item.notes);
    const lowStockThreshold = customLow ?? Math.max(1, Math.ceil(item.quantity * 0.2));
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const in30Days = new Date(today); in30Days.setDate(in30Days.getDate() + 30);

    return {
      ...item,
      ...metrics,
      totalValue: (item.quantity || 0) * (item.unitCost || 0),
      statusLabel: this.deriveStatus(item, metrics),
      lowStock: item.status === 'ACTIVE' && metrics.available > 0 && metrics.available <= lowStockThreshold,
      lowStockThreshold,
      customLowStock: customLow != null,
      monthIssued,
      monthlyLimit,
      overMonthlyLimit: monthlyLimit != null && monthIssued > monthlyLimit,
      expiringSoon:
        item.itemType === 'CONSUMABLE' &&
        !!item.expiryDate &&
        new Date(item.expiryDate) >= today &&
        new Date(item.expiryDate) <= in30Days
    };
  }

  async getInventoryItems(companyId: number) {
    const [items, txns] = await Promise.all([
      this.prisma.inventoryItem.findMany({
        where: { companyId },
        orderBy: { createdAt: 'desc' }
      }),
      this.prisma.inventoryTransaction.findMany({
        where: { companyId, type: { in: ['ASSIGNMENT', 'RETURN', 'CONSUMPTION', 'EXPIRED'] } },
        select: { itemId: true, type: true, quantity: true, date: true }
      })
    ]);

    // #2 (23 Nov 2026): Serial Number is typed by hand and optional — no longer
    // auto-filled here. Items get a read-only Inventory ID (INV-0001) instead.

    const byItem = new Map<number, { type: string; quantity: number; date?: Date }[]>();
    for (const t of txns) {
      if (!byItem.has(t.itemId)) byItem.set(t.itemId, []);
      byItem.get(t.itemId)!.push(t);
    }

    return items.map(item => this.decorateItem(item, byItem.get(item.id) || []));
  }

  private inventorySerial(item: { id: number; purchaseDate?: Date | null; createdAt?: Date | null }): string {
    const date = item.purchaseDate || item.createdAt || new Date();
    const stamp = date.toISOString().slice(0, 10).replace(/-/g, '');
    return `INV-${stamp}-${String(item.id).padStart(2, '0')}`;
  }

  async createInventoryItem(companyId: number, userId: number, data: any) {
    // Item Name is optional (24 Nov 2026): fall back to Sub Category, else Category.
    if (!data.name || !String(data.name).trim()) {
      const fallback = String(data.subcategory || data.category || '').trim();
      if (!fallback) throw new BadRequestException('Enter an item name or choose a category');
      data = { ...data, name: fallback };
    }

    const quantity = this.toInt(data.quantity, 0);
    if (quantity < 0) throw new BadRequestException('Quantity cannot be negative');

    const unitCost = this.toFloat(data.unitCost, 0);
    if (unitCost < 0) throw new BadRequestException('Unit cost cannot be negative');

    const purchaseDate = this.parseDate(data.purchaseDate);
    const expiryDate = this.parseDate(data.expiryDate);
    const warrantyExpiry = this.parseDate(data.warrantyExpiry);

    const item = await this.prisma.inventoryItem.create({
      data: {
        companyId,
        name: String(data.name).trim(),
        brand: data.brand || null,
        category: data.category || 'OTHER',
        itemType: data.itemType === 'ASSET' ? 'ASSET' : 'CONSUMABLE',
        unit: data.unit || 'units',
        quantity,
        unitCost,
        purchaseDate,
        supplier: data.supplier || null,
        imageUrls: this.cleanImages(data.imageUrls),
        batchNumber: data.batchNumber || null,
        expiryDate,
        location: data.location || null,
        model: data.model || null,
        serialNumber: data.serialNumber || null,
        warrantyExpiry,
        notes: data.notes || null,
        status: 'ACTIVE'
      }
    });

    await this.prisma.inventoryTransaction.create({
      data: {
        companyId,
        itemId: item.id,
        type: 'PURCHASE',
        quantity,
        date: purchaseDate || new Date(),
        assigneeText: data.supplier ? `Vendor: ${data.supplier}` : null,
        purpose: 'Initial Purchase',
        createdById: userId
      }
    });

    // #2: no auto Serial Number on create — left blank unless typed.
    return item;
  }

  async updateInventoryItem(companyId: number, id: number, data: any) {
    const item = await this.prisma.inventoryItem.findFirst({ where: { id, companyId } });
    if (!item) throw new NotFoundException('Inventory item not found');

    // Quantity is intentionally not editable here - stock changes must go through transactions
    return this.prisma.inventoryItem.update({
      where: { id },
      data: {
        name: data.name !== undefined && String(data.name).trim() ? String(data.name).trim() : undefined,
        brand: data.brand !== undefined ? (data.brand || null) : undefined,
        category: data.category !== undefined ? data.category : undefined,
        itemType: data.itemType !== undefined ? (data.itemType === 'ASSET' ? 'ASSET' : 'CONSUMABLE') : undefined,
        unit: data.unit !== undefined ? (data.unit || 'units') : undefined,
        unitCost: data.unitCost !== undefined ? this.toFloat(data.unitCost, item.unitCost) : undefined,
        purchaseDate: data.purchaseDate !== undefined ? this.parseDate(data.purchaseDate) : undefined,
        supplier: data.supplier !== undefined ? (data.supplier || null) : undefined,
        batchNumber: data.batchNumber !== undefined ? (data.batchNumber || null) : undefined,
        expiryDate: data.expiryDate !== undefined ? this.parseDate(data.expiryDate) : undefined,
        location: data.location !== undefined ? (data.location || null) : undefined,
        model: data.model !== undefined ? (data.model || null) : undefined,
        serialNumber: data.serialNumber !== undefined ? (data.serialNumber || null) : undefined,
        warrantyExpiry: data.warrantyExpiry !== undefined ? this.parseDate(data.warrantyExpiry) : undefined,
        notes: data.notes !== undefined ? (data.notes || null) : undefined,
        imageUrls: data.imageUrls !== undefined ? this.cleanImages(data.imageUrls) : undefined
      }
    });
  }

  async addInventoryPurchase(companyId: number, userId: number, id: number, data: any) {
    const quantity = this.toInt(data.quantity, 0);
    if (quantity < 1) throw new BadRequestException('Enter at least one unit to add');
    return this.prisma.$transaction(async tx => {
      const item = await tx.inventoryItem.findFirst({ where: { id, companyId } });
      if (!item) throw new NotFoundException('Inventory item not found');
      // A restock may be at a different price (24 Nov 2026). Each purchase keeps
      // its own rate (reason "unitCost:<rate>"); the item shows the latest rate.
      const price = this.toFloat(data.unitCost, item.unitCost);
      if (price < 0) throw new BadRequestException('Cost per item cannot be negative');
      // Numbered items: the new numbers come with the stock, one per unit.
      const pj = this.purchaseJson(item.notes);
      // Each new unit: "55901" or { no: "55901", serial: "0008…" } (25 Nov 2026).
      const newUnits: { no: string; serial?: string }[] = Array.isArray(data.unitNumbers)
        ? data.unitNumbers.map((x: any) => (typeof x === 'object' && x ? { no: String(x.no ?? '').trim(), serial: String(x.serial ?? '').trim() || undefined } : { no: String(x).trim() })).filter((u: any) => u.no)
        : [];
      const newNos = newUnits.map((u) => u.no);
      let notes: string | undefined;
      if (pj?.units?.length || newNos.length) {
        if (newNos.length !== quantity) throw new BadRequestException(`Enter ${quantity} version(s), one per unit`);
        const have = new Set((pj?.units || []).map((u: any) => u.no));
        const dup = newNos.find((n, i) => have.has(n) || newNos.indexOf(n) !== i);
        if (dup) throw new BadRequestException(`${dup} is already on this item`);
        notes = this.withPurchaseJson(item.notes, { ...(pj || {}), units: [...(pj?.units || []), ...newUnits] });
      }
      await tx.inventoryItem.update({ where: { id }, data: { quantity: { increment: quantity }, unitCost: price, ...(notes ? { notes } : {}) } });
      return tx.inventoryTransaction.create({ data: { companyId, itemId: id, type: 'PURCHASE', quantity, date: this.parseDate(data.purchaseDate) || new Date(), assigneeText: data.supplier ? `Vendor: ${data.supplier}` : null, purpose: data.notes || 'Stock replenishment', reason: `unitCost:${price}`, createdById: userId } });
    });
  }

  async getInventoryPurchases(companyId: number) {
    return this.prisma.inventoryTransaction.findMany({ where: { companyId, type: 'PURCHASE' }, orderBy: [{ date: 'desc' }, { id: 'desc' }], include: { item: { select: { id: true, name: true, unit: true, category: true, brand: true, supplier: true, imageUrls: true } }, createdBy: { select: { email: true } } } });
  }

  async setInventoryItemStatus(companyId: number, id: number, status: string) {
    const item = await this.prisma.inventoryItem.findFirst({ where: { id, companyId } });
    if (!item) throw new NotFoundException('Inventory item not found');
    if (!['ACTIVE', 'IN_REPAIR', 'RETIRED'].includes(status)) throw new BadRequestException('Invalid status');
    return this.prisma.inventoryItem.update({ where: { id }, data: { status } });
  }

  async deleteInventoryItem(companyId: number, id: number) {
    const item = await this.prisma.inventoryItem.findFirst({ where: { id, companyId } });
    if (!item) throw new NotFoundException('Inventory item not found');

    const txns = await this.prisma.inventoryTransaction.findMany({
      where: { itemId: id, type: { in: ['ASSIGNMENT', 'RETURN', 'CONSUMPTION', 'EXPIRED'] } },
      select: { type: true, quantity: true }
    });
    const m = this.computeMetrics(item, txns);
    if (m.netAssigned > 0) {
      throw new BadRequestException(`Cannot delete "${item.name}": ${m.netAssigned} unit(s) are still assigned. Record returns first.`);
    }

    return this.prisma.inventoryItem.delete({ where: { id } });
  }

  async getInventoryTransactions(companyId: number, itemId: number) {
    const item = await this.prisma.inventoryItem.findFirst({ where: { id: itemId, companyId } });
    if (!item) throw new NotFoundException('Inventory item not found');

    return this.prisma.inventoryTransaction.findMany({
      where: { itemId, companyId },
      orderBy: [{ date: 'desc' }, { id: 'desc' }],
      include: {
        employee: { select: { id: true, firstName: true, lastName: true, avatarUrl: true, employeeCode: true, designation: { select: { name: true } } } },
        createdBy: { select: { id: true, email: true, role: true } },
        linkedReturns: { select: { id: true, quantity: true } }
      }
    });
  }

  /**
   * 1 Dec 2026: everything given to one employee — tracked devices and
   * inventory items — for the Assets tab on their profile.
   */
  async getEmployeeAssets(companyId: number, employeeId: number) {
    const [devices, txns] = await Promise.all([
      this.prisma.assetAssignment.findMany({
        where: { companyId, employeeId }, orderBy: { assignedDate: 'desc' },
        include: { asset: { select: { id: true, assetTag: true, name: true, category: true, brand: true, model: true, serialNumber: true, cost: true, images: true, ram: true, storage: true, processor: true, warrantyExpiry: true } } },
      }),
      this.prisma.inventoryTransaction.findMany({
        where: { companyId, employeeId, type: 'ASSIGNMENT' }, orderBy: [{ date: 'desc' }, { id: 'desc' }],
        include: { item: { select: { id: true, name: true, category: true, unit: true, unitCost: true, imageUrls: true } }, linkedReturns: { select: { quantity: true, date: true } } },
      }),
    ]);
    const firstImage = (v: any) => { try { const a = Array.isArray(v) ? v : JSON.parse(v || '[]'); return a[0] || null; } catch { return null; } };
    const items = txns.map((t) => {
      const lines = String(t.purpose || '').split('\n').map((l) => l.trim()).filter(Boolean);
      const location = lines.find((l) => l.startsWith('Assignment location: '))?.replace('Assignment location: ', '') || null;
      const version = AssetsService.unitOf(t.purpose);
      const notes = lines.filter((l) => !l.startsWith('Assignment location: ') && !l.startsWith('Card no: ') && !l.startsWith('Client contact: ')).join(' · ') || null;
      const returned = t.linkedReturns.reduce((s, r) => s + r.quantity, 0);
      const held = Math.max(0, t.quantity - returned);
      const rate = Number(t.item?.unitCost) || 0;
      const overdue = held > 0 && !!t.expectedReturnDate && t.expectedReturnDate.getTime() < new Date(new Date().toDateString()).getTime();
      return {
        id: t.id, kind: 'ITEM', name: t.item?.name || 'Item', code: `INV-${String(t.itemId).padStart(4, '0')}`, category: t.item?.category || null,
        image: t.item?.imageUrls?.[0] || null, version, quantity: t.quantity, unit: t.item?.unit || 'pcs', held, returned,
        assignedDate: t.date, returnBy: t.expectedReturnDate, lastReturnedAt: t.linkedReturns.length ? t.linkedReturns[t.linkedReturns.length - 1].date : null,
        location, notes, photo: t.reason && /^https?:/i.test(t.reason) ? t.reason : null, rate, valueHeld: Math.round(held * rate * 100) / 100,
        status: held <= 0 ? 'Returned' : overdue ? 'Overdue' : returned > 0 ? 'Part returned' : 'With them',
      };
    });
    const devicesOut = devices.map((d) => ({
      id: d.id, kind: 'DEVICE', name: d.asset?.name || 'Device', code: d.asset?.assetTag || '', category: d.asset?.category || null,
      image: firstImage(d.asset?.images), brand: [d.asset?.brand, d.asset?.model].filter(Boolean).join(' ') || null, serial: d.asset?.serialNumber || null,
      specs: [d.asset?.processor, d.asset?.ram, d.asset?.storage].filter(Boolean).join(' · ') || null, warrantyExpiry: d.asset?.warrantyExpiry || null,
      assignedDate: d.assignedDate, returnDate: d.returnDate, condition: d.conditionOnAssign, conditionOnReturn: d.conditionOnReturn, notes: d.notes,
      value: Number(d.asset?.cost) || 0, status: d.status === 'ACTIVE' ? 'With them' : 'Returned',
    }));
    const heldItems = items.filter((i) => i.held > 0), heldDevices = devicesOut.filter((d) => d.status === 'With them');
    return {
      devices: devicesOut, items,
      totals: {
        devicesHeld: heldDevices.length, itemsHeld: heldItems.reduce((s, i) => s + i.held, 0),
        valueHeld: Math.round((heldItems.reduce((s, i) => s + i.valueHeld, 0) + heldDevices.reduce((s, d) => s + d.value, 0)) * 100) / 100,
        overdue: items.filter((i) => i.status === 'Overdue').length,
      },
    };
  }

  async getInventoryAssignments(companyId: number) {
    return this.prisma.inventoryTransaction.findMany({
      where: { companyId, type: 'ASSIGNMENT' },
      orderBy: [{ date: 'desc' }, { id: 'desc' }],
      include: {
        item: { select: { id: true, name: true, category: true, unit: true, itemType: true, batchNumber: true, notes: true } },
        employee: {
          select: {
            id: true, firstName: true, lastName: true, avatarUrl: true, employeeCode: true,
            department: { select: { name: true } }, designation: { select: { name: true } }
          }
        },
        createdBy: { select: { id: true, email: true, role: true } },
        linkedReturns: { select: { id: true, quantity: true } }
      }
    });
  }

  // ── Numbered units (25 Nov 2026), e.g. access cards ──
  // The item's purchase note keeps `units: [{ no, serial }]`; an assignment
  // names its unit on a "Card no: <no>" line in `purpose`.
  private purchaseJson(notes?: string | null): any {
    const m = String(notes || '').match(/\[\[inventory-purchase:(.*?)\]\]\s*$/s);
    if (!m) return null;
    try { return JSON.parse(m[1]); } catch { return null; }
  }
  private withPurchaseJson(notes: string | null, data: any): string {
    const user = String(notes || '').replace(/\s*\[\[inventory-purchase:.*?\]\]\s*$/s, '').trim();
    return `${user}${user ? '\n' : ''}[[inventory-purchase:${JSON.stringify(data)}]]`;
  }
  static unitOf(purpose?: string | null): string | null {
    const m = String(purpose || '').match(/^Card no: (.+)$/m);
    return m ? m[1].trim() : null;
  }
  /** Unit numbers of an item that are out right now (assigned, not fully returned). */
  private async unitsOut(tx: any, itemId: number): Promise<Set<string>> {
    const rows = await tx.inventoryTransaction.findMany({
      where: { itemId, type: 'ASSIGNMENT' },
      select: { quantity: true, purpose: true, linkedReturns: { select: { quantity: true } } },
    });
    const out = new Set<string>();
    for (const r of rows) {
      const no = AssetsService.unitOf(r.purpose);
      const back = r.linkedReturns.reduce((s: number, x: any) => s + x.quantity, 0);
      if (no && back < r.quantity) out.add(no);
    }
    return out;
  }

  async getInventoryUnits(companyId: number, itemId: number) {
    const item = await this.prisma.inventoryItem.findFirst({ where: { id: itemId, companyId }, select: { notes: true } });
    if (!item) throw new NotFoundException('Inventory item not found');
    const units: { no: string; serial?: string }[] = this.purchaseJson(item.notes)?.units || [];
    if (!units.length) return [];
    const rows = await this.prisma.inventoryTransaction.findMany({
      where: { itemId, type: 'ASSIGNMENT' }, orderBy: { date: 'desc' },
      select: { id: true, quantity: true, purpose: true, date: true, assigneeText: true,
        employee: { select: { firstName: true, lastName: true, employeeCode: true } },
        linkedReturns: { select: { quantity: true } } },
    });
    const holder = new Map<string, any>();
    for (const r of rows) {
      const no = AssetsService.unitOf(r.purpose);
      if (!no || holder.has(no)) continue;
      const back = r.linkedReturns.reduce((s, x) => s + x.quantity, 0);
      if (back < r.quantity) holder.set(no, {
        txnId: r.id, since: r.date,
        to: r.employee ? `${r.employee.firstName} ${r.employee.lastName ?? ''}`.trim() + (r.employee.employeeCode ? ` (${r.employee.employeeCode})` : '') : r.assigneeText,
      });
    }
    return units.map((u) => ({ no: u.no, serial: u.serial || null, out: holder.get(u.no) || null }));
  }

  /**
   * Point 4 (27 Nov 2026): several inventory items to one person in one go.
   * Stock for every line is checked first, so nothing is assigned if any line
   * is short; then each line is saved and ONE email lists them all.
   */
  async assignInventoryBatch(companyId: number, userId: number, data: any) {
    const lines: any[] = Array.isArray(data?.lines) ? data.lines : [];
    if (!lines.length) throw new BadRequestException('Add at least one item');
    if (lines.length > 50) throw new BadRequestException('Assign at most 50 items at a time');
    if (!data.employeeId && !data.assigneeText) throw new BadRequestException('Select an employee or enter a person/location');
    // Stock check across all lines (the same item may appear twice).
    const need = new Map<number, number>();
    for (const l of lines) {
      const q = this.toInt(l.quantity, 0);
      if (!l.itemId || q < 1) throw new BadRequestException('Every line needs an item and a quantity of at least 1');
      need.set(Number(l.itemId), (need.get(Number(l.itemId)) || 0) + q);
    }
    for (const [itemId, q] of need) {
      const item = await this.prisma.inventoryItem.findFirst({ where: { id: itemId, companyId } });
      if (!item) throw new NotFoundException('Inventory item not found');
      const txns = await this.prisma.inventoryTransaction.findMany({
        where: { itemId, type: { in: ['ASSIGNMENT', 'RETURN', 'CONSUMPTION', 'EXPIRED'] } }, select: { type: true, quantity: true },
      });
      const m = this.computeMetrics(item, txns);
      if (q > m.available) throw new BadRequestException(`Not enough "${item.name}": ${q} asked, ${m.available} available`);
    }
    const shared = {
      employeeId: data.employeeId, assigneeText: data.assigneeText, clientDetails: data.clientDetails,
      date: data.date, assignmentLocation: data.assignmentLocation, purpose: data.purpose, assignmentImageUrl: data.assignmentImageUrl,
    };
    const results: any[] = [];
    for (const l of lines) {
      // 1 Dec 2026 (#3): each line may carry its own date, location, notes, photo.
      results.push(await this.assignInventoryItem(companyId, userId, Number(l.itemId), {
        ...shared, quantity: l.quantity, issueBy: l.issueBy, unitNo: l.unitNo,
        expectedReturnDate: l.noReturnDate ? null : l.expectedReturnDate,
        ...(l.date ? { date: l.date } : {}),
        ...(l.assignmentLocation ? { assignmentLocation: l.assignmentLocation } : {}),
        ...(l.purpose ? { purpose: l.purpose } : {}),
        ...(l.assignmentImageUrl ? { assignmentImageUrl: l.assignmentImageUrl } : {}),
      }, { silent: true }));
    }
    const total = results.reduce((s, r) => s + (r._line?.value || 0), 0);
    const first = results[0];
    this.notifyAssigned(companyId, data.employeeId, userId, {
      itemName: `${results.length} items`, quantityLabel: `${results.length} items`,
      date: first.date, location: data.assignmentLocation?.trim() || null, notes: data.purpose?.trim() || null,
      photoUrl: data.assignmentImageUrl?.trim() || null,
      items: results.map(r => r._line), totalValue: total,
    });
    return { count: results.length, totalValue: total, assignments: results.map(({ _line, ...r }) => r) };
  }

  async assignInventoryItem(companyId: number, userId: number, itemId: number, data: any, opts?: { silent?: boolean }) {
    const qty = this.toInt(data.quantity, 0);
    if (qty < 1) throw new BadRequestException('Quantity to assign must be at least 1');
    if (!data.employeeId && !data.assigneeText) throw new BadRequestException('Select an employee or enter a person/location');

    let employeeName: string | null = null;
    if (data.employeeId) {
      const employee = await this.prisma.employee.findFirst({ where: { id: data.employeeId, companyId } });
      if (!employee) throw new NotFoundException('Employee not found');
      employeeName = `${employee.firstName} ${employee.lastName}`;
    }

    return this.prisma.$transaction(async (tx) => {
      const item = await tx.inventoryItem.findFirst({ where: { id: itemId, companyId } });
      if (!item) throw new NotFoundException('Inventory item not found');

      const txns = await tx.inventoryTransaction.findMany({
        where: { itemId, type: { in: ['ASSIGNMENT', 'RETURN', 'CONSUMPTION', 'EXPIRED'] } },
        select: { type: true, quantity: true }
      });
      const m = this.computeMetrics(item, txns);

      if (qty > m.available) {
        throw new BadRequestException(`Cannot assign ${qty}: only ${m.available} of ${item.quantity} unit(s) of "${item.name}" available`);
      }

      const units: { no: string }[] = this.purchaseJson(item.notes)?.units || [];
      let unitLine = '';
      if (units.length) {
        const no = String(data.unitNo || '').trim();
        if (!no) throw new BadRequestException(`Pick which ${item.name} version is being given`);
        if (qty !== 1) throw new BadRequestException('Numbered items are given one at a time');
        if (!units.some((u) => u.no === no)) throw new BadRequestException(`${no} is not one of this item's numbers`);
        if ((await this.unitsOut(tx, itemId)).has(no)) throw new BadRequestException(`${no} is already given to someone`);
        unitLine = `Card no: ${no}`;
      }

      return tx.inventoryTransaction.create({
        data: {
          companyId,
          itemId,
          type: 'ASSIGNMENT',
          quantity: qty,
          date: this.parseDate(data.date) || new Date(),
          employeeId: data.employeeId || null,
          assigneeText: data.assigneeText || null,
          expectedReturnDate: this.parseDate(data.expectedReturnDate),
          // Assignment photos use the existing transaction metadata column.
          // It keeps the change backward-compatible with deployed databases.
          reason: data.assignmentImageUrl?.trim() || null,
          purpose: [unitLine, data.purpose?.trim(), data.clientDetails?.trim(), data.assignmentLocation?.trim() ? `Assignment location: ${data.assignmentLocation.trim()}` : '']
            .filter(Boolean)
            .join('\n') || null,
          createdById: userId
        }
      }).then(txn => ({ txn, item }));
    }).then(({ txn, item }) => {
      const unit = String(item.unit || '').trim() || 'pcs';
      const perBox = Number(this.purchaseJson(item.notes)?.itemsPerUnit) || 1;
      const boxes = data.issueBy === 'BOX' && perBox > 1 && qty % perBox === 0 ? qty / perBox : 0;
      const quantityLabel = boxes ? `${boxes} box${boxes === 1 ? '' : 'es'} (${qty} ${unit})` : `${qty} ${unit}`;
      const inventoryNo = `INV-${String(item.id).padStart(4, '0')}`;
      if (!opts?.silent) {
        this.notifyAssigned(companyId, data.employeeId, userId, {
          itemName: item.name, inventoryNo, category: item.category, quantityLabel,
          date: txn.date, expectedReturn: txn.expectedReturnDate,
          location: data.assignmentLocation?.trim() || null, notes: data.purpose?.trim() || null,
          photoUrl: data.assignmentImageUrl?.trim() || null,
        });
      }
      const value = Math.round(qty * (Number(item.unitCost) || 0) * 100) / 100;
      return { ...txn, employeeName, _line: { itemName: item.name, inventoryNo, quantityLabel, expectedReturn: txn.expectedReturnDate, value } };
    });
  }

  async returnInventoryUnits(companyId: number, userId: number, txnId: number, data: any) {
    const qty = this.toInt(data.quantity, 0);
    if (qty < 1) throw new BadRequestException('Return quantity must be at least 1');

    return this.prisma.$transaction(async (tx) => {
      const parent = await tx.inventoryTransaction.findFirst({
        where: { id: txnId, companyId, type: 'ASSIGNMENT' }
      });
      if (!parent) throw new NotFoundException('Assignment record not found');

      const returns = await tx.inventoryTransaction.aggregate({
        _sum: { quantity: true },
        where: { parentTransactionId: txnId, type: 'RETURN' }
      });
      const outstanding = parent.quantity - (returns._sum.quantity || 0);

      if (qty > outstanding) {
        throw new BadRequestException(`Only ${outstanding} unit(s) remain outstanding on this assignment`);
      }

      return tx.inventoryTransaction.create({
        data: {
          companyId,
          itemId: parent.itemId,
          type: 'RETURN',
          quantity: qty,
          date: this.parseDate(data.returnDate) || new Date(),
          employeeId: parent.employeeId,
          assigneeText: parent.assigneeText,
          parentTransactionId: txnId,
          purpose: parent.purpose,
          conditionOnReturn: data.conditionOnReturn || null,
          reason: data.notes || null,
          createdById: userId
        }
      });
    });
  }

  async consumeInventoryItem(companyId: number, userId: number, itemId: number, data: any) {
    const qty = this.toInt(data.quantity, 0);
    if (qty < 1) throw new BadRequestException('Consumption quantity must be at least 1');

    return this.prisma.$transaction(async (tx) => {
      const item = await tx.inventoryItem.findFirst({ where: { id: itemId, companyId } });
      if (!item) throw new NotFoundException('Inventory item not found');
      if (item.itemType !== 'CONSUMABLE') throw new BadRequestException('Consumption can only be recorded for consumable items');

      const txns = await tx.inventoryTransaction.findMany({
        where: { itemId, type: { in: ['ASSIGNMENT', 'RETURN', 'CONSUMPTION', 'EXPIRED'] } },
        select: { type: true, quantity: true }
      });
      const m = this.computeMetrics(item, txns);

      if (qty > m.available) {
        throw new BadRequestException(`Cannot consume ${qty}: only ${m.available} unit(s) of "${item.name}" available`);
      }

      return tx.inventoryTransaction.create({
        data: {
          companyId,
          itemId,
          type: 'CONSUMPTION',
          quantity: qty,
          date: this.parseDate(data.date) || new Date(),
          assigneeText: data.location || item.location || null,
          purpose: data.purpose || null,
          createdById: userId
        }
      });
    });
  }

  async expireInventoryItem(companyId: number, userId: number, itemId: number, data: any) {
    const qty = this.toInt(data.quantity, 0);
    if (qty < 1) throw new BadRequestException('Expired quantity must be at least 1');

    return this.prisma.$transaction(async (tx) => {
      const item = await tx.inventoryItem.findFirst({ where: { id: itemId, companyId } });
      if (!item) throw new NotFoundException('Inventory item not found');

      const txns = await tx.inventoryTransaction.findMany({
        where: { itemId, type: { in: ['ASSIGNMENT', 'RETURN', 'CONSUMPTION', 'EXPIRED'] } },
        select: { type: true, quantity: true }
      });
      const m = this.computeMetrics(item, txns);

      if (qty > m.available) {
        throw new BadRequestException(`Cannot mark ${qty} expired: only ${m.available} unit(s) of "${item.name}" available`);
      }

      return tx.inventoryTransaction.create({
        data: {
          companyId,
          itemId,
          type: 'EXPIRED',
          quantity: qty,
          date: this.parseDate(data.date) || new Date(),
          reason: data.reason || null,
          createdById: userId
        }
      });
    });
  }

  async adjustInventoryStock(companyId: number, userId: number, itemId: number, data: any) {
    const delta = this.toInt(data.delta, 0);
    if (delta === 0) throw new BadRequestException('Adjustment must be a non-zero quantity');

    return this.prisma.$transaction(async (tx) => {
      const item = await tx.inventoryItem.findFirst({ where: { id: itemId, companyId } });
      if (!item) throw new NotFoundException('Inventory item not found');

      const newQuantity = item.quantity + delta;
      if (newQuantity < 0) throw new BadRequestException(`Adjustment would make total quantity negative (current: ${item.quantity})`);

      if (delta < 0) {
        const txns = await tx.inventoryTransaction.findMany({
          where: { itemId, type: { in: ['ASSIGNMENT', 'RETURN', 'CONSUMPTION', 'EXPIRED'] } },
          select: { type: true, quantity: true }
        });
        const m = this.computeMetrics(item, txns);
        if (Math.abs(delta) > m.available) {
          throw new BadRequestException(`Only ${m.available} unit(s) available to remove`);
        }
      }

      await tx.inventoryItem.update({ where: { id: itemId }, data: { quantity: newQuantity } });

      return tx.inventoryTransaction.create({
        data: {
          companyId,
          itemId,
          type: 'ADJUSTMENT',
          quantity: delta,
          date: this.parseDate(data.date) || new Date(),
          reason: data.reason || 'Stock adjustment',
          createdById: userId
        }
      });
    });
  }

  async importInventoryItems(companyId: number, userId: number, rows: any[]) {
    const results: { row: number; name?: string; error?: string }[] = [];
    let created = 0;

    for (let i = 0; i < rows.length; i++) {
      try {
        await this.createInventoryItem(companyId, userId, rows[i]);
        created++;
      } catch (e: any) {
        results.push({ row: i + 1, name: rows[i]?.name, error: e?.message || 'Failed' });
      }
    }

    return { created, failed: results.length, errors: results };
  }

  // ── Inventory Setup lists (21 Nov 2026) ──
  // #9 (23 Nov 2026): storage tree OFFICE → AREA → RACK → BIN. `parent` holds
  // the path above, joined with " › " (e.g. "Delhi Office › Unit 901").
  private static OPTION_TYPES = ['CATEGORY', 'SUBCATEGORY', 'BRAND', 'VENDOR', 'OFFICE', 'AREA', 'RACK', 'BIN'];
  private static PARENTED_TYPES = ['SUBCATEGORY', 'AREA', 'RACK', 'BIN'];
  private static STORAGE_TYPES = ['OFFICE', 'AREA', 'RACK', 'BIN'];

  private storagePath(parent: string, name: string): string {
    return parent ? `${parent} › ${name}` : name;
  }

  /** Storage rows whose parent path is `path` or sits under it. */
  private async storageDescendants(companyId: number, path: string) {
    const rows = await this.prisma.inventoryOption.findMany({ where: { companyId, type: { in: ['AREA', 'RACK', 'BIN'] } }, select: { id: true, parent: true } });
    return rows.filter(r => r.parent === path || r.parent.startsWith(path + ' › '));
  }

  async getInventoryOptions(companyId: number) {
    return this.prisma.inventoryOption.findMany({ where: { companyId }, orderBy: [{ type: 'asc' }, { parent: 'asc' }, { name: 'asc' }] });
  }

  private cleanOption(body: any) {
    const type = String(body?.type || '').toUpperCase();
    if (!AssetsService.OPTION_TYPES.includes(type)) throw new BadRequestException('Unknown list.');
    const name = String(body?.name || '').trim().slice(0, 120);
    if (!name) throw new BadRequestException('Enter a name.');
    const parented = AssetsService.PARENTED_TYPES.includes(type);
    const parent = parented ? String(body?.parent || '').trim().slice(0, 400) : '';
    if (type === 'SUBCATEGORY' && !parent) throw new BadRequestException('Choose the category this subcategory belongs to.');
    if (parented && !parent) throw new BadRequestException('Choose where this storage location sits.');
    return { type, name, parent };
  }

  async createInventoryOption(companyId: number, userId: number, body: any) {
    const o = this.cleanOption(body);
    const isActive = body?.isActive === undefined ? true : Boolean(body.isActive);
    const dup = await this.prisma.inventoryOption.findFirst({ where: { companyId, type: o.type, parent: { equals: o.parent, mode: 'insensitive' }, name: { equals: o.name, mode: 'insensitive' } } });
    if (dup) {
      if (dup.isActive !== isActive) {
        return this.prisma.inventoryOption.update({ where: { id: dup.id }, data: { isActive } });
      }
      return dup;
    }
    if (o.type === 'SUBCATEGORY') {
      await this.prisma.inventoryOption.upsert({ where: { companyId_type_parent_name: { companyId, type: 'CATEGORY', parent: '', name: o.parent } }, update: {}, create: { companyId, type: 'CATEGORY', name: o.parent, isActive: true, createdById: userId } });
    }
    const row = await this.prisma.inventoryOption.create({ data: { companyId, ...o, isActive, createdById: userId } });
    await this.prisma.auditLog.create({ data: { companyId, actorId: userId, action: 'INVENTORY_OPTION_ADDED', entityType: 'InventoryOption', entityId: String(row.id), newValue: { ...o, isActive } as any } }).catch(() => undefined);
    return row;
  }

  async updateInventoryOption(companyId: number, userId: number, id: number, body: any) {
    const cur = await this.prisma.inventoryOption.findFirst({ where: { id, companyId } });
    if (!cur) throw new NotFoundException('Not found');
    const isActive = body?.isActive === undefined ? cur.isActive : Boolean(body.isActive);
    const nameProvided = body?.name !== undefined;
    const o = nameProvided ? this.cleanOption({ parent: cur.parent, ...body, type: cur.type }) : { type: cur.type, name: cur.name, parent: cur.parent };
    const row = await this.prisma.inventoryOption.update({ where: { id }, data: { name: o.name, parent: o.parent, isActive } });
    // Renaming a category moves its subcategories with it.
    if (cur.type === 'CATEGORY' && cur.name !== o.name) {
      await this.prisma.inventoryOption.updateMany({ where: { companyId, type: 'SUBCATEGORY', parent: cur.name }, data: { parent: o.name } }).catch(() => undefined);
    }
    // #9: renaming a storage node rewrites the path of everything below it.
    if (AssetsService.STORAGE_TYPES.includes(cur.type) && (cur.name !== o.name || cur.parent !== o.parent)) {
      const oldPath = this.storagePath(cur.parent, cur.name);
      const newPath = this.storagePath(o.parent, o.name);
      const below = await this.storageDescendants(companyId, oldPath);
      for (const d of below) {
        await this.prisma.inventoryOption.update({ where: { id: d.id }, data: { parent: newPath + d.parent.slice(oldPath.length) } }).catch(() => undefined);
      }
    }
    await this.prisma.auditLog.create({ data: { companyId, actorId: userId, action: 'INVENTORY_OPTION_EDITED', entityType: 'InventoryOption', entityId: String(id), oldValue: { name: cur.name, parent: cur.parent, isActive: cur.isActive } as any, newValue: { name: o.name, parent: o.parent, isActive } as any } }).catch(() => undefined);
    return row;
  }

  async deleteInventoryOption(companyId: number, userId: number, id: number) {
    const cur = await this.prisma.inventoryOption.findFirst({ where: { id, companyId } });
    if (!cur) throw new NotFoundException('Not found');
    await this.prisma.inventoryOption.delete({ where: { id } });
    if (cur.type === 'CATEGORY') await this.prisma.inventoryOption.deleteMany({ where: { companyId, type: 'SUBCATEGORY', parent: cur.name } });
    if (AssetsService.STORAGE_TYPES.includes(cur.type)) {
      const below = await this.storageDescendants(companyId, this.storagePath(cur.parent, cur.name));
      if (below.length) await this.prisma.inventoryOption.deleteMany({ where: { id: { in: below.map(d => d.id) } } });
    }
    await this.prisma.auditLog.create({ data: { companyId, actorId: userId, action: 'INVENTORY_OPTION_REMOVED', entityType: 'InventoryOption', entityId: String(id), oldValue: { type: cur.type, name: cur.name, parent: cur.parent } as any } }).catch(() => undefined);
    return { ok: true };
  }

  /** Up to 10 http(s) image URLs (21 Nov 2026). */
  private cleanImages(v: any): string[] {
    return (Array.isArray(v) ? v : []).map((x) => String(x || '').trim()).filter((x) => /^https?:\/\//.test(x)).slice(0, 10);
  }
}
