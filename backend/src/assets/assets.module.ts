import { AssetActionGuard } from './asset-access';
import { Module } from '@nestjs/common';
import { AssetsController } from './assets.controller';
import { AssetsService } from './assets.service';
import { PrismaModule } from '../prisma/prisma.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { PermissionsModule } from '../permissions/permissions.module';
import { MailModule } from '../mail/mail.module';

@Module({
  imports: [PrismaModule, NotificationsModule, PermissionsModule, MailModule],
  controllers: [AssetsController],
  providers: [AssetsService, AssetActionGuard],
  exports: [AssetsService]
})
export class AssetsModule {}
