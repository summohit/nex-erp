import { Module } from '@nestjs/common';
import { MailModule } from '../mail/mail.module';
import { DemoRequestsService } from './demo-requests.service';
import { DemoRequestsController, PublicDemoRequestsController } from './demo-requests.controller';

@Module({
  imports: [MailModule],
  controllers: [PublicDemoRequestsController, DemoRequestsController],
  providers: [DemoRequestsService],
})
export class DemoRequestsModule {}
