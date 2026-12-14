import { HttpErrorResponse, HttpInterceptorFn } from '@angular/common/http';
import { inject } from '@angular/core';
import { HotToastService } from '@ngneat/hot-toast';
import { Observable, catchError, from, switchMap, throwError } from 'rxjs';
import { environment } from '../../environments/environment';
import { DialogService } from '../shared/services/dialog.service';

/**
 * 12 Dec 2026 (point 3): a task that takes someone past their allocated project
 * hours is refused with code ALLOCATION_EXCEEDED and the hours each person is short.
 * - Super Admin: "Add hours & save" (an extra-hours request approved at once, then
 *   the task is saved) or "Go over instead" (reason, logged).
 * - Everyone else (PM): "Request extra hours" goes to the Super Admin for approval;
 *   the task can be saved once it is approved.
 */
export const allocationOverrideInterceptor: HttpInterceptorFn = (req, next) => {
  const dialogs = inject(DialogService);
  const toast = inject(HotToastService);
  return next(req).pipe(catchError((e: HttpErrorResponse): Observable<any> => {
    const b: any = e?.error;
    const isObjBody = req.body && typeof req.body === 'object' && !(req.body instanceof FormData);
    if (!(e?.status === 400 && b?.code === 'ALLOCATION_EXCEEDED' && isObjBody) || (req.body as any).overAllocationReason) return throwError(() => e);
    const short: { employeeId: number; name: string; needHours: number }[] = b.shortfalls || [];
    const need = short.map((s) => `${s.name}: ${s.needHours}h`).join(', ');
    const askHours = (autoApprove: boolean, reason: string) => next(req.clone({
      url: `${environment.apiUrl}/projects/${b.projectId}/budget-requests`, method: 'POST',
      // 14 Dec 2026: the task being created or edited, so the approver sees what the hours are for.
      body: { members: short.map((s) => ({ employeeId: s.employeeId, hours: s.needHours })), reason, autoApprove, taskTitle: (req.body as any)?.title || null },
    }));

    if (b.canOverride && !short.length) return from(dialogs.prompt(String(b.message), 'Go over the allocated hours?', {
      placeholder: 'Why is this allowed? (saved in the log)', confirmLabel: 'Go over allocation', tone: 'warning',
    })).pipe(switchMap((reason) => reason ? next(req.clone({ body: { ...(req.body as any), overAllocationReason: reason } })) : throwError(() => e)));
    if (b.canOverride) {
      return from(dialogs.confirm(`${b.message}\n\nAdd the missing hours now (${need})? They're recorded as an approved extra-hours request.`,
        'Not enough allocated hours', 'Add hours', 'Go over instead', 'warning')).pipe(switchMap((add) => add
        ? askHours(true, 'Added by the Super Admin while assigning a task').pipe(switchMap(() => {
            const msg = `Hours added: ${need}. Click Create task (or Save) again to add this task.`;
            void dialogs.success(`${need} added to the allocated hours on ${b.projectName || 'this project'}. Click Create task (or Save) again to add this task.`, 'Hours added');
            return throwError(() => new HttpErrorResponse({ ...e, url: e.url || undefined, error: { ...b, code: 'HOURS_ADDED', message: msg } }));
          }))
        : from(dialogs.prompt(String(b.message), 'Go over the allocated hours?', {
            placeholder: 'Why is this allowed? (saved in the log)', confirmLabel: 'Go over allocation', tone: 'warning',
          })).pipe(switchMap((reason) => reason
            ? next(req.clone({ body: { ...(req.body as any), overAllocationReason: reason } }))
            : throwError(() => e)))));
    }

    if (!short.length) return throwError(() => e);
    return from(dialogs.prompt(`${b.message}\n\nRequest ${need} from the Super Admin? You can save the task once it's approved.`,
      'Request extra hours', { placeholder: 'Why are the extra hours needed?', confirmLabel: 'Send request', required: true, tone: 'warning' }))
      .pipe(switchMap((reason) => {
        if (!reason) return throwError(() => e);
        return askHours(false, reason).pipe(switchMap(() => {
          const msg = 'Extra hours requested. Save the task again once the Super Admin approves.';
          toast.success(msg);
          return throwError(() => new HttpErrorResponse({ ...e, url: e.url || undefined, error: { ...b, message: msg } }));
        }));
      }));
  }));
};
