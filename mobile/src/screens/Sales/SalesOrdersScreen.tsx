import React, { useCallback, useMemo, useState } from 'react';
import { View, Text, StyleSheet, FlatList, TouchableOpacity, TextInput, ActivityIndicator, Alert, Modal, ScrollView, RefreshControl } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { Search, X, ShoppingBag, CheckCircle2, Truck, Ban, RotateCcw } from 'lucide-react-native';
import AppScreen from '../../components/AppScreen';
import BlueHeader, { HEADER_OVERLAP } from '../../components/BlueHeader';
import { apiClient } from '../../api/apiClient';

/**
 * 11 Dec 2026: Sales Orders (web: /sales/orders). List with search and status
 * filters, order details with items, and the web's status moves: confirm,
 * deliver, cancel, rental returned. Orders are created from Quotations / POS.
 * Access: menu access to Sales → Orders (the server checks every call).
 */
interface Item { id: number; description: string; quantity: number; unitPrice: number; total: number }
interface Order {
  id: number; orderNumber: string; client?: { name: string } | null; date: string; total: number; currency?: string; status: string;
  isRental?: boolean; rentalStatus?: string | null; rentalEndDate?: string | null; items?: Item[];
}
const FLOW: Record<string, string[]> = { DRAFT: ['CONFIRMED', 'CANCELLED'], PENDING_APPROVAL: ['CONFIRMED', 'CANCELLED'], CONFIRMED: ['DELIVERED', 'CANCELLED'], DELIVERED: [], CANCELLED: [] };
const TONE: Record<string, { bg: string; fg: string }> = {
  DRAFT: { bg: '#F1F5F9', fg: '#475569' }, PENDING_APPROVAL: { bg: '#FEF3C7', fg: '#B45309' }, CONFIRMED: { bg: '#DBEAFE', fg: '#1D4ED8' },
  DELIVERED: { bg: '#DCFCE7', fg: '#15803D' }, CANCELLED: { bg: '#FEE2E2', fg: '#B91C1C' },
};
const label = (v?: string | null) => { const t = String(v || '').replace(/_/g, ' ').toLowerCase(); return t ? t[0].toUpperCase() + t.slice(1) : '—'; };
const money = (n: number, cur?: string) => `${!cur || cur === 'INR' ? '₹' : `${cur} `}${Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
const day = (v?: string | null) => (v ? new Date(v).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '—');
const errMsg = (e: any) => { const m = e?.response?.data?.message; return Array.isArray(m) ? m.join(', ') : m || 'Please try again.'; };

export default function SalesOrdersScreen() {
  const [rows, setRows] = useState<Order[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [denied, setDenied] = useState(false);
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('');
  const [open, setOpen] = useState<Order | null>(null);
  const [busy, setBusy] = useState<number | null>(null);

  const load = useCallback(async () => {
    try { const { data } = await apiClient.get('/sales/orders'); setRows(Array.isArray(data) ? data : data?.data || []); setDenied(false); }
    catch (e: any) { if (e?.response?.status === 403) setDenied(true); else Alert.alert('Could not load orders', errMsg(e)); }
    finally { setLoading(false); setRefreshing(false); }
  }, []);
  useFocusEffect(useCallback(() => { load(); }, [load]));

  const shown = useMemo(() => {
    const t = q.trim().toLowerCase();
    return rows.filter((o) => (!status || o.status === status) && (!t || `${o.orderNumber} ${o.client?.name || ''}`.toLowerCase().includes(t)));
  }, [rows, q, status]);
  const count = (s: string) => rows.filter((o) => o.status === s).length;
  const value = rows.filter((o) => o.status !== 'CANCELLED').reduce((n, o) => n + Number(o.total || 0), 0);

  const apply = (u: Order) => { setRows((rs) => rs.map((o) => (o.id === u.id ? { ...o, ...u } : o))); setOpen((cur) => (cur && cur.id === u.id ? { ...cur, ...u } : cur)); };
  const move = (o: Order, to: string) => {
    const go = async () => {
      setBusy(o.id);
      try { const { data } = await apiClient.patch(`/sales/orders/${o.id}/status`, { status: to }); apply(data); }
      catch (e) { Alert.alert('Could not update the order', errMsg(e)); } finally { setBusy(null); }
    };
    if (to === 'CANCELLED') Alert.alert(`Cancel ${o.orderNumber}?`, 'This cannot be undone.', [{ text: 'Keep order', style: 'cancel' }, { text: 'Cancel order', style: 'destructive', onPress: go }]);
    else Alert.alert(to === 'CONFIRMED' ? `Confirm ${o.orderNumber}?` : `Mark ${o.orderNumber} delivered?`, o.client?.name || '', [{ text: 'Not now', style: 'cancel' }, { text: to === 'CONFIRMED' ? 'Confirm' : 'Delivered', onPress: go }]);
  };
  const returned = (o: Order) => Alert.alert('Mark rental returned?', `${o.orderNumber} · ${o.client?.name || ''}`, [
    { text: 'Not now', style: 'cancel' },
    { text: 'Returned', onPress: async () => {
      setBusy(o.id);
      try { const { data } = await apiClient.patch(`/sales/orders/${o.id}/return`, {}); apply(data); }
      catch (e) { Alert.alert('Could not mark returned', errMsg(e)); } finally { setBusy(null); }
    } },
  ]);

  const Actions = ({ o }: { o: Order }) => {
    const next = FLOW[o.status] || [];
    const canReturn = o.isRental && o.status === 'DELIVERED' && o.rentalStatus !== 'RETURNED';
    if (!next.length && !canReturn) return null;
    if (busy === o.id) return <ActivityIndicator color="#1373E5" style={{ alignSelf: 'flex-start', marginTop: 6 }} />;
    return (
      <View style={s.acts}>
        {next.map((to) => (
          <TouchableOpacity key={to} style={[s.act, to === 'CANCELLED' ? s.actDanger : s.actMain]} onPress={() => move(o, to)}>
            {to === 'CONFIRMED' ? <CheckCircle2 size={14} color="#fff" /> : to === 'DELIVERED' ? <Truck size={14} color="#fff" /> : <Ban size={14} color="#B91C1C" />}
            <Text style={[s.actText, to !== 'CANCELLED' && { color: '#fff' }]}>{to === 'CONFIRMED' ? 'Confirm' : to === 'DELIVERED' ? 'Mark delivered' : 'Cancel'}</Text>
          </TouchableOpacity>
        ))}
        {canReturn && <TouchableOpacity style={[s.act, s.actLight]} onPress={() => returned(o)}><RotateCcw size={14} color="#0E7490" /><Text style={[s.actText, { color: '#0E7490' }]}>Mark returned</Text></TouchableOpacity>}
      </View>
    );
  };

  const header = (
    <>
      <BlueHeader back title="Sales Orders" subtitle={`${rows.length} order${rows.length === 1 ? '' : 's'} · ${money(value)}`} bleed={16} />
      <View style={[s.card, { marginTop: -HEADER_OVERLAP }]}>
        <View style={s.search}>
          <Search size={16} color="#94A3B8" />
          <TextInput style={s.searchInput} value={q} onChangeText={setQ} placeholder="Search order number or client" placeholderTextColor="#94A3B8" />
          {!!q && <TouchableOpacity onPress={() => setQ('')}><X size={16} color="#94A3B8" /></TouchableOpacity>}
        </View>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
          {['', 'DRAFT', 'PENDING_APPROVAL', 'CONFIRMED', 'DELIVERED', 'CANCELLED'].map((v) => (
            <TouchableOpacity key={v || 'all'} style={[s.chip, status === v && s.chipOn]} onPress={() => setStatus(v)}>
              <Text style={[s.chipText, status === v && s.chipTextOn]}>{v ? label(v) : 'All'} {v ? count(v) : rows.length}</Text>
            </TouchableOpacity>
          ))}
        </ScrollView>
      </View>
      {loading && <ActivityIndicator style={{ marginTop: 24 }} color="#1373E5" />}
    </>
  );

  if (denied) return (
    <AppScreen hideHeader>
      <View style={{ paddingHorizontal: 16 }}><BlueHeader back title="Sales Orders" bleed={16} overlap={false} /></View>
      <Text style={[s.empty, { color: '#B91C1C' }]}>You do not have access to Sales Orders. Ask the Super Admin.</Text>
    </AppScreen>
  );

  const subtotal = (o: Order) => (o.items || []).reduce((n, i) => n + Number(i.total || 0), 0);
  return (
    <AppScreen hideHeader>
      <FlatList
        data={loading ? [] : shown}
        keyExtractor={(o) => String(o.id)}
        ListHeaderComponent={header}
        contentContainerStyle={s.list}
        keyboardShouldPersistTaps="handled"
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); load(); }} />}
        ListEmptyComponent={loading ? undefined : <Text style={s.empty}>{rows.length ? 'No orders match.' : 'No sales orders yet. They are created from Quotations and POS.'}</Text>}
        renderItem={({ item: o }) => {
          const t = TONE[o.status] || TONE.DRAFT;
          return (
            <TouchableOpacity style={s.item} activeOpacity={0.85} onPress={() => setOpen(o)}>
              <View style={s.row}>
                <View style={s.ico}><ShoppingBag size={18} color="#1373E5" /></View>
                <View style={{ flex: 1 }}>
                  <Text style={s.name} numberOfLines={1}>{o.client?.name || 'No client'}</Text>
                  <Text style={s.sub}>{o.orderNumber} · {day(o.date)}</Text>
                </View>
                <View style={{ alignItems: 'flex-end', gap: 4 }}>
                  <Text style={s.total}>{money(o.total, o.currency)}</Text>
                  <View style={[s.pill, { backgroundColor: t.bg }]}><Text style={[s.pillText, { color: t.fg }]}>{label(o.status)}</Text></View>
                </View>
              </View>
              {o.isRental && <Text style={s.sub}>Rental · {label(o.rentalStatus)}{o.rentalEndDate ? ` · until ${day(o.rentalEndDate)}` : ''}</Text>}
              <Actions o={o} />
            </TouchableOpacity>
          );
        }}
      />

      {!!open && (
        <Modal visible transparent animationType="slide" onRequestClose={() => setOpen(null)}>
          <View style={s.wrap}>
            <View style={s.sheet}>
              <View style={s.row}>
                <View style={{ flex: 1 }}>
                  <Text style={s.sheetTitle}>{open.orderNumber}</Text>
                  <Text style={s.sub}>{open.client?.name || 'No client'} · {day(open.date)}</Text>
                </View>
                <TouchableOpacity style={s.close} onPress={() => setOpen(null)}><X size={18} color="#475569" /></TouchableOpacity>
              </View>
              <View style={[s.pill, { alignSelf: 'flex-start', marginTop: 8, backgroundColor: (TONE[open.status] || TONE.DRAFT).bg }]}>
                <Text style={[s.pillText, { color: (TONE[open.status] || TONE.DRAFT).fg }]}>{label(open.status)}</Text>
              </View>
              {open.isRental && <Text style={[s.sub, { marginTop: 6 }]}>Rental · {label(open.rentalStatus)}{open.rentalEndDate ? ` · until ${day(open.rentalEndDate)}` : ''}</Text>}
              <Text style={s.section}>Items</Text>
              <ScrollView style={{ maxHeight: 360 }}>
                {(open.items || []).length ? open.items!.map((i) => (
                  <View key={i.id} style={s.line}>
                    <View style={{ flex: 1 }}>
                      <Text style={s.lineName}>{i.description}</Text>
                      <Text style={s.sub}>{i.quantity} × {money(i.unitPrice, open.currency)}</Text>
                    </View>
                    <Text style={s.lineTotal}>{money(i.total, open.currency)}</Text>
                  </View>
                )) : <Text style={s.empty}>No items on this order.</Text>}
              </ScrollView>
              <View style={s.sum}><Text style={s.sub}>Items subtotal</Text><Text style={s.lineName}>{money(subtotal(open), open.currency)}</Text></View>
              <View style={s.sum}><Text style={s.sumLabel}>Total</Text><Text style={s.sumValue}>{money(open.total, open.currency)}</Text></View>
              <Actions o={open} />
            </View>
          </View>
        </Modal>
      )}
    </AppScreen>
  );
}

const s = StyleSheet.create({
  list: { paddingHorizontal: 16, paddingBottom: 120, gap: 10 },
  card: { backgroundColor: '#FFF', borderRadius: 18, padding: 12, borderWidth: 1, borderColor: '#E2E8F0', gap: 10, marginBottom: 2 },
  search: { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: '#F8FAFC', borderWidth: 1, borderColor: '#E2E8F0', borderRadius: 12, paddingHorizontal: 12, height: 44 },
  searchInput: { flex: 1, fontSize: 14, color: '#0F172A', paddingVertical: 0 },
  chip: { paddingHorizontal: 12, paddingVertical: 6, borderRadius: 999, borderWidth: 1, borderColor: '#E2E8F0', backgroundColor: '#FFF' },
  chipOn: { backgroundColor: '#EFF6FF', borderColor: '#2563EB' },
  chipText: { fontSize: 12, fontWeight: '600', color: '#64748B' },
  chipTextOn: { color: '#1D4ED8' },
  item: { backgroundColor: '#FFF', borderRadius: 16, borderWidth: 1, borderColor: '#E2E8F0', padding: 12, gap: 6 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  ico: { width: 38, height: 38, borderRadius: 10, backgroundColor: '#EFF6FF', alignItems: 'center', justifyContent: 'center' },
  name: { fontSize: 14, fontWeight: '700', color: '#0F172A' },
  sub: { fontSize: 12, color: '#64748B' },
  total: { fontSize: 14, fontWeight: '700', color: '#0F172A' },
  pill: { paddingHorizontal: 8, paddingVertical: 2, borderRadius: 999 },
  pillText: { fontSize: 11, fontWeight: '700' },
  acts: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 4 },
  act: { flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 12, height: 34, borderRadius: 10 },
  actMain: { backgroundColor: '#1373E5' },
  actDanger: { backgroundColor: '#FEF2F2', borderWidth: 1, borderColor: '#FECACA' },
  actLight: { backgroundColor: '#ECFEFF', borderWidth: 1, borderColor: '#A5F3FC' },
  actText: { fontSize: 13, fontWeight: '600', color: '#B91C1C' },
  empty: { textAlign: 'center', color: '#64748B', fontSize: 14, paddingVertical: 30, paddingHorizontal: 20 },
  wrap: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(15,23,42,0.5)' },
  sheet: { backgroundColor: '#fff', borderTopLeftRadius: 22, borderTopRightRadius: 22, padding: 18, paddingBottom: 28, maxHeight: '90%' },
  sheetTitle: { fontSize: 16, fontWeight: '700', color: '#0F172A' },
  close: { width: 34, height: 34, borderRadius: 10, backgroundColor: '#F1F5F9', alignItems: 'center', justifyContent: 'center' },
  section: { fontSize: 11, fontWeight: '700', color: '#64748B', marginTop: 16, marginBottom: 4, letterSpacing: 0.4, textTransform: 'uppercase' },
  line: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: '#F1F5F9' },
  lineName: { fontSize: 13, fontWeight: '600', color: '#0F172A' },
  lineTotal: { fontSize: 13, fontWeight: '700', color: '#0F172A' },
  sum: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingTop: 10 },
  sumLabel: { fontSize: 15, fontWeight: '700', color: '#0F172A' },
  sumValue: { fontSize: 18, fontWeight: '700', color: '#0F172A' },
});
