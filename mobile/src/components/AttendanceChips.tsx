import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ScrollView, Text, TouchableOpacity, StyleSheet, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { ChevronLeft, ChevronRight } from 'lucide-react-native';
import { useMenuStore, MenuItem } from '../store/menuStore';
import { ROUTE_TO_NAV, webOrderItems } from './AppDrawer';
import { navigateTo } from '../navigation/navigationUtils';
import { apiClient } from '../api/apiClient';
import { useAuthStore } from '../store/authStore';

/**
 * Whether this person may open the Shift Roster. The menu can list it for
 * roles the server then refuses (403), so ask once per signed-in user with a
 * one-day request and hide the tab when the answer is no.
 */
const rosterAccess: Record<string, boolean | undefined> = {};
const rosterAsked: Record<string, Promise<boolean> | undefined> = {};
function checkRoster(userKey: string): Promise<boolean> {
  if (rosterAccess[userKey] !== undefined) return Promise.resolve(rosterAccess[userKey]!);
  if (!rosterAsked[userKey]) {
    const d = new Date();
    const day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    rosterAsked[userKey] = apiClient.get('/shifts/roster', { params: { start: day, end: day } })
      .then(() => true)
      .catch((e) => e?.response?.status !== 403)
      .then((ok) => { rosterAccess[userKey] = ok; return ok; });
  }
  return rosterAsked[userKey]!;
}

const BLUE = '#1373E5';
const navKey = (r?: string) => {
  const nav = r ? ROUTE_TO_NAV[r] : null;
  return nav ? `${nav.screen}:${JSON.stringify(nav.params ?? {})}` : r;
};

/**
 * The Attendance sub-menu as a tab switch (7 Dec 2026), styled like the
 * Dashboard's My Workspace / My Team / Organization switch, on every page of
 * that group. Same list the side menu shows for this person, so each role sees
 * only its own pages. Leaves is included (8 Dec: no longer a bottom tab);
 * Timesheets is added after Attendance. Arrows show when there is more to scroll.
 */
export default function AttendanceChips({ active, tone = 'blue', group = 'attendance' }: {
  /** Which menu group to show: Attendance (default) or Employees. */
  group?: 'attendance' | 'employees' | 'delivery' | 'recruitment';
  /** Menu route of the page this sits on, e.g. '/attendance' or '/timesheets'. */
  active: string;
  /** 'blue' inside the blue header, 'light' on a white page. */
  tone?: 'blue' | 'light';
}) {
  const navigation = useNavigation<any>();
  const { sections, fetchMenus } = useMenuStore();
  const userKey = String(useAuthStore((st) => st.user?.id) ?? '');
  const isSuperAdmin = useAuthStore((st) => st.user?.role) === 'SUPERADMIN';
  const [canRoster, setCanRoster] = useState<boolean | undefined>(rosterAccess[userKey]);
  useEffect(() => {
    let live = true;
    if (userKey) checkRoster(userKey).then((ok) => { if (live) setCanRoster(ok); });
    return () => { live = false; };
  }, [userKey]);
  useEffect(() => { if (!sections.length) fetchMenus(); }, [sections.length, fetchMenus]);

  const items = useMemo(() => {
    const mods = webOrderItems(sections.flatMap((x) => x.items), null, false).flatMap((g) => g.items);
    const anchors = group === 'employees'
      ? ['/employees/directory', '/employees', '/employees/org-chart', '/employees/documents']
      : group === 'delivery'
        ? ['/projects', '/tasks', '/field-visits']
        : group === 'recruitment'
        ? ['/recruitment/jobs', '/recruitment/candidates', '/recruitment/interviews', '/recruitment']
        : ['/attendance', '/attendance/timesheets'];
    const mod = mods.find((m) => (m.subItems ?? []).some((x) => anchors.includes(x.route ?? '')));
    const seen = new Set<string>();
    const out: MenuItem[] = [];
    for (const sub of mod?.subItems ?? []) {
      const nav = sub.route ? ROUTE_TO_NAV[sub.route] : null;
      if (!nav) continue;
      if (nav.screen === 'ShiftRoster' && canRoster === false) continue;
      // My Profile has its own bottom tab; keep it out of the Employees row.
      if (group === 'employees' && nav.screen === 'Profile') continue;
      const key = navKey(sub.route)!;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(sub);
    }
    if (group === 'delivery' && isSuperAdmin && out.some((x) => x.route === '/projects') && !out.some((x) => x.route === '/delivery-report')) {
      out.push({ id: 'm-delivery-report', title: 'Delivery report', route: '/delivery-report' } as MenuItem);
    }
    // Offer letters and Reports have no menu entry on the web (reached from
    // buttons there), so add them after Candidates for whoever sees Candidates.
    if (group === 'recruitment' && out.some((x) => x.route === '/recruitment/candidates')) {
      for (const extra of [
        { id: 'm-offer-letters', title: 'Offer letters', route: '/recruitment/offer-letters' },
        { id: 'm-hiring-reports', title: 'Reports', route: '/recruitment/reports' },
      ]) if (!out.some((x) => x.route === extra.route)) out.push(extra as MenuItem);
    }
    if (group !== 'attendance') return out;
    if (out.length && !seen.has(navKey('/timesheets')!)) {
      const at = out.findIndex((x) => ROUTE_TO_NAV[x.route!]?.screen === 'Attendance');
      out.splice(at + 1, 0, { id: 'm-timesheets', title: 'Timesheets', route: '/timesheets' } as MenuItem);
    }
    // Holidays and Expenses live on the same screen as My attendance; keep them in the row.
    if (out.length && !out.some((x) => ROUTE_TO_NAV[x.route!]?.screen === 'Leaves')) {
      const at = out.findIndex((x) => x.route === '/timesheets' || ROUTE_TO_NAV[x.route!]?.screen === 'Attendance');
      out.splice(at + 1, 0, { id: 'm-leaves', title: 'Leaves', route: '/attendance/leaves' } as MenuItem);
    }
    if (out.length) {
      for (const extra of [
        { id: 'm-holidays', title: 'Holidays', route: '/attendance/holidays' },
        { id: 'm-expenses', title: 'Expenses', route: '/payroll/expenses' },
      ]) if (!seen.has(navKey(extra.route)!)) { seen.add(navKey(extra.route)!); out.push(extra as MenuItem); }
    }
    return out;
  }, [sections, canRoster, group, isSuperAdmin]);

  // The menu may name this page by another route to the same screen
  // (e.g. '/attendance/timesheets' for '/attendance'): then match on the screen.
  const activeKey = navKey(active);
  const exact = items.find((it) => navKey(it.route) === activeKey);
  const activeId = exact?.id ?? items.find((it) => ROUTE_TO_NAV[it.route!]?.screen === ROUTE_TO_NAV[active]?.screen)?.id;

  const scroller = useRef<any>(null);
  const [x, setX] = useState(0);
  const [viewW, setViewW] = useState(0);
  const [contentW, setContentW] = useState(0);
  const canLeft = x > 4;
  const canRight = x + viewW < contentW - 4;
  // Where the active tab sits; re-applied once the row knows its full width,
  // otherwise the scroll is clamped and the last tab stays cut off.
  const activeX = useRef<number | null>(null);
  const nudge = (dir: 1 | -1) => scroller.current?.scrollTo({ x: Math.max(0, x + dir * viewW * 0.6), animated: true });

  if (items.length < 2) return null;
  const blue = tone === 'blue';

  return (
    <View style={[s.track, blue ? s.trackBlue : s.trackLight, !blue && s.trackLightPad]}>
      {canLeft && (
        <TouchableOpacity style={[s.arrow, blue ? s.arrowBlue : s.arrowLight]} onPress={() => nudge(-1)} hitSlop={6} accessibilityLabel="Scroll left">
          <ChevronLeft size={16} color={blue ? '#FFFFFF' : '#475569'} />
        </TouchableOpacity>
      )}
      <ScrollView
        ref={scroller}
        horizontal
        showsHorizontalScrollIndicator={false}
        style={s.flex}
        contentContainerStyle={s.row}
        scrollEventThrottle={32}
        onScroll={(e) => setX(e.nativeEvent.contentOffset.x)}
        onLayout={(e) => setViewW(e.nativeEvent.layout.width)}
        onContentSizeChange={(w) => { setContentW(w); if (activeX.current != null) scroller.current?.scrollTo({ x: Math.max(0, activeX.current - 72), animated: false }); }}>
        {items.map((it) => {
          const on = it.id === activeId;
          return (
            <TouchableOpacity
              key={it.id}
              activeOpacity={0.85}
              onLayout={on ? (e) => { activeX.current = e.nativeEvent.layout.x; scroller.current?.scrollTo({ x: Math.max(0, e.nativeEvent.layout.x - 72), animated: false }); } : undefined}
              onPress={() => {
                if (on) return;
                const nav = ROUTE_TO_NAV[it.route!];
                navigateTo(navigation, nav.screen, it.route === '/timesheets' ? { ...(nav.params || {}), group } : nav.params);
              }}
              style={[s.tab, on && s.tabOn]}>
              <Text style={[s.text, blue ? s.textBlue : s.textLight, on && s.textOn]} numberOfLines={1}>{it.title}</Text>
            </TouchableOpacity>
          );
        })}
      </ScrollView>
      {canRight && (
        <TouchableOpacity style={[s.arrow, blue ? s.arrowBlue : s.arrowLight]} onPress={() => nudge(1)} hitSlop={6} accessibilityLabel="Scroll right">
          <ChevronRight size={16} color={blue ? '#FFFFFF' : '#475569'} />
        </TouchableOpacity>
      )}
    </View>
  );
}

const s = StyleSheet.create({
  flex: { flexGrow: 1, flexShrink: 1 },
  track: { flexDirection: 'row', alignItems: 'center', borderRadius: 14, padding: 4, gap: 2 },
  // On the blue header: a see-through track, white selected tab.
  trackBlue: { backgroundColor: 'rgba(255,255,255,0.16)' },
  // On a white page: the Dashboard switch's grey track.
  trackLight: { backgroundColor: '#EEF2F7' },
  trackLightPad: { marginHorizontal: 16, marginVertical: 10 },
  row: { gap: 2 },
  tab: { paddingHorizontal: 16, paddingVertical: 9, borderRadius: 10 },
  tabOn: { backgroundColor: '#FFFFFF', shadowColor: '#0F172A', shadowOpacity: 0.06, shadowRadius: 4, shadowOffset: { width: 0, height: 1 }, elevation: 1 },
  text: { fontSize: 13, fontWeight: '500' },
  textBlue: { color: '#DBEAFE' },
  textLight: { color: '#64748B' },
  textOn: { color: BLUE, fontWeight: '600' },
  arrow: { width: 26, height: 26, borderRadius: 13, alignItems: 'center', justifyContent: 'center' },
  arrowBlue: { backgroundColor: 'rgba(255,255,255,0.18)' },
  arrowLight: { backgroundColor: '#FFFFFF' },
});
