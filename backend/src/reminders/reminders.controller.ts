import { Body, Controller, Delete, Get, Param, ParseIntPipe, Patch, Post, Request, UseGuards } from '@nestjs/common';
import { AuthGuard } from '../auth/auth.guard';
import { RemindersService } from './reminders.service';

/** Personal reminders (21 Dec 2026). Every route works only on the caller's own reminders. */
@UseGuards(AuthGuard)
@Controller('reminders')
export class RemindersController {
  constructor(private svc: RemindersService) {}
  @Get() list(@Request() req) { return this.svc.list(req.user); }
  @Get('count') count(@Request() req) { return this.svc.count(req.user); }
  @Post('parse') parse(@Body() b: { text: string }) { return this.svc.parse(String(b?.text || '').slice(0, 500)); }
  @Post() create(@Request() req, @Body() b: any) { return this.svc.create(req.user, b); }
  @Patch(':id') update(@Request() req, @Param('id', ParseIntPipe) id: number, @Body() b: any) { return this.svc.update(req.user, id, b); }
  @Delete(':id') remove(@Request() req, @Param('id', ParseIntPipe) id: number) { return this.svc.remove(req.user, id); }
  @Post(':id/done') done(@Request() req, @Param('id', ParseIntPipe) id: number) { return this.svc.done(req.user, id); }
  @Post(':id/reopen') reopen(@Request() req, @Param('id', ParseIntPipe) id: number) { return this.svc.reopen(req.user, id); }
  @Post(':id/snooze') snooze(@Request() req, @Param('id', ParseIntPipe) id: number, @Body() b: any) { return this.svc.snooze(req.user, id, b || {}); }
}
