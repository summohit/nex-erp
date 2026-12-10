import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { View, Text, ScrollView, TouchableOpacity, ActivityIndicator, RefreshControl, Image, StyleSheet } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { Clock, IndianRupee, CheckCircle2, AlertCircle, FolderKanban, ChevronRight, CalendarRange } from 'lucide-react-native';
import AppScreen from '../../components/AppScreen';
import BlueHeader from '../../components/BlueHeader';
import AttendanceChips from '../../components/AttendanceChips';
import { apiClient } from '../../api/apiClient';

/**
 * Delivery report (Super Admin), the web's /projects/delivery-report:
 * every project's health, hours and cost logged in a period, budget used,
 * tasks done and overdue. Sorted worst first, as the server returns it.
 */
type Row = {
  id: number; name: string; key: string; lead: string; leadAvatar: string | null; health: string;
  deadline: string | null; slipDays: number; budget: number; spent: number; spentInPeriod: number;
  hoursInPeriod: number; unratedHoursInPeriod: number; tasksDone: number; tasksTotal: number; doneInPeriod: number; overdue: number;
};
type Report = { period: { from: string; to: string }; totals: any; rows: Row[] };

const HEALTH: Record<string, { l: string; bg: string; fg: string }> = {
  'over-budget': { l: 'Over budget', bg: '#FEE2E2', fg: '#B91C1C' },
  overdue: { l: 'Overdue', bg: '#FFEDD5', fg: '#C2410C' },
  'at-risk': { l: 'At risk', bg: '#FEF3C7', fg: '#B45309' },
  'near-budget': { l: 'Near budget', bg: '#FEF9C3', fg: '#A16207' },
  'on-track': { l: 'On track', bg: '#DCFCE7', fg: '#15803D' },
  closed: { l: 'Closed', bg: '#F1F5F9', fg: '#475569' },
};
type Period = 'today' | 'week' | 'month' | 'last';
const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
function range(p: Period) {
  const t = new Date();
  if (p === 'today') return { from: ymd(t), to: ymd(t) };
  if (p === 'week') { const m = new Date(t); m.setDate(t.getDate() - ((t.getDay() + 6) % 7)); return { from: ymd(m), to: ymd(t) }; }
  if (p === 'month') return { from: ymd(new Date(t.getFullYear(), t.getMonth(), 1)), to: ymd(t) };
  return { from: ymd(new Date(t.getFullYear(), t.getMonth() - 1, 1)), to: ymd(new Date(t.getFullYear(), t.getMonth(), 0)) };
}
const money = (n: number) => `₹${Math.round(n || 0).toLocaleString('en-IN')}`;
const hrs = (n: number) => `${(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 1 })}h`;
const day = (d: string) => new Date(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });

export default function DeliveryReportScreen() {
  const navigation = useNavigation<any>();
  const [period, setPeriod] = useState<Period>('month');
  const [closed, setClosed] = useState(false);
  const [health, setHealth] = useState<string | null>(null);
  const [data, setData] = useState<Report | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setError('');
    try {
      const { data } = await apiClient.get('/projects/reports/delivery', { params: { ...range(period), includeClosed: String(closed) } });
      setData(data);
    } catch (e: any) {
      setError(e?.response?.status === 403 ? 'Only Super Admin can see the delivery report.' : e?.response?.data?.message || 'Could not load the report.');
    } finally { setLoading(false); }
  }, [period, closed]);
  useEffect(() => { setLoading(true); load(); }, [load]);

  const rows = useMemo(() => (data?.rows || []).filter((r) => !health || r.health === health), [data, health]);
  const t = data?.totals;

  return (
    <AppScreen hideHeader showBottomNav={false}>
      <ScrollView contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 40 }} refreshControl={<RefreshControl refreshing={false} onRefresh={load} />}>
        <BlueHeader back crumb="Delivery" title="Delivery report" subtitle={data ? `${day(data.period.from)} – ${day(data.period.to)}` : 'Super Admin'} overlap={false}>
          <View style={{ marginBottom: 10 }}><AttendanceChips group="delivery" active="/delivery-report" /></View>
          <View style={st.periods}>
            {([['today', 'Today'], ['week', 'This week'], ['month', 'This month'], ['last', 'Last month']] as [Period, string][]).map(([k, l]) => (
              <TouchableOpacity key={k} style={[st.period, period === k && st.periodOn]} onPress={() => setPeriod(k)}>
                <Text style={[st.periodText, period === k && st.periodTextOn]}>{l}</Text>
              </TouchableOpacity>
            ))}
          </View>
        </BlueHeader>

        {loading ? <ActivityIndicator color="#1373E5" style={{ marginTop: 40 }} /> : error ? (
          <View style={st.empty}><AlertCircle size={26} color="#94A3B8" /><Text style={st.emptyText}>{error}</Text></View>
        ) : (
          <>
            <View style={st.kpiGrid}>
              {[
                { I: Clock, v: hrs(t.hoursInPeriod), l: 'Hours logged', c: '#1373E5', bg: '#EAF2FE' },
                { I: IndianRupee, v: money(t.spentInPeriod), l: 'Cost', c: '#7C3AED', bg: '#F3E8FF' },
                { I: CheckCircle2, v: String(t.doneInPeriod), l: 'Tasks done', c: '#16A34A', bg: '#DCFCE7' },
                { I: AlertCircle, v: String(t.overdue), l: 'Overdue now', c: '#DC2626', bg: '#FEE2E2' },
              ].map((k) => (
                <View key={k.l} style={st.kpi}>
                  <View style={[st.kpiIcon, { backgroundColor: k.bg }]}><k.I size={15} color={k.c} /></View>
                  <Text style={st.kpiVal} numberOfLines={1}>{k.v}</Text>
                  <Text style={st.kpiLbl}>{k.l}</Text>
                </View>
              ))}
            </View>
            {t.unratedHoursInPeriod > 0 && (
              <Text style={st.warn}>{hrs(t.unratedHoursInPeriod)} logged by people with no hourly rate, so the cost is lower than real.</Text>
            )}

            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6, paddingVertical: 10 }}>
              <TouchableOpacity style={[st.chip, !health && st.chipOn]} onPress={() => setHealth(null)}>
                <Text style={[st.chipText, !health && st.chipTextOn]}>All · {t.projects}</Text>
              </TouchableOpacity>
              {Object.entries(t.byHealth || {}).map(([k, n]: any) => (
                <TouchableOpacity key={k} style={[st.chip, health === k && { backgroundColor: HEALTH[k]?.bg, borderColor: HEALTH[k]?.fg }]} onPress={() => setHealth(health === k ? null : k)}>
                  <View style={[st.dot, { backgroundColor: HEALTH[k]?.fg || '#94A3B8' }]} />
                  <Text style={[st.chipText, health === k && { color: HEALTH[k]?.fg }]}>{HEALTH[k]?.l || k} · {n}</Text>
                </TouchableOpacity>
              ))}
              <TouchableOpacity style={[st.chip, closed && st.chipOn]} onPress={() => setClosed(!closed)}>
                <Text style={[st.chipText, closed && st.chipTextOn]}>{closed ? 'Including closed' : 'Show closed'}</Text>
              </TouchableOpacity>
            </ScrollView>

            {rows.length === 0 ? (
              <View style={st.empty}><FolderKanban size={26} color="#94A3B8" /><Text style={st.emptyText}>No projects here.</Text></View>
            ) : rows.map((r) => {
              const h = HEALTH[r.health] || HEALTH['on-track'];
              const used = r.budget > 0 ? Math.min(100, Math.round((r.spent / r.budget) * 100)) : null;
              return (
                <TouchableOpacity key={r.id} style={st.card} activeOpacity={0.8} onPress={() => navigation.navigate('ProjectDetail', { projectId: r.id, projectName: r.name })}>
                  <View style={st.row}>
                    <View style={{ flex: 1 }}>
                      <Text style={st.name} numberOfLines={1}>{r.name}</Text>
                      <Text style={st.key}>{r.key}</Text>
                    </View>
                    <View style={[st.pill, { backgroundColor: h.bg }]}><Text style={[st.pillText, { color: h.fg }]}>{h.l}</Text></View>
                  </View>
                  <View style={st.stats}>
                    <View style={st.stat}><Text style={st.statVal}>{hrs(r.hoursInPeriod)}</Text><Text style={st.statLbl}>Hours</Text></View>
                    <View style={st.stat}><Text style={st.statVal}>{money(r.spentInPeriod)}</Text><Text style={st.statLbl}>Cost</Text></View>
                    <View style={st.stat}><Text style={st.statVal}>{r.tasksDone}/{r.tasksTotal}</Text><Text style={st.statLbl}>Done</Text></View>
                    <View style={st.stat}><Text style={[st.statVal, r.overdue > 0 && { color: '#DC2626' }]}>{r.overdue}</Text><Text style={st.statLbl}>Overdue</Text></View>
                  </View>
                  {used != null && (
                    <View style={{ gap: 4 }}>
                      <View style={st.bar}><View style={[st.barFill, { width: `${used}%`, backgroundColor: used >= 100 ? '#DC2626' : used >= 85 ? '#D97706' : '#16A34A' }]} /></View>
                      <Text style={st.meta}>Budget used {money(r.spent)} of {money(r.budget)} ({used}%)</Text>
                    </View>
                  )}
                  <View style={st.row}>
                    {r.leadAvatar ? <Image source={{ uri: r.leadAvatar }} style={st.av} /> : <View style={[st.av, { backgroundColor: '#CBD5E1' }]} />}
                    <Text style={[st.meta, { flex: 1 }]} numberOfLines={1}>{r.lead}</Text>
                    {!!r.deadline && (
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                        <CalendarRange size={11} color={r.slipDays ? '#DC2626' : '#94A3B8'} />
                        <Text style={[st.meta, !!r.slipDays && { color: '#DC2626' }]}>{day(r.deadline)}{r.slipDays ? ` · ${r.slipDays}d late` : ''}</Text>
                      </View>
                    )}
                    <ChevronRight size={15} color="#CBD5E1" />
                  </View>
                </TouchableOpacity>
              );
            })}
          </>
        )}
      </ScrollView>
    </AppScreen>
  );
}

const st = StyleSheet.create({
  periods: { flexDirection: 'row', backgroundColor: 'rgba(255,255,255,0.16)', borderRadius: 12, padding: 3, marginBottom: 4 },
  period: { flex: 1, height: 32, borderRadius: 9, alignItems: 'center', justifyContent: 'center' },
  periodOn: { backgroundColor: '#fff' },
  periodText: { fontSize: 12, fontWeight: '600', color: '#DBEAFE' },
  periodTextOn: { color: '#1373E5' },
  kpiGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 14 },
  kpi: { width: '48.5%', backgroundColor: '#fff', borderRadius: 14, borderWidth: 1, borderColor: '#E8EDF4', padding: 12, gap: 4 },
  kpiIcon: { width: 28, height: 28, borderRadius: 8, alignItems: 'center', justifyContent: 'center' },
  kpiVal: { fontSize: 16, fontWeight: '700', color: '#0F172A' },
  kpiLbl: { fontSize: 11.5, color: '#64748B' },
  warn: { fontSize: 12, color: '#B45309', backgroundColor: '#FFFBEB', borderRadius: 10, padding: 10, marginTop: 8 },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 5, height: 32, paddingHorizontal: 11, borderRadius: 999, backgroundColor: '#fff', borderWidth: 1, borderColor: '#E2E8F0' },
  chipOn: { backgroundColor: '#EAF2FE', borderColor: '#1373E5' },
  chipText: { fontSize: 12, fontWeight: '500', color: '#475569' },
  chipTextOn: { color: '#1373E5', fontWeight: '600' },
  dot: { width: 7, height: 7, borderRadius: 4 },
  card: { backgroundColor: '#fff', borderRadius: 14, borderWidth: 1, borderColor: '#E8EDF4', padding: 12, marginBottom: 8, gap: 10 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  name: { fontSize: 14, fontWeight: '600', color: '#0F172A' },
  key: { fontSize: 11, color: '#1373E5', fontWeight: '600', marginTop: 1 },
  pill: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 999 },
  pillText: { fontSize: 10.5, fontWeight: '600' },
  stats: { flexDirection: 'row', backgroundColor: '#F8FAFC', borderRadius: 10, paddingVertical: 8 },
  stat: { flex: 1, alignItems: 'center' },
  statVal: { fontSize: 13, fontWeight: '700', color: '#0F172A' },
  statLbl: { fontSize: 10.5, color: '#64748B', marginTop: 1 },
  bar: { height: 5, borderRadius: 3, backgroundColor: '#EEF2F7', overflow: 'hidden' },
  barFill: { height: 5, borderRadius: 3 },
  meta: { fontSize: 11.5, color: '#64748B' },
  av: { width: 20, height: 20, borderRadius: 10 },
  empty: { alignItems: 'center', gap: 8, paddingVertical: 40 },
  emptyText: { fontSize: 13, color: '#64748B', textAlign: 'center' },
});
