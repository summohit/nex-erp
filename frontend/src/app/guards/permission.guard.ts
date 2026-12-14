import { inject } from '@angular/core';
import { Router, CanActivateFn, ActivatedRouteSnapshot } from '@angular/router';
import { AuthService } from '../services/auth.service';
import { PermissionsService } from '../services/permissions.service';
import { HotToastService } from '@ngneat/hot-toast';
import { of, map, catchError, switchMap } from 'rxjs';

export const permissionGuard: CanActivateFn = (route: ActivatedRouteSnapshot) => {
  const router = inject(Router);
  const authService = inject(AuthService);
  const permissionsService = inject(PermissionsService);
  const toast = inject(HotToastService);

  const targetModule = route.data['module'] as string;
  const targetAction = (route.data['action'] as string) || 'VIEW';

  if (!targetModule) {
    return true; // No module restriction set on route
  }

  const checkPermissions = (user: any) => {
    // SUPERADMIN always has access
    if (user?.role === 'SUPERADMIN') {
      return of(true);
    }

    const userRole = user?.role || 'EMPLOYEE';

    // Website Chat: super admin decides per role and per person, with no
    // ADMIN fallback — the server works out the answer.
    if (targetModule.startsWith('website-chat')) {
      return permissionsService.getWebsiteChatTabs().pipe(
        map(tabs => {
          if (tabs.includes(targetModule)) return true;
          if (tabs.length) {
            router.navigate(['/', ...tabs[0].split('/')]);
            return false;
          }
          toast.error('Access Denied: You do not have permission to view this page.');
          router.navigate(['/dashboard']);
          return false;
        }),
      );
    }

    // Universal access: every logged-in user can view their own profile and basic self-service routes
    // Self-service routes every role reaches regardless of RolePermission rows.
    // 'settings/security' is each user's own two-factor setup — gating it on a
    // settings permission would lock most roles out of protecting their account.
    // 'notices' is the company notice board. Reading it is the point of it
    // existing: an announcement a role can be locked out of is not an
    // announcement. Posting stays restricted to administrators and HR on the
    // server, which is the restriction that actually matters here.
    const universalModules = ['employees/me/profile', 'attendance', 'attendance/my-attendance', 'settings/security', 'notices', 'vault'];
    if (universalModules.includes(targetModule)) {
      return of(true);
    }

    // HR's profile-completion report: HR and admins, as the server allows.
    if (targetModule === 'employees/profile-completion') {
      return of(false); // Super Admin only (returned true above), 12 Nov 2026
    }

    return permissionsService.getAllPermissions(userRole).pipe(
      map(perms => {
        // Check if user role has explicit VIEW or requested action permission for targetModule
        const hasLeaveAccess = targetModule === 'attendance/leaves'
          && perms?.some(p =>
            ['attendance/leaves', 'attendance/approvals', 'attendance/balances', 'attendance/leave-quota']
              .includes(p.module)
            && (p.action === targetAction || p.action === 'VIEW'),
          );
        // Point 6 (29 Nov 2026): recruiters (candidates access) open Job
        // Postings read-only; the server lists only the jobs they recruit for.
        const hasOwnJobsAccess = targetModule === 'recruitment/jobs'
          && perms?.some(p => p.module === 'recruitment/candidates');
        const hasAccess = hasLeaveAccess || hasOwnJobsAccess
          || (perms && perms.some(p => p.module === targetModule && (p.action === targetAction || p.action === 'VIEW')));

        if (hasAccess) {
          return true;
        }

        // Hardcoded fallback checks for standard roles if database matrix is unseeded
        if (userRole === 'ADMIN') {
          return true; // Admin has fallback access to all standard management routes
        }

        // HR is named for company-wide attendance alongside 'attendance': the
        // Attendance tab is one screen, and for HR that screen is everybody's
        // attendance (guards/attendance-landing.guard.ts). Without the module
        // here, an unseeded matrix would bounce them off their own tab.
        if (userRole === 'HR' && ['employees', 'attendance', 'attendance/all', 'recruitment', 'appreciation', 'overview'].includes(targetModule)) {
          return true;
        }

        if (userRole === 'FINANCE' && ['payroll', 'expenses', 'appreciation', 'assets', 'overview'].includes(targetModule)) {
          return true;
        }

        if (userRole === 'EMPLOYEE' && ['overview', 'employees/me/profile', 'attendance/my-attendance', 'payroll/my-payslips'].includes(targetModule)) {
          return true;
        }

        // Access Denied
        toast.error('Access Denied: You do not have permission to view this page.');
        router.navigate(['/dashboard']);
        return false;
      }),
      catchError(() => {
        toast.error('Permission check failed');
        router.navigate(['/dashboard']);
        return of(false);
      })
    );
  };

  const currentUser = authService.currentUser();
  
  if (currentUser) {
    return checkPermissions(currentUser);
  } else if (authService.getToken()) {
    // Token exists but user not loaded yet (e.g. hard refresh)
    return authService.getMe().pipe(
      switchMap(user => checkPermissions(user)),
      catchError(() => {
        router.navigate(['/login']);
        return of(false);
      })
    );
  } else {
    router.navigate(['/login']);
    return false;
  }
};
