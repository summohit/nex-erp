import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import * as fs from 'fs';
import { join } from 'path';
import axios from 'axios';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { storeUploadedFile } from '../upload/store-uploaded-file';
import { isIkUrl, signIkUrl } from '../upload/imagekit-sign';

/**
 * Document Vault (14 Dec 2026) — see docs/Document-Vault-Design.md.
 *
 * - Only the Super Admin uploads and manages.
 * - A document names its audience; a person sees it if they match ANY part of
 *   it (everyone / department / designation / role / all PMs / PMs of chosen
 *   projects / named people), worked out live on every request.
 * - View only or view & download per document. View-only PDFs and images are
 *   stamped with the reader's name and the date on the server.
 * - Every open and download is logged; that log also gives "Recent" and the
 *   "Opens" count.
 * - Files are stored PRIVATE (ImageKit signed links) and are never sent to a
 *   reader as a link: they come only through GET /vault/documents/:id/file.
 */

export interface VaultAudience {
  everyone?: boolean;
  departmentIds?: number[];
  designationIds?: number[];
  roles?: string[];
  allPMs?: boolean;
  projectIds?: number[];
  /** Chosen Project Managers by name (14 Dec 2026). */
  pmIds?: number[];
  employeeIds?: number[];
}

type Viewer = {
  companyId: number;
  role: string;
  userId: number;
  employeeId: number | null;
  departmentId: number | null;
  designationId: number | null;
  isPM: boolean;
  pmProjectIds: Set<number>;
  name: string;
};

const DEFAULT_FOLDERS = [
  { name: 'Company Policy', color: 'blue' },
  { name: 'HR Policy', color: 'purple' },
  { name: 'BOM Verification', color: 'green' },
  { name: 'SOPs & Forms', color: 'yellow' },
];
export const VAULT_EXTENSIONS = ['.pdf', '.doc', '.docx', '.xls', '.xlsx', '.ppt', '.pptx', '.png', '.jpg', '.jpeg', '.webp'];
export const VAULT_MAX_BYTES = 25 * 1024 * 1024;
const DAY = 86400000;

@Injectable()
export class VaultService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(VaultService.name);
  private timer: NodeJS.Timeout | null = null;

  constructor(private prisma: PrismaService, private notifications: NotificationsService) {}

  // ── Who is asking ────────────────────────────────────────────────────────
  isSuper(role: string) {
    return String(role || '').toUpperCase() === 'SUPERADMIN' || String(role || '').toUpperCase() === 'SUPER_ADMIN';
  }
  private assertSuper(role: string) {
    if (!this.isSuper(role)) throw new ForbiddenException('Only the Super Admin can manage the Document Vault.');
  }

  async viewer(user: any): Promise<Viewer> {
    const emp = await this.prisma.employee.findFirst({
      where: user.employeeId ? { id: user.employeeId } : { userId: user.sub },
      select: { id: true, firstName: true, lastName: true, departmentId: true, designationId: true, isProjectManager: true },
    });
    const pmProjectIds = new Set<number>();
    if (emp) {
      const [led, admin] = await Promise.all([
        this.prisma.project.findMany({ where: { companyId: user.companyId, leadId: emp.id }, select: { id: true } }),
        this.prisma.projectMember.findMany({ where: { employeeId: emp.id, role: 'ADMIN' }, select: { projectId: true } }),
      ]);
      led.forEach((p) => pmProjectIds.add(p.id));
      admin.forEach((p) => pmProjectIds.add(p.projectId));
    }
    return {
      companyId: user.companyId,
      role: String(user.role || '').toUpperCase(),
      userId: user.sub,
      employeeId: emp?.id ?? null,
      departmentId: emp?.departmentId ?? null,
      designationId: emp?.designationId ?? null,
      isPM: !!emp?.isProjectManager || pmProjectIds.size > 0,
      pmProjectIds,
      name: emp ? `${emp.firstName} ${emp.lastName || ''}`.trim() : (user.email || 'MIRA user'),
    };
  }

  /** ANY match. Everyone, or one of the picked groups, or named. */
  matches(a: VaultAudience | null | undefined, v: Viewer): boolean {
    if (!a || a.everyone) return true;
    if (v.departmentId && a.departmentIds?.includes(v.departmentId)) return true;
    if (v.designationId && a.designationIds?.includes(v.designationId)) return true;
    if (a.roles?.map((r) => String(r).toUpperCase()).includes(v.role)) return true;
    if (a.allPMs && v.isPM) return true;
    if (a.projectIds?.some((p) => v.pmProjectIds.has(p))) return true;
    if (v.employeeId && a.pmIds?.includes(v.employeeId)) return true;
    if (v.employeeId && a.employeeIds?.includes(v.employeeId)) return true;
    return false;
  }

  normaliseAudience(raw: any): VaultAudience {
    let a = raw;
    if (typeof a === 'string') { try { a = JSON.parse(a); } catch { a = {}; } }
    a = a || {};
    const ints = (xs: any) => [...new Set((Array.isArray(xs) ? xs : []).map(Number).filter((n) => Number.isInteger(n) && n > 0))];
    const out: VaultAudience = {
      everyone: !!a.everyone,
      departmentIds: ints(a.departmentIds),
      designationIds: ints(a.designationIds),
      roles: [...new Set((Array.isArray(a.roles) ? a.roles : []).map((r: any) => String(r).trim().toUpperCase()).filter(Boolean))] as string[],
      allPMs: !!a.allPMs,
      projectIds: ints(a.projectIds),
      pmIds: ints(a.pmIds),
      employeeIds: ints(a.employeeIds),
    };
    const any = out.departmentIds!.length || out.designationIds!.length || out.roles!.length || out.allPMs || out.projectIds!.length || out.pmIds!.length || out.employeeIds!.length;
    if (out.everyone || !any) return { everyone: true };
    return out;
  }

  /** Every active person in the company, shaped for matching (cached per request). */
  private async everyoneShaped(companyId: number): Promise<Viewer[]> {
    const emps = await this.prisma.employee.findMany({
      where: { companyId, user: { status: 'ACTIVE' } },
      select: { id: true, firstName: true, lastName: true, departmentId: true, designationId: true, isProjectManager: true, userId: true, user: { select: { role: true } } },
    });
    const [led, admins] = await Promise.all([
      this.prisma.project.findMany({ where: { companyId, leadId: { not: null } }, select: { id: true, leadId: true } }),
      this.prisma.projectMember.findMany({ where: { role: 'ADMIN', project: { companyId } }, select: { projectId: true, employeeId: true } }),
    ]);
    const pm = new Map<number, Set<number>>();
    const add = (e: number, p: number) => { if (!pm.has(e)) pm.set(e, new Set()); pm.get(e)!.add(p); };
    led.forEach((p) => add(p.leadId!, p.id));
    admins.forEach((m) => add(m.employeeId, m.projectId));
    return emps.map((e) => ({
      companyId, role: String(e.user?.role || '').toUpperCase(), userId: e.userId, employeeId: e.id,
      departmentId: e.departmentId, designationId: e.designationId,
      isPM: e.isProjectManager || (pm.get(e.id)?.size || 0) > 0, pmProjectIds: pm.get(e.id) || new Set(),
      name: `${e.firstName} ${e.lastName || ''}`.trim(),
    }));
  }

  async audienceCount(companyId: number, role: string, raw: any) {
    this.assertSuper(role);
    const a = this.normaliseAudience(raw);
    const all = await this.everyoneShaped(companyId);
    return { count: all.filter((v) => this.matches(a, v)).length, total: all.length };
  }

  async audienceOptions(companyId: number, role: string) {
    this.assertSuper(role);
    const [departments, designations, projects, people, users] = await Promise.all([
      this.prisma.department.findMany({ where: { companyId }, select: { id: true, name: true }, orderBy: { name: 'asc' } }),
      this.prisma.designation.findMany({ where: { companyId }, select: { id: true, name: true }, orderBy: { name: 'asc' } }),
      this.prisma.project.findMany({ where: { companyId, isSystem: false, status: 'ACTIVE' }, select: { id: true, name: true, key: true }, orderBy: { id: 'desc' } }),
      this.prisma.employee.findMany({
        where: { companyId, user: { status: 'ACTIVE' } },
        select: { id: true, firstName: true, lastName: true, employeeCode: true, avatarUrl: true, designation: { select: { name: true } }, department: { select: { name: true } } },
        orderBy: { firstName: 'asc' },
      }),
      this.prisma.user.findMany({ where: { companyId, status: 'ACTIVE' }, select: { role: true } }),
    ]);
    const roles = [...new Set(users.map((u) => String(u.role || '').toUpperCase()).filter(Boolean))].sort();
    // Project Managers: marked as a PM, or leading / administering a project.
    const pmSet = new Set((await this.everyoneShaped(companyId)).filter((v) => v.isPM).map((v) => v.employeeId));
    return {
      departments, designations, roles,
      projects: projects.map((p) => ({ id: p.id, name: p.name, code: p.key || null })),
      people: people.map((p) => ({ id: p.id, name: `${p.firstName} ${p.lastName || ''}`.trim(), code: p.employeeCode, avatarUrl: p.avatarUrl, designation: p.designation?.name || null, department: p.department?.name || null, isPM: pmSet.has(p.id) })),
    };
  }

  /** "HR, IT · 3 people" style text for the Manage table. */
  private async audienceSummaries(companyId: number, docs: { id: number; audience: any }[]) {
    const [deps, des, projs] = await Promise.all([
      this.prisma.department.findMany({ where: { companyId }, select: { id: true, name: true } }),
      this.prisma.designation.findMany({ where: { companyId }, select: { id: true, name: true } }),
      this.prisma.project.findMany({ where: { companyId }, select: { id: true, name: true } }),
    ]);
    const dn = new Map(deps.map((d) => [d.id, d.name]));
    const gn = new Map(des.map((d) => [d.id, d.name]));
    const pn = new Map(projs.map((d) => [d.id, d.name]));
    const everyone = await this.everyoneShaped(companyId);
    const out = new Map<number, { label: string; count: number }>();
    const title = (r: string) => r.charAt(0) + r.slice(1).toLowerCase().replace(/_/g, ' ');
    for (const d of docs) {
      const a = this.normaliseAudience(d.audience);
      const parts: string[] = [];
      if (a.everyone) parts.push('Everyone');
      else {
        const names = (ids: number[] | undefined, m: Map<number, string>) => (ids || []).map((i) => m.get(i)).filter(Boolean) as string[];
        const short = (xs: string[], one: string, many: string) => (xs.length <= 2 ? xs.join(', ') : `${xs.length} ${many}`) || (xs.length ? one : '');
        const dd = names(a.departmentIds, dn); if (dd.length) parts.push(short(dd, 'department', 'departments'));
        const gg = names(a.designationIds, gn); if (gg.length) parts.push(short(gg, 'designation', 'designations'));
        if (a.roles?.length) parts.push(short(a.roles.map(title), 'role', 'roles'));
        if (a.allPMs) parts.push('All PMs');
        const pp = names(a.projectIds, pn); if (pp.length) parts.push(pp.length <= 1 ? `PMs of ${pp[0]}` : `PMs of ${pp.length} projects`);
        if (a.pmIds?.length) parts.push(`${a.pmIds.length} ${a.pmIds.length === 1 ? 'PM' : 'PMs'}`);
        if (a.employeeIds?.length) parts.push(`${a.employeeIds.length} ${a.employeeIds.length === 1 ? 'person' : 'people'}`);
      }
      out.set(d.id, { label: parts.join(' + ') || 'Everyone', count: everyone.filter((v) => this.matches(a, v)).length });
    }
    return out;
  }

  // ── Folders ─────────────────────────────────────────────────────────────
  private async ensureFolders(companyId: number) {
    const n = await this.prisma.vaultFolder.count({ where: { companyId } });
    if (n) return;
    await this.prisma.vaultFolder.createMany({ data: DEFAULT_FOLDERS.map((f, i) => ({ companyId, name: f.name, color: f.color, sortOrder: i + 1 })) });
  }

  async folders(user: any) {
    await this.ensureFolders(user.companyId);
    const folders = await this.prisma.vaultFolder.findMany({ where: { companyId: user.companyId }, orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }] });
    const docs = this.isSuper(user.role)
      ? await this.prisma.vaultDocument.findMany({ where: { companyId: user.companyId }, select: { id: true, folderId: true } })
      : await this.visibleDocs(await this.viewer(user));
    return folders.map((f) => ({ ...f, count: docs.filter((d) => d.folderId === f.id).length }));
  }

  async createFolder(companyId: number, role: string, body: { name?: string; color?: string }) {
    this.assertSuper(role);
    const name = String(body?.name || '').trim().slice(0, 80);
    if (!name) throw new BadRequestException('Give the folder a name.');
    const last = await this.prisma.vaultFolder.findFirst({ where: { companyId }, orderBy: { sortOrder: 'desc' } });
    return this.prisma.vaultFolder.create({ data: { companyId, name, color: body?.color || 'blue', sortOrder: (last?.sortOrder || 0) + 1 } });
  }

  async updateFolder(companyId: number, role: string, id: number, body: { name?: string; color?: string; sortOrder?: number }) {
    this.assertSuper(role);
    const f = await this.prisma.vaultFolder.findFirst({ where: { id, companyId } });
    if (!f) throw new NotFoundException('Folder not found');
    const name = body.name !== undefined ? String(body.name).trim().slice(0, 80) : f.name;
    if (!name) throw new BadRequestException('Give the folder a name.');
    return this.prisma.vaultFolder.update({ where: { id }, data: { name, color: body.color ?? f.color, sortOrder: body.sortOrder ?? f.sortOrder } });
  }

  async deleteFolder(companyId: number, role: string, id: number) {
    this.assertSuper(role);
    const f = await this.prisma.vaultFolder.findFirst({ where: { id, companyId } });
    if (!f) throw new NotFoundException('Folder not found');
    const n = await this.prisma.vaultDocument.count({ where: { folderId: id } });
    if (n) throw new BadRequestException(`Move or delete the ${n} document${n === 1 ? '' : 's'} in "${f.name}" first.`);
    await this.prisma.vaultFolder.delete({ where: { id } });
    return { deleted: true };
  }

  // ── What a reader sees ──────────────────────────────────────────────────
  private live(d: { status: string; expiryDate: Date | null }) {
    return d.status === 'PUBLISHED' && (!d.expiryDate || d.expiryDate.getTime() + DAY > Date.now());
  }

  private async visibleDocs(v: Viewer) {
    const docs = await this.prisma.vaultDocument.findMany({ where: { companyId: v.companyId, status: 'PUBLISHED' }, orderBy: { updatedAt: 'desc' } });
    return docs.filter((d) => this.live(d) && this.matches(d.audience as any, v));
  }

  private async shape(docs: any[], employeeId: number | null) {
    if (!docs.length) return [];
    const versionIds = docs.map((d) => d.currentVersionId).filter(Boolean) as number[];
    const [versions, folders, stars] = await Promise.all([
      this.prisma.vaultDocumentVersion.findMany({ where: { id: { in: versionIds } } }),
      this.prisma.vaultFolder.findMany({ where: { id: { in: [...new Set(docs.map((d) => d.folderId))] } } }),
      employeeId ? this.prisma.vaultStar.findMany({ where: { employeeId, documentId: { in: docs.map((d) => d.id) } } }) : Promise.resolve([]),
    ]);
    const vm = new Map(versions.map((x) => [x.id, x]));
    const fm = new Map(folders.map((x) => [x.id, x]));
    const starred = new Set(stars.map((s: any) => s.documentId));
    return docs.map((d) => {
      const ver = d.currentVersionId ? vm.get(d.currentVersionId) : null;
      const f = fm.get(d.folderId);
      return {
        id: d.id, title: d.title, description: d.description, folderId: d.folderId,
        folder: f ? { id: f.id, name: f.name, color: f.color } : null,
        allowDownload: d.allowDownload,
        version: ver ? { no: ver.versionNo, fileName: ver.fileName, mimeType: ver.mimeType, sizeBytes: ver.sizeBytes, uploadedAt: ver.uploadedAt, uploadedByName: ver.uploadedByName } : null,
        fileType: this.fileType(ver?.fileName),
        updatedAt: ver?.uploadedAt || d.updatedAt,
        updatedByName: ver?.uploadedByName || d.updatedByName || d.createdByName,
        publishedAt: d.publishedAt,
        isNew: !!d.publishedAt && Date.now() - new Date(ver?.uploadedAt || d.publishedAt).getTime() < 30 * DAY,
        starred: starred.has(d.id),
      };
    });
  }

  fileType(name?: string | null): 'pdf' | 'word' | 'excel' | 'ppt' | 'image' | 'file' {
    const e = String(name || '').toLowerCase().split('.').pop() || '';
    if (e === 'pdf') return 'pdf';
    if (['doc', 'docx'].includes(e)) return 'word';
    if (['xls', 'xlsx', 'csv'].includes(e)) return 'excel';
    if (['ppt', 'pptx'].includes(e)) return 'ppt';
    if (['png', 'jpg', 'jpeg', 'webp'].includes(e)) return 'image';
    return 'file';
  }

  async list(user: any, q: { folderId?: string; view?: string; search?: string }) {
    const v = await this.viewer(user);
    let docs: any[];
    if (q.view === 'recent') {
      const logs = await this.prisma.vaultAccessLog.findMany({ where: { companyId: v.companyId, employeeId: v.employeeId ?? -1 }, orderBy: { at: 'desc' }, take: 300, select: { documentId: true } });
      const order = [...new Set(logs.map((l) => l.documentId))].slice(0, 50);
      const vis = new Map((await this.visibleDocs(v)).map((d) => [d.id, d]));
      docs = order.map((id) => vis.get(id)).filter(Boolean);
    } else if (q.view === 'starred') {
      const stars = await this.prisma.vaultStar.findMany({ where: { employeeId: v.employeeId ?? -1 }, orderBy: { createdAt: 'desc' } });
      const vis = new Map((await this.visibleDocs(v)).map((d) => [d.id, d]));
      docs = stars.map((s) => vis.get(s.documentId)).filter(Boolean);
    } else if (this.isSuper(v.role)) {
      // Super Admins see every document in the folders (14 Dec 2026), so the
      // list matches the folder's number even for documents shared with others.
      docs = await this.prisma.vaultDocument.findMany({ where: { companyId: v.companyId }, orderBy: { updatedAt: 'desc' } });
    } else {
      docs = await this.visibleDocs(v);
    }
    if (q.folderId) docs = docs.filter((d) => d.folderId === Number(q.folderId));
    const s = String(q.search || '').trim().toLowerCase();
    if (s) docs = docs.filter((d) => `${d.title} ${d.description || ''}`.toLowerCase().includes(s));
    return this.shape(docs, v.employeeId);
  }

  /** One document for the viewer page (reader or Super Admin). */
  async detail(user: any, id: number) {
    const v = await this.viewer(user);
    const d = await this.prisma.vaultDocument.findFirst({ where: { id, companyId: v.companyId } });
    if (!d) throw new NotFoundException('Document not found');
    if (!this.isSuper(v.role) && !(this.live(d) && this.matches(d.audience as any, v))) throw new NotFoundException('Document not found');
    return (await this.shape([d], v.employeeId))[0];
  }

  async star(user: any, id: number, on: boolean) {
    const v = await this.viewer(user);
    if (!v.employeeId) throw new BadRequestException('No employee profile for this login.');
    await this.detail(user, id);
    if (on) await this.prisma.vaultStar.upsert({ where: { documentId_employeeId: { documentId: id, employeeId: v.employeeId } }, create: { documentId: id, employeeId: v.employeeId }, update: {} });
    else await this.prisma.vaultStar.deleteMany({ where: { documentId: id, employeeId: v.employeeId } });
    return { starred: on };
  }

  // ── Super Admin: manage ─────────────────────────────────────────────────
  async manageList(companyId: number, role: string) {
    this.assertSuper(role);
    await this.ensureFolders(companyId);
    const docs = await this.prisma.vaultDocument.findMany({ where: { companyId }, orderBy: { updatedAt: 'desc' } });
    const shaped = await this.shape(docs, null);
    const sums = await this.audienceSummaries(companyId, docs);
    const opens = await this.prisma.vaultAccessLog.groupBy({ by: ['documentId'], where: { companyId, action: 'OPEN' }, _count: { _all: true } });
    const om = new Map(opens.map((o) => [o.documentId, o._count._all]));
    const now = Date.now();
    const rows = docs.map((d, i) => {
      const expired = d.status === 'PUBLISHED' && !!d.expiryDate && d.expiryDate.getTime() + DAY <= now;
      return {
        ...shaped[i],
        status: expired ? 'EXPIRED' : d.status,
        audience: this.normaliseAudience(d.audience),
        audienceLabel: sums.get(d.id)?.label || 'Everyone',
        audienceCount: sums.get(d.id)?.count || 0,
        reviewDate: d.reviewDate, expiryDate: d.expiryDate,
        reviewDue: !!d.reviewDate && d.reviewDate.getTime() <= now,
        opens: om.get(d.id) || 0,
        createdByName: d.createdByName,
      };
    });
    return {
      rows,
      kpi: {
        total: rows.length,
        published: rows.filter((r) => r.status === 'PUBLISHED').length,
        reviewDue: rows.filter((r) => r.reviewDue && r.status !== 'UNPUBLISHED').length,
        expired: rows.filter((r) => r.status === 'EXPIRED').length,
        draft: rows.filter((r) => r.status === 'DRAFT').length,
      },
    };
  }

  private parseDate(v: any): Date | null {
    if (v === undefined || v === null || v === '') return null;
    const d = new Date(v);
    if (isNaN(d.getTime())) throw new BadRequestException('A date is not valid.');
    return d;
  }

  private checkFile(file: Express.Multer.File | undefined) {
    if (!file) throw new BadRequestException('Choose a file to upload.');
    const ext = '.' + (String(file.originalname).toLowerCase().split('.').pop() || '');
    if (!VAULT_EXTENSIONS.includes(ext)) throw new BadRequestException(`"${ext}" files are not allowed. Use PDF, Word, Excel, PowerPoint or an image.`);
    if (file.size > VAULT_MAX_BYTES) throw new BadRequestException('The file is larger than 25 MB.');
  }

  private async storeVersion(file: Express.Multer.File, req: any, documentId: number, versionNo: number, actor: string, note?: string) {
    const { url } = await storeUploadedFile(file, '/document_vault', req, { private: true });
    return this.prisma.vaultDocumentVersion.create({
      data: {
        documentId, versionNo, fileUrl: url, fileName: String(file.originalname).slice(0, 200), mimeType: file.mimetype,
        sizeBytes: file.size, note: note ? String(note).slice(0, 500) : null, uploadedById: req.user.employeeId ?? null, uploadedByName: actor,
      },
    });
  }

  async create(req: any, file: Express.Multer.File | undefined, body: any) {
    const u = req.user;
    this.assertSuper(u.role);
    this.checkFile(file);
    const title = String(body.title || '').trim().slice(0, 200);
    if (!title) throw new BadRequestException('Give the document a title.');
    const folder = await this.prisma.vaultFolder.findFirst({ where: { id: Number(body.folderId), companyId: u.companyId } });
    if (!folder) throw new BadRequestException('Choose a folder.');
    const actor = (await this.viewer(u)).name;
    const publish = String(body.publish) === 'true';
    const doc = await this.prisma.vaultDocument.create({
      data: {
        companyId: u.companyId, folderId: folder.id, title, description: body.description ? String(body.description).slice(0, 500) : null,
        status: publish ? 'PUBLISHED' : 'DRAFT', allowDownload: String(body.allowDownload) === 'true',
        audience: this.normaliseAudience(body.audience) as any,
        reviewDate: this.parseDate(body.reviewDate), expiryDate: this.parseDate(body.expiryDate),
        publishedAt: publish ? new Date() : null, createdById: u.employeeId ?? null, createdByName: actor, updatedByName: actor,
      },
    });
    const ver = await this.storeVersion(file!, req, doc.id, 1, actor);
    const saved = await this.prisma.vaultDocument.update({ where: { id: doc.id }, data: { currentVersionId: ver.id } });
    if (publish) this.notifyAudience(saved, 'new', u.employeeId).catch(() => undefined);
    return { id: saved.id, status: saved.status };
  }

  async update(req: any, id: number, body: any) {
    const u = req.user;
    this.assertSuper(u.role);
    const d = await this.prisma.vaultDocument.findFirst({ where: { id, companyId: u.companyId } });
    if (!d) throw new NotFoundException('Document not found');
    const data: any = { updatedByName: (await this.viewer(u)).name };
    if (body.title !== undefined) { data.title = String(body.title).trim().slice(0, 200); if (!data.title) throw new BadRequestException('Give the document a title.'); }
    if (body.description !== undefined) data.description = body.description ? String(body.description).slice(0, 500) : null;
    if (body.folderId !== undefined) {
      const f = await this.prisma.vaultFolder.findFirst({ where: { id: Number(body.folderId), companyId: u.companyId } });
      if (!f) throw new BadRequestException('Choose a folder.');
      data.folderId = f.id;
    }
    if (body.allowDownload !== undefined) data.allowDownload = body.allowDownload === true || String(body.allowDownload) === 'true';
    if (body.audience !== undefined) data.audience = this.normaliseAudience(body.audience) as any;
    if (body.reviewDate !== undefined) { data.reviewDate = this.parseDate(body.reviewDate); data.reviewNotifiedAt = null; }
    if (body.expiryDate !== undefined) data.expiryDate = this.parseDate(body.expiryDate);
    const publishNow = (body.publish === true || String(body.publish) === 'true') && d.status !== 'PUBLISHED';
    if (publishNow) { data.status = 'PUBLISHED'; data.publishedAt = d.publishedAt || new Date(); }
    const saved = await this.prisma.vaultDocument.update({ where: { id }, data });
    if (publishNow) this.notifyAudience(saved, 'new', u.employeeId).catch(() => undefined);
    return { id: saved.id, status: saved.status };
  }

  async newVersion(req: any, id: number, file: Express.Multer.File | undefined, note?: string) {
    const u = req.user;
    this.assertSuper(u.role);
    this.checkFile(file);
    const d = await this.prisma.vaultDocument.findFirst({ where: { id, companyId: u.companyId } });
    if (!d) throw new NotFoundException('Document not found');
    const last = await this.prisma.vaultDocumentVersion.findFirst({ where: { documentId: id }, orderBy: { versionNo: 'desc' } });
    const actor = (await this.viewer(u)).name;
    const ver = await this.storeVersion(file!, req, id, (last?.versionNo || 0) + 1, actor, note);
    const saved = await this.prisma.vaultDocument.update({ where: { id }, data: { currentVersionId: ver.id, updatedByName: actor } });
    if (saved.status === 'PUBLISHED') this.notifyAudience(saved, 'version', u.employeeId).catch(() => undefined);
    return { id, versionNo: ver.versionNo };
  }

  async setStatus(companyId: number, role: string, actorEmployeeId: number | null, id: number, status: 'PUBLISHED' | 'UNPUBLISHED') {
    this.assertSuper(role);
    const d = await this.prisma.vaultDocument.findFirst({ where: { id, companyId } });
    if (!d) throw new NotFoundException('Document not found');
    const saved = await this.prisma.vaultDocument.update({
      where: { id },
      data: { status, ...(status === 'PUBLISHED' && !d.publishedAt ? { publishedAt: new Date() } : {}) },
    });
    if (status === 'PUBLISHED' && d.status !== 'PUBLISHED') this.notifyAudience(saved, 'new', actorEmployeeId).catch(() => undefined);
    return { id, status };
  }

  async remove(companyId: number, role: string, id: number) {
    this.assertSuper(role);
    const d = await this.prisma.vaultDocument.findFirst({ where: { id, companyId } });
    if (!d) throw new NotFoundException('Document not found');
    // The open/download log is kept as a record; versions and stars go with the document.
    await this.prisma.$transaction([
      this.prisma.vaultStar.deleteMany({ where: { documentId: id } }),
      this.prisma.vaultDocumentVersion.deleteMany({ where: { documentId: id } }),
      this.prisma.vaultDocument.delete({ where: { id } }),
    ]);
    return { deleted: true };
  }

  async versions(companyId: number, role: string, id: number) {
    this.assertSuper(role);
    const d = await this.prisma.vaultDocument.findFirst({ where: { id, companyId } });
    if (!d) throw new NotFoundException('Document not found');
    const rows = await this.prisma.vaultDocumentVersion.findMany({ where: { documentId: id }, orderBy: { versionNo: 'desc' } });
    return rows.map(({ fileUrl, ...r }) => ({ ...r, current: r.id === d.currentVersionId }));
  }

  async accessLog(companyId: number, role: string, id: number) {
    this.assertSuper(role);
    const rows = await this.prisma.vaultAccessLog.findMany({ where: { companyId, documentId: id }, orderBy: { at: 'desc' }, take: 1000 });
    const ids = [...new Set(rows.map((r) => r.employeeId).filter(Boolean))] as number[];
    const [emps, vers] = await Promise.all([
      ids.length ? this.prisma.employee.findMany({ where: { id: { in: ids } }, select: { id: true, firstName: true, lastName: true, employeeCode: true, avatarUrl: true } }) : Promise.resolve([] as any[]),
      this.prisma.vaultDocumentVersion.findMany({ where: { documentId: id }, select: { id: true, versionNo: true } }),
    ]);
    const em = new Map(emps.map((e: any) => [e.id, e]));
    const vm = new Map(vers.map((v) => [v.id, v.versionNo]));
    return rows.map((r) => {
      const e: any = r.employeeId ? em.get(r.employeeId) : null;
      return { id: r.id, action: r.action, at: r.at, versionNo: r.versionId ? vm.get(r.versionId) ?? null : null, name: e ? `${e.firstName} ${e.lastName || ''}`.trim() : '—', code: e?.employeeCode || null, avatarUrl: e?.avatarUrl || null };
    });
  }

  // ── The file itself ─────────────────────────────────────────────────────
  async file(user: any, id: number, opts: { download?: boolean; versionId?: number }) {
    const v = await this.viewer(user);
    const d = await this.prisma.vaultDocument.findFirst({ where: { id, companyId: v.companyId } });
    if (!d) throw new NotFoundException('Document not found');
    const sup = this.isSuper(v.role);
    if (!sup && !(this.live(d) && this.matches(d.audience as any, v))) throw new NotFoundException('Document not found');
    if (opts.download && !sup && !d.allowDownload) throw new ForbiddenException('This document is view only.');
    if (opts.versionId && !sup) throw new NotFoundException('Document not found');
    const ver = await this.prisma.vaultDocumentVersion.findFirst({ where: { id: opts.versionId || d.currentVersionId || -1, documentId: id } });
    if (!ver) throw new NotFoundException('File not found');

    let bytes = await this.readFile(ver.fileUrl);
    let type = ver.mimeType || 'application/octet-stream';
    const kind = this.fileType(ver.fileName);
    // View-only documents are stamped for everyone but the Super Admin.
    const stamp = !d.allowDownload && !sup;
    if (stamp && (kind === 'pdf' || kind === 'image')) {
      const text = `${v.name} · ${new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10).split('-').reverse().join('-')}`;
      const out = await this.watermark(bytes, kind, ver.fileName, text);
      if (out) { bytes = out; type = 'application/pdf'; }
    }
    await this.prisma.vaultAccessLog.create({ data: { companyId: v.companyId, documentId: id, versionId: ver.id, employeeId: v.employeeId, action: opts.download ? 'DOWNLOAD' : 'OPEN' } });
    const name = type === 'application/pdf' && kind === 'image' ? ver.fileName.replace(/\.[^.]+$/, '.pdf') : ver.fileName;
    return { bytes, type, fileName: name.replace(/[^\w.\- ]+/g, '_') };
  }

  private async readFile(url: string): Promise<Buffer> {
    if (isIkUrl(url)) {
      const got = await axios.get(signIkUrl(url), { responseType: 'arraybuffer', timeout: 60000, validateStatus: () => true });
      if (got.status >= 400) throw new BadRequestException('Could not read the file.');
      return Buffer.from(got.data);
    }
    const local = String(url as any).match(/\/uploads\/(.+)$/);
    if (local) {
      const p = join(process.cwd(), 'uploads', decodeURIComponent(local[1]));
      if (fs.existsSync(p)) return fs.readFileSync(p);
    }
    const got = await axios.get(String(url as any), { responseType: 'arraybuffer', timeout: 60000, validateStatus: () => true });
    if (got.status >= 400) throw new BadRequestException('Could not read the file.');
    return Buffer.from(got.data);
  }

  /** Faint diagonal name + date across every page. Images become a one-page PDF. */
  private async watermark(bytes: Buffer, kind: 'pdf' | 'image', fileName: string, text: string): Promise<Buffer | null> {
    try {
      const { PDFDocument, rgb, degrees, StandardFonts } = require('pdf-lib');
      let pdf: any;
      if (kind === 'pdf') {
        pdf = await PDFDocument.load(bytes, { ignoreEncryption: true });
      } else {
        const ext = fileName.toLowerCase().split('.').pop();
        if (!['png', 'jpg', 'jpeg'].includes(ext || '')) return null;
        pdf = await PDFDocument.create();
        const img = ext === 'png' ? await pdf.embedPng(bytes) : await pdf.embedJpg(bytes);
        const page = pdf.addPage([img.width, img.height]);
        page.drawImage(img, { x: 0, y: 0, width: img.width, height: img.height });
      }
      const font = await pdf.embedFont(StandardFonts.HelveticaBold);
      const t = text.replace(/[^\x20-\x7E]/g, '-');
      for (const page of pdf.getPages()) {
        const { width, height } = page.getSize();
        const size = Math.max(16, Math.min(48, width / 14));
        const w = font.widthOfTextAtSize(t, size);
        // Centred, rising at 35°.
        const a = (35 * Math.PI) / 180;
        page.drawText(t, {
          x: width / 2 - (w / 2) * Math.cos(a), y: height / 2 - (w / 2) * Math.sin(a),
          size, font, color: rgb(0.39, 0.45, 0.55), opacity: 0.18, rotate: degrees(35),
        });
        page.drawText(t, { x: 20, y: 12, size: 7, font, color: rgb(0.39, 0.45, 0.55), opacity: 0.6 });
      }
      return Buffer.from(await pdf.save());
    } catch (e: any) {
      this.logger.warn(`Watermark failed for ${fileName}: ${e?.message}`);
      return null;
    }
  }

  // ── Notifications ───────────────────────────────────────────────────────
  private async notifyAudience(d: { id: number; companyId: number; title: string; audience: any }, why: 'new' | 'version', actorEmployeeId: number | null) {
    const a = this.normaliseAudience(d.audience);
    const people = (await this.everyoneShaped(d.companyId)).filter((v) => this.matches(a, v)).map((v) => v.employeeId);
    if (!people.length) return;
    await this.notifications.notifyEmployees(people, {
      companyId: d.companyId,
      title: why === 'new' ? 'New document in Document Vault' : 'Document updated in Document Vault',
      message: why === 'new' ? `"${d.title}" has been shared with you.` : `A new version of "${d.title}" is available.`,
      type: 'INFO',
      linkUrl: `/vault/doc/${d.id}`,
      excludeEmployeeId: actorEmployeeId,
    });
  }

  /** Hourly: remind the Super Admin once when a document's review date arrives. */
  onModuleInit() {
    this.timer = setInterval(() => this.reviewSweep().catch((e) => this.logger.warn(`Review sweep: ${e?.message}`)), 60 * 60 * 1000);
  }
  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }
  private async reviewSweep() {
    const due = await this.prisma.vaultDocument.findMany({
      where: { reviewDate: { lte: new Date() }, reviewNotifiedAt: null, status: { not: 'UNPUBLISHED' } },
      select: { id: true, companyId: true, title: true },
    });
    for (const d of due) {
      const admins = await this.prisma.employee.findMany({ where: { companyId: d.companyId, user: { role: 'SUPERADMIN', status: 'ACTIVE' } }, select: { id: true } });
      await this.notifications.notifyEmployees(admins.map((a) => a.id), {
        companyId: d.companyId, title: 'Document due for review', message: `"${d.title}" has reached its review date.`, type: 'ACTION_REQUIRED', linkUrl: '/vault/manage',
      });
      await this.prisma.vaultDocument.update({ where: { id: d.id }, data: { reviewNotifiedAt: new Date() } });
    }
  }
}
