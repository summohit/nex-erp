import React, { useCallback, useMemo, useState } from 'react';
import { View, Text, StyleSheet, FlatList, TouchableOpacity, TextInput, ActivityIndicator, Alert, Modal, ScrollView, RefreshControl } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Search, X, FileText, CheckCircle2, Ban, Download } from 'lucide-react-native';
import AppScreen from '../../components/AppScreen';
import BlueHeader, { HEADER_OVERLAP } from '../../components/BlueHeader';
import { apiClient } from '../../api/apiClient';
import { downloadPdf } from '../../api/payrollService';

/**
 * 12 Dec 2026: Quotations (web: /sales/quotations), view and approve.
 * List with search and status chips, details with items and totals, the PDF,
 * Approve (when approval is pending, as on the web) and Reject (the web's
 * status move to REJECTED). Creating, editing, revising, converting and
 * emailing stay on the website. Access: Sales → Quotations (server checks).
 */
interface Item { id: number; description: string; quantity: number; unitPrice: number; total: number }
interface Quote {
  id: number; quoteNumber: string; date: string; validUntil?: string; subtotal: number; tax: number; taxRate?: number; total: number; currency?: string;
  status: string; approvalStatus?: string; notes?: string | null; billingCompanyName?: string | null;
  client?: { name: string } | null; lead?: { title?: string; companyName?: string | null } | null; items?: Item[];
  approvedBy?: { employee?: { firstName: string; lastName?: string } } | null;
}
const REJECTABLE = ['DRAFT', 'PENDING_APPROVAL', 'SENT'];
const TONE: Record<string, { bg: string; fg: string }> = {
  DRAFT: { bg: '#F1F5F9', fg: '#475569' }, PENDING_APPROVAL: { bg: '#FEF3C7', fg: '#B45309' }, SENT: { bg: '#DBEAFE', fg: '#1D4ED8' },
  ACCEPTED: { bg: '#DCFCE7', fg: '#15803D' }, REJECTED: { bg: '#FEE2E2', fg: '#B91C1C' }, SUPERSEDED: { bg: '#F1F5F9', fg: '#94A3B8' },
};
const label = (v?: string | null) => { const t = String(v || '').replace(/_/g, ' ').toLowerCase(); return t ? t[0].toUpperCase() + t.slice(1) : '—'; };
const money = (n: number, cur?: string) => `${!cur || cur === 'INR' ? '₹' : `${cur} `}${Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
const day = (v?: string | null) => (v ? new Date(v).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '—');
const errMsg = (e: any) => { const m = e?.response?.data?.message; return Array.isArray(m) ? m.join(', ') : m || 'Please try again.'; };
const who = (q: Quote) => q.client?.name || q.billingCompanyName || q.lead?.companyName || q.lead?.title || 'No client';
const pending = (q: Quote) => q.approvalStatus === 'PENDING';

export default function QuotationsScreen() {
  const insets = useSafeAreaInsets();
  const [rows, setRows] = useState<Quote[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [denied, setDenied] = useState(false);
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('');
  const [open, setOpen] = useState<Quote | null>(null);
  const [busy, setBusy] = useState<number | null>(null);

  const load = useCallback(async () => {
    try {
      const { data } = await apiClient.get('/sales/quotations');
      const list: Quote[] = Array.isArray(data) ? data : data?.data || [];
      setRows(list); setDenied(false);
      setOpen((cur) => (cur ? list.find((x) => x.id === cur.id) || null : cur));
    } catch (e: any) { if (e?.response?.status === 403) setDenied(true); else Alert.alert('Could not load quotations', errMsg(e)); }
    finally { setLoading(false); setRefreshing(false); }
  }, []);
  useFocusEffect(useCallback(() => { load(); }, [load]));

  const shown = useMemo(() => {
    const t = q.trim().toLowerCase();
    return rows.filter((x) => (!status || (status === 'APPROVAL' ? pending(x) : x.status === status)) && (!t || `${x.quoteNumber} ${who(x)}`.toLowerCase().includes(t)));
  }, [rows, q, status]);
  const count = (v: string) => rows.filter((x) => (v === 'APPROVAL' ? pending(x) : x.status === v)).length;

  const run = async (x: Quote, fn: () => Promise<any>, fail: string) => {
    setBusy(x.id);
    try { await fn(); await load(); } catch (e) { Alert.alert(fail, errMsg(e)); } finally { setBusy(null); }
  };
  const approve = (x: Quote) => Alert.alert(`Approve ${x.quoteNumber}?`, `${who(x)} · ${money(x.total, x.currency)}`, [
    { text: 'Not now', style: 'cancel' },
    { text: 'Approve', onPress: () => run(x, () => apiClient.put(`/sales/quotations/${x.id}/approve`, {}), 'Could not approve') },
  ]);
  const reject = (x: Quote) => Alert.alert(`Reject ${x.quoteNumber}?`, 'It can be moved back to draft on the website.', [
    { text: 'Not now', style: 'cancel' },
    { text: 'Reject', style: 'destructive', onPress: () => run(x, () => apiClient.patch(`/sales/quotations/${x.id}/status`, { status: 'REJECTED' }), 'Could not reject') },
  ]);
  const pdf = (x: Quote) => run(x, () => downloadPdf(`/sales/quotations/${x.id}/pdf`, `${x.quoteNumber.replace(/[^A-Za-z0-9-_]/g, '_')}.pdf`), 'Could not open the PDF');

  const Actions = ({ x, withPdf }: { x: Quote; withPdf?: boolean }) => {
    const canReject = REJECTABLE.includes(x.status);
    if (!pending(x) && !canReject && !withPdf) return null;
    if (busy === x.id) return <ActivityIndicator color="#1373E5" style={{ alignSelf: 'flex-start', marginTop: 6 }} />;
    return (
      <View style={s.acts}>
        {pending(x) && <TouchableOpacity style={[s.act, s.actMain]} onPress={() => approve(x)}><CheckCircle2 size={14} color="#fff" /><Text style={[s.actText, { color: '#fff' }]}>Approve</Text></TouchableOpacity>}
        {canReject && <TouchableOpacity style={[s.act, s.actDanger]} onPress={() => reject(x)}><Ban size={14} color="#B91C1C" /><Text style={s.actText}>Reject</Text></TouchableOpacity>}
        {withPdf && <TouchableOpacity style={[s.act, s.actLight]} onPress={() => pdf(x)}><Download size={14} color="#0E7490" /><Text style={[s.actText, { color: '#0E7490' }]}>PDF</Text></TouchableOpacity>}
      </View>
    );
  };

  const header = (
    <>
      <BlueHeader back title="Quotations" subtitle={`${rows.length} quotation${rows.length === 1 ? '' : 's'} · ${count('APPROVAL')} awaiting approval`} bleed={16} />
      <View style={[s.card, { marginTop: -HEADER_OVERLAP }]}>
        <View style={s.search}>
          <Search size={16} color="#94A3B8" />
          <TextInput style={s.searchInput} value={q} onChangeText={setQ} placeholder="Search quote number or client" placeholderTextColor="#94A3B8" />
          {!!q && <TouchableOpacity onPress={() => setQ('')}><X size={16} color="#94A3B8" /></TouchableOpacity>}
        </View>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
          {['', 'APPROVAL', 'DRAFT', 'SENT', 'ACCEPTED', 'REJECTED'].map((v) => (
            <TouchableOpacity key={v || 'all'} style={[s.chip, status === v && s.chipOn]} onPress={() => setStatus(v)}>
              <Text style={[s.chipText, status === v && s.chipTextOn]}>{v === 'APPROVAL' ? 'Needs approval' : v ? label(v) : 'All'} {v ? count(v) : rows.length}</Text>
            </TouchableOpacity>
          ))}
        </ScrollView>
      </View>
      {loading && <ActivityIndicator style={{ marginTop: 24 }} color="#1373E5" />}
    </>
  );

  if (denied) return (
    <AppScreen hideHeader>
      <View style={{ paddingHorizontal: 16 }}><BlueHeader back title="Quotations" bleed={16} overlap={false} /></View>
      <Text style={[s.empty, { color: '#B91C1C' }]}>You do not have access to Quotations. Ask the Super Admin.</Text>
    </AppScreen>
  );

  const Pill = ({ x }: { x: Quote }) => {
    const t = pending(x) ? TONE.PENDING_APPROVAL : TONE[x.status] || TONE.DRAFT;
    return <View style={[s.pill, { backgroundColor: t.bg, alignSelf: 'flex-start' }]}><Text style={[s.pillText, { color: t.fg }]}>{pending(x) ? 'Needs approval' : label(x.status)}</Text></View>;
  };
  return (
    <AppScreen hideHeader>
      <FlatList
        data={loading ? [] : shown}
        keyExtractor={(x) => String(x.id)}
        ListHeaderComponent={header}
        contentContainerStyle={s.list}
        keyboardShouldPersistTaps="handled"
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); load(); }} />}
        ListEmptyComponent={loading ? undefined : <Text style={s.empty}>{rows.length ? 'No quotations match.' : 'No quotations yet. They are created on the website.'}</Text>}
        renderItem={({ item: x }) => (
          <TouchableOpacity style={s.item} activeOpacity={0.85} onPress={() => setOpen(x)}>
            <View style={s.row}>
              <View style={s.ico}><FileText size={18} color="#1373E5" /></View>
              <View style={{ flex: 1 }}>
                <Text style={s.name} numberOfLines={1}>{who(x)}</Text>
                <Text style={s.sub}>{x.quoteNumber} · {day(x.date)}</Text>
              </View>
              <View style={{ alignItems: 'flex-end', gap: 4 }}>
                <Text style={s.total}>{money(x.total, x.currency)}</Text>
                <Pill x={x} />
              </View>
            </View>
            <Actions x={x} />
          </TouchableOpacity>
        )}
      />

      {!!open && (
        <Modal visible transparent animationType="slide" onRequestClose={() => setOpen(null)}>
          <View style={s.wrap}>
            <View style={[s.sheet, { paddingBottom: 28 + insets.bottom }]}>
              <View style={s.row}>
                <View style={{ flex: 1 }}>
                  <Text style={s.sheetTitle}>{open.quoteNumber}</Text>
                  <Text style={s.sub}>{who(open)} · {day(open.date)}{open.validUntil ? ` · valid until ${day(open.validUntil)}` : ''}</Text>
                </View>
                <TouchableOpacity style={s.close} onPress={() => setOpen(null)}><X size={18} color="#475569" /></TouchableOpacity>
              </View>
              <View style={{ marginTop: 8 }}><Pill x={open} /></View>
              {open.approvalStatus === 'APPROVED' && open.approvedBy?.employee && (
                <Text style={[s.sub, { marginTop: 6 }]}>Approved by {open.approvedBy.employee.firstName} {open.approvedBy.employee.lastName || ''}</Text>
              )}
              <Text style={s.section}>Items</Text>
              <ScrollView style={{ maxHeight: 320 }}>
                {(open.items || []).length ? open.items!.map((i) => (
                  <View key={i.id} style={s.line}>
                    <View style={{ flex: 1 }}>
                      <Text style={s.lineName}>{i.description}</Text>
                      <Text style={s.sub}>{i.quantity} × {money(i.unitPrice, open.currency)}</Text>
                    </View>
                    <Text style={s.lineTotal}>{money(i.total ?? i.quantity * i.unitPrice, open.currency)}</Text>
                  </View>
                )) : <Text style={s.empty}>No items on this quotation.</Text>}
                {!!open.notes && <Text style={[s.sub, { marginTop: 10 }]}>{open.notes}</Text>}
              </ScrollView>
              <View style={s.sum}><Text style={s.sub}>Subtotal</Text><Text style={s.lineName}>{money(open.subtotal, open.currency)}</Text></View>
              <View style={s.sum}><Text style={s.sub}>Tax{open.taxRate ? ` (${open.taxRate}%)` : ''}</Text><Text style={s.lineName}>{money(open.tax, open.currency)}</Text></View>
              <View style={s.sum}><Text style={s.sumLabel}>Total</Text><Text style={s.sumValue}>{money(open.total, open.currency)}</Text></View>
              <Actions x={open} withPdf />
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
