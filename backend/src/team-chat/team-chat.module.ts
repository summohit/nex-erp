import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { TeamChatCallsController, TeamChatController, TeamChatMeetGuestController, TeamChatMeetingsController, TeamChatNotesController, TeamChatPushController } from './team-chat.controller';
import { TeamChatMeetingsService } from './team-chat-meetings.service';
import { TeamChatNotesService } from './team-chat-notes.service';
import { MailModule } from '../mail/mail.module';
import { TeamChatService } from './team-chat.service';
import { TeamChatCallsService } from './team-chat-calls.service';
import { TeamChatAiService } from './team-chat-ai.service';
import { AiModule } from '../ai/ai.module';
import { VaultModule } from '../vault/vault.module';
import { TeamChatAssistantService } from './team-chat-assistant.service';

@Module({
  imports: [PrismaModule, NotificationsModule, MailModule, AiModule, VaultModule],
  controllers: [TeamChatNotesController, TeamChatMeetingsController, TeamChatMeetGuestController, TeamChatCallsController, TeamChatController, TeamChatPushController],
  providers: [TeamChatAssistantService, TeamChatAiService, TeamChatService, TeamChatCallsService, TeamChatMeetingsService, TeamChatNotesService],
})
export class TeamChatModule {}
