import React, { useEffect, useState } from 'react';
import {
  View, Text, StyleSheet, Modal, ScrollView, TouchableOpacity, TextInput, ActivityIndicator, Alert, Linking,
  KeyboardAvoidingView, Platform,
} from 'react-native';
import DocumentPicker from 'react-native-document-picker';
import { X, Plus, Trash2, CheckCircle2, Clock, Paperclip, Info } from 'lucide-react-native';
import { apiClient } from '../../api/apiClient';
import { Avatar } from '../../components/PersonSheet';

/**
 * Full & final settlement, as on the web (offboarding.html): preview → draft
 * (edit lines) → Super Admin approval → HR marks paid with proof.
 */
const LABEL: Record<string, string> = { TODO: 'Not started', NEW: 'Not started', DRAFT: 'Draft', PENDING_APPROVAL: 'Waiting: Super Admin', APPROVED: 'Approved, to pay', PAID: 'Paid' };
const TONE: Record<string, [string, string]> = { TODO: ['#F1F5F9', '#475569'], DRAFT: ['#FEF3C7', '#B45309'], PENDING_APPROVAL: ['#E0E7FF', '#4338CA'], APPROVED: ['#CFFAFE', '#0E7490'], PAID: ['#DCFCE7', '#15803D'] };
const EXIT = (t?: string) => (t === 'TERMINATION' ? 'Termination' : t === 'ABSCONDING' ? 'Absconding' : t === 'CONTRACT_END' ? 'Contract end' : 'Resignation');
const inr = (n: number) => `₹${Math.abs(Number(n) || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const date = (d?: string) => (d ? new Date(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '—');
const err = (e: any, f: string) => { const m = e?.response?.data?.message; return Array.isArray(m) ? m.join(', ') : m || f; };

export default function FnfSheet({ row, onClose, onChanged, isHr, isSuper }: { row: any | null; onClose: () => void; onChanged: () => void; isHr: boolean; isSuper: boolean }) {
  const [d, setD] = useState<any | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const [paidAt, setPaidAt] = useState('');
  const [paidRef, setPaidRef] = useState('');
  const [proof, setProof] = useState<{ url: string; name: string } | null>(null);
  const [uploading, setUploading] = useState(false);
  const id = row?.resignationId;

  const open = (rid: number) => {
    setD(null); setError(''); setNote(''); setPaidRef(''); setProof(null); setPaidAt(new Date().toISOString().slice(0, 10));
    apiClient.get(`/offboarding/resignations/${rid}/fnf`)
      .then((r) => { const x = r.data; setD({ ...x, fnf: x.fnf ? { ...x.fnf, lines: (x.fnf.lines || []).map((l: any) => ({ ...l })) } : null }); })
      .catch((e) => setError(err(e, 'Could not load the settlement.')));
  };
  useEffect(() => { if (id) open(id); }, [id]);

  const f = d?.fnf;
  const st = f?.status || 'TODO';
  const editable = st === 'DRAFT' && isHr && !d?.preview;
  const lines = (t: string) => (f?.lines || []).filter((l: any) => l.type === t);
  const total = (t: string) => lines(t).reduce((a: number, l: any) => a + (Number(l.amount) || 0), 0);
  const net = total('EARNING') - total('DEDUCTION');
  const setLine = (l: any, patch: any) => { Object.assign(l, patch); setD({ ...d }); };
  const addLine = (type: string) => { f.lines.push({ key: '', label: '', type, amount: 0, auto: false }); setD({ ...d }); };
  const delLine = (l: any) => { f.lines = f.lines.filter((x: any) => x !== l); setD({ ...d }); };

  const run = async (fn: () => Promise<any>, done: string) => {
    setBusy(true); setError('');
    try { await fn(); onChanged(); open(id); Alert.alert('Done', done); }
    catch (e) { setError(err(e, 'Something went wrong.')); }
    finally { setBusy(false); }
  };
  const ask = (title: string, msg: string, go: () => void) => Alert.alert(title, msg, [{ text: 'Cancel', style: 'cancel' }, { text: 'Yes', onPress: go }]);
  const save = () => apiClient.put(`/offboarding/fnf/${f.id}`, { lines: f.lines, notes: f.notes });
  const act = (a: string, body: any = {}) => apiClient.post(`/offboarding/fnf/${f.id}/${a}`, body);

  const prepare = () => ask(d?.preview ? 'Create draft?' : 'Recalculate auto lines?', d?.preview ? 'This saves the settlement as a draft you can edit.' : 'Auto-calculated lines are worked out again.',
    () => run(() => apiClient.post(`/offboarding/resignations/${id}/fnf/prepare`, {}), d?.preview ? 'Draft created.' : 'Recalculated.'));
  const saveDraft = () => run(save, 'Draft saved.');
  const submit = () => ask('Send to Super Admin?', `Net ${net < 0 ? 'recovery' : 'payable'} ${inr(net)} goes for approval.`, () => run(async () => { await save(); await act('submit', { note }); }, 'Sent to Super Admin.'));
  const approve = () => ask('Approve settlement?', `Approve ${inr(net)} ${net < 0 ? 'recovery' : 'payout'}.`, () => run(() => act('approve', { note }), 'Approved.'));
  const sendBack = () => { if (!note.trim()) { setError('Say what needs changing.'); return; } ask('Send back to HR?', note, () => run(() => act('reject', { note }), 'Sent back.')); };
  const markPaid = () => {
    if (!proof) { setError('Upload the payment proof first.'); return; }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(paidAt)) { setError('Paid date must look like 2026-12-10.'); return; }
    ask('Mark as paid?', `Mark ${inr(net)} as paid on ${date(paidAt)}?`, () => run(() => act('paid', { paidAt, paidRef, paidProofUrl: proof.url }), 'Marked paid.'));
  };
  const pickProof = async () => {
    try {
      const [file] = await DocumentPicker.pick({ type: [DocumentPicker.types.images, DocumentPicker.types.pdf], copyTo: 'cachesDirectory' });
      setUploading(true); setError('');
      const fd = new FormData();
      fd.append('file', { uri: file.fileCopyUri || file.uri, name: file.name || 'proof', type: file.type || 'application/octet-stream' } as any);
      const r = await apiClient.post('/upload', fd, { headers: { 'Content-Type': 'multipart/form-data' } });
      setProof({ url: r.data?.url, name: file.name || 'proof' });
    } catch (e: any) { if (!DocumentPicker.isCancel(e)) setError(err(e, 'Upload failed.')); }
    finally { setUploading(false); }
  };

  const emp = d?.resignation?.employee || row?.employee;
  const [bg, fg] = TONE[st] || TONE.TODO;

  return (
    <Modal visible={!!row} transparent animationType="slide" onRequestClose={() => { if (!busy) onClose(); }}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={s.bottom}>
        <View style={s.sheet}>
          <View style={s.grab} />
          <View style={s.head}>
            <Avatar person={emp} size={44} />
            <View style={{ flex: 1 }}>
              <Text style={s.name} numberOfLines={1}>{`${emp?.firstName || ''} ${emp?.lastName || ''}`.trim()}</Text>
              <Text style={s.sub} numberOfLines={1}>{[emp?.employeeCode && `#${emp.employeeCode}`, emp?.designation?.name, emp?.department?.name].filter(Boolean).join(' · ')}</Text>
            </View>
            <TouchableOpacity style={s.close} disabled={busy} onPress={onClose}><X size={18} color="#334155" /></TouchableOpacity>
          </View>

          {!d && !error ? <ActivityIndicator style={{ margin: 40 }} color="#1373E5" /> : (
            <ScrollView contentContainerStyle={s.body} keyboardShouldPersistTaps="handled">
              <View style={s.statusRow}>
                <Text style={s.lbl}>Full & final settlement</Text>
                <Text style={[s.pill, { backgroundColor: bg, color: fg }]}>{d?.preview ? 'Preview' : LABEL[st] ?? st}</Text>
              </View>

              {!!d && (
                <View style={s.grid}>
                  <Tile label="Last working day" value={date(f?.lastWorkingDay || d.resignation?.approvedLastWorkingDay || d.resignation?.intendedLastWorkingDay)} sub={EXIT(d.resignation?.exitType)} />
                  <Tile label="Settlement due" value={date(f?.dueDate)} sub="Target payout date" />
                  {!!f?.basis && <Tile label="Monthly gross" value={inr(f.basis.grossMonthly)} sub={`LOP ${f.basis.lopDays}d · last slip ${f.basis.lastPayslip || 'none'}`} />}
                </View>
              )}
              {!!f?.basis?.noStructure && <Banner tone="warn" text="No salary structure found. Add earning and deduction lines by hand." />}
              {!!f?.basis?.months?.length && (
                <View style={s.months}>
                  {f.basis.months.map((m: any) => (
                    <Text key={m.month} style={s.monthText}><Text style={{ fontWeight: '700', color: '#0F172A' }}>{m.month}</Text> · {m.days} days · {m.lopDays} LOP · {inr(m.perDay)}/day</Text>
                  ))}
                </View>
              )}

              {!!d && !f && <Banner tone="warn" text="The exit isn't approved yet. Approve the resignation first to prepare the settlement." />}
              {!!d?.preview && <Banner tone="info" text="Preview, not saved yet. Holidays, week offs and approved paid leave are paid; other unworked days are LOP. No leave encashment. Create a draft to edit." />}
              {st === 'PAID' && (
                <View style={s.paid}>
                  <CheckCircle2 size={18} color="#15803D" />
                  <View style={{ flex: 1, gap: 2 }}>
                    <Text style={s.paidT}>Paid on {date(f.paidAt)}{f.paidRef ? ` · Ref ${f.paidRef}` : ''}</Text>
                    {!!f.paidProofUrl && <Text style={s.link} onPress={() => Linking.openURL(f.paidProofUrl)}>View payment proof</Text>}
                  </View>
                </View>
              )}

              {!!f && ['EARNING', 'DEDUCTION'].map((t) => (
                <View key={t} style={s.col}>
                  <View style={s.colHead}>
                    <View style={[s.badge, { backgroundColor: t === 'EARNING' ? '#DCFCE7' : '#FEE2E2' }]}><Text style={{ color: t === 'EARNING' ? '#15803D' : '#B91C1C', fontWeight: '800' }}>{t === 'EARNING' ? '+' : '−'}</Text></View>
                    <Text style={[s.colTitle, { flex: 1 }]}>{t === 'EARNING' ? 'Earnings' : 'Deductions'}</Text>
                    {editable && <TouchableOpacity style={s.add} onPress={() => addLine(t)}><Plus size={13} color="#1373E5" /><Text style={s.addText}>Add</Text></TouchableOpacity>}
                  </View>
                  {lines(t).map((l: any, i: number) => (
                    <View key={i} style={s.line}>
                      {editable && !l.auto
                        ? <TextInput style={[s.in, { flex: 1 }]} value={l.label} onChangeText={(v) => setLine(l, { label: v })} placeholder={t === 'EARNING' ? 'Bonus, reimbursement…' : 'Notice recovery, advance…'} placeholderTextColor="#94A3B8" />
                        : <Text style={s.lineLbl} numberOfLines={2}>{l.label}{l.auto ? <Text style={s.auto}>  AUTO</Text> : null}</Text>}
                      {editable
                        ? <TextInput style={[s.in, s.amt]} value={String(l.amount ?? '')} onChangeText={(v) => setLine(l, { amount: v.replace(/[^0-9.]/g, '') })} keyboardType="decimal-pad" />
                        : <Text style={s.lineVal}>{inr(l.amount)}</Text>}
                      {editable && !l.auto && <TouchableOpacity hitSlop={8} onPress={() => delLine(l)}><Trash2 size={15} color="#DC2626" /></TouchableOpacity>}
                    </View>
                  ))}
                  {!lines(t).length && <Text style={s.empty}>No {t === 'EARNING' ? 'earnings' : 'deductions'}.</Text>}
                  <View style={s.sum}><Text style={s.sumL}>Total</Text><Text style={s.sumV}>{inr(total(t))}</Text></View>
                </View>
              ))}

              {!!f && (
                <View style={[s.net, net < 0 && { backgroundColor: '#FEF2F2' }]}>
                  <Text style={s.lbl}>{net < 0 ? 'Recoverable from employee' : 'Net payable to employee'}</Text>
                  <Text style={[s.netV, net < 0 && { color: '#DC2626' }]}>{inr(net)}</Text>
                  <Text style={s.sub}>Earnings {inr(total('EARNING'))} − Deductions {inr(total('DEDUCTION'))}</Text>
                </View>
              )}

              {!!f && (editable || !!f.notes) && (
                <View style={{ gap: 6 }}>
                  <Text style={s.lbl}>Notes</Text>
                  <TextInput style={[s.in, { minHeight: 64, textAlignVertical: 'top' }]} value={f.notes || ''} editable={editable} onChangeText={(v) => setLine(f, { notes: v })} multiline placeholder="Breakdown notes, recovery remarks…" placeholderTextColor="#94A3B8" />
                </View>
              )}

              {st === 'PENDING_APPROVAL' && isSuper && (
                <TextInput style={s.in} value={note} onChangeText={setNote} placeholder="Review note (needed to send back)" placeholderTextColor="#94A3B8" />
              )}
              {st === 'APPROVED' && isHr && (
                <View style={{ gap: 8 }}>
                  <View style={{ flexDirection: 'row', gap: 8 }}>
                    <TextInput style={[s.in, { flex: 1 }]} value={paidAt} onChangeText={setPaidAt} placeholder="Paid date 2026-12-10" placeholderTextColor="#94A3B8" autoCapitalize="none" />
                    <TextInput style={[s.in, { flex: 1.4 }]} value={paidRef} onChangeText={setPaidRef} placeholder="UTR / reference" placeholderTextColor="#94A3B8" autoCapitalize="characters" />
                  </View>
                  <TouchableOpacity style={s.upload} onPress={pickProof} disabled={uploading}>
                    {uploading ? <ActivityIndicator size="small" color="#1373E5" /> : <Paperclip size={15} color="#1373E5" />}
                    <Text style={s.uploadText} numberOfLines={1}>{uploading ? 'Uploading…' : proof ? proof.name : 'Upload payment proof *'}</Text>
                  </TouchableOpacity>
                </View>
              )}
              {st === 'PENDING_APPROVAL' && !isSuper && <Banner tone="info" text="Waiting for Super Admin approval before the payout can be recorded." />}
              {!!error && <Text style={s.error}>{error}</Text>}
            </ScrollView>
          )}

          {!!f && isHr && (
            <View style={s.foot}>
              {(d.preview || st === 'DRAFT') && <Btn label={d.preview ? 'Create draft' : 'Recalculate'} onPress={prepare} busy={busy} ghost={!d.preview} />}
              {editable && <Btn label="Save" onPress={saveDraft} busy={busy} ghost />}
              {editable && <Btn label="Send for approval" onPress={submit} busy={busy} />}
              {st === 'PENDING_APPROVAL' && isSuper && <Btn label="Send back" onPress={sendBack} busy={busy} ghost />}
              {st === 'PENDING_APPROVAL' && isSuper && <Btn label="Approve" onPress={approve} busy={busy} />}
              {st === 'APPROVED' && <Btn label="Mark paid" onPress={markPaid} busy={busy || uploading} />}
              {st === 'PAID' && <View style={s.locked}><Clock size={14} color="#64748B" /><Text style={s.sub}>Settlement is locked and paid</Text></View>}
            </View>
          )}
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const Tile = ({ label, value, sub }: any) => (
  <View style={s.tile}><Text style={s.lbl}>{label}</Text><Text style={s.tileV}>{value}</Text>{!!sub && <Text style={s.tileS} numberOfLines={1}>{sub}</Text>}</View>
);
const Banner = ({ tone, text }: { tone: 'info' | 'warn'; text: string }) => (
  <View style={[s.banner, tone === 'warn' && { backgroundColor: '#FFFBEB', borderColor: '#FDE68A' }]}>
    <Info size={14} color={tone === 'warn' ? '#B45309' : '#1373E5'} /><Text style={[s.bannerText, tone === 'warn' && { color: '#92400E' }]}>{text}</Text>
  </View>
);
const Btn = ({ label, onPress, busy, ghost }: any) => (
  <TouchableOpacity style={[s.btn, ghost ? s.btnGhost : s.btnPrimary, busy && { opacity: 0.6 }]} disabled={busy} onPress={onPress}>
    <Text style={[s.btnText, ghost && { color: '#334155' }]} numberOfLines={1}>{label}</Text>
  </TouchableOpacity>
);

const s = StyleSheet.create({
  bottom: { flex: 1, backgroundColor: 'rgba(15,23,42,0.4)', justifyContent: 'flex-end' },
  sheet: { backgroundColor: '#F8FAFC', borderTopLeftRadius: 22, borderTopRightRadius: 22, maxHeight: '92%', paddingBottom: 24 },
  grab: { alignSelf: 'center', width: 40, height: 4, borderRadius: 2, backgroundColor: '#E2E8F0', marginTop: 8, marginBottom: 8 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 16, paddingBottom: 10 },
  name: { fontSize: 16, fontWeight: '700', color: '#0F172A' },
  sub: { fontSize: 11.5, color: '#64748B' },
  close: { width: 34, height: 34, borderRadius: 17, backgroundColor: '#EEF2F7', alignItems: 'center', justifyContent: 'center' },
  body: { paddingHorizontal: 16, paddingBottom: 16, gap: 12 },
  statusRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  lbl: { fontSize: 11, color: '#64748B', fontWeight: '600' },
  pill: { fontSize: 10.5, fontWeight: '700', paddingHorizontal: 8, paddingVertical: 3, borderRadius: 999, overflow: 'hidden' },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  tile: { flexGrow: 1, flexBasis: '30%', backgroundColor: '#fff', borderRadius: 12, borderWidth: 1, borderColor: '#E8EDF4', padding: 10, gap: 2 },
  tileV: { fontSize: 13, fontWeight: '700', color: '#0F172A' },
  tileS: { fontSize: 10.5, color: '#94A3B8' },
  months: { backgroundColor: '#fff', borderRadius: 12, borderWidth: 1, borderColor: '#E8EDF4', padding: 10, gap: 4 },
  monthText: { fontSize: 11.5, color: '#64748B' },
  banner: { flexDirection: 'row', gap: 8, backgroundColor: '#EFF6FF', borderWidth: 1, borderColor: '#BFDBFE', borderRadius: 10, padding: 10 },
  bannerText: { flex: 1, fontSize: 12, color: '#1E3A8A', lineHeight: 17 },
  paid: { flexDirection: 'row', gap: 8, backgroundColor: '#F0FDF4', borderWidth: 1, borderColor: '#BBF7D0', borderRadius: 10, padding: 10 },
  paidT: { fontSize: 12.5, fontWeight: '700', color: '#14532D' },
  link: { fontSize: 12, color: '#1373E5', fontWeight: '600' },
  col: { backgroundColor: '#fff', borderRadius: 12, borderWidth: 1, borderColor: '#E8EDF4', padding: 12, gap: 8 },
  colHead: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  badge: { width: 22, height: 22, borderRadius: 6, alignItems: 'center', justifyContent: 'center' },
  colTitle: { fontSize: 13.5, fontWeight: '700', color: '#0F172A' },
  add: { flexDirection: 'row', alignItems: 'center', gap: 3, paddingHorizontal: 8, paddingVertical: 4, borderRadius: 8, backgroundColor: '#EAF2FE' },
  addText: { fontSize: 11.5, fontWeight: '600', color: '#1373E5' },
  line: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  lineLbl: { flex: 1, fontSize: 12.5, color: '#334155' },
  auto: { fontSize: 9, fontWeight: '800', color: '#6366F1' },
  lineVal: { fontSize: 12.5, fontWeight: '600', color: '#0F172A' },
  in: { borderWidth: 1, borderColor: '#E2E8F0', borderRadius: 10, backgroundColor: '#fff', paddingHorizontal: 10, paddingVertical: 8, fontSize: 13, color: '#0F172A' },
  amt: { width: 100, textAlign: 'right' },
  empty: { fontSize: 12, color: '#94A3B8' },
  sum: { flexDirection: 'row', justifyContent: 'space-between', borderTopWidth: 1, borderTopColor: '#F1F5F9', paddingTop: 8 },
  sumL: { fontSize: 12, color: '#64748B' },
  sumV: { fontSize: 13, fontWeight: '700', color: '#0F172A' },
  net: { alignItems: 'center', gap: 4, backgroundColor: '#EAF2FE', borderRadius: 12, padding: 14 },
  netV: { fontSize: 20, fontWeight: '800', color: '#0F172A' },
  upload: { flexDirection: 'row', alignItems: 'center', gap: 8, borderWidth: 1, borderStyle: 'dashed', borderColor: '#93C5FD', borderRadius: 10, padding: 11, backgroundColor: '#fff' },
  uploadText: { flex: 1, fontSize: 12.5, color: '#1373E5', fontWeight: '600' },
  error: { fontSize: 12, color: '#DC2626', textAlign: 'center' },
  foot: { flexDirection: 'row', gap: 8, paddingHorizontal: 16, paddingTop: 10, borderTopWidth: 1, borderTopColor: '#E8EDF4' },
  btn: { flex: 1, height: 40, borderRadius: 10, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 6 },
  btnPrimary: { backgroundColor: '#1373E5' },
  btnGhost: { backgroundColor: '#fff', borderWidth: 1, borderColor: '#E2E8F0' },
  btnText: { color: '#fff', fontWeight: '700', fontSize: 12.5 },
  locked: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, height: 40 },
});
