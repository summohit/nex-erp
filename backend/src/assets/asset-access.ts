import { CanActivate, ExecutionContext, ForbiddenException, Injectable, SetMetadata } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { PrismaService } from '../prisma/prisma.service';

/**
 * 3 Dec 2026: Assets actions are given per person by the Super Admin
 * (SystemSetting.assetAccess). Since 5 Dec 2026 roles and per-person
 * Allow / Deny on Roles & Permissions count too (Delete included). Anyone not listed
 * may only view (and raise hardware requests).
 */
export const ASSET_ACTIONS = ['ADD', 'EDIT', 'ASSIGN', 'RETURN', 'STOCK'] as const;
export type AssetActionName = (typeof ASSET_ACTIONS)[number] | 'DELETE';
export const AssetAction = (a: AssetActionName) => SetMetadata('assetAction', a);
const LABEL: Record<string, string> = { ADD: 'add', EDIT: 'edit', ASSIGN: 'assign', RETURN: 'take back', STOCK: 'change stock', DELETE: 'delete' };

const ALL = [...ASSET_ACTIONS, 'DELETE'];

/**
 * 5 Dec 2026: Assets is the first module on the shared Roles & Permissions
 * check. What a person may do = the old per-person Assets list + what their
 * role is given (Roles & Permissions → Permissions Matrix), then the Super
 * Admin's Allow / Deny for that person (User access tab) wins.
 */
export async function assetActionsFor(prisma: PrismaService, companyId: number, role: string, employeeId: number | null, userId?: number | null): Promise<string[]> {
  if (role === 'SUPERADMIN') return [...ALL];
  const have = new Set<string>();
  if (employeeId) {
    const s = await prisma.systemSetting.findUnique({ where: { companyId }, select: { assetAccess: true } as any }) as any;
    const map = (s?.assetAccess || {}) as Record<string, string[]>;
    (map[String(employeeId)] || []).filter((a) => (ASSET_ACTIONS as readonly string[]).includes(a)).forEach((a) => have.add(a));
  }
  const rolePerms = await prisma.rolePermission.findMany({ where: { companyId, role, module: 'assets', action: { in: ALL } }, select: { action: true } });
  rolePerms.forEach((p) => have.add(p.action));
  if (userId) {
    const own = await prisma.userModuleAccess.findMany({ where: { userId, module: { startsWith: 'assets#' } }, select: { module: true, granted: true } });
    for (const o of own) { const a = o.module.split('#')[1]; if (o.granted) have.add(a); else have.delete(a); }
  }
  return ALL.filter((a) => have.has(a));
}

@Injectable()
export class AssetActionGuard implements CanActivate {
  constructor(private reflector: Reflector, private prisma: PrismaService) {}
  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const action = this.reflector.get<AssetActionName>('assetAction', ctx.getHandler());
    if (!action) return true;
    const req = ctx.switchToHttp().getRequest();
    const role = req.user?.role;
    if (role === 'SUPERADMIN') return true;
    const mine = await assetActionsFor(this.prisma, req.user?.companyId, role, Number(req.user?.employeeId) || null, Number(req.user?.sub) || null);
    if (!mine.includes(action)) throw new ForbiddenException(`You don't have permission to ${LABEL[action]} in Assets. Ask the Super Admin.`);
    return true;
  }
}
