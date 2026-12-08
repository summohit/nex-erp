import React, { useCallback, useEffect, useState } from 'react';
import {
  View, Text, ScrollView, TouchableOpacity, Modal, TextInput, ActivityIndicator, Alert,
  KeyboardAvoidingView, Platform, RefreshControl,
} from 'react-native';
import { Plus, X, Wallet } from 'lucide-react-native';
import { apiClient } from '../../../api/apiClient';
import { s } from './MilestonesTab';

/**
 * Budget / hours requests for a project, same API as the web tab.
 * Raise needs canRequest, approve / reject needs canApprove (both from the server).
 * The requester can withdraw a request that is still waiting.
 */
type Person = { id: number; firstName: string; lastName: string } | null;
type R = {
  id: number; status: 'REQUESTED' | 'APPROVED' | 'REJECTED' | 'CANCELLED';
  additionalHours: number | null; additionalBudget: number | null; reason: string;
  rejectionReason: string | null; createdAt: string; reviewedAt: string | null;
  hoursBefore: number | null; hoursAfter: number | null; budgetBefore: number | null; budgetAfter: number | null;
  requestedBy: Person; reviewedBy: Person;
};
type List = { requests: R[]; canRequest: boolean; canApprove: boolean; current: { estimatedHours: number | null; budgetAmount: number | null } };

const STATUS = {
  REQUESTED: { label: 'Awaiting approval', bg: '#FEF3C7', fg: '#B45309' },
  APPROVED: { label: 'Approved', bg: '#DCFCE7', fg: '#15803D' },
  REJECTED: { label: 'Rejected', bg: '#FEE2E2', fg: '#B91C1C' },
  CANCELLED: { label: 'Withdrawn', bg: '#F1F5F9', fg: '#475569' },
};
const money = (n?: number | null) => (n == null ? '—' : `₹${Number(n).toLocaleString('en-IN', { maximumFractionDigits: 0 })}`);
const hrs = (n?: number | null) => (n == null ? '—' : `${Number(n).toLocaleString('en-IN')} hrs`);
const name = (p: Person) => (p ? `${p.firstName || ''} ${p.lastName || ''}`.trim() : 'Unknown');
const day = (d?: string | null) => (d ? new Date(d).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '');

export default function BudgetRequestsTab({ projectId, myEmployeeId }: { projectId: number; myEmployeeId?: number }) {
  const [data, setData] = useState<List | null>(null);
  const [loading, setLoading] = useState(true);
  const [denied, setDenied] = useState(false);
  const [formOpen, setFormOpen] = useState(false);
  const [form, setForm] = useState({ hours: '', budget: '', reason: '' });
  const [saving, setSaving] = useState(false);
  const [busy, setBusy] = useState<number | null>(null);
  const [rejecting, setRejecting] = useState<R | null>(null);
  const [rejectNote, setRejectNote] = useState('');

  const load = useCallback(async () => {
    try {
      const { data } = await apiClient.get(`/projects/${projectId}/budget-requests`);
      setData(data);
    } catch (e: any) {
      if (e?.response?.status === 403) setDenied(true);
      else Alert.alert('Could not load budget requests', e?.response?.data?.message || 'Please try again.');
    } finally { setLoading(false); }
  }, [projectId]);
  useEffect(() => { load(); }, [load]);

  const submit = async () => {
    const h = Number(form.hours) || 0;
    const b = Number(form.budget) || 0;
    if (h <= 0 && b <= 0) { Alert.alert('Ask for additional hours, additional budget, or both.'); return; }
    if (!form.reason.trim()) { Alert.alert('A reason is required — it is what the approver rules on.'); return; }
    setSaving(true);
    try {
      await apiClient.post(`/projects/${projectId}/budget-requests`, {
        additionalHours: h > 0 ? h : null, additionalBudget: b > 0 ? b : null, reason: form.reason.trim(),
      });
      setFormOpen(false); load();
    } catch (e: any) {
      Alert.alert('Could not send that request', e?.response?.data?.message || 'Please try again.');
    } finally { setSaving(false); }
  };

  const review = async (r: R, decision: 'APPROVED' | 'REJECTED', reason?: string) => {
    setBusy(r.id);
    try {
      await apiClient.post(`/budget-requests/${r.id}/review`, { decision, reason });
      setRejecting(null); load();
    } catch (e: any) {
      Alert.alert('Could not save the decision', e?.response?.data?.message || 'Please try again.');
    } finally { setBusy(null); }
  };

  const approve = (r: R) => Alert.alert('Approve this request?', 'The project hours / budget will be updated.', [
    { text: 'Cancel', style: 'cancel' }, { text: 'Approve', onPress: () => review(r, 'APPROVED') },
  ]);
  const withdraw = (r: R) => Alert.alert('Withdraw this request?', '', [
    { text: 'Cancel', style: 'cancel' },
    { text: 'Withdraw', style: 'destructive', onPress: async () => {
      setBusy(r.id);
      try { await apiClient.post(`/budget-requests/${r.id}/cancel`, {}); load(); }
      catch (e: any) { Alert.alert('Could not withdraw', e?.response?.data?.message || 'Please try again.'); }
      finally { setBusy(null); }
    } },
  ]);

  if (loading) return <ActivityIndicator style={{ marginTop: 40 }} color="#1373E5" />;
  if (denied) return <View style={s.empty}><Wallet size={26} color="#94A3B8" /><Text style={s.emptyText}>You don't have access to budget requests.</Text></View>;
  const list = data?.requests || [];
  const waiting = list.filter((r) => r.status === 'REQUESTED').length;

  return (
    <View style={{ flex: 1 }}>
      <ScrollView contentContainerStyle={s.wrap} refreshControl={<RefreshControl refreshing={false} onRefresh={load} />}>
        <View style={s.kpi}>
          <View style={s.kpiCell}><Text style={s.kpiVal}>{hrs(data?.current.estimatedHours)}</Text><Text style={s.kpiLbl}>Estimated</Text></View>
          <View style={s.kpiCell}><Text style={s.kpiVal}>{money(data?.current.budgetAmount)}</Text><Text style={s.kpiLbl}>Budget</Text></View>
          <View style={s.kpiCell}><Text style={[s.kpiVal, waiting ? { color: '#B45309' } : null]}>{waiting}</Text><Text style={s.kpiLbl}>Waiting</Text></View>
        </View>

        {data?.canRequest && (
          <View style={[s.topRow, { justifyContent: 'flex-end' }]}>
            <TouchableOpacity style={s.addBtn} onPress={() => { setForm({ hours: '', budget: '', reason: '' }); setFormOpen(true); }}>
              <Plus size={15} color="#fff" /><Text style={s.addText}>Raise request</Text>
            </TouchableOpacity>
          </View>
        )}

        {list.length === 0 ? (
          <View style={s.empty}><Wallet size={26} color="#94A3B8" /><Text style={s.emptyText}>No budget requests yet</Text></View>
        ) : list.map((r) => {
          const st = STATUS[r.status] || STATUS.REQUESTED;
          const mine = myEmployeeId != null && r.requestedBy?.id === myEmployeeId;
          return (
            <View key={r.id} style={s.card}>
              <View style={s.row}>
                <Text style={s.name}>
                  {[r.additionalHours ? `+${hrs(r.additionalHours)}` : null, r.additionalBudget ? `+${money(r.additionalBudget)}` : null].filter(Boolean).join(' · ')}
                </Text>
                <View style={[s.pill, { backgroundColor: st.bg }]}><Text style={[s.pillText, { color: st.fg }]}>{st.label}</Text></View>
              </View>
              <Text style={s.desc}>{r.reason}</Text>
              <Text style={s.meta}>By {name(r.requestedBy)} · {day(r.createdAt)}</Text>
              {r.status === 'APPROVED' && r.hoursBefore !== r.hoursAfter && <Text style={s.meta}>Hours {hrs(r.hoursBefore)} → {hrs(r.hoursAfter)}</Text>}
              {r.status === 'APPROVED' && r.budgetBefore !== r.budgetAfter && <Text style={s.meta}>Budget {money(r.budgetBefore)} → {money(r.budgetAfter)}</Text>}
              {r.reviewedBy && r.status !== 'REQUESTED' && <Text style={s.meta}>{st.label} by {name(r.reviewedBy)} · {day(r.reviewedAt)}</Text>}
              {!!r.rejectionReason && <Text style={[s.meta, { color: '#B91C1C' }]}>Reason: {r.rejectionReason}</Text>}
              {r.status === 'REQUESTED' && (data?.canApprove || mine) && (
                <View style={{ flexDirection: 'row', gap: 8, marginTop: 4 }}>
                  {busy === r.id ? <ActivityIndicator color="#1373E5" /> : <>
                    {data?.canApprove && <>
                      <TouchableOpacity style={btn('#fff', '#FCA5A5')} onPress={() => { setRejectNote(''); setRejecting(r); }}><Text style={{ fontSize: 13, fontWeight: '600', color: '#DC2626' }}>Reject</Text></TouchableOpacity>
                      <TouchableOpacity style={btn('#1373E5', '#1373E5')} onPress={() => approve(r)}><Text style={{ fontSize: 13, fontWeight: '600', color: '#fff' }}>Approve</Text></TouchableOpacity>
                    </>}
                    {mine && !data?.canApprove && (
                      <TouchableOpacity style={btn('#fff', '#E2E8F0')} onPress={() => withdraw(r)}><Text style={{ fontSize: 13, fontWeight: '600', color: '#475569' }}>Withdraw</Text></TouchableOpacity>
                    )}
                  </>}
                </View>
              )}
            </View>
          );
        })}
      </ScrollView>

      <Modal visible={formOpen} transparent animationType="slide" onRequestClose={() => setFormOpen(false)}>
        <KeyboardAvoidingView style={s.formWrap} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
          <View style={s.formSheet}>
            <View style={s.formHead}>
              <Text style={s.formTitle}>Raise budget request</Text>
              <TouchableOpacity onPress={() => setFormOpen(false)}><X size={20} color="#64748B" /></TouchableOpacity>
            </View>
            <ScrollView contentContainerStyle={{ padding: 16, gap: 10 }} keyboardShouldPersistTaps="handled">
              <Text style={s.hint}>Now: {hrs(data?.current.estimatedHours)} · {money(data?.current.budgetAmount)}</Text>
              <View style={{ flexDirection: 'row', gap: 10 }}>
                <View style={{ flex: 1 }}>
                  <Text style={s.label}>Additional hours</Text>
                  <TextInput style={s.input} keyboardType="numeric" value={form.hours} onChangeText={(v) => setForm({ ...form, hours: v.replace(/[^0-9.]/g, '') })} />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={s.label}>Additional budget (₹)</Text>
                  <TextInput style={s.input} keyboardType="numeric" value={form.budget} onChangeText={(v) => setForm({ ...form, budget: v.replace(/[^0-9.]/g, '') })} />
                </View>
              </View>
              <Text style={s.label}>Reason *</Text>
              <TextInput style={[s.input, { minHeight: 80, textAlignVertical: 'top' }]} multiline value={form.reason} onChangeText={(v) => setForm({ ...form, reason: v })} placeholder="Why does the project need this?" placeholderTextColor="#94A3B8" />
              <Text style={s.hint}>Per-member hours and attachments are on the web for now.</Text>
              <TouchableOpacity style={[s.saveBtn, saving && { opacity: 0.6 }]} disabled={saving} onPress={submit}>
                {saving ? <ActivityIndicator color="#fff" /> : <Text style={s.saveText}>Send for approval</Text>}
              </TouchableOpacity>
            </ScrollView>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      <Modal visible={!!rejecting} transparent animationType="slide" onRequestClose={() => setRejecting(null)}>
        <KeyboardAvoidingView style={s.formWrap} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
          <View style={[s.formSheet, { padding: 16, gap: 10 }]}>
            <Text style={s.formTitle}>Reject request</Text>
            <Text style={s.hint}>The project manager sees this reason.</Text>
            <TextInput style={[s.input, { minHeight: 80, textAlignVertical: 'top' }]} multiline value={rejectNote} onChangeText={setRejectNote} placeholder="Reason" placeholderTextColor="#94A3B8" />
            <View style={{ flexDirection: 'row', gap: 8 }}>
              <TouchableOpacity style={btn('#fff', '#E2E8F0')} onPress={() => setRejecting(null)}><Text style={{ fontSize: 13, fontWeight: '600', color: '#475569' }}>Cancel</Text></TouchableOpacity>
              <TouchableOpacity
                style={[btn('#DC2626', '#DC2626'), !rejectNote.trim() && { opacity: 0.5 }]}
                disabled={!rejectNote.trim() || busy != null}
                onPress={() => rejecting && review(rejecting, 'REJECTED', rejectNote.trim())}
              ><Text style={{ fontSize: 13, fontWeight: '600', color: '#fff' }}>Reject</Text></TouchableOpacity>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </View>
  );
}

const btn = (bg: string, border: string) => ({
  flex: 1, height: 34, borderRadius: 10, backgroundColor: bg, borderWidth: 1, borderColor: border,
  alignItems: 'center' as const, justifyContent: 'center' as const,
});
