import { VaultOoController } from './vault-oo.controller';
import { AiModule } from '../ai/ai.module';
import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { VaultController } from './vault.controller';
import { VaultService } from './vault.service';

/** Document Vault (14 Dec 2026). */
@Module({
  imports: [PrismaModule, NotificationsModule, AiModule],
  controllers: [VaultController, VaultOoController],
  providers: [VaultService],
  exports: [VaultService],
})
export class VaultModule {}
