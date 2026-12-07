import React, { useCallback, useEffect, useState } from 'react';
import { View, Text, TextInput, TouchableOpacity, StyleSheet, Alert, ActivityIndicator } from 'react-native';
import { Wallet } from 'lucide-react-native';
import { apiClient } from '../../api/apiClient';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const inr = (n?: number) => (n == null ? '' : `₹${Math.round(n).toLocaleString('en-IN')}`);
const STATUS: Record<string, { label: string; bg: string; fg: string }> = {
  PENDING: { label: 'Waiting for HR', bg: '#FEF3C7', fg: '#B45309' },
  APPROVED: { label: 'Approved', bg: '#DCFCE7', fg: '#15803D' },
  PAID: { label: 'Paid', bg: '#DBEAFE', fg: '#1D4ED8' },
  REJECTED: { label: 'Rejected', bg: '#FEE2E2', fg: '#B91C1C' },
};

/**
 * Year-end CL payout (same as the web's cl-payout card, 23 Nov 2026 decision):
 * in December an employee asks to be paid for unused Casual Leave; HR approves;
 * it is paid with the January salary. Hidden when the window is closed and
 * there is no request this year.
 */
export default function ClPayoutCard() {
  const [mine, setMine] = useState<any>(null);
  const [days, setDays] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    apiClient.get('/leaves/cl-payout/me')
      .then(({ data }) => {
        setMine(data);
        setDays((d) => (d === '' && data?.clLeft ? String(data.clLeft) : d));
      })
      .catch(() => setMine(null));
  }, []);
  useEffect(load, [load]);

  const open = (mine?.requests || []).find((r: any) => r.year === mine?.year && r.status !== 'CANCELLED') || null;
  if (!mine?.enabled || (!mine?.window && !open)) return null;

  const n = Number(days);
  const request = async () => {
    if (!(n > 0)) { Alert.alert('CL payout', 'Enter the days to be paid.'); return; }
    if (mine.clLeft != null && n > mine.clLeft) { Alert.alert('CL payout', `You have ${mine.clLeft} CL left.`); return; }
    setBusy(true);
    try {
      await apiClient.post('/leaves/cl-payout', { days: n, note: note.trim() || undefined });
      setNote('');
      Alert.alert('CL payout', 'Payout request sent to HR.');
      load();
    } catch (e: any) {
      Alert.alert('CL payout', e?.response?.data?.message || 'Could not send the request.');
    } finally { setBusy(false); }
  };
  const cancel = (id: number) => Alert.alert('Cancel this payout request?', undefined, [
    { text: 'Keep', style: 'cancel' },
    { text: 'Cancel request', style: 'destructive', onPress: async () => {
      try { await apiClient.post(`/leaves/cl-payout/${id}/cancel`, {}); load(); }
      catch (e: any) { Alert.alert('CL payout', e?.response?.data?.message || 'Could not cancel.'); }
    } },
  ]);

  const st = open ? STATUS[open.status] || { label: open.status, bg: '#F1F5F9', fg: '#475569' } : null;

  return (
    <View style={s.card}>
      <View style={s.head}>
        <View style={s.icon}><Wallet size={18} color="#1373E5" /></View>
        <View style={s.flex}>
          <Text style={s.title}>Year-end CL payout {mine.year}</Text>
          {!!mine.window && <Text style={s.sub}>Get paid for unused Casual Leave with your January salary.</Text>}
        </View>
        <View style={s.left}><Text style={s.leftNum}>{mine.clLeft ?? 0}</Text><Text style={s.leftLbl}>CL left</Text></View>
      </View>

      {open && st && (
        <View style={s.mine}>
          <View style={[s.pill, { backgroundColor: st.bg }]}><Text style={[s.pillText, { color: st.fg }]}>{st.label}</Text></View>
          <Text style={s.mineText}>
            {open.days} day(s) of CL
            {open.status === 'PAID' ? ` · paid ${inr(open.paidAmount)} for ${open.paidDays} day(s)` : ` · est. ${inr(open.estAmount)}`}
            {open.status === 'APPROVED' && open.payMonth ? ` · with ${MONTHS[open.payMonth - 1]} ${open.payYear} salary` : ''}
            {open.status === 'REJECTED' && open.decisionNote ? ` · ${open.decisionNote}` : ''}
          </Text>
          {open.status === 'PENDING' && (
            <TouchableOpacity onPress={() => cancel(open.id)} hitSlop={8}><Text style={s.link}>Cancel request</Text></TouchableOpacity>
          )}
        </View>
      )}

      {!!mine.canRequest && (
        <View style={s.form}>
          <View style={s.row}>
            <View style={s.flex}>
              <Text style={s.label}>Days to be paid</Text>
              <TextInput style={s.input} value={days} onChangeText={(t) => setDays(t.replace(/[^0-9.]/g, ''))} keyboardType="decimal-pad" placeholder="0" placeholderTextColor="#94A3B8" />
            </View>
            {!!mine.estRatePerDay && (
              <View style={s.est}><Text style={s.estLbl}>Estimate</Text><Text style={s.estNum}>{inr(mine.estRatePerDay * (n || 0))}</Text></View>
            )}
          </View>
          <Text style={s.label}>Note (optional)</Text>
          <TextInput style={s.input} value={note} onChangeText={setNote} maxLength={500} placeholder="Anything HR should know" placeholderTextColor="#94A3B8" />
          <TouchableOpacity style={[s.btn, busy && { opacity: 0.6 }]} onPress={request} disabled={busy} activeOpacity={0.85}>
            {busy ? <ActivityIndicator color="#FFFFFF" /> : <Text style={s.btnText}>Request payout</Text>}
          </TouchableOpacity>
        </View>
      )}
    </View>
  );
}

const s = StyleSheet.create({
  flex: { flex: 1 },
  card: { backgroundColor: '#FFFFFF', borderRadius: 20, padding: 16, gap: 12, borderWidth: 1, borderColor: '#E2E8F0', marginTop: 14 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  icon: { width: 38, height: 38, borderRadius: 12, backgroundColor: '#EAF3FD', alignItems: 'center', justifyContent: 'center' },
  title: { fontSize: 15, fontWeight: '700', color: '#0F172A' },
  sub: { fontSize: 12, color: '#64748B', marginTop: 2, lineHeight: 16 },
  left: { alignItems: 'center' },
  leftNum: { fontSize: 20, fontWeight: '700', color: '#1373E5' },
  leftLbl: { fontSize: 11, color: '#64748B' },
  mine: { gap: 6, backgroundColor: '#F8FAFC', borderRadius: 12, padding: 12 },
  pill: { alignSelf: 'flex-start', borderRadius: 999, paddingHorizontal: 10, paddingVertical: 3 },
  pillText: { fontSize: 12, fontWeight: '600' },
  mineText: { fontSize: 13, color: '#334155', lineHeight: 18 },
  link: { fontSize: 13, color: '#DC2626', fontWeight: '600' },
  form: { gap: 8 },
  row: { flexDirection: 'row', gap: 12, alignItems: 'flex-end' },
  label: { fontSize: 12, fontWeight: '600', color: '#475569' },
  input: { height: 44, borderRadius: 12, borderWidth: 1, borderColor: '#E2E8F0', backgroundColor: '#F8FAFC', paddingHorizontal: 12, fontSize: 14, color: '#0F172A' },
  est: { height: 44, justifyContent: 'center', alignItems: 'flex-end' },
  estLbl: { fontSize: 11, color: '#64748B' },
  estNum: { fontSize: 16, fontWeight: '700', color: '#0F172A' },
  btn: { height: 46, borderRadius: 14, backgroundColor: '#1373E5', alignItems: 'center', justifyContent: 'center', marginTop: 4 },
  btnText: { color: '#FFFFFF', fontSize: 14, fontWeight: '600' },
});
