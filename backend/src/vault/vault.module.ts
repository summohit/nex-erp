import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { VaultController } from './vault.controller';
import { VaultService } from './vault.service';

/** Document Vault (14 Dec 2026). */
@Module({
  imports: [PrismaModule, NotificationsModule],
  controllers: [VaultController],
  providers: [VaultService],
})
export class VaultModule {}
