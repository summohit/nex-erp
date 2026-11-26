import { Injectable, OnModuleInit, OnModuleDestroy } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { NotificationsService } from '../../notifications/notifications.service';

const MIN = 60 * 1000;
/** How long before the limit the person is warned. */
const WARN_BEFORE_MIN = 30;

/**
 * Keeps a running task timer inside the hours assigned to the task
 * (decided 26 Nov 2026).
 *
 * Starting is already refused once the hours are used up, but a timer that is
 * left running was not: one ran for eight days on a 42h task. Every minute this
 * looks at the running timers and, for a task with an estimate:
 *  - 30 minutes before the limit, warns the person running it (once per run);
 *  - at the limit, stops it, saving time up to exactly the limit, writes it in
 *    the task's activity, and tells the person and the project managers.
 *
 * The limit is estimate + approved additional hours, the same number the
 * Start button checks.
 */
@Injectable()
export class TimerLimitCron implements OnModuleInit, OnModuleDestroy {
  private timer: NodeJS.Timeout;
  private isProcessing = false;

  constructor(
    private prisma: PrismaService,
    private notificationsService: NotificationsService,
  ) {}

  onModuleInit() {
    setTimeout(() => this.run(), 10_000);
    this.timer = setInterval(() => this.run(), MIN);
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  async run(now = new Date()) {
    if (this.isProcessing) return;
    this.isProcessing = true;
    try {
      const running = await this.prisma.issueTimeLog.findMany({
        where: { endedAt: null },
        select: {
          id: true, issueId: true, employeeId: true, startedAt: true,
          issue: {
            select: {
              id: true, key: true, title: true, projectId: true, companyId: true,
              estimatedHours: true, additionalHours: true,
            },
          },
        },
      });

      for (const log of running) {
        try {
          await this.check(log, now);
        } catch (err: any) {
          console.error(`[Timer Limit Cron] log ${log.id}:`, err?.message);
        }
      }
    } catch (err: any) {
      console.error('[Timer Limit Cron] General Error:', err?.message);
    } finally {
      this.isProcessing = false;
    }
  }

  private async check(log: any, now: Date) {
    const issue = log.issue;
    if (!issue || issue.estimatedHours == null) return; // no estimate, no limit

    const allowedMin = Math.round((Number(issue.estimatedHours) + Number(issue.additionalHours ?? 0)) * 60);
    const closed = await this.prisma.issueTimeLog.aggregate({
      where: { issueId: issue.id, endedAt: { not: null } },
      _sum: { durationMin: true },
    });
    const closedMin = closed._sum.durationMin ?? 0;
    const runningMin = Math.floor((now.getTime() - log.startedAt.getTime()) / MIN);
    const leftMin = allowedMin - closedMin - runningMin;
    const allowedLabel = this.hoursLabel(allowedMin);
    const link = `/projects/${issue.projectId}?issue=${issue.key}`;
    const name = issue.key ? `${issue.key} "${issue.title}"` : `"${issue.title}"`;

    if (leftMin <= 0) {
      const durationMin = Math.max(0, allowedMin - closedMin);
      const endedAt = new Date(log.startedAt.getTime() + durationMin * MIN);

      // Only this run closes it: a manual Stop that got there first wins.
      const closedNow = await this.prisma.issueTimeLog.updateMany({
        where: { id: log.id, endedAt: null },
        data: { endedAt, durationMin },
      });
      if (closedNow.count !== 1) return;

      await this.prisma.issue.update({ where: { id: issue.id }, data: { workCompletedAt: endedAt } });
      await this.prisma.issueActivity.create({
        data: { action: 'WORK_AUTO_STOPPED', newValue: allowedLabel, issueId: issue.id, actorId: log.employeeId },
      });

      const userIds = new Set<number>();
      const ownerUser = await this.userIdOf(log.employeeId);
      if (ownerUser) {
        userIds.add(ownerUser);
        await this.notificationsService.createNotification(
          ownerUser, 'Task timer stopped',
          `Your timer on ${name} was stopped automatically: all ${allowedLabel} assigned to it are used. Request additional hours if the work is not finished.`,
          'WARNING', link, issue.companyId,
        );
      }
      const managers = await this.prisma.projectMember.findMany({
        where: { projectId: issue.projectId, role: 'PROJECT_MANAGER' },
        select: { employeeId: true },
      });
      const worker = await this.prisma.employee.findUnique({
        where: { id: log.employeeId }, select: { firstName: true, lastName: true },
      });
      const workerName = [worker?.firstName, worker?.lastName].filter(Boolean).join(' ') || 'A team member';
      for (const m of managers) {
        const uid = await this.userIdOf(m.employeeId);
        if (!uid || userIds.has(uid)) continue;
        userIds.add(uid);
        await this.notificationsService.createNotification(
          uid, 'Task timer stopped',
          `${workerName}'s timer on ${name} was stopped automatically at the ${allowedLabel} limit.`,
          'INFO', link, issue.companyId,
        );
      }
      return;
    }

    if (leftMin <= WARN_BEFORE_MIN) {
      const threshold = `TIMER_WARN_${log.id}`;
      const sent = await this.prisma.issueReminder.findUnique({
        where: { issueId_threshold: { issueId: issue.id, threshold } },
        select: { id: true },
      });
      if (sent) return;
      await this.prisma.issueReminder.create({ data: { issueId: issue.id, threshold, companyId: issue.companyId } });
      const uid = await this.userIdOf(log.employeeId);
      if (!uid) return;
      await this.notificationsService.createNotification(
        uid, 'Task hours almost used',
        `${leftMin} min left of the ${allowedLabel} on ${name}. The timer stops automatically at the limit; request additional hours if you need more.`,
        'WARNING', link, issue.companyId,
      );
    }
  }

  private async userIdOf(employeeId: number): Promise<number | null> {
    const e = await this.prisma.employee.findUnique({ where: { id: employeeId }, select: { userId: true } });
    return e?.userId ?? null;
  }

  private hoursLabel(min: number): string {
    const h = Math.floor(min / 60);
    const m = min % 60;
    return m ? `${h}h ${m}m` : `${h}h`;
  }
}
