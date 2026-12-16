import { Body, Controller, Get, Headers, HttpCode, Param, ParseIntPipe, Post, Query, Req, Res, UseGuards } from '@nestjs/common';
import { AuthGuard } from '../auth/auth.guard';
import { VaultService } from './vault.service';

/**
 * OnlyOffice editor (16 Dec 2026).
 * - config: signed in (AuthGuard), gives the browser the signed editor config.
 * - file / callback: called by the OnlyOffice server, which has no MIRA login;
 *   each carries a JWT signed with ONLYOFFICE_JWT_SECRET instead.
 */
@Controller('vault/oo')
export class VaultOoController {
  constructor(private readonly vault: VaultService) {}

  @Get('config/:id')
  @UseGuards(AuthGuard)
  config(@Req() req, @Param('id', ParseIntPipe) id: number, @Query('mode') mode?: string) {
    return this.vault.ooConfig(req.user, id, mode === 'edit' ? 'edit' : 'view');
  }

  /** New blank Document / Spreadsheet / Presentation (Super Admin): a Draft, then open it in the editor. */
  @Post('new')
  @UseGuards(AuthGuard)
  createBlank(@Req() req, @Body() body: any) {
    return this.vault.createBlank(req, body || {});
  }

  @Post('forcesave/:id')
  @HttpCode(200)
  @UseGuards(AuthGuard)
  forceSave(@Req() req, @Param('id', ParseIntPipe) id: number) {
    return this.vault.ooForceSave(req.user, id);
  }

  @Get('file/:verId')
  async file(@Param('verId', ParseIntPipe) verId: number, @Query('t') t: string, @Res() res) {
    const f = await this.vault.ooFile(verId, t);
    res.setHeader('Content-Type', f.mime);
    res.setHeader('Content-Disposition', `attachment; filename="${encodeURIComponent(f.fileName)}"`);
    res.send(f.bytes);
  }

  @Post('callback/:docId')
  @HttpCode(200)
  callback(@Param('docId', ParseIntPipe) docId: number, @Query('t') t: string, @Body() body: any, @Headers('authorization') auth?: string) {
    return this.vault.ooCallback(docId, t, body, auth);
  }
}
