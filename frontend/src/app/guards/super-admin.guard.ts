import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { HotToastService } from '@ngneat/hot-toast';
import { catchError, map, of } from 'rxjs';
import { AuthService } from '../services/auth.service';

/** Pages only a Super Admin may open (e.g. Inventory Setup, 23 Nov 2026). */
export const isSuperAdminRole = (role?: string | null) => role === 'SUPERADMIN' || role === 'SUPER_ADMIN';

export const superAdminGuard: CanActivateFn = () => {
  const auth = inject(AuthService);
  const router = inject(Router);
  const toast = inject(HotToastService);
  const decide = (user: any) => {
    if (isSuperAdminRole(user?.role)) return true;
    toast.error('Only Super Admin can open this page.');
    return router.createUrlTree(['/assets/inventory']);
  };
  const cached = auth.currentUser();
  if (cached) return decide(cached);
  return auth.getMe().pipe(map(decide), catchError(() => of(router.createUrlTree(['/dashboard']))));
};
