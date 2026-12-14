import { BadRequestException, Injectable, Logger, NotFoundException, OnModuleInit } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

// Default sidebar access granted to the OFFICE_STAFF role the first time it's used.
// Auto-seeded once per company (idempotent) so the role shows up populated in the
// Permissions Matrix without needing a manual seed script run.
const OFFICE_STAFF_DEFAULT_MODULES = [
  'employees/me/profile',
  'attendance', 'attendance/timesheets', 'attendance/leaves', 'attendance/holidays',
  'appreciation', 'appreciation/list', 'appreciation/types',
  'payroll', 'payroll/processing', 'payroll/payslips', 'payroll/expenses',
  'assets', 'assets/inventory', 'assets/assignments', 'assets/requests'
];

/**
 * Website Chat is off for everyone but the super admin until the super admin
 * adds them on the Website Chat Access tab (UserModuleAccess). Unlike
 * other modules there is no ADMIN fallback: chats hold visitors' contact
 * details and the super admin decides who reads them.
 */
export const WEBSITE_CHAT_MODULE = 'website-chat';
export const WEBSITE_CHAT_TABS = ['website-chat/inbox', 'website-chat/knowledge-base', 'website-chat/widgets'];
/** Modules only the super admin may grant, by role or by person. */
const SUPERADMIN_ONLY_MODULES = [WEBSITE_CHAT_MODULE, ...WEBSITE_CHAT_TABS];

/**
 * 5 Dec 2026: actions beyond "can open the menu", per module. A module is
 * added here when it is moved onto the shared check (one module at a time).
 * Menus themselves come from the Menu table, so new menus show up on the
 * Roles & Permissions page without a code change.
 */
export const ACTION_CATALOGUE: Record<string, { key: string; label: string }[]> = {
  assets: [
    { key: 'ADD', label: 'Add' },
    { key: 'EDIT', label: 'Edit' },
    { key: 'ASSIGN', label: 'Assign' },
    { key: 'RETURN', label: 'Take back' },
    { key: 'STOCK', label: 'Change stock' },
    { key: 'DELETE', label: 'Delete' },
  ],
  employees: [
    { key: 'ADD', label: 'Add' },
    { key: 'IMPORT', label: 'Import CSV' },
    { key: 'EDIT', label: 'Edit profile' },
    { key: 'DOCUMENTS', label: 'Manage documents' },
    { key: 'SEND_EMAILS', label: 'Send login / welcome emails' },
    { key: 'CHANGE_ROLE', label: 'Change role & manager' },
    { key: 'DELETE', label: 'Deactivate / delete' },
  ],
};

/**
 * What a role gets the first time a module is moved onto the shared check, so
 * nobody loses what the old hard-coded rule gave them. Written once per
 * company; after that the Permissions Matrix decides.
 */
const DEFAULT_ROLE_ACTIONS: Record<string, Record<string, string[]>> = {
  employees: {
    HR: ['ADD', 'IMPORT', 'EDIT', 'DOCUMENTS', 'SEND_EMAILS', 'DELETE'],
    ADMIN: ['ADD', 'IMPORT', 'EDIT', 'DOCUMENTS', 'SEND_EMAILS', 'DELETE'],
  },
};

/** Per-person key in UserModuleAccess: the module for VIEW, else "module#ACTION". */
export const overrideKey = (module: string, action = 'VIEW') => (!action || action === 'VIEW' ? module : `${module}#${action}`);

@Injectable()
export class PermissionsService implements OnModuleInit {
  private readonly logger = new Logger(PermissionsService.name);

  constructor(private prisma: PrismaService) {}

  async onModuleInit() {
    await this.seedDefaultRoleActions().catch((e) => this.logger.error('Failed to seed default role actions', e));
    try {
      const existing = await this.prisma.rolePermission.findFirst({
        where: { role: 'OFFICE_STAFF' }
      });
      if (existing) return;

      const companies = await this.prisma.company.findMany({ select: { id: true } });
      for (const company of companies) {
        for (const module of OFFICE_STAFF_DEFAULT_MODULES) {
          await this.prisma.rolePermission.upsert({
            where: {
              role_module_action_companyId: {
                role: 'OFFICE_STAFF', module, action: 'VIEW', companyId: company.id
              }
            },
            update: {},
            create: {
              role: 'OFFICE_STAFF', module, action: 'VIEW', companyId: company.id
            }
          });
        }
      }
      this.logger.log('OFFICE_STAFF default permissions auto-seeded successfully.');
    } catch (err) {
      this.logger.error('Failed to auto-seed OFFICE_STAFF permissions:', err);
    }
  }

  /** Once per company and module: the role defaults above (see DEFAULT_ROLE_ACTIONS). */
  private async seedDefaultRoleActions() {
    const companies = await this.prisma.company.findMany({ select: { id: true } });
    for (const [module, byRole] of Object.entries(DEFAULT_ROLE_ACTIONS)) {
      const keys = (ACTION_CATALOGUE[module] || []).map((a) => a.key);
      for (const { id: companyId } of companies) {
        const marker = await this.prisma.rolePermission.findFirst({ where: { companyId, module, action: { in: keys } } });
        if (marker) continue;
        for (const [role, actions] of Object.entries(byRole)) {
          await this.prisma.rolePermission.createMany({ data: actions.map((action) => ({ role, module, action, companyId })), skipDuplicates: true });
        }
        this.logger.log(`Default ${module} actions written for company ${companyId}`);
      }
    }
  }

  /**
   * Shared action check (5 Dec 2026). true = allowed (Super Admin, the
   * person's Allow, or their role is ticked), false = the person is denied,
   * null = nothing set (callers may keep their older rules, e.g. self-edit).
   */
  async decide(user: { companyId: number; role: string; sub?: number }, module: string, action: string): Promise<boolean | null> {
    if (user?.role === 'SUPERADMIN') return true;
    const userId = Number(user?.sub) || 0;
    if (userId) {
      const o = await this.prisma.userModuleAccess.findUnique({ where: { userId_module: { userId, module: overrideKey(module, action) } } });
      if (o) return o.granted;
    }
    const r = await this.prisma.rolePermission.findUnique({ where: { role_module_action_companyId: { role: user.role, module, action, companyId: user.companyId } } });
    return r ? true : null;
  }

  /** Every catalogued action this user may do in a module (buttons follow this). */
  async myActions(user: { companyId: number; role: string; sub?: number }, module: string): Promise<string[]> {
    const keys = (ACTION_CATALOGUE[module] || []).map((a) => a.key);
    const out: string[] = [];
    for (const k of keys) if ((await this.decide(user, module, k)) === true) out.push(k);
    return out;
  }

  async getPermissions(companyId: number, role: string) {
    return this.prisma.rolePermission.findMany({
      where: { companyId, role }
    });
  }

  async getAllPermissions(companyId: number) {
    return this.prisma.rolePermission.findMany({
      where: { companyId }
    });
  }

  async setPermission(companyId: number, role: string, module: string, action: string, enabled: boolean, actorId?: number) {
    // 5 Dec 2026: role changes are kept in the audit log too (History on Roles & Permissions).
    if (actorId) {
      const had = await this.prisma.rolePermission.findUnique({ where: { role_module_action_companyId: { role, module, action, companyId } } });
      if (!!had !== enabled) await this.prisma.auditLog.create({ data: {
        companyId, actorId, action: 'ROLE_PERMISSION_CHANGED', entityType: 'Role', entityId: role,
        oldValue: { module, action, enabled: !!had } as any, newValue: { module, action, enabled } as any,
      } }).catch(() => null);
    }
    if (enabled) {
      return this.prisma.rolePermission.upsert({
        where: {
          role_module_action_companyId: {
            role, module, action, companyId
          }
        },
        update: {},
        create: {
          role, module, action, companyId
        }
      });
    } else {
      return this.prisma.rolePermission.deleteMany({
        where: { role, module, action, companyId }
      });
    }
  }

  async hasPermission(companyId: number, role: string, module: string, action: string, userId?: number): Promise<boolean> {
    // A person's own Allow / Deny wins over their role (5 Dec 2026).
    if (userId) {
      const o = await this.prisma.userModuleAccess.findUnique({ where: { userId_module: { userId, module: overrideKey(module, action) } } });
      if (o) return o.granted;
    }
    const perm = await this.prisma.rolePermission.findUnique({
      where: {
        role_module_action_companyId: {
          role, module, action, companyId
        }
      }
    });
    return !!perm;
  }

  isSuperadminOnlyModule(module: string) {
    return SUPERADMIN_ONLY_MODULES.includes(module);
  }

  /**
   * Which Website Chat tabs this user may open (empty = no access). Only the
   * super admin and people the super admin added on the Website Chat Access
   * tab get in — roles never grant it.
   */
  async websiteChatTabs(companyId: number, userId: number, role: string): Promise<string[]> {
    if (role === 'SUPERADMIN') return [...WEBSITE_CHAT_TABS];
    if (!userId) return [];
    const override = await this.prisma.userModuleAccess.findUnique({
      where: { userId_module: { userId, module: WEBSITE_CHAT_MODULE } },
    });
    return override?.granted ? [...WEBSITE_CHAT_TABS] : [];
  }

  /** Active users who can open the Website Chat inbox — who to alert when a visitor needs a person. */
  async websiteChatInboxTeam(companyId: number): Promise<{ employeeId: number; email: string }[]> {
    const users = await this.prisma.user.findMany({
      where: {
        companyId,
        status: { not: 'SUSPENDED' },
        employee: { isNot: null },
        OR: [
          { role: 'SUPERADMIN' },
          { moduleAccess: { some: { module: WEBSITE_CHAT_MODULE, granted: true } } },
        ],
      },
      select: { email: true, employee: { select: { id: true } } },
    });
    return users.filter((u) => u.employee).map((u) => ({ employeeId: u.employee!.id, email: u.email }));
  }

  /** Everyone in the company with their Website Chat access, for the super admin's per-user panel. */
  async websiteChatUserAccess(companyId: number) {
    const users = await this.prisma.user.findMany({
      where: { companyId },
      select: {
        id: true, email: true, role: true, status: true,
        employee: {
          select: {
            firstName: true,
            lastName: true,
            avatarUrl: true,
            designation: { select: { name: true } },
            department: { select: { name: true } },
          },
        },
        moduleAccess: { where: { module: WEBSITE_CHAT_MODULE }, select: { granted: true } },
      },
      orderBy: { email: 'asc' },
    });
    return users.map((u) => {
      const override = u.moduleAccess[0]?.granted;
      const fromRole = u.role === 'SUPERADMIN';
      return {
        userId: u.id,
        name: u.employee ? `${u.employee.firstName} ${u.employee.lastName}`.trim() : u.email,
        email: u.email,
        role: u.role,
        avatarUrl: u.employee?.avatarUrl || null,
        designation: u.employee?.designation?.name || null,
        department: u.employee?.department?.name || null,
        // Inactive in this app means a SUSPENDED account (see timesheets.service).
        isActive: u.status !== 'SUSPENDED',
        // Chat alerts go to employees, so a login without a profile gets none.
        hasEmployee: !!u.employee,
        fromRole,
        override: override === undefined ? null : override,
        hasAccess: u.role === 'SUPERADMIN' ? true : override ?? fromRole,
      };
    });
  }

  /** granted: true = show, false = hide, null = follow the role again. */
  async setUserModuleAccess(companyId: number, userId: number, module: string, granted: boolean | null) {
    if (module !== WEBSITE_CHAT_MODULE) throw new BadRequestException('Per-user access is only available for Website Chat.');
    const user = await this.prisma.user.findFirst({ where: { id: userId, companyId }, select: { id: true, role: true, status: true } });
    if (!user) throw new NotFoundException('User not found');
    if (user.role === 'SUPERADMIN') throw new BadRequestException('Super admins always have access.');
    if (granted === true && user.status === 'SUSPENDED') throw new BadRequestException('This user is inactive.');
    if (granted === null) {
      await this.prisma.userModuleAccess.deleteMany({ where: { userId, module } });
    } else {
      await this.prisma.userModuleAccess.upsert({
        where: { userId_module: { userId, module } },
        update: { granted },
        create: { userId, module, granted },
      });
    }
    return { success: true };
  }

  // ── 5 Dec 2026: per-person access for every menu and action ─────────────

  /**
   * Menus a role opens before any per-person Allow / Deny: the ticked ones
   * plus those everybody gets (dashboard, own profile, tickets …). Used by the
   * sidebar and by the User Access tab, so both always agree (5 Dec 2026).
   */
  async roleMenuModules(companyId: number, userId: number, roleName: string): Promise<Set<string>> {
    // 4. Fetch RolePermissions for standard roles
    const rolePermissions = await this.prisma.rolePermission.findMany({
      where: { companyId, role: roleName, action: 'VIEW' }
    });
    
    const allowedModules = new Set(rolePermissions.map(p => p.module));
    
    // Always allow overview (dashboard), profile, and tickets (all employees can raise/view tickets)
    allowedModules.add('overview');
    allowedModules.add('employees/me/profile');
    allowedModules.add('dashboard');
    allowedModules.add('crm/tickets');
    // Anybody can be sent on a field visit, and the geofenced clock lives on
    // this screen — so it is granted like the profile rather than through the
    // projects permission, which most people on a trip do not have.
    allowedModules.add('field-visits/my');
    // Self-service account security (two-factor setup). Every role manages their
    // own, so it is granted alongside the profile rather than via RolePermission.
    allowedModules.add('settings/security');

    // HR publishes company announcements. Notice Board posting is enforced by
    // the Notices service; this grant makes the board visible in HR's sidebar
    // even when no explicit RolePermission row exists yet.
    if (roleName === 'HR') allowedModules.add('notices');

    // Document Vault (14 Dec 2026): everyone has it; what each person sees inside
    // is decided per document by its audience (VaultService).
    allowedModules.add('vault');

    // Approvals: anyone who can decide something — every role but a plain
    // employee, and a plain employee who manages people (19 Oct 2026).
    if (roleName !== 'EMPLOYEE') allowedModules.add('approvals');
    else {
      const me = await this.prisma.employee.findFirst({ where: { userId }, select: { id: true } });
      if (me && (await this.prisma.employee.count({ where: { managerId: me.id } })) > 0) allowedModules.add('approvals');
    }

    // Who has documents or details missing: the report HR and admins follow
    // up with (the endpoint allows the same roles).
    // Super Admin only since 12 Nov 2026 (the super admin sees every module anyway).
    allowedModules.delete('employees/profile-completion');
    // Pay profiles: Finance and admins change them, HR looks (the API enforces which).
    if (['ADMIN', 'HR', 'FINANCE'].includes(roleName)) allowedModules.add('payroll/pay-profiles');

    // Live journeys map: finance (the super admin sees every module anyway).
    // The endpoint enforces the same rule.
    if (roleName === 'FINANCE') allowedModules.add('field-visits/live');

    // The Delivery section's children all ride on the single 'projects'
    // permission. Renaming the sidebar entry must not quietly revoke access:
    // every role that could reach Projects before can reach all of Delivery
    // now, and there is nothing new for an administrator to grant.
    //
    // Field Visits was already doing this — a visit is always logged against a
    // project — and Tasks and Timesheet are the same work seen from a
    // different angle, not a separate permission surface.
    if (allowedModules.has('projects')) {
      ['field-visits', 'field-visits/requests', 'tasks', 'timesheets']
        .forEach((m) => allowedModules.add(m));
    }

    // The leave quota report is a read-only view of balances that the
    // attendance permission already covers, and the endpoint scopes anyone who
    // is not an admin or HR to their own row — so there is nothing extra for an
    // administrator to grant, and no separate module to invent.
    if (allowedModules.has('attendance')) allowedModules.add('attendance/leave-quota');

    // If role has NO permissions defined yet, apply a safe default fallback
    if (rolePermissions.length === 0) {
      if (['ADMIN', 'HR', 'FINANCE'].includes(roleName)) {
        ['assets', 'assets/inventory', 'assets/assignments', 'assets/requests', 'clients', 'careers'].forEach(m => allowedModules.add(m));
      } else {
        ['assets', 'assets/requests', 'careers'].forEach(m => allowedModules.add(m));
      }
    }

    return allowedModules;
  }

  /** Allow / Deny set for this person: key → granted. */
  async userOverrides(userId: number): Promise<Map<string, boolean>> {
    if (!userId) return new Map();
    const rows = await this.prisma.userModuleAccess.findMany({ where: { userId }, select: { module: true, granted: true } });
    return new Map(rows.map((r) => [r.module, r.granted]));
  }

  /** Every menu and sub-menu (from the Menu table) with the actions it has. */
  async catalogue(companyId: number) {
    const menus = await this.prisma.menu.findMany({
      where: { isActive: true, OR: [{ companyId: null }, { companyId }] },
      select: { id: true, parentId: true, title: true, route: true, displayOrder: true },
      orderBy: { displayOrder: 'asc' },
    });
    const idOf = (m: { route: string | null; title: string }) =>
      m.route === '/careers' ? 'recruitment/careers-page' : m.route ? m.route.replace(/^\//, '').split('?')[0] : m.title.toLowerCase().replace(/ /g, '-');
    const sections = menus.filter((m) => m.parentId === null);
    const out: { module: string; title: string; section: string; children: { module: string; title: string }[]; actions: { key: string; label: string }[] }[] = [];
    const seen = new Set<string>();
    for (const sec of sections) {
      for (const item of menus.filter((m) => m.parentId === sec.id)) {
        // Delivery rides on the 'projects' permission; Website Chat has its own tab.
        const module = idOf(item) === 'delivery' ? 'projects' : idOf(item);
        if (seen.has(module) || module === 'attendance/all' || module.startsWith(WEBSITE_CHAT_MODULE)) continue;
        seen.add(module);
        const children = menus
          .filter((c) => c.parentId === item.id && c.route !== '/attendance/all' && !String(c.route || '').includes('?setup='))
          .map((c) => ({ module: idOf(c), title: c.title }))
          .filter((c, i, a) => c.module !== module && a.findIndex((x) => x.module === c.module) === i);
        out.push({ module, title: item.title, section: sec.title, children, actions: ACTION_CATALOGUE[module] || [] });
      }
    }
    return out;
  }

  /** One person's access: what the role gives and their own Allow / Deny, per menu and action. */
  async userAccess(companyId: number, userId: number) {
    const user = await this.prisma.user.findFirst({
      where: { id: userId, companyId },
      select: { id: true, email: true, role: true, employee: { select: { firstName: true, lastName: true, avatarUrl: true } } },
    });
    if (!user) throw new NotFoundException('User not found');
    const [cat, rolePerms, overrides] = await Promise.all([
      this.catalogue(companyId),
      this.prisma.rolePermission.findMany({ where: { companyId, role: user.role }, select: { module: true, action: true } }),
      this.userOverrides(userId),
    ]);
    const roleHas = new Set(rolePerms.map((p) => `${p.module}|${p.action}`));
    // What the side menu really shows from the role (includes menus everyone gets).
    const roleMenus = await this.roleMenuModules(companyId, userId, user.role);
    for (const m of roleMenus) roleHas.add(`${m}|VIEW`);
    // A menu with sub-menus is shown when any of its sub-menus is.
    for (const m of cat) if (m.children.some((c) => roleMenus.has(c.module))) roleHas.add(`${m.module}|VIEW`);
    const isAll = user.role === 'SUPERADMIN' || user.role === 'ADMIN';
    const cell = (module: string, action: string) => ({
      fromRole: isAll || roleHas.has(`${module}|${action}`),
      override: overrides.has(overrideKey(module, action)) ? overrides.get(overrideKey(module, action))! : null,
    });
    return {
      user: {
        id: user.id, email: user.email, role: user.role, avatarUrl: user.employee?.avatarUrl || null,
        name: user.employee ? `${user.employee.firstName} ${user.employee.lastName || ''}`.trim() : user.email,
      },
      modules: cat.map((m) => ({
        ...m,
        view: cell(m.module, 'VIEW'),
        children: m.children.map((c) => ({ ...c, view: cell(c.module, 'VIEW') })),
        actions: m.actions.map((a) => ({ ...a, ...cell(m.module, a.key) })),
      })),
      overrideCount: [...overrides.keys()].filter((k) => !k.startsWith(WEBSITE_CHAT_MODULE)).length,
    };
  }

  /** Everyone with their own Allow / Deny (not Website Chat), for the User Access table. */
  async usersWithAccess(companyId: number) {
    const rows = await this.prisma.userModuleAccess.findMany({
      where: { user: { companyId }, NOT: { module: { startsWith: WEBSITE_CHAT_MODULE } } },
      select: { userId: true, module: true, granted: true, updatedAt: true },
    });
    if (!rows.length) return [];
    const ids = [...new Set(rows.map((r) => r.userId))];
    const [users, logs, cat] = await Promise.all([
      this.prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, email: true, role: true, status: true, employee: { select: { firstName: true, lastName: true, avatarUrl: true, department: { select: { name: true } } } } } }),
      this.prisma.auditLog.findMany({ where: { companyId, action: 'USER_ACCESS_CHANGED', entityType: 'User', entityId: { in: ids.map(String) } }, orderBy: { createdAt: 'desc' }, select: { entityId: true, actorId: true, createdAt: true } }),
      this.catalogue(companyId),
    ]);
    const lastBy = new Map<string, { actorId: number | null; at: Date }>();
    for (const l of logs) if (!lastBy.has(l.entityId)) lastBy.set(l.entityId, { actorId: l.actorId, at: l.createdAt });
    const actorIds = [...new Set([...lastBy.values()].map((v) => v.actorId).filter(Boolean))] as number[];
    const actors = actorIds.length ? await this.prisma.user.findMany({ where: { id: { in: actorIds } }, select: { id: true, email: true, employee: { select: { firstName: true, lastName: true } } } }) : [];
    const actorName = new Map(actors.map((a) => [a.id, a.employee ? `${a.employee.firstName} ${a.employee.lastName || ''}`.trim() : a.email]));
    const title = (module: string, action: string) => {
      let t = module;
      for (const m of cat) { if (m.module === module) { t = m.title; break; } const c = m.children.find((x) => x.module === module); if (c) { t = `${m.title} › ${c.title}`; break; } }
      const a = action === 'VIEW' ? '' : ' · ' + ((ACTION_CATALOGUE[module] || []).find((x) => x.key === action)?.label || action);
      return t + a;
    };
    return users.map((u) => {
      const mine = rows.filter((r) => r.userId === u.id);
      const items = mine.map((r) => { const [m, a] = r.module.split('#'); return { label: title(m, a || 'VIEW'), granted: r.granted }; });
      const last = lastBy.get(String(u.id));
      const fallbackAt = mine.reduce((d, r) => (r.updatedAt > d ? r.updatedAt : d), new Date(0));
      return {
        userId: u.id, email: u.email, role: u.role, isActive: u.status !== 'SUSPENDED',
        name: u.employee ? `${u.employee.firstName} ${u.employee.lastName || ''}`.trim() : u.email,
        avatarUrl: u.employee?.avatarUrl || null, department: u.employee?.department?.name || null,
        allowed: items.filter((i) => i.granted).map((i) => i.label),
        denied: items.filter((i) => !i.granted).map((i) => i.label),
        lastChangedAt: last?.at || fallbackAt, lastChangedBy: last?.actorId ? actorName.get(last.actorId) || null : null,
      };
    }).sort((a, b) => +new Date(b.lastChangedAt) - +new Date(a.lastChangedAt));
  }

  /** Revoke: remove every Allow / Deny of this person (Website Chat untouched). Each is logged. */
  async revokeUserAccess(companyId: number, actorId: number, userId: number) {
    const user = await this.prisma.user.findFirst({ where: { id: userId, companyId }, select: { id: true, email: true } });
    if (!user) throw new NotFoundException('User not found');
    const rows = await this.prisma.userModuleAccess.findMany({ where: { userId, NOT: { module: { startsWith: WEBSITE_CHAT_MODULE } } } });
    for (const r of rows) {
      await this.prisma.userModuleAccess.delete({ where: { id: r.id } });
      await this.prisma.auditLog.create({ data: {
        companyId, actorId, action: 'USER_ACCESS_CHANGED', entityType: 'User', entityId: String(userId),
        oldValue: { key: r.module, granted: r.granted } as any, newValue: { key: r.module, granted: null, email: user.email, revoked: true } as any,
      } }).catch(() => null);
    }
    return { removed: rows.length };
  }

  /** Access history: one person's Allow / Deny changes, or a role's changes. Newest first. */
  async accessHistory(companyId: number, q: { userId?: number; role?: string }) {
    const where: any = { companyId };
    if (q.userId) Object.assign(where, { action: 'USER_ACCESS_CHANGED', entityType: 'User', entityId: String(q.userId) });
    else if (q.role) Object.assign(where, { action: 'ROLE_PERMISSION_CHANGED', entityType: 'Role', entityId: q.role });
    else where.action = { in: ['USER_ACCESS_CHANGED', 'ROLE_PERMISSION_CHANGED'] };
    const rows = await this.prisma.auditLog.findMany({ where, orderBy: { createdAt: 'desc' }, take: 200 });
    const actorIds = [...new Set(rows.map((r) => r.actorId).filter(Boolean))] as number[];
    const actors = actorIds.length ? await this.prisma.user.findMany({
      where: { id: { in: actorIds } },
      select: { id: true, email: true, employee: { select: { firstName: true, lastName: true, avatarUrl: true } } },
    }) : [];
    const nameOf = new Map(actors.map((a) => [a.id, { name: a.employee ? `${a.employee.firstName} ${a.employee.lastName || ''}`.trim() : a.email, avatarUrl: a.employee?.avatarUrl || null }]));
    const cat = await this.catalogue(companyId);
    const title = (module: string) => {
      for (const m of cat) {
        if (m.module === module) return m.title;
        const c = m.children.find((x) => x.module === module);
        if (c) return `${m.title} › ${c.title}`;
      }
      return module;
    };
    const actLabel = (module: string, action: string) =>
      !action || action === 'VIEW' ? 'Show menu' : action === 'VIEW_ALL' ? 'See everything' : (ACTION_CATALOGUE[module.split('/')[0]] || []).find((a) => a.key === action)?.label || action;
    return rows.map((r) => {
      const nv: any = r.newValue || {}; const ov: any = r.oldValue || {};
      let module = nv.module, action = nv.action, to: any, from: any;
      if (r.action === 'USER_ACCESS_CHANGED') {
        const [m, a] = String(nv.key || '').split('#'); module = m; action = a || 'VIEW';
        to = nv.granted ?? null; from = ov.granted ?? null;
      } else { to = !!nv.enabled; from = !!ov.enabled; }
      return {
        id: r.id, at: r.createdAt, kind: r.action === 'USER_ACCESS_CHANGED' ? 'person' : 'role', target: r.entityId,
        menu: title(module), what: actLabel(module, action), from, to,
        by: nameOf.get(r.actorId as number) || { name: 'Unknown', avatarUrl: null },
      };
    });
  }

  /** granted: true = Allow, false = Deny, null = follow the role. Logged in the audit log. */
  async setUserAccess(companyId: number, actorId: number, userId: number, module: string, action: string, granted: boolean | null) {
    if (!module) throw new BadRequestException('Pick a menu.');
    if (this.isSuperadminOnlyModule(module)) return this.setUserModuleAccess(companyId, userId, WEBSITE_CHAT_MODULE, granted);
    action = String(action || 'VIEW').toUpperCase();
    if (action !== 'VIEW' && !(ACTION_CATALOGUE[module] || []).some((a) => a.key === action)) throw new BadRequestException('Unknown action for this menu.');
    const user = await this.prisma.user.findFirst({ where: { id: userId, companyId }, select: { id: true, role: true, email: true } });
    if (!user) throw new NotFoundException('User not found');
    if (user.role === 'SUPERADMIN') throw new BadRequestException('Super admins always have full access.');
    const key = overrideKey(module, action);
    const before = await this.prisma.userModuleAccess.findUnique({ where: { userId_module: { userId, module: key } } });
    if (granted === null) await this.prisma.userModuleAccess.deleteMany({ where: { userId, module: key } });
    else await this.prisma.userModuleAccess.upsert({ where: { userId_module: { userId, module: key } }, update: { granted }, create: { userId, module: key, granted } });
    await this.prisma.auditLog.create({ data: {
      companyId, actorId, action: 'USER_ACCESS_CHANGED', entityType: 'User', entityId: String(userId),
      oldValue: { key, granted: before ? before.granted : null } as any,
      newValue: { key, granted, email: user.email } as any,
    } }).catch(() => null);
    return { success: true };
  }
}
