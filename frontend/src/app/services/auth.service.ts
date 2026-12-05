import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { tap } from 'rxjs/operators';
import { Observable, finalize, shareReplay, throwError } from 'rxjs';
import { signal } from '@angular/core';
import { environment } from '../../environments/environment';
import { PermissionsService } from './permissions.service';
import { PushNotificationsService } from './push-notifications.service';
import { getAccessToken, getRefreshToken, setTokens, clearTokens, setRememberMe } from '../core/token-storage';

@Injectable({
  providedIn: 'root'
})
export class AuthService {
  private http = inject(HttpClient);
  private apiUrl = `${environment.apiUrl}/auth`;
  private permissionsService = inject(PermissionsService);
  private push = inject(PushNotificationsService);

  currentUser = signal<any>(null);

  getToken(): string | null {
    return getAccessToken();
  }

  signup(data: any): Observable<any> {
    return this.http.post(`${this.apiUrl}/signup`, data).pipe(
      tap((response: any) => {
        setTokens(response?.access_token, response?.refresh_token);
      })
    );
  }

  login(data: any, rememberMe = true): Observable<any> {
    // Recorded before the request so the two-factor path, which stores tokens
    // on a later call, still honours the box ticked on the login form.
    setRememberMe(rememberMe);
    return this.http.post(`${this.apiUrl}/login`, data).pipe(
      tap((response: any) => {
        setTokens(response?.access_token, response?.refresh_token);
      })
    );
  }

  // ── Two-factor authentication ──────────────────────────────────────────────
  // The challenge endpoints reuse the same token-storing `tap` as login: a
  // successful verification returns a real token pair, so the session starts
  // here rather than at the password step.

  private storeTokens = (response: any) => {
    setTokens(response?.access_token, response?.refresh_token);
  };

  /** Complete sign-in with a TOTP code or a one-time backup code. */
  verifyTwoFactorChallenge(challengeToken: string, code: string): Observable<any> {
    return this.http
      .post(`${this.apiUrl}/2fa/challenge/verify`, { challengeToken, code })
      .pipe(tap(this.storeTokens));
  }

  /** Begin enrolment during a forced (company-required) sign-in. */
  startChallengeEnrolment(challengeToken: string): Observable<any> {
    return this.http.post(`${this.apiUrl}/2fa/challenge/enrol/start`, { challengeToken });
  }

  /** Finish forced enrolment; returns the backup codes alongside the tokens. */
  confirmChallengeEnrolment(challengeToken: string, code: string): Observable<any> {
    return this.http
      .post(`${this.apiUrl}/2fa/challenge/enrol/confirm`, { challengeToken, code })
      .pipe(tap(this.storeTokens));
  }

  getTwoFactorStatus(): Observable<any> {
    return this.http.get(`${this.apiUrl}/2fa/status`);
  }

  setupTwoFactor(password: string): Observable<any> {
    return this.http.post(`${this.apiUrl}/2fa/setup`, { password });
  }

  enableTwoFactor(code: string): Observable<any> {
    return this.http.post(`${this.apiUrl}/2fa/enable`, { code });
  }

  disableTwoFactor(password: string, code: string): Observable<any> {
    return this.http.post(`${this.apiUrl}/2fa/disable`, { password, code });
  }

  regenerateBackupCodes(password: string, code: string): Observable<any> {
    return this.http.post(`${this.apiUrl}/2fa/backup-codes/regenerate`, { password, code });
  }

  /**
   * Moving the authenticator to a new phone. Two steps, and 2FA stays on
   * throughout — the replacement secret only goes live once the new device
   * proves it works, so this remains available even when the company policy
   * forbids turning 2FA off.
   */
  startTwoFactorRotation(password: string, code: string): Observable<any> {
    return this.http.post(`${this.apiUrl}/2fa/rotate/start`, { password, code });
  }

  confirmTwoFactorRotation(code: string): Observable<any> {
    return this.http.post(`${this.apiUrl}/2fa/rotate/confirm`, { code });
  }

  cancelTwoFactorRotation(): Observable<any> {
    return this.http.post(`${this.apiUrl}/2fa/rotate/cancel`, {});
  }

  listTwoFactorUsers(): Observable<any> {
    return this.http.get(`${this.apiUrl}/2fa/admin/users`);
  }

  resetTwoFactorForUser(userId: number): Observable<any> {
    return this.http.post(`${this.apiUrl}/2fa/admin/reset/${userId}`, {});
  }

  getMe(): Observable<any> {
    return this.http.get(`${environment.apiUrl}/users/me`, {
      headers: { Authorization: `Bearer ${this.getToken()}` }
    }).pipe(
      tap((user: any) => {
        this.currentUser.set(user);
      })
    );
  }

  completeOnboarding(data: any): Observable<any> {
    return this.http.post(`${environment.apiUrl}/users/onboarding`, data, {
      headers: { Authorization: `Bearer ${this.getToken()}` }
    });
  }

  resendVerification(email: string): Observable<any> {
    return this.http.post(`${this.apiUrl}/resend-verification`, { email });
  }

  forgotPassword(email: string): Observable<any> {
    return this.http.post(`${this.apiUrl}/forgot-password`, { email });
  }

  resetPassword(data: { email: string; otp: string; newPassword: string }): Observable<any> {
    return this.http.post(`${this.apiUrl}/reset-password`, data);
  }

  changePassword(newPassword: string): Observable<any> {
    return this.http.post(`${this.apiUrl}/change-password`, { newPassword });
  }

  sendPasswordResetEmail(): Observable<any> {
    return this.http.post(`${this.apiUrl}/reset-password-email`, {});
  }

  logout() {
    // Release this browser's push token FIRST, while the access token is still
    // in storage for the request to authenticate with. Without it the next
    // person to sign in on this machine inherits the previous user's shift
    // reminders until the token happens to rotate. Deliberately not awaited:
    // signing out must never hang on, or fail because of, a cleanup call.
    void this.push.disable();

    clearTokens();
    this.currentUser.set(null);
    this.permissionsService.clearCache();
  }

  refreshToken(): Observable<any> {
    const refresh_token = getRefreshToken();
    return this.http.post(`${this.apiUrl}/refresh`, { refreshToken: refresh_token }).pipe(
      tap((response: any) => {
        setTokens(response?.access_token, response?.refresh_token);
      })
    );
  }

  /** In flight refresh, so a screen that fires six requests at once refreshes once. */
  private refreshInFlight: Observable<any> | null = null;

  /**
   * Renew the session without involving the user.
   *
   * The access token lasts an hour and the refresh token a week, so somebody
   * returning to the tab after lunch has a dead access token and a perfectly
   * good refresh token. This is the path that uses it.
   *
   * Fails fast when there is no refresh token at all: that is a real signed out
   * state, not something a round trip can fix.
   */
  refreshSession(): Observable<any> {
    if (!getRefreshToken()) {
      return throwError(() => new Error('No refresh token'));
    }
    if (!this.refreshInFlight) {
      this.refreshInFlight = this.refreshToken().pipe(
        finalize(() => { this.refreshInFlight = null; }),
        shareReplay(1),
      );
    }
    return this.refreshInFlight;
  }

  /** 5 Dec 2026: Super Admin opens a session as another user. */
  impersonate(userId: number) {
    return this.http.post<{ access_token: string; refresh_token: string; logId: number; name: string; email: string }>(`${this.apiUrl}/impersonate`, { userId });
  }

  endImpersonation(logId?: number) {
    return this.http.post(`${this.apiUrl}/impersonate/end`, { logId });
  }
}
