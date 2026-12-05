/**
 * Where the session's tokens live, and for how long.
 *
 * "Remember me" is the choice between the two web storages the browser already
 * gives us:
 *
 *   localStorage   - survives closing the browser. The remembered session.
 *   sessionStorage - dies with the tab. The shared-computer session.
 *
 * Every read goes through here and checks sessionStorage first, so a
 * not-remembered session on a machine that also has a remembered one stored
 * cannot accidentally pick up the older token.
 *
 * The checkbox used to be decorative: tokens always went to localStorage, so
 * unticking "Remember me" on a shared machine left a working session behind
 * for the next person.
 */

const ACCESS = 'access_token';
const REFRESH = 'refresh_token';
/** Survives the 2FA redirect, where the choice is made before the tokens exist. */
const PREFERENCE = 'auth_remember_me';

/** Storage can throw in private mode or with site data blocked; never let that break sign-in. */
function safe<T>(fn: () => T, fallback: T): T {
  try {
    return fn();
  } catch {
    return fallback;
  }
}

export function setRememberMe(remember: boolean): void {
  safe(() => sessionStorage.setItem(PREFERENCE, remember ? '1' : '0'), undefined);
}

/** Defaults to true: an unanswered question should not silently sign people out. */
export function getRememberMe(): boolean {
  return safe(() => sessionStorage.getItem(PREFERENCE), null) !== '0';
}

function store(): Storage {
  return getRememberMe() ? localStorage : sessionStorage;
}

// ── Super Admin "log in as" (5 Dec 2026) ───────────────────────────────────
// The other person's session lives ONLY in this tab's sessionStorage, so the
// Super Admin's own tab (localStorage) is never touched.
const IMP = 'impersonation';
const HANDOFF = 'impersonate_handoff';

export interface Impersonation { name: string; email: string; logId: number }

export function getImpersonation(): Impersonation | null {
  return safe(() => { const v = sessionStorage.getItem(IMP); return v ? JSON.parse(v) : null; }, null);
}

/** Called by the Super Admin's tab just before opening the new window. */
export function handOffImpersonation(data: { access_token: string; refresh_token: string; name: string; email: string; logId: number }): void {
  safe(() => localStorage.setItem(HANDOFF, JSON.stringify({ ...data, at: Date.now() })), undefined);
}

/** Runs before the app starts: the new window picks up the handed-off session. */
export function adoptImpersonationHandoff(): void {
  safe(() => {
    const url = new URL(window.location.href);
    if (url.searchParams.get('as') !== '1') return;
    const raw = localStorage.getItem(HANDOFF);
    localStorage.removeItem(HANDOFF);
    url.searchParams.delete('as');
    window.history.replaceState(null, '', url.pathname + url.search + url.hash);
    if (!raw) return;
    const h = JSON.parse(raw);
    if (!h?.access_token || Date.now() - Number(h.at || 0) > 60_000) return;
    sessionStorage.setItem(PREFERENCE, '0');
    sessionStorage.setItem(ACCESS, h.access_token);
    sessionStorage.setItem(REFRESH, h.refresh_token);
    sessionStorage.setItem(IMP, JSON.stringify({ name: h.name, email: h.email, logId: h.logId }));
  }, undefined);
}

export function setTokens(accessToken?: string, refreshToken?: string): void {
  if (getImpersonation()) {
    safe(() => {
      if (accessToken) sessionStorage.setItem(ACCESS, accessToken);
      if (refreshToken) sessionStorage.setItem(REFRESH, refreshToken);
    }, undefined);
    return;
  }
  const target = store();
  const other = target === localStorage ? sessionStorage : localStorage;
  safe(() => {
    // Clear the other store first. Leaving a stale pair behind is how someone
    // ends up authenticated as whoever last used the machine.
    other.removeItem(ACCESS);
    other.removeItem(REFRESH);
    if (accessToken) target.setItem(ACCESS, accessToken);
    if (refreshToken) target.setItem(REFRESH, refreshToken);
  }, undefined);
}

export function getAccessToken(): string | null {
  return safe(() => sessionStorage.getItem(ACCESS) ?? localStorage.getItem(ACCESS), null);
}

export function getRefreshToken(): string | null {
  return safe(() => sessionStorage.getItem(REFRESH) ?? localStorage.getItem(REFRESH), null);
}

export function clearTokens(): void {
  if (getImpersonation()) {
    // Ending a "log in as" window must not sign the Super Admin out elsewhere.
    safe(() => { for (const k of [ACCESS, REFRESH, IMP, PREFERENCE]) sessionStorage.removeItem(k); }, undefined);
    return;
  }
  safe(() => {
    for (const s of [localStorage, sessionStorage]) {
      s.removeItem(ACCESS);
      s.removeItem(REFRESH);
    }
    sessionStorage.removeItem(PREFERENCE);
  }, undefined);
}
