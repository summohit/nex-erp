import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { View, Text, StyleSheet, TouchableOpacity, TextInput, Modal, ScrollView, ActivityIndicator, Alert, KeyboardAvoidingView, Platform } from 'react-native';
import { X, Search, MessageCircle, Clock, ChevronRight } from 'lucide-react-native';
import { apiClient } from '../../api/apiClient';
import { Avatar } from '../../components/PersonSheet';

/**
 * Draft review and salary queries for Salary Processing, as on the web
 * (Point 12, 29 Nov 2026). Opening or reopening a review emails and notifies
 * everyone with a draft payslip; only the Super Admin changes a deadline once
 * a review exists. HR cannot change a Super Admin answer or a closed query.
 */
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const err = (e: any, f: string) => { const m = e?.response?.data?.message; return Array.isArray(m) ? m.join(', ') : m || f; };
const istDate = (d: Date) => new Date(d.getTime() + 330 * 60000).toISOString().slice(0, 10);
const istPlus = (days: number) => istDate(new Date(Date.now() + days * 86400000));
const when = (d: string) => new Date(d).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' });
const ask = (title: string, msg: string, ok: string) => new Promise<boolean>(res => Alert.alert(title, msg, [
  { text: 'Cancel', style: 'cancel', onPress: () => res(false) }, { text: ok, onPress: () => res(true) },
], { cancelable: true, onDismiss: () => res(false) }));

export function useReviewStatus(month: number, year: number) {
  const [status, setStatus] = useState<any | null>(null);
  const load = useCallback(() => {
    apiClient.get('/payroll/review', { params: { month, year } }).then(r => setStatus(r.data)).catch(() => setStatus(null));
  }, [month, year]);
  useEffect(() => { load(); }, [load]);
  return { status, reload: load };
}

/** The button in the actions card: state of the review and open queries. */
export function ReviewButton({ status, onPress }: { status: any; onPress: () => void }) {
  const rv = status?.review; const open = !!status?.open; const q = status?.queries?.open || 0;
  const [bg, bd, fg] = open ? ['#F0FDF4', '#BBF7D0', '#15803D'] : rv ? ['#F8FAFC', '#E2E8F0', '#475569'] : ['#FFFBEB', '#FDE68A', '#B45309'];
  return (
    <TouchableOpacity style={[s.rvBtn, { backgroundColor: bg, borderColor: bd }]} onPress={onPress} activeOpacity={0.8}>
      <View style={[s.dot, { backgroundColor: fg }]} />
      <View style={{ flex: 1 }}>
        <Text style={[s.rvTitle, { color: fg }]} numberOfLines={1}>{open ? `Review open · until ${when(rv.deadline)}` : rv ? 'Review closed' : 'Open employee review'}</Text>
        <Text style={s.rvSub} numberOfLines={1}>{rv ? 'Employees check their draft salary' : 'Send drafts to everyone for corrections'}</Text>
      </View>
      {q > 0 && <Text style={s.qBadge}>{q} {q === 1 ? 'query' : 'queries'}</Text>}
      <ChevronRight size={16} color="#94A3B8" />
    </TouchableOpacity>
  );
}

export function ReviewSheet({ month, year, status, hasDrafts, isSuper, onClose, onChanged, onQueries }: {
  month: number; year: number; status: any; hasDrafts: boolean; isSuper: boolean;
  onClose: () => void; onChanged: () => void; onQueries: () => void;
}) {
  const rv = status?.review; const open = !!status?.open; const qc = status?.queries;
  const [date, setDate] = useState(rv?.deadline && open ? istDate(new Date(rv.deadline)) : istPlus(3));
  const [busy, setBusy] = useState(false);
  const valid = () => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) { Alert.alert('Use the date format YYYY-MM-DD'); return false; }
    if (date < istDate(new Date())) { Alert.alert('The deadline must be today or later'); return false; }
    return true;
  };
  const run = async (fn: () => Promise<any>, ok: string) => {
    setBusy(true);
    try { const r = await fn(); Alert.alert('Done', typeof ok === 'string' ? ok.replace('{n}', String(r?.data?.notified ?? '')) : ok); onChanged(); }
    catch (e) { Alert.alert('Could not save', err(e, 'Please try again.')); }
    finally { setBusy(false); }
  };
  const openReview = async () => {
    if (!valid()) return;
    if (!await ask(`${rv ? 'Reopen' : 'Open'} the review?`, `Open the draft review until ${date} (11:59 PM)?\n\nEveryone with a draft payslip for ${MONTHS[month - 1]} ${year} gets an email and an app notice to check it.`, rv ? 'Reopen' : 'Open review')) return;
    run(() => apiClient.post('/payroll/review/open', { month, year, deadline: date }), 'Review open · {n} people notified');
  };
  const update = async () => {
    if (!valid()) return;
    if (!await ask('Change the deadline?', `New deadline: ${date} (11:59 PM).`, 'Change')) return;
    run(() => apiClient.put('/payroll/review', { month, year, deadline: date }), 'Deadline changed');
  };
  const close = async () => {
    if (!await ask('Close the review now?', 'Employees will no longer see their draft or raise queries.', 'Close review')) return;
    run(() => apiClient.put('/payroll/review', { month, year, close: true }), 'Review closed');
  };
  return (
    <Modal visible transparent animationType="slide" onRequestClose={() => { if (!busy) onClose(); }}>
      <View style={s.overlay}>
        <View style={s.sheet}>
          <View style={s.grab} />
          <View style={s.head}>
            <View style={{ flex: 1 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <Text style={s.title}>Employee review</Text>
                <Text style={[s.chip, open ? { backgroundColor: '#DCFCE7', color: '#15803D' } : rv ? {} : { backgroundColor: '#FEF3C7', color: '#B45309' }]}>{open ? 'Open' : rv ? 'Closed' : 'Not opened'}</Text>
              </View>
              <Text style={s.sub}>{rv ? `${open ? 'Open until' : 'Deadline was'} ${when(rv.deadline)}` : "Employees can't see their draft payslips yet"}</Text>
            </View>
            <TouchableOpacity style={s.close} onPress={onClose} disabled={busy}><X size={18} color="#334155" /></TouchableOpacity>
          </View>
          <View style={{ paddingHorizontal: 16, gap: 12 }}>
            {!!qc && (
              <TouchableOpacity style={[s.qCard, qc.open > 0 && { borderColor: '#FDE68A', backgroundColor: '#FFFBEB' }]} onPress={onQueries} activeOpacity={0.8}>
                <View style={s.qIco}><MessageCircle size={17} color="#1373E5" /></View>
                <View style={{ flex: 1 }}>
                  <Text style={s.qTitle}>Salary queries</Text>
                  <Text style={s.sub}><Text style={qc.open > 0 ? { color: '#B45309', fontWeight: '700' } : undefined}>{qc.open} open</Text> · {qc.answered} answered{qc.closed ? ` · ${qc.closed} closed` : ''}</Text>
                </View>
                <Text style={s.view}>View</Text>
              </TouchableOpacity>
            )}
            {(!rv || isSuper) && (
              <View style={{ gap: 6 }}>
                <Text style={s.label}>Review deadline (YYYY-MM-DD)</Text>
                <View style={{ flexDirection: 'row', gap: 8 }}>
                  <TextInput style={[s.input, { flex: 1 }]} value={date} onChangeText={setDate} placeholder={istPlus(3)} placeholderTextColor="#94A3B8" />
                  {!rv && <Btn label="Open review" onPress={openReview} busy={busy} disabled={!hasDrafts} />}
                  {rv && open && <Btn label="Update" onPress={update} busy={busy} />}
                  {rv && !open && <Btn label="Reopen" onPress={openReview} busy={busy} />}
                </View>
                {!rv && !hasDrafts && <Text style={s.hint}>Generate draft payslips first.</Text>}
              </View>
            )}
            {open && (
              <View style={s.foot}>
                <Text style={[s.sub, { flex: 1 }]}>Stop accepting employee queries</Text>
                <TouchableOpacity style={s.danger} onPress={close} disabled={busy}><Text style={s.dangerText}>Close now</Text></TouchableOpacity>
              </View>
            )}
          </View>
        </View>
      </View>
    </Modal>
  );
}

const Btn = ({ label, onPress, busy, disabled }: any) => (
  <TouchableOpacity style={[s.btn, (busy || disabled) && { opacity: 0.5 }]} onPress={onPress} disabled={busy || disabled}>
    {busy ? <ActivityIndicator color="#FFF" /> : <Text style={s.btnText}>{label}</Text>}
  </TouchableOpacity>
);

type QF = 'OPEN' | 'ANSWERED' | 'CLOSED' | 'ALL';
export function QueriesSheet({ month, year, isSuper, onClose, onChanged }: { month: number; year: number; isSuper: boolean; onClose: () => void; onChanged: () => void }) {
  const [list, setList] = useState<any[] | null>(null);
  const [f, setF] = useState<QF>('OPEN');
  const [q, setQ] = useState('');
  const [drafts, setDrafts] = useState<Record<number, string>>({});
  const [busyId, setBusyId] = useState<number | null>(null);
  const load = useCallback(() => {
    apiClient.get('/payroll/review/queries', { params: { month, year } }).then(r => setList(r.data || [])).catch(e => { setList([]); Alert.alert('Could not load queries', err(e, '')); });
  }, [month, year]);
  useEffect(() => { load(); }, [load]);
  const counts = useMemo(() => {
    const c: Record<QF, number> = { OPEN: 0, ANSWERED: 0, CLOSED: 0, ALL: 0 };
    for (const x of list || []) { c.ALL++; if (c[x.status as QF] !== undefined) c[x.status as QF]++; }
    return c;
  }, [list]);
  const name = (x: any) => x.employee ? `${x.employee.firstName} ${x.employee.lastName || ''}`.trim() : `#${x.employeeId}`;
  const shown = (list || []).filter(x => (f === 'ALL' || x.status === f) && (!q || `${name(x)} ${x.employee?.employeeCode || ''}`.toLowerCase().includes(q.toLowerCase())));
  const canEdit = (x: any) => isSuper || (x.status !== 'CLOSED' && x.answeredByRole !== 'SUPERADMIN');
  const save = async (x: any, status?: string) => {
    const text = (drafts[x.id] ?? '').trim();
    if (!text && !status) { Alert.alert('Write an answer'); return; }
    const verb = status === 'CLOSED' ? (text ? 'Send the answer and close this query?' : 'Close this query?') : status === 'OPEN' ? 'Reopen this query?' : 'Send this answer?';
    if (!await ask(verb, `${name(x)} · ${x.lineLabel}${text ? `\n\n"${text}"` : ''}\n\nThe employee sees it in their draft review.`, 'Yes')) return;
    setBusyId(x.id);
    try {
      await apiClient.put(`/payroll/review/queries/${x.id}`, { ...(text ? { answer: text } : {}), ...(status ? { status } : {}) });
      setDrafts(d => { const n = { ...d }; delete n[x.id]; return n; });
      load(); onChanged();
    } catch (e) { Alert.alert('Could not save', err(e, 'Please try again.')); }
    finally { setBusyId(null); }
  };
  const TONE: Record<string, [string, string]> = { OPEN: ['#FEF3C7', '#B45309'], ANSWERED: ['#DCFCE7', '#15803D'], CLOSED: ['#F1F5F9', '#475569'] };
  return (
    <Modal visible transparent animationType="slide" onRequestClose={onClose}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : 'height'} style={s.overlay}>
        <View style={[s.sheet, { height: '92%' }]}>
          <View style={s.grab} />
          <View style={s.head}>
            <View style={{ flex: 1 }}>
              <Text style={s.title}>Salary queries</Text>
              <Text style={s.sub}>{MONTHS[month - 1]} {year}</Text>
            </View>
            <TouchableOpacity style={s.close} onPress={onClose}><X size={18} color="#334155" /></TouchableOpacity>
          </View>
          <View style={{ paddingHorizontal: 16, gap: 8 }}>
            <View style={s.seg}>
              {(['OPEN', 'ANSWERED', 'CLOSED', 'ALL'] as QF[]).map(k => (
                <TouchableOpacity key={k} style={[s.segBtn, f === k && s.segOn]} onPress={() => setF(k)}>
                  <Text style={[s.segText, f === k && { color: '#1373E5' }]} numberOfLines={1}>{k === 'ALL' ? 'All' : k[0] + k.slice(1).toLowerCase()} {counts[k]}</Text>
                </TouchableOpacity>
              ))}
            </View>
            <View style={s.search}><Search size={15} color="#94A3B8" /><TextInput style={s.searchIn} value={q} onChangeText={setQ} placeholder="Search employee or code" placeholderTextColor="#94A3B8" /></View>
          </View>
          <ScrollView contentContainerStyle={{ padding: 16, gap: 10, paddingBottom: 40 }} keyboardShouldPersistTaps="handled">
            {list === null && <ActivityIndicator color="#1373E5" />}
            {list !== null && shown.length === 0 && <Text style={[s.sub, { textAlign: 'center', marginTop: 20 }]}>No {f === 'ALL' ? '' : `${f.toLowerCase()} `}queries found.</Text>}
            {shown.map(x => {
              const [bg, fg] = TONE[x.status] || TONE.OPEN;
              const editable = canEdit(x);
              return (
                <View key={x.id} style={s.qItem}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                    <Avatar person={x.employee} size={36} />
                    <View style={{ flex: 1 }}>
                      <Text style={s.qName} numberOfLines={1}>{name(x)}</Text>
                      <Text style={s.hint} numberOfLines={1}>{x.lineLabel}{x.createdAt ? ` · ${when(x.createdAt)}` : ''}</Text>
                    </View>
                    <Text style={[s.chip, { backgroundColor: bg, color: fg }]}>{x.status[0] + x.status.slice(1).toLowerCase()}</Text>
                  </View>
                  <Text style={s.msg}>{x.message}</Text>
                  {!!x.answer && (
                    <View style={s.ans}>
                      <Text style={s.ansWho}>{x.answeredByRole === 'SUPERADMIN' ? 'Super Admin' : 'HR'}{x.answeredByName ? ` (${x.answeredByName})` : ''}</Text>
                      <Text style={s.msg}>{x.answer}</Text>
                    </View>
                  )}
                  {editable && x.status !== 'CLOSED' && (
                    <TextInput style={[s.input, { minHeight: 60, textAlignVertical: 'top', paddingTop: 8 }]} multiline value={drafts[x.id] ?? ''} onChangeText={t => setDrafts(d => ({ ...d, [x.id]: t }))}
                      placeholder={x.answer ? 'Change the answer' : 'Write an answer'} placeholderTextColor="#94A3B8" />
                  )}
                  <View style={{ flexDirection: 'row', gap: 8, justifyContent: 'flex-end' }}>
                    {busyId === x.id && <ActivityIndicator color="#1373E5" />}
                    {editable && x.status !== 'CLOSED' && <>
                      <TouchableOpacity style={s.ghost} onPress={() => save(x, 'CLOSED')} disabled={busyId === x.id}><Text style={s.ghostText}>Close</Text></TouchableOpacity>
                      <TouchableOpacity style={s.btn} onPress={() => save(x)} disabled={busyId === x.id}><Text style={s.btnText}>Send answer</Text></TouchableOpacity>
                    </>}
                    {x.status === 'CLOSED' && isSuper && (
                      <TouchableOpacity style={s.ghost} onPress={() => save(x, 'OPEN')} disabled={busyId === x.id}><Text style={s.ghostText}>Reopen query</Text></TouchableOpacity>
                    )}
                  </View>
                </View>
              );
            })}
          </ScrollView>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const s = StyleSheet.create({
  rvBtn: { flexDirection: 'row', alignItems: 'center', gap: 10, borderRadius: 12, borderWidth: 1, paddingHorizontal: 12, paddingVertical: 10 },
  dot: { width: 8, height: 8, borderRadius: 4 },
  rvTitle: { fontSize: 13, fontWeight: '700' },
  rvSub: { fontSize: 11, color: '#64748B' },
  qBadge: { fontSize: 11, fontWeight: '700', color: '#B91C1C', backgroundColor: '#FEE2E2', paddingHorizontal: 8, paddingVertical: 3, borderRadius: 999, overflow: 'hidden' },
  overlay: { flex: 1, backgroundColor: 'rgba(15,23,42,0.4)', justifyContent: 'flex-end' },
  sheet: { backgroundColor: '#F8FAFC', borderTopLeftRadius: 22, borderTopRightRadius: 22, paddingBottom: 24 },
  grab: { alignSelf: 'center', width: 40, height: 4, borderRadius: 2, backgroundColor: '#E2E8F0', marginVertical: 8 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 16, paddingBottom: 12 },
  title: { fontSize: 16, fontWeight: '700', color: '#0F172A' },
  sub: { fontSize: 12, color: '#64748B' },
  hint: { fontSize: 11.5, color: '#94A3B8' },
  label: { fontSize: 11.5, color: '#64748B', fontWeight: '600' },
  chip: { fontSize: 10.5, fontWeight: '700', color: '#475569', backgroundColor: '#F1F5F9', paddingHorizontal: 8, paddingVertical: 2, borderRadius: 999, overflow: 'hidden' },
  close: { width: 34, height: 34, borderRadius: 17, backgroundColor: '#EEF2F7', alignItems: 'center', justifyContent: 'center' },
  qCard: { flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: '#FFF', borderRadius: 12, borderWidth: 1, borderColor: '#E8EDF4', padding: 12 },
  qIco: { width: 34, height: 34, borderRadius: 10, backgroundColor: '#EAF2FE', alignItems: 'center', justifyContent: 'center' },
  qTitle: { fontSize: 13.5, fontWeight: '700', color: '#0F172A' },
  view: { fontSize: 12.5, fontWeight: '600', color: '#1373E5' },
  input: { borderWidth: 1, borderColor: '#E2E8F0', borderRadius: 10, paddingHorizontal: 10, height: 40, fontSize: 13, color: '#0F172A', backgroundColor: '#FFF' },
  btn: { height: 40, borderRadius: 10, backgroundColor: '#1373E5', alignItems: 'center', justifyContent: 'center', paddingHorizontal: 14 },
  btnText: { color: '#FFF', fontSize: 13, fontWeight: '600' },
  ghost: { height: 40, borderRadius: 10, backgroundColor: '#FFF', borderWidth: 1, borderColor: '#E2E8F0', alignItems: 'center', justifyContent: 'center', paddingHorizontal: 14 },
  ghostText: { color: '#334155', fontSize: 13, fontWeight: '600' },
  foot: { flexDirection: 'row', alignItems: 'center', gap: 8, borderTopWidth: 1, borderTopColor: '#E8EDF4', paddingTop: 12 },
  danger: { height: 38, borderRadius: 10, backgroundColor: '#FEF2F2', borderWidth: 1, borderColor: '#FECACA', alignItems: 'center', justifyContent: 'center', paddingHorizontal: 14 },
  dangerText: { color: '#B91C1C', fontSize: 13, fontWeight: '700' },
  seg: { flexDirection: 'row', backgroundColor: '#EEF2F7', borderRadius: 12, padding: 3 },
  segBtn: { flex: 1, alignItems: 'center', paddingVertical: 7, borderRadius: 9 },
  segOn: { backgroundColor: '#FFF' },
  segText: { fontSize: 12, fontWeight: '600', color: '#64748B' },
  search: { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: '#FFF', borderRadius: 12, borderWidth: 1, borderColor: '#E2E8F0', paddingHorizontal: 12, height: 40 },
  searchIn: { flex: 1, fontSize: 13, color: '#0F172A', padding: 0 },
  qItem: { backgroundColor: '#FFF', borderRadius: 14, borderWidth: 1, borderColor: '#E8EDF4', padding: 12, gap: 8 },
  qName: { fontSize: 13.5, fontWeight: '700', color: '#0F172A' },
  msg: { fontSize: 13, color: '#334155', lineHeight: 18 },
  ans: { backgroundColor: '#F0FDF4', borderRadius: 10, padding: 8, gap: 2 },
  ansWho: { fontSize: 11, fontWeight: '700', color: '#15803D' },
});
