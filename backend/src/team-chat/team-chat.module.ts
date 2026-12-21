import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { TeamChatCallsController, TeamChatController, TeamChatMeetGuestController, TeamChatMeetingsController, TeamChatPushController } from './team-chat.controller';
import { TeamChatMeetingsService } from './team-chat-meetings.service';
import { MailModule } from '../mail/mail.module';
import { TeamChatService } from './team-chat.service';
import { TeamChatCallsService } from './team-chat-calls.service';
import { TeamChatAiService } from './team-chat-ai.service';
import { AiModule } from '../ai/ai.module';

@Module({
  imports: [PrismaModule, NotificationsModule, MailModule, AiModule],
  controllers: [TeamChatMeetingsController, TeamChatMeetGuestController, TeamChatCallsController, TeamChatController, TeamChatPushController],
  providers: [TeamChatAiService, TeamChatService, TeamChatCallsService, TeamChatMeetingsService],
})
export class TeamChatModule {}
