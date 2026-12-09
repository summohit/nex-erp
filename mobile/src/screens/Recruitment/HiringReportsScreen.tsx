import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { View, Text, ScrollView, TouchableOpacity, ActivityIndicator, RefreshControl, StyleSheet } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { FileText, Briefcase, UserCheck, Clock, AlertCircle, ChevronRight } from 'lucide-react-native';
import AppScreen from '../../components/AppScreen';
import BlueHeader from '../../components/BlueHeader';
import AttendanceChips from '../../components/AttendanceChips';
import { Avatar } from '../../components/PersonSheet';
import { apiClient } from '../../api/apiClient';

/** Hiring reports (web /recruitment/reports): totals, pipeline per job, recruiters. */
const STAGES: [string, string, string][] = [
  ['APPLIED', 'Applied', '#94A3B8'], ['SCREENING', 'Screening', '#0EA5E9'], ['INTERVIEW', 'Interview', '#6366F1'],
  ['OFFERED', 'Offered', '#D97706'], ['HIRED', 'Hired', '#16A34A'], ['REJECTED', 'Rejected', '#DC2626'],
];
const hired = (p: any) => (p?.HIRED || 0) + (p?.ONBOARDED || 0);
const split = (n: string) => { const [firstName, ...r] = (n || '').split(' '); return { firstName, lastName: r.join(' ') }; };

export default function HiringReportsScreen() {
  const navigation = useNavigation<any>();
  const [d, setD] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [filter, setFilter] = useState<'ALL' | 'HIRED' | 'OFFERED' | 'REJECTED'>('ALL');

  const load = useCallback(async () => {
    setError('');
    try { const { data } = await apiClient.get('/recruitment/applications/analytics/hiring-reports'); setD(data); }
    catch (e: any) { setError(e?.response?.data?.message || 'Could not load hiring reports.'); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => { load(); }, [load]);

  const jobs: any[] = d?.perJob || [];
  const k = useMemo(() => {
    const apps = jobs.reduce((n, j) => n + (j.total || 0), 0);
    const h = jobs.reduce((n, j) => n + hired(j.pipeline), 0);
    return { apps, jobs: jobs.length, hires: h, conv: apps ? Math.round((h / apps) * 100) : 0, avg: d?.averageTimeToHireDays };
  }, [jobs, d]);
  const shown = jobs.filter((j) => filter === 'ALL' || (filter === 'HIRED' ? hired(j.pipeline) > 0 : (j.pipeline?.[filter] || 0) > 0))
    .sort((a, b) => (b.total || 0) - (a.total || 0));

  return (
    <AppScreen hideHeader>
      <ScrollView contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 40 }} refreshControl={<RefreshControl refreshing={false} onRefresh={load} />}>
        <BlueHeader back crumb="Recruitment" title="Hiring reports" subtitle="Pipeline, hires and recruiters" overlap={false}>
          <View style={{ marginBottom: 4 }}><AttendanceChips group="recruitment" active="/recruitment/reports" /></View>
        </BlueHeader>
        {loading ? <ActivityIndicator color="#1373E5" style={{ marginTop: 40 }} /> : error ? (
          <View style={st.empty}><AlertCircle size={26} color="#94A3B8" /><Text style={st.emptyText}>{error}</Text></View>
        ) : (
          <>
            <View style={st.grid}>
              {[
                { I: FileText, v: k.apps, l: 'Applications', c: '#4F46E5', bg: '#EEF2FF' },
                { I: Briefcase, v: k.jobs, l: 'Jobs', c: '#1373E5', bg: '#EAF2FE' },
                { I: UserCheck, v: k.hires, l: `Hired · ${k.conv}%`, c: '#16A34A', bg: '#DCFCE7' },
                { I: Clock, v: k.avg != null ? `${Math.round(k.avg)}d` : '—', l: 'Avg time to hire', c: '#D97706', bg: '#FEF3C7' },
              ].map((x) => (
                <View key={x.l} style={st.kpi}>
                  <View style={[st.kpiIcon, { backgroundColor: x.bg }]}><x.I size={14} color={x.c} /></View>
                  <Text style={st.kpiVal}>{x.v}</Text>
                  <Text style={st.kpiLbl}>{x.l}</Text>
                </View>
              ))}
            </View>
            {!!d?.timeToHireNote && <Text style={st.hint}>{d.timeToHireNote}</Text>}

            <Text style={st.section}>Pipeline by job</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6, paddingBottom: 10 }}>
              {(['ALL', 'HIRED', 'OFFERED', 'REJECTED'] as const).map((f) => (
                <TouchableOpacity key={f} style={[st.chip, filter === f && st.chipOn]} onPress={() => setFilter(f)}>
                  <Text style={[st.chipText, filter === f && st.chipTextOn]}>{f === 'ALL' ? 'All jobs' : `With ${f.toLowerCase()}`}</Text>
                </TouchableOpacity>
              ))}
            </ScrollView>
            {shown.length === 0 ? <Text style={st.emptyText}>No jobs here.</Text> : shown.map((j) => (
              <TouchableOpacity key={j.jobId} style={st.card} activeOpacity={0.8} onPress={() => navigation.navigate('JobDetail', { jobId: j.jobId })}>
                <View style={st.row}>
                  <View style={{ flex: 1 }}>
                    <Text style={st.name} numberOfLines={1}>{j.jobTitle}</Text>
                    <Text style={st.meta} numberOfLines={1}>{[j.department, j.branch].filter(Boolean).join(' · ') || '—'}</Text>
                  </View>
                  <Text style={st.total}>{j.total}</Text>
                  <ChevronRight size={15} color="#CBD5E1" />
                </View>
                <View style={st.bar}>
                  {STAGES.map(([key, , c]) => {
                    const n = key === 'HIRED' ? hired(j.pipeline) : j.pipeline?.[key] || 0;
                    return n > 0 ? <View key={key} style={{ flex: n, backgroundColor: c }} /> : null;
                  })}
                </View>
                <View style={st.legend}>
                  {STAGES.map(([key, l, c]) => {
                    const n = key === 'HIRED' ? hired(j.pipeline) : j.pipeline?.[key] || 0;
                    return n > 0 ? <View key={key} style={st.leg}><View style={[st.dot, { backgroundColor: c }]} /><Text style={st.meta}>{l} {n}</Text></View> : null;
                  })}
                </View>
              </TouchableOpacity>
            ))}

            {(d?.perRecruiter || []).length > 0 && <Text style={st.section}>Recruiters</Text>}
            {(d?.perRecruiter || []).map((r: any, i: number) => (
              <View key={i} style={[st.card, st.row]}>
                <Avatar person={{ id: i, ...split(r.recruiterName), avatarUrl: r.avatarUrl }} size={34} />
                <View style={{ flex: 1 }}>
                  <Text style={st.name} numberOfLines={1}>{r.recruiterName}</Text>
                  <Text style={st.meta} numberOfLines={1}>{r.designation || r.email || ''}</Text>
                </View>
                <View style={{ alignItems: 'flex-end' }}>
                  <Text style={st.total}>{r.hired ?? 0}<Text style={st.meta}> / {r.total ?? 0}</Text></Text>
                  <Text style={st.meta}>hired / handled</Text>
                </View>
              </View>
            ))}
          </>
        )}
      </ScrollView>
    </AppScreen>
  );
}

const st = StyleSheet.create({
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 14 },
  kpi: { width: '48.5%', backgroundColor: '#fff', borderRadius: 14, borderWidth: 1, borderColor: '#E8EDF4', padding: 12, gap: 4 },
  kpiIcon: { width: 28, height: 28, borderRadius: 8, alignItems: 'center', justifyContent: 'center' },
  kpiVal: { fontSize: 18, fontWeight: '700', color: '#0F172A' },
  kpiLbl: { fontSize: 11.5, color: '#64748B' },
  hint: { fontSize: 11.5, color: '#64748B', marginTop: 8 },
  section: { fontSize: 14, fontWeight: '700', color: '#0F172A', marginTop: 18, marginBottom: 8 },
  chip: { height: 32, paddingHorizontal: 12, borderRadius: 999, backgroundColor: '#fff', borderWidth: 1, borderColor: '#E2E8F0', justifyContent: 'center' },
  chipOn: { backgroundColor: '#EAF2FE', borderColor: '#1373E5' },
  chipText: { fontSize: 12, fontWeight: '500', color: '#475569' },
  chipTextOn: { color: '#1373E5', fontWeight: '600' },
  card: { backgroundColor: '#fff', borderRadius: 14, borderWidth: 1, borderColor: '#E8EDF4', padding: 12, marginBottom: 8, gap: 10 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  name: { fontSize: 14, fontWeight: '600', color: '#0F172A' },
  meta: { fontSize: 11.5, color: '#64748B' },
  total: { fontSize: 15, fontWeight: '700', color: '#0F172A' },
  bar: { flexDirection: 'row', height: 8, borderRadius: 4, overflow: 'hidden', backgroundColor: '#EEF2F7' },
  legend: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 12, rowGap: 4 },
  leg: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  dot: { width: 7, height: 7, borderRadius: 4 },
  empty: { alignItems: 'center', gap: 8, paddingVertical: 40 },
  emptyText: { fontSize: 13, color: '#64748B', textAlign: 'center' },
});
