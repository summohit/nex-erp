import { CanActivate, ExecutionContext, ForbiddenException, Injectable, SetMetadata } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { PrismaService } from '../prisma/prisma.service';

/**
 * 3 Dec 2026: Assets actions are given per person by the Super Admin
 * (SystemSetting.assetAccess). Delete is Super Admin only. Anyone not listed
 * may only view (and raise hardware requests).
 */
export const ASSET_ACTIONS = ['ADD', 'EDIT', 'ASSIGN', 'RETURN', 'STOCK'] as const;
export type AssetActionName = (typeof ASSET_ACTIONS)[number] | 'DELETE';
export const AssetAction = (a: AssetActionName) => SetMetadata('assetAction', a);
const LABEL: Record<string, string> = { ADD: 'add', EDIT: 'edit', ASSIGN: 'assign', RETURN: 'take back', STOCK: 'change stock', DELETE: 'delete' };

export async function assetActionsFor(prisma: PrismaService, companyId: number, role: string, employeeId: number | null): Promise<string[]> {
  if (role === 'SUPERADMIN') return [...ASSET_ACTIONS, 'DELETE'];
  if (!employeeId) return [];
  const s = await prisma.systemSetting.findUnique({ where: { companyId }, select: { assetAccess: true } as any }) as any;
  const map = (s?.assetAccess || {}) as Record<string, string[]>;
  return (map[String(employeeId)] || []).filter((a) => (ASSET_ACTIONS as readonly string[]).includes(a));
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
    if (action === 'DELETE') throw new ForbiddenException('Only the Super Admin can delete in Assets.');
    const mine = await assetActionsFor(this.prisma, req.user?.companyId, role, Number(req.user?.employeeId) || null);
    if (!mine.includes(action)) throw new ForbiddenException(`You don't have permission to ${LABEL[action]} in Assets. Ask the Super Admin.`);
    return true;
  }
}
