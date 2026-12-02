import { TimerLimitCron } from './issues/timer-limit.cron';
import { Module } from '@nestjs/common';
import { ProjectsController } from './projects.controller';
import { ProjectAllocationsController } from './allocations/project-allocations.controller';
import { ProjectAllocationsService } from './allocations/project-allocations.service';
import { ProjectReportService } from './allocations/project-report.service';
import { ProjectEstimateService } from './allocations/project-estimate.service';
import { ProjectsService } from './projects.service';
import { ProjectAiService } from './project-ai.service';
import { IssuesController } from './issues/issues.controller';
import { IssuesService } from './issues/issues.service';
import { TaskTransferService } from './task-transfer.service';
import { TaskTransferController } from './task-transfer.controller';
import { BoardsController } from './boards/boards.controller';
import { BoardsService } from './boards/boards.service';
import { LabelsController } from './labels/labels.controller';
import { LabelsService } from './labels/labels.service';
import { MilestonesController } from './milestones/milestones.controller';
import { MilestonesService } from './milestones/milestones.service';
import { IssueRemindersCron } from './issues/issue-reminders.cron';
import { ProjectTicketsController } from './tickets/project-tickets.controller';
import { ProjectTicketsService } from './tickets/project-tickets.service';
import { BudgetRequestsController } from './budget-requests/budget-requests.controller';
import { BudgetRequestsService } from './budget-requests/budget-requests.service';
import { TaskHoursRequestsController } from './task-hours/task-hours-requests.controller';
import { TaskHoursRequestsService } from './task-hours/task-hours-requests.service';
import { ProjectDiscussionsController } from './discussions/project-discussions.controller';
import { ProjectDiscussionsService } from './discussions/project-discussions.service';

import { PrismaModule } from '../prisma/prisma.module';
import { EventsModule } from '../events/events.module';
import { NotificationsModule } from '../notifications/notifications.module';
// For resolving a chosen lead contact to the Client a project is saved against.
import { CrmModule } from '../crm/crm.module';
import { ScopeRequestsController } from './scope-requests/scope-requests.controller';
import { ScopeRequestsService } from './scope-requests/scope-requests.service';
import { TaskApprovalsController } from './issues/task-approvals.controller';
import { VisitLocationRequestsController } from './visit-location-requests/visit-location-requests.controller';
import { VisitLocationRequestsService } from './visit-location-requests/visit-location-requests.service';
import { TaskLocationsController, IssueLocationsController, ProjectLocationsController } from './task-locations/task-locations.controller';
import { TaskLocationsService } from './task-locations/task-locations.service';

@Module({
  imports: [PrismaModule, EventsModule, NotificationsModule, CrmModule],
  controllers: [ProjectAllocationsController, TaskTransferController, ProjectsController, IssuesController, BoardsController, LabelsController, MilestonesController, ProjectTicketsController, BudgetRequestsController, TaskHoursRequestsController, ProjectDiscussionsController, ScopeRequestsController, TaskApprovalsController, VisitLocationRequestsController, TaskLocationsController, IssueLocationsController, ProjectLocationsController],
  providers: [ProjectAllocationsService, ProjectReportService, ProjectEstimateService, TaskTransferService, ProjectsService, ProjectAiService, IssuesService, BoardsService, LabelsService, MilestonesService, IssueRemindersCron, TimerLimitCron, ProjectTicketsService, BudgetRequestsService, TaskHoursRequestsService, ProjectDiscussionsService, ScopeRequestsService, VisitLocationRequestsService, TaskLocationsService],
  exports: [TaskLocationsService]
})
export class ProjectsModule {}
