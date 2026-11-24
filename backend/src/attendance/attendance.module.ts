import { Module } from '@nestjs/common';
import { AttendanceService } from './attendance.service';
import { AttendanceController } from './attendance.controller';
import { ShiftsService } from './shifts.service';
import { ShiftRosterService } from './shift-roster.service';
import { ShiftsController } from './shifts.controller';
import { MissedClockOutCron } from './missed-clockout.cron';
import { ShiftRemindersCron } from './shift-reminders.cron';
import { BiometricService } from './biometric.service';
import { BiometricController } from './biometric.controller';
import { PrismaModule } from '../prisma/prisma.module';
import { PermissionsModule } from '../permissions/permissions.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { ApprovalsModule } from '../approvals/approvals.module';

@Module({
  imports: [PrismaModule, PermissionsModule, NotificationsModule, ApprovalsModule],
  controllers: [BiometricController, AttendanceController, ShiftsController],
  providers: [
    AttendanceService, ShiftsService, ShiftRosterService,
    MissedClockOutCron, ShiftRemindersCron, BiometricService,
  ],
  exports: [AttendanceService, ShiftsService, ShiftRosterService]
})
export class AttendanceModule {}
