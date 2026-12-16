/**
 * Where a tapped notification opens in the app (push taps and the in-app
 * Notifications list both use this; 11 Dec 2026).
 *
 * The server sends the web route it would open (`linkUrl`, e.g.
 * "/projects/12?task=40"). Projects and leads open the exact item; every other
 * link uses the same web-route table as the menu, so a page that is in the menu
 * is reachable from a notification too. Anything else opens Notifications.
 */
import { Linking } from 'react-native';
import { ROUTE_TO_NAV } from '../components/AppDrawer';
import { API_URL } from '../api/apiClient';

/** Opens a route: an app screen, or the website page when the app has none. */
export function openAppRoute(nav: any, route: AppRoute, navigateTo: (n: any, s: string, p?: any) => void) {
  if (route.screen === WEB_SCREEN) {
    Linking.openURL(API_URL.replace(/\/api\/?$/, '') + String(route.params?.path || '')).catch(() => {});
    return;
  }
  navigateTo(nav, route.screen, route.params);
}

/** Not a screen: open `params.path` on the website instead. */
export const WEB_SCREEN = '__web';

export interface AppRoute { screen: string; params?: Record<string, unknown> }

export function routeForLink(linkUrl?: string | null): AppRoute {
  const link = String(linkUrl ?? '').trim();
  const [rawPath, query = ''] = link.split('?');
  const path = '/' + rawPath.split('/').filter(Boolean).join('/');
  const q = new URLSearchParams(query);
  const seg = path.split('/').filter(Boolean);

  // /projects/:id(?task=…) → that project, with the task open
  if (seg[0] === 'projects') {
    const id = Number(seg[1]);
    if (Number.isInteger(id) && id > 0) {
      // ?task=<id> or ?issue=<key, e.g. CES/0926/06-242>
      const task = Number(q.get('task'));
      const key = q.get('issue') || undefined;
      // ?tab=discussions&id=<thread> → the Discussions tab (11 Dec 2026)
      const tab = q.get('tab') || undefined;
      return { screen: 'ProjectDetail', params: { projectId: id, ...(task > 0 ? { taskId: task } : {}), ...(key ? { taskKey: key } : {}), ...(tab ? { initialTab: tab } : {}) } };
    }
    return q.get('tab') === 'my-tasks' ? { screen: 'MyTasks' } : { screen: 'Projects' };
  }
  // /crm/leads/:id → CRM with that lead open
  if (seg[0] === 'crm' && seg[1] === 'leads' && Number(seg[2]) > 0) {
    return { screen: 'CRM', params: { leadId: Number(seg[2]) } };
  }
  if (seg[0] === 'field-visits' && Number(seg[2]) > 0) {
    return { screen: 'FieldVisitDetail', params: { id: Number(seg[2]) } };
  }
  // Document Vault (16 Dec 2026): /vault/doc/:id → that document; /vault/folder/:id → that folder
  if (seg[0] === 'vault') {
    if (seg[1] === 'doc' && Number(seg[2]) > 0) return { screen: 'VaultViewer', params: { id: Number(seg[2]) } };
    if (seg[1] === 'folder' && Number(seg[2]) > 0) return { screen: 'Vault', params: { folderId: Number(seg[2]) } };
    if (seg[1] === 'manage' || seg[1] === 'audit') return { screen: WEB_SCREEN, params: { path: link } };
    return { screen: 'Vault' };
  }
  if (path === '/attendance/my') return { screen: 'Attendance' };
  if (path === '/employees/my-profile') return { screen: 'Profile' };

  // The menu's table: exact route, else the longest route this link starts with.
  if (ROUTE_TO_NAV[path]) return ROUTE_TO_NAV[path];
  const prefix = Object.keys(ROUTE_TO_NAV)
    .filter((r) => r !== '/' && path.startsWith(r.endsWith('/') ? r : r + '/'))
    .sort((a, b) => b.length - a.length)[0];
  if (prefix) return ROUTE_TO_NAV[prefix];
  if (link.includes('leave')) return { screen: 'Leaves', params: { initialTab: 'leaves' } };

  // No app page (DPDP settings, Quotations…): open the same page on the website,
  // as the menu does for web-only pages, so a tap never does nothing.
  if (path !== '/' && link.startsWith('/')) return { screen: WEB_SCREEN, params: { path: link } };

  return { screen: 'Notifications' };
}
