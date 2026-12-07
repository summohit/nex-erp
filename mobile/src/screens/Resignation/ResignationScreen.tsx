import React, { useCallback, useState } from 'react';
import { View, Text, ScrollView, TouchableOpacity, ActivityIndicator, StyleSheet, Modal, TextInput, Alert, RefreshControl, Platform } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import DateTimePicker from '@react-native-community/datetimepicker';
import { Check, ChevronDown } from 'lucide-react-native';
import AppScreen from '../../components/AppScreen';
import BlueHeader, { HEADER_OVERLAP } from '../../components/BlueHeader';
import ProfileTabs from '../Profile/components/ProfileTabs';
import { apiClient } from '../../api/apiClient';
import { useAuthStore } from '../../store/authStore';

const fmt = (v?: string | Date | null) => (v ? new Date(v).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '—');
const TYPE_LABEL: Record<string, string> = { CONFIRMED: 'Confirmed employee', PROBATION: 'On probation', TRAINEE: 'Trainee', CONTRACT: 'Contract' };
const REASONS = ['Career growth / new opportunity', 'Higher studies', 'Personal / family reasons', 'Relocation', 'Health', 'Compensation', 'Work environment', 'Other'];
const daysBetween = (a: Date, b: Date) => Math.ceil((b.getTime() - a.getTime()) / 86400000);

export default function ResignationScreen() {
  const employeeId = useAuthStore((s) => s.user?.employeeId);
  const [notice, setNotice] = useState<any>(null);
  const [current, setCurrent] = useState<any>(undefined);
  const [error, setError] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const [showForm, setShowForm] = useState(false);
  const [withdrawing, setWithdrawing] = useState(false);

  const load = useCallback(async () => {
    if (!employeeId) { setError('Your login is not linked to an employee record.'); setCurrent(null); return; }
    setError('');
    try {
      const [n, r] = await Promise.all([
        apiClient.get(`/offboarding/notice/${employeeId}`),
        apiClient.get('/offboarding/resignations'),
      ]);
      setNotice(n.data);
      const mine = (r.data || [])
        .filter((x: any) => (x.employeeId ?? x.employee?.id) === employeeId && ['PENDING', 'APPROVED'].includes(x.status))
        .sort((a: any, b: any) => b.id - a.id)[0];
      setCurrent(mine || null);
    } catch (e: any) {
      setError(e?.response?.data?.message || 'Could not load your resignation details.');
      setCurrent(null);
    }
  }, [employeeId]);
  useFocusEffect(useCallback(() => { load(); }, [load]));

  const withdraw = () => {
    Alert.alert('Withdraw resignation?', 'Your manager and HR will be told. You will stay on as normal.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Withdraw', style: 'destructive', onPress: async () => {
        setWithdrawing(true);
        try { await apiClient.post(`/offboarding/resignations/${current.id}/withdraw`, {}); await load(); }
        catch (e: any) { Alert.alert('Could not withdraw', e?.response?.data?.message || 'Please try again.'); }
        finally { setWithdrawing(false); }
      } },
    ]);
  };

  const lwd = current ? new Date(current.approvedLastWorkingDay || current.intendedLastWorkingDay) : null;
  const left = lwd ? Math.max(0, daysBetween(new Date(), lwd)) : 0;

  return (
    <AppScreen hideHeader showBottomNav>
      <ScrollView
        style={{ flex: 1, backgroundColor: '#F4F7FB' }}
        contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 120 }}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={async () => { setRefreshing(true); await load(); setRefreshing(false); }} colors={['#1373E5']} />}
      >
        <BlueHeader title="Resignation" subtitle="Offboarding policy & notice period" crumb="Me" back>
          <ProfileTabs active="Resignation" />
        </BlueHeader>

        <View style={{ marginTop: -HEADER_OVERLAP }}>
          {current === undefined ? (
            <View style={[s.card, { paddingVertical: 32 }]}><ActivityIndicator color="#1373E5" /></View>
          ) : error ? (
            <View style={[s.card, { alignItems: 'center' }]}>
              <Text style={s.muted}>{error}</Text>
              <TouchableOpacity onPress={load} style={[s.soft, { marginTop: 12, paddingHorizontal: 24 }]}><Text style={s.softText}>Retry</Text></TouchableOpacity>
            </View>
          ) : !current ? (
            <View style={s.card}>
              <Text style={s.big}>Your notice period: {notice?.days ?? '—'} days</Text>
              <Text style={s.body}>
                {TYPE_LABEL[notice?.type] || 'Employee'}. If you submit today ({fmt(new Date())}), your earliest last working day is {fmt(notice?.earliest)}.
              </Text>
              <View style={s.info}>
                <Text style={s.infoText}>You can withdraw your resignation any time before it is approved. Full & Final settlement is processed within 45 days of your last working day.</Text>
              </View>
              <TouchableOpacity style={s.danger} onPress={() => setShowForm(true)} activeOpacity={0.85}>
                <Text style={s.dangerText}>Submit resignation</Text>
              </TouchableOpacity>
            </View>
          ) : (
            <>
              <View style={s.card}>
                <View style={s.rowBetween}>
                  <Text style={s.muted}>Last working day</Text>
                  <View style={[s.pill, { backgroundColor: current.status === 'APPROVED' ? '#DCFCE7' : '#F3E8FF' }]}>
                    <Text style={[s.pillText, { color: current.status === 'APPROVED' ? '#15803D' : '#7E22CE' }]}>{current.status === 'APPROVED' ? 'Approved' : 'In progress'}</Text>
                  </View>
                </View>
                <Text style={[s.big, { marginTop: 6 }]}>{fmt(lwd)} · {left} day{left === 1 ? '' : 's'} remaining</Text>
                {!current.approvedLastWorkingDay && <Text style={[s.muted, { marginTop: 2 }]}>Requested date — may change on approval</Text>}
                <View style={s.warn}><Text style={s.warnText}>Your login turns off at the end of your last working day ({fmt(lwd)}).</Text></View>
                {current.status === 'PENDING' && !current.initiatedById && (
                  <TouchableOpacity style={[s.danger, withdrawing && { opacity: 0.6 }]} onPress={withdraw} disabled={withdrawing} activeOpacity={0.85}>
                    {withdrawing ? <ActivityIndicator color="#B91C1C" /> : <Text style={s.dangerText}>Withdraw resignation</Text>}
                  </TouchableOpacity>
                )}
                {current.status === 'APPROVED' && <Text style={[s.muted, { marginTop: 4 }]}>Approved — to withdraw now, please talk to HR.</Text>}
              </View>
              <ProgressCard r={current} />
            </>
          )}
        </View>
      </ScrollView>

      <SubmitSheet visible={showForm} notice={notice} onClose={() => setShowForm(false)} onDone={() => { setShowForm(false); load(); }} />
    </AppScreen>
  );
}

function ProgressCard({ r }: { r: any }) {
  const approvals: any[] = Array.isArray(r.approvals) ? r.approvals : [];
  const byStage = (st: string) => [...approvals].reverse().find((a) => a.stage === st);
  const order = ['MANAGER', 'HR', 'SUPERADMIN', 'DONE'];
  const at = order.indexOf(r.stage);
  const approval = (st: string, label: string) => {
    const a = byStage(st);
    const idx = order.indexOf(st);
    if (a?.decision === 'APPROVE' || a?.decision === 'APPROVED' || (at > idx && r.status !== 'REJECTED')) return { label, who: a?.byName, at: a?.at, state: 'done' as const, tag: 'Approved' };
    if (r.stage === st) return { label, who: a?.byName, at: null, state: 'current' as const, tag: 'In review' };
    return { label, who: null, at: null, state: 'todo' as const, tag: 'Pending' };
  };
  const cl = r.clearance || {};
  const clearDone = ['projects', 'assets', 'documents'].every((k) => cl[k]?.verified);
  const steps = [
    { label: 'Submitted', who: `${r.employee?.firstName ?? ''} ${r.employee?.lastName ?? ''}`.trim(), at: r.createdAt, state: 'done' as const, tag: 'Done' },
    approval('MANAGER', 'Manager approval'),
    approval('HR', 'HR approval'),
    approval('SUPERADMIN', 'Super Admin approval'),
    { label: 'Handover', who: null, at: r.handoverReceivedAt, state: r.handoverReceivedAt ? 'done' as const : r.handoverSubmittedAt ? 'current' as const : 'todo' as const, tag: r.handoverReceivedAt ? 'Received' : r.handoverSubmittedAt ? 'Submitted' : 'Pending' },
    { label: 'Clearance (projects, assets, documents)', who: null, at: null, state: clearDone ? 'done' as const : 'todo' as const, tag: clearDone ? 'Cleared' : 'Pending' },
    { label: 'Full & Final settlement (within 45 days)', who: null, at: null, state: r.exitLetterSentAt ? 'done' as const : 'todo' as const, tag: r.exitLetterSentAt ? 'Done' : 'Pending' },
  ];
  const currentNo = steps.findIndex((x) => x.state !== 'done') + 1 || steps.length;
  return (
    <View style={s.card}>
      <Text style={[s.title, { marginBottom: 8 }]}>Offboarding progress (Step {currentNo} of {steps.length})</Text>
      {steps.map((st, i) => {
        const line = `${i + 1}. ${st.label}${st.who ? ` — ${st.who}` : ''}${st.at ? ` · ${fmt(st.at)}` : ''}`;
        if (st.state === 'current') {
          return (
            <View key={i} style={s.currentStep}>
              <Text style={[s.stepText, { color: '#1373E5', fontWeight: '700', flex: 1 }]}>{line} · Current step</Text>
              <View style={[s.pill, { backgroundColor: '#FEF3C7' }]}><Text style={[s.pillText, { color: '#B45309' }]}>{st.tag}</Text></View>
            </View>
          );
        }
        return <Text key={i} style={[s.stepText, { color: st.state === 'done' ? '#15803D' : '#64748B' }]}>{line} · {st.tag}</Text>;
      })}
    </View>
  );
}

function SubmitSheet({ visible, notice, onClose, onDone }: { visible: boolean; notice: any; onClose: () => void; onDone: () => void }) {
  const earliest = notice?.earliest ? new Date(notice.earliest) : new Date();
  const [reason, setReason] = useState(REASONS[0]);
  const [pickReason, setPickReason] = useState(false);
  const [note, setNote] = useState('');
  const [date, setDate] = useState<Date | null>(null);
  const [showDate, setShowDate] = useState(false);
  const [agree, setAgree] = useState(false);
  const [busy, setBusy] = useState(false);
  const lwd = date || earliest;
  const short = daysBetween(earliest, lwd) < 0;

  const reset = () => { setReason(REASONS[0]); setNote(''); setDate(null); setAgree(false); setPickReason(false); };
  const submit = async () => {
    setBusy(true);
    try {
      await apiClient.post('/offboarding/resign', {
        reason: note.trim() ? `${reason} — ${note.trim()}` : reason,
        intendedLastWorkingDay: new Date(Date.UTC(lwd.getFullYear(), lwd.getMonth(), lwd.getDate())).toISOString(),
      });
      reset(); onDone();
      Alert.alert('Resignation submitted', 'Your manager has been notified. You can follow each step here.');
    } catch (e: any) {
      Alert.alert('Could not submit', e?.response?.data?.message || 'Please try again.');
    } finally { setBusy(false); }
  };

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={() => { reset(); onClose(); }}>
      <View style={s.backdrop}>
        <View style={s.sheet}>
          <View style={s.grabber} />
          <Text style={s.sheetTitle}>Submit resignation</Text>
          <Text style={s.label}>Reason for leaving</Text>
          <TouchableOpacity style={s.select} onPress={() => setPickReason((v) => !v)}>
            <Text style={s.selectText}>{reason}</Text><ChevronDown size={16} color="#64748B" />
          </TouchableOpacity>
          {pickReason && (
            <View style={s.options}>
              {REASONS.map((r) => (
                <TouchableOpacity key={r} style={s.option} onPress={() => { setReason(r); setPickReason(false); }}>
                  <Text style={[s.selectText, r === reason && { color: '#1373E5', fontWeight: '700' }]}>{r}</Text>
                </TouchableOpacity>
              ))}
            </View>
          )}
          <TextInput style={s.textarea} placeholder="A few words (optional)" placeholderTextColor="#94A3B8" multiline value={note} onChangeText={setNote} />
          <Text style={s.label}>Proposed last working day</Text>
          <TouchableOpacity style={s.select} onPress={() => setShowDate(true)}>
            <Text style={[s.selectText, { fontWeight: '700' }]}>{fmt(lwd)}</Text>
            <Text style={s.hint}>{notice?.days}d notice · Earliest: {fmt(earliest)}</Text>
          </TouchableOpacity>
          {short && <Text style={[s.hint, { color: '#B45309', marginTop: -4, marginBottom: 8 }]}>Earlier than your notice period — HR may waive it or recover the short days.</Text>}
          {showDate && (
            <DateTimePicker
              value={lwd}
              mode="date"
              minimumDate={new Date()}
              onChange={(_e, d) => { setShowDate(Platform.OS === 'ios'); if (d) setDate(d); }}
            />
          )}
          <TouchableOpacity style={s.checkRow} onPress={() => setAgree((v) => !v)} activeOpacity={0.8}>
            <View style={[s.box, agree && s.boxOn]}>{agree && <Check size={14} color="#FFF" />}</View>
            <Text style={s.checkText}>I confirm I am resigning with a {notice?.days}-day notice period.</Text>
          </TouchableOpacity>
          <View style={{ flexDirection: 'row', gap: 10 }}>
            <TouchableOpacity style={[s.soft, { flex: 1 }]} onPress={() => { reset(); onClose(); }}><Text style={s.softText}>Cancel</Text></TouchableOpacity>
            <TouchableOpacity style={[s.danger, { flex: 1, marginTop: 0 }, (!agree || busy) && { opacity: 0.5 }]} onPress={submit} disabled={!agree || busy}>
              {busy ? <ActivityIndicator color="#B91C1C" /> : <Text style={s.dangerText}>Submit resignation</Text>}
            </TouchableOpacity>
          </View>
        </View>
      </View>
    </Modal>
  );
}

const s = StyleSheet.create({
  card: { backgroundColor: '#FFF', borderRadius: 16, padding: 16, marginBottom: 14, borderWidth: 1, borderColor: '#E8EDF4' },
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  big: { fontSize: 18, fontWeight: '800', color: '#0F172A' },
  title: { fontSize: 15, fontWeight: '700', color: '#0F172A' },
  body: { fontSize: 13, color: '#475569', lineHeight: 19, marginTop: 8 },
  muted: { fontSize: 13, color: '#64748B' },
  info: { backgroundColor: '#E8F1FD', borderRadius: 12, padding: 12, marginTop: 12 },
  infoText: { color: '#1D4ED8', fontSize: 12.5, lineHeight: 18 },
  warn: { backgroundColor: '#FEF3C7', borderRadius: 10, padding: 10, marginTop: 12 },
  warnText: { color: '#B45309', fontSize: 12.5, fontWeight: '600' },
  pill: { paddingHorizontal: 9, paddingVertical: 3, borderRadius: 999 },
  pillText: { fontSize: 11, fontWeight: '700' },
  danger: { height: 46, borderRadius: 12, backgroundColor: '#FEF2F2', borderWidth: 1, borderColor: '#DC2626', alignItems: 'center', justifyContent: 'center', marginTop: 14 },
  dangerText: { color: '#B91C1C', fontWeight: '700', fontSize: 14 },
  soft: { height: 46, borderRadius: 12, backgroundColor: '#E8F1FD', alignItems: 'center', justifyContent: 'center' },
  softText: { color: '#1373E5', fontWeight: '700', fontSize: 14 },
  stepText: { fontSize: 12.5, lineHeight: 18, paddingVertical: 4 },
  currentStep: { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: '#E8F1FD', borderWidth: 1, borderColor: '#1373E5', borderRadius: 10, padding: 10, marginVertical: 4 },
  backdrop: { flex: 1, backgroundColor: 'rgba(15,23,42,0.45)', justifyContent: 'flex-end' },
  sheet: { backgroundColor: '#FFF', borderTopLeftRadius: 22, borderTopRightRadius: 22, padding: 20, paddingBottom: 44 },
  grabber: { alignSelf: 'center', width: 40, height: 4, borderRadius: 2, backgroundColor: '#CBD5E1', marginBottom: 14 },
  sheetTitle: { fontSize: 18, fontWeight: '800', color: '#0F172A', marginBottom: 12 },
  label: { fontSize: 12.5, color: '#64748B', marginBottom: 6 },
  select: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', borderWidth: 1, borderColor: '#E2E8F0', backgroundColor: '#F8FAFC', borderRadius: 12, paddingHorizontal: 12, height: 46, marginBottom: 10 },
  selectText: { fontSize: 14, color: '#0F172A' },
  hint: { fontSize: 11.5, color: '#64748B' },
  options: { borderWidth: 1, borderColor: '#E2E8F0', borderRadius: 12, marginTop: -6, marginBottom: 10 },
  option: { paddingHorizontal: 12, paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: '#EEF2F7' },
  textarea: { minHeight: 64, borderWidth: 1, borderColor: '#E2E8F0', backgroundColor: '#F8FAFC', borderRadius: 12, padding: 12, fontSize: 14, color: '#0F172A', textAlignVertical: 'top', marginBottom: 10 },
  checkRow: { flexDirection: 'row', alignItems: 'center', gap: 10, marginVertical: 12 },
  box: { width: 22, height: 22, borderRadius: 6, borderWidth: 1.5, borderColor: '#94A3B8', alignItems: 'center', justifyContent: 'center' },
  boxOn: { backgroundColor: '#1373E5', borderColor: '#1373E5' },
  checkText: { flex: 1, fontSize: 13, color: '#0F172A' },
});
