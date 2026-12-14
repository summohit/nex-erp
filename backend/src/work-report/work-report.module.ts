import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { MailModule } from '../mail/mail.module';
import { WorkReportController } from './work-report.controller';
import { WorkReportService } from './work-report.service';

/** Nightly work report email (14 Dec 2026). */
@Module({
  imports: [PrismaModule, MailModule],
  controllers: [WorkReportController],
  providers: [WorkReportService],
})
export class WorkReportModule {}
