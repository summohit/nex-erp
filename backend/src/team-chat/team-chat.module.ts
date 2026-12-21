import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { TeamChatCallsController, TeamChatController, TeamChatPushController } from './team-chat.controller';
import { TeamChatService } from './team-chat.service';
import { TeamChatCallsService } from './team-chat-calls.service';

@Module({
  imports: [PrismaModule, NotificationsModule],
  controllers: [TeamChatCallsController, TeamChatController, TeamChatPushController],
  providers: [TeamChatService, TeamChatCallsService],
})
export class TeamChatModule {}
