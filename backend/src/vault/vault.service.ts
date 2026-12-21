import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import * as fs from 'fs';
import { join } from 'path';
import axios from 'axios';
import { Prisma } from '@prisma/client';
import { AiService } from '../ai/ai.service';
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
  /** "Only me" (16 Dec 2026): private to the person who set it (ownerId); nobody else in the audience. */
  onlyMe?: boolean;
  ownerId?: number | null;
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
  avatarUrl?: string | null;
  code?: string | null;
  designation?: string | null;
  department?: string | null;
};

const DEFAULT_FOLDERS = [
  { name: 'Company Policy', color: 'blue' },
  { name: 'HR Policy', color: 'purple' },
  { name: 'BOM Verification', color: 'green' },
  { name: 'SOPs & Forms', color: 'yellow' },
];
// File types the Vault accepts (16 Dec 2026: networking-company types added).
// Programs and scripts (.exe, .msi, .bat, .cmd, .ps1, .sh, .apk, .dmg, .js, .vbs, .jar) are never allowed.
export const VAULT_EXTENSIONS = [
  '.pdf', '.doc', '.docx', '.xls', '.xlsx', '.ppt', '.pptx', '.png', '.jpg', '.jpeg', '.webp',
  '.gif', '.svg', '.heic',
  '.txt', '.md', '.rtf', '.log', '.cfg', '.conf', '.ini', '.json', '.xml', '.yaml', '.yml', '.csv',
  '.zip', '.rar', '.7z', '.tar', '.gz',
  '.vsdx', '.vsd', '.drawio', '.pkt', '.pcap', '.pcapng', '.eml', '.msg',
];
/** Text files the Vault shows as text (preview, card and search). */
export const VAULT_TEXT_EXT = ['txt', 'md', 'rtf', 'log', 'cfg', 'conf', 'ini', 'json', 'xml', 'yaml', 'yml'];
/** Archives and packet captures may be up to 100 MB; everything else 25 MB. */
const VAULT_BIG_EXT = ['zip', 'rar', '7z', 'tar', 'gz', 'pcap', 'pcapng'];
export const VAULT_MAX_BYTES = 100 * 1024 * 1024;
const VAULT_STD_BYTES = 25 * 1024 * 1024;
/** Types the Vault can show inside the app; anything else can only be downloaded. */
const VAULT_VIEWABLE_EXT = ['pdf', 'docx', 'xlsx', 'xls', 'csv', 'pptx', 'png', 'jpg', 'jpeg', 'webp', 'gif', ...VAULT_TEXT_EXT];
const DAY = 86400000;

/** Note on versions saved with Ctrl+S while the editor is still open. */
const OO_FORCE_NOTE = '(saved while editing)';

@Injectable()
export class VaultService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(VaultService.name);
  private timer: NodeJS.Timeout | null = null;

  constructor(private prisma: PrismaService, private notifications: NotificationsService, private ai: AiService) {}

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
    if (a?.onlyMe) return !!v.employeeId && v.employeeId === a.ownerId;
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
    if (a.onlyMe) return { onlyMe: true, ownerId: Number(a.ownerId) || null };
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
      select: {
        id: true, firstName: true, lastName: true, employeeCode: true, avatarUrl: true,
        departmentId: true, designationId: true, isProjectManager: true, userId: true,
        user: { select: { role: true } },
        designation: { select: { name: true } },
        department: { select: { name: true } },
      },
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
      avatarUrl: e.avatarUrl || null,
      code: e.employeeCode || null,
      designation: e.designation?.name || null,
      department: e.department?.name || null,
    }));
  }

  async audienceCount(companyId: number, role: string, raw: any, folderId?: number) {
    this.assertSuper(role);
    const a = this.normaliseAudience(raw);
    const all = await this.everyoneShaped(companyId);
    if (a.onlyMe) return { count: 1, total: all.length, folderCount: 1 }; // just you
    const fm = folderId ? await this.folderMap(companyId) : null;
    // With a folder: only people that folder (and its parents) reaches can see it.
    const inFolder = fm && fm.has(folderId!) ? all.filter((v) => this.folderReaches(folderId!, v, fm)) : all;
    return { count: inFolder.filter((v) => this.matches(a, v)).length, total: all.length, folderCount: inFolder.length };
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

  /** Audience type, summary label, headcount, and avatar preview for the Vault tables. */
  private async audienceSummaries(companyId: number, docs: { id: number; audience: any; folderId?: number }[], preloadedEveryone?: Viewer[], fm?: Map<number, any>) {
    const [deps, des, projs] = await Promise.all([
      this.prisma.department.findMany({ where: { companyId }, select: { id: true, name: true } }),
      this.prisma.designation.findMany({ where: { companyId }, select: { id: true, name: true } }),
      this.prisma.project.findMany({ where: { companyId }, select: { id: true, name: true } }),
    ]);
    const dn = new Map(deps.map((d) => [d.id, d.name]));
    const gn = new Map(des.map((d) => [d.id, d.name]));
    const pn = new Map(projs.map((d) => [d.id, d.name]));
    const everyone = preloadedEveryone ?? (await this.everyoneShaped(companyId));
    const out = new Map<number, { type: string; label: string; count: number; preview: { id: number; name: string; avatarUrl: string | null }[] }>();
    const title = (r: string) => r.charAt(0) + r.slice(1).toLowerCase().replace(/_/g, ' ');
    for (const d of docs) {
      const a = this.normaliseAudience(d.audience);
      // A document reaches only people its folders reach too (16 Dec 2026).
      const matched = everyone
        .filter((v) => this.matches(a, v) && (!fm || d.folderId == null || this.folderReaches(d.folderId, v, fm)))
        .sort((x, y) => x.name.localeCompare(y.name));

      let type = 'Everyone';
      const parts: string[] = [];
      if (a.onlyMe) {
        type = 'Only me';
        parts.push('Only me');
      } else if (a.everyone) {
        parts.push('Everyone');
      } else {
        const hasDept = !!a.departmentIds?.length;
        const hasPm = !!a.allPMs || !!a.pmIds?.length || !!a.projectIds?.length;
        const hasPeople = !!a.employeeIds?.length;
        const hasOther = !!a.designationIds?.length || !!a.roles?.length;
        const activeCount = Number(hasDept) + Number(hasPm) + Number(hasPeople) + Number(hasOther);
        if (activeCount === 1) {
          if (hasDept) type = 'Departments';
          else if (hasPm) type = 'Project Managers';
          else if (hasPeople) type = 'Named people';
          else type = 'Custom';
        } else {
          type = 'Custom';
        }

        const names = (ids: number[] | undefined, m: Map<number, string>) => (ids || []).map((i) => m.get(i)).filter(Boolean) as string[];
        const short = (xs: string[], one: string, many: string) => (xs.length <= 2 ? xs.join(', ') : `${xs.length} ${many}`) || (xs.length ? one : '');
        const dd = names(a.departmentIds, dn); if (dd.length) parts.push(short(dd, 'department', 'departments'));
        const gg = names(a.designationIds, gn); if (gg.length) parts.push(short(gg, 'designation', 'designations'));
        if (a.roles?.length) parts.push(short(a.roles.map(title), 'role', 'roles'));
        if (a.allPMs) parts.push('All PMs');
        const pp = names(a.projectIds, pn); if (pp.length) parts.push(pp.length <= 1 ? `PMs of ${pp[0]}` : `PMs of ${pp.length} projects`);
        if (a.pmIds?.length) parts.push(`${a.pmIds.length} ${a.pmIds.length === 1 ? 'PM' : 'PMs'}`);
        if (a.employeeIds?.length) {
          if (type === 'Named people' && matched.length > 0 && matched.length <= 2) {
            parts.push(matched.map((m) => m.name).join(', '));
          } else {
            parts.push(`${a.employeeIds.length} ${a.employeeIds.length === 1 ? 'person' : 'people'}`);
          }
        }
      }

      const preview = matched
        .filter((v) => v.employeeId != null)
        .slice(0, 3)
        .map((v) => ({ id: v.employeeId!, name: v.name, avatarUrl: v.avatarUrl || null }));

      out.set(d.id, {
        type,
        label: parts.join(' + ') || 'Everyone',
        count: matched.length,
        preview,
      });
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
    const sup = this.isSuper(user.role);
    const v = await this.viewer(user);
    const fm = await this.folderMap(user.companyId);
    const all = [...fm.values()].sort((a, b) => (a.sortOrder - b.sortOrder) || (a.id - b.id));
    // Readers see only folders whose whole chain is open to them (16 Dec 2026).
    const folders = sup ? all : all.filter((f) => this.folderOpen(f.id, v, fm));
    const docs = sup
      ? await this.prisma.vaultDocument.findMany({ where: { companyId: user.companyId }, select: { id: true, folderId: true } })
      : await this.visibleDocs(v);
    const shown = new Set(folders.map((f) => f.id));
    let sums = new Map<number, any>();
    if (sup) {
      // A folder's audience label/count is what it effectively reaches (its whole chain).
      const everyone = await this.everyoneShaped(user.companyId);
      const base = await this.audienceSummaries(user.companyId, folders.map((f) => ({ id: f.id, audience: f.audience ?? { everyone: true } })), everyone);
      for (const f of folders) {
        const b = base.get(f.id)!;
        const reach = everyone.filter((p) => this.folderReaches(f.id, p, fm));
        sums.set(f.id, { ...b, label: f.audience == null ? (f.parentId ? 'Same as parent folder' : 'Everyone') : b.label, count: reach.length, preview: reach.slice(0, 3).map((p) => ({ id: p.employeeId, name: p.name, avatarUrl: p.avatarUrl || null })), inherited: f.audience == null });
      }
    }
    return folders.map((f) => {
      const sub = [f.id, ...this.descendants(f.id, fm)].filter((id) => shown.has(id));
      return {
        ...f,
        parentId: f.parentId && shown.has(f.parentId) ? f.parentId : (sup ? f.parentId : null),
        depth: this.depthOf(f.id, fm),
        path: this.chain(f.id, fm).reverse().map((x) => ({ id: x.id, name: x.name })),
        count: docs.filter((d) => d.folderId === f.id).length,
        totalCount: docs.filter((d) => sub.includes(d.folderId)).length,
        subfolderCount: folders.filter((x) => x.parentId === f.id).length,
        audience: sup ? f.audience : undefined,
        audienceSummary: sup ? sums.get(f.id) : undefined,
      };
    });
  }

  /** Folder audience from a request: null / 'inherit' = same as parent. */
  private folderAudienceIn(raw: any, user?: any, before?: any): any {
    if (raw === undefined) return undefined;
    if (raw === null || raw === 'inherit' || raw?.inherit) return null;
    return this.withOwner(this.normaliseAudience(raw), user, before);
  }

  /** No two folders with the same name side by side (same parent), ignoring case (16 Dec 2026). */
  private async assertUniqueFolderName(companyId: number, name: string, parentId: number | null, exceptId?: number) {
    const clash = await this.prisma.vaultFolder.findFirst({
      where: { companyId, parentId: parentId ?? null, name: { equals: name.trim(), mode: 'insensitive' }, ...(exceptId ? { id: { not: exceptId } } : {}) },
      select: { id: true },
    });
    if (clash) throw new BadRequestException(`A folder called "${name.trim()}" already exists here. Pick another name.`);
  }

  /** "Only me": the owner is whoever set it (kept when someone else re-saves it). */
  private withOwner(a: VaultAudience, user?: any, before?: any): VaultAudience {
    if (!a.onlyMe) return a;
    const prev = this.normaliseAudience(before);
    return { onlyMe: true, ownerId: prev.onlyMe && prev.ownerId ? prev.ownerId : (user?.employeeId ?? a.ownerId ?? null) };
  }

  async createFolder(companyId: number, role: string, body: { name?: string; color?: string; parentId?: number | null; audience?: any }, actor?: any) {
    this.assertSuper(role);
    const name = String(body?.name || '').trim().slice(0, 80);
    if (!name) throw new BadRequestException('Give the folder a name.');
    const parentId = body?.parentId ? Number(body.parentId) : null;
    if (parentId) {
      const fm = await this.folderMap(companyId);
      if (!fm.has(parentId)) throw new BadRequestException('Choose a valid parent folder.');
      if (this.depthOf(parentId, fm) >= 3) throw new BadRequestException('Folders can go 3 levels deep at most.');
    }
    await this.assertUniqueFolderName(companyId, name, parentId);
    const audience = this.folderAudienceIn(body?.audience, actor);
    const last = await this.prisma.vaultFolder.findFirst({ where: { companyId }, orderBy: { sortOrder: 'desc' } });
    const created = await this.prisma.vaultFolder.create({
      data: { companyId, name, color: body?.color || 'blue', sortOrder: (last?.sortOrder || 0) + 1, parentId, audience: audience ?? undefined },
    });
    if (actor) this.audienceText(companyId, created.audience, true).then((aud) => this.audit(actor, { action: 'FOLDER_CREATE', targetType: 'FOLDER', targetId: created.id, targetName: created.name, folderId: created.id, details: `Audience: ${aud}` })).catch(() => undefined);
    return created;
  }

  async updateFolder(companyId: number, role: string, id: number, body: { name?: string; color?: string; sortOrder?: number; isActive?: boolean; parentId?: number | null; audience?: any }, actor?: any) {
    this.assertSuper(role);
    const f = await this.prisma.vaultFolder.findFirst({ where: { id, companyId } });
    if (!f) throw new NotFoundException('Folder not found');
    const name = body.name !== undefined ? String(body.name).trim().slice(0, 80) : f.name;
    if (!name) throw new BadRequestException('Give the folder a name.');
    const isActive = body.isActive !== undefined ? !!body.isActive : f.isActive;
    const data: any = { name, color: body.color ?? f.color, sortOrder: body.sortOrder ?? f.sortOrder, isActive };
    if (body.parentId !== undefined) {
      const parentId = body.parentId ? Number(body.parentId) : null;
      if (parentId) {
        const fm = await this.folderMap(companyId);
        if (!fm.has(parentId)) throw new BadRequestException('Choose a valid parent folder.');
        if (parentId === id || this.descendants(id, fm).has(parentId)) throw new BadRequestException('A folder cannot go inside itself or its own sub-folder.');
        if (this.depthOf(parentId, fm) + this.subtreeHeight(id, fm) > 3) throw new BadRequestException('Folders can go 3 levels deep at most.');
      }
      data.parentId = parentId;
    }
    if (name.toLowerCase() !== f.name.toLowerCase() || data.parentId !== undefined) {
      await this.assertUniqueFolderName(companyId, name, data.parentId !== undefined ? data.parentId : f.parentId, id);
    }
    const aud = this.folderAudienceIn(body.audience, actor, f.audience);
    if (aud !== undefined) data.audience = aud === null ? Prisma.DbNull : aud;
    const fmBefore = actor ? await this.folderMap(companyId) : null;
    const saved = await this.prisma.vaultFolder.update({ where: { id }, data });
    if (actor) this.auditFolderChanges(actor, f, saved, fmBefore!).catch(() => undefined);
    return saved;
  }

  private async auditFolderChanges(actor: any, before: any, after: any, fmBefore: Map<number, any>) {
    const base = { targetType: 'FOLDER' as const, targetId: after.id, targetName: after.name, folderId: after.id };
    if (before.name !== after.name) this.audit(actor, { ...base, action: 'FOLDER_RENAME', details: `"${before.name}" → "${after.name}"` });
    if ((before.parentId ?? null) !== (after.parentId ?? null)) {
      const fmAfter = await this.folderMap(actor.companyId);
      const p = (fid: number | null, fm: Map<number, any>) => (fid ? this.chain(fid, fm).reverse().map((f) => f.name).join(' › ') : 'Top level');
      this.audit(actor, { ...base, action: 'FOLDER_MOVE', details: `${p(before.parentId, fmBefore)} → ${p(after.parentId, fmAfter)}` });
    }
    if (JSON.stringify(before.audience ?? null) !== JSON.stringify(after.audience ?? null)) {
      const [from, to] = await Promise.all([this.audienceText(actor.companyId, before.audience, true), this.audienceText(actor.companyId, after.audience, true)]);
      this.audit(actor, { ...base, action: 'FOLDER_AUDIENCE', details: `${from} → ${to}` });
    }
    if (before.isActive !== after.isActive) this.audit(actor, { ...base, action: after.isActive ? 'FOLDER_ACTIVE' : 'FOLDER_INACTIVE', details: after.isActive ? 'Visible to its audience again' : 'Hidden from everyone but the Super Admin' });
  }

  async deleteFolder(companyId: number, role: string, id: number, actor?: any) {
    this.assertSuper(role);
    const f = await this.prisma.vaultFolder.findFirst({ where: { id, companyId } });
    if (!f) throw new NotFoundException('Folder not found');
    const kids = await this.prisma.vaultFolder.count({ where: { companyId, parentId: id } });
    if (kids) throw new BadRequestException(`Move or delete the ${kids} sub-folder${kids === 1 ? '' : 's'} in "${f.name}" first.`);
    const n = await this.prisma.vaultDocument.count({ where: { folderId: id } });
    if (n) throw new BadRequestException(`Move or delete the ${n} document${n === 1 ? '' : 's'} in "${f.name}" first.`);
    const fmDel = actor ? await this.folderMap(companyId) : null;
    const where = fmDel ? this.chain(id, fmDel).reverse().map((x) => x.name).join(' › ') : null;
    await this.prisma.vaultFolder.delete({ where: { id } });
    if (actor) this.audit(actor, { action: 'FOLDER_DELETE', targetType: 'FOLDER', targetId: id, targetName: f.name, path: where });
    return { deleted: true };
  }

  // ── Sub-folders and folder audience (16 Dec 2026) ───────────────────────
  private async folderMap(companyId: number) {
    const all = await this.prisma.vaultFolder.findMany({ where: { companyId } });
    return new Map(all.map((f) => [f.id, f]));
  }

  /** The folder and every folder above it, nearest first (cycle-safe). */
  private chain(id: number, fm: Map<number, any>) {
    const out: any[] = [];
    const seen = new Set<number>();
    let cur = fm.get(id);
    while (cur && !seen.has(cur.id) && out.length < 10) {
      out.push(cur); seen.add(cur.id);
      cur = cur.parentId ? fm.get(cur.parentId) : null;
    }
    return out;
  }

  /** Open to this person: every level active, and they match every level's audience. */
  private folderOpen(id: number, v: Viewer, fm: Map<number, any>) {
    const c = this.chain(id, fm);
    if (!c.length) return false;
    return c.every((f) => f.isActive && (f.audience == null || this.matches(this.normaliseAudience(f.audience), v)));
  }

  /** Audience only (ignores Active): who the folder is meant for, through its chain. */
  private folderReaches(id: number, v: Viewer, fm: Map<number, any>) {
    return this.chain(id, fm).every((f) => f.audience == null || this.matches(this.normaliseAudience(f.audience), v));
  }

  private depthOf(id: number, fm: Map<number, any>) { return this.chain(id, fm).length; }

  /** How many levels the folder's own subtree goes down (1 = no sub-folders). */
  private subtreeHeight(id: number, fm: Map<number, any>, guard = 0): number {
    if (guard > 10) return 1;
    const kids = [...fm.values()].filter((f) => f.parentId === id);
    return 1 + (kids.length ? Math.max(...kids.map((k) => this.subtreeHeight(k.id, fm, guard + 1))) : 0);
  }

  private descendants(id: number, fm: Map<number, any>) {
    const out = new Set<number>();
    const walk = (pid: number) => { for (const f of fm.values()) if (f.parentId === pid && !out.has(f.id)) { out.add(f.id); walk(f.id); } };
    walk(id);
    return out;
  }

  /** A reader may open this document: live, their folder chain is open, and they match it. */
  private async docOpenTo(d: any, v: Viewer) {
    if (!(this.live(d) && this.matches(d.audience as any, v))) return false;
    return this.folderOpen(d.folderId, v, await this.folderMap(v.companyId));
  }

  /** Everyone who can see a folder (Super Admin: "Who can see this folder"). */
  async folderAudienceMembers(companyId: number, role: string, id: number) {
    this.assertSuper(role);
    const fm = await this.folderMap(companyId);
    const f = fm.get(id);
    if (!f) throw new NotFoundException('Folder not found');
    const everyone = await this.everyoneShaped(companyId);
    const users = everyone.filter((v) => v.employeeId != null && this.folderOpen(id, v, fm)).sort((a, b) => a.name.localeCompare(b.name));
    return {
      id, name: f.name,
      path: this.chain(id, fm).reverse().map((x) => x.name),
      count: users.length,
      users: users.map((v) => ({ id: v.employeeId!, name: v.name, code: v.code || null, avatarUrl: v.avatarUrl || null, designation: v.designation || null, department: v.department || null })),
    };
  }

  // ── Audit (16 Dec 2026) ─────────────────────────────────────────────────
  static readonly AUDIT_DAYS = 30;

  /** Record one Vault action. Never blocks or breaks the action itself. */
  private audit(user: any, e: { action: string; targetType: 'DOCUMENT' | 'FOLDER'; targetId?: number | null; targetName?: string | null; folderId?: number | null; path?: string | null; details?: string | null }) {
    (async () => {
      const companyId = user?.companyId;
      if (!companyId) return;
      let actorId: number | null = user?.employeeId ?? null;
      let actorName: string | null = null;
      const emp = await this.prisma.employee.findFirst({
        where: actorId ? { id: actorId } : { userId: user?.sub ?? -1 },
        select: { id: true, firstName: true, lastName: true },
      });
      if (emp) { actorId = emp.id; actorName = `${emp.firstName} ${emp.lastName || ''}`.trim(); }
      else actorName = user?.email || null;
      let path = e.path ?? null;
      if (path == null && e.folderId) {
        const fm = await this.folderMap(companyId);
        path = this.chain(e.folderId, fm).reverse().map((f) => f.name).join(' › ') || null;
      }
      await this.prisma.vaultAuditLog.create({
        data: {
          companyId, actorId, actorName, action: e.action, targetType: e.targetType,
          targetId: e.targetId ?? null, targetName: e.targetName ? String(e.targetName).slice(0, 250) : null,
          path, details: e.details ? String(e.details).slice(0, 2000) : null,
        },
      });
    })().catch((err) => this.logger.warn(`Vault audit (${e.action}): ${err?.message}`));
  }

  /** "Everyone", "HR + 2 people", … for audit details. */
  private async audienceText(companyId: number, raw: any, isFolder = false) {
    if (isFolder && raw == null) return 'Same as parent folder';
    const sums = await this.audienceSummaries(companyId, [{ id: 1, audience: raw ?? { everyone: true } }]);
    return sums.get(1)?.label || 'Everyone';
  }

  /** Super Admin: the audit list, newest first, with filters (30 days kept). */
  async auditList(user: any, q: { from?: string; to?: string; actorId?: string; action?: string; type?: string; search?: string; page?: string; size?: string }) {
    this.assertSuper(user.role);
    const where: any = { companyId: user.companyId };
    const at: any = {};
    if (q.from && !isNaN(Date.parse(q.from))) at.gte = new Date(q.from);
    if (q.to && !isNaN(Date.parse(q.to))) at.lte = new Date(q.to);
    if (Object.keys(at).length) where.at = at;
    if (q.actorId) where.actorId = Number(q.actorId);
    if (q.action) where.action = { in: String(q.action).split(',').map((a) => a.trim().toUpperCase()).filter(Boolean) };
    if (q.type) where.targetType = String(q.type).toUpperCase();
    const sq = String(q.search || '').trim();
    if (sq) where.OR = [
      { targetName: { contains: sq, mode: 'insensitive' } },
      { actorName: { contains: sq, mode: 'insensitive' } },
      { path: { contains: sq, mode: 'insensitive' } },
      { details: { contains: sq, mode: 'insensitive' } },
    ];
    const size = Math.min(5000, Math.max(1, Number(q.size) || 50));
    const page = Math.max(1, Number(q.page) || 1);
    const [total, rows, actors] = await Promise.all([
      this.prisma.vaultAuditLog.count({ where }),
      this.prisma.vaultAuditLog.findMany({ where, orderBy: { at: 'desc' }, skip: (page - 1) * size, take: size }),
      this.prisma.vaultAuditLog.findMany({ where: { companyId: user.companyId }, distinct: ['actorId'], select: { actorId: true, actorName: true } }),
    ]);
    const ids = [...new Set(rows.map((r) => r.actorId).filter(Boolean))] as number[];
    const avatars = ids.length ? await this.prisma.employee.findMany({ where: { id: { in: ids } }, select: { id: true, avatarUrl: true } }) : [];
    const am = new Map(avatars.map((a) => [a.id, a.avatarUrl]));
    return {
      total, page, size, keptDays: VaultService.AUDIT_DAYS,
      rows: rows.map((r) => ({ ...r, actorAvatarUrl: r.actorId ? am.get(r.actorId) || null : null })),
      people: actors.filter((a) => a.actorId).map((a) => ({ id: a.actorId!, name: a.actorName || `#${a.actorId}` })).sort((a, b) => a.name.localeCompare(b.name)),
    };
  }

  /** Delete audit rows older than 30 days (runs hourly with the review sweep). */
  private async auditCleanup() {
    const cut = new Date(Date.now() - VaultService.AUDIT_DAYS * DAY);
    const r = await this.prisma.vaultAuditLog.deleteMany({ where: { at: { lt: cut } } });
    if (r.count) this.logger.log(`Vault audit: removed ${r.count} entries older than ${VaultService.AUDIT_DAYS} days`);
  }

  // ── What a reader sees ──────────────────────────────────────────────────
  private live(d: { status: string; expiryDate: Date | null }) {
    return d.status === 'PUBLISHED' && (!d.expiryDate || d.expiryDate.getTime() + DAY > Date.now());
  }

  /** MIRA Assistant (21 Dec 2026): the published documents this person can already open, with their text. Read-only. */
  async assistantDocs(user: any): Promise<{ id: number; title: string; text: string }[]> {
    const v = await this.viewer(user);
    const docs = await this.visibleDocs(v);
    const vIds = docs.map((d) => d.currentVersionId).filter((x): x is number => !!x);
    if (!vIds.length) return [];
    const vers = await this.prisma.vaultDocumentVersion.findMany({ where: { id: { in: vIds } }, select: { id: true, contentText: true } });
    const txt = new Map(vers.map((x) => [x.id, x.contentText || '']));
    return docs.map((d) => ({ id: d.id, title: d.title, text: [d.description || '', txt.get(d.currentVersionId || 0) || ''].join('\n').slice(0, 60000) })).filter((d) => d.text.trim() || d.title);
  }

  private async visibleDocs(v: Viewer) {
    const fm = await this.folderMap(v.companyId);
    const activeIds = [...fm.keys()].filter((id) => this.folderOpen(id, v, fm));
    if (!activeIds.length) return [];
    const docs = await this.prisma.vaultDocument.findMany({
      where: { companyId: v.companyId, status: 'PUBLISHED', folderId: { in: activeIds } },
      orderBy: { updatedAt: 'desc' },
    });
    return docs.filter((d) => this.live(d) && this.matches(d.audience as any, v));
  }

  private async shape(docs: any[], employeeId: number | null) {
    if (!docs.length) return [];
    const versionIds = docs.map((d) => d.currentVersionId).filter(Boolean) as number[];
    const [versions, folders, stars, acks] = await Promise.all([
      this.prisma.vaultDocumentVersion.findMany({ where: { id: { in: versionIds } } }),
      this.prisma.vaultFolder.findMany({ where: { id: { in: [...new Set(docs.map((d) => d.folderId))] } } }),
      employeeId ? this.prisma.vaultStar.findMany({ where: { employeeId, documentId: { in: docs.map((d) => d.id) } } }) : Promise.resolve([]),
      employeeId ? this.prisma.vaultAcknowledgment.findMany({ where: { employeeId, documentId: { in: docs.map((d) => d.id) } } }) : Promise.resolve([]),
    ]);
    const vm = new Map(versions.map((x) => [x.id, x]));
    const fm = new Map(folders.map((x) => [x.id, x]));
    const starred = new Set(stars.map((s: any) => s.documentId));
    const ackSet = new Set(acks.map((a: any) => `${a.documentId}:${a.versionNo}`));
    return docs.map((d) => {
      const ver = d.currentVersionId ? vm.get(d.currentVersionId) : null;
      const verNo = ver?.versionNo || 1;
      const f = fm.get(d.folderId);
      return {
        id: d.id, title: d.title, description: d.description, folderId: d.folderId,
        folder: f ? { id: f.id, name: f.name, color: f.color, isActive: f.isActive } : null,
        allowDownload: d.allowDownload,
        version: ver ? { no: ver.versionNo, fileName: ver.fileName, mimeType: ver.mimeType, sizeBytes: ver.sizeBytes, uploadedAt: ver.uploadedAt, uploadedByName: ver.uploadedByName } : null,
        fileType: this.fileType(ver?.fileName),
        updatedAt: ver?.uploadedAt || d.updatedAt,
        updatedByName: ver?.uploadedByName || d.updatedByName || d.createdByName,
        publishedAt: d.publishedAt,
        isNew: !!d.publishedAt && Date.now() - new Date(ver?.uploadedAt || d.publishedAt).getTime() < 30 * DAY,
        starred: starred.has(d.id),
        isPinned: !!d.isPinned,
        pinnedAt: d.pinnedAt || null,
        isNotice: !!d.isNotice,
        requireAck: !!d.requireAck,
        noticeMessage: d.noticeMessage || null,
        acknowledged: ackSet.has(`${d.id}:${verNo}`),
      };
    });
  }

  fileType(name?: string | null): 'pdf' | 'word' | 'excel' | 'ppt' | 'image' | 'text' | 'archive' | 'file' {
    const e = String(name || '').toLowerCase().split('.').pop() || '';
    if (VAULT_TEXT_EXT.includes(e)) return 'text';
    if (['zip', 'rar', '7z', 'tar', 'gz'].includes(e)) return 'archive';
    if (e === 'pdf') return 'pdf';
    if (['doc', 'docx'].includes(e)) return 'word';
    if (['xls', 'xlsx', 'csv'].includes(e)) return 'excel';
    if (['ppt', 'pptx'].includes(e)) return 'ppt';
    if (['png', 'jpg', 'jpeg', 'webp', 'gif'].includes(e)) return 'image';
    return 'file';
  }

  async list(user: any, q: { folderId?: string; view?: string; search?: string }) {
    const v = await this.viewer(user);
    // Super Admins see every document across My Vault, Folders, Recent, and Starred regardless of audience.
    const accessibleDocs = () =>
      this.isSuper(v.role)
        ? this.prisma.vaultDocument.findMany({ where: { companyId: v.companyId }, orderBy: { updatedAt: 'desc' } })
        : this.visibleDocs(v);

    let docs: any[];
    if (q.view === 'recent') {
      const logs = await this.prisma.vaultAccessLog.findMany({ where: { companyId: v.companyId, employeeId: v.employeeId ?? -1 }, orderBy: { at: 'desc' }, take: 300, select: { documentId: true } });
      const order = [...new Set(logs.map((l) => l.documentId))].slice(0, 50);
      const vis = new Map((await accessibleDocs()).map((d) => [d.id, d]));
      docs = order.map((id) => vis.get(id)).filter(Boolean);
    } else if (q.view === 'starred') {
      const stars = await this.prisma.vaultStar.findMany({ where: { employeeId: v.employeeId ?? -1 }, orderBy: { createdAt: 'desc' } });
      const vis = new Map((await accessibleDocs()).map((d) => [d.id, d]));
      docs = stars.map((s) => vis.get(s.documentId)).filter(Boolean);
    } else {
      docs = await accessibleDocs();
    }
    if (q.folderId) docs = docs.filter((d) => d.folderId === Number(q.folderId));
    const s = String(q.search || '').trim().toLowerCase();
    if (!s) return this.shape(docs, v.employeeId);
    // Title / description, or the text inside the current version of the file (16 Dec 2026).
    const inFile = new Map<number, string>();
    if (s.length >= 2) {
      const verIds = docs.map((d) => d.currentVersionId).filter(Boolean) as number[];
      const hits = verIds.length ? await this.prisma.vaultDocumentVersion.findMany({
        where: { id: { in: verIds }, contentText: { contains: s, mode: 'insensitive' } },
        select: { id: true, contentText: true },
      }) : [];
      for (const h of hits) inFile.set(h.id, this.snippet(h.contentText || '', s) || '');
    }
    const byTitle = (d: any) => `${d.title} ${d.description || ''}`.toLowerCase().includes(s);
    docs = docs.filter((d) => byTitle(d) || (d.currentVersionId && inFile.has(d.currentVersionId)));
    // Title matches first, then matches inside the file.
    docs.sort((a, b) => Number(byTitle(b)) - Number(byTitle(a)));
    const shaped = await this.shape(docs, v.employeeId);
    return shaped.map((x: any, i: number) => {
      const d = docs[i];
      const snip = !byTitle(d) && d.currentVersionId ? inFile.get(d.currentVersionId) : null;
      return snip != null ? { ...x, matchIn: 'content', matchSnippet: snip } : { ...x, matchIn: 'title' };
    });
  }

  /**
   * Dashboard card + header badge (15 Dec 2026): documents meant for me that
   * were published or got a new version in the last 14 days, newest first,
   * each marked opened / not opened (by me, since that version went up).
   */
  /**
   * "Suggested for you" on Vault Home (16 Dec 2026), at most 6:
   *  1. notices waiting for my acknowledgment (current version not acknowledged);
   *  2. docs new or updated in the last 14 days that are shared with my department
   *     and that I haven't opened since.
   */
  async suggested(user: any) {
    const v = await this.viewer(user);
    if (v.employeeId == null) return [];
    const docs = (await this.visibleDocs(v)).filter((d) => d.publishedAt);
    if (!docs.length) return [];
    const ids = docs.map((d) => d.id);
    const [versions, acks, opens] = await Promise.all([
      this.prisma.vaultDocumentVersion.findMany({ where: { id: { in: docs.map((d) => d.currentVersionId).filter(Boolean) as number[] } }, select: { id: true, versionNo: true, uploadedAt: true } }),
      this.prisma.vaultAcknowledgment.findMany({ where: { employeeId: v.employeeId, documentId: { in: ids } }, select: { documentId: true, versionNo: true } }),
      this.prisma.vaultAccessLog.findMany({ where: { companyId: v.companyId, employeeId: v.employeeId, documentId: { in: ids } }, select: { documentId: true, at: true } }),
    ]);
    const vm = new Map(versions.map((x) => [x.id, x]));
    const acked = new Set(acks.map((a) => `${a.documentId}:${a.versionNo}`));
    const lastOpen = new Map<number, number>();
    for (const o of opens) lastOpen.set(o.documentId, Math.max(lastOpen.get(o.documentId) || 0, new Date(o.at).getTime()));
    const since = Date.now() - 14 * DAY;
    const out: { d: any; reason: 'ACK' | 'DEPT'; at: number }[] = [];
    for (const d of docs) {
      const ver = d.currentVersionId ? vm.get(d.currentVersionId) : undefined;
      const at = Math.max(new Date(d.publishedAt!).getTime(), ver?.uploadedAt ? new Date(ver.uploadedAt).getTime() : 0);
      if (d.requireAck && !acked.has(`${d.id}:${ver?.versionNo || 1}`)) { out.push({ d, reason: 'ACK', at }); continue; }
      const a: any = d.audience || {};
      const forMyDept = v.departmentId != null && Array.isArray(a.departmentIds) && a.departmentIds.includes(v.departmentId);
      if (forMyDept && at >= since && (lastOpen.get(d.id) || 0) < at) out.push({ d, reason: 'DEPT', at });
    }
    out.sort((x, y) => (x.reason === y.reason ? y.at - x.at : x.reason === 'ACK' ? -1 : 1));
    const top = out.slice(0, 6);
    const shaped = await this.shape(top.map((x) => x.d), v.employeeId);
    return shaped.map((s: any, i: number) => ({ ...s, reason: top[i].reason, reasonAt: new Date(top[i].at), updated: !!top[i].d.publishedAt && top[i].at - new Date(top[i].d.publishedAt).getTime() > 60000 }));
  }

  async whatsNew(user: any) {
    const v = await this.viewer(user);
    const since = Date.now() - 14 * DAY;
    const docs = (await this.visibleDocs(v)).filter((d) => d.publishedAt);
    if (!docs.length) return { items: [], unopened: 0 };
    const versions = await this.prisma.vaultDocumentVersion.findMany({
      where: { id: { in: docs.map((d) => d.currentVersionId).filter(Boolean) as number[] } },
      select: { id: true, versionNo: true, fileName: true, uploadedAt: true },
    });
    const vm = new Map(versions.map((x) => [x.id, x]));
    const recent = docs
      .map((d) => {
        const ver = d.currentVersionId ? vm.get(d.currentVersionId) : undefined;
        // When it reached me: published, or a later version uploaded after that.
        const at = new Date(Math.max(new Date(d.publishedAt!).getTime(), ver?.uploadedAt ? new Date(ver.uploadedAt).getTime() : 0));
        return { d, ver, at };
      })
      .filter((x) => x.at.getTime() >= since)
      .sort((a, b) => b.at.getTime() - a.at.getTime());
    if (!recent.length) return { items: [], unopened: 0 };
    const opens = v.employeeId == null ? [] : await this.prisma.vaultAccessLog.findMany({
      where: { companyId: v.companyId, employeeId: v.employeeId, documentId: { in: recent.map((x) => x.d.id) } },
      select: { documentId: true, at: true },
    });
    const lastOpen = new Map<number, number>();
    for (const o of opens) lastOpen.set(o.documentId, Math.max(lastOpen.get(o.documentId) || 0, new Date(o.at).getTime()));
    const folders = await this.prisma.vaultFolder.findMany({ where: { id: { in: [...new Set(recent.map((x) => x.d.folderId))] } }, select: { id: true, name: true, color: true } });
    const fm = new Map(folders.map((f) => [f.id, f]));

    // For Super Admin: include how many unique people in the audience have opened each recent document.
    const sup = this.isSuper(v.role);
    let sums: Map<number, { label: string; count: number }> | null = null;
    let uniqueOpeners: Map<number, Set<number>> | null = null;
    if (sup) {
      const recentDocs = recent.map((x) => x.d);
      const [s, allOpens] = await Promise.all([
        this.audienceSummaries(v.companyId, recentDocs),
        this.prisma.vaultAccessLog.findMany({
          where: { companyId: v.companyId, documentId: { in: recentDocs.map((d) => d.id) } },
          select: { documentId: true, employeeId: true, at: true },
        }),
      ]);
      sums = s;
      uniqueOpeners = new Map<number, Set<number>>();
      const atByDoc = new Map(recent.map((x) => [x.d.id, x.at.getTime()]));
      for (const o of allOpens) {
        if (o.employeeId == null) continue;
        if (new Date(o.at).getTime() < (atByDoc.get(o.documentId) || 0)) continue;
        let set = uniqueOpeners.get(o.documentId);
        if (!set) { set = new Set<number>(); uniqueOpeners.set(o.documentId, set); }
        set.add(o.employeeId);
      }
    }

    const items = recent.map(({ d, ver, at }) => ({
      id: d.id, title: d.title,
      folder: fm.get(d.folderId) || null,
      fileType: this.fileType(ver?.fileName),
      versionNo: ver?.versionNo || 1,
      kind: (ver?.versionNo || 1) > 1 && ver?.uploadedAt && new Date(ver.uploadedAt).getTime() > new Date(d.publishedAt!).getTime() ? 'UPDATED' : 'NEW',
      at,
      opened: (lastOpen.get(d.id) || 0) >= at.getTime(),
      ...(sup ? {
        openedByCount: uniqueOpeners?.get(d.id)?.size ?? 0,
        audienceCount: sums?.get(d.id)?.count ?? 0,
      } : {}),
    }));
    return { items: items.slice(0, 8), total: items.length, unopened: items.filter((i) => !i.opened).length };
  }

  /** One document for the viewer page (reader or Super Admin). */
  async detail(user: any, id: number) {
    const v = await this.viewer(user);
    const d = await this.prisma.vaultDocument.findFirst({ where: { id, companyId: v.companyId } });
    if (!d) throw new NotFoundException('Document not found');
    const inAudience = await this.docOpenTo(d, v);
    if (!this.isSuper(v.role) && !inAudience) throw new NotFoundException('Document not found');
    const shaped = (await this.shape([d], v.employeeId))[0];
    return { ...shaped, inAudience };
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
    const sums = await this.audienceSummaries(companyId, docs, undefined, await this.folderMap(companyId));
    const opens = await this.prisma.vaultAccessLog.groupBy({ by: ['documentId'], where: { companyId, action: 'OPEN' }, _count: { _all: true } });
    const om = new Map(opens.map((o) => [o.documentId, o._count._all]));
    const ackGroups = await this.prisma.vaultAcknowledgment.groupBy({ by: ['documentId', 'versionNo'], where: { companyId }, _count: { _all: true } });
    const am = new Map(ackGroups.map((a) => [`${a.documentId}:${a.versionNo}`, a._count._all]));
    const now = Date.now();
    const rows = docs.map((d, i) => {
      const expired = d.status === 'PUBLISHED' && !!d.expiryDate && d.expiryDate.getTime() + DAY <= now;
      const verNo = shaped[i].version?.no || 1;
      return {
        ...shaped[i],
        status: expired ? 'EXPIRED' : d.status,
        audience: this.normaliseAudience(d.audience),
        audienceType: sums.get(d.id)?.type || 'Everyone',
        audienceLabel: sums.get(d.id)?.label || 'Everyone',
        audienceCount: sums.get(d.id)?.count || 0,
        audiencePreview: sums.get(d.id)?.preview || [],
        reviewDate: d.reviewDate, expiryDate: d.expiryDate,
        reviewDue: !!d.reviewDate && d.reviewDate.getTime() <= now,
        opens: om.get(d.id) || 0,
        ackCount: am.get(`${d.id}:${verNo}`) || 0,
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

  /** Full resolved audience list for a document ("View all" modal, Super Admin only). */
  async audienceMembers(companyId: number, role: string, id: number) {
    this.assertSuper(role);
    const d = await this.prisma.vaultDocument.findFirst({ where: { id, companyId } });
    if (!d) throw new NotFoundException('Document not found');
    const everyone = await this.everyoneShaped(companyId);
    const fm = await this.folderMap(companyId);
    const sums = await this.audienceSummaries(companyId, [d], everyone, fm);
    const sum = sums.get(d.id) || { type: 'Everyone', label: 'Everyone', count: 0, preview: [] };
    const ver = d.currentVersionId
      ? await this.prisma.vaultDocumentVersion.findUnique({ where: { id: d.currentVersionId }, select: { versionNo: true } })
      : null;
    const versionNo = ver?.versionNo || 1;
    const acks = (d.requireAck || d.isNotice)
      ? await this.prisma.vaultAcknowledgment.findMany({ where: { documentId: d.id, versionNo } })
      : [];
    const ackMap = new Map(acks.map((x) => [x.employeeId, x.at]));
    const a = this.normaliseAudience(d.audience);
    const matched = everyone
      .filter((v) => this.matches(a, v) && this.folderReaches(d.folderId, v, fm))
      .sort((x, y) => x.name.localeCompare(y.name));
    return {
      id: d.id,
      title: d.title,
      audienceType: sum.type,
      audienceLabel: sum.label,
      count: matched.length,
      requireAck: !!d.requireAck,
      isNotice: !!d.isNotice,
      versionNo,
      users: matched
        .filter((v) => v.employeeId != null)
        .map((v) => ({
          id: v.employeeId!,
          name: v.name,
          code: v.code || null,
          avatarUrl: v.avatarUrl || null,
          designation: v.designation || null,
          department: v.department || null,
          acknowledgedAt: ackMap.get(v.employeeId!) || null,
        })),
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
    if (!VAULT_EXTENSIONS.includes(ext)) throw new BadRequestException(`"${ext}" files are not allowed in the Vault.`);
    const big = VAULT_BIG_EXT.includes(ext.slice(1));
    if (file.size > (big ? VAULT_MAX_BYTES : VAULT_STD_BYTES)) throw new BadRequestException(`The file is larger than ${big ? 100 : 25} MB.`);
  }

  /** True when the Vault can't show this file, so it must be downloadable or nobody could open it. */
  downloadOnly(fileName?: string | null) {
    const e = String(fileName || '').toLowerCase().split('.').pop() || '';
    return !VAULT_VIEWABLE_EXT.includes(e) && !['doc', 'ppt'].includes(e);
  }

  /** Turns download on for a document whose file can only be downloaded. */
  private async keepDownloadable(documentId: number, fileName: string) {
    if (!this.downloadOnly(fileName)) return;
    await this.prisma.vaultDocument.updateMany({ where: { id: documentId, allowDownload: false }, data: { allowDownload: true } });
  }

  private async storeVersion(file: Express.Multer.File, req: any, documentId: number, versionNo: number, actor: string, note?: string) {
    const { url } = await storeUploadedFile(file, '/document_vault', req, { private: true });
    const ver = await this.prisma.vaultDocumentVersion.create({
      data: {
        documentId, versionNo, fileUrl: url, fileName: String(file.originalname).slice(0, 200), mimeType: file.mimetype,
        sizeBytes: file.size, note: note ? String(note).slice(0, 500) : null, uploadedById: req.user.employeeId ?? null, uploadedByName: actor,
      },
    });
    await this.keepDownloadable(documentId, ver.fileName);
    // Read the file's text for search in the background; the upload doesn't wait.
    const bytes = file.buffer;
    if (bytes?.length) {
      this.extractText(bytes, ver.fileName)
        .then((t) => this.prisma.vaultDocumentVersion.update({ where: { id: ver.id }, data: { contentText: t } }))
        .catch((e) => this.logger.warn(`Vault text for version ${ver.id}: ${e?.message}`));
    }
    return ver;
  }

  // ── Search inside files (16 Dec 2026) ───────────────────────────────────
  private static readonly TEXT_CAP = 300_000;

  /** Plain text of a file, for search. '' when there is nothing readable (images, scans). */
  /** The readable text of a text file; RTF loses its formatting codes. */
  plainText(bytes: Buffer, ext: string, max = 2_000_000) {
    let t = bytes.subarray(0, max).toString('utf8').replace(/^\uFEFF/, '');
    if (ext === 'rtf') {
      t = t.replace(/\{\\(fonttbl|colortbl|stylesheet|info|\*)[^{}]*(\{[^{}]*\}[^{}]*)*\}/g, '').replace(/\\par[d]?/g, '\n').replace(/\{\\\*[^{}]*\}/g, '').replace(/\\'[0-9a-f]{2}/gi, '')
        .replace(/\\[a-z]+-?\d* ?/gi, '').replace(/[{}]/g, '').split('\n').map((l) => l.trim()).join('\n').replace(/\n{3,}/g, '\n\n').trim();
    }
    return t;
  }

  async extractText(bytes: Buffer, fileName: string): Promise<string> {
    const ext = (String(fileName).toLowerCase().split('.').pop() || '').trim();
    let text = '';
    try {
      if (ext === 'pdf') {
        text = await this.pdfText(bytes);
      } else if (ext === 'docx') {
        const mammoth = require('mammoth');
        text = String((await mammoth.extractRawText({ buffer: bytes }))?.value || '');
      } else if (VAULT_TEXT_EXT.includes(ext)) {
        text = this.plainText(bytes, ext);
      } else if (['xlsx', 'xls', 'csv'].includes(ext)) {
        const XLSX = require('xlsx');
        const wb = XLSX.read(bytes, { type: 'buffer', sheetRows: 5000 });
        text = (wb.SheetNames || []).slice(0, 10).map((n: string) => `${n}\n${XLSX.utils.sheet_to_csv(wb.Sheets[n])}`).join('\n');
      } else if (ext === 'pptx') {
        const JSZip = require('jszip');
        const zip = await JSZip.loadAsync(bytes);
        const slides = Object.keys(zip.files).filter((k) => /^ppt\/slides\/slide\d+\.xml$/.test(k))
          .sort((a, b) => Number(a.match(/\d+/)![0]) - Number(b.match(/\d+/)![0]));
        for (const k of slides) {
          const xml = await zip.files[k].async('string');
          text += (xml.match(/<a:t\b[^>]*>([\s\S]*?)<\/a:t>/g) || []).map((r: string) => r.replace(/<[^>]+>/g, '')).join(' ') + '\n';
        }
        text = text.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'");
      } else if (['txt', 'md'].includes(ext)) {
        text = bytes.toString('utf8');
      }
    } catch (e: any) {
      this.logger.warn(`Vault text extract (${fileName}): ${e?.message}`);
      text = '';
    }
    // Postgres text can't hold NUL; squeeze whitespace so snippets read well.
    return text.replace(/\u0000/g, '').replace(/[ \t\r\f\v]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim().slice(0, VaultService.TEXT_CAP);
  }

  /** PDF text with pdf-parse v2 (`new PDFParse(...).getText()`); `pages` = first N only. */
  private async pdfText(bytes: Buffer, pages?: number): Promise<string> {
    const { PDFParse } = require('pdf-parse');
    const parser = new PDFParse({ data: new Uint8Array(bytes) });
    try {
      const r = await parser.getText(pages ? { first: pages } : undefined);
      return String(r?.text || '').replace(/^\s*-- \d+ of \d+ --\s*$/gm, '');
    } finally {
      await parser.destroy().catch(() => undefined);
    }
  }

  /** Short piece of text around the first match, for the search results. */
  private snippet(text: string, q: string) {
    const i = text.toLowerCase().indexOf(q);
    if (i < 0) return null;
    const start = Math.max(0, i - 60), end = Math.min(text.length, i + q.length + 80);
    return `${start > 0 ? '…' : ''}${text.slice(start, end).replace(/\s+/g, ' ').trim()}${end < text.length ? '…' : ''}`;
  }

  /** Older documents (uploaded before search existed): read their text once, a few at a time. */
  private async backfillText() {
    for (let round = 0; round < 50; round++) {
      const todo = await this.prisma.vaultDocumentVersion.findMany({ where: { contentText: null }, select: { id: true, fileUrl: true, fileName: true }, take: 5, orderBy: { id: 'desc' } });
      if (!todo.length) return;
      for (const v of todo) {
        let t = '';
        try { t = await this.extractText(await this.readFile(v.fileUrl), v.fileName); } catch (e: any) { this.logger.warn(`Vault backfill ${v.id}: ${e?.message}`); }
        await this.prisma.vaultDocumentVersion.update({ where: { id: v.id }, data: { contentText: t } });
      }
    }
  }

  /** Ensure no two documents in the same folder share a name (case-insensitive). */
  private async assertUniqueDocTitle(companyId: number, folderId: number, title: string, excludeId?: number) {
    const dup = await this.prisma.vaultDocument.findFirst({
      where: {
        companyId,
        folderId,
        title: { equals: title, mode: 'insensitive' },
        ...(excludeId ? { id: { not: excludeId } } : {}),
      },
      select: { id: true, title: true },
    });
    if (dup) {
      throw new BadRequestException(`A document named "${title}" already exists in this folder. Please use a different name.`);
    }
  }

  async create(req: any, file: Express.Multer.File | undefined, body: any) {
    const u = req.user;
    this.assertSuper(u.role);
    this.checkFile(file);
    const title = String(body.title || '').trim().slice(0, 200);
    if (!title) throw new BadRequestException('Give the document a title.');
    const folder = await this.prisma.vaultFolder.findFirst({ where: { id: Number(body.folderId), companyId: u.companyId } });
    if (!folder) throw new BadRequestException('Choose a folder.');
    await this.assertUniqueDocTitle(u.companyId, folder.id, title);
    const actor = (await this.viewer(u)).name;
    const publish = String(body.publish) === 'true';
    const isNotice = body.isNotice === true || String(body.isNotice) === 'true';
    const requireAck = body.requireAck === true || String(body.requireAck) === 'true';
    const noticeMessage = body.noticeMessage ? String(body.noticeMessage).trim().slice(0, 500) : null;
    const doc = await this.prisma.vaultDocument.create({
      data: {
        companyId: u.companyId, folderId: folder.id, title, description: body.description ? String(body.description).slice(0, 500) : null,
        status: publish ? 'PUBLISHED' : 'DRAFT', allowDownload: String(body.allowDownload) === 'true',
        audience: this.withOwner(this.normaliseAudience(body.audience), u) as any,
        reviewDate: this.parseDate(body.reviewDate), expiryDate: this.parseDate(body.expiryDate),
        isNotice, requireAck, noticeMessage,
        publishedAt: publish ? new Date() : null, createdById: u.employeeId ?? null, createdByName: actor, updatedByName: actor,
      },
    });
    const ver = await this.storeVersion(file!, req, doc.id, 1, actor);
    const saved = await this.prisma.vaultDocument.update({ where: { id: doc.id }, data: { currentVersionId: ver.id } });
    if (publish) this.notifyAudience(saved, 'new', u.employeeId).catch(() => undefined);
    this.audienceText(u.companyId, saved.audience).then((aud) => this.audit(u, {
      action: 'UPLOAD', targetType: 'DOCUMENT', targetId: saved.id, targetName: saved.title, folderId: saved.folderId,
      details: `${ver.fileName} · ${publish ? 'Published' : 'Draft'} · ${saved.allowDownload ? 'View & download' : 'View only'} · Audience: ${aud}`,
    })).catch(() => undefined);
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
    if (data.title !== undefined || data.folderId !== undefined) {
      await this.assertUniqueDocTitle(u.companyId, data.folderId ?? d.folderId, data.title ?? d.title, d.id);
    }
    if (body.allowDownload !== undefined) data.allowDownload = body.allowDownload === true || String(body.allowDownload) === 'true';
    if (data.allowDownload === false) {
      const cur = await this.prisma.vaultDocumentVersion.findFirst({ where: { id: d.currentVersionId || -1 }, select: { fileName: true } });
      if (this.downloadOnly(cur?.fileName)) throw new BadRequestException('This type of file can only be downloaded, so download must stay on.');
    }
    if (body.audience !== undefined) data.audience = this.withOwner(this.normaliseAudience(body.audience), u, d.audience) as any;
    if (body.reviewDate !== undefined) { data.reviewDate = this.parseDate(body.reviewDate); data.reviewNotifiedAt = null; }
    if (body.expiryDate !== undefined) data.expiryDate = this.parseDate(body.expiryDate);
    if (body.isNotice !== undefined) data.isNotice = body.isNotice === true || String(body.isNotice) === 'true';
    if (body.requireAck !== undefined) data.requireAck = body.requireAck === true || String(body.requireAck) === 'true';
    if (body.noticeMessage !== undefined) data.noticeMessage = body.noticeMessage ? String(body.noticeMessage).trim().slice(0, 500) : null;
    const publishNow = (body.publish === true || String(body.publish) === 'true') && d.status !== 'PUBLISHED';
    if (publishNow) { data.status = 'PUBLISHED'; data.publishedAt = d.publishedAt || new Date(); }
    const saved = await this.prisma.vaultDocument.update({ where: { id }, data });
    if (publishNow) this.notifyAudience(saved, 'new', u.employeeId).catch(() => undefined);
    this.auditDocChanges(u, d, saved, publishNow).catch(() => undefined);
    return { id: saved.id, status: saved.status };
  }

  /** Audit rows for what an edit changed: audience, access, folder, details, publish. */
  private async auditDocChanges(u: any, before: any, after: any, published: boolean) {
    const base = { targetType: 'DOCUMENT' as const, targetId: after.id, targetName: after.title, folderId: after.folderId };
    const a1 = JSON.stringify(this.normaliseAudience(before.audience)), a2 = JSON.stringify(this.normaliseAudience(after.audience));
    if (a1 !== a2) {
      const [from, to] = await Promise.all([this.audienceText(u.companyId, before.audience), this.audienceText(u.companyId, after.audience)]);
      this.audit(u, { ...base, action: 'AUDIENCE', details: `${from} → ${to}` });
    }
    if (before.allowDownload !== after.allowDownload) {
      const t = (x: boolean) => (x ? 'View & download' : 'View only');
      this.audit(u, { ...base, action: 'ACCESS', details: `${t(before.allowDownload)} → ${t(after.allowDownload)}` });
    }
    if (before.folderId !== after.folderId) {
      const fm = await this.folderMap(u.companyId);
      const p = (id: number) => this.chain(id, fm).reverse().map((f) => f.name).join(' › ');
      this.audit(u, { ...base, action: 'MOVE', details: `${p(before.folderId)} → ${p(after.folderId)}` });
    }
    const changed: string[] = [];
    if (before.title !== after.title) changed.push(`title "${before.title}" → "${after.title}"`);
    if ((before.description || '') !== (after.description || '')) changed.push('description');
    const day = (x: any) => (x ? new Date(x).toISOString().slice(0, 10) : 'none');
    if (day(before.reviewDate) !== day(after.reviewDate)) changed.push(`review date ${day(before.reviewDate)} → ${day(after.reviewDate)}`);
    if (day(before.expiryDate) !== day(after.expiryDate)) changed.push(`expiry ${day(before.expiryDate)} → ${day(after.expiryDate)}`);
    if (changed.length) this.audit(u, { ...base, action: 'EDIT', details: changed.join('; ') });
    if (published) this.audit(u, { ...base, action: 'PUBLISH', details: 'Shared with its audience' });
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
    this.audit(u, { action: 'NEW_VERSION', targetType: 'DOCUMENT', targetId: id, targetName: saved.title, folderId: saved.folderId, details: `v${ver.versionNo} · ${ver.fileName}${note ? ` · "${String(note).slice(0, 200)}"` : ''}` });
    return { id, versionNo: ver.versionNo };
  }

  // ── OnlyOffice editor (16 Dec 2026) ─────────────────────────────────────
  // The editor (OnlyOffice Docs, our own container) gets a signed config from
  // MIRA, downloads the file through a 15-minute signed link, and sends the
  // edited file back to the callback; it becomes the next version.
  // Env: ONLYOFFICE_URL, ONLYOFFICE_JWT_SECRET, ONLYOFFICE_BACKEND_URL (how the
  // editor reaches this backend, e.g. https://mira.ces-pl.com/api).
  static readonly OO_EDIT = ['docx', 'xlsx', 'pptx', 'doc', 'xls', 'ppt', 'odt', 'ods', 'odp', 'csv', 'txt', 'rtf'];
  static readonly OO_VIEW = [...VaultService.OO_EDIT, 'pdf'];
  private ooSecret() {
    const s = process.env.ONLYOFFICE_JWT_SECRET || '';
    if (!s || !process.env.ONLYOFFICE_URL) throw new BadRequestException('The document editor is not set up on this server yet.');
    return s;
  }
  private ooDocType(ext: string) {
    if (['xlsx', 'xls', 'ods', 'csv'].includes(ext)) return 'cell';
    if (['pptx', 'ppt', 'odp'].includes(ext)) return 'slide';
    if (ext === 'pdf') return 'pdf';
    return 'word';
  }

  private async ooKey(docId: number) {
    const base = await this.prisma.vaultDocumentVersion.findFirst({
      where: { documentId: docId, NOT: { note: { endsWith: OO_FORCE_NOTE } } },
      orderBy: { versionNo: 'desc' }, select: { id: true, versionNo: true },
    });
    return `mira-vault-${docId}-${base?.id || 0}-v${base?.versionNo || 0}`;
  }

  /** Signed editor config. mode 'edit' = Super Admin only. */
  async ooConfig(user: any, id: number, mode: 'edit' | 'view') {
    const secret = this.ooSecret();
    const jwt = require('jsonwebtoken');
    const v = await this.viewer(user);
    const sup = this.isSuper(v.role);
    if (mode === 'edit' && !sup) throw new ForbiddenException('Only Super Admin can edit documents.');
    const d = await this.prisma.vaultDocument.findFirst({ where: { id, companyId: v.companyId } });
    if (!d) throw new NotFoundException('Document not found');
    if (!sup && !(await this.docOpenTo(d, v))) throw new NotFoundException('Document not found');
    const ver = await this.prisma.vaultDocumentVersion.findFirst({ where: { id: d.currentVersionId || -1, documentId: id } });
    if (!ver) throw new NotFoundException('File not found');
    const ext = (ver.fileName.toLowerCase().split('.').pop() || '');
    if (!(mode === 'edit' ? VaultService.OO_EDIT : VaultService.OO_VIEW).includes(ext)) throw new BadRequestException(`.${ext} files can't be ${mode === 'edit' ? 'edited' : 'opened'} in the editor.`);
    const base = (process.env.ONLYOFFICE_BACKEND_URL || '').replace(/\/$/, '');
    const fileTok = jwt.sign({ p: 'oo-file', ver: ver.id }, secret, { expiresIn: '15m' });
    const cbTok = jwt.sign({ p: 'oo-cb', doc: id, ver: ver.id, c: v.companyId }, secret, { expiresIn: '7d' });
    const view = mode === 'view';
    const noCopy = view && !sup && !d.allowDownload;
    const config: any = {
      documentType: this.ooDocType(ext),
      document: {
        fileType: ext, title: ver.fileName,
        // One editing session per key. Ctrl+S saves (notes ending "(saved while editing)")
        // keep the key so people still editing stay together; a closed-session save,
        // an upload or a restore starts a new key, as OnlyOffice requires.
        key: await this.ooKey(id),
        url: `${base}/vault/oo/file/${ver.id}?t=${fileTok}`,
        permissions: { edit: !view, download: !noCopy, print: !noCopy, copy: !noCopy, comment: !view, review: !view },
      },
      editorConfig: {
        mode, lang: 'en', region: 'en-IN',
        user: { id: String(v.employeeId ?? v.userId), name: v.name },
        customization: { autosave: true, forcesave: true, compactHeader: true, hideRightMenu: false, feedback: false, help: false, uiTheme: 'theme-light' },
        ...(view ? {} : { callbackUrl: `${base}/vault/oo/callback/${id}?t=${cbTok}` }),
      },
    };
    if (noCopy) config.document.permissions.chat = false;
    config.token = jwt.sign(config, secret);
    if (view) this.prisma.vaultAccessLog.create({ data: { companyId: v.companyId, documentId: id, versionId: ver.id, employeeId: v.employeeId, action: 'OPEN' } as any }).catch(() => undefined);
    return { url: process.env.ONLYOFFICE_URL, config, watermark: noCopy ? this.stampText(v) : null };
  }

  /**
   * New blank Document / Spreadsheet / Presentation (16 Dec 2026), Super Admin.
   * Made from OnlyOffice's empty templates (backend/assets/vault-templates), saved
   * as a Draft with the usual title, folder and audience; the browser then opens it in the editor.
   */
  async createBlank(req: any, body: any) {
    this.assertSuper(req.user.role);
    const kinds: Record<string, { ext: string; mime: string }> = {
      document: { ext: 'docx', mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' },
      spreadsheet: { ext: 'xlsx', mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' },
      presentation: { ext: 'pptx', mime: 'application/vnd.openxmlformats-officedocument.presentationml.presentation' },
    };
    const k = kinds[String(body?.kind || '')];
    if (!k) throw new BadRequestException('Choose Document, Spreadsheet or Presentation.');
    const fs = require('fs'); const path = require('path');
    const where = [path.join(process.cwd(), 'assets/vault-templates'), path.join(__dirname, '../../assets/vault-templates'), path.join(__dirname, '../../../assets/vault-templates')]
      .map((d: string) => path.join(d, `new.${k.ext}`)).find((p: string) => fs.existsSync(p));
    if (!where) throw new BadRequestException('Blank templates are missing on the server.');
    const bytes: Buffer = fs.readFileSync(where);
    // Like Drive: "Untitled document", or "Untitled document (2)" if that name is taken.
    const folderId = Number(body?.folderId) || (await this.prisma.vaultFolder.findFirst({ where: { companyId: req.user.companyId, isActive: true }, orderBy: [{ parentId: 'asc' }, { sortOrder: 'asc' }, { id: 'asc' }], select: { id: true } }))?.id;
    if (!folderId) throw new BadRequestException('Create a folder first.');
    const wanted = String(body?.title || '').trim() || `Untitled ${body.kind}`;
    let title = wanted;
    for (let n = 2; n < 50; n++) {
      const taken = await this.prisma.vaultDocument.findFirst({ where: { companyId: req.user.companyId, folderId, title: { equals: title, mode: 'insensitive' } }, select: { id: true } });
      if (!taken) break;
      title = `${wanted} (${n})`;
    }
    const stem = (title || 'Untitled').replace(/[\\/:*?"<>|]+/g, ' ').trim().slice(0, 120) || 'Untitled';
    const file = { buffer: bytes, size: bytes.length, originalname: `${stem}.${k.ext}`, mimetype: k.mime } as Express.Multer.File;
    return this.create(req, file, { ...body, folderId, title, publish: 'false', audience: body?.audience ?? { onlyMe: true } });
  }

  /** "Save version" button: tell the editor to save now (same as Ctrl+S). */
  async ooForceSave(user: any, id: number) {
    const secret = this.ooSecret();
    this.assertSuper(String(user.role || '').toUpperCase());
    const d = await this.prisma.vaultDocument.findFirst({ where: { id, companyId: user.companyId }, select: { id: true } });
    if (!d) throw new NotFoundException('Document not found');
    const payload = { c: 'forcesave', key: await this.ooKey(id) };
    const token = require('jsonwebtoken').sign(payload, secret);
    const res = await fetch(`${String(process.env.ONLYOFFICE_URL).replace(/\/$/, '')}/coauthoring/CommandService.ashx`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: JSON.stringify({ ...payload, token }),
    }).then((r) => r.json()).catch(() => null);
    // error 0 = saving; 4 = nothing changed since the last save.
    const err = Number(res?.error ?? -1);
    if (err === 4) return { saved: false, message: 'No changes since the last version.' };
    if (err !== 0) throw new BadRequestException('Could not save right now. Press Ctrl+S in the editor.');
    return { saved: true };
  }

  /** The file, for the editor only (signed link, 15 minutes). */
  async ooFile(verId: number, token: string) {
    const jwt = require('jsonwebtoken');
    let t: any;
    try { t = jwt.verify(String(token || ''), this.ooSecret()); } catch { throw new ForbiddenException('Link expired'); }
    if (t?.p !== 'oo-file' || t.ver !== verId) throw new ForbiddenException('Link not valid');
    const ver = await this.prisma.vaultDocumentVersion.findFirst({ where: { id: verId } });
    if (!ver) throw new NotFoundException('File not found');
    return { bytes: await this.readFile(ver.fileUrl), fileName: ver.fileName, mime: ver.mimeType || 'application/octet-stream' };
  }

  /**
   * OnlyOffice save callback. status 2 = everyone closed the file (final save),
   * 6 = force-save while editing. Both become the next version. Always answers {error:0}
   * unless the request is not genuine.
   */
  async ooCallback(docId: number, token: string, body: any, authHeader?: string) {
    const jwt = require('jsonwebtoken');
    const secret = this.ooSecret();
    let t: any;
    try { t = jwt.verify(String(token || ''), secret); } catch (e: any) { this.logger.warn(`OnlyOffice callback doc ${docId}: bad link token (${e?.message})`); return { error: 1 }; }
    if (t?.p !== 'oo-cb' || t.doc !== docId) return { error: 1 };
    // OnlyOffice also signs the body: trust only the signed copy.
    let data = body || {};
    const signed = body?.token || String(authHeader || '').replace(/^Bearer\s+/i, '');
    if (signed) { try { const x = jwt.verify(signed, secret); data = x.payload || x; } catch (e: any) { this.logger.warn(`OnlyOffice callback doc ${docId}: bad body token (${e?.message})`); return { error: 1 }; } }
    else { this.logger.warn(`OnlyOffice callback doc ${docId}: unsigned`); return { error: 1 }; }
    const status = Number(data.status);
    this.logger.log(`OnlyOffice callback doc ${docId}: status ${status}${data.url ? ' (file ready)' : ''}`);
    if (![2, 6].includes(status) || !data.url) return { error: 0 };
    const d = await this.prisma.vaultDocument.findFirst({ where: { id: docId, companyId: t.c } });
    if (!d) return { error: 0 };
    const res = await fetch(String(data.url));
    if (!res.ok) { this.logger.warn(`OnlyOffice save for doc ${docId}: download ${res.status}`); return { error: 1 }; }
    const bytes = Buffer.from(await res.arrayBuffer());
    const base = await this.prisma.vaultDocumentVersion.findFirst({ where: { id: t.ver } });
    // Closing right after Ctrl+S sends the file again. OnlyOffice tells us when the last
    // edit happened (lastsave): if it is before the Ctrl+S version was stored, nothing
    // changed since, so mark that version as final instead of making a copy.
    const cur = d.currentVersionId ? await this.prisma.vaultDocumentVersion.findFirst({ where: { id: d.currentVersionId } }) : null;
    const lastEdit = data.lastsave ? new Date(data.lastsave).getTime() : NaN;
    if (cur && String(cur.note || '').startsWith('Edited in MIRA') && Number.isFinite(lastEdit) && lastEdit <= new Date(cur.uploadedAt).getTime()) {
      if (status === 2 && String(cur.note).endsWith(OO_FORCE_NOTE)) {
        await this.prisma.vaultDocumentVersion.update({ where: { id: cur.id }, data: { note: String(cur.note).replace(` ${OO_FORCE_NOTE}`, '') } });
      }
      this.logger.log(`OnlyOffice doc ${docId}: closed with no edits since v${cur.versionNo}, no new version`);
      return { error: 0 };
    }
    const ext = String(data.filetype || base?.fileName.split('.').pop() || 'docx').toLowerCase();
    const stem = String(base?.fileName || d.title).replace(/\.[^.]+$/, '');
    const editorId = Number(Array.isArray(data.users) ? data.users[0] : NaN);
    const emp = Number.isFinite(editorId) ? await this.prisma.employee.findFirst({ where: { id: editorId }, select: { id: true, firstName: true, lastName: true } }) : null;
    const actor = emp ? `${emp.firstName} ${emp.lastName || ''}`.trim() : 'Document editor';
    const last = await this.prisma.vaultDocumentVersion.findFirst({ where: { documentId: docId }, orderBy: { versionNo: 'desc' } });
    const mimeByExt: Record<string, string> = { docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation' };
    const file = { buffer: bytes, size: bytes.length, originalname: `${stem}.${ext}`, mimetype: mimeByExt[ext] || 'application/octet-stream' } as Express.Multer.File;
    const fakeReq: any = { user: { companyId: d.companyId, employeeId: emp?.id ?? null, role: 'SUPERADMIN' }, protocol: 'https', get: () => '' };
    const ver = await this.storeVersion(file, fakeReq, docId, (last?.versionNo || 0) + 1, actor, `Edited in MIRA${status === 6 ? ` ${OO_FORCE_NOTE}` : ''}`);
    const saved = await this.prisma.vaultDocument.update({ where: { id: docId }, data: { currentVersionId: ver.id, updatedByName: actor } });
    if (saved.status === 'PUBLISHED' && status === 2) this.notifyAudience(saved, 'version', emp?.id ?? null).catch(() => undefined);
    this.audit({ companyId: d.companyId, employeeId: emp?.id ?? null, sub: null, role: 'SUPERADMIN' }, { action: 'NEW_VERSION', targetType: 'DOCUMENT', targetId: docId, targetName: saved.title, folderId: saved.folderId, details: `v${ver.versionNo} · edited in MIRA by ${actor}` });
    return { error: 0 };
  }

  /**
   * Version history (16 Dec 2026), Super Admin. Restore = copy the old file as the
   * newest version (nothing is deleted), like Google Drive.
   */
  async restoreVersion(req: any, id: number, versionId: number) {
    const u = req.user;
    this.assertSuper(u.role);
    const d = await this.prisma.vaultDocument.findFirst({ where: { id, companyId: u.companyId } });
    if (!d) throw new NotFoundException('Document not found');
    const old = await this.prisma.vaultDocumentVersion.findFirst({ where: { id: versionId, documentId: id } });
    if (!old) throw new NotFoundException('Version not found');
    if (old.id === d.currentVersionId) throw new BadRequestException('This is already the current version.');
    const bytes = await this.readFile(old.fileUrl);
    const file = { buffer: bytes, size: bytes.length, originalname: old.fileName, mimetype: old.mimeType || 'application/octet-stream' } as Express.Multer.File;
    const last = await this.prisma.vaultDocumentVersion.findFirst({ where: { documentId: id }, orderBy: { versionNo: 'desc' } });
    const actor = (await this.viewer(u)).name;
    const ver = await this.storeVersion(file, req, id, (last?.versionNo || 0) + 1, actor, `Restored from v${old.versionNo}${(old as any).label ? ` "${(old as any).label}"` : ''}`);
    const saved = await this.prisma.vaultDocument.update({ where: { id }, data: { currentVersionId: ver.id, updatedByName: actor } });
    if (saved.status === 'PUBLISHED') this.notifyAudience(saved, 'version', u.employeeId).catch(() => undefined);
    this.audit(u, { action: 'NEW_VERSION', targetType: 'DOCUMENT', targetId: id, targetName: saved.title, folderId: saved.folderId, details: `v${ver.versionNo} · restored from v${old.versionNo}` });
    return { id, versionNo: ver.versionNo, versionId: ver.id };
  }

  /** Name (or un-name, with '') a version. */
  async nameVersion(req: any, id: number, versionId: number, label: string) {
    const u = req.user;
    this.assertSuper(u.role);
    const d = await this.prisma.vaultDocument.findFirst({ where: { id, companyId: u.companyId }, select: { id: true, title: true, folderId: true } });
    if (!d) throw new NotFoundException('Document not found');
    const v = await this.prisma.vaultDocumentVersion.findFirst({ where: { id: versionId, documentId: id } });
    if (!v) throw new NotFoundException('Version not found');
    const name = String(label || '').trim().slice(0, 80) || null;
    await this.prisma.vaultDocumentVersion.update({ where: { id: versionId }, data: { label: name } as any });
    this.audit(u, { action: 'EDIT', targetType: 'DOCUMENT', targetId: id, targetName: d.title, folderId: d.folderId, details: name ? `Named v${v.versionNo} "${name}"` : `Removed the name of v${v.versionNo}` });
    return { versionId, label: name };
  }

  /** Atomic move of one or many documents to another folder (Super Admin only). */
  async moveDocuments(req: any, documentIds: number[], folderId: number) {
    const u = req.user;
    this.assertSuper(u.role);
    const ids = [...new Set((Array.isArray(documentIds) ? documentIds : []).map(Number).filter((n) => Number.isInteger(n) && n > 0))];
    if (!ids.length) throw new BadRequestException('Choose at least one document to move.');
    const folder = await this.prisma.vaultFolder.findFirst({ where: { id: Number(folderId), companyId: u.companyId } });
    if (!folder) throw new BadRequestException('Choose a valid folder.');
    const actor = (await this.viewer(u)).name;
    const beforeDocs = await this.prisma.vaultDocument.findMany({ where: { companyId: u.companyId, id: { in: ids } }, select: { id: true, title: true, folderId: true } });
    const movingIn = beforeDocs.filter((b) => b.folderId !== folder.id);
    const seen = new Set<string>();
    for (const b of movingIn) {
      const key = b.title.trim().toLowerCase();
      if (seen.has(key)) throw new BadRequestException(`Two selected documents are named "${b.title}". Rename one before moving them into the same folder.`);
      seen.add(key);
      await this.assertUniqueDocTitle(u.companyId, folder.id, b.title, b.id);
    }
    const res = await this.prisma.vaultDocument.updateMany({
      where: { companyId: u.companyId, id: { in: ids } },
      data: { folderId: folder.id, updatedByName: actor },
    });
    const fmA = await this.folderMap(u.companyId);
    const pth = (fid: number) => this.chain(fid, fmA).reverse().map((f) => f.name).join(' › ');
    for (const b of beforeDocs) if (b.folderId !== folder.id) this.audit(u, { action: 'MOVE', targetType: 'DOCUMENT', targetId: b.id, targetName: b.title, folderId: folder.id, details: `${pth(b.folderId)} → ${pth(folder.id)}` });
    return { moved: res.count, folderId: folder.id, folderName: folder.name };
  }

  async setStatus(companyId: number, role: string, actorEmployeeId: number | null, id: number, status: 'PUBLISHED' | 'UNPUBLISHED', actor?: any) {
    this.assertSuper(role);
    const d = await this.prisma.vaultDocument.findFirst({ where: { id, companyId } });
    if (!d) throw new NotFoundException('Document not found');
    const saved = await this.prisma.vaultDocument.update({
      where: { id },
      data: { status, ...(status === 'PUBLISHED' && !d.publishedAt ? { publishedAt: new Date() } : {}) },
    });
    if (status === 'PUBLISHED' && d.status !== 'PUBLISHED') this.notifyAudience(saved, 'new', actorEmployeeId).catch(() => undefined);
    if (actor && d.status !== status) this.audit(actor, { action: status === 'PUBLISHED' ? 'PUBLISH' : 'UNPUBLISH', targetType: 'DOCUMENT', targetId: id, targetName: d.title, folderId: d.folderId, details: status === 'PUBLISHED' ? 'Shared with its audience' : 'Hidden from readers' });
    return { id, status };
  }

  /** Pin or unpin a document on My Vault (Super Admin only). */
  async setPinned(companyId: number, role: string, id: number, pinned: boolean, actor?: any) {
    this.assertSuper(role);
    const d = await this.prisma.vaultDocument.findFirst({ where: { id, companyId } });
    if (!d) throw new NotFoundException('Document not found');
    await this.prisma.vaultDocument.update({
      where: { id },
      data: { isPinned: pinned, pinnedAt: pinned ? new Date() : null },
    });
    if (actor && !!d.isPinned !== pinned) this.audit(actor, { action: pinned ? 'PIN' : 'UNPIN', targetType: 'DOCUMENT', targetId: id, targetName: d.title, folderId: d.folderId });
    return { id, isPinned: pinned };
  }

  async remove(companyId: number, role: string, id: number, actor?: any) {
    this.assertSuper(role);
    const d = await this.prisma.vaultDocument.findFirst({ where: { id, companyId } });
    if (!d) throw new NotFoundException('Document not found');
    // The open/download log is kept as a record; versions and stars go with the document,
    // and every version's file is deleted from storage (ImageKit / local uploads).
    const files = await this.prisma.vaultDocumentVersion.findMany({ where: { documentId: id }, select: { fileUrl: true } });
    await this.prisma.$transaction([
      this.prisma.vaultStar.deleteMany({ where: { documentId: id } }),
      this.prisma.vaultDocumentVersion.deleteMany({ where: { documentId: id } }),
      this.prisma.vaultDocument.delete({ where: { id } }),
    ]);
    // Files go in the background (ImageKit can take a few seconds), then the audit line.
    this.deleteStoredFiles(files.map((f) => f.fileUrl)).then((gone) => {
      if (actor) this.audit(actor, { action: 'DELETE', targetType: 'DOCUMENT', targetId: id, targetName: d.title, folderId: d.folderId, details: `Was ${d.status.toLowerCase()} · ${gone}/${files.length} file(s) deleted from storage` });
    }).catch(() => undefined);
    return { deleted: true };
  }

  /** Delete files from ImageKit (looked up by path) or local uploads. Returns how many were deleted. */
  async deleteStoredFiles(urls: string[]) {
    const key = process.env.IMAGEKIT_PRIVATE_KEY;
    const ep = (process.env.IMAGEKIT_URL_ENDPOINT || '').replace(/\/?$/, '/');
    const auth = { Authorization: 'Basic ' + Buffer.from((key || '') + ':').toString('base64') };
    let n = 0;
    for (const raw of [...new Set(urls.filter(Boolean))]) {
      const url = String(raw).split('?')[0];
      try {
        const local = url.match(/\/uploads\/(.+)$/);
        if (local && !/^https?:\/\/ik\.imagekit\.io/.test(url)) {
          const p = join(process.cwd(), 'uploads', decodeURIComponent(local[1]));
          if (fs.existsSync(p)) { fs.unlinkSync(p); n++; }
          continue;
        }
        if (!key || !ep || !url.startsWith(ep)) continue;
        const filePath = '/' + url.slice(ep.length);
        const name = filePath.split('/').pop();
        const folder = filePath.slice(0, filePath.lastIndexOf('/')) || '/';
        // A just-uploaded file can take a few seconds to show in ImageKit's search: try up to 3 times.
        let f: any = null;
        for (let i = 0; i < 3 && !f; i++) {
          if (i) await new Promise((ok) => setTimeout(ok, 5000));
          const r = await axios.get('https://api.imagekit.io/v1/files', { headers: auth, params: { path: folder, searchQuery: `name = "${name}"`, limit: 5 } });
          f = (r.data || []).find((y: any) => y.filePath === filePath);
        }
        if (f) { await axios.delete(`https://api.imagekit.io/v1/files/${f.fileId}`, { headers: auth }); n++; }
        else this.logger.warn(`Vault: stored file not found in ImageKit: ${filePath}`);
      } catch (e: any) { this.logger.warn(`Vault: could not delete stored file ${url}: ${e?.message}`); }
    }
    return n;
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

  // ── AI summary (16 Dec 2026) ─────────────────────────────────────────────
  // "Summarize this file": three key points and the action items, from the text
  // already read for search (contentText). Anyone who can open the document may
  // ask; the summary is saved once per version (aiSummary column, plain SQL so the
  // app runs before manual-sql/2026-12-16-vault-ai-summary.sql is applied).
  private async summaryTarget(user: any, id: number) {
    const v = await this.viewer(user);
    const d = await this.prisma.vaultDocument.findFirst({ where: { id, companyId: v.companyId } });
    if (!d) throw new NotFoundException('Document not found');
    if (!this.isSuper(v.role) && !(await this.docOpenTo(d, v))) throw new NotFoundException('Document not found');
    const ver = await this.prisma.vaultDocumentVersion.findFirst({ where: { id: d.currentVersionId || -1, documentId: id } });
    if (!ver) throw new NotFoundException('File not found');
    return { d, ver };
  }

  private async savedSummary(versionId: number): Promise<any | null> {
    try {
      const rows: any[] = await this.prisma.$queryRawUnsafe('SELECT "aiSummary", "aiSummaryAt" FROM "VaultDocumentVersion" WHERE id = $1', versionId);
      return rows?.[0]?.aiSummary ? { ...rows[0].aiSummary, at: rows[0].aiSummaryAt } : null;
    } catch { return null; } // column not added yet
  }

  /**
   * Images for the vision summary: the picture itself, or for a scanned PDF the
   * JPEG scans inside its first 3 pages. Groq takes about 4 MB per image (base64).
   */
  private async summaryImages(fileUrl: string, fileName: string): Promise<string[]> {
    const ext = String(fileName || '').toLowerCase().split('.').pop() || '';
    const LIMIT = 3 * 1024 * 1024; // ~4 MB once base64-encoded
    const mime: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif' };
    const none = 'This file has no readable text to summarise (for example a ZIP, a capture or a Visio file).';
    if (mime[ext] || ext === 'heic') {
      const bytes = await this.readFile(fileUrl);
      // Big photos and HEIC: shrink to a 2000px JPEG first (sharp).
      if (bytes.length > LIMIT || ext === 'heic' || ext === 'gif') {
        try {
          const sharp = require('sharp');
          const small: Buffer = await sharp(bytes, { animated: false }).rotate().resize(2000, 2000, { fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 82 }).toBuffer();
          if (small.length <= LIMIT) return [`data:image/jpeg;base64,${small.toString('base64')}`];
        } catch { /* format sharp can't read */ }
        if (bytes.length > LIMIT || ext === 'heic') throw new BadRequestException('This picture could not be prepared for an AI summary.');
      }
      return [`data:${mime[ext]};base64,${bytes.toString('base64')}`];
    }
    if (ext !== 'pdf') throw new BadRequestException(none);
    // Scanned PDF: pull the JPEG images (DCTDecode) out of the first pages.
    const out: string[] = [];
    try {
      const { PDFDocument, PDFName, PDFRawStream, PDFDict } = require('pdf-lib');
      const pdf = await PDFDocument.load(await this.readFile(fileUrl), { ignoreEncryption: true });
      for (const page of pdf.getPages().slice(0, 3)) {
        const res = page.node.Resources();
        const xo = res?.lookup(PDFName.of('XObject'));
        if (!(xo instanceof PDFDict)) continue;
        let best: Buffer | null = null;
        for (const [, ref] of xo.entries()) {
          const obj = pdf.context.lookup(ref);
          if (!(obj instanceof PDFRawStream)) continue;
          const sub = obj.dict.get(PDFName.of('Subtype'));
          const filter = String(obj.dict.get(PDFName.of('Filter')) || '');
          if (String(sub) !== '/Image' || !filter.includes('DCTDecode')) continue;
          let buf = Buffer.from(obj.contents);
          if (buf.length > LIMIT) {
            try { buf = await require('sharp')(buf).resize(2000, 2000, { fit: 'inside' }).jpeg({ quality: 82 }).toBuffer(); } catch { continue; }
          }
          if (buf.length <= LIMIT && (!best || buf.length > best.length)) best = buf;
        }
        if (best) out.push(`data:image/jpeg;base64,${best.toString('base64')}`);
      }
    } catch { /* unreadable PDF */ }
    if (!out.length) throw new BadRequestException('This PDF has no readable text or scanned pages to summarise.');
    return out;
  }

  /** The saved summary of the current version, or null. */
  async getSummary(user: any, id: number) {
    const { ver } = await this.summaryTarget(user, id);
    return { summary: await this.savedSummary(ver.id), versionNo: ver.versionNo };
  }

  /** Makes (or remakes, with refresh) the summary of the current version. */
  async summarize(user: any, id: number, refresh = false) {
    const { d, ver } = await this.summaryTarget(user, id);
    if (!refresh) {
      const saved = await this.savedSummary(ver.id);
      if (saved) return { summary: saved, versionNo: ver.versionNo };
    }
    let text = ver.contentText ?? '';
    if (!text && ver.contentText == null) {
      try { text = await this.extractText(await this.readFile(ver.fileUrl), ver.fileName); } catch { text = ''; }
    }
    text = String(text || '').replace(/\s+\n/g, '\n').replace(/[ \t]{2,}/g, ' ').trim();
    const SYSTEM = 'You summarise company documents for employees. Reply with JSON only: {"points": [three short bullet points, each one sentence, the most important facts], "actions": [0 to 5 short action items or deadlines a reader must act on; empty if none]}. Use plain, simple English. Do not invent anything that is not in the document.';
    const MAX = 24000; // keep the request small and quick
    let raw: string | null;
    let fromImage = false;
    if (text.length < 40) {
      // No text: pictures and scanned PDFs go to the vision model (16 Dec 2026).
      const images = await this.summaryImages(ver.fileUrl, ver.fileName);
      fromImage = true;
      raw = await this.ai.visionCompletion(
        `${SYSTEM} The document is given as ${images.length === 1 ? 'an image' : 'page images'}: read any text in it and describe what it shows.`,
        `Document title: ${d.title}\nFile: ${ver.fileName}\nReply with the JSON only.`, images);
    } else {
      const body = text.length > MAX ? `${text.slice(0, MAX)}\n…(the rest of the document is not included)` : text;
      raw = await this.ai.chatCompletion([
        { role: 'system', content: SYSTEM },
        { role: 'user', content: `Document title: ${d.title}\nFile: ${ver.fileName}\n\n${body}` },
      ], { temperature: 0.2, maxTokens: 2500, json: true });
    }
    if (!raw) throw new BadRequestException('The AI service is busy. Please try again in a minute.');
    let parsed: any;
    try { const m = raw.match(/\{[\s\S]*\}/); parsed = JSON.parse((m ? m[0] : raw).trim()); } catch { throw new BadRequestException('Could not read the summary. Please try again.'); }
    const clean = (a: any, n: number) => (Array.isArray(a) ? a : []).map((x) => String(x || '').trim()).filter(Boolean).slice(0, n).map((x) => x.slice(0, 300));
    const summary = { points: clean(parsed.points, 3), actions: clean(parsed.actions, 5), partial: !fromImage && text.length > MAX, fromImage };
    if (!summary.points.length) throw new BadRequestException('Could not summarise this file. Please try again.');
    try {
      await this.prisma.$executeRawUnsafe('UPDATE "VaultDocumentVersion" SET "aiSummary" = $1::jsonb, "aiSummaryAt" = NOW() WHERE id = $2', JSON.stringify(summary), ver.id);
    } catch { /* not saved until the column exists */ }
    this.audit(user, { action: 'AI_SUMMARY', targetType: 'DOCUMENT', targetId: id, targetName: d.title, folderId: d.folderId, details: `v${ver.versionNo} · ${ver.fileName}` });
    return { summary: { ...summary, at: new Date() }, versionNo: ver.versionNo };
  }

  // ── The file itself ─────────────────────────────────────────────────────
  async file(user: any, id: number, opts: { download?: boolean; versionId?: number; inZip?: boolean }) {
    const v = await this.viewer(user);
    const d = await this.prisma.vaultDocument.findFirst({ where: { id, companyId: v.companyId } });
    if (!d) throw new NotFoundException('Document not found');
    const sup = this.isSuper(v.role);
    if (!sup) {
      if (!(await this.docOpenTo(d, v))) throw new NotFoundException('Document not found');
    }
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
      const out = await this.watermark(bytes, kind, ver.fileName, this.stampText(v));
      if (out) { bytes = out; type = 'application/pdf'; }
    }
    await this.prisma.vaultAccessLog.create({ data: { companyId: v.companyId, documentId: id, versionId: ver.id, employeeId: v.employeeId, action: opts.download ? 'DOWNLOAD' : 'OPEN' } });
    if (!opts.inZip) this.audit(user, { action: opts.download ? 'DOWNLOAD' : 'OPEN', targetType: 'DOCUMENT', targetId: id, targetName: d.title, folderId: d.folderId, details: `v${ver.versionNo} · ${ver.fileName}${opts.versionId ? ' (older version)' : ''}` });
    const name = type === 'application/pdf' && kind === 'image' ? ver.fileName.replace(/\.[^.]+$/, '.pdf') : ver.fileName;
    return { bytes, type, fileName: name.replace(/[^\w.\- ]+/g, '_') };
  }

  /** Bulk download multiple Vault documents as a single .zip archive (audience & download-permission enforced). */
  async downloadZip(user: any, documentIds: number[]) {
    const ids = [...new Set((documentIds || []).map(Number).filter((n) => Number.isFinite(n) && n > 0))];
    if (!ids.length) throw new BadRequestException('Select at least one document to download.');
    if (ids.length > 50) throw new BadRequestException('You can download up to 50 documents in one ZIP.');

    const JSZip = require('jszip');
    const zip = new JSZip();
    const usedNames = new Set<string>();
    const zipped: string[] = [];
    let added = 0;

    for (const id of ids) {
      try {
        const f = await this.file(user, id, { download: true, inZip: true });
        zipped.push(f.fileName);
        let entryName = f.fileName || `document-${id}`;
        if (usedNames.has(entryName.toLowerCase())) {
          const dot = entryName.lastIndexOf('.');
          const base = dot > 0 ? entryName.slice(0, dot) : entryName;
          const ext = dot > 0 ? entryName.slice(dot) : '';
          let n = 2;
          while (usedNames.has(`${base} (${n})${ext}`.toLowerCase())) n++;
          entryName = `${base} (${n})${ext}`;
        }
        usedNames.add(entryName.toLowerCase());
        zip.file(entryName, f.bytes);
        added++;
      } catch {
        // Skip documents that are view-only or inaccessible when mixed in a bulk selection.
      }
    }

    if (!added) throw new BadRequestException('None of the selected documents can be downloaded.');
    const bytes: Buffer = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE', compressionOptions: { level: 6 } });
    const dateStr = new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
    this.audit(user, { action: 'ZIP_DOWNLOAD', targetType: 'DOCUMENT', targetName: `${added} document${added === 1 ? '' : 's'} as ZIP`, details: zipped.join(', ') });
    return { bytes, fileName: `vault-documents-${dateStr}.zip`, count: added };
  }

  /** In-browser preview payload for Office files (.docx, .xlsx/.xls, .pptx). */
  async officePreview(user: any, id: number, versionId?: number) {
    const v = await this.viewer(user);
    const d = await this.prisma.vaultDocument.findFirst({ where: { id, companyId: v.companyId } });
    if (!d) throw new NotFoundException('Document not found');
    const sup = this.isSuper(v.role);
    if (!sup) {
      if (!(await this.docOpenTo(d, v))) throw new NotFoundException('Document not found');
    }
    // An older version (version history): Super Admin only.
    if (versionId && !sup) throw new NotFoundException('Document not found');
    const ver = await this.prisma.vaultDocumentVersion.findFirst({ where: { id: versionId || d.currentVersionId || -1, documentId: id } });
    if (!ver) throw new NotFoundException('File not found');

    const bytes = await this.readFile(ver.fileUrl);
    await this.prisma.vaultAccessLog.create({
      data: { companyId: v.companyId, documentId: id, versionId: ver.id, employeeId: v.employeeId, action: 'OPEN' },
    });
    this.audit(user, { action: 'OPEN', targetType: 'DOCUMENT', targetId: id, targetName: d.title, folderId: d.folderId, details: `v${ver.versionNo} · ${ver.fileName} (preview)` });

    const ext = (ver.fileName.toLowerCase().split('.').pop() || '').trim();

    if (VAULT_TEXT_EXT.includes(ext)) {
      const LIMIT = 300_000;
      const text = this.plainText(bytes, ext, LIMIT + 1);
      const stamp = !d.allowDownload && !sup ? this.stampText(v) : null;
      return { kind: 'text' as const, text: text.slice(0, LIMIT), truncated: bytes.length > LIMIT, lang: ext, stamp };
    }

    if (ext === 'docx') {
      const mammoth = require('mammoth');
      const sanitizeHtml = require('sanitize-html');
      const res = await mammoth.convertToHtml({ buffer: bytes });
      const html = sanitizeHtml(res.value || '', {
        allowedTags: [
          'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'p', 'br', 'hr', 'blockquote', 'pre', 'code',
          'ul', 'ol', 'li', 'strong', 'b', 'em', 'i', 'u', 's', 'sub', 'sup', 'span', 'div',
          'table', 'thead', 'tbody', 'tfoot', 'tr', 'th', 'td', 'a', 'img',
        ],
        allowedAttributes: {
          a: ['href', 'target', 'rel'],
          img: ['src', 'alt'],
          th: ['colspan', 'rowspan'],
          td: ['colspan', 'rowspan'],
        },
        allowedSchemes: ['http', 'https', 'mailto'],
        allowedSchemesByTag: { img: ['data'] },
      });
      return { kind: 'docx' as const, html };
    }

    if (ext === 'xlsx' || ext === 'xls' || ext === 'csv') {
      const XLSX = require('xlsx');
      const wb = XLSX.read(bytes, { type: 'buffer' });
      const sheets = (wb.SheetNames || []).slice(0, 15).map((name: string) => {
        const ws = wb.Sheets[name];
        const raw = XLSX.utils.sheet_to_json(ws, { header: 1, defval: '' }) as any[][];
        const maxRows = 500;
        const maxCols = 40;
        const truncated = raw.length > maxRows;
        const sliced = raw.slice(0, maxRows).map((row) =>
          (Array.isArray(row) ? row : []).slice(0, maxCols).map((cell) => (cell == null ? '' : String(cell))),
        );
        const colCount = sliced.reduce((m, r) => Math.max(m, r.length), 0);
        const rows = sliced.map((r) => (r.length < colCount ? [...r, ...Array(colCount - r.length).fill('')] : r));
        return { name, rows, totalRows: raw.length, truncated };
      });
      return { kind: 'xlsx' as const, sheets };
    }

    if (ext === 'pptx') {
      const JSZip = require('jszip');
      const zip = await JSZip.loadAsync(bytes);
      const slidePaths = Object.keys(zip.files)
        .filter((p) => /^ppt\/slides\/slide\d+\.xml$/i.test(p))
        .sort((a, b) => Number(a.match(/slide(\d+)\.xml/i)?.[1] || 0) - Number(b.match(/slide(\d+)\.xml/i)?.[1] || 0));

      const decodeXml = (s: string) =>
        s.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'");

      const slides: { index: number; title: string; lines: string[] }[] = [];
      for (let i = 0; i < slidePaths.length; i++) {
        const xml = await zip.files[slidePaths[i]].async('string');
        const paras = xml.match(/<a:p\b[^>]*>[\s\S]*?<\/a:p>/g) || [];
        const lines: string[] = [];
        for (const p of paras) {
          const runs = p.match(/<a:t\b[^>]*>([\s\S]*?)<\/a:t>/g) || [];
          const txt = runs.map((r) => decodeXml(r.replace(/<[^>]+>/g, ''))).join('').trim();
          if (txt) lines.push(txt);
        }
        const [title = `Slide ${i + 1}`, ...rest] = lines;
        slides.push({ index: i + 1, title, lines: rest });
      }
      return { kind: 'pptx' as const, slides };
    }

    return {
      kind: 'unsupported' as const,
      message: `This file can't be shown here. Download it to open it.`,
    };
  }

  // Keyed by version id, or `version:employee` for view-only documents, whose
  // thumbnails carry that person's name like the file itself (16 Dec 2026).
  private thumbCache = new Map<number | string, any>();
  private pdfThumbCache = new Map<number | string, Buffer>();

  /** The view-only stamp: the reader's name and today's date (IST), as on the file. */
  private stampText(v: Viewer) {
    return `${v.name} · ${new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10).split('-').reverse().join('-')}`;
  }

  /** Passive Page-1-only PDF buffer for visual Grid card thumbnails (does not log OPEN). */
  async pdfThumb(user: any, id: number): Promise<Buffer> {
    const v = await this.viewer(user);
    const d = await this.prisma.vaultDocument.findFirst({ where: { id, companyId: v.companyId } });
    if (!d) throw new NotFoundException('Document not found');
    const sup = this.isSuper(v.role);
    if (!sup) {
      if (!(await this.docOpenTo(d, v))) throw new NotFoundException('Document not found');
    }
    const ver = await this.prisma.vaultDocumentVersion.findFirst({ where: { id: d.currentVersionId || -1, documentId: id } });
    if (!ver) throw new NotFoundException('File not found');

    const stamp = !d.allowDownload && !sup;
    const cacheKey: number | string = stamp ? `${ver.id}:${v.employeeId}` : ver.id;
    const cached = this.pdfThumbCache.get(cacheKey);
    if (cached) return cached;

    let bytes = await this.readFile(ver.fileUrl);
    try {
      const { PDFDocument } = require('pdf-lib');
      const src = await PDFDocument.load(bytes, { ignoreEncryption: true });
      if (src.getPageCount() > 1) {
        const out = await PDFDocument.create();
        const [p1] = await out.copyPages(src, [0]);
        out.addPage(p1);
        bytes = Buffer.from(await out.save());
      }
    } catch {
      // If encrypted or special PDF, fall back to returning the original bytes.
    }
    // View-only (16 Dec 2026): never hand out a clean copy, not even page 1.
    if (stamp) {
      const out = await this.watermark(bytes, 'pdf', ver.fileName, this.stampText(v));
      if (!out) throw new NotFoundException('Preview not available');
      bytes = out;
    }

    if (this.pdfThumbCache.size >= 80) {
      const oldest = this.pdfThumbCache.keys().next().value;
      if (oldest !== undefined) this.pdfThumbCache.delete(oldest);
    }
    this.pdfThumbCache.set(cacheKey, bytes);
    return bytes;
  }

  /** Lightweight, cached thumbnail payload for Grid view cards (passive: does not log OPEN). */
  async thumbnail(user: any, id: number) {
    const v = await this.viewer(user);
    const d = await this.prisma.vaultDocument.findFirst({ where: { id, companyId: v.companyId } });
    if (!d) throw new NotFoundException('Document not found');
    const sup = this.isSuper(v.role);
    if (!sup) {
      if (!(await this.docOpenTo(d, v))) throw new NotFoundException('Document not found');
    }
    const ver = await this.prisma.vaultDocumentVersion.findFirst({ where: { id: d.currentVersionId || -1, documentId: id } });
    if (!ver) return { kind: 'icon' as const };

    // View-only: the picture must carry the reader's name, like opening it does.
    const stamp = !d.allowDownload && !sup;
    const cacheKey: number | string = stamp ? `${ver.id}:${v.employeeId}` : ver.id;
    const cached = this.thumbCache.get(cacheKey);
    if (cached) return cached;

    const ext = (ver.fileName.toLowerCase().split('.').pop() || '').trim();
    let result: any = { kind: 'icon' as const };
    // Archives, captures and other download-only files have no picture; don't read them.
    if (!['png', 'jpg', 'jpeg', 'webp', 'gif', 'xlsx', 'xls', 'csv', 'docx', 'pptx', ...VAULT_TEXT_EXT].includes(ext)) return result;

    try {
      const bytes = await this.readFile(ver.fileUrl);

      if (['png', 'jpg', 'jpeg', 'webp', 'gif'].includes(ext)) {
        if (stamp) {
          // No image library here, so a view-only image is sent as the same
          // stamped PDF the viewer gets; the card draws it like a PDF thumbnail.
          const out = bytes.length <= 2 * 1024 * 1024 ? await this.watermark(bytes, 'image', ver.fileName, this.stampText(v)) : null;
          if (out) result = { kind: 'stamped-pdf' as const, dataUrl: `data:application/pdf;base64,${out.toString('base64')}` };
        } else if (bytes.length <= 2 * 1024 * 1024) {
          const mime = ver.mimeType || (ext === 'png' ? 'image/png' : ext === 'webp' ? 'image/webp' : ext === 'gif' ? 'image/gif' : 'image/jpeg');
          result = { kind: 'image' as const, dataUrl: `data:${mime};base64,${bytes.toString('base64')}` };
        }
      } else if (ext === 'xlsx' || ext === 'xls' || ext === 'csv') {
        const XLSX = require('xlsx');
        // sheetRows: 10 keeps even huge 50k-row workbooks under ~5ms!
        const wb = XLSX.read(bytes, { type: 'buffer', sheetRows: 10 });
        const sheetName = wb.SheetNames?.[0];
        if (sheetName) {
          const raw = XLSX.utils.sheet_to_json(wb.Sheets[sheetName], { header: 1, defval: '' }) as any[][];
          const rows = raw.slice(0, 9).map((r) =>
            (Array.isArray(r) ? r : []).slice(0, 6).map((c) => String(c ?? '').trim().slice(0, 26)),
          );
          const cols = Math.min(6, Math.max(3, rows.reduce((m, r) => Math.max(m, r.length), 0)));
          const norm = rows.map((r) => (r.length < cols ? [...r, ...Array(cols - r.length).fill('')] : r));
          if (norm.length) result = { kind: 'xlsx' as const, sheetName, rows: norm };
        }
      } else if (VAULT_TEXT_EXT.includes(ext)) {
        const lines = this.plainText(bytes, ext, 8000).split(/\r?\n/).map((l) => l.trimEnd()).filter((l) => l.trim()).slice(0, 10).map((l) => l.slice(0, 90));
        if (lines.length) result = { kind: 'docx' as const, lines };
      } else if (ext === 'docx') {
        const mammoth = require('mammoth');
        const res = await mammoth.extractRawText({ buffer: bytes });
        const lines = String(res?.value || '')
          .split(/\r?\n/)
          .map((l) => l.trim())
          .filter(Boolean)
          .slice(0, 8)
          .map((l) => l.slice(0, 90));
        if (lines.length) result = { kind: 'docx' as const, lines };
      } else if (ext === 'pptx') {
        const JSZip = require('jszip');
        const zip = await JSZip.loadAsync(bytes);
        const slide1 = zip.files['ppt/slides/slide1.xml'];
        if (slide1) {
          const xml = await slide1.async('string');
          const decodeXml = (s: string) =>
            s.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'");
          const paras = xml.match(/<a:p\b[^>]*>[\s\S]*?<\/a:p>/g) || [];
          const lines: string[] = [];
          for (const p of paras) {
            const runs = p.match(/<a:t\b[^>]*>([\s\S]*?)<\/a:t>/g) || [];
            const txt = runs.map((r) => decodeXml(r.replace(/<[^>]+>/g, ''))).join('').trim();
            if (txt) lines.push(txt.slice(0, 80));
            if (lines.length >= 6) break;
          }
          if (lines.length) result = { kind: 'pptx' as const, title: lines[0], lines: lines.slice(1) };
        }
      } else if (ext === 'pdf') {
        const lines = String(await this.pdfText(bytes, 1))
          .split(/\r?\n/)
          .map((l) => l.trim())
          .filter(Boolean)
          .slice(0, 8)
          .map((l) => l.slice(0, 90));
        if (lines.length) result = { kind: 'pdf' as const, lines };
      }
    } catch {
      result = { kind: 'icon' as const };
    }

    // Bounded LRU cache (max 200 entries)
    if (this.thumbCache.size >= 200) {
      const oldestKey = this.thumbCache.keys().next().value;
      if (oldestKey !== undefined) this.thumbCache.delete(oldestKey);
    }
    this.thumbCache.set(cacheKey, result);
    return result;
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

  /** Pending notices for the signed-in employee (shown as popup in ERP & Vault until acknowledged). */
  async pendingNotices(u: any) {
    if (!u?.companyId || !u?.employeeId) return [];
    const viewer = await this.viewer(u);
    const now = Date.now();
    const docs = await this.prisma.vaultDocument.findMany({
      where: {
        companyId: u.companyId,
        status: 'PUBLISHED',
        OR: [{ isNotice: true }, { requireAck: true }],
      },
      orderBy: [{ publishedAt: 'desc' }, { updatedAt: 'desc' }],
    });
    if (!docs.length) return [];
    const fm = await this.folderMap(u.companyId);
    const visible = docs.filter((d) => {
      if (d.expiryDate && d.expiryDate.getTime() + DAY <= now) return false;
      const a = this.normaliseAudience(d.audience);
      return this.matches(a, viewer) && this.folderOpen(d.folderId, viewer, fm);
    });
    if (!visible.length) return [];
    const shaped = await this.shape(visible, u.employeeId);
    return shaped.filter((s) => !s.acknowledged);
  }

  /** Record "I have read & understood" acknowledgment for the current version of a document. */
  async acknowledge(u: any, docId: number) {
    if (!u?.employeeId) throw new BadRequestException('Only employees can acknowledge documents.');
    const d = await this.prisma.vaultDocument.findFirst({ where: { id: docId, companyId: u.companyId } });
    if (!d) throw new NotFoundException('Document not found');
    const ver = d.currentVersionId
      ? await this.prisma.vaultDocumentVersion.findUnique({ where: { id: d.currentVersionId }, select: { versionNo: true } })
      : null;
    const versionNo = ver?.versionNo || 1;
    await this.prisma.vaultAcknowledgment.upsert({
      where: { documentId_versionNo_employeeId: { documentId: d.id, versionNo, employeeId: u.employeeId } },
      create: { companyId: u.companyId, documentId: d.id, versionNo, employeeId: u.employeeId },
      update: { at: new Date() },
    });
    this.audit(u, {
      action: 'ACKNOWLEDGE',
      targetType: 'DOCUMENT',
      targetId: d.id,
      targetName: d.title,
      folderId: d.folderId,
      details: `Acknowledged v${versionNo}`,
    });
    // Notify Super Admins + document owner that this employee acknowledged the document
    this.notifyAcknowledged(u, d, versionNo).catch(() => undefined);
    return { acknowledged: true, documentId: d.id, versionNo };
  }

  private async notifyAcknowledged(u: any, d: { id: number; companyId: number; title: string; createdById: number | null }, versionNo: number) {
    const actorName = (await this.viewer(u)).name || 'An employee';
    const admins = await this.prisma.user.findMany({
      where: { companyId: d.companyId, role: { in: ['SUPERADMIN', 'SUPER_ADMIN'] } },
      select: { employee: { select: { id: true } } },
    });
    const recipientIds = new Set<number>();
    if (d.createdById) recipientIds.add(d.createdById);
    for (const adm of admins) if (adm.employee?.id) recipientIds.add(adm.employee.id);
    recipientIds.delete(u.employeeId);
    if (!recipientIds.size) return;
    await this.notifications.notifyEmployees([...recipientIds], {
      companyId: d.companyId,
      title: 'Document acknowledged',
      message: `${actorName} acknowledged "${d.title}" (v${versionNo}).`,
      type: 'SUCCESS',
      linkUrl: `/vault/doc/${d.id}`,
      excludeEmployeeId: u.employeeId,
    });
  }

  /** Super Admin: live tracker of who acknowledged vs who is still pending for a document. */
  async acknowledgments(companyId: number, role: string, id: number) {
    this.assertSuper(role);
    const d = await this.prisma.vaultDocument.findFirst({ where: { id, companyId } });
    if (!d) throw new NotFoundException('Document not found');
    const ver = d.currentVersionId
      ? await this.prisma.vaultDocumentVersion.findUnique({ where: { id: d.currentVersionId }, select: { versionNo: true } })
      : null;
    const versionNo = ver?.versionNo || 1;
    const [everyone, fm, acks] = await Promise.all([
      this.everyoneShaped(companyId),
      this.folderMap(companyId),
      this.prisma.vaultAcknowledgment.findMany({ where: { documentId: d.id, versionNo } }),
    ]);
    const ackMap = new Map(acks.map((a) => [a.employeeId, a.at]));
    const a = this.normaliseAudience(d.audience);
    const matched = everyone
      .filter((v) => v.employeeId != null && this.matches(a, v) && this.folderReaches(d.folderId, v, fm))
      .sort((x, y) => x.name.localeCompare(y.name));

    const acknowledged: any[] = [];
    const pending: any[] = [];
    for (const v of matched) {
      const base = {
        id: v.employeeId!,
        name: v.name,
        code: v.code || null,
        avatarUrl: v.avatarUrl || null,
        designation: v.designation || null,
        department: v.department || null,
      };
      const at = ackMap.get(v.employeeId!);
      if (at) acknowledged.push({ ...base, at });
      else pending.push(base);
    }
    acknowledged.sort((x, y) => new Date(y.at).getTime() - new Date(x.at).getTime());
    return {
      id: d.id,
      title: d.title,
      versionNo,
      total: matched.length,
      acknowledgedCount: acknowledged.length,
      pendingCount: pending.length,
      acknowledged,
      pending,
    };
  }

  /** Super Admin: send a reminder notification to everyone in the audience who hasn't acknowledged yet. */
  async remindUnread(u: any, id: number) {
    const tracker = await this.acknowledgments(u.companyId, u.role, id);
    const pendingIds = tracker.pending.map((p: any) => p.id);
    if (!pendingIds.length) return { reminded: 0 };
    await this.notifications.notifyEmployees(pendingIds, {
      companyId: u.companyId,
      title: 'Action required: Please read & acknowledge',
      message: `"${tracker.title}" (v${tracker.versionNo}) requires your read acknowledgment in Document Vault.`,
      type: 'WARNING',
      linkUrl: `/vault/doc/${tracker.id}`,
      excludeEmployeeId: null,
    });
    this.audit(u, {
      action: 'REMIND_UNREAD',
      targetType: 'DOCUMENT',
      targetId: tracker.id,
      targetName: tracker.title,
      details: `Reminded ${pendingIds.length} unread ${pendingIds.length === 1 ? 'person' : 'people'} (v${tracker.versionNo})`,
    });
    return { reminded: pendingIds.length };
  }

  // ── Notifications ───────────────────────────────────────────────────────
  private async notifyAudience(d: { id: number; companyId: number; title: string; audience: any; folderId?: number }, why: 'new' | 'version', actorEmployeeId: number | null) {
    const a = this.normaliseAudience(d.audience);
    const fm = await this.folderMap(d.companyId);
    // Only people who can actually open it: the document's audience and every folder above it.
    const people = (await this.everyoneShaped(d.companyId))
      .filter((v) => this.matches(a, v) && (d.folderId == null || this.folderOpen(d.folderId, v, fm)))
      .map((v) => v.employeeId);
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
    // Read the text of files uploaded before search inside files existed (16 Dec 2026).
    setTimeout(() => this.backfillText().catch((e) => this.logger.warn(`Vault text backfill: ${e?.message}`)), 20_000);
    this.timer = setInterval(() => {
      this.reviewSweep().catch((e) => this.logger.warn(`Review sweep: ${e?.message}`));
      this.auditCleanup().catch((e) => this.logger.warn(`Vault audit cleanup: ${e?.message}`));
    }, 60 * 60 * 1000);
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
