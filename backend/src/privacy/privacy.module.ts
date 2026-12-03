import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { PrivacyController } from './privacy.controller';
import { MyDataService } from './my-data.service';
import { RetentionService } from './retention.service';
import { TicketsModule } from '../tickets/tickets.module';
import { MailModule } from '../mail/mail.module';

@Module({ imports: [PrismaModule, NotificationsModule, TicketsModule, MailModule], controllers: [PrivacyController], providers: [MyDataService, RetentionService] })
export class PrivacyModule {}
