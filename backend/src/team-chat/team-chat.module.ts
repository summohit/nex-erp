import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { TeamChatController, TeamChatPushController } from './team-chat.controller';
import { TeamChatService } from './team-chat.service';

@Module({
  imports: [PrismaModule, NotificationsModule],
  controllers: [TeamChatController, TeamChatPushController],
  providers: [TeamChatService],
})
export class TeamChatModule {}
