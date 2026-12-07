import React, { useCallback, useMemo, useState } from 'react';
import { useFocusEffect } from '@react-navigation/native';
import { View, Text, StyleSheet, FlatList, TouchableOpacity, ActivityIndicator, RefreshControl, TextInput, ScrollView } from 'react-native';
import { ChevronLeft, ChevronRight, Search, ChevronDown, ChevronUp, ArrowUpDown } from 'lucide-react-native';
import AttendanceChips from '../../components/AttendanceChips';
import BlueHeader, { HEADER_OVERLAP } from '../../components/BlueHeader';
import AppScreen from '../../components/AppScreen';
import { apiClient } from '../../api/apiClient';
import { Avatar, PersonTap, PersonSheetHost } from '../../components/PersonSheet';
import { theme } from '../../theme/theme';

/**
 * Leave quota report: for each person, each leave type's allocated, used and
 * remaining days for a year. HR and admins see everyone; anyone else sees only
 * their own row (the server decides, and says which in `scope`).
 */
type Cell = { allocated: number; used: number; remaining: number; encashed: number };
type Row = {
  employee: { id: number; name: string; employeeCode: string | null; avatarUrl: string | null; designation: string | null; department: string | null; isActive: boolean };
  byType: Record<number, Cell>; totals: Cell; hasNoBalances: boolean;
};
type Report = { year: number; leaveTypes: { id: number; name: string; isPaid: boolean; encashable: boolean }[]; rows: Row[]; scope: 'ALL' | 'SELF'; encashmentSettled: boolean };
type Sort = 'NAME' | 'LEAST' | 'MOST_USED';
const SORT_LABEL: Record<Sort, string> = { NAME: 'Name', LEAST: 'Least left', MOST_USED: 'Most used' };
const n = (v: number) => (Number.isInteger(v) ? String(v) : v.toFixed(1));
const nameParts = (s: string) => { const [firstName, ...rest] = s.split(' '); return { firstName, lastName: rest.join(' ') }; };

export default function LeaveQuotaScreen() {
  const [year, setYear] = useState(new Date().getFullYear());
  const [report, setReport] = useState<Report | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [query, setQuery] = useState('');
  const [dept, setDept] = useState('');
  const [sort, setSort] = useState<Sort>('NAME');
  const [openRows, setOpenRows] = useState<Set<number>>(new Set());
  const [onlyMissing, setOnlyMissing] = useState(false);

  const load = useCallback(async () => {
    try {
      const { data } = await apiClient.get('/leaves/reports/quota', { params: { year } });
      setReport(data);
      if (data?.scope === 'SELF' && data.rows?.[0]) setOpenRows(new Set([data.rows[0].employee.id]));
    } catch { setReport(null); } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [year]);

  useFocusEffect(useCallback(() => { load(); }, [load]));

  const departments = useMemo(() => [...new Set((report?.rows || []).map((r) => r.employee.department).filter(Boolean))].sort() as string[], [report]);
  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    // People who have left are hidden, as they no longer take leave.
    const list = (report?.rows || []).filter((r) => r.employee.isActive !== false &&
      (!dept || r.employee.department === dept) && (!onlyMissing || r.hasNoBalances) &&
      (!q || `${r.employee.name} ${r.employee.employeeCode || ''} ${r.employee.designation || ''}`.toLowerCase().includes(q)));
    return list.sort((a, b) =>
      sort === 'LEAST' ? a.totals.remaining - b.totals.remaining
      : sort === 'MOST_USED' ? b.totals.used - a.totals.used
      : a.employee.name.localeCompare(b.employee.name));
  }, [report, query, dept, sort, onlyMissing]);

  const sums = useMemo(() => rows.reduce((s, r) => ({
    allocated: s.allocated + r.totals.allocated, used: s.used + r.totals.used, remaining: s.remaining + r.totals.remaining,
  }), { allocated: 0, used: 0, remaining: 0 }), [rows]);
  const missing = (report?.rows || []).filter((r) => r.employee.isActive !== false && r.hasNoBalances).length;
  const isAll = report?.scope === 'ALL';

  const toggle = (id: number) => setOpenRows((s) => { const x = new Set(s); x.has(id) ? x.delete(id) : x.add(id); return x; });

  const header = (
    <View style={{ gap: 10, marginBottom: 6 }}>
      <BlueHeader back crumb="Attendance" title="Leave Quota" subtitle={isAll ? `${rows.length} people · ${year}` : `Your leave · ${year}`}>
        <AttendanceChips active="/attendance/leave-quota" />
        <View style={styles.yearBar}>
          <TouchableOpacity style={styles.navBtn} onPress={() => setYear((y) => y - 1)}><ChevronLeft size={18} color="#fff" /></TouchableOpacity>
          <View style={{ flex: 1 }}>
            <Text style={styles.yearText}>{year}</Text>
            <Text style={styles.yearSub}>January – December</Text>
          </View>
          <TouchableOpacity style={styles.navBtn} onPress={() => setYear((y) => y + 1)}><ChevronRight size={18} color="#fff" /></TouchableOpacity>
        </View>
      </BlueHeader>

      <View style={[styles.card, styles.totals, { marginTop: -HEADER_OVERLAP }]}>
        <Kpi label="Allocated" value={n(sums.allocated)} />
        <View style={styles.divider} />
        <Kpi label="Used" value={n(sums.used)} color="#D97706" />
        <View style={styles.divider} />
        <Kpi label={report?.encashmentSettled ? 'Paid out' : 'Left'} value={n(sums.remaining)} color="#16A34A" />
      </View>
      {sums.allocated > 0 && (
        <View style={styles.usageWrap}>
          <View style={styles.usageBar}>
            <View style={[styles.usageFill, { flex: sums.used || 0.0001, backgroundColor: '#F59E0B' }]} />
            <View style={[styles.usageFill, { flex: Math.max(0, sums.remaining) || 0.0001, backgroundColor: '#22C55E' }]} />
          </View>
          <Text style={styles.usageText}>{Math.round((sums.used / sums.allocated) * 100)}% of the year's leave used</Text>
        </View>
      )}
      {report?.encashmentSettled && <Text style={styles.note}>The year is closed: remaining days were bought back on the closing payslip.</Text>}
      {isAll && (
        <>
          <View style={styles.searchRow}>
            <View style={styles.search}>
              <Search size={16} color="#94A3B8" />
              <TextInput style={styles.searchInput} value={query} onChangeText={setQuery} placeholder="Search person" placeholderTextColor="#94A3B8" autoCorrect={false} clearButtonMode="while-editing" />
            </View>
            <TouchableOpacity style={styles.sortBtn} onPress={() => setSort((s) => (s === 'NAME' ? 'LEAST' : s === 'LEAST' ? 'MOST_USED' : 'NAME'))} activeOpacity={0.85}>
              <ArrowUpDown size={14} color="#1373E5" />
              <Text style={styles.sortText}>{SORT_LABEL[sort]}</Text>
            </TouchableOpacity>
          </View>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipTrack}>
            {missing > 0 && (
              <TouchableOpacity style={[styles.chip, onlyMissing && styles.chipWarn]} onPress={() => setOnlyMissing((v) => !v)}>
                <Text style={[styles.chipText, onlyMissing && styles.chipTextWarn]}>No balances · {missing}</Text>
              </TouchableOpacity>
            )}
            {['', ...departments].map((d) => (
              <TouchableOpacity key={d || 'all'} style={[styles.chip, dept === d && styles.chipOn]} onPress={() => setDept(d)}>
                <Text style={[styles.chipText, dept === d && styles.chipTextOn]}>{d || 'All departments'}</Text>
              </TouchableOpacity>
            ))}
          </ScrollView>
        </>
      )}
      {loading && <ActivityIndicator style={{ marginTop: 30 }} color={theme.colors.primary} />}
    </View>
  );

  return (
    <AppScreen hideHeader>
      <FlatList
        data={loading ? [] : rows}
        keyExtractor={(r) => String(r.employee.id)}
        ListHeaderComponent={header}
        contentContainerStyle={styles.list}
        keyboardShouldPersistTaps="handled"
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); load(); }} />}
        ListEmptyComponent={loading ? undefined : <Text style={styles.empty}>No leave balances for {year}.</Text>}
        renderItem={({ item: r }) => {
          const isOpen = openRows.has(r.employee.id);
          const pct = r.totals.allocated ? Math.min(1, r.totals.used / r.totals.allocated) : 0;
          const person = { id: r.employee.id, ...nameParts(r.employee.name), avatarUrl: r.employee.avatarUrl };
          const low = r.totals.allocated > 0 && r.totals.remaining <= 1;
          return (
            <View style={[styles.card, !r.employee.isActive && { opacity: 0.6 }]}>
              <TouchableOpacity style={styles.head} onPress={() => toggle(r.employee.id)} activeOpacity={0.8}>
                <PersonTap person={person}><Avatar person={person} size={42} /></PersonTap>
                <View style={{ flex: 1, gap: 4 }}>
                  <Text style={styles.name} numberOfLines={1}>{r.employee.name}</Text>
                  <Text style={styles.sub} numberOfLines={1}>{[r.employee.employeeCode, r.employee.designation, r.employee.department].filter(Boolean).join(' · ')}</Text>
                  {r.hasNoBalances ? (
                    <View style={styles.warnPill}><Text style={styles.warn}>No leave balances set for {year}</Text></View>
                  ) : (
                    <View style={styles.bar}><View style={[styles.barFill, { width: `${pct * 100}%` }, pct > 0.85 && { backgroundColor: '#F97316' }]} /></View>
                  )}
                </View>
                <View style={[styles.leftBox, low && { backgroundColor: '#FEF2F2' }]}>
                  <Text style={[styles.left, low && { color: '#DC2626' }]}>{n(r.totals.remaining)}</Text>
                  <Text style={styles.tiny}>of {n(r.totals.allocated)} left</Text>
                </View>
                {isOpen ? <ChevronUp size={18} color="#94A3B8" /> : <ChevronDown size={18} color="#94A3B8" />}
              </TouchableOpacity>
              {isOpen && (
                <View style={styles.detail}>
                  {(report?.leaveTypes || []).map((t) => {
                    const c = r.byType[t.id];
                    if (!c) return null;
                    const p = c.allocated ? Math.min(1, c.used / c.allocated) : 0;
                    return (
                      <View key={t.id} style={styles.typeRow}>
                        <View style={styles.typeTop}>
                          <Text style={styles.tType} numberOfLines={1}>{t.name}</Text>
                          {!t.isPaid && <View style={styles.unpaid}><Text style={styles.unpaidText}>Unpaid</Text></View>}
                          <Text style={styles.tUsed}>{n(c.used)} used of {n(c.allocated)}</Text>
                          <Text style={[styles.tLeft, { color: c.remaining <= 0 ? '#DC2626' : '#16A34A' }]}>{n(c.remaining)}{c.encashed ? '*' : ''} left</Text>
                        </View>
                        <View style={styles.bar}><View style={[styles.barFill, { width: `${p * 100}%` }, p > 0.85 && { backgroundColor: '#F97316' }]} /></View>
                      </View>
                    );
                  })}
                  {Object.values(r.byType).some((c) => c.encashed) && <Text style={styles.tiny}>* paid out at year end</Text>}
                </View>
              )}
            </View>
          );
        }}
      />
      <PersonSheetHost />
    </AppScreen>
  );
}

function Kpi({ label, value, color }: { label: string; value: string; color?: string }) {
  return (
    <View style={{ flex: 1, alignItems: 'center' }}>
      <Text style={[styles.kpiNum, color ? { color } : null]}>{value}</Text>
      <Text style={styles.kpiLabel}>{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  list: { paddingHorizontal: 16, paddingBottom: 120, gap: 10 },
  yearBar: { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 14 },
  navBtn: { width: 36, height: 36, borderRadius: 18, backgroundColor: 'rgba(255,255,255,0.16)', alignItems: 'center', justifyContent: 'center' },
  yearText: { fontSize: 18, fontWeight: '700', color: '#fff', textAlign: 'center' },
  yearSub: { fontSize: 11.5, color: '#BFDBFE', textAlign: 'center', marginTop: 1 },
  totals: { flexDirection: 'row', alignItems: 'center', paddingVertical: 16 },
  divider: { width: 1, height: 32, backgroundColor: '#E2E8F0' },
  kpiNum: { fontSize: 20, fontWeight: '700', color: '#0F172A' },
  kpiLabel: { fontSize: 11.5, color: '#64748B', marginTop: 2 },
  usageWrap: { gap: 6, paddingHorizontal: 4 },
  usageBar: { flexDirection: 'row', height: 8, borderRadius: 4, overflow: 'hidden', backgroundColor: '#EEF2F7', gap: 2 },
  usageFill: { height: 8 },
  usageText: { fontSize: 12, color: '#64748B' },
  note: { fontSize: 12, color: '#64748B', textAlign: 'center' },
  searchRow: { flexDirection: 'row', gap: 8, marginTop: 4 },
  search: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: '#fff', borderWidth: 1, borderColor: '#E2E8F0', borderRadius: 14, paddingHorizontal: 12, height: 44 },
  searchInput: { flex: 1, fontSize: 14, color: '#0F172A', paddingVertical: 0 },
  sortBtn: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 12, height: 44, borderRadius: 14, backgroundColor: '#EAF3FD' },
  sortText: { fontSize: 12.5, fontWeight: '600', color: '#1373E5' },
  chipTrack: { gap: 2, backgroundColor: '#EEF2F7', borderRadius: 14, padding: 4 },
  chip: { paddingHorizontal: 14, paddingVertical: 8, borderRadius: 10 },
  chipOn: { backgroundColor: '#fff' },
  chipWarn: { backgroundColor: '#FFEDD5' },
  chipText: { fontSize: 13, fontWeight: '500', color: '#64748B' },
  chipTextOn: { color: '#1373E5', fontWeight: '600' },
  chipTextWarn: { color: '#C2410C', fontWeight: '600' },
  card: { backgroundColor: '#fff', borderRadius: 18, borderWidth: 1, borderColor: '#E2E8F0', overflow: 'hidden' },
  head: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14 },
  name: { fontSize: 15, fontWeight: '600', color: '#0F172A' },
  sub: { fontSize: 12, color: '#64748B' },
  tiny: { fontSize: 10.5, color: '#94A3B8' },
  warnPill: { alignSelf: 'flex-start', backgroundColor: '#FFEDD5', borderRadius: 999, paddingHorizontal: 8, paddingVertical: 2 },
  warn: { fontSize: 11, fontWeight: '600', color: '#C2410C' },
  bar: { height: 5, backgroundColor: '#EEF2F7', borderRadius: 3, overflow: 'hidden' },
  barFill: { height: 5, backgroundColor: '#1373E5', borderRadius: 3 },
  leftBox: { alignItems: 'center', backgroundColor: '#F0FDF4', borderRadius: 12, paddingHorizontal: 10, paddingVertical: 6, minWidth: 58 },
  left: { fontSize: 18, fontWeight: '700', color: '#16A34A' },
  detail: { borderTopWidth: 1, borderTopColor: '#F1F5F9', paddingHorizontal: 14, paddingVertical: 12, gap: 12, backgroundColor: '#FBFCFE' },
  typeRow: { gap: 6 },
  typeTop: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  tType: { flexShrink: 1, fontSize: 13.5, fontWeight: '600', color: '#0F172A' },
  unpaid: { backgroundColor: '#FEE2E2', borderRadius: 999, paddingHorizontal: 6, paddingVertical: 1 },
  unpaidText: { fontSize: 10, fontWeight: '600', color: '#B91C1C' },
  tUsed: { flex: 1, fontSize: 12, color: '#64748B', textAlign: 'right' },
  tLeft: { fontSize: 12.5, fontWeight: '700', minWidth: 48, textAlign: 'right' },
  empty: { textAlign: 'center', color: theme.colors.textSecondary, marginTop: 30 },
});
