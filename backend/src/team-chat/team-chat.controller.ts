import {
  Body, Controller, Delete, Get, Param, ParseIntPipe, Patch, Post, Query, Request, UploadedFile, UseGuards, UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { TeamChatCallsService } from './team-chat-calls.service';
import { AuthGuard } from '../auth/auth.guard';
import { TeamChatService, teamChatUpload } from './team-chat.service';

/** MIRA Chat (19 Dec 2026). Every logged-in employee can use it; access rules live in the service. */
/** MIRA Chat calls (21 Dec 2026): ring, accept, decline, hang up, history. Media is LiveKit. */
@Controller('team-chat/calls')
@UseGuards(AuthGuard)
export class TeamChatCallsController {
  constructor(private readonly calls: TeamChatCallsService) {}
  @Get('current') current(@Request() req) { return this.calls.current(req.user); }
  @Get('history') history(@Request() req) { return this.calls.history(req.user); }
  @Get('live') live(@Request() req) { return this.calls.live(req.user); }
  @Get('admin-log') adminLog(@Request() req) { return this.calls.adminLog(req.user); }
  @Post() start(@Request() req, @Body() body: any) { return this.calls.start(req.user, body); }
  @Post(':id/accept') accept(@Request() req, @Param('id', ParseIntPipe) id: number) { return this.calls.accept(req.user, id); }
  @Post(':id/decline') decline(@Request() req, @Param('id', ParseIntPipe) id: number) { return this.calls.decline(req.user, id); }
  @Post(':id/leave') leave(@Request() req, @Param('id', ParseIntPipe) id: number) { return this.calls.leave(req.user, id); }
  @Post(':id/invite') invite(@Request() req, @Param('id', ParseIntPipe) id: number, @Body() b: any) { return this.calls.invite(req.user, id, b || {}); }
}

@Controller('team-chat')
@UseGuards(AuthGuard)
export class TeamChatController {
  constructor(private readonly chat: TeamChatService) {}

  @Get('me/settings')
  mySettings(@Request() req) { return this.chat.mySettings(req.user); }

  @Patch('me/settings')
  saveSettings(@Request() req, @Body() body: any) { return this.chat.saveSettings(req.user, body); }

  @Get('admin/stats')
  adminStats(@Request() req) { return this.chat.adminStats(req.user); }

  @Get('me/status')
  myStatus(@Request() req) { return this.chat.myStatus(req.user); }

  @Patch('me/status')
  setStatus(@Request() req, @Body() body: { status?: string; message?: string | null; clearAfter?: string }) { return this.chat.setStatus(req.user, body); }

  @Get('people')
  people(@Request() req) { return this.chat.people(req.user.companyId); }

  @Get('unread')
  unread(@Request() req) { return this.chat.unreadTotal(req.user); }

  @Get('people/:userId')
  profile(@Request() req, @Param('userId', ParseIntPipe) userId: number) { return this.chat.profile(req.user, userId); }

  @Get('activity')
  activity(@Request() req) { return this.chat.activity(req.user); }

  @Get('files')
  files(@Request() req) { return this.chat.files(req.user); }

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

  @Delete('conversations/:id/members/:userId')
  removeMember(@Request() req, @Param('id', ParseIntPipe) id: number, @Param('userId', ParseIntPipe) userId: number) {
    return this.chat.removeMember(req.user, id, userId);
  }

  @Patch('conversations/:id/members/:userId')
  setRole(@Request() req, @Param('id', ParseIntPipe) id: number, @Param('userId', ParseIntPipe) userId: number, @Body() body: any) {
    return this.chat.setRole(req.user, id, userId, body?.role);
  }

  @Delete('conversations/:id')
  deleteGroup(@Request() req, @Param('id', ParseIntPipe) id: number) { return this.chat.deleteGroup(req.user, id); }

  @Post('conversations/:id/photo')
  @UseInterceptors(FileInterceptor('file', teamChatUpload))
  photo(@Request() req, @Param('id', ParseIntPipe) id: number, @UploadedFile() file?: Express.Multer.File) {
    return this.chat.setPhoto(req.user, id, file, req);
  }

  @Get('search')
  searchAll(@Request() req, @Query('q') q?: string) { return this.chat.searchAll(req.user, q || ''); }

  @Get('link-preview')
  linkPreview(@Request() req, @Query('url') url?: string) { return this.chat.linkPreview(req.user, url || ''); }

  @Get('conversations/:id/pin')
  pinned(@Request() req, @Param('id', ParseIntPipe) id: number) { return this.chat.pinned(req.user, id); }

  @Post('conversations/:id/pin')
  pin(@Request() req, @Param('id', ParseIntPipe) id: number, @Body() body: any) { return this.chat.pin(req.user, id, Number(body?.messageId) || null); }

  @Get('messages/:id/info')
  info(@Request() req, @Param('id', ParseIntPipe) id: number) { return this.chat.info(req.user, id); }

  @Get('conversations/:id/search')
  search(@Request() req, @Param('id', ParseIntPipe) id: number, @Query('q') q?: string) { return this.chat.search(req.user, id, q || ''); }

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

  @Post('messages/:id/forward')
  forward(@Request() req, @Param('id', ParseIntPipe) id: number, @Body() body: any) { return this.chat.forward(req.user, id, body?.conversationIds || [], req); }

  @Post('messages/:id/react')
  react(@Request() req, @Param('id', ParseIntPipe) id: number, @Body() body: any) { return this.chat.react(req.user, id, body?.emoji); }

  @Get('scheduled')
  listScheduled(@Request() req, @Query('conversationId') conversationId?: string) {
    return this.chat.listScheduled(req.user, conversationId ? Number(conversationId) : undefined);
  }

  @Post('conversations/:id/scheduled')
  scheduleMessage(@Request() req, @Param('id', ParseIntPipe) id: number, @Body() body: any) {
    return this.chat.scheduleMessage(req.user, id, body || {});
  }

  @Patch('scheduled/:id')
  updateScheduled(@Request() req, @Param('id', ParseIntPipe) id: number, @Body() body: any) {
    return this.chat.updateScheduled(req.user, id, body || {});
  }

  @Post('scheduled/:id/send-now')
  sendScheduledNow(@Request() req, @Param('id', ParseIntPipe) id: number) {
    return this.chat.sendScheduledNow(req.user, id);
  }

  @Delete('scheduled/:id')
  cancelScheduled(@Request() req, @Param('id', ParseIntPipe) id: number) {
    return this.chat.cancelScheduled(req.user, id);
  }
}

/**
 * Buttons on a desktop notification (21 Dec 2026). The service worker has no login, so these
 * take the short-lived, chat-only token that came inside the push instead of the usual guard.
 */
@Controller('team-chat-push')
export class TeamChatPushController {
  constructor(private readonly chat: TeamChatService) {}

  @Post('reply')
  reply(@Body() body: any) { return this.chat.pushReply(String(body?.token || ''), String(body?.text || '')); }

  @Post('read')
  read(@Body() body: any) { return this.chat.pushRead(String(body?.token || '')); }
}
