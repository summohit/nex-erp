import React, { useCallback, useState } from 'react';
import { View, Text, ScrollView, TouchableOpacity, ActivityIndicator, StyleSheet, Modal, TextInput, Alert, RefreshControl } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { Check } from 'lucide-react-native';
import AppScreen from '../../components/AppScreen';
import BlueHeader, { HEADER_OVERLAP } from '../../components/BlueHeader';
import ProfileTabs from '../Profile/components/ProfileTabs';
import { apiClient } from '../../api/apiClient';
import { downloadPdf } from '../../api/payrollService';
import { PrivacyNoticeModal } from '../Onboarding/PrivacyConsentScreen';

const fmtDate = (v?: string | null) => (v ? new Date(v).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '—');
const fmtDateTime = (v: string) => {
  const d = new Date(v);
  return `${d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}, ${d.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' })}`;
};
const ACTION_TAG: Record<string, { label: string; bg: string; fg: string }> = {
  VIEW_DOCUMENT: { label: 'Document viewed', bg: '#EEF2F7', fg: '#475569' },
  DOWNLOAD_DOCUMENT: { label: 'Document downloaded', bg: '#EEF2F7', fg: '#475569' },
  UNMASK: { label: 'Bank & ID', bg: '#F3E8FF', fg: '#7E22CE' },
};
const initials = (n?: string | null) => (n || 'System').split(/\s+/).map((w) => w[0]).slice(0, 2).join('').toUpperCase();

const REQUEST_KINDS = [
  { id: 'CORRECT', label: 'Correct my data' },
  { id: 'ERASE', label: 'Erase my data' },
  { id: 'COPY', label: 'Send me a copy' },
  { id: 'OTHER', label: 'Other question' },
];

export default function MyDataScreen() {
  const [data, setData] = useState<any>(null);
  const [status, setStatus] = useState<any>(null);
  const [log, setLog] = useState<any[] | null>(null);
  const [requests, setRequests] = useState<any[]>([]);
  const [error, setError] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [showNotice, setShowNotice] = useState(false);
  const [showAllLog, setShowAllLog] = useState(false);
  const [sheet, setSheet] = useState<null | 'concern' | 'withdraw'>(null);

  const load = useCallback(async () => {
    setError('');
    try {
      const [d, st, lg, rq] = await Promise.all([
        apiClient.get('/privacy/my-data'),
        apiClient.get('/privacy/status'),
        apiClient.get('/privacy/my-access-log').catch(() => ({ data: [] })),
        apiClient.get('/privacy/my-requests').catch(() => ({ data: [] })),
      ]);
      setData(d.data); setStatus(st.data); setLog(lg.data || []); setRequests(rq.data || []);
    } catch (e: any) {
      setError(e?.response?.data?.message || 'Could not load your data.');
    }
  }, []);
  useFocusEffect(useCallback(() => { load(); }, [load]));

  const p = data?.personal || {};
  const holds = data ? [
    { tag: 'ID', bg: '#E8F1FD', fg: '#1373E5', title: 'Identity', sub: [p.name, p.dateOfBirth ? `DOB ${fmtDate(p.dateOfBirth)}` : null, data.ids?.pan ? 'PAN on file' : null].filter(Boolean).join(' · ') || 'Name and government IDs' },
    { tag: '@', bg: '#DCFCE7', fg: '#15803D', title: 'Contact', sub: [p.workEmail, p.phone].filter(Boolean).join(' · ') || 'Emails, mobile and address' },
    { tag: '₹', bg: '#F3E8FF', fg: '#7E22CE', title: 'Bank & ID (encrypted)', sub: data.bank?.accountNumber ? `${data.bank.bankName || 'Bank'} ·· ${String(data.bank.accountNumber).slice(-4)} · AES-256 encrypted` : 'Not added yet · stored AES-256 encrypted' },
    { tag: 'GPS', bg: '#FEF3C7', fg: '#B45309', title: 'Attendance & location', sub: `${Object.values(data.attendanceThisYear || {}).reduce((a: number, b: any) => a + Number(b || 0), 0)} attendance records this year · clock-in location` },
    { tag: 'DOC', bg: '#EEF2F7', fg: '#475569', title: 'Documents', sub: `${(data.documents || []).length} uploaded file${(data.documents || []).length === 1 ? '' : 's'}` },
  ] : [];

  const lastAccepted = (data?.consents || []).find((c: any) => c.decision === 'ACCEPTED');
  const withdrawOpen = requests.find((r) => /Withdraw/i.test(r.title) && !['RESOLVED', 'CLOSED'].includes(r.status));
  const shownLog = showAllLog ? log || [] : (log || []).slice(0, 5);

  const onDownload = async () => {
    setDownloading(true);
    try { await downloadPdf('/privacy/my-data/pdf', `my-data-${new Date().toISOString().slice(0, 10)}.pdf`); }
    catch (e: any) { Alert.alert('Download failed', e?.message || 'Please try again.'); }
    finally { setDownloading(false); }
  };

  return (
    <AppScreen hideHeader showBottomNav>
      <ScrollView
        style={{ flex: 1, backgroundColor: '#F4F7FB' }}
        contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 120 }}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={async () => { setRefreshing(true); await load(); setRefreshing(false); }} colors={['#1373E5']} />}
      >
        <BlueHeader title="My data" subtitle="DPDP privacy, consent & access log" crumb="Me" back>
          <ProfileTabs active="MyData" />
        </BlueHeader>

        <View style={{ marginTop: -HEADER_OVERLAP }}>
          {!data && !error ? (
            <View style={[s.card, { paddingVertical: 32 }]}><ActivityIndicator color="#1373E5" /></View>
          ) : error ? (
            <View style={[s.card, { alignItems: 'center' }]}>
              <Text style={s.muted}>{error}</Text>
              <TouchableOpacity onPress={load} style={[s.soft, { marginTop: 12, paddingHorizontal: 24 }]}><Text style={s.softText}>Retry</Text></TouchableOpacity>
            </View>
          ) : (
            <>
              {/* Consent */}
              <View style={s.card}>
                <View style={s.rowBetween}>
                  <View style={[s.pill, { backgroundColor: status?.accepted ? '#DCFCE7' : '#FEF3C7' }]}>
                    <Text style={[s.pillText, { color: status?.accepted ? '#15803D' : '#B45309' }]}>
                      {withdrawOpen ? 'Withdrawal requested' : status?.accepted ? 'Consent active' : 'Consent pending'} · v{status?.version}
                    </Text>
                  </View>
                  <TouchableOpacity onPress={() => setShowNotice(true)}><Text style={s.link}>Read notice ›</Text></TouchableOpacity>
                </View>
                <Text style={s.body}>
                  {lastAccepted
                    ? `You agreed to the DPDP Privacy Notice on ${fmtDate(lastAccepted.createdAt)}. Your data is used only for HR, attendance and payroll.`
                    : 'You have not accepted the current privacy notice yet.'}
                </Text>
              </View>

              {/* What we hold */}
              <View style={s.card}>
                <View style={[s.rowBetween, { marginBottom: 4 }]}>
                  <Text style={s.title}>What we hold about you</Text>
                  <Text style={s.count}>{holds.length} categories</Text>
                </View>
                {holds.map((h, i) => (
                  <View key={h.title} style={[s.holdRow, i > 0 && s.divider]}>
                    <View style={[s.tag, { backgroundColor: h.bg }]}><Text style={[s.tagText, { color: h.fg }]}>{h.tag}</Text></View>
                    <View style={{ flex: 1 }}>
                      <Text style={s.holdTitle}>{h.title}</Text>
                      <Text style={s.holdSub} numberOfLines={1}>{h.sub}</Text>
                    </View>
                  </View>
                ))}
              </View>

              {/* Rights */}
              <View style={s.card}>
                <View style={[s.rowBetween, { marginBottom: 12 }]}>
                  <Text style={s.title}>Your privacy rights</Text>
                  <View style={[s.pill, { backgroundColor: '#DCFCE7' }]}><Text style={[s.pillText, { color: '#15803D' }]}>Export ready</Text></View>
                </View>
                <TouchableOpacity style={s.primary} onPress={onDownload} disabled={downloading} activeOpacity={0.85}>
                  {downloading ? <ActivityIndicator color="#FFF" /> : <Text style={s.primaryText}>Download my data (PDF)</Text>}
                </TouchableOpacity>
                <TouchableOpacity style={[s.soft, { marginTop: 10 }]} onPress={() => setSheet('concern')} activeOpacity={0.85}>
                  <Text style={s.softText}>Raise a privacy concern</Text>
                </TouchableOpacity>
                <TouchableOpacity style={[s.danger, { marginTop: 10 }, !!withdrawOpen && { opacity: 0.5 }]} onPress={() => setSheet('withdraw')} disabled={!!withdrawOpen} activeOpacity={0.85}>
                  <Text style={s.dangerText}>{withdrawOpen ? 'Withdrawal sent to HR' : 'Withdraw consent'}</Text>
                </TouchableOpacity>
                {requests.length > 0 && (
                  <View style={{ marginTop: 14 }}>
                    <Text style={[s.count, { marginBottom: 6 }]}>Your requests</Text>
                    {requests.slice(0, 3).map((r) => (
                      <View key={r.id} style={[s.rowBetween, { paddingVertical: 6 }]}>
                        <Text style={s.holdSub} numberOfLines={1}>{String(r.title).replace(/^Data privacy request:\s*/, '')} · {fmtDate(r.createdAt)}</Text>
                        <View style={[s.pill, { backgroundColor: '#EEF2F7' }]}><Text style={[s.pillText, { color: '#475569' }]}>{String(r.status).replace(/_/g, ' ').toLowerCase()}</Text></View>
                      </View>
                    ))}
                  </View>
                )}
              </View>

              {/* Access log */}
              <View style={s.card}>
                <View style={[s.rowBetween, { marginBottom: 4 }]}>
                  <Text style={s.title}>Recent access log</Text>
                  {(log?.length || 0) > 5 && (
                    <TouchableOpacity onPress={() => setShowAllLog((v) => !v)}><Text style={s.link}>{showAllLog ? 'Show less' : 'See all ›'}</Text></TouchableOpacity>
                  )}
                </View>
                {!log?.length ? (
                  <Text style={s.muted}>Nobody has opened your documents or bank / ID numbers yet.</Text>
                ) : shownLog.map((r, i) => {
                  const t = ACTION_TAG[r.action] || { label: r.action, bg: '#EEF2F7', fg: '#475569' };
                  return (
                    <View key={r.id} style={[s.holdRow, i > 0 && s.divider]}>
                      <View style={[s.avatar]}><Text style={s.avatarText}>{initials(r.actorName)}</Text></View>
                      <View style={{ flex: 1 }}>
                        <Text style={s.holdTitle} numberOfLines={1}>{r.actorName || 'System'}</Text>
                        <Text style={s.holdSub}>{fmtDateTime(r.createdAt)}</Text>
                      </View>
                      <View style={[s.pill, { backgroundColor: t.bg }]}><Text style={[s.pillText, { color: t.fg }]}>{t.label}</Text></View>
                    </View>
                  );
                })}
              </View>
            </>
          )}
        </View>
      </ScrollView>

      {showNotice && <PrivacyNoticeModal onClose={() => setShowNotice(false)} />}
      <RequestSheet kind={sheet} onClose={() => setSheet(null)} onDone={() => { setSheet(null); load(); }} />
    </AppScreen>
  );
}

function RequestSheet({ kind, onClose, onDone }: { kind: null | 'concern' | 'withdraw'; onClose: () => void; onDone: () => void }) {
  const [agree, setAgree] = useState(false);
  const [pick, setPick] = useState('CORRECT');
  const [details, setDetails] = useState('');
  const [busy, setBusy] = useState(false);
  const withdraw = kind === 'withdraw';

  const close = () => { setAgree(false); setDetails(''); setPick('CORRECT'); onClose(); };
  const submit = async () => {
    const text = withdraw ? (details.trim() || 'I want to withdraw my consent to the privacy notice.') : details.trim();
    if (!withdraw && text.length < 5) { Alert.alert('Add details', 'Add a few words so HR knows exactly what you need.'); return; }
    setBusy(true);
    try {
      await apiClient.post('/privacy/my-requests', { kind: withdraw ? 'WITHDRAW' : pick, details: text });
      Alert.alert('Sent to HR', 'HR will reply within 30 days. You can follow it in Tickets.');
      setAgree(false); setDetails(''); onDone();
    } catch (e: any) {
      Alert.alert('Could not send', e?.response?.data?.message || 'Please try again.');
    } finally { setBusy(false); }
  };

  return (
    <Modal visible={!!kind} transparent animationType="slide" onRequestClose={close}>
      <View style={s.backdrop}>
        <View style={s.sheet}>
          <View style={s.grabber} />
          <Text style={s.sheetTitle}>{withdraw ? 'Withdraw DPDP consent?' : 'Raise a privacy concern'}</Text>
          {withdraw ? (
            <>
              <View style={s.warnBox}>
                <Text style={s.warnTitle}>What happens if you withdraw consent</Text>
                <Text style={s.warnText}>• You won't be able to mark attendance in MIRA{'\n'}• Payslips and payroll in MIRA will pause{'\n'}• HR is notified and will set up a manual process with you</Text>
              </View>
              <TouchableOpacity style={s.checkRow} onPress={() => setAgree((v) => !v)} activeOpacity={0.8}>
                <View style={[s.box, agree && s.boxOn]}>{agree && <Check size={14} color="#FFF" />}</View>
                <Text style={s.checkText}>I understand attendance & payroll features will stop working.</Text>
              </TouchableOpacity>
            </>
          ) : (
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 12 }}>
              {REQUEST_KINDS.map((k) => (
                <TouchableOpacity key={k.id} style={[s.chip, pick === k.id && s.chipOn]} onPress={() => setPick(k.id)}>
                  <Text style={[s.chipText, pick === k.id && { color: '#FFF' }]}>{k.label}</Text>
                </TouchableOpacity>
              ))}
            </View>
          )}
          <TextInput
            style={s.textarea}
            placeholder={withdraw ? 'Reason (optional)' : 'Tell HR what you need'}
            placeholderTextColor="#94A3B8"
            multiline
            value={details}
            onChangeText={setDetails}
          />
          <View style={{ flexDirection: 'row', gap: 10, marginTop: 14 }}>
            <TouchableOpacity style={[s.soft, { flex: 1 }]} onPress={close}><Text style={s.softText}>{withdraw ? 'Keep consent' : 'Cancel'}</Text></TouchableOpacity>
            <TouchableOpacity
              style={[withdraw ? s.danger : s.primary, { flex: 1 }, ((withdraw && !agree) || busy) && { opacity: 0.5 }]}
              onPress={submit}
              disabled={(withdraw && !agree) || busy}
            >
              {busy ? <ActivityIndicator color={withdraw ? '#B91C1C' : '#FFF'} /> : <Text style={withdraw ? s.dangerText : s.primaryText}>{withdraw ? 'Withdraw consent' : 'Send to HR'}</Text>}
            </TouchableOpacity>
          </View>
        </View>
      </View>
    </Modal>
  );
}

const s = StyleSheet.create({
  card: { backgroundColor: '#FFF', borderRadius: 16, padding: 16, marginBottom: 14, borderWidth: 1, borderColor: '#E8EDF4' },
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  title: { fontSize: 15, fontWeight: '700', color: '#0F172A' },
  count: { fontSize: 12, color: '#64748B' },
  body: { fontSize: 13, color: '#334155', lineHeight: 19, marginTop: 10 },
  muted: { fontSize: 13, color: '#64748B' },
  link: { fontSize: 13, color: '#1373E5', fontWeight: '700' },
  pill: { paddingHorizontal: 9, paddingVertical: 3, borderRadius: 999 },
  pillText: { fontSize: 11, fontWeight: '700' },
  holdRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 10 },
  divider: { borderTopWidth: 1, borderTopColor: '#EEF2F7' },
  tag: { width: 36, height: 36, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  tagText: { fontSize: 11, fontWeight: '800' },
  holdTitle: { fontSize: 14, fontWeight: '700', color: '#0F172A' },
  holdSub: { fontSize: 12, color: '#64748B', marginTop: 1, flexShrink: 1 },
  avatar: { width: 34, height: 34, borderRadius: 17, backgroundColor: '#F3E8FF', alignItems: 'center', justifyContent: 'center' },
  avatarText: { fontSize: 12, fontWeight: '700', color: '#7E22CE' },
  primary: { height: 46, borderRadius: 12, backgroundColor: '#1373E5', alignItems: 'center', justifyContent: 'center' },
  primaryText: { color: '#FFF', fontWeight: '700', fontSize: 14 },
  soft: { height: 46, borderRadius: 12, backgroundColor: '#E8F1FD', alignItems: 'center', justifyContent: 'center' },
  softText: { color: '#1373E5', fontWeight: '700', fontSize: 14 },
  danger: { height: 46, borderRadius: 12, backgroundColor: '#FEF2F2', borderWidth: 1, borderColor: '#DC2626', alignItems: 'center', justifyContent: 'center' },
  dangerText: { color: '#B91C1C', fontWeight: '700', fontSize: 14 },
  backdrop: { flex: 1, backgroundColor: 'rgba(15,23,42,0.45)', justifyContent: 'flex-end' },
  sheet: { backgroundColor: '#FFF', borderTopLeftRadius: 22, borderTopRightRadius: 22, padding: 20, paddingBottom: 44 },
  grabber: { alignSelf: 'center', width: 40, height: 4, borderRadius: 2, backgroundColor: '#CBD5E1', marginBottom: 14 },
  sheetTitle: { fontSize: 18, fontWeight: '800', color: '#0F172A', marginBottom: 14 },
  warnBox: { backgroundColor: '#FEE2E2', borderWidth: 1, borderColor: '#FCA5A5', borderRadius: 12, padding: 14, marginBottom: 14 },
  warnTitle: { color: '#B91C1C', fontWeight: '700', fontSize: 13.5, marginBottom: 6 },
  warnText: { color: '#B91C1C', fontSize: 12.5, lineHeight: 19 },
  checkRow: { flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 12 },
  box: { width: 22, height: 22, borderRadius: 6, borderWidth: 1.5, borderColor: '#94A3B8', alignItems: 'center', justifyContent: 'center' },
  boxOn: { backgroundColor: '#DC2626', borderColor: '#DC2626' },
  checkText: { flex: 1, fontSize: 13, color: '#0F172A' },
  chip: { paddingHorizontal: 12, paddingVertical: 7, borderRadius: 999, backgroundColor: '#EEF2F7' },
  chipOn: { backgroundColor: '#1373E5' },
  chipText: { fontSize: 12.5, fontWeight: '600', color: '#334155' },
  textarea: { minHeight: 80, borderWidth: 1, borderColor: '#E2E8F0', backgroundColor: '#F8FAFC', borderRadius: 12, padding: 12, fontSize: 14, color: '#0F172A', textAlignVertical: 'top' },
});
