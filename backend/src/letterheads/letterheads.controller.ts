import { Body, Controller, Delete, Get, Param, ParseIntPipe, Patch, Post, Query, Request, Res, UploadedFile, UseGuards, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { AuthGuard } from '../auth/auth.guard';
import { LetterheadsService } from './letterheads.service';

/** Letterhead generator (21 Dec 2026). Super Admin only; checked in the service. */
@Controller('letterheads')
@UseGuards(AuthGuard)
export class LetterheadsController {
  constructor(private readonly lh: LetterheadsService) {}

  @Get('departments') departments(@Request() req) { return this.lh.departments(req.user); }
  @Get('next-ref') nextRef(@Request() req, @Query('departmentId') d: string) { return this.lh.nextRef(req.user, Number(d)); }
  @Get('signatures') signatures(@Request() req) { return this.lh.signatures(req.user); }

  @Post('signatures')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 2 * 1024 * 1024, files: 1 } }))
  addSignature(@Request() req, @Body() body: any, @UploadedFile() file?: Express.Multer.File) { return this.lh.addSignature(req.user, body, file, req); }

  @Delete('signatures/:id') removeSignature(@Request() req, @Param('id', ParseIntPipe) id: number) { return this.lh.removeSignature(req.user, id); }

  @Post('preview')
  async preview(@Request() req, @Body() body: any, @Res() res: any) {
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.send(await this.lh.previewHtml(req.user, body));
  }

  @Get()
  list(@Request() req, @Query() q: any) {
    return this.lh.list(req.user, { departmentId: q.departmentId ? Number(q.departmentId) : undefined, search: q.search, from: q.from, to: q.to });
  }
  @Get(':id') one(@Request() req, @Param('id', ParseIntPipe) id: number) { return this.lh.one(req.user, id); }
  @Post() create(@Request() req, @Body() body: any) { return this.lh.create(req.user, body); }
  @Patch(':id') update(@Request() req, @Param('id', ParseIntPipe) id: number, @Body() body: any) { return this.lh.update(req.user, id, body); }
  @Delete(':id') remove(@Request() req, @Param('id', ParseIntPipe) id: number) { return this.lh.remove(req.user, id); }

  @Post(':id/send') send(@Request() req, @Param('id', ParseIntPipe) id: number, @Body() body: any) { return this.lh.send(req.user, id, body); }
  @Get(':id/emails') emails(@Request() req, @Param('id', ParseIntPipe) id: number) { return this.lh.emails(req.user, id); }

  @Get(':id/pdf')
  async pdf(@Request() req, @Param('id', ParseIntPipe) id: number, @Res() res: any) {
    const { buffer, isPdf, fileName } = await this.lh.pdf(req.user, id);
    res.setHeader('Content-Type', isPdf ? 'application/pdf' : 'text/html; charset=utf-8');
    res.setHeader('Content-Disposition', `inline; filename="${fileName}"`);
    res.send(buffer);
  }
}
