import { Component, computed, OnInit, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterModule } from '@angular/router';
import { DomSanitizer, SafeResourceUrl } from '@angular/platform-browser';
import { HotToastService } from '@ngneat/hot-toast';
import {
  LucideArrowLeft,
  LucideCheckCircle,
  LucideCheckCircle2,
  LucideX,
  LucideClock,
  LucideHistory,
  LucideExternalLink,
  LucideSend,
  LucideBan,
  LucidePencil,
  LucideMapPin,
  LucideRoute,
  LucideNavigation,
  LucideCalendar,
  LucideCalendarDays,
  LucideUsers,
  LucideUser,
  LucideMail,
  LucideTarget,
  LucideFileText,
  LucideDownload,
  LucideSparkles,
  LucideInfo,
  LucideRefreshCw,
  LucideCopy,
  LucideAlertTriangle,
} from '@lucide/angular';
import {
  FieldVisitRequestsService, FieldVisitRequest, FieldVisitActivity,
} from '../../services/field-visit-requests';
import { FieldVisitRequestFormComponent } from './field-visit-request-form';
import { RoleService } from '../../services/role.service';
import { DialogService } from '../../shared/services/dialog.service';

const STATUS_LABELS: Record<string, string> = {
  DRAFT: 'Draft',
  PENDING_APPROVAL: 'Pending approval',
  APPROVED: 'Approved',
  REJECTED: 'Rejected',
  CANCELLED: 'Cancelled',
  COMPLETED: 'Completed',
};

/**
 * One field visit, end to end (§11).
 *
 * Everything Delivery is supposed to be able to see about a trip in one place:
 * who asked, who is going, what they are doing, where the site is, and — once
 * it runs — each person's day with the times, the coordinates and how far off
 * the site they were when they clocked. The distances are shown as recorded
 * rather than as a tick, because that is what makes a marginal one arguable.
 */
@Component({
  selector: 'app-field-visit-request-detail',
  standalone: true,
  imports: [
    CommonModule, FormsModule, RouterModule,
    FieldVisitRequestFormComponent,
    LucideArrowLeft, LucideCheckCircle, LucideCheckCircle2, LucideX, LucideClock,
    LucideHistory, LucideExternalLink, LucideSend, LucideBan, LucidePencil,
    LucideMapPin, LucideRoute, LucideNavigation, LucideCalendar, LucideCalendarDays,
    LucideUsers, LucideUser, LucideMail, LucideTarget, LucideFileText, LucideDownload,
    LucideSparkles, LucideInfo, LucideRefreshCw, LucideCopy,
    LucideAlertTriangle,
  ],
  templateUrl: './field-visit-request-detail.html',
  styleUrls: ['./field-visit-request-detail.css'],
})
export class FieldVisitRequestDetailComponent implements OnInit {
  private api = inject(FieldVisitRequestsService);
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private sanitizer = inject(DomSanitizer);
  private toast = inject(HotToastService);
  private dialog = inject(DialogService);
  readonly isCompanyWide = inject(RoleService).isAdmin;

  request = signal<FieldVisitRequest | null>(null);
  timeline = signal<FieldVisitActivity[]>([]);
  /**
   * Reschedule approvals table (5 Nov 2026): the change requests and their
   * decisions from the activity trail, newest first.
   */
  rescheduleHistory = computed(() =>
    this.timeline().filter((a) => /^MODIFICATION_(REQUESTED|APPROVED|REJECTED)$/.test(a.action)).slice().reverse());

  /** Prepone / Postpone / Cancel / Change, read from the request row (decisions inherit it). */
  rescheduleType(change: FieldVisitActivity): string {
    const req = change.action === 'MODIFICATION_REQUESTED'
      ? change
      : [...this.timeline()].filter((a) => a.action === 'MODIFICATION_REQUESTED' && a.id < change.id).pop();
    const d = String(req?.detail ?? '').toLowerCase();
    if (d.includes('prepone')) return 'Prepone';
    if (d.includes('postpone')) return 'Postpone';
    if (d.includes('cancel')) return 'Cancel';
    return 'Change';
  }

  rescheduleStatus(change: FieldVisitActivity): string {
    return change.action === 'MODIFICATION_APPROVED' ? 'Approved' : change.action === 'MODIFICATION_REJECTED' ? 'Rejected' : 'Requested';
  }

  /** {startDate, endDate} stored on the request row; null when not recorded. */
  changeDates(value: string | null | undefined): { startDate: string; endDate: string } | null {
    if (!value) return null;
    try {
      const v = JSON.parse(value);
      return v?.startDate ? { startDate: v.startDate, endDate: v.endDate ?? v.startDate } : null;
    } catch { return null; }
  }

  changeReason(change: FieldVisitActivity): string {
    const d = String(change.detail ?? '');
    if (change.action === 'MODIFICATION_REQUESTED') return d.includes(': ') ? d.slice(d.indexOf(': ') + 2) : d || '—';
    return d || '—';
  }
  isLoading = signal(true);
  isWorking = signal(false);

  isRejecting = signal(false);
  rejectionReason = '';

  /** §10: the change form, and turning a proposed change down. */
  isChanging = signal(false);
  /**
   * Editing a draft. The server has always sent `canEdit` and the form has
   * always had an 'edit' mode, but nothing on this page opened it — so a
   * request withdrawn to draft could not actually be changed.
   */
  isEditing = signal(false);
  isRejectingChange = signal(false);
  changeRejectionReason = '';

  /** Postpone and cancel requests (decided 15 Oct 2026). */
  isPostponing = signal(false);
  postponeStart = '';
  postponeEnd = '';
  postponeReason = '';
  isRequestingCancel = signal(false);
  cancelReason = '';
  /** Admin cancelling straight away, which also asks why. */
  isCancelling = signal(false);

  ngOnInit(): void {
    this.load();
  }

  private get id(): number {
    return Number(this.route.snapshot.paramMap.get('id'));
  }

  load(): void {
    this.isLoading.set(true);
    this.api.getOne(this.id).subscribe({
      next: (request) => { this.request.set(request); this.isLoading.set(false); },
      error: (err) => { this.toast.error(this.messageOf(err)); this.isLoading.set(false); },
    });
    this.api.timeline(this.id).subscribe({
      next: (rows) => this.timeline.set(rows),
      error: () => this.timeline.set([]),
    });
  }

  label(status: string): string {
    return STATUS_LABELS[status] ?? status;
  }

  mapUrl(): SafeResourceUrl {
    const request = this.request();
    if (!request) return this.sanitizer.bypassSecurityTrustResourceUrl('');
    return this.sanitizer.bypassSecurityTrustResourceUrl(
      `https://maps.google.com/maps?q=${request.latitude},${request.longitude}&t=&z=16&ie=UTF8&iwloc=&output=embed`,
    );
  }

  /**
   * The day's state in words (§11).
   *
   * ON_LEAVE is why the row is kept rather than deleted when leave is
   * approved: a missing day is a hole the register cannot explain, and
   * "On leave" is the explanation.
   */
  /** 1 Dec 2026: entries written by the nightly job show "System", not the requester. */
  isSystemActivity(a: any): boolean { return a?.action === 'COMPLETED' && a?.detail === 'The last day of the visit has passed'; }

  /** 1 Dec 2026 (#10): tasks open on their project board (real links, so new tab works). */
  taskHref(issueId: number): string {
    const projectId = (this.request() as any)?.project?.id;
    return projectId ? `/projects/${projectId}?task=${issueId}` : '#';
  }
  taskLinkFor(t: any): { href: string; key: string; archived: boolean } | null {
    const r: any = this.request();
    const issue = t?.issue || (r?.visitIssues || []).find((i: any) => String(i.title || '').trim().toLowerCase() === String(t?.name || '').trim().toLowerCase());
    if (!issue?.id) return null;
    return { href: this.taskHref(issue.id), key: issue.key, archived: !!issue.isArchived };
  }

  dayLabel(status: string): string {
    switch (status) {
      case 'SCHEDULED': return 'Scheduled';
      case 'IN_PROGRESS': return 'On site';
      case 'COMPLETED': return 'Completed';
      case 'ON_LEAVE': return 'On leave';
      case 'NOT_ATTENDED': return 'Not attended';
      default: return status;
    }
  }

  /**
   * Where the person actually stood, not just how far off it was (§11).
   *
   * The distance answers "was this allowed"; the point answers "where were
   * they", which is the question asked when a figure looks wrong.
   */
  mapLink(lat?: number | null, lng?: number | null): string {
    if (lat == null || lng == null) return '';
    return `https://www.google.com/maps?q=${lat},${lng}`;
  }

  gpsTitle(lat?: number | null, lng?: number | null): string {
    if (lat == null || lng == null) return 'No coordinates recorded';
    return `${lat}, ${lng} — open in Google Maps`;
  }

  /** Metres, from the kilometres the clock recorded. */
  metres(km?: number | null): string {
    if (km == null) return '—';
    const m = Math.round(km * 1000);
    return m >= 1000 ? `${(m / 1000).toFixed(1)} km` : `${m} m`;
  }

  /** Whether that distance was inside the radius this trip was approved with. */
  wasInside(km?: number | null): boolean {
    const radius = this.request()?.geofenceRadiusM ?? 1000;
    return km != null && Math.round(km * 1000) <= radius;
  }

  personName(person: { firstName?: string; lastName?: string } | null | undefined): string {
    return `${person?.firstName ?? ''} ${person?.lastName ?? ''}`.trim() || 'Someone';
  }

  initials(person: { firstName?: string; lastName?: string } | null | undefined): string {
    const f = person?.firstName?.[0] || '';
    const l = person?.lastName?.[0] || '';
    return (f + l).toUpperCase() || 'U';
  }

  avatarColor(name: string): string {
    const colors = [
      '#4f46e5', '#0284c7', '#0d9488', '#059669',
      '#d97706', '#dc2626', '#7c3aed', '#db2777',
    ];
    let hash = 0;
    for (let i = 0; i < (name || '').length; i++) {
      hash = name.charCodeAt(i) + ((hash << 5) - hash);
    }
    return colors[Math.abs(hash) % colors.length];
  }

  copyCoordinates(): void {
    const req = this.request();
    if (!req) return;
    const text = `${req.latitude}, ${req.longitude}`;
    navigator.clipboard?.writeText(text);
    this.toast.success('Coordinates copied to clipboard');
  }

  // ─── Decisions ─────────────────────────────────────────────────────────────

  submit(): void {
    this.run(this.api.submit(this.id), 'Sent for approval');
  }

  /**
   * Approve, offering to override rostered days off if that is all that stands
   * in the way.
   *
   * The server refuses by default and names the people and days; when every
   * clash is a day off (code ROSTER_DAY_OFF_CLASH) the approver may choose to
   * roster them on site anyway. Another project's site is never offered — that
   * needs that roster changed first.
   */
  approve(overrideDayOff = false): void {
    this.isWorking.set(true);
    this.api.approve(this.id, overrideDayOff ? { overrideDayOff: true } : {}).subscribe({
      next: () => {
        this.isWorking.set(false);
        this.toast.success(
          overrideDayOff
            ? 'Approved — rostered on site over the days off; tasks and attendance are assigned'
            : 'Approved — tasks and attendance are assigned',
        );
        this.load();
      },
      error: async (err: any) => {
        this.isWorking.set(false);
        if (!overrideDayOff && err?.error?.code === 'ROSTER_DAY_OFF_CLASH') {
          const ok = await this.dialog.confirm(
            this.messageOf(err),
            'This trip falls on rostered days off',
            'Approve and override days off',
            'Cancel',
          );
          if (ok) this.approve(true);
          return;
        }
        this.toast.error(this.messageOf(err), { duration: 9000 });
      },
    });
  }

  reject(): void {
    const reason = this.rejectionReason.trim();
    if (!reason) {
      this.toast.error('A reason is required — it is what the manager acts on.');
      return;
    }
    this.run(this.api.reject(this.id, reason), 'Rejected', () => {
      this.isRejecting.set(false);
      this.rejectionReason = '';
    });
  }

  cancel(): void {
    this.run(this.api.cancel(this.id, this.cancelReason.trim() || undefined), 'Field visit cancelled', () => {
      this.isCancelling.set(false);
      this.cancelReason = '';
    });
  }

  openPostpone(): void {
    const r = this.request();
    this.postponeStart = r?.startDate?.slice(0, 10) ?? '';
    this.postponeEnd = r?.endDate?.slice(0, 10) ?? '';
    this.postponeReason = '';
    this.isPostponing.set(true);
  }

  submitPostpone(): void {
    if (!this.postponeStart || !this.postponeEnd) {
      this.toast.error('Pick the new start and end dates.');
      return;
    }
    if (!this.postponeReason.trim()) {
      this.toast.error('Give a reason for postponing.');
      return;
    }
    this.run(
      this.api.requestPostpone(this.id, { startDate: this.postponeStart, endDate: this.postponeEnd, reason: this.postponeReason.trim() }),
      this.request()?.postponesDirectly ? 'Field visit postponed' : 'Postpone sent for approval',
      () => this.isPostponing.set(false),
    );
  }

  submitCancelRequest(): void {
    if (!this.cancelReason.trim()) {
      this.toast.error('Give a reason for cancelling.');
      return;
    }
    this.run(this.api.requestCancel(this.id, this.cancelReason.trim()), 'Cancellation sent for approval', () => {
      this.isRequestingCancel.set(false);
      this.cancelReason = '';
    });
  }

  /** Heading for the waiting-request card. */
  pendingTitle(): string {
    const kind = this.request()?.pendingChangeKind;
    return kind === 'POSTPONE' ? 'Postpone requested' : kind === 'CANCEL' ? 'Cancellation requested' : 'Change requested';
  }

  withdraw(): void {
    this.run(this.api.withdraw(this.id), 'Pulled back to a draft');
  }

  /** 3 Dec 2026 (#7): cancel or delete while still waiting for approval (PM / requester / Super Admin). */
  cancelPending(): void {
    const reason = prompt('Why is this request being cancelled? (optional)') ?? null;
    if (reason === null) return;
    this.run(this.api.cancel(this.id, reason || undefined), 'Request cancelled');
  }

  deletePending(): void {
    if (!confirm('Delete this request? It is removed from every list; the team and the approver are told.')) return;
    const reason = prompt('Reason (optional)') || undefined;
    this.isWorking.set(true);
    this.api.remove(this.id, reason).subscribe({
      next: () => { this.isWorking.set(false); this.toast.success('Request deleted'); this.router.navigate(['/field-visits/requests']); },
      error: (err) => { this.isWorking.set(false); this.toast.error(this.messageOf(err)); },
    });
  }

  // ─── §10: the proposed change ──────────────────────────────────────────────

  onChangeProposed(): void {
    this.isChanging.set(false);
    this.load();
  }

  onEdited(): void {
    this.isEditing.set(false);
    this.load();
  }

  approveChange(): void {
    const kind = this.request()?.pendingChangeKind;
    this.run(
      this.api.approveModification(this.id),
      kind === 'CANCEL' ? 'Cancellation approved — the trip is off' : kind === 'POSTPONE' ? 'Postpone approved' : 'Change approved — the work now matches it',
    );
  }

  rejectChange(): void {
    const reason = this.changeRejectionReason.trim();
    if (!reason) {
      this.toast.error('A reason is required — the trip carries on as approved without one.');
      return;
    }
    this.run(this.api.rejectModification(this.id, reason), 'Change declined', () => {
      this.isRejectingChange.set(false);
      this.changeRejectionReason = '';
    });
  }

  /**
   * What the proposal would actually change, field by field.
   *
   * Only the differences: an approver reading a whole second copy of the trip
   * has to spot the change themselves, which is the part they are ruling on.
   */
  changeDiff(): { field: string; from: string; to: string }[] {
    const request = this.request();
    const change = request?.pendingChange;
    if (!request || !change) return [];

    const names = (ids: number[]) => ids
      .map((id) => {
        const member = request.members.find((m) => m.employee.id === id);
        return member ? this.personName(member.employee) : `Employee ${id}`;
      })
      .join(', ');

    const rows: { field: string; from: string; to: string }[] = [];
    if (change.location !== request.location) {
      rows.push({ field: 'Site', from: request.location, to: change.location });
    }
    if (change.latitude !== request.latitude || change.longitude !== request.longitude) {
      rows.push({
        field: 'Coordinates',
        from: `${request.latitude}, ${request.longitude}`,
        to: `${change.latitude}, ${change.longitude}`,
      });
    }
    const day = (value: string) => value.slice(0, 10);
    if (day(change.startDate) !== day(request.startDate) || day(change.endDate) !== day(request.endDate)) {
      rows.push({
        field: 'Dates',
        from: `${day(request.startDate)} to ${day(request.endDate)} (${request.visitDays} days)`,
        to: `${day(change.startDate)} to ${day(change.endDate)} (${change.visitDays} days)`,
      });
    }
    if (change.startTime !== request.startTime || change.endTime !== request.endTime) {
      rows.push({
        field: 'Hours',
        from: `${request.startTime}–${request.endTime}`,
        to: `${change.startTime}–${change.endTime}`,
      });
    }
    const current = request.members.map((m) => m.employee.id);
    if ([...current].sort().join(',') !== [...change.employeeIds].sort().join(',')) {
      rows.push({
        field: 'People',
        from: request.members.map((m) => this.personName(m.employee)).join(', '),
        to: names(change.employeeIds),
      });
    }
    const currentTasks = request.tasks.map((t) => t.name);
    const proposedTasks = change.tasks.map((t) => t.name);
    if (currentTasks.join('|') !== proposedTasks.join('|')) {
      rows.push({ field: 'Tasks', from: currentTasks.join(', '), to: proposedTasks.join(', ') });
    }
    return rows;
  }

  private run(request$: any, success: string, after?: () => void): void {
    this.isWorking.set(true);
    request$.subscribe({
      next: () => {
        this.isWorking.set(false);
        this.toast.success(success);
        after?.();
        this.load();
      },
      error: (err: any) => {
        this.isWorking.set(false);
        // The server's refusals are the useful ones here — a roster clash names
        // the person and the day, and replacing that with "failed" throws away
        // the only part anybody can act on.
        this.toast.error(this.messageOf(err), { duration: 9000 });
      },
    });
  }

  back(): void {
    this.router.navigate(['/field-visits/requests']);
  }

  private messageOf(err: any): string {
    const message = err?.error?.message;
    if (Array.isArray(message)) return message.join(', ');
    return message || 'Something went wrong. Try again in a moment.';
  }
}
