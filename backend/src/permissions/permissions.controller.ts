import { Controller, Get, Post, Put, Delete, Body, Param, UseGuards, Request, Query, ForbiddenException } from '@nestjs/common';
import { PermissionsService } from './permissions.service';
import { AuthGuard } from '../auth/auth.guard';
import { PermissionsGuard } from '../common/guards/permissions.guard';
import { Permissions } from '../common/decorators/permissions.decorator';

@Controller('permissions')
@UseGuards(AuthGuard, PermissionsGuard)
export class PermissionsController {
  constructor(private readonly permissionsService: PermissionsService) {}

  @Get()
  getAllPermissions(@Request() req: any, @Query('role') role?: string) {
    if (role) {
      return this.permissionsService.getPermissions(req.user.companyId, role);
    }
    return this.permissionsService.getAllPermissions(req.user.companyId);
  }

  @Post()
  @Permissions('settings/permissions')
  setPermission(@Request() req: any, @Body() body: { role: string, module: string, action: string, enabled: boolean }) {
    if (req.user.role !== 'SUPERADMIN' && req.user.role !== 'ADMIN') {
      throw new ForbiddenException('Only Administrators can update role permissions');
    }
    if (this.permissionsService.isSuperadminOnlyModule(body.module) && req.user.role !== 'SUPERADMIN') {
      throw new ForbiddenException('Only the super admin can change Website Chat access');
    }
    return this.permissionsService.setPermission(
      req.user.companyId,
      body.role,
      body.module,
      body.action,
      body.enabled,
      req.user.sub,
    );
  }

  /** Website Chat tabs the signed-in user may open — drives the route guard. */
  @Get('website-chat/me')
  websiteChatMe(@Request() req: any) {
    return this.permissionsService
      .websiteChatTabs(req.user.companyId, req.user.sub, req.user.role)
      .then((tabs) => ({ tabs }));
  }

  @Get('website-chat/users')
  websiteChatUsers(@Request() req: any) {
    this.assertSuperadmin(req);
    return this.permissionsService.websiteChatUserAccess(req.user.companyId);
  }

  @Put('website-chat/users/:userId')
  setWebsiteChatUser(@Request() req: any, @Param('userId') userId: string, @Body() body: { granted: boolean | null }) {
    this.assertSuperadmin(req);
    const granted = body?.granted === true ? true : body?.granted === false ? false : null;
    return this.permissionsService.setUserModuleAccess(req.user.companyId, Number(userId), 'website-chat', granted);
  }

  // ── 5 Dec 2026: per-person access (Super Admin) ──
  /** What I may do in a module, e.g. ?module=employees (buttons follow this). */
  @Get('me/actions')
  async myActions(@Request() req: any, @Query('module') module: string) {
    return { module, actions: await this.permissionsService.myActions(req.user, module) };
  }

  /** Menus and their actions, read from the live menu list. */
  @Get('catalogue')
  catalogue(@Request() req: any) {
    return this.permissionsService.catalogue(req.user.companyId);
  }

  /** People with their own Allow / Deny (Super Admin). */
  @Get('users-with-access')
  usersWithAccess(@Request() req: any) {
    this.assertSuperadminAll(req);
    return this.permissionsService.usersWithAccess(req.user.companyId);
  }

  /** Revoke all of one person's own Allow / Deny (Super Admin). */
  @Delete('users/:userId/access')
  revokeUserAccess(@Request() req: any, @Param('userId') userId: string) {
    this.assertSuperadminAll(req);
    return this.permissionsService.revokeUserAccess(req.user.companyId, req.user.sub, Number(userId));
  }

  /** History: ?userId= or ?role= (Super Admin). */
  @Get('history')
  history(@Request() req: any, @Query('userId') userId?: string, @Query('role') role?: string) {
    this.assertSuperadminAll(req);
    return this.permissionsService.accessHistory(req.user.companyId, { userId: userId ? Number(userId) : undefined, role });
  }

  @Get('users/:userId/access')
  userAccess(@Request() req: any, @Param('userId') userId: string) {
    this.assertSuperadminAll(req);
    return this.permissionsService.userAccess(req.user.companyId, Number(userId));
  }

  @Put('users/:userId/access')
  setUserAccess(@Request() req: any, @Param('userId') userId: string, @Body() body: { module: string; action?: string; granted: boolean | null }) {
    this.assertSuperadminAll(req);
    const granted = body?.granted === true ? true : body?.granted === false ? false : null;
    return this.permissionsService.setUserAccess(req.user.companyId, req.user.sub, Number(userId), body?.module, body?.action || 'VIEW', granted);
  }

  private assertSuperadminAll(req: any) {
    if (req.user.role !== 'SUPERADMIN') throw new ForbiddenException('Only the Super Admin can change a person\'s access.');
  }

  private assertSuperadmin(req: any) {
    if (req.user.role !== 'SUPERADMIN') throw new ForbiddenException('Only the super admin can manage Website Chat access');
  }
}
