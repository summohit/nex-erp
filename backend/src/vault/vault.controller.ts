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
  /** Vault audit (Super Admin, 16 Dec 2026): last 30 days of opens, downloads, sharing and changes. */
  @Get('audit')
  audit(@Req() req, @Query() q: any) { return this.vault.auditList(req.user, q || {}); }

  @Get('folders')
  folders(@Req() req) { return this.vault.folders(req.user); }

  @Get('documents')
  list(@Req() req, @Query('folderId') folderId?: string, @Query('view') view?: string, @Query('search') search?: string) {
    return this.vault.list(req.user, { folderId, view, search });
  }

  /** Dashboard card + header badge: new or updated for me in the last 14 days. */
  @Get('whats-new')
  whatsNew(@Req() req) { return this.vault.whatsNew(req.user); }

  @Get('documents/:id')
  detail(@Req() req, @Param('id', ParseIntPipe) id: number) { return this.vault.detail(req.user, id); }

  @Post('documents/:id/star')
  star(@Req() req, @Param('id', ParseIntPipe) id: number, @Body() body: { on?: boolean }) {
    return this.vault.star(req.user, id, body?.on !== false);
  }

  /** In-browser preview payload for Office files (.docx, .xlsx, .pptx). */
  /** AI summary (16 Dec 2026): the saved one, or make it (POST; ?refresh=1 to remake). */
  /** "Suggested for you" strip on Vault Home (16 Dec 2026). */
  @Get('suggested')
  suggested(@Req() req) {
    return this.vault.suggested(req.user);
  }

  @Get('documents/:id/summary')
  getSummary(@Req() req, @Param('id', ParseIntPipe) id: number) {
    return this.vault.getSummary(req.user, id);
  }
  @Post('documents/:id/summary')
  summarize(@Req() req, @Param('id', ParseIntPipe) id: number, @Query('refresh') refresh?: string) {
    return this.vault.summarize(req.user, id, refresh === '1' || refresh === 'true');
  }

  @Get('documents/:id/preview')
  officePreview(@Req() req, @Param('id', ParseIntPipe) id: number, @Query('versionId') versionId?: string) {
    return this.vault.officePreview(req.user, id, versionId ? Number(versionId) : undefined);
  }

  /** Lightweight cached thumbnail for Grid cards (passive: does not log OPEN). */
  @Get('documents/:id/thumbnail')
  async thumbnail(@Req() req, @Res() res, @Param('id', ParseIntPipe) id: number) {
    const data = await this.vault.thumbnail(req.user, id);
    res.set('Cache-Control', 'private, max-age=3600');
    res.json(data);
  }

  /** Page-1-only PDF bytes for visual Grid card thumbnails (passive: does not log OPEN). */
  @Get('documents/:id/pdf-thumb')
  async pdfThumb(@Req() req, @Res() res, @Param('id', ParseIntPipe) id: number) {
    const bytes = await this.vault.pdfThumb(req.user, id);
    res.set({
      'Content-Type': 'application/pdf',
      'Content-Disposition': 'inline; filename="thumb.pdf"',
      'Content-Length': bytes.length,
      'Cache-Control': 'private, max-age=3600',
    });
    res.end(bytes);
  }

  /** The file: stamped when view only, logged every time. `?download=1` for a copy. */
  @Get('documents/:id/file')
  async file(@Req() req, @Res() res, @Param('id', ParseIntPipe) id: number, @Query('download') download?: string, @Query('versionId') versionId?: string) {
    const dl = download === '1' || download === 'true';
    const f = await this.vault.file(req.user, id, { download: dl, versionId: versionId ? Number(versionId) : undefined });
    // Only PDFs and pictures open in the browser; anything else (SVG, XML, HTML-like text)
    // is sent as a plain download so it can never run as a web page.
    const inlineOk = /^(application\/pdf|image\/(png|jpe?g|webp|gif))$/i.test(f.type);
    const asFile = dl || !inlineOk;
    res.set({
      'Content-Type': inlineOk ? f.type : 'application/octet-stream',
      'Content-Disposition': `${asFile ? 'attachment' : 'inline'}; filename="${f.fileName}"`,
      'X-Content-Type-Options': 'nosniff',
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
  audienceCount(@Req() req, @Body() body: any) { return this.vault.audienceCount(req.user.companyId, req.user.role, body?.audience, body?.folderId ? Number(body.folderId) : undefined); }

  @Post('folders')
  createFolder(@Req() req, @Body() body: any) { return this.vault.createFolder(req.user.companyId, req.user.role, body || {}, req.user); }

  @Put('folders/:id')
  updateFolder(@Req() req, @Param('id', ParseIntPipe) id: number, @Body() body: any) {
    return this.vault.updateFolder(req.user.companyId, req.user.role, id, body || {}, req.user);
  }

  /** Who can see a folder (its audience through every parent). Super Admin. */
  @Get('folders/:id/audience')
  folderAudience(@Req() req, @Param('id', ParseIntPipe) id: number) {
    return this.vault.folderAudienceMembers(req.user.companyId, req.user.role, id);
  }

  @Delete('folders/:id')
  deleteFolder(@Req() req, @Param('id', ParseIntPipe) id: number) { return this.vault.deleteFolder(req.user.companyId, req.user.role, id, req.user); }

  @Post('documents/download-zip')
  async downloadZip(@Req() req, @Res() res, @Body() body: { documentIds?: number[] }) {
    const z = await this.vault.downloadZip(req.user, body?.documentIds || []);
    res.set({
      'Content-Type': 'application/zip',
      'Content-Disposition': `attachment; filename="${z.fileName}"`,
      'Access-Control-Expose-Headers': 'Content-Disposition',
      'Content-Length': z.bytes.length,
      'Cache-Control': 'no-store',
    });
    res.end(z.bytes);
  }

  @Post('documents/move')
  moveDocuments(@Req() req, @Body() body: { documentIds?: number[]; folderId?: number }) {
    return this.vault.moveDocuments(req, body?.documentIds || [], Number(body?.folderId));
  }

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

  /** Version history (16 Dec 2026): restore an old version as the newest; name a version. */
  @Post('documents/:id/versions/:versionId/restore')
  restoreVersion(@Req() req, @Param('id', ParseIntPipe) id: number, @Param('versionId', ParseIntPipe) versionId: number) {
    return this.vault.restoreVersion(req, id, versionId);
  }
  @Patch('documents/:id/versions/:versionId')
  nameVersion(@Req() req, @Param('id', ParseIntPipe) id: number, @Param('versionId', ParseIntPipe) versionId: number, @Body() body: any) {
    return this.vault.nameVersion(req, id, versionId, body?.label);
  }

  @Get('documents/:id/versions')
  versions(@Req() req, @Param('id', ParseIntPipe) id: number) { return this.vault.versions(req.user.companyId, req.user.role, id); }

  @Get('documents/:id/log')
  log(@Req() req, @Param('id', ParseIntPipe) id: number) { return this.vault.accessLog(req.user.companyId, req.user.role, id); }

  @Get('documents/:id/audience')
  audienceMembers(@Req() req, @Param('id', ParseIntPipe) id: number) {
    return this.vault.audienceMembers(req.user.companyId, req.user.role, id);
  }

  /** Pending unread notices / acknowledgment-required docs for the logged-in user (ERP + Vault). */
  @Get('notices/pending')
  pendingNotices(@Req() req) {
    return this.vault.pendingNotices(req.user);
  }

  /** Record "I have read & understood" for the current version of a document. */
  @Post('documents/:id/acknowledge')
  acknowledge(@Req() req, @Param('id', ParseIntPipe) id: number) {
    return this.vault.acknowledge(req.user, id);
  }

  /** Super Admin: live read-acknowledgment tracker (acknowledged vs pending employees). */
  @Get('documents/:id/acknowledgments')
  acknowledgments(@Req() req, @Param('id', ParseIntPipe) id: number) {
    return this.vault.acknowledgments(req.user.companyId, req.user.role, id);
  }

  /** Super Admin: send in-app reminder to everyone in the audience who hasn't acknowledged yet. */
  @Post('documents/:id/remind-unread')
  remindUnread(@Req() req, @Param('id', ParseIntPipe) id: number) {
    return this.vault.remindUnread(req.user, id);
  }

  @Patch('documents/:id/publish')
  publish(@Req() req, @Param('id', ParseIntPipe) id: number) {
    return this.vault.setStatus(req.user.companyId, req.user.role, req.user.employeeId ?? null, id, 'PUBLISHED', req.user);
  }

  @Patch('documents/:id/unpublish')
  unpublish(@Req() req, @Param('id', ParseIntPipe) id: number) {
    return this.vault.setStatus(req.user.companyId, req.user.role, req.user.employeeId ?? null, id, 'UNPUBLISHED', req.user);
  }

  @Patch('documents/:id/pin')
  pin(@Req() req, @Param('id', ParseIntPipe) id: number, @Body() body: { pinned?: boolean }) {
    return this.vault.setPinned(req.user.companyId, req.user.role, id, body?.pinned !== false, req.user);
  }

  @Delete('documents/:id')
  remove(@Req() req, @Param('id', ParseIntPipe) id: number) { return this.vault.remove(req.user.companyId, req.user.role, id, req.user); }
}
