import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { View, Text, FlatList, TouchableOpacity, TextInput, ActivityIndicator, RefreshControl, ScrollView, StyleSheet } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { Search, X, FileText, CheckCircle2, TrendingUp, Info } from 'lucide-react-native';
import AppScreen from '../../components/AppScreen';
import BlueHeader from '../../components/BlueHeader';
import AttendanceChips from '../../components/AttendanceChips';
import { Avatar } from '../../components/PersonSheet';
import { apiClient } from '../../api/apiClient';

/** Offer letters (web /recruitment/offer-letters): issued offers and budget decisions. */
type Offer = {
  id: number; applicationId: number; candidate: string; email: string; job: string; photoUrl: string | null;
  status: string; issuedAt: string; salary: number | null; budget: number | null;
  approvalStatus: string | null; approvalDecidedAt: string | null; approver: string | null;
};
const STATUS: Record<string, { l: string; bg: string; fg: string }> = {
  SENT: { l: 'Sent', bg: '#EAF2FE', fg: '#1373E5' },
  ACCEPTED: { l: 'Accepted', bg: '#DCFCE7', fg: '#15803D' },
  DECLINED: { l: 'Declined', bg: '#FEE2E2', fg: '#B91C1C' },
  DRAFT: { l: 'Generated', bg: '#F1F5F9', fg: '#475569' },
};
const money = (n: number | null) => (n == null ? '—' : `₹${Math.round(n).toLocaleString('en-IN')}`);
const day = (d: string) => new Date(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
const split = (n: string) => { const [firstName, ...r] = (n || '').split(' '); return { firstName, lastName: r.join(' ') }; };

export default function OfferLettersScreen() {
  const navigation = useNavigation<any>();
  const [offers, setOffers] = useState<Offer[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('ALL');
  const [over, setOver] = useState(false);

  const load = useCallback(async () => {
    setError('');
    try { const { data } = await apiClient.get('/recruitment/applications/offer-letters'); setOffers(data || []); }
    catch (e: any) { setError(e?.response?.data?.message || 'Could not load offer letters.'); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => { load(); }, [load]);

  const shown = useMemo(() => {
    const s = q.trim().toLowerCase();
    return offers.filter((o) => (status === 'ALL' || o.status === status) && (!over || o.budget !== null)
      && (!s || [o.candidate, o.email, o.job].some((x) => x?.toLowerCase().includes(s))));
  }, [offers, q, status, over]);
  const accepted = offers.filter((o) => o.status === 'ACCEPTED').length;
  const overCount = offers.filter((o) => o.budget !== null).length;

  const header = (
    <View>
      <BlueHeader back crumb="Recruitment" title="Offer letters" subtitle="Issued offers and budget decisions" overlap={false}>
        <View style={{ marginBottom: 4 }}><AttendanceChips group="recruitment" active="/recruitment/offer-letters" /></View>
      </BlueHeader>
      <View style={st.kpis}>
        {[
          { k: 'ALL', I: FileText, v: offers.length, l: 'Issued', c: '#1373E5', bg: '#EAF2FE', on: status === 'ALL' && !over, go: () => { setStatus('ALL'); setOver(false); } },
          { k: 'ACC', I: CheckCircle2, v: accepted, l: 'Accepted', c: '#16A34A', bg: '#DCFCE7', on: status === 'ACCEPTED' && !over, go: () => { setStatus('ACCEPTED'); setOver(false); } },
          { k: 'OVER', I: TrendingUp, v: overCount, l: 'Over budget', c: '#D97706', bg: '#FEF3C7', on: over && status === 'ALL', go: () => { setStatus('ALL'); setOver(true); } },
        ].map((k) => (
          <TouchableOpacity key={k.k} style={[st.kpi, k.on && { borderColor: k.c }]} onPress={k.go} activeOpacity={0.8}>
            <View style={[st.kpiIcon, { backgroundColor: k.bg }]}><k.I size={14} color={k.c} /></View>
            <Text style={st.kpiVal}>{k.v}</Text>
            <Text style={st.kpiLbl}>{k.l}</Text>
          </TouchableOpacity>
        ))}
      </View>
      <View style={st.search}>
        <Search size={15} color="#94A3B8" />
        <TextInput style={st.searchInput} value={q} onChangeText={setQ} placeholder="Search candidate, email or job" placeholderTextColor="#94A3B8" />
        {!!q && <TouchableOpacity hitSlop={8} onPress={() => setQ('')}><X size={15} color="#94A3B8" /></TouchableOpacity>}
      </View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6, paddingVertical: 10 }}>
        {['ALL', 'SENT', 'ACCEPTED', 'DECLINED', 'DRAFT'].map((k) => (
          <TouchableOpacity key={k} style={[st.chip, status === k && st.chipOn]} onPress={() => setStatus(k)}>
            <Text style={[st.chipText, status === k && st.chipTextOn]}>{k === 'ALL' ? 'All' : STATUS[k].l}</Text>
          </TouchableOpacity>
        ))}
      </ScrollView>
      <View style={st.note}><Info size={13} color="#64748B" /><Text style={st.noteText}>Budget decisions show the application as it is now, not when the letter was issued.</Text></View>
      <Text style={st.count}>Showing {shown.length} of {offers.length}</Text>
    </View>
  );

  return (
    <AppScreen hideHeader>
      {loading ? <ActivityIndicator color="#1373E5" style={{ marginTop: 80 }} /> : (
        <FlatList
          data={error ? [] : shown}
          keyExtractor={(o) => String(o.id)}
          ListHeaderComponent={header}
          contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 40 }}
          keyboardShouldPersistTaps="handled"
          refreshControl={<RefreshControl refreshing={false} onRefresh={load} />}
          ListEmptyComponent={<View style={st.empty}><FileText size={26} color="#94A3B8" /><Text style={st.emptyText}>{error || 'No offers match.'}</Text></View>}
          renderItem={({ item: o }) => {
            const s = STATUS[o.status] || STATUS.DRAFT;
            return (
              <TouchableOpacity style={st.card} activeOpacity={0.8} onPress={() => navigation.navigate('Candidates', { openApplicationId: o.applicationId })}>
                <View style={st.row}>
                  <Avatar person={{ id: o.applicationId, ...split(o.candidate), avatarUrl: o.photoUrl }} size={38} />
                  <View style={{ flex: 1 }}>
                    <Text style={st.name} numberOfLines={1}>{o.candidate}</Text>
                    <Text style={st.meta} numberOfLines={1}>{o.job}</Text>
                  </View>
                  <View style={[st.pill, { backgroundColor: s.bg }]}><Text style={[st.pillText, { color: s.fg }]}>{s.l}</Text></View>
                </View>
                <View style={st.stats}>
                  <View style={st.stat}><Text style={st.statVal}>{money(o.salary)}</Text><Text style={st.statLbl}>Offer</Text></View>
                  {o.budget != null && <View style={st.stat}><Text style={st.statVal}>{money(o.budget)}</Text><Text style={st.statLbl}>Approved budget</Text></View>}
                  <View style={st.stat}><Text style={st.statVal}>{day(o.issuedAt)}</Text><Text style={st.statLbl}>Issued</Text></View>
                </View>
                {!!o.approvalStatus && (
                  <Text style={st.meta}>Over-budget {o.approvalStatus.toLowerCase()}{o.approver ? ` by ${o.approver}` : ''}{o.approvalDecidedAt ? ` · ${day(o.approvalDecidedAt)}` : ''}</Text>
                )}
              </TouchableOpacity>
            );
          }}
        />
      )}
    </AppScreen>
  );
}

const st = StyleSheet.create({
  kpis: { flexDirection: 'row', gap: 8, marginTop: 14 },
  kpi: { flex: 1, backgroundColor: '#fff', borderRadius: 14, borderWidth: 1, borderColor: '#E8EDF4', padding: 10, gap: 3 },
  kpiIcon: { width: 26, height: 26, borderRadius: 8, alignItems: 'center', justifyContent: 'center' },
  kpiVal: { fontSize: 16, fontWeight: '700', color: '#0F172A' },
  kpiLbl: { fontSize: 11, color: '#64748B' },
  search: { flexDirection: 'row', alignItems: 'center', gap: 8, height: 42, borderRadius: 12, borderWidth: 1, borderColor: '#E2E8F0', backgroundColor: '#fff', paddingHorizontal: 12, marginTop: 12 },
  searchInput: { flex: 1, fontSize: 14, color: '#0F172A', padding: 0 },
  chip: { height: 32, paddingHorizontal: 12, borderRadius: 999, backgroundColor: '#fff', borderWidth: 1, borderColor: '#E2E8F0', justifyContent: 'center' },
  chipOn: { backgroundColor: '#EAF2FE', borderColor: '#1373E5' },
  chipText: { fontSize: 12, fontWeight: '500', color: '#475569' },
  chipTextOn: { color: '#1373E5', fontWeight: '600' },
  note: { flexDirection: 'row', gap: 6, backgroundColor: '#F8FAFC', borderRadius: 10, padding: 10 },
  noteText: { flex: 1, fontSize: 11.5, color: '#64748B' },
  count: { fontSize: 12, color: '#64748B', marginVertical: 10 },
  card: { backgroundColor: '#fff', borderRadius: 14, borderWidth: 1, borderColor: '#E8EDF4', padding: 12, marginBottom: 8, gap: 10 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  name: { fontSize: 14, fontWeight: '600', color: '#0F172A' },
  meta: { fontSize: 11.5, color: '#64748B' },
  pill: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 999 },
  pillText: { fontSize: 10.5, fontWeight: '600' },
  stats: { flexDirection: 'row', backgroundColor: '#F8FAFC', borderRadius: 10, paddingVertical: 8 },
  stat: { flex: 1, alignItems: 'center' },
  statVal: { fontSize: 12.5, fontWeight: '700', color: '#0F172A' },
  statLbl: { fontSize: 10.5, color: '#64748B', marginTop: 1 },
  empty: { alignItems: 'center', gap: 8, paddingVertical: 40 },
  emptyText: { fontSize: 13, color: '#64748B', textAlign: 'center' },
});
