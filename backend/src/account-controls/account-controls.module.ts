import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { AccountControlsController } from './account-controls.controller';
import { AccountFreezeService } from './account-freeze.service';
import { BankChangeService } from './bank-change.service';

@Module({
  imports: [PrismaModule, NotificationsModule],
  controllers: [AccountControlsController],
  providers: [AccountFreezeService, BankChangeService],
  exports: [AccountFreezeService],
})
export class AccountControlsModule {}
