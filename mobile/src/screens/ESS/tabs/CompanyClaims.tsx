import React, { useCallback, useState } from 'react';
import { View, Text, StyleSheet, FlatList, TouchableOpacity, TextInput, Modal, ScrollView, Image, Alert, ActivityIndicator, Linking, RefreshControl } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { Search, ChevronDown, Check, X, IndianRupee, Clock, CheckCircle2, Wallet, Receipt, Store, FolderKanban, Calendar } from 'lucide-react-native';
import { apiClient } from '../../../api/apiClient';
import { Avatar } from '../../../components/PersonSheet';

/**
 * Everyone's expense claims, as on the web (Payroll → Expense Claims) for
 * people the server says may decide claims: finance roles and anyone on the
 * Expense claims approval list. Nobody may approve their own claim; the
 * server enforces that and a rejection needs a reason.
 */
const ST: Record<string, [string, string, string]> = {
  PENDING: ['Pending', '#FEF3C7', '#B45309'],
  APPROVED: ['Approved', '#DCFCE7', '#15803D'],
  REJECTED: ['Rejected', '#FEE2E2', '#B91C1C'],
  PAID: ['Paid', '#E0E7FF', '#4338CA'],
};
const inr = (n: number) => `₹${Math.round(Number(n) || 0).toLocaleString('en-IN')}`;
const dt = (d?: string) => (d ? new Date(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '—');
const err = (e: any, f: string) => { const m = e?.response?.data?.message; return Array.isArray(m) ? m.join(', ') : m || f; };

export default function CompanyClaims({ viewDd }: { viewDd: React.ReactNode }) {
  const [rows, setRows] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('');
  const [cat, setCat] = useState('');
  const [open, setOpen] = useState<'' | 'status' | 'cat'>('');
  const [sel, setSel] = useState<any | null>(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    apiClient.get('/payroll/expenses').then(r => setRows(r.data || [])).catch(() => setRows([]))
      .finally(() => { setLoading(false); setRefreshing(false); });
  }, []);
  useFocusEffect(useCallback(() => { load(); }, [load]));

  const cats = Array.from(new Set(rows.map(r => r.category).filter(Boolean))).sort();
  const list = rows.filter(r => {
    if (status && r.status !== status) return false;
    if (cat && r.category !== cat) return false;
    const e = r.employee || {};
    const t = `${e.firstName} ${e.lastName} ${r.title} ${r.purchasedFrom || ''} ${r.projectName || ''} ${r.projectCode || ''}`.toLowerCase();
    return !q || t.includes(q.toLowerCase());
  });
  const sum = (s?: string) => rows.filter(r => !s || r.status === s);
  const total = (a: any[]) => a.reduce((t, r) => t + (Number(r.amount) || 0), 0);

  const setStatusTo = (next: string) => {
    if (!sel) return;
    if (next === 'REJECTED' && !reason.trim()) { Alert.alert('Reason needed', 'Write why the claim is rejected.'); return; }
    const label = ST[next][0].toLowerCase();
    Alert.alert(`Mark ${label}?`, `${sel.title} · ${inr(sel.amount)}`, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Yes', onPress: async () => {
        setBusy(true);
        try {
          await apiClient.put(`/payroll/expenses/${sel.id}/status`, { status: next, ...(next === 'REJECTED' ? { rejectionReason: reason.trim() } : {}) });
          setSel(null); setReason(''); load();
        } catch (e) { Alert.alert('Could not update', err(e, 'Please try again.')); }
        finally { setBusy(false); }
      } },
    ]);
  };

  const Dd = ({ k, label }: { k: 'status' | 'cat'; label: string }) => (
    <TouchableOpacity style={s.dd} onPress={() => setOpen(open === k ? '' : k)} activeOpacity={0.8}>
      <Text style={s.ddText} numberOfLines={1}>{label}</Text><ChevronDown size={14} color="#64748B" />
    </TouchableOpacity>
  );
  const opts: [string, string][] = open === 'status'
    ? [['', 'All statuses'], ...Object.entries(ST).map(([k, v]) => [k, v[0]] as [string, string])]
    : [['', 'All categories'], ...cats.map(c => [c, c] as [string, string])];

  const header = (
    <View>
      <View style={s.kGrid}>
        {([
          ['Total claims', rows, IndianRupee, '#1373E5', '#EAF2FE'],
          ['Pending', sum('PENDING'), Clock, '#B45309', '#FEF3C7'],
          ['Approved', sum('APPROVED'), CheckCircle2, '#15803D', '#DCFCE7'],
          ['Paid', sum('PAID'), Wallet, '#4338CA', '#E0E7FF'],
        ] as const).map(([l, a, Icon, c, bg]) => (
          <TouchableOpacity key={l} style={s.kTile} activeOpacity={0.8}
            onPress={() => setStatus(l === 'Total claims' ? '' : l.toUpperCase())}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7, marginBottom: 4 }}>
              <View style={[s.kIco, { backgroundColor: bg }]}><Icon size={13} color={c} /></View>
              <Text style={s.kLabel}>{l}</Text>
            </View>
            <Text style={[s.kValue, l !== 'Total claims' && { color: c }]} numberOfLines={1} adjustsFontSizeToFit>{inr(total(a as any[]))}</Text>
            <Text style={s.kSub}>{(a as any[]).length} claim{(a as any[]).length === 1 ? '' : 's'}</Text>
          </TouchableOpacity>
        ))}
      </View>
      <View style={{ flexDirection: 'row', gap: 8, marginBottom: 8, zIndex: 6 }}>
        <View style={s.search}><Search size={15} color="#94A3B8" />
          <TextInput style={s.searchIn} value={q} onChangeText={setQ} placeholder="Search" placeholderTextColor="#94A3B8" />
        </View>
        {viewDd}
      </View>
      <View style={{ flexDirection: 'row', gap: 8, marginBottom: 8 }}>
        <Dd k="status" label={status ? ST[status][0] : 'All statuses'} />
        <Dd k="cat" label={cat || 'All categories'} />
      </View>
      {!!open && (
        <View style={s.list}>
          {opts.map(([v, l]) => {
            const on = (open === 'status' ? status : cat) === v;
            return (
              <TouchableOpacity key={v || 'all'} style={s.item} onPress={() => { open === 'status' ? setStatus(v) : setCat(v); setOpen(''); }}>
                <Text style={[s.itemText, on && { color: '#1373E5', fontWeight: '700' }]}>{l}</Text>{on && <Check size={14} color="#1373E5" />}
              </TouchableOpacity>
            );
          })}
        </View>
      )}
      <Text style={s.count}>Showing {list.length} of {rows.length}</Text>
    </View>
  );

  const e = sel?.employee || {};
  const img = !!sel?.receiptUrl && /\.(jpg|jpeg|png|gif|webp)/i.test(sel.receiptUrl);
  return (
    <View style={{ flex: 1 }}>
      <FlatList
        data={loading ? [] : list}
        keyExtractor={r => String(r.id)}
        ListHeaderComponent={header}
        contentContainerStyle={{ padding: 16, paddingBottom: 120 }}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); load(); }} colors={['#1373E5']} />}
        ListEmptyComponent={loading ? <ActivityIndicator style={{ marginTop: 30 }} color="#1373E5" /> : (
          <View style={s.emptyCard}>
            <View style={s.emptyIco}><Receipt size={22} color="#1373E5" /></View>
            <Text style={s.emptyTitle}>{rows.length ? 'Nothing matches' : 'No expense claims yet'}</Text>
            <Text style={s.emptyText}>{rows.length ? 'Try another filter.' : 'Claims people raise show up here.'}</Text>
          </View>
        )}
        renderItem={({ item: r }) => {
          const [l, bg, fg] = ST[r.status] || ST.PENDING;
          const em = r.employee || {};
          return (
            <TouchableOpacity style={s.card} onPress={() => { setSel(r); setReason(''); }} activeOpacity={0.75}>
              <Avatar person={em} size={40} />
              <View style={{ flex: 1, gap: 2 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                  <Text style={[s.name, { flexShrink: 1 }]} numberOfLines={1}>{`${em.firstName || ''} ${em.lastName || ''}`.trim()}</Text>
                  <Text style={[s.pill, { backgroundColor: bg, color: fg }]}>{l}</Text>
                </View>
                <Text style={s.sub} numberOfLines={1}>{r.title}</Text>
                <Text style={s.meta} numberOfLines={1}>{[r.category, dt(r.purchaseDate || r.createdAt)].filter(Boolean).join(' · ')}</Text>
              </View>
              <Text style={s.amt}>{inr(r.amount)}</Text>
            </TouchableOpacity>
          );
        }}
      />

      <Modal visible={!!sel} transparent animationType="slide" onRequestClose={() => { if (!busy) setSel(null); }}>
        <View style={s.overlay}>
          <View style={s.sheet}>
            <View style={s.grab} />
            <View style={s.head}>
              <Avatar person={e} size={44} />
              <View style={{ flex: 1 }}>
                <Text style={s.sheetTitle} numberOfLines={1}>{`${e.firstName || ''} ${e.lastName || ''}`.trim()}</Text>
                <Text style={s.sub} numberOfLines={1}>{[e.designation?.name, e.department?.name].filter(Boolean).join(' · ')}</Text>
              </View>
              <TouchableOpacity style={s.close} onPress={() => setSel(null)} disabled={busy}><X size={18} color="#334155" /></TouchableOpacity>
            </View>
            {!!sel && (
              <ScrollView contentContainerStyle={{ paddingHorizontal: 16, gap: 12, paddingBottom: 12 }} keyboardShouldPersistTaps="handled">
                <View style={s.amtBox}>
                  <Text style={s.kLabel}>{sel.title}</Text>
                  <Text style={s.bigAmt}>{inr(sel.amount)}</Text>
                  <Text style={[s.pill, { backgroundColor: (ST[sel.status] || ST.PENDING)[1], color: (ST[sel.status] || ST.PENDING)[2] }]}>{(ST[sel.status] || ST.PENDING)[0]}</Text>
                </View>
                <View style={s.grid}>
                  {[[Receipt, 'Category', sel.category], [Calendar, 'Purchase date', dt(sel.purchaseDate)], [Store, 'Bought from', sel.purchasedFrom], [FolderKanban, 'Project', [sel.projectCode, sel.projectName].filter(Boolean).join(' · ')], [Clock, 'Claimed on', dt(sel.createdAt)]]
                    .filter(([, , v]) => !!v).map(([Icon, l, v]: any) => (
                      <View key={l} style={s.row}><Icon size={14} color="#64748B" /><Text style={s.rowL}>{l}</Text><Text style={s.rowV} numberOfLines={2}>{v}</Text></View>
                    ))}
                </View>
                {!!sel.description && <Text style={s.note}>{sel.description}</Text>}
                {!!sel.rejectionReason && <Text style={[s.note, { backgroundColor: '#FEF2F2', color: '#B91C1C' }]}>Rejected: {sel.rejectionReason}</Text>}
                {!!sel.receiptUrl && (img
                  ? <TouchableOpacity onPress={() => Linking.openURL(sel.receiptUrl)}><Image source={{ uri: sel.receiptUrl }} style={s.receipt} resizeMode="cover" /></TouchableOpacity>
                  : <Text style={s.link} onPress={() => Linking.openURL(sel.receiptUrl)}>Open receipt</Text>)}
                {sel.status === 'PENDING' && (
                  <TextInput style={s.input} value={reason} onChangeText={setReason} placeholder="Reason (needed to reject)" placeholderTextColor="#94A3B8" multiline />
                )}
              </ScrollView>
            )}
            {!!sel && (
              <View style={s.foot}>
                {sel.status === 'PENDING' && <Btn label="Reject" ghost onPress={() => setStatusTo('REJECTED')} busy={busy} />}
                {sel.status === 'PENDING' && <Btn label="Approve" onPress={() => setStatusTo('APPROVED')} busy={busy} />}
                {sel.status === 'APPROVED' && <Btn label="Mark paid" onPress={() => setStatusTo('PAID')} busy={busy} />}
                {(sel.status === 'REJECTED' || sel.status === 'PAID') && <Btn label="Close" ghost onPress={() => setSel(null)} busy={busy} />}
              </View>
            )}
          </View>
        </View>
      </Modal>
    </View>
  );
}

const Btn = ({ label, onPress, busy, ghost }: any) => (
  <TouchableOpacity style={[s.btn, ghost ? s.btnGhost : s.btnPrimary, busy && { opacity: 0.6 }]} disabled={busy} onPress={onPress}>
    <Text style={[s.btnText, ghost && { color: '#334155' }]}>{label}</Text>
  </TouchableOpacity>
);

const s = StyleSheet.create({
  kGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 12 },
  kTile: { width: '48.4%', backgroundColor: '#FFF', borderRadius: 14, borderWidth: 1, borderColor: '#E8EDF4', paddingHorizontal: 12, paddingVertical: 10 },
  kIco: { width: 24, height: 24, borderRadius: 8, alignItems: 'center', justifyContent: 'center' },
  kLabel: { fontSize: 11.5, color: '#64748B', fontWeight: '600' },
  kValue: { fontSize: 18, fontWeight: '800', color: '#0F172A' },
  kSub: { fontSize: 10.5, color: '#94A3B8' },
  search: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: '#FFF', borderRadius: 12, borderWidth: 1, borderColor: '#E2E8F0', paddingHorizontal: 12, height: 40 },
  searchIn: { flex: 1, fontSize: 13, color: '#0F172A', padding: 0 },
  dd: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', backgroundColor: '#FFF', borderRadius: 12, borderWidth: 1, borderColor: '#E2E8F0', paddingHorizontal: 10, height: 38 },
  ddText: { flex: 1, fontSize: 13, color: '#0F172A', fontWeight: '600' },
  list: { backgroundColor: '#FFF', borderRadius: 12, borderWidth: 1, borderColor: '#E8EDF4', paddingVertical: 4, marginBottom: 8 },
  item: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 14, paddingVertical: 9 },
  itemText: { fontSize: 13, color: '#334155' },
  count: { fontSize: 11.5, color: '#64748B', marginBottom: 8 },
  card: { flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: '#FFF', borderRadius: 14, borderWidth: 1, borderColor: '#E8EDF4', padding: 12, marginBottom: 8 },
  name: { fontSize: 13.5, fontWeight: '700', color: '#0F172A' },
  sub: { fontSize: 12, color: '#475569' },
  meta: { fontSize: 11, color: '#94A3B8' },
  amt: { fontSize: 15, fontWeight: '800', color: '#0F172A' },
  pill: { fontSize: 10.5, fontWeight: '700', paddingHorizontal: 7, paddingVertical: 2, borderRadius: 999, overflow: 'hidden', alignSelf: 'flex-start' },
  emptyCard: { backgroundColor: '#FFF', borderRadius: 16, borderWidth: 1, borderColor: '#E8EDF4', alignItems: 'center', paddingVertical: 26, paddingHorizontal: 20, gap: 6 },
  emptyIco: { width: 48, height: 48, borderRadius: 24, backgroundColor: '#EAF2FE', alignItems: 'center', justifyContent: 'center', marginBottom: 4 },
  emptyTitle: { fontSize: 15, fontWeight: '700', color: '#0F172A' },
  emptyText: { fontSize: 12.5, color: '#64748B', textAlign: 'center' },
  overlay: { flex: 1, backgroundColor: 'rgba(15,23,42,0.4)', justifyContent: 'flex-end' },
  sheet: { backgroundColor: '#F8FAFC', borderTopLeftRadius: 22, borderTopRightRadius: 22, maxHeight: '90%', paddingBottom: 24 },
  grab: { alignSelf: 'center', width: 40, height: 4, borderRadius: 2, backgroundColor: '#E2E8F0', marginVertical: 8 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 16, paddingBottom: 10 },
  sheetTitle: { fontSize: 16, fontWeight: '700', color: '#0F172A' },
  close: { width: 34, height: 34, borderRadius: 17, backgroundColor: '#EEF2F7', alignItems: 'center', justifyContent: 'center' },
  amtBox: { alignItems: 'center', gap: 4, backgroundColor: '#EAF2FE', borderRadius: 12, padding: 14 },
  bigAmt: { fontSize: 24, fontWeight: '800', color: '#0F172A' },
  grid: { backgroundColor: '#FFF', borderRadius: 12, borderWidth: 1, borderColor: '#E8EDF4', padding: 12, gap: 10 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  rowL: { fontSize: 12, color: '#64748B', width: 96 },
  rowV: { flex: 1, fontSize: 13, color: '#0F172A', fontWeight: '600', textAlign: 'right' },
  note: { fontSize: 12.5, color: '#334155', backgroundColor: '#FFF', borderRadius: 10, padding: 10, borderWidth: 1, borderColor: '#E8EDF4' },
  receipt: { width: '100%', height: 180, borderRadius: 12 },
  link: { fontSize: 13, color: '#1373E5', fontWeight: '600' },
  input: { minHeight: 60, borderWidth: 1, borderColor: '#E2E8F0', borderRadius: 12, padding: 10, fontSize: 13, color: '#0F172A', backgroundColor: '#FFF', textAlignVertical: 'top' },
  foot: { flexDirection: 'row', gap: 8, paddingHorizontal: 16, paddingTop: 10, borderTopWidth: 1, borderTopColor: '#E8EDF4' },
  btn: { flex: 1, height: 42, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  btnPrimary: { backgroundColor: '#1373E5' },
  btnGhost: { backgroundColor: '#FFF', borderWidth: 1, borderColor: '#E2E8F0' },
  btnText: { color: '#FFF', fontSize: 14, fontWeight: '600' },
});
