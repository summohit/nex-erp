import React, { useCallback, useMemo, useState } from 'react';
import { useFocusEffect } from '@react-navigation/native';
import { View, Text, StyleSheet, FlatList, RefreshControl, ActivityIndicator, TouchableOpacity, TextInput, ScrollView } from 'react-native';
import { Search, X, ChevronDown, ChevronUp } from 'lucide-react-native';
import AppScreen from '../../components/AppScreen';
import BlueHeader, { HEADER_OVERLAP } from '../../components/BlueHeader';
import { apiClient } from '../../api/apiClient';
import { theme } from '../../theme/theme';

/**
 * Work Report on mobile (Phase 2, 16 Dec 2026), Super Admin only like the web:
 * per person hours, tasks, tickets, evidence and problems for a day range.
 * View only; the Excel export stays on the web.
 */
type Row = {
  id: number; code: string; name: string; designation: string; department: string; manager: string;
  present: number; leave: number; noClockIn: number; hours: number; avgHours: number; shortHours: number;
  tasks: number; tickets: number; evidence: number; comments: number; problems: number; overdue: number;
};
type Preset = 'TODAY' | 'YESTERDAY' | 'WEEK' | 'MONTH';
const PRESETS: { key: Preset; label: string }[] = [
  { key: 'TODAY', label: 'Today' }, { key: 'YESTERDAY', label: 'Yesterday' }, { key: 'WEEK', label: 'This week' }, { key: 'MONTH', label: 'This month' },
];
const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
function range(p: Preset) {
  const t = new Date(); t.setHours(0, 0, 0, 0);
  if (p === 'YESTERDAY') { const y = new Date(t); y.setDate(t.getDate() - 1); return { from: ymd(y), to: ymd(y) }; }
  if (p === 'WEEK') { const m = new Date(t); m.setDate(t.getDate() - ((t.getDay() + 6) % 7)); return { from: ymd(m), to: ymd(t) }; }
  if (p === 'MONTH') return { from: ymd(new Date(t.getFullYear(), t.getMonth(), 1)), to: ymd(t) };
  return { from: ymd(t), to: ymd(t) };
}
const h = (n?: number) => `${(Number(n) || 0).toFixed(1)}h`;
type Sort = 'hours' | 'short' | 'problems' | 'name';
const SORTS: { key: Sort; label: string }[] = [
  { key: 'hours', label: 'Most hours' }, { key: 'short', label: 'Short hours' }, { key: 'problems', label: 'Problems' }, { key: 'name', label: 'Name' },
];

export default function WorkReportScreen() {
  const [preset, setPreset] = useState<Preset>('TODAY');
  const [rows, setRows] = useState<Row[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<Sort>('hours');
  const [open, setOpen] = useState<number | null>(null);

  const load = useCallback(async () => {
    try {
      setError('');
      const { data } = await apiClient.get('/work-report', { params: range(preset) });
      setRows(data?.rows || []);
    } catch (e: any) {
      setRows([]);
      setError(e?.response?.data?.message || 'Could not load the work report.');
    } finally { setLoading(false); setRefreshing(false); }
  }, [preset]);
  useFocusEffect(useCallback(() => { load(); }, [load]));

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    const l = rows.filter((r) => !q || `${r.name} ${r.code} ${r.department} ${r.manager}`.toLowerCase().includes(q));
    return l.sort((a, b) => sort === 'name' ? a.name.localeCompare(b.name)
      : sort === 'short' ? b.shortHours - a.shortHours
      : sort === 'problems' ? (b.problems + b.overdue) - (a.problems + a.overdue)
      : b.hours - a.hours);
  }, [rows, query, sort]);
  const totals = useMemo(() => ({
    hours: rows.reduce((n, r) => n + (r.hours || 0), 0),
    present: rows.reduce((n, r) => n + (r.present || 0), 0),
    tasks: rows.reduce((n, r) => n + (r.tasks || 0), 0),
    problems: rows.reduce((n, r) => n + (r.problems || 0), 0),
  }), [rows]);

  const header = (
    <View>
      <BlueHeader title="Work report" subtitle={`${rows.length} people · ${h(totals.hours)} logged`} crumb="Reports" back bleed={16}>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.tabs}>
          {PRESETS.map((p) => (
            <TouchableOpacity key={p.key} onPress={() => { setPreset(p.key); setLoading(true); }} style={[s.tab, preset === p.key && s.tabOn]}>
              <Text style={[s.tabText, preset === p.key && s.tabTextOn]}>{p.label}</Text>
            </TouchableOpacity>
          ))}
        </ScrollView>
      </BlueHeader>
      <View style={[s.stats, { marginTop: -HEADER_OVERLAP + 8 }]}>
        {[['Hours', h(totals.hours)], ['Present', String(totals.present)], ['Tasks', String(totals.tasks)], ['Problems', String(totals.problems)]].map(([l, v]) => (
          <View key={l} style={s.stat}><Text style={s.statVal}>{v}</Text><Text style={s.statLbl}>{l}</Text></View>
        ))}
      </View>
      <View style={s.searchBox}>
        <Search size={18} color="#64748B" />
        <TextInput style={s.searchInput} value={query} onChangeText={setQuery} placeholder="Search person, department, manager" placeholderTextColor="#94A3B8" />
        {query ? <TouchableOpacity onPress={() => setQuery('')}><X size={18} color="#64748B" /></TouchableOpacity> : null}
      </View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.chips}>
        {SORTS.map((o) => (
          <TouchableOpacity key={o.key} onPress={() => setSort(o.key)} style={[s.chip, sort === o.key && s.chipOn]}>
            <Text style={[s.chipText, sort === o.key && s.chipTextOn]}>{o.label}</Text>
          </TouchableOpacity>
        ))}
      </ScrollView>
    </View>
  );

  return (
    <AppScreen hideHeader showBottomNav>
      {loading ? <View style={[s.flex, s.page, s.pad]}>{header}<ActivityIndicator style={s.loader} color={theme.colors.primary} /></View> : (
        <FlatList
          data={shown}
          keyExtractor={(r) => String(r.id)}
          ListHeaderComponent={header}
          style={s.page}
          contentContainerStyle={s.list}
          keyboardShouldPersistTaps="handled"
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); load(); }} />}
          ListEmptyComponent={<Text style={s.empty}>{error || 'No work logged in this period.'}</Text>}
          renderItem={({ item: r }) => {
            const on = open === r.id;
            return (
              <TouchableOpacity style={s.card} activeOpacity={0.85} onPress={() => setOpen(on ? null : r.id)}>
                <View style={s.row}>
                  <View style={s.flex}>
                    <Text style={s.name} numberOfLines={1}>{r.name}</Text>
                    <Text style={s.meta} numberOfLines={1}>{[r.code, r.department].filter(Boolean).join(' · ')}</Text>
                  </View>
                  <View style={s.right}>
                    <Text style={[s.hours, r.shortHours > 0 && s.short]}>{h(r.hours)}</Text>
                    {r.shortHours > 0 && <Text style={s.shortTxt}>{h(r.shortHours)} short</Text>}
                  </View>
                  {on ? <ChevronUp size={18} color="#94A3B8" /> : <ChevronDown size={18} color="#94A3B8" />}
                </View>
                <View style={s.pills}>
                  <Text style={s.pill}>{r.tasks} tasks</Text>
                  <Text style={s.pill}>{r.tickets} tickets</Text>
                  <Text style={s.pill}>{r.evidence} evidence</Text>
                  {r.problems > 0 && <Text style={[s.pill, s.pillRed]}>{r.problems} problems</Text>}
                  {r.overdue > 0 && <Text style={[s.pill, s.pillAmber]}>{r.overdue} overdue</Text>}
                </View>
                {on && (
                  <View style={s.more}>
                    {[
                      ['Manager', r.manager || '—'], ['Designation', r.designation || '—'],
                      ['Present days', String(r.present)], ['Leave', String(r.leave)], ['No clock-in', String(r.noClockIn)],
                      ['Average a day', h(r.avgHours)], ['Comments', String(r.comments)],
                    ].map(([k, v]) => (
                      <View key={k} style={s.kv}><Text style={s.k}>{k}</Text><Text style={s.v}>{v}</Text></View>
                    ))}
                  </View>
                )}
              </TouchableOpacity>
            );
          }}
        />
      )}
    </AppScreen>
  );
}

export const reportStyles = StyleSheet.create({
  flex: { flex: 1 },
  page: { backgroundColor: '#F4F7FB' },
  pad: { paddingHorizontal: 16 },
  list: { paddingHorizontal: 16, paddingBottom: 120 },
  loader: { marginTop: 40 },
  tabs: { gap: 8, paddingTop: 12, paddingRight: 8 },
  tab: { paddingHorizontal: 14, paddingVertical: 7, borderRadius: 999, backgroundColor: 'rgba(255,255,255,0.16)' },
  tabOn: { backgroundColor: '#FFFFFF' },
  tabText: { color: '#FFFFFF', fontSize: 13, fontWeight: '600' },
  tabTextOn: { color: theme.colors.primary },
  stats: { flexDirection: 'row', backgroundColor: '#FFFFFF', borderRadius: 14, paddingVertical: 14, shadowColor: '#0F172A', shadowOpacity: 0.08, shadowRadius: 12, shadowOffset: { width: 0, height: 4 }, elevation: 3 },
  stat: { flex: 1, alignItems: 'center' },
  statVal: { fontSize: 18, fontWeight: '700', color: '#0F172A' },
  statLbl: { fontSize: 12, color: '#64748B', marginTop: 2 },
  searchBox: { flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: '#FFFFFF', borderRadius: 12, paddingHorizontal: 12, height: 44, marginTop: 12, borderWidth: 1, borderColor: '#E2E8F0' },
  searchInput: { flex: 1, fontSize: 14, color: '#0F172A', paddingVertical: 0 },
  chips: { gap: 8, paddingVertical: 12 },
  chip: { paddingHorizontal: 12, paddingVertical: 6, borderRadius: 999, backgroundColor: '#FFFFFF', borderWidth: 1, borderColor: '#E2E8F0' },
  chipOn: { backgroundColor: '#EFF6FF', borderColor: '#93C5FD' },
  chipText: { fontSize: 12, color: '#475569', fontWeight: '600' },
  chipTextOn: { color: '#1D4ED8' },
  card: { backgroundColor: '#FFFFFF', borderRadius: 14, padding: 14, marginBottom: 8, borderWidth: 1, borderColor: '#E2E8F0' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  name: { fontSize: 14, fontWeight: '600', color: '#0F172A' },
  meta: { fontSize: 12, color: '#64748B', marginTop: 2 },
  right: { alignItems: 'flex-end' },
  hours: { fontSize: 16, fontWeight: '700', color: '#0F172A' },
  short: { color: '#B45309' },
  shortTxt: { fontSize: 11, color: '#B45309' },
  pills: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 10 },
  pill: { fontSize: 11, fontWeight: '600', color: '#475569', backgroundColor: '#F1F5F9', borderRadius: 999, paddingHorizontal: 8, paddingVertical: 3, overflow: 'hidden' },
  pillRed: { color: '#B91C1C', backgroundColor: '#FEE2E2' },
  pillAmber: { color: '#B45309', backgroundColor: '#FEF3C7' },
  pillGreen: { color: '#047857', backgroundColor: '#D1FAE5' },
  more: { marginTop: 12, borderTopWidth: 1, borderTopColor: '#F1F5F9', paddingTop: 10, gap: 6 },
  kv: { flexDirection: 'row', justifyContent: 'space-between' },
  k: { fontSize: 12, color: '#64748B' },
  v: { fontSize: 12, color: '#0F172A', fontWeight: '600' },
  empty: { textAlign: 'center', color: '#64748B', marginTop: 40, fontSize: 14 },
});
const s = reportStyles;
