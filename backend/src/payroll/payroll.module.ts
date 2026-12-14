import { Module } from '@nestjs/common';
import { PayrollService } from './payroll.service';
import { PayrollController } from './payroll.controller';
import { PrismaModule } from '../prisma/prisma.module';
import { ApprovalsModule } from '../approvals/approvals.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { PdfService } from './pdf.service';
import { EmailService } from './email.service';
import { PayrollSettingsService } from './payroll-settings.service';
import { PayrollSettingsController } from './payroll-settings.controller';
import { PayrollMastersService } from './masters/payroll-masters.service';
import { PayrollMastersController } from './masters/payroll-masters.controller';
import { PayProfilesService } from './pay-profiles/pay-profiles.service';
import { PayProfilesController } from './pay-profiles/pay-profiles.controller';
import { DocumentReaderService } from './pay-profiles/document-reader.service';
import { PayrollCompareService } from './pay-profiles/payroll-compare.service';
import { PayrollDryRunService } from './pay-profiles/payroll-dry-run.service';
import { MailModule } from '../mail/mail.module';
import { PayrollReviewService } from './payroll-review.service';
import { PayrollReviewController } from './payroll-review.controller';
import { SupplementaryPayslipsService } from './supplementary-payslips.service';
import { SupplementaryPayslipsController } from './supplementary-payslips.controller';

@Module({
  imports: [PrismaModule, ApprovalsModule, NotificationsModule, MailModule],
  controllers: [SupplementaryPayslipsController, PayrollReviewController, PayrollController, PayrollSettingsController, PayrollMastersController, PayProfilesController],
  providers: [SupplementaryPayslipsService, PayrollReviewService, PayrollService, PdfService, EmailService, PayrollSettingsService, PayrollMastersService, PayProfilesService, DocumentReaderService, PayrollCompareService, PayrollDryRunService],
  exports: [PayrollService, PdfService, EmailService, PayrollSettingsService, PayrollMastersService, PayProfilesService]
})
export class PayrollModule {}
