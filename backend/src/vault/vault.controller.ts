import { Body, Controller, Delete, Get, Param, ParseIntPipe, Patch, Post, Put, Query, Req, Res, UploadedFile, UseGuards, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { AuthGuard } from '../auth/auth.guard';
import { VaultService, VAULT_MAX_BYTES } from './vault.service';

/** Document Vault (14 Dec 2026). Super Admin manages; everyone reads what is meant for them. */
@Controller('vault')
@UseGuards(AuthGuard)
export class VaultController {
  constructor(private readonly vault: VaultService) {}

  // ── Everyone ──
  @Get('folders')
  folders(@Req() req) { return this.vault.folders(req.user); }

  @Get('documents')
  list(@Req() req, @Query('folderId') folderId?: string, @Query('view') view?: string, @Query('search') search?: string) {
    return this.vault.list(req.user, { folderId, view, search });
  }

  @Get('documents/:id')
  detail(@Req() req, @Param('id', ParseIntPipe) id: number) { return this.vault.detail(req.user, id); }

  @Post('documents/:id/star')
  star(@Req() req, @Param('id', ParseIntPipe) id: number, @Body() body: { on?: boolean }) {
    return this.vault.star(req.user, id, body?.on !== false);
  }

  /** The file: stamped when view only, logged every time. `?download=1` for a copy. */
  @Get('documents/:id/file')
  async file(@Req() req, @Res() res, @Param('id', ParseIntPipe) id: number, @Query('download') download?: string, @Query('versionId') versionId?: string) {
    const dl = download === '1' || download === 'true';
    const f = await this.vault.file(req.user, id, { download: dl, versionId: versionId ? Number(versionId) : undefined });
    res.set({
      'Content-Type': f.type,
      'Content-Disposition': `${dl ? 'attachment' : 'inline'}; filename="${f.fileName}"`,
      'Access-Control-Expose-Headers': 'Content-Disposition',
      'Content-Length': f.bytes.length,
      'Cache-Control': 'no-store',
    });
    res.end(f.bytes);
  }

  // ── Super Admin ──
  @Get('manage')
  manage(@Req() req) { return this.vault.manageList(req.user.companyId, req.user.role); }

  @Get('audience-options')
  audienceOptions(@Req() req) { return this.vault.audienceOptions(req.user.companyId, req.user.role); }

  @Post('audience-count')
  audienceCount(@Req() req, @Body() body: any) { return this.vault.audienceCount(req.user.companyId, req.user.role, body?.audience); }

  @Post('folders')
  createFolder(@Req() req, @Body() body: any) { return this.vault.createFolder(req.user.companyId, req.user.role, body || {}); }

  @Put('folders/:id')
  updateFolder(@Req() req, @Param('id', ParseIntPipe) id: number, @Body() body: any) {
    return this.vault.updateFolder(req.user.companyId, req.user.role, id, body || {});
  }

  @Delete('folders/:id')
  deleteFolder(@Req() req, @Param('id', ParseIntPipe) id: number) { return this.vault.deleteFolder(req.user.companyId, req.user.role, id); }

  @Post('documents')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: VAULT_MAX_BYTES } }))
  create(@Req() req, @UploadedFile() file: Express.Multer.File, @Body() body: any) { return this.vault.create(req, file, body || {}); }

  @Put('documents/:id')
  update(@Req() req, @Param('id', ParseIntPipe) id: number, @Body() body: any) { return this.vault.update(req, id, body || {}); }

  @Post('documents/:id/versions')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: VAULT_MAX_BYTES } }))
  newVersion(@Req() req, @Param('id', ParseIntPipe) id: number, @UploadedFile() file: Express.Multer.File, @Body() body: any) {
    return this.vault.newVersion(req, id, file, body?.note);
  }

  @Get('documents/:id/versions')
  versions(@Req() req, @Param('id', ParseIntPipe) id: number) { return this.vault.versions(req.user.companyId, req.user.role, id); }

  @Get('documents/:id/log')
  log(@Req() req, @Param('id', ParseIntPipe) id: number) { return this.vault.accessLog(req.user.companyId, req.user.role, id); }

  @Patch('documents/:id/publish')
  publish(@Req() req, @Param('id', ParseIntPipe) id: number) {
    return this.vault.setStatus(req.user.companyId, req.user.role, req.user.employeeId ?? null, id, 'PUBLISHED');
  }

  @Patch('documents/:id/unpublish')
  unpublish(@Req() req, @Param('id', ParseIntPipe) id: number) {
    return this.vault.setStatus(req.user.companyId, req.user.role, req.user.employeeId ?? null, id, 'UNPUBLISHED');
  }

  @Delete('documents/:id')
  remove(@Req() req, @Param('id', ParseIntPipe) id: number) { return this.vault.remove(req.user.companyId, req.user.role, id); }
}
