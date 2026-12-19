import {
  Body, Controller, Delete, Get, Param, ParseIntPipe, Patch, Post, Query, Request, UploadedFile, UseGuards, UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { AuthGuard } from '../auth/auth.guard';
import { TeamChatService, teamChatUpload } from './team-chat.service';

/** MIRA Chat (19 Dec 2026). Every logged-in employee can use it; access rules live in the service. */
@Controller('team-chat')
@UseGuards(AuthGuard)
export class TeamChatController {
  constructor(private readonly chat: TeamChatService) {}

  @Get('people')
  people(@Request() req) { return this.chat.people(req.user.companyId); }

  @Get('unread')
  unread(@Request() req) { return this.chat.unreadTotal(req.user); }

  @Get('conversations')
  list(@Request() req, @Query('all') all?: string) { return this.chat.list(req.user, all === '1' || all === 'true'); }

  @Post('conversations')
  create(@Request() req, @Body() body: any) { return this.chat.create(req.user, body || {}); }

  @Get('conversations/:id')
  one(@Request() req, @Param('id', ParseIntPipe) id: number) { return this.chat.getOne(req.user, id); }

  @Patch('conversations/:id')
  update(@Request() req, @Param('id', ParseIntPipe) id: number, @Body() body: any) { return this.chat.update(req.user, id, body || {}); }

  @Post('conversations/:id/members')
  addMembers(@Request() req, @Param('id', ParseIntPipe) id: number, @Body() body: any) { return this.chat.addMembers(req.user, id, body?.userIds || []); }

  @Post('conversations/:id/leave')
  leave(@Request() req, @Param('id', ParseIntPipe) id: number) { return this.chat.leave(req.user, id); }

  @Patch('conversations/:id/settings')
  settings(@Request() req, @Param('id', ParseIntPipe) id: number, @Body() body: any) { return this.chat.settings(req.user, id, body || {}); }

  @Get('conversations/:id/messages')
  messages(@Request() req, @Param('id', ParseIntPipe) id: number, @Query('before') before?: string) {
    return this.chat.messages(req.user, id, before ? Number(before) : undefined);
  }

  @Post('conversations/:id/messages')
  @UseInterceptors(FileInterceptor('file', teamChatUpload))
  send(@Request() req, @Param('id', ParseIntPipe) id: number, @Body() body: any, @UploadedFile() file?: Express.Multer.File) {
    return this.chat.send(req.user, id, body || {}, file, req);
  }

  @Post('conversations/:id/read')
  read(@Request() req, @Param('id', ParseIntPipe) id: number, @Body() body: any) { return this.chat.read(req.user, id, Number(body?.messageId) || 0); }

  @Post('conversations/:id/typing')
  typing(@Request() req, @Param('id', ParseIntPipe) id: number) { return this.chat.typing(req.user, id); }

  @Patch('messages/:id')
  edit(@Request() req, @Param('id', ParseIntPipe) id: number, @Body() body: any) { return this.chat.edit(req.user, id, body?.text); }

  @Delete('messages/:id')
  remove(@Request() req, @Param('id', ParseIntPipe) id: number) { return this.chat.remove(req.user, id); }

  @Post('messages/:id/react')
  react(@Request() req, @Param('id', ParseIntPipe) id: number, @Body() body: any) { return this.chat.react(req.user, id, body?.emoji); }
}
