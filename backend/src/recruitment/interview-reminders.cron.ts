import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';

/** Delivers each explicitly scheduled interview reminder once, at its saved IST time. */
@Injectable()
export class InterviewRemindersCron implements OnModuleInit, OnModuleDestroy {
  private timer?: NodeJS.Timeout;
  private running = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
  ) {}

  onModuleInit() {
    setTimeout(() => void this.processDueReminders(), 5_000);
    this.timer = setInterval(() => void this.processDueReminders(), 60_000);
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  private async processDueReminders() {
    if (this.running) return;
    this.running = true;
    try {
      const now = new Date();
      const interviews = await this.prisma.interview.findMany({
        where: { status: { notIn: ['COMPLETED', 'CANCELLED'] } },
        include: {
          interviewer: { select: { id: true } },
          application: { select: { companyId: true, fullName: true, answers: true, job: { select: { title: true } } } },
        },
      });

      for (const interview of interviews) {
        let parsed: any;
        try { parsed = interview.application.answers ? JSON.parse(interview.application.answers) : {}; } catch { parsed = {}; }
        const meta = parsed?.__interviewScheduleMeta?.[String(interview.id)];
        if (!meta || !interview.interviewerId) continue;
        // Point 14 (26 Nov 2026): several reminders, as minutes before the start.
        // Only the most recent due one is sent, so a late server start does not
        // fire "1 day before" and "1 hour before" together.
        const offsets: number[] = Array.isArray(meta.reminderOffsets) ? meta.reminderOffsets : [];
        const sent: number[] = Array.isArray(meta.remindersSent) ? meta.remindersSent : [];
        const start = new Date(interview.scheduledAt).getTime();
        const due = offsets.filter(m => !sent.includes(m) && start - m * 60_000 <= now.getTime() && start > now.getTime());
        const legacyAt = meta.reminderAt ? new Date(meta.reminderAt) : null;
        const legacyDue = !!legacyAt && legacyAt <= now && !meta.reminderSentAt;
        if (!due.length && !legacyDue) continue;

        await this.notifications.notifyEmployees([interview.interviewerId], {
          companyId: interview.application.companyId,
          title: 'Interview reminder',
          message: `Your ${interview.title} interview with ${interview.application.fullName} for ${interview.application.job?.title || 'the role'} starts ${(() => { const m = Math.max(0, Math.round((start - now.getTime()) / 60_000)); return m >= 1440 ? `in ${Math.round(m / 1440)} day(s)` : m >= 60 ? `in ${Math.round(m / 60)} hr` : m > 0 ? `in ${m} min` : 'now'; })()}.`,
          type: 'REMINDER',
          linkUrl: '/recruitment/interviews',
        });
        const base = Array.isArray(parsed) ? { answers: parsed } : (parsed && typeof parsed === 'object' ? parsed : { answers: parsed });
        await this.prisma.jobApplication.update({
          where: { id: interview.applicationId },
          data: { answers: JSON.stringify({ ...base, __interviewScheduleMeta: { ...(base.__interviewScheduleMeta || {}), [String(interview.id)]: {
            ...meta,
            ...(legacyDue ? { reminderSentAt: now.toISOString() } : {}),
            remindersSent: [...sent, ...due],
          } } }) },
        });
      }
    } catch (error) {
      console.error('[Interview reminders] Failed to process due reminders:', error);
    } finally {
      this.running = false;
    }
  }
}
