import React, { useCallback, useMemo, useState } from 'react';
import { useFocusEffect } from '@react-navigation/native';
import { View, Text, FlatList, RefreshControl, ActivityIndicator, TouchableOpacity, TextInput, Alert } from 'react-native';
import { Search, X, ChevronLeft, ChevronRight, ChevronDown, ChevronUp } from 'lucide-react-native';
import AppScreen from '../../components/AppScreen';
import BlueHeader, { HEADER_OVERLAP } from '../../components/BlueHeader';
import { apiClient } from '../../api/apiClient';
import { theme } from '../../theme/theme';
import { reportStyles as s } from './WorkReportScreen';

/**
 * WFH Report on mobile (Phase 2, 16 Dec 2026), HR and admins like the web:
 * each person's work-from-home days for a month, with a cancel for days given by mistake.
 */
type Day = { id: number; date: string; status: string; source?: string; reason?: string; reviewNote?: string };
type Person = { employee: any; approved: number; pending: number; rejected: number; assigned: number; days: Day[] };
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const name = (e: any) => `${e?.firstName || ''} ${e?.lastName || ''}`.trim();
const STATUS: Record<string, { label: string; style: any }> = {
  APPROVED: { label: 'Approved', style: s.pillGreen },
  PENDING_MANAGER: { label: 'With manager', style: s.pillAmber },
  PENDING_HR: { label: 'With HR', style: s.pillAmber },
  REJECTED: { label: 'Rejected', style: s.pillRed },
};

export default function WfhReportScreen() {
  const now = new Date();
  const [month, setMonth] = useState(now.getMonth() + 1);
  const [year, setYear] = useState(now.getFullYear());
  const [data, setData] = useState<{ limit: number; totals: any; people: Person[] } | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState<number | null>(null);

  const load = useCallback(async () => {
    try {
      setError('');
      const { data: d } = await apiClient.get('/wfh/report', { params: { month, year } });
      setData(d);
    } catch (e: any) {
      setData(null);
      setError(e?.response?.data?.message || 'Could not load the WFH report.');
    } finally { setLoading(false); setRefreshing(false); }
  }, [month, year]);
  useFocusEffect(useCallback(() => { load(); }, [load]));

  const step = (by: number) => {
    const d = new Date(year, month - 1 + by, 1);
    setMonth(d.getMonth() + 1); setYear(d.getFullYear()); setLoading(true);
  };
  const people = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (data?.people || []).filter((p) => !q || `${name(p.employee)} ${p.employee?.employeeCode || ''} ${p.employee?.department?.name || ''}`.toLowerCase().includes(q));
  }, [data, query]);

  const cancelDay = (d: Day, who: string) => {
    Alert.alert('Cancel this WFH day?', `${who} · ${new Date(d.date).toLocaleDateString('en-IN', { day: '2-digit', month: 'short' })}`, [
      { text: 'Keep', style: 'cancel' },
      { text: 'Cancel day', style: 'destructive', onPress: async () => {
        try { await apiClient.post(`/wfh/${d.id}/admin-cancel`, {}); load(); }
        catch (e: any) { Alert.alert('Could not cancel', e?.response?.data?.message || 'Please try again.'); }
      } },
    ]);
  };

  const t = data?.totals || {};
  const header = (
    <View>
      <BlueHeader title="WFH report" subtitle={`${MONTHS[month - 1]} ${year} · limit ${data?.limit ?? '–'} a month`} crumb="Reports" back bleed={16}>
        <View style={[s.tabs, { flexDirection: 'row', alignItems: 'center' }]}>
          <TouchableOpacity style={s.tab} onPress={() => step(-1)}><ChevronLeft size={16} color="#FFFFFF" /></TouchableOpacity>
          <View style={[s.tab, s.tabOn]}><Text style={[s.tabText, s.tabTextOn]}>{MONTHS[month - 1]} {year}</Text></View>
          <TouchableOpacity style={s.tab} onPress={() => step(1)}><ChevronRight size={16} color="#FFFFFF" /></TouchableOpacity>
        </View>
      </BlueHeader>
      <View style={[s.stats, { marginTop: -HEADER_OVERLAP + 8 }]}>
        {[['People', t.people ?? 0], ['Approved', t.approved ?? 0], ['Pending', t.pending ?? 0], ['Rejected', t.rejected ?? 0]].map(([l, v]) => (
          <View key={String(l)} style={s.stat}><Text style={s.statVal}>{String(v)}</Text><Text style={s.statLbl}>{String(l)}</Text></View>
        ))}
      </View>
      <View style={[s.searchBox, { marginBottom: 12 }]}>
        <Search size={18} color="#64748B" />
        <TextInput style={s.searchInput} value={query} onChangeText={setQuery} placeholder="Search person or department" placeholderTextColor="#94A3B8" />
        {query ? <TouchableOpacity onPress={() => setQuery('')}><X size={18} color="#64748B" /></TouchableOpacity> : null}
      </View>
    </View>
  );

  return (
    <AppScreen hideHeader showBottomNav>
      {loading ? <View style={[s.flex, s.page, s.pad]}>{header}<ActivityIndicator style={s.loader} color={theme.colors.primary} /></View> : (
        <FlatList
          data={people}
          keyExtractor={(p) => String(p.employee?.id)}
          ListHeaderComponent={header}
          style={s.page}
          contentContainerStyle={s.list}
          keyboardShouldPersistTaps="handled"
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); load(); }} />}
          ListEmptyComponent={<Text style={s.empty}>{error || 'No work from home this month.'}</Text>}
          renderItem={({ item: p }) => {
            const on = open === p.employee?.id;
            const over = data?.limit ? p.approved > data.limit : false;
            return (
              <TouchableOpacity style={s.card} activeOpacity={0.85} onPress={() => setOpen(on ? null : p.employee?.id)}>
                <View style={s.row}>
                  <View style={s.flex}>
                    <Text style={s.name} numberOfLines={1}>{name(p.employee)}</Text>
                    <Text style={s.meta} numberOfLines={1}>{[p.employee?.employeeCode, p.employee?.department?.name].filter(Boolean).join(' · ')}</Text>
                  </View>
                  <View style={s.right}>
                    <Text style={[s.hours, over && s.short]}>{p.approved}{data?.limit ? `/${data.limit}` : ''}</Text>
                    <Text style={s.meta}>approved</Text>
                  </View>
                  {on ? <ChevronUp size={18} color="#94A3B8" /> : <ChevronDown size={18} color="#94A3B8" />}
                </View>
                <View style={s.pills}>
                  {p.pending > 0 && <Text style={[s.pill, s.pillAmber]}>{p.pending} pending</Text>}
                  {p.rejected > 0 && <Text style={[s.pill, s.pillRed]}>{p.rejected} rejected</Text>}
                  {p.assigned > 0 && <Text style={s.pill}>{p.assigned} assigned by HR</Text>}
                  {over && <Text style={[s.pill, s.pillRed]}>Over the limit</Text>}
                </View>
                {on && (
                  <View style={s.more}>
                    {p.days.map((d) => {
                      const st = STATUS[d.status] || { label: d.status, style: null };
                      return (
                        <View key={d.id} style={[s.kv, { alignItems: 'center' }]}>
                          <View style={s.flex}>
                            <Text style={s.v}>{new Date(d.date).toLocaleDateString('en-IN', { weekday: 'short', day: '2-digit', month: 'short' })}</Text>
                            {d.reason ? <Text style={s.k} numberOfLines={2}>{d.reason}</Text> : null}
                          </View>
                          <Text style={[s.pill, st.style]}>{st.label}</Text>
                          {d.status === 'APPROVED' && (
                            <TouchableOpacity onPress={() => cancelDay(d, name(p.employee))} hitSlop={8}>
                              <Text style={{ color: '#B91C1C', fontSize: 12, fontWeight: '600', marginLeft: 10 }}>Cancel</Text>
                            </TouchableOpacity>
                          )}
                        </View>
                      );
                    })}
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
