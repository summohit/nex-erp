import React, { useCallback, useEffect, useState } from 'react';
import { View, Text, StyleSheet, TouchableOpacity, Modal, TextInput, ActivityIndicator, Alert, KeyboardAvoidingView, Platform } from 'react-native';
import { Clock, MessageCircle, X } from 'lucide-react-native';
import { apiClient } from '../../api/apiClient';

/**
 * Draft salary review, as on the web (Payroll → Payslips, 29 Nov 2026): while
 * HR has the review open, each person sees their draft payslip and can ask
 * about any line, any day that cut their pay, or in general. Queries go to HR.
 */
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const inr = (n: number) => `₹${(Number(n) || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
const KIND: Record<string, [string, string, string]> = { ABSENT: ['Absent', '#FEE2E2', '#B91C1C'], HALF_DAY: ['Half day', '#FEF3C7', '#B45309'], LATE: ['Late', '#E0E7FF', '#4338CA'] };
const dayLabel = (d: string) => new Date(`${d}T00:00:00`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
const deadline = (d: string) => new Date(d).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' });

export default function DraftReviewCard() {
  const [drafts, setDrafts] = useState<any[]>([]);
  const [ask, setAsk] = useState<{ payslipId: number; lineRef: string; lineLabel: string } | null>(null);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    apiClient.get('/payroll/review/me').then(r => setDrafts(r.data || [])).catch(() => setDrafts([]));
  }, []);
  useEffect(() => { load(); }, [load]);

  const send = async () => {
    if (!ask || !text.trim()) { Alert.alert('Write your question'); return; }
    setBusy(true);
    try {
      await apiClient.post('/payroll/review/me/queries', { ...ask, message: text.trim() });
      setAsk(null); setText(''); load();
      Alert.alert('Sent', 'Your query has gone to HR.');
    } catch (e: any) {
      Alert.alert('Could not send', e?.response?.data?.message || 'Please try again.');
    } finally { setBusy(false); }
  };

  if (!drafts.length) return null;

  const Queries = ({ d, refKey }: { d: any; refKey: string }) => (
    <>
      {(d.queries || []).filter((q: any) => q.lineRef === refKey).map((q: any) => (
        <View key={q.id} style={s.q}>
          <Text style={s.qText}><Text style={s.qWho}>You: </Text>{q.message}</Text>
          {q.answer
            ? <Text style={[s.qText, { color: '#15803D' }]}><Text style={s.qWho}>{q.answeredByRole === 'SUPERADMIN' ? 'Super Admin' : 'HR'}{q.answeredByName ? ` (${q.answeredByName})` : ''}: </Text>{q.answer}</Text>
            : <Text style={s.qWait}>Waiting for HR</Text>}
        </View>
      ))}
    </>
  );
  const AskBtn = ({ onPress }: { onPress: () => void }) => (
    <TouchableOpacity style={s.ask} onPress={onPress} hitSlop={6}><Text style={s.askText}>Ask</Text></TouchableOpacity>
  );

  return (
    <View>
      {drafts.map(d => {
        const p = d.payslip;
        const open = (lineRef: string, lineLabel: string) => { setAsk({ payslipId: p.id, lineRef, lineLabel }); setText(''); };
        return (
          <View key={p.id} style={s.card}>
            <View style={s.eyebrow}>
              <Text style={s.badge}>Draft review</Text>
              <View style={s.chip}><Clock size={11} color="#B45309" /><Text style={s.chipText}>Ask before {deadline(d.review.deadline)}</Text></View>
            </View>
            <Text style={s.title}>Draft salary for {MONTHS[d.review.month - 1]} {d.review.year}</Text>
            <Text style={s.sub}>Check your earnings, deductions and attendance. Any query goes straight to HR.</Text>

            <View style={s.totals}>
              {[['Gross', p.totalEarnings, '#15803D'], ['Deductions', p.totalDeductions, '#BE123C'], ['Loss of pay', p.lossOfPay, p.lossOfPay > 0 ? '#B45309' : '#0F172A'], ['Net pay', p.netPay, '#1373E5']].map(([l, v, c]: any) => (
                <View key={l} style={s.tot}><Text style={s.totL}>{l}</Text><Text style={[s.totV, { color: c }]} numberOfLines={1} adjustsFontSizeToFit>{inr(v)}</Text></View>
              ))}
            </View>
            <View style={s.counts}>
              <Text style={s.count}>Working {p.workingDays}</Text>
              <Text style={[s.count, { backgroundColor: '#DCFCE7', color: '#15803D' }]}>Present {p.presentDays}</Text>
              {p.halfDays > 0 && <Text style={[s.count, { backgroundColor: '#FEF3C7', color: '#B45309' }]}>Half {p.halfDays}</Text>}
              <Text style={[s.count, p.absentDays > 0 && { backgroundColor: '#FEE2E2', color: '#B91C1C' }]}>Unpaid {p.absentDays}</Text>
            </View>

            {['EARNING', 'DEDUCTION'].map(t => (
              <View key={t} style={s.panel}>
                <Text style={s.panelTitle}>{t === 'EARNING' ? 'Earnings' : 'Deductions'}</Text>
                {(p.items || []).filter((i: any) => i.type === t).map((l: any) => (
                  <View key={l.id ?? l.componentName}>
                    <View style={s.line}>
                      <Text style={s.lineName} numberOfLines={2}>{l.componentName}</Text>
                      <Text style={s.lineAmt}>{inr(l.amount)}</Text>
                      <AskBtn onPress={() => open(`LINE:${l.componentName}`, l.componentName)} />
                    </View>
                    <Queries d={d} refKey={`LINE:${l.componentName}`} />
                  </View>
                ))}
                {!(p.items || []).some((i: any) => i.type === t) && <Text style={s.empty}>None listed.</Text>}
              </View>
            ))}

            <View style={s.panel}>
              <Text style={s.panelTitle}>Days that affect your pay ({d.days.length})</Text>
              {!d.days.length && <Text style={s.empty}>No absent, half or late days. Full month counted.</Text>}
              {d.days.map((day: any) => {
                const [k, bg, fg] = KIND[day.kind] || [day.kind, '#F1F5F9', '#475569'];
                return (
                  <View key={day.date}>
                    <View style={s.line}>
                      <View style={{ flex: 1, gap: 2 }}>
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                          <Text style={s.lineName}>{dayLabel(day.date)}</Text>
                          <Text style={[s.kind, { backgroundColor: bg, color: fg }]}>{k}</Text>
                        </View>
                        <Text style={s.reason} numberOfLines={2}>{day.reason}{day.lop > 0 ? ` · ${day.lop} day unpaid` : ''}</Text>
                      </View>
                      <AskBtn onPress={() => open(`DAY:${day.date}`, `${dayLabel(day.date)} — ${k}`)} />
                    </View>
                    <Queries d={d} refKey={`DAY:${day.date}`} />
                  </View>
                );
              })}
            </View>

            <TouchableOpacity style={s.general} onPress={() => open('GENERAL', 'General question')}>
              <MessageCircle size={15} color="#1373E5" /><Text style={s.generalText}>Ask a general question</Text>
            </TouchableOpacity>
            <Queries d={d} refKey="GENERAL" />
          </View>
        );
      })}

      <Modal visible={!!ask} transparent animationType="slide" onRequestClose={() => { if (!busy) setAsk(null); }}>
        <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : 'height'} style={s.overlay}>
          <View style={s.sheet}>
            <View style={s.sheetHead}>
              <View style={{ flex: 1 }}>
                <Text style={s.sheetTitle}>Ask HR</Text>
                <Text style={s.sub} numberOfLines={1}>About: {ask?.lineLabel}</Text>
              </View>
              <TouchableOpacity style={s.close} onPress={() => setAsk(null)} disabled={busy}><X size={18} color="#334155" /></TouchableOpacity>
            </View>
            <TextInput style={s.input} value={text} onChangeText={setText} multiline autoFocus placeholder="What looks wrong?" placeholderTextColor="#94A3B8" />
            <TouchableOpacity style={[s.send, busy && { opacity: 0.6 }]} onPress={send} disabled={busy}>
              {busy ? <ActivityIndicator color="#FFF" /> : <Text style={s.sendText}>Send to HR</Text>}
            </TouchableOpacity>
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </View>
  );
}

const s = StyleSheet.create({
  card: { backgroundColor: '#FFF', borderRadius: 16, borderWidth: 1, borderColor: '#FDE68A', padding: 16, marginBottom: 14, gap: 10 },
  eyebrow: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  badge: { fontSize: 11, fontWeight: '700', color: '#B45309', backgroundColor: '#FEF3C7', paddingHorizontal: 8, paddingVertical: 3, borderRadius: 999, overflow: 'hidden' },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  chipText: { fontSize: 11, fontWeight: '600', color: '#B45309' },
  title: { fontSize: 15, fontWeight: '700', color: '#0F172A' },
  sub: { fontSize: 12, color: '#64748B', lineHeight: 17 },
  totals: { flexDirection: 'row', flexWrap: 'wrap', backgroundColor: '#F8FAFC', borderRadius: 12, borderWidth: 1, borderColor: '#E2E8F0', padding: 12, rowGap: 10 },
  tot: { width: '50%' },
  totL: { fontSize: 11, color: '#64748B', fontWeight: '600' },
  totV: { fontSize: 15, fontWeight: '800', marginTop: 2 },
  counts: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  count: { fontSize: 11, fontWeight: '600', color: '#475569', backgroundColor: '#F1F5F9', paddingHorizontal: 8, paddingVertical: 3, borderRadius: 6, overflow: 'hidden' },
  panel: { borderWidth: 1, borderColor: '#EEF2F7', borderRadius: 12, padding: 12, gap: 8 },
  panelTitle: { fontSize: 13.5, fontWeight: '700', color: '#0F172A' },
  line: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  lineName: { flex: 1, fontSize: 13, color: '#334155' },
  lineAmt: { fontSize: 13, fontWeight: '700', color: '#0F172A' },
  kind: { fontSize: 10, fontWeight: '700', paddingHorizontal: 6, paddingVertical: 2, borderRadius: 6, overflow: 'hidden' },
  reason: { fontSize: 12, color: '#64748B' },
  ask: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: 8, backgroundColor: '#EAF2FE' },
  askText: { fontSize: 12, fontWeight: '600', color: '#1373E5' },
  empty: { fontSize: 12, color: '#94A3B8' },
  q: { backgroundColor: '#F8FAFC', borderRadius: 8, padding: 8, marginTop: 6, gap: 3 },
  qText: { fontSize: 12, color: '#334155' },
  qWho: { fontWeight: '700' },
  qWait: { fontSize: 11, color: '#B45309', fontWeight: '600' },
  general: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, borderWidth: 1, borderColor: '#BFDBFE', borderRadius: 12, paddingVertical: 10, backgroundColor: '#F5F9FF' },
  generalText: { fontSize: 13, fontWeight: '600', color: '#1373E5' },
  overlay: { flex: 1, backgroundColor: 'rgba(15,23,42,0.4)', justifyContent: 'flex-end' },
  sheet: { backgroundColor: '#FFF', borderTopLeftRadius: 22, borderTopRightRadius: 22, padding: 16, paddingBottom: 28, gap: 12 },
  sheetHead: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  sheetTitle: { fontSize: 16, fontWeight: '700', color: '#0F172A' },
  close: { width: 34, height: 34, borderRadius: 17, backgroundColor: '#EEF2F7', alignItems: 'center', justifyContent: 'center' },
  input: { minHeight: 90, borderWidth: 1, borderColor: '#E2E8F0', borderRadius: 12, padding: 12, fontSize: 13, color: '#0F172A', textAlignVertical: 'top' },
  send: { height: 44, borderRadius: 12, backgroundColor: '#1373E5', alignItems: 'center', justifyContent: 'center' },
  sendText: { color: '#FFF', fontSize: 14, fontWeight: '600' },
});
