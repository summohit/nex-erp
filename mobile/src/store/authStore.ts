import { create } from 'zustand';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { usersService } from '../api/usersService';

interface User {
  id: number;
  email: string;
  role: string;
  companyId: number;
  employeeId?: number;
  isManager?: boolean;
}

export interface CompanyInfo {
  id: number;
  name: string;
  logoUrl?: string | null;
}

interface AuthState {
  user: User | null;
  company: CompanyInfo | null;
  token: string | null;
  /**
   * Long-lived token used to mint a new access token when the current one
   * expires. Access tokens last an hour; without this the session died on the
   * hour and the user had to retype their password.
   */
  refreshToken: string | null;
  isLoading: boolean;
  login: (user: User, token: string, refreshToken?: string | null) => Promise<void>;
  /** Swap in a freshly minted token pair. Called by the API client's 401 retry. */
  setTokens: (token: string, refreshToken?: string | null) => Promise<void>;
  logout: () => Promise<void>;
  restoreToken: () => Promise<void>;
  /** Super Admin "log in as": who we are acting as, or null. */
  loginAs: { name: string; email: string; logId?: number } | null;
  startLoginAs: (userId: number) => Promise<void>;
  endLoginAs: () => Promise<void>;
  refreshUserProfile: () => Promise<void>;
}

const TOKEN_KEY = 'userToken';
/** The Super Admin's own session, parked while they are logged in as someone else. */
const LOGIN_AS_BACKUP = 'loginAsBackup';

function decodeJwt(token: string): any {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/=';
  const str = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/').replace(/=+$/, '');
  let out = '';
  for (let bc = 0, bs = 0, buf: any, i = 0; (buf = str.charAt(i++)); ) {
    buf = chars.indexOf(buf);
    if (buf === -1) continue;
    bs = bc % 4 ? bs * 64 + buf : buf;
    if (bc++ % 4) out += String.fromCharCode(255 & (bs >> ((-2 * bc) & 6)));
  }
  return JSON.parse(decodeURIComponent(out.split('').map((c) => '%' + ('00' + c.charCodeAt(0).toString(16)).slice(-2)).join('')));
}
const REFRESH_TOKEN_KEY = 'userRefreshToken';

export const useAuthStore = create<AuthState>((set, get) => ({
  user: null,
  company: null,
  token: null,
  loginAs: null,
  refreshToken: null,
  isLoading: true,
  login: async (user, token, refreshToken) => {
    // Drop anything the previous session left in memory before the new user's
    // screens mount, so they never render stale data belonging to someone else.
    const { resetUserScopedStores } = await import('./resetStores');
    resetUserScopedStores();
    await AsyncStorage.setItem(TOKEN_KEY, token);
    await AsyncStorage.setItem('userData', JSON.stringify(user));
    if (refreshToken) {
      await AsyncStorage.setItem(REFRESH_TOKEN_KEY, refreshToken);
    } else {
      // Signing in without one must not leave the previous session's refresh
      // token behind for the interceptor to find.
      await AsyncStorage.removeItem(REFRESH_TOKEN_KEY);
    }
    set({ user, token, refreshToken: refreshToken ?? null, isLoading: false });

    // Claim this handset for the new user's push notifications. After the token
    // is in storage, because the registration call has to authenticate as them.
    // Not awaited: a device that cannot register must still be able to sign in.
    const { registerDeviceToken } = await import('../native/pushNotifications');
    void registerDeviceToken();
  },
  setTokens: async (token, refreshToken) => {
    await AsyncStorage.setItem(TOKEN_KEY, token);
    // The server rotates the refresh token on every refresh, so the new one has
    // to replace the old — reusing a spent token would fail the next refresh.
    if (refreshToken) {
      await AsyncStorage.setItem(REFRESH_TOKEN_KEY, refreshToken);
      set({ token, refreshToken });
    } else {
      set({ token });
    }
  },
  startLoginAs: async (userId) => {
    const { apiClient } = await import('../api/apiClient');
    const { data } = await apiClient.post('/auth/impersonate', { userId });
    const { user, token, refreshToken, company } = get();
    // Park the Super Admin's own session so "Exit" can bring it back.
    await AsyncStorage.setItem(LOGIN_AS_BACKUP, JSON.stringify({ user, token, refreshToken, company }));
    const p = decodeJwt(data.access_token);
    const asUser: User = { id: p.sub, email: p.email, role: p.role, companyId: p.companyId, employeeId: p.employeeId ?? undefined };
    const info = { name: data.name, email: data.email, logId: data.logId };
    const { resetUserScopedStores } = await import('./resetStores');
    resetUserScopedStores();
    await AsyncStorage.setItem(TOKEN_KEY, data.access_token);
    await AsyncStorage.setItem(REFRESH_TOKEN_KEY, data.refresh_token);
    await AsyncStorage.setItem('userData', JSON.stringify(asUser));
    await AsyncStorage.setItem('loginAsInfo', JSON.stringify(info));
    // No push registration: this handset stays the Super Admin's.
    set({ user: asUser, token: data.access_token, refreshToken: data.refresh_token, loginAs: info });
    get().refreshUserProfile().catch(() => {});
  },
  endLoginAs: async () => {
    const info = get().loginAs;
    try {
      const { apiClient } = await import('../api/apiClient');
      await apiClient.post('/auth/impersonate/end', { logId: info?.logId });
    } catch { /* the audit row is best-effort; always return to the admin */ }
    const raw = await AsyncStorage.getItem(LOGIN_AS_BACKUP);
    await AsyncStorage.removeItem(LOGIN_AS_BACKUP); await AsyncStorage.removeItem('loginAsInfo');
    const { resetUserScopedStores } = await import('./resetStores');
    resetUserScopedStores();
    const b = raw ? JSON.parse(raw) : null;
    if (!b?.token) { await get().logout(); return; }
    await AsyncStorage.setItem(TOKEN_KEY, b.token);
    if (b.refreshToken) await AsyncStorage.setItem(REFRESH_TOKEN_KEY, b.refreshToken);
    await AsyncStorage.setItem('userData', JSON.stringify(b.user));
    if (b.company) await AsyncStorage.setItem('companyData', JSON.stringify(b.company));
    set({ user: b.user, token: b.token, refreshToken: b.refreshToken ?? null, company: b.company ?? null, loginAs: null });
  },
  logout: async () => {
    // Signing out while logged in as someone returns to the Super Admin.
    if (get().loginAs) { await get().endLoginAs(); return; }
    // Release the push token FIRST, while the access token is still in storage
    // for the request to authenticate with. Without it the next person to sign
    // in on this handset keeps receiving the previous user's shift reminders
    // until FCM happens to rotate the token.
    try {
      const { unregisterDeviceToken } = await import('../native/pushNotifications');
      await unregisterDeviceToken();
    } catch {
      // Signing out must never be blocked by a cleanup call.
    }

    await AsyncStorage.removeItem(TOKEN_KEY);
    await AsyncStorage.removeItem(REFRESH_TOKEN_KEY);
    await AsyncStorage.removeItem('userData');
    await AsyncStorage.removeItem('companyData');
    set({ user: null, company: null, token: null, refreshToken: null, isLoading: false });
    // Clear the other stores too — they are in-memory singletons that would
    // otherwise hand the next user to sign in the previous user's data.
    // Imported lazily so this module stays free of store import cycles.
    const { resetUserScopedStores } = await import('./resetStores');
    resetUserScopedStores();
  },
  restoreToken: async () => {
    try {
      const token = await AsyncStorage.getItem(TOKEN_KEY);
      const refreshToken = await AsyncStorage.getItem(REFRESH_TOKEN_KEY);
      const userData = await AsyncStorage.getItem('userData');
      const companyData = await AsyncStorage.getItem('companyData');
      const loginAsInfo = await AsyncStorage.getItem('loginAsInfo');
      if (token && userData && loginAsInfo) {
        set({ token, refreshToken, user: JSON.parse(userData), company: companyData ? JSON.parse(companyData) : null, loginAs: JSON.parse(loginAsInfo), isLoading: false });
        return;
      }
      if (token && userData) {
        // Re-register on every launch, not only at sign-in: FCM rotates
        // registration tokens on its own schedule, and a device that
        // registered once quietly stops receiving anything weeks later.
        import('../native/pushNotifications')
          .then(({ registerDeviceToken }) => registerDeviceToken())
          .catch(() => {});
        // An access token that expired while the app was closed is fine — the
        // first request 401s and the interceptor refreshes it in place.
        set({
          token,
          refreshToken,
          user: JSON.parse(userData),
          company: companyData ? JSON.parse(companyData) : null,
          isLoading: false,
        });
      } else {
        set({ isLoading: false });
      }
    } catch {
      set({ isLoading: false });
    }
  },
  refreshUserProfile: async () => {
    try {
      const data = await usersService.getMe();
      const current = get().user;
      if (!current) return;
      const updated: User = { ...current, isManager: !!data?.isManager };
      set({ user: updated });
      await AsyncStorage.setItem('userData', JSON.stringify(updated));

      // Persist company info so it survives app restarts
      if (data?.company) {
        const company: CompanyInfo = {
          id: data.company.id,
          name: data.company.name,
          logoUrl: data.company.logoUrl ?? null,
        };
        set({ company });
        await AsyncStorage.setItem('companyData', JSON.stringify(company));
      }
    } catch {
      // Non-fatal
    }
  },
}));
