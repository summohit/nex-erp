import { WfhModule } from './wfh/wfh.module';
import { LifecycleModule } from './lifecycle/lifecycle.module';
import { Module } from '@nestjs/common';
import { ApprovalsModule } from './approvals/approvals.module';
import { ThrottlerModule, seconds } from '@nestjs/throttler';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { AuthModule } from './auth/auth.module';
import { UsersModule } from './users/users.module';
import { PrismaModule } from './prisma/prisma.module';
import { UploadModule } from './upload/upload.module';
import { MasterDataModule } from './master-data/master-data.module';
import { CompanyModule } from './company/company.module';
import { PermissionsModule } from './permissions/permissions.module';
import { EmployeesModule } from './employees/employees.module';
import { OnboardingModule } from './onboarding/onboarding.module';
import { AttendanceModule } from './attendance/attendance.module';
import { LettersModule } from './letters/letters.module';
import { LetterheadsModule } from './letterheads/letterheads.module';
import { RemindersModule } from './reminders/reminders.module';
import { LeavesModule } from './leaves/leaves.module';
import { PayrollModule } from './payroll/payroll.module';
import { AccountControlsModule } from './account-controls/account-controls.module';
import { AppreciationModule } from './appreciation/appreciation.module';
import { AssetsModule } from './assets/assets.module';
import { AiModule } from './ai/ai.module';
import { PublicJobsModule } from './public-jobs/public-jobs.module';
import { RecruitmentModule } from './recruitment/recruitment.module';
import { ProjectsModule } from './projects/projects.module';
import { MailModule } from './mail/mail.module';
import { CompanySeederModule } from './company-seeder/company-seeder.module';
import { NotificationsModule } from './notifications/notifications.module';
import { PrivacyModule } from './privacy/privacy.module';
import { EventsModule } from './events/events.module';
import { MenusModule } from './menus/menus.module';
import { PerformanceModule } from './performance/performance.module';
import { OffboardingModule } from './offboarding/offboarding.module';
import { KioskModule } from './kiosk/kiosk.module';
import { ClientsModule } from './clients/clients.module';
import { CrmModule } from './crm/crm.module';
import { SalesModule } from './sales/sales.module';
import { DashboardModule } from './dashboard/dashboard.module';
import { FieldVisitsModule } from './field-visits/field-visits.module';
import { SystemSettingsModule } from './system-settings/system-settings.module';
import { LeadFormsModule } from './lead-forms/lead-forms.module';
import { ChatWidgetModule } from './chat-widget/chat-widget.module';
import { TeamChatModule } from './team-chat/team-chat.module';
import { AppDownloadModule } from './app-download/app-download.module';
import { TicketsModule } from './tickets/tickets.module';
import { NoticesModule } from './notices/notices.module';
import { VaultModule } from './vault/vault.module';
import { WorkReportModule } from './work-report/work-report.module';
import { TasksModule } from './tasks/tasks.module';
import { TimesheetsModule } from './timesheets/timesheets.module';
import { CommonModule } from './common/common.module';

import { DemoRequestsModule } from './demo-requests/demo-requests.module';
@Module({
  imports: [
    // Registered but deliberately NOT installed as an APP_GUARD: this app has
    // no global guards, and a blanket limit would break the dashboard, which
    // fires many requests in parallel on load. Individual sensitive routes opt
    // in with @UseGuards(ThrottlerGuard) + @Throttle.
    ThrottlerModule.forRoot({
      throttlers: [{ name: 'default', ttl: seconds(60), limit: 60 }],
    }),
    CommonModule, AuthModule, UsersModule, PrismaModule, UploadModule, MasterDataModule, CompanyModule, PermissionsModule, EmployeesModule, OnboardingModule, AttendanceModule, LettersModule,
    LetterheadsModule, LeavesModule, PayrollModule, AppreciationModule, AssetsModule, AiModule, PublicJobsModule, RecruitmentModule, ProjectsModule, MailModule, CompanySeederModule, NotificationsModule, EventsModule, MenusModule, PerformanceModule, OffboardingModule, KioskModule, ClientsModule, CrmModule, SalesModule, DashboardModule, FieldVisitsModule, SystemSettingsModule, LeadFormsModule, AppDownloadModule, TicketsModule, TasksModule, TimesheetsModule, NoticesModule, VaultModule, WorkReportModule, ApprovalsModule, LifecycleModule, WfhModule, ChatWidgetModule, TeamChatModule, PrivacyModule, AccountControlsModule, DemoRequestsModule, RemindersModule],
  controllers: [AppController],
  providers: [AppService],
})
export class AppModule {}
