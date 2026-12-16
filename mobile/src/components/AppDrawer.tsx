import React, { useEffect, useState } from 'react';
import {
  LayoutAnimation,
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
  Modal,
  ScrollView,
  Image,
  ActivityIndicator,
  Dimensions,
  Linking,
} from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { useNavigation } from '@react-navigation/native';
import {
  Users,
  Briefcase,
  Clock,
  Calendar,
  DollarSign,
  FileText,
  MapPin,
  Bell,
  Settings,
  LogOut,
  ChevronRight,
  ChevronDown,
  X,
  Target,
  Building,
  Filter,
  ShoppingCart,
  Trophy,
  UserCircle,
  Monitor,
  Package,
  Ticket,
  Bug,
  ShieldCheck,
  Rocket,
  LayoutDashboard,
  Award,
  Sparkles,
  CalendarClock,
  Megaphone,
  FolderLock,
  CheckSquare,
  CalendarDays,
  FolderKanban,
  UserCheck,
  UserPlus,
  LifeBuoy,
} from 'lucide-react-native';
import { API_URL, apiClient } from '../api/apiClient';
import { useAuthStore } from '../store/authStore';
import { useMenuStore, MenuItem } from '../store/menuStore';
import { useDashboardStore } from '../store/dashboardStore';
import { navigateTo } from '../navigation/navigationUtils';
import FeedbackModal from './FeedbackModal';
import { openWhatsNew } from './WhatsNew';
import { APP_VERSION } from '../appVersion';

import { FONT_HEAD, FONT_TEXT, FONT_TEXT_MEDIUM, FONT_TEXT_SEMIBOLD } from '../theme/fonts';
const PANEL_WIDTH = Math.min(300, Dimensions.get('window').width * 0.78);

// The Angular web app is served from the same host as the API, one path
// segment up (https://host/api -> https://host).
const WEB_URL = API_URL.replace(/\/api\/?$/, '');

const B64_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
function base64Encode(input: string): string {
  let output = '';
  let i = 0;
  while (i < input.length) {
    const c1 = input.charCodeAt(i++);
    const c2 = i < input.length ? input.charCodeAt(i++) : NaN;
    const c3 = i < input.length ? input.charCodeAt(i++) : NaN;
    const e1 = c1 >> 2;
    const e2 = ((c1 & 3) << 4) | (isNaN(c2) ? 0 : c2 >> 4);
    const e3 = isNaN(c2) ? 64 : (((c2 & 15) << 2) | (isNaN(c3) ? 0 : c3 >> 6));
    const e4 = isNaN(c3) ? 64 : (c3 & 63);
    output += B64_CHARS[e1] + B64_CHARS[e2] + (e3 === 64 ? '=' : B64_CHARS[e3]) + (e4 === 64 ? '=' : B64_CHARS[e4]);
  }
  return output;
}

// Map normalized icon strings to Lucide components
const ICON_MAP: Record<string, React.ComponentType<any>> = {
  'layout-dashboard': LayoutDashboard,
  'users': Users,
  'user-check': UserCheck,
  'user-plus': UserPlus,
  'briefcase': Briefcase,
  'kanban': FolderKanban,
  'folder-kanban': FolderKanban,
  'calendar-clock': CalendarClock,
  'megaphone': Megaphone,
  'folder-lock': FolderLock,
  'check-square': CheckSquare,
  'calendar-days': CalendarDays,
  'clock': Clock,
  'calendar': Calendar,
  'banknote': DollarSign,
  'dollar-sign': DollarSign,
  'laptop': Monitor,
  'monitor': Monitor,
  'settings': Settings,
  'trophy': Trophy,
  'award': Award,
  'sparkles': Sparkles,
  'building': Building,
  'target': Target,
  'door-open': LogOut,
  'funnel': Filter,
  'filter': Filter,
  'shopping-cart': ShoppingCart,
  'map-pin': MapPin,
  'bell': Bell,
  'user': UserCircle,
  'file-text': FileText,
  'package': Package,
  'ticket': Ticket,
  'bug': Bug,
  'shield-check': ShieldCheck,
  'rocket': Rocket,
  'life-buoy': LifeBuoy,
};

function normalizeIconKey(rawName?: string): string {
  if (!rawName) return '';
  return rawName
    .replace(/^lucide[-_]?/i, '')
    .replace(/([a-z0-9])([A-Z])/g, '$1-$2')
    .toLowerCase();
}

function getIcon(iconName?: string, itemId?: string, route?: string): React.ComponentType<any> {
  const norm = normalizeIconKey(iconName);
  if (norm && ICON_MAP[norm]) return ICON_MAP[norm];

  // Contextual fallback based on item ID and route
  const key = (itemId || route?.replace(/^\//, '') || '').toLowerCase();
  if (key === 'overview' || key === 'dashboard' || key === 'home') return LayoutDashboard;
  if (key === 'employees') return Users;
  if (key === 'recruitment') return UserCheck;
  if (key === 'projects') return FolderKanban;
  if (key === 'attendance' || key.startsWith('attendance')) return CalendarClock;
  if (key === 'leaves') return CalendarDays;
  if (key === 'appreciation') return Award;
  if (key === 'field-visits') return MapPin;
  if (key === 'tickets' || key === 'crm/tickets') return Ticket;
  if (key === 'notifications') return Bell;
  if (key === 'performance') return Target;
  if (key === 'payslips' || key.includes('payroll')) return FileText;
  if (key.includes('asset') || key.includes('hardware')) return Package;

  return Briefcase;
}


// Executive Soft-Card category tints (Slack / Notion inspired)
interface ItemTheme {
  iconBg: string;
  iconColor: string;
}

const CATEGORY_THEMES: Record<string, ItemTheme> = {
  // Dashboard / Overview
  overview: { iconBg: '#eff6ff', iconColor: '#1373e5' },
  dashboard: { iconBg: '#eff6ff', iconColor: '#1373e5' },
  home: { iconBg: '#eff6ff', iconColor: '#1373e5' },
  // People & Talent
  employees: { iconBg: '#EEF2FF', iconColor: '#4F46E5' },
  recruitment: { iconBg: '#F5F3FF', iconColor: '#7C3AED' },
  // Projects & Tasks
  projects: { iconBg: '#f3efff', iconColor: '#6b3fd6' },
  // Attendance & Time
  attendance: { iconBg: '#ECFDF5', iconColor: '#059669' },
  'attendance/timesheets': { iconBg: '#ECFDF5', iconColor: '#059669' },
  'attendance/leaves': { iconBg: '#ECFDF5', iconColor: '#059669' },
  leaves: { iconBg: '#ECFDF5', iconColor: '#059669' },
  // Appreciation & Culture
  appreciation: { iconBg: '#f8f8f8', iconColor: '#7e7f80' },
  // Field Operations
  'field-visits': { iconBg: '#F0F9FF', iconColor: '#0284C7' },
  // Support & Issues
  tickets: { iconBg: '#FAF5FF', iconColor: '#9333EA' },
  // Notifications
  notifications: { iconBg: '#EFF6FF', iconColor: '#2563EB' },
  // Finance & HR
  payslips: { iconBg: '#F0FDF4', iconColor: '#16A34A' },
  payroll: { iconBg: '#F0FDF4', iconColor: '#16A34A' },
  'payroll/payslips': { iconBg: '#F0FDF4', iconColor: '#16A34A' },
  'payroll/expenses': { iconBg: '#F0FDF4', iconColor: '#16A34A' },
  expenses: { iconBg: '#F0FDF4', iconColor: '#16A34A' },
  'assets/requests': { iconBg: '#eff6ff', iconColor: '#1373e5' },
  'hardware-requests': { iconBg: '#eff6ff', iconColor: '#1373e5' },
  assets: { iconBg: '#eff6ff', iconColor: '#1373e5' },
  // Muted & Default
  performance: { iconBg: '#F1F5F9', iconColor: '#64748B' },
  offboarding: { iconBg: '#F1F5F9', iconColor: '#64748B' },
  settings: { iconBg: '#F8FAFC', iconColor: '#475569' },
  default: { iconBg: '#F8FAFC', iconColor: '#64748B' },
};

function getItemTheme(item: { id?: string; route?: string }): ItemTheme {
  const key = (item.id || item.route?.replace(/^\//, '') || '').toLowerCase();
  if (CATEGORY_THEMES[key]) return CATEGORY_THEMES[key];
  if (item.route) {
    const rKey = item.route.replace(/^\//, '').toLowerCase();
    if (CATEGORY_THEMES[rKey]) return CATEGORY_THEMES[rKey];
  }
  return CATEGORY_THEMES.default;
}

// Map API route → { screen, params? } for screens that exist in mobile
export const ROUTE_TO_NAV: Record<string, { screen: string; params?: any }> = {
  '/dashboard': { screen: 'Home' },
  '/projects': { screen: 'Projects' },
  '/resource-estimate': { screen: 'ResourceEstimate' },
  '/attendance/timesheets': { screen: 'Attendance', params: { initialTab: 'timesheets' } },
  '/attendance/leaves': { screen: 'Leaves', params: { initialTab: 'leaves' } },
  '/crm/leads': { screen: 'CRM' },
  '/crm/lead-contacts': { screen: 'CRM', params: { tab: 'contacts' } },
  '/crm/lead-forms': { screen: 'CRM', params: { tab: 'forms' } },
  '/crm': { screen: 'CRM' },
  '/notifications': { screen: 'Notifications' },
  '/payroll/processing': { screen: 'SalaryProcessing' },
  '/payroll/payslips': { screen: 'Payslips', params: { group: 'payroll' } },
  '/payroll': { screen: 'Payslips', params: { group: 'payroll' } },
  '/crm/tickets': { screen: 'Tickets' },
  '/assets/requests': { screen: 'Assets', params: { initialTab: 'requests' } },
  '/assets/hardware-requests': { screen: 'HardwareRequests' },
  '/field-visits': { screen: 'FieldVisit' },
  // The server grants every role '/field-visits/my' (see menus.service.ts),
  // so this is the route that actually arrives for most people.
  '/field-visits/my': { screen: 'FieldVisit' },
  '/employees/me/profile': { screen: 'Profile' },
  '/employees/directory': { screen: 'EmployeeDirectory' },
  '/employees/org-chart': { screen: 'OrgChart' },
  '/employees/onboarding': { screen: 'OnboardingTracker' },
  '/employees/profile-completion': { screen: 'ProfileCompletion' },
  '/account-controls': { screen: 'AccountControls' },
  '/employees/documents': { screen: 'EmployeeDocuments' },
  '/appreciation': { screen: 'Appreciation' },
  '/attendance/shift-roster': { screen: 'ShiftRoster' },
  '/attendance/shifts': { screen: 'ShiftRoster' },
  '/attendance/shift-summary': { screen: 'ShiftAttendance' },
  '/attendance/leave-quota': { screen: 'LeaveQuota' },
  '/assets': { screen: 'Assets' },
  '/recruitment': { screen: 'JobPostings' },
  '/recruitment/jobs': { screen: 'JobPostings' },
  '/recruitment/candidates': { screen: 'Candidates' },
  '/recruitment/interviews': { screen: 'Interviews' },
  '/recruitment/offer-letters': { screen: 'OfferLetters' },
  '/recruitment/reports': { screen: 'HiringReports' },
  '/offboarding': { screen: 'Offboarding' },
  '/clients': { screen: 'Clients' },
  '/assets/inventory': { screen: 'Assets', params: { initialTab: 'inventory' } },
  '/assets/assignments': { screen: 'Assets', params: { initialTab: 'assignments' } },
  '/employees': { screen: 'EmployeeDirectory' },
  '/settings/security': { screen: 'Security' },
  '/attendance/holidays': { screen: 'Attendance', params: { initialTab: 'holidays' } },
  '/payroll/expenses': { screen: 'Attendance', params: { initialTab: 'expenses', group: 'payroll' } },
  // Web routes whose mobile screen already exists. Without these the server's
  // menu rows were dropped as "web only", hiding Field Visits from everyone.
  '/field-visits/requests': { screen: 'FieldVisit' },
  '/tasks': { screen: 'MyTasks' },
  '/timesheets': { screen: 'WeeklyTimesheet' },
  '/delivery-report': { screen: 'DeliveryReport' },
  '/performance': { screen: 'Performance' },
  '/notices': { screen: 'Notices' },
  '/vault': { screen: 'Vault' },
  '/work-report': { screen: 'WorkReport' },
  '/wfh-report': { screen: 'WfhReport' },
  '/attendance/approvals': { screen: 'Approvals' },
  '/m/my-tasks': { screen: 'MyTasks' },
  '/m/weekly-timesheet': { screen: 'WeeklyTimesheet' },
  '/m/my-shift': { screen: 'MyShift' },
  '/m/notices': { screen: 'Notices' },
  '/m/approvals': { screen: 'Approvals' },
  '/m/team-leave': { screen: 'TeamLeave' },
  '/m/team-attendance': { screen: 'TeamAttendance' },
  // Web routes the server's sidebar sends that already have a mobile screen;
  // unmapped ones opened the website instead (2 Nov 2026).
  '/approvals': { screen: 'Approvals' },
  '/task-requests': { screen: 'ApprovalRequests' },
  '/attendance/clock-out-approvals': { screen: 'Approvals', params: { tab: 'CLOCKOUT', from: 'attendance' } },
  '/attendance': { screen: 'Attendance' },
  '/attendance/all': { screen: 'TeamAttendance' },
  '/attendance/timeline': { screen: 'TeamAttendance' },
  '/attendance/balances': { screen: 'Leaves', params: { initialTab: 'leaves' } },
  '/field-visits/live': { screen: 'LiveJourneys' },
  '/website-chat': { screen: 'WebsiteChat' },
  '/website-chat/inbox': { screen: 'WebsiteChat' },
  '/crm/chat-inbox': { screen: 'WebsiteChat' },
  '/sales/orders': { screen: 'SalesOrders' },
  '/sales/quotations': { screen: 'Quotations' },
  '/settings/privacy-consents': { screen: 'PrivacyAdmin', params: { initialTab: 'consents' } },
  '/settings/data-retention': { screen: 'PrivacyAdmin', params: { initialTab: 'erasure' } },
  '/settings/data-breaches': { screen: 'PrivacyAdmin', params: { initialTab: 'breaches' } },
  '/employees/me/profile/': { screen: 'Profile' },
};

// Client-side group bucketing for visual grouping
const ITEM_TO_GROUP: Record<string, string> = {
  dashboard: 'WORKSPACE',
  overview: 'WORKSPACE',
  employees: 'WORKSPACE',
  projects: 'WORKSPACE',
  'attendance': 'WORKSPACE',
  'attendance/timesheets': 'WORKSPACE',
  'attendance/leaves': 'WORKSPACE',
  recruitment: 'WORKSPACE',
  performance: 'WORKSPACE',
  payroll: 'FINANCE',
  'payroll/payslips': 'FINANCE',
  'payroll/expenses': 'FINANCE',
  payslips: 'FINANCE',
  assets: 'FINANCE',
  notifications: 'WORKSPACE',
  clients: 'OPERATIONS',
  crm: 'OPERATIONS',
  'crm/leads': 'OPERATIONS',
  'crm/lead-contacts': 'OPERATIONS',
  sales: 'OPERATIONS',
  offboarding: 'OPERATIONS',
  settings: 'SYSTEM',
  // Children that can stand in for their one-entry group (see groupItems).
  'settings/security': 'SYSTEM',
  'assets/requests': 'FINANCE',
};

const GROUP_ORDER = ['WORKSPACE', 'MY TEAM', 'FINANCE', 'OPERATIONS', 'SYSTEM'];

// Items that are fully implemented and always shown
const ALWAYS_ON_ITEMS: { group: string; id: string; title: string; icon: string; route: string }[] = [
  { group: 'MY TEAM', id: 'm-approvals', title: 'Approvals', icon: 'user-check', route: '/m/approvals' },
  { group: 'MY TEAM', id: 'm-approval-requests', title: 'Approval Requests', icon: 'check-square', route: '/task-requests' },
  { group: 'MY TEAM', id: 'm-team-attendance', title: 'Team Attendance', icon: 'calendar-days', route: '/m/team-attendance' },
];

function resolveNav(item: MenuItem): { screen: string; params?: any } | null {
  if (item.route && ROUTE_TO_NAV[item.route]) {
    return ROUTE_TO_NAV[item.route];
  }
  if (item.subItems?.length) {
    for (const sub of item.subItems) {
      if (sub.route && ROUTE_TO_NAV[sub.route]) {
        return ROUTE_TO_NAV[sub.route];
      }
    }
  }
  return null;
}

/**
 * The web sidebar as the server sends it for this login. Pages with a mobile
 * screen open in the app; the rest open the same page on the web. Only rows
 * with nowhere to go (no route, no children) are dropped.
 */
// Web-only pages (desk or setup work) are left out of the app menu (10 Dec 2026).
// Salary Processing lives in the app since 10 Dec 2026 (Super Admin only; the server's menu and the screen both check).
const WEB_ONLY_ROUTES = new Set(['/payroll/structure', '/payroll/pay-profiles']);

// Salary Processing: Super Admin only, whatever the menu says.
const hidden = (r?: string) => WEB_ONLY_ROUTES.has(r || '')
  || (r === '/payroll/processing' && !['SUPERADMIN', 'SUPER_ADMIN'].includes(String(useAuthStore.getState().user?.role || '').toUpperCase()));

function filterFunctionalItems(items: MenuItem[]): MenuItem[] {
  const result: MenuItem[] = [];
  for (const item of items) {
    if (hidden(item.route)) continue;
    const subItems = (item.subItems ?? []).filter(sub => !!sub.route && !hidden(sub.route));
    if (subItems.length) result.push({ ...item, subItems });
    else if (item.route) result.push({ ...item, subItems: undefined });
  }
  return result;
}

/** Same as the web's applySavedOrder: this person's own order from the web sidebar. */
function applySavedOrder<T>(list: T[], saved: string[] | undefined, id: (x: T) => string): T[] {
  if (!saved?.length) return list;
  const rank = new Map(saved.map((v, i) => [v, i]));
  const known = list.filter(x => rank.has(id(x))).sort((a, b) => rank.get(id(a))! - rank.get(id(b))!);
  let k = 0;
  return list.map(x => (rank.has(id(x)) ? known[k++] : x));
}

const LEAVE_MENU_ROUTES = new Set(['/attendance/leaves', '/attendance/approvals', '/attendance/balances']);

/**
 * The menu in the web sidebar's order (7 Dec 2026): the server's modules in the
 * person's saved order, each with the same pages as on the web, leave pages
 * folded into one "Leaves", Settings last. Mobile-only team pages go last.
 */
export function webOrderItems(rawItems: MenuItem[], order: any, showTeam: boolean): { group: string; items: MenuItem[] }[] {
  let mods = filterFunctionalItems(rawItems).map(item => {
    let subs = item.subItems;
    if (subs?.length) {
      const at = subs.findIndex(x => LEAVE_MENU_ROUTES.has(x.route || ''));
      if (at >= 0) {
        subs = subs.filter(x => !LEAVE_MENU_ROUTES.has(x.route || ''));
        subs.splice(at, 0, { id: 'attendance/leaves', title: 'Leaves', route: '/attendance/leaves' });
      }
      subs = applySavedOrder(subs, order?.subs?.[item.id], x => x.id);
    }
    // As on the web (16 Dec 2026): Work report under Delivery for the Super Admin,
    // WFH report under Attendance for HR and admins.
    const role = String(useAuthStore.getState().user?.role || '').toUpperCase();
    const isSuper = ['SUPERADMIN', 'SUPER_ADMIN'].includes(role);
    const isHr = isSuper || ['ADMIN', 'HR', 'HR_ADMIN', 'HR_MANAGER'].includes(role);
    if (subs?.length && isSuper && subs.some(x => x.route === '/projects') && !subs.some(x => x.route === '/work-report')) {
      subs = [...subs, { id: 'work-report', title: 'Work report', route: '/work-report' }];
    }
    if (subs?.length && isHr && subs.some(x => (x.route || '').startsWith('/attendance')) && !subs.some(x => x.route === '/wfh-report')) {
      subs = [...subs, { id: 'wfh-report', title: 'WFH report', route: '/wfh-report' }];
    }
    return { ...item, subItems: subs };
  });
  const isSettings = (m: MenuItem) => m.icon === 'settings' || m.title?.toLowerCase() === 'settings';
  const settings = mods.find(isSettings);
  mods = applySavedOrder(mods.filter(m => m !== settings), order?.modules, m => m.id);
  const routes = new Set(mods.flatMap(i => [i.route, ...(i.subItems ?? []).map(x => x.route)]).filter(Boolean));
  const extra = showTeam ? ALWAYS_ON_ITEMS.filter(i => !routes.has(i.route)) : [];
  const groups: { group: string; items: MenuItem[] }[] = [{ group: '', items: mods }];
  if (extra.length) groups.push({ group: 'ON MOBILE', items: extra.map(({ group: _g, ...i }) => i) });
  if (settings) groups.push({ group: '', items: [settings] });
  return groups.filter(g => g.items.length);
}

interface AppDrawerProps {
  visible: boolean;
  onClose: () => void;
  activeScreen?: string;
}

export default function AppDrawer({ visible, onClose, activeScreen = 'Home' }: AppDrawerProps) {
  const navigation = useNavigation<any>();
  const insets = useSafeAreaInsets();
  const { user, company, logout } = useAuthStore();
  const { sections, isLoading, fetchMenus } = useMenuStore();
  const { profile, projects, leaveBalances, unreadCount } = useDashboardStore();

  const [expandedIds, setExpandedIds] = useState<Set<string>>(new Set());
  const [comingSoon, setComingSoon] = useState(false);
  const [logoutConfirm, setLogoutConfirm] = useState(false);

  useEffect(() => {
    if (visible && sections.length === 0) {
      fetchMenus();
    }
  }, [visible, sections.length, fetchMenus]);

  // Document Vault (16 Dec 2026): unopened new or updated documents, shown as the menu badge.
  const [vaultNew, setVaultNew] = useState(0);
  useEffect(() => {
    if (!visible) return;
    apiClient.get('/vault/whats-new').then((r) => setVaultNew(r.data?.unopened || 0)).catch(() => {});
  }, [visible]);

  const activeProjectsCount = projects.filter((p: any) => p.status !== 'ARCHIVED').length;
  const totalLeaveRemaining = leaveBalances.reduce((s: number, lb: any) => s + lb.allocated - lb.used, 0);

  function getBadge(item: MenuItem): number {
    const id = item.id || '';
    if (id === 'projects' || item.route === '/projects') return activeProjectsCount;
    if (id === 'attendance/leaves' || item.route === '/attendance/leaves') return totalLeaveRemaining;
    if (item.title?.toLowerCase().includes('notification')) return unreadCount;
    if (item.route === '/vault') return vaultNew;
    return 0;
  }

  function handleItemPress(item: MenuItem) {
    if (item.subItems?.length) {
      LayoutAnimation.configureNext(LayoutAnimation.create(180, 'easeInEaseOut', 'opacity'));
      // One menu open at a time, like the web sidebar.
      setExpandedIds(prev => (prev.has(item.id) ? new Set() : new Set([item.id])));
      return;
    }
    // A one-entry group shown as its entry can be the careers link.
    if (item.external || item.route === '/careers') { handleSubItemPress(item); return; }
    openRoute(item);
  }

  /** In the app when it has the screen, otherwise the same page on the web. */
  function openRoute(item: MenuItem) {
    const nav = item.route ? ROUTE_TO_NAV[item.route] : null;
    onClose();
    if (nav) { navigateTo(navigation, nav.screen, nav.params); return; }
    if (item.route) { Linking.openURL(`${WEB_URL}${item.route}`).catch(() => setComingSoon(true)); return; }
    setComingSoon(true);
  }

  function handleSubItemPress(sub: MenuItem) {
    if (sub.external || sub.route === '/careers') {
      let path = sub.route || '/careers';
      if (path === '/careers' && user?.companyId != null) {
        path = `/careers/${base64Encode(String(user.companyId))}`;
      }
      onClose();
      Linking.openURL(`${WEB_URL}${path}`).catch(() => setComingSoon(true));
      return;
    }

    openRoute(sub);
  }

  function handleLogout() {
    setLogoutConfirm(true);
  }

  function confirmLogout() {
    setLogoutConfirm(false);
    onClose();
    logout();
  }

  const getInitials = (firstName?: string, lastName?: string, email?: string) => {
    if (firstName && lastName) return `${firstName[0]}${lastName[0]}`.toUpperCase();
    return email ? email.substring(0, 2).toUpperCase() : 'MS';
  };

  // MY TEAM is for people with someone reporting to them, and for HR and
  // administrators, who act on everyone's requests.
  const [team, setTeam] = useState<{ hasTeam: boolean; leadsProjects: boolean } | null>(null);
  useEffect(() => {
    if (!visible) return;
    apiClient.get('/employees/me/team-summary')
      .then(({ data }) => setTeam({ hasTeam: !!data?.hasTeam, leadsProjects: !!data?.leadsProjects }))
      .catch(() => {});
  }, [visible]);
  const role = String(user?.role || '').toUpperCase();
  const isAdminRole = ['SUPERADMIN', 'SUPER_ADMIN', 'ADMIN', 'HR'].includes(role);
  const showTeam = isAdminRole || !!team?.hasTeam;
  const workspaceLabel = role === 'SUPERADMIN' || role === 'SUPER_ADMIN' || role === 'ADMIN' ? 'Admin Workspace'
    : role === 'HR' ? 'HR Workspace'
      : team?.hasTeam || team?.leadsProjects ? 'Manager Workspace'
        : 'Employee Workspace';

  const allItems: MenuItem[] = sections.flatMap(s => s.items);
  const [menuOrder, setMenuOrder] = useState<any>(null);
  useEffect(() => {
    if (!visible) return;
    apiClient.get('/v1/menus/order').then(r => setMenuOrder(r.data)).catch(() => {});
  }, [visible]);
  const grouped = webOrderItems(allItems, menuOrder, showTeam);
  // Open the menu that holds the current page when the drawer opens.
  useEffect(() => {
    if (!visible) return;
    const holder = grouped.flatMap(g => g.items)
      .find(m => m.subItems?.some(x => resolveNav(x)?.screen === activeScreen));
    setExpandedIds(holder ? new Set([holder.id]) : new Set());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, activeScreen, sections.length]);

  return (
    <>
      <Modal visible={visible} animationType="fade" transparent onRequestClose={onClose}>
        <View style={styles.overlay}>
          {/* Panel anchored on the left */}
          <View style={styles.panel}>
            <SafeAreaView edges={['top']} style={{ flex: 1 }}>
              {/* Header with workspace brand and close button */}
              <View style={styles.header}>
                <View style={styles.brandGroup}>
                  {company?.logoUrl ? (
                    <View style={styles.logoWrapper}>
                      <Image source={{ uri: company.logoUrl }} style={styles.companyLogo} />
                    </View>
                  ) : (
                    <View style={styles.logoBox}>
                      <Text style={styles.logoText}>
                        {company?.name ? company.name.charAt(0).toUpperCase() : 'N'}
                      </Text>
                    </View>
                  )}
                  <View style={{ flex: 1 }}>
                    <Text style={styles.brandTitle} numberOfLines={1}>
                      {company?.name || 'NEX'}
                    </Text>
                    <View style={styles.brandSubtitleRow}>
                      <View style={styles.workspaceDot} />
                      <Text style={styles.brandSubtitle}>{workspaceLabel}</Text>
                    </View>
                  </View>
                </View>
                <TouchableOpacity style={styles.closeBtn} onPress={onClose} activeOpacity={0.7}>
                  <X size={16} color="#475569" strokeWidth={2.5} />
                </TouchableOpacity>
              </View>

              {/* Menu items scroll list */}
              <ScrollView
                showsVerticalScrollIndicator={false}
                contentContainerStyle={styles.scrollContent}
              >
                {isLoading ? (
                  <View style={styles.loadingBox}>
                    <ActivityIndicator size="small" color="#1373e5" />
                    <Text style={styles.loadingText}>Loading menu…</Text>
                  </View>
                ) : allItems.length === 0 ? (
                  <StaticMenuFallback
                    activeScreen={activeScreen}
                    activeProjectsCount={activeProjectsCount}
                    totalLeaveRemaining={totalLeaveRemaining}
                    unreadCount={unreadCount}
                    onNavigate={(screen, params) => { onClose(); navigateTo(navigation, screen, params); }}
                  />
                ) : (
                  grouped.map(({ group, items: groupItemsList }, gi) => (
                    <View key={gi} style={styles.groupContainer}>
                      {!!group && <Text style={styles.groupLabel}>{group}</Text>}
                      {groupItemsList.map(item => {
                        const isActive = activeScreen === resolveNav(item)?.screen;
                        const badge = getBadge(item);
                        const Icon = getIcon(item.icon, item.id, item.route);
                        const theme = getItemTheme(item);
                        const isExpanded = expandedIds.has(item.id);
                        const hasSubItems = !!item.subItems?.length;

                        return (
                          <View key={item.id}>
                            <TouchableOpacity
                              style={[
                                styles.item,
                                isActive && styles.itemActive,
                                isExpanded && !isActive && styles.itemOpen,
                              ]}
                              activeOpacity={0.75}
                              onPress={() => handleItemPress(item)}
                            >
                              

                              <View style={styles.itemLeft}>
                                <View
                                  style={[
                                    styles.iconBox,
                                    (isActive || isExpanded) && styles.iconBoxActive,
                                  ]}
                                >
                                  <Icon
                                    size={16}
                                    color={isActive || isExpanded ? '#1373e5' : '#475569'}
                                    strokeWidth={2}
                                  />
                                </View>
                                <Text
                                  style={[
                                    styles.itemText,
                                    (isActive || isExpanded) && styles.itemTextActive,
                                  ]}
                                >
                                  {item.title}
                                </Text>
                              </View>

                              <View style={styles.itemRight}>
                                {badge > 0 && (
                                  <View style={styles.badge}>
                                    <Text style={styles.badgeText}>{badge}</Text>
                                  </View>
                                )}
                                {hasSubItems && (
                                  isExpanded
                                    ? <ChevronDown size={15} color="#1373e5" strokeWidth={2.2} />
                                    : <ChevronRight size={15} color={isActive ? '#1373e5' : '#94A3B8'} strokeWidth={2.2} />
                                )}
                              </View>
                            </TouchableOpacity>

                            {/* Sub-items tree view */}
                            {hasSubItems && isExpanded && (
                              <View style={styles.subItemsTree}>
                                {item.subItems!.map(sub => {
                                  const subActive = activeScreen === resolveNav(sub)?.screen;

                                  return (
                                    <TouchableOpacity
                                      key={sub.id}
                                      style={[styles.subItem, subActive && styles.subItemActive]}
                                      activeOpacity={0.7}
                                      onPress={() => handleSubItemPress(sub)}
                                    >
                                      <View style={styles.subItemLeft}>
                                        <Text
                                          style={[styles.subItemText, subActive && styles.subItemTextActive]}
                                          numberOfLines={1}
                                        >
                                          {sub.title.replace(' ↗', '')}
                                        </Text>
                                      </View>
                                    </TouchableOpacity>
                                  );
                                })}
                              </View>
                            )}
                          </View>
                        );
                      })}
                    </View>
                  ))
                )}
              </ScrollView>

              <TouchableOpacity style={styles.whatsNewRow} onPress={() => { onClose(); setTimeout(openWhatsNew, 300); }} activeOpacity={0.7}>
                <Text style={styles.whatsNewText}>What's new in MIRA</Text>
                <Text style={styles.whatsNewVer}>v{APP_VERSION}</Text>
              </TouchableOpacity>

              {/* Elevated Footer User Profile Dock */}
              <View style={[styles.footerWrapper, { paddingBottom: Math.max(insets.bottom, 12) }]}>
                <View style={styles.footerCard}>
                  <TouchableOpacity
                    style={styles.profileClickArea}
                    activeOpacity={0.7}
                    onPress={() => { onClose(); navigateTo(navigation, 'Profile'); }}
                  >
                    <View style={styles.avatarContainer}>
                      {profile?.avatarUrl ? (
                        <Image source={{ uri: profile.avatarUrl }} style={styles.footerAvatar} />
                      ) : (
                        <View style={styles.footerAvatarPlaceholder}>
                          <Text style={styles.footerAvatarText}>
                            {getInitials(profile?.firstName, profile?.lastName, user?.email)}
                          </Text>
                        </View>
                      )}
                      <View style={styles.onlineDot} />
                    </View>

                    <View style={styles.footerInfo}>
                      <Text style={styles.footerName} numberOfLines={1}>
                        {profile ? `${profile.firstName} ${profile.lastName}` : (user?.email?.split('@')[0] || 'Employee')}
                      </Text>
                      <View style={styles.roleBadge}>
                        <Text style={styles.roleBadgeText} numberOfLines={1}>
                          {(profile as any)?.designation?.name || (profile as any)?.jobTitle || user?.role || 'Employee'}
                        </Text>
                      </View>
                    </View>
                  </TouchableOpacity>

                  {/* Quick Logout Button */}
                  <TouchableOpacity
                    style={styles.logoutBtn}
                    activeOpacity={0.7}
                    hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                    onPress={handleLogout}
                  >
                    <LogOut size={16} color="#1373e5" strokeWidth={2.2} />
                  </TouchableOpacity>
                </View>
              </View>

              {/* Modals rendered inside panel */}
              <FeedbackModal
                visible={comingSoon}
                type="warning"
                title="Coming Soon"
                message="This module is under development and will be available in a future update."
                onClose={() => setComingSoon(false)}
              />
              <FeedbackModal
                visible={logoutConfirm}
                type="warning"
                title="Logout"
                message="Are you sure you want to log out?"
                showCancel
                confirmText="Logout"
                onClose={() => setLogoutConfirm(false)}
                onConfirm={confirmLogout}
              />
            </SafeAreaView>
          </View>

          {/* Backdrop on the right side */}
          <TouchableOpacity style={styles.backdrop} activeOpacity={1} onPress={onClose} />
        </View>
      </Modal>
    </>
  );
}

type StaticItem = { id: string; title: string; icon: string; screen: string; badge?: number; params?: any };

function StaticMenuFallback({
  activeScreen,
  activeProjectsCount,
  totalLeaveRemaining,
  unreadCount,
  onNavigate,
}: {
  activeScreen: string;
  activeProjectsCount: number;
  totalLeaveRemaining: number;
  unreadCount: number;
  onNavigate: (screen: string, params?: any) => void;
}) {
  const staticGroups: { group: string; items: StaticItem[] }[] = [
    {
      group: 'WORKSPACE',
      items: [
        { id: 'home', title: 'Home', icon: 'layout-dashboard', screen: 'Home' },
        { id: 'projects', title: 'Projects', icon: 'folder-kanban', screen: 'Projects', badge: activeProjectsCount },
        { id: 'attendance', title: 'Attendance', icon: 'calendar-clock', screen: 'Attendance', params: { initialTab: 'timesheets' } },
        { id: 'leaves', title: 'Leave', icon: 'calendar-days', screen: 'Leaves', params: { initialTab: 'leaves' }, badge: totalLeaveRemaining },
        { id: 'notifications', title: 'Notifications', icon: 'bell', screen: 'Notifications', badge: unreadCount },
        { id: 'my-tasks', title: 'Tasks', icon: 'check-square', screen: 'MyTasks' },
        { id: 'weekly-timesheet', title: 'Timesheet', icon: 'timer', screen: 'WeeklyTimesheet' },
        { id: 'approvals', title: 'Approvals', icon: 'user-check', screen: 'Approvals' },
        { id: 'approval-requests', title: 'Approval Requests', icon: 'check-square', screen: 'ApprovalRequests' },
        { id: 'team-attendance', title: 'Team Attendance', icon: 'calendar-days', screen: 'TeamAttendance' },
        { id: 'my-shift', title: 'My Shift', icon: 'clock', screen: 'MyShift' },
        { id: 'team-leave', title: 'Team Leave', icon: 'users', screen: 'TeamLeave' },
        { id: 'notices', title: 'Notice Board', icon: 'megaphone', screen: 'Notices' },
        { id: 'vault', title: 'Document Vault', icon: 'folder-lock', screen: 'Vault' },
      ],
    },
    {
      group: 'FINANCE',
      items: [
        { id: 'payslips', title: 'Payslips', icon: 'file-text', screen: 'Payslips' },
        { id: 'assets', title: 'Hardware Requests', icon: 'package', screen: 'HardwareRequests' },
        { id: 'tickets', title: 'Helpdesk & Tickets', icon: 'ticket', screen: 'Tickets' },
      ],
    },
  ];

  return (
    <>
      {staticGroups.map(({ group, items }) => (
        <View key={group} style={styles.groupContainer}>
          <Text style={styles.groupLabel}>{group}</Text>
          {items.map(item => {
            const isActive = activeScreen === item.screen;
            const Icon = getIcon(item.icon, item.id);
            const theme = getItemTheme({ id: item.id });

            return (
              <TouchableOpacity
                key={item.id}
                style={[
                  styles.item,
                  isActive && styles.itemActive,
                ]}
                activeOpacity={0.75}
                onPress={() => onNavigate(item.screen, item.params)}
              >
                {isActive && <View style={styles.activeBar} />}

                <View style={styles.itemLeft}>
                  <View
                    style={[
                      styles.iconBox,
                      { backgroundColor: theme.iconBg },
                      isActive && styles.iconBoxActive,
                    ]}
                  >
                    <Icon
                      size={18}
                      color={isActive ? '#1373e5' : theme.iconColor}
                      strokeWidth={isActive ? 2.2 : 2}
                    />
                  </View>
                  <Text
                    style={[
                      styles.itemText,
                      isActive && styles.itemTextActive,
                    ]}
                  >
                    {item.title}
                  </Text>
                </View>

                <View style={styles.itemRight}>
                  {(item.badge ?? 0) > 0 && (
                    <View style={styles.badge}>
                      <Text style={styles.badgeText}>{item.badge}</Text>
                    </View>
                  )}
                  <ChevronRight
                    size={16}
                    color={isActive ? '#1373e5' : '#CBD5E1'}
                    strokeWidth={2}
                  />
                </View>
              </TouchableOpacity>
            );
          })}
        </View>
      ))}
    </>
  );
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    flexDirection: 'row',
    backgroundColor: 'rgba(15, 23, 42, 0.45)',
  },
  panel: {
    width: PANEL_WIDTH,
    backgroundColor: '#FFFFFF',
    borderTopRightRadius: 24,
    borderBottomRightRadius: 24,
    shadowColor: '#0F172A',
    shadowOffset: { width: 6, height: 0 },
    shadowOpacity: 0.12,
    shadowRadius: 24,
    elevation: 16,
    overflow: 'hidden',
  },
  backdrop: {
    flex: 1,
  },
  scrollContent: {
    paddingTop: 4,
    paddingBottom: 16,
  },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 16, paddingTop: 12, paddingBottom: 12, borderBottomWidth: 1, borderBottomColor: '#F1F5F9' },
  brandGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    flex: 1,
    marginRight: 8,
  },
  logoWrapper: {
    width: 38,
    height: 38,
    borderRadius: 11,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    justifyContent: 'center',
    alignItems: 'center',
    overflow: 'hidden',
  },
  companyLogo: {
    width: '100%',
    height: '100%',
    resizeMode: 'contain',
  },
  logoBox: {
    width: 38,
    height: 38,
    borderRadius: 11,
    backgroundColor: '#1373e5',
    justifyContent: 'center',
    alignItems: 'center',
    shadowColor: '#1373e5',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.25,
    shadowRadius: 4,
    elevation: 3,
  },
  logoText: {
    color: '#FFFFFF',
    fontWeight: '800',
    fontSize: 18,
  },
  brandTitle: { fontSize: 16, color: '#0F172A', fontFamily: FONT_HEAD },
  brandSubtitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: 2,
  },
  workspaceDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: '#10B981',
  },
  brandSubtitle: {
    fontSize: 11,
    color: '#64748B',
    fontWeight: '500',
  },
  closeBtn: {
    width: 32,
    height: 32,
    borderRadius: 10,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    justifyContent: 'center',
    alignItems: 'center',
  },
  loadingBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 24,
  },
  loadingText: {
    fontSize: 13,
    color: '#94A3B8',
  },
  groupContainer: { marginTop: 8 },
  groupLabel: {
    fontSize: 10,
    fontWeight: '700',
    color: '#94A3B8',
    letterSpacing: 0.8,
    marginBottom: 6,
    paddingHorizontal: 18,
    textTransform: 'uppercase',
  },
  item: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 8, paddingVertical: 6, marginHorizontal: 10, borderRadius: 10, marginBottom: 1 },
  itemActive: { backgroundColor: '#EAF3FD' },
  itemOpen: { backgroundColor: '#F8FAFC' },
  activeBar: {
    position: 'absolute',
    left: 0,
    top: 8,
    bottom: 8,
    width: 3.5,
    backgroundColor: '#1373e5',
    borderTopRightRadius: 4,
    borderBottomRightRadius: 4,
  },
  itemLeft: { flexDirection: 'row', alignItems: 'center', gap: 10, flex: 1 },
  iconBox: { width: 30, height: 30, borderRadius: 8, justifyContent: 'center', alignItems: 'center', backgroundColor: '#F1F5F9' },
  iconBoxActive: { backgroundColor: '#FFFFFF' },
  itemText: { fontSize: 13.5, color: '#334155', fontFamily: FONT_TEXT_MEDIUM },
  itemTextActive: { color: '#1373e5', fontFamily: FONT_TEXT_SEMIBOLD },
  itemTextWip: {
    color: '#94A3B8',
  },
  itemRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  badge: {
    backgroundColor: '#dbeafe',
    borderRadius: 10,
    paddingHorizontal: 7,
    paddingVertical: 2,
    minWidth: 20,
    alignItems: 'center',
  },
  badgeText: {
    color: '#1373e5',
    fontSize: 11,
    fontWeight: '700',
  },
  wipBadge: {
    backgroundColor: '#F1F5F9',
    borderRadius: 6,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  wipBadgeText: {
    color: '#64748B',
    fontSize: 9,
    fontWeight: '700',
    letterSpacing: 0.5,
  },
  subItemsTree: { marginLeft: 25, paddingLeft: 10, borderLeftWidth: 1, borderLeftColor: '#E2E8F0', marginTop: 2, marginBottom: 6, marginRight: 10 },
  subItem: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 10, paddingVertical: 7, borderRadius: 8 },
  subItemActive: { backgroundColor: '#EAF3FD' },
  subItemLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    flex: 1,
  },
  subItemDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: '#CBD5E1',
  },
  subItemDotActive: {
    backgroundColor: '#1373e5',
  },
  subItemText: { fontSize: 13, color: '#64748B', fontFamily: FONT_TEXT },
  subItemTextActive: { color: '#1373e5', fontFamily: FONT_TEXT_SEMIBOLD },
  whatsNewRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginHorizontal: 16, marginBottom: 8, paddingHorizontal: 14, height: 40, borderRadius: 12, backgroundColor: '#EFF6FF' },
  whatsNewText: { fontSize: 13, fontWeight: '600', color: '#1373E5' },
  whatsNewVer: { fontSize: 12, color: '#64748B' },
  footerWrapper: {
    paddingHorizontal: 12,
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: '#F1F5F9',
    backgroundColor: '#FFFFFF',
  },
  footerCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: 10,
    borderRadius: 14,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  profileClickArea: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 11,
    flex: 1,
  },
  avatarContainer: {
    position: 'relative',
  },
  footerAvatar: {
    width: 38,
    height: 38,
    borderRadius: 11,
  },
  footerAvatarPlaceholder: {
    width: 38,
    height: 38,
    borderRadius: 11,
    backgroundColor: '#1373e5',
    justifyContent: 'center',
    alignItems: 'center',
  },
  footerAvatarText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '800',
  },
  onlineDot: {
    position: 'absolute',
    right: -2,
    bottom: -2,
    width: 10,
    height: 10,
    borderRadius: 5,
    backgroundColor: '#10B981',
    borderWidth: 2,
    borderColor: '#FFFFFF',
  },
  footerInfo: {
    flex: 1,
  },
  footerName: {
    fontSize: 13,
    fontWeight: '700',
    color: '#0F172A',
  },
  roleBadge: {
    alignSelf: 'flex-start',
    backgroundColor: '#E2E8F0',
    paddingHorizontal: 6,
    paddingVertical: 1.5,
    borderRadius: 5,
    marginTop: 3,
  },
  roleBadgeText: {
    fontSize: 10,
    color: '#475569',
    fontWeight: '600',
  },
  logoutBtn: {
    width: 34,
    height: 34,
    borderRadius: 9,
    backgroundColor: '#dbeafe',
    justifyContent: 'center',
    alignItems: 'center',
    marginLeft: 6,
  },
});
