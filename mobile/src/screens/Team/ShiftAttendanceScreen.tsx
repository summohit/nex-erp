import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { View, Text, ScrollView, TouchableOpacity, ActivityIndicator, RefreshControl, TextInput, StyleSheet } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { ChevronLeft, ChevronRight, Search, X, Users, AlertCircle } from 'lucide-react-native';
import AppScreen from '../../components/AppScreen';
import BlueHeader from '../../components/BlueHeader';
import AttendanceChips from '../../components/AttendanceChips';
import { apiClient } from '../../api/apiClient';

/**
 * Shift Attendance (web /attendance/shift-summary, §Att7): how each shift did
 * over a week or a month — present, half day, absent, leave, late, hours and
 * an attendance rate. Same API and the same formulas as the web.
 */
type Row = {
  shiftId: number | null; name: string; shortCode: string | null; colorCode: string | null;
  present: number; halfDay: number; absent: number; onLeave: number; weeklyOff: number; holiday: number;
  late: number; earlyLeave: number; hours: number; people: number; workingDays: number;
};
type Summary = { period: 'week' | 'month'; from: string; to: string; label: string; days: number; shifts: Row[]; totals: { present: number; halfDay: number; absent: number; onLeave: number; late: number; hours: number } };

const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
/** Null, not 0%: a shift nobody was rostered on has no rate. */
const rate = (r: Row) => (r.workingDays > 0 ? Math.round(((r.present + r.halfDay * 0.5) / r.workingDays) * 100) : null);
const avg = (r: Row) => { const w = r.present + r.halfDay; return w > 0 ? Math.round((r.hours / w) * 10) / 10 : null; };
const num = (n: number, d = 0) => (n || 0).toLocaleString('en-IN', { maximumFractionDigits: d });

export default function ShiftAttendanceScreen() {
  const navigation = useNavigation<any>();
  const [period, setPeriod] = useState<'week' | 'month'>('week');
  const [anchor, setAnchor] = useState(new Date());
  const [q, setQ] = useState('');
  const [query, setQuery] = useState('');
  const [data, setData] = useState<Summary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setError('');
    try {
      const { data } = await apiClient.get('/attendance/shift-summary', { params: { period, date: ymd(anchor), ...(query ? { employee: query } : {}) } });
      setData(data);
    } catch (e: any) {
      setError(e?.response?.status === 403 ? 'You don’t have access to shift attendance.' : e?.response?.data?.message || 'Could not load shift attendance.');
    } finally { setLoading(false); }
  }, [period, anchor, query]);
  useEffect(() => { setLoading(true); load(); }, [load]);

  const step = (dir: number) => setAnchor((a) => {
    const d = new Date(a);
    if (period === 'week') d.setDate(d.getDate() + 7 * dir); else d.setMonth(d.getMonth() + dir);
    return d;
  });

  const rows = data?.shifts || [];
  const hasRows = rows.some((r) => r.present + r.halfDay + r.absent + r.onLeave + r.late > 0 || r.people > 0);
  const unassigned = rows.find((r) => r.shiftId === null && r.present + r.halfDay + r.absent > 0);
  const t = data?.totals;
  const overall = useMemo(() => {
    const wd = rows.reduce((n, r) => n + r.workingDays, 0);
    return wd > 0 ? Math.round(((t?.present || 0) + (t?.halfDay || 0) * 0.5) / wd * 100) : null;
  }, [rows, t]);

  return (
    <AppScreen hideHeader>
      {({ openDrawer }: any) => (
        <ScrollView contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 40 }} refreshControl={<RefreshControl refreshing={false} onRefresh={load} />}>
          <BlueHeader
            title="Shift attendance"
            crumb="Attendance"
            subtitle="How each shift did over the period"
            onBack={navigation.canGoBack() ? () => navigation.goBack() : undefined}
            onMenu={openDrawer}
            overlap={false}
          >
            <View style={{ marginBottom: 10 }}><AttendanceChips active="/attendance/shift-summary" /></View>
            <View style={st.seg}>
              {(['week', 'month'] as const).map((p) => (
                <TouchableOpacity key={p} style={[st.segBtn, period === p && st.segOn]} onPress={() => { setPeriod(p); setAnchor(new Date()); }}>
                  <Text style={[st.segText, period === p && st.segTextOn]}>{p === 'week' ? 'Week' : 'Month'}</Text>
                </TouchableOpacity>
              ))}
            </View>
            <View style={st.nav}>
              <TouchableOpacity style={st.navBtn} onPress={() => step(-1)}><ChevronLeft size={18} color="#fff" /></TouchableOpacity>
              <Text style={st.navLabel} numberOfLines={1}>{data?.label || '—'}</Text>
              <TouchableOpacity style={st.navBtn} onPress={() => step(1)}><ChevronRight size={18} color="#fff" /></TouchableOpacity>
              <TouchableOpacity style={st.todayBtn} onPress={() => setAnchor(new Date())}><Text style={st.todayText}>Today</Text></TouchableOpacity>
            </View>
          </BlueHeader>

          <View style={st.search}>
            <Search size={15} color="#94A3B8" />
            <TextInput style={st.searchInput} value={q} onChangeText={setQ} onSubmitEditing={() => setQuery(q.trim())} returnKeyType="search" placeholder="Employee name or ID" placeholderTextColor="#94A3B8" />
            {!!q && <TouchableOpacity hitSlop={8} onPress={() => { setQ(''); setQuery(''); }}><X size={15} color="#94A3B8" /></TouchableOpacity>}
          </View>
          {!!query && <Text style={st.hint}>Showing only “{query}”.</Text>}

          {loading ? <ActivityIndicator color="#1373E5" style={{ marginTop: 40 }} /> : error ? (
            <View style={st.empty}><AlertCircle size={26} color="#94A3B8" /><Text style={st.emptyText}>{error}</Text></View>
          ) : (
            <>
              <View style={st.totals}>
                <View style={st.rateBox}>
                  <Text style={st.rateBig}>{overall != null ? `${overall}%` : '—'}</Text>
                  <Text style={st.lbl}>Attendance</Text>
                </View>
                <View style={st.totGrid}>
                  {[
                    ['Present', t?.present, '#16A34A'], ['Half day', t?.halfDay, '#D97706'], ['Absent', t?.absent, '#DC2626'],
                    ['On leave', t?.onLeave, '#0369A1'], ['Late', t?.late, '#B45309'], ['Hours', t?.hours, '#1373E5'],
                  ].map(([l, v, c]: any) => (
                    <View key={l} style={st.tot}>
                      <Text style={[st.totVal, { color: c }]}>{num(v, l === 'Hours' ? 1 : 0)}</Text>
                      <Text style={st.lbl}>{l}</Text>
                    </View>
                  ))}
                </View>
              </View>

              {!hasRows ? (
                <View style={st.empty}><Users size={26} color="#94A3B8" /><Text style={st.emptyText}>No attendance in this period.</Text></View>
              ) : rows.map((r) => {
                const rt = rate(r);
                const a = avg(r);
                return (
                  <View key={String(r.shiftId)} style={[st.card, r.shiftId === null && { borderStyle: 'dashed' }]}>
                    <View style={st.row}>
                      <View style={[st.dot, { backgroundColor: r.colorCode || '#94A3B8' }]} />
                      <Text style={st.name} numberOfLines={1}>{r.name}</Text>
                      {!!r.shortCode && <View style={st.code}><Text style={st.codeText}>{r.shortCode}</Text></View>}
                      <View style={{ flex: 1 }} />
                      <Users size={12} color="#94A3B8" /><Text style={st.meta}>{r.people}</Text>
                    </View>
                    <View style={st.rateRow}>
                      <View style={st.track}>{rt != null && <View style={[st.fill, { width: `${Math.min(100, rt)}%`, backgroundColor: rt < 80 ? '#DC2626' : '#16A34A' }]} />}</View>
                      <Text style={[st.rateVal, rt != null && rt < 80 && { color: '#DC2626' }]}>{rt != null ? `${rt}%` : '—'}</Text>
                    </View>
                    <View style={st.stats}>
                      {[
                        ['Present', r.present], ['Half', r.halfDay], ['Absent', r.absent, r.absent > 0], ['Leave', r.onLeave], ['Late', r.late, r.late > 0],
                      ].map(([l, v, flag]: any) => (
                        <View key={l} style={st.stat}>
                          <Text style={[st.statVal, flag && { color: '#DC2626' }]}>{v}</Text>
                          <Text style={st.statLbl}>{l}</Text>
                        </View>
                      ))}
                    </View>
                    <Text style={st.meta}>{num(r.hours, 1)}h worked · {a != null ? `${a}h avg per day` : 'no days worked'} · {r.workingDays} expected days</Text>
                  </View>
                );
              })}
              {!!unassigned && (
                <Text style={st.hint}>“{unassigned.name}” is attendance saved without a shift (older records or people with no shift set).</Text>
              )}
            </>
          )}
        </ScrollView>
      )}
    </AppScreen>
  );
}

const st = StyleSheet.create({
  seg: { flexDirection: 'row', backgroundColor: 'rgba(255,255,255,0.16)', borderRadius: 12, padding: 3, marginBottom: 10 },
  segBtn: { flex: 1, height: 32, borderRadius: 9, alignItems: 'center', justifyContent: 'center' },
  segOn: { backgroundColor: '#fff' },
  segText: { fontSize: 12.5, fontWeight: '600', color: '#DBEAFE' },
  segTextOn: { color: '#1373E5' },
  nav: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 4 },
  navBtn: { width: 34, height: 34, borderRadius: 17, backgroundColor: 'rgba(255,255,255,0.18)', alignItems: 'center', justifyContent: 'center' },
  navLabel: { flex: 1, textAlign: 'center', color: '#fff', fontSize: 14, fontWeight: '600' },
  todayBtn: { height: 30, paddingHorizontal: 12, borderRadius: 999, backgroundColor: '#fff', justifyContent: 'center' },
  todayText: { fontSize: 12, fontWeight: '600', color: '#1373E5' },
  search: { flexDirection: 'row', alignItems: 'center', gap: 8, height: 42, borderRadius: 12, borderWidth: 1, borderColor: '#E2E8F0', backgroundColor: '#fff', paddingHorizontal: 12, marginTop: 14 },
  searchInput: { flex: 1, fontSize: 14, color: '#0F172A', padding: 0 },
  hint: { fontSize: 12, color: '#64748B', marginTop: 8 },
  totals: { flexDirection: 'row', backgroundColor: '#fff', borderRadius: 14, borderWidth: 1, borderColor: '#E8EDF4', padding: 12, marginTop: 12, marginBottom: 12, gap: 10 },
  rateBox: { width: 84, alignItems: 'center', justifyContent: 'center', borderRightWidth: 1, borderRightColor: '#EEF2F7' },
  rateBig: { fontSize: 22, fontWeight: '700', color: '#0F172A' },
  totGrid: { flex: 1, flexDirection: 'row', flexWrap: 'wrap', rowGap: 8 },
  tot: { width: '33.3%', alignItems: 'center' },
  totVal: { fontSize: 15, fontWeight: '700' },
  lbl: { fontSize: 11, color: '#64748B', marginTop: 1 },
  card: { backgroundColor: '#fff', borderRadius: 14, borderWidth: 1, borderColor: '#E8EDF4', padding: 12, marginBottom: 8, gap: 10 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  dot: { width: 10, height: 10, borderRadius: 5 },
  name: { fontSize: 14, fontWeight: '600', color: '#0F172A', flexShrink: 1 },
  code: { backgroundColor: '#F1F5F9', borderRadius: 5, paddingHorizontal: 6, paddingVertical: 1 },
  codeText: { fontSize: 10.5, fontWeight: '600', color: '#475569' },
  rateRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  track: { flex: 1, height: 6, borderRadius: 3, backgroundColor: '#EEF2F7', overflow: 'hidden' },
  fill: { height: 6, borderRadius: 3 },
  rateVal: { fontSize: 12.5, fontWeight: '700', color: '#0F172A', width: 40, textAlign: 'right' },
  stats: { flexDirection: 'row', backgroundColor: '#F8FAFC', borderRadius: 10, paddingVertical: 8 },
  stat: { flex: 1, alignItems: 'center' },
  statVal: { fontSize: 14, fontWeight: '700', color: '#0F172A' },
  statLbl: { fontSize: 10.5, color: '#64748B', marginTop: 1 },
  meta: { fontSize: 11.5, color: '#64748B' },
  empty: { alignItems: 'center', gap: 8, paddingVertical: 40 },
  emptyText: { fontSize: 13, color: '#64748B', textAlign: 'center' },
});
