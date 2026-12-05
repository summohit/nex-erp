import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable, of } from 'rxjs';
import { map, catchError, tap } from 'rxjs/operators';
import { environment } from '../../environments/environment';

export interface RolePermission {
  id?: number;
  role: string;
  module: string;
  action: string;
  companyId: number;
  enabled?: boolean; // Used for UI state
}

@Injectable({
  providedIn: 'root'
})
export class PermissionsService {
  private apiUrl = `${environment.apiUrl}/permissions`;
  private http = inject(HttpClient);

  private permissionsCache = new Map<string, RolePermission[]>();

  getAllPermissions(role?: string): Observable<RolePermission[]> {
    const cacheKey = role || 'all';
    
    // Return cached permissions if available
    if (this.permissionsCache.has(cacheKey)) {
      return of(this.permissionsCache.get(cacheKey)!);
    }

    let params: any = {};
    if (role) {
      params.role = role;
    }

    return this.http.get<RolePermission[]>(this.apiUrl, { params }).pipe(
      tap(perms => {
        this.permissionsCache.set(cacheKey, perms);
      }),
      catchError(() => of([]))
    );
  }

  setPermission(role: string, module: string, action: string, enabled: boolean): Observable<any> {
    // Invalidate cache for this role after update
    this.permissionsCache.delete(role);
    return this.http.post(this.apiUrl, { role, module, action, enabled });
  }

  clearCache() {
    this.permissionsCache.clear();
  }

  /** Website Chat tabs the signed-in user may open (decided server-side: role + per-user override). */
  getWebsiteChatTabs(): Observable<string[]> {
    return this.http.get<{ tabs: string[] }>(`${this.apiUrl}/website-chat/me`).pipe(
      map(r => r.tabs || []),
      catchError(() => of([]))
    );
  }

  getWebsiteChatUsers(): Observable<WebsiteChatUserAccess[]> {
    return this.http.get<WebsiteChatUserAccess[]>(`${this.apiUrl}/website-chat/users`);
  }

  // ── 5 Dec 2026: every menu + action, and one person's Allow / Deny ──
  /** What the signed-in person may do in a module (buttons follow this). */
  getMyActions(module: string): Observable<string[]> {
    return this.http.get<{ actions: string[] }>(`${this.apiUrl}/me/actions`, { params: { module } }).pipe(
      map(r => r.actions || []),
      catchError(() => of([]))
    );
  }

  getUsersWithAccess(): Observable<UserWithAccess[]> {
    return this.http.get<UserWithAccess[]>(`${this.apiUrl}/users-with-access`);
  }

  revokeUserAccess(userId: number): Observable<{ removed: number }> {
    return this.http.delete<{ removed: number }>(`${this.apiUrl}/users/${userId}/access`);
  }

  /** Who changed what and when: for one person (userId) or one role. */
  getHistory(q: { userId?: number; role?: string }): Observable<AccessHistoryItem[]> {
    const params: any = {};
    if (q.userId) params.userId = q.userId;
    if (q.role) params.role = q.role;
    return this.http.get<AccessHistoryItem[]>(`${this.apiUrl}/history`, { params });
  }

  getCatalogue(): Observable<AccessModule[]> {
    return this.http.get<AccessModule[]>(`${this.apiUrl}/catalogue`).pipe(catchError(() => of([])));
  }

  getUserAccess(userId: number): Observable<UserAccess> {
    return this.http.get<UserAccess>(`${this.apiUrl}/users/${userId}/access`);
  }

  /** granted: true = Allow, false = Deny, null = follow the role. */
  setUserAccess(userId: number, module: string, action: string, granted: boolean | null): Observable<any> {
    return this.http.put(`${this.apiUrl}/users/${userId}/access`, { module, action, granted });
  }

  /** granted: true = show, false = hide, null = follow the role. */
  setWebsiteChatUser(userId: number, granted: boolean | null): Observable<any> {
    return this.http.put(`${this.apiUrl}/website-chat/users/${userId}`, { granted });
  }
}

export interface WebsiteChatUserAccess {
  userId: number;
  name: string;
  email: string;
  role: string;
  avatarUrl?: string | null;
  designation?: string | null;
  department?: string | null;
  isActive: boolean;
  hasEmployee: boolean;
  fromRole: boolean;
  override: boolean | null;
  hasAccess: boolean;
}

export interface AccessCell { fromRole: boolean; override: boolean | null; }
export interface AccessModule {
  module: string; title: string; section: string;
  children: { module: string; title: string; view?: AccessCell }[];
  actions: { key: string; label: string; fromRole?: boolean; override?: boolean | null }[];
  view?: AccessCell;
}
export interface UserAccess {
  user: { id: number; name: string; email: string; role: string; avatarUrl: string | null };
  modules: AccessModule[];
  overrideCount: number;
}

export interface AccessHistoryItem {
  id: number; at: string; kind: 'person' | 'role'; target: string;
  menu: string; what: string; from: boolean | null; to: boolean | null;
  by: { name: string; avatarUrl: string | null };
}

export interface UserWithAccess {
  userId: number; name: string; email: string; role: string; isActive: boolean;
  avatarUrl: string | null; department: string | null;
  allowed: string[]; denied: string[];
  lastChangedAt: string; lastChangedBy: string | null;
}
