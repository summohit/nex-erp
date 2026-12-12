import { HttpErrorResponse, HttpInterceptorFn } from '@angular/common/http';
import { inject } from '@angular/core';
import { HotToastService } from '@ngneat/hot-toast';
import { retry, throwError, timer } from 'rxjs';

/**
 * Retry a request that got NO reply (12 Dec 2026).
 *
 * A deploy restarts the API for 10–30 seconds. Anything saved in that window
 * used to fail with a bare "Failed to update …". Now it waits and tries again
 * for up to ~20 seconds.
 *
 * Only when the request certainly did not run on the server, so nothing is
 * ever saved twice:
 *  - 502 / 503: nginx could not reach the API, so it never saw the request.
 *  - status 0 (no answer at all) for GET / PUT / DELETE only: repeating
 *    those is harmless. POST / PATCH with no answer may have run, so they are
 *    not repeated.
 * A real answer from the server (403, 400, …) is never retried.
 * Uploads (FormData) are left alone: they are large and the user can resend.
 */
const DELAYS = [1000, 2000, 3000, 4000, 5000, 5000]; // ≈ 20 s in all
const SAFE_WHEN_SILENT = ['GET', 'HEAD', 'PUT', 'DELETE'];

export const retryNoReplyInterceptor: HttpInterceptorFn = (req, next) => {
  if (req.body instanceof FormData) return next(req);
  const toast = inject(HotToastService);
  let shown = false;
  return next(req).pipe(
    retry({
      count: DELAYS.length,
      delay: (err: unknown, attempt: number) => {
        const e = err as HttpErrorResponse;
        const notReached = e?.status === 502 || e?.status === 503;
        const silent = e?.status === 0 && SAFE_WHEN_SILENT.includes(req.method);
        if (!(notReached || silent)) return throwError(() => err);
        if (!shown && req.method !== 'GET') {
          shown = true;
          toast.loading('The server is restarting. Saving again in a moment…', { id: 'retry-no-reply', duration: 8000 });
        }
        return timer(DELAYS[attempt - 1]);
      },
    }),
  );
};
