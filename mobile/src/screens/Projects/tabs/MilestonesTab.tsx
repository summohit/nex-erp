import React, { useCallback, useEffect, useState } from 'react';
import {
  View, Text, StyleSheet, ScrollView, TouchableOpacity, Modal, TextInput,
  ActivityIndicator, Alert, KeyboardAvoidingView, Platform, RefreshControl,
} from 'react-native';
import DateTimePicker from '@react-native-community/datetimepicker';
import { Flag, Plus, MoreVertical, X, Calendar } from 'lucide-react-native';
import { apiClient } from '../../../api/apiClient';

/**
 * Project milestones, same API as the web tab. Whether the viewer may edit
 * or see amounts comes from the list response (canManage / canViewFinancials).
 */
type M = {
  id: number; name: string; description?: string | null; startDate?: string | null; dueDate?: string | null;
  status: string; taskTotal: number; taskDone: number; progress: number;
  amount?: number | null; percentage?: number | null;
  owner?: { firstName: string; lastName: string } | null;
};
type List = {
  milestones: M[]; canManage: boolean; canViewFinancials: boolean; currency: string;
  totals: { milestoneValue: number; budgetAmount: number | null; unallocated: number | null } | null;
};

const STATUS: Record<string, { label: string; bg: string; fg: string }> = {
  PENDING: { label: 'Pending', bg: '#F1F5F9', fg: '#475569' },
  IN_PROGRESS: { label: 'In progress', bg: '#EAF2FE', fg: '#1373E5' },
  ON_HOLD: { label: 'On hold', bg: '#FEF3C7', fg: '#B45309' },
  COMPLETED: { label: 'Completed', bg: '#DCFCE7', fg: '#15803D' },
  CANCELLED: { label: 'Cancelled', bg: '#FEE2E2', fg: '#B91C1C' },
};
const FILTERS = ['ALL', 'PENDING', 'IN_PROGRESS', 'ON_HOLD', 'COMPLETED', 'CANCELLED'];
const fmt = (d?: string | null) => (d ? new Date(d).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '—');
const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const money = (n?: number | null) => (n == null ? '—' : `₹${Number(n).toLocaleString('en-IN', { maximumFractionDigits: 0 })}`);
const blank = { name: '', description: '', startDate: '', dueDate: '', status: 'PENDING', amount: '', percentage: '' };

export default function MilestonesTab({ projectId }: { projectId: number }) {
  const [data, setData] = useState<List | null>(null);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState('ALL');
  const [editing, setEditing] = useState<number | 'new' | null>(null);
  const [form, setForm] = useState({ ...blank });
  const [dateFor, setDateFor] = useState<'startDate' | 'dueDate' | null>(null);
  const [saving, setSaving] = useState(false);
  const [menu, setMenu] = useState<M | null>(null);

  const load = useCallback(async () => {
    try {
      const { data } = await apiClient.get(`/projects/${projectId}/milestones`);
      setData(data);
    } catch (e: any) {
      Alert.alert('Could not load milestones', e?.response?.data?.message || 'Please try again.');
    } finally { setLoading(false); }
  }, [projectId]);
  useEffect(() => { load(); }, [load]);

  const open = (m?: M) => {
    setForm(m ? {
      name: m.name, description: m.description || '', startDate: m.startDate?.slice(0, 10) || '', dueDate: m.dueDate?.slice(0, 10) || '',
      status: m.status, amount: m.amount != null ? String(m.amount) : '', percentage: m.percentage != null ? String(m.percentage) : '',
    } : { ...blank });
    setEditing(m ? m.id : 'new');
  };

  const save = async () => {
    if (!form.name.trim()) { Alert.alert('Milestone name is required'); return; }
    if (form.startDate && form.dueDate && form.dueDate < form.startDate) { Alert.alert('Due date is before the start date'); return; }
    const payload: any = {
      name: form.name.trim(), description: form.description || null,
      startDate: form.startDate || null, dueDate: form.dueDate || null, status: form.status,
    };
    if (data?.canViewFinancials) {
      payload.amount = form.amount === '' ? null : Number(form.amount);
      payload.percentage = form.percentage === '' ? null : Number(form.percentage);
    }
    setSaving(true);
    try {
      if (editing === 'new') await apiClient.post(`/projects/${projectId}/milestones`, payload);
      else await apiClient.put(`/projects/${projectId}/milestones/${editing}`, payload);
      setEditing(null); load();
    } catch (e: any) {
      Alert.alert('Could not save the milestone', e?.response?.data?.message || 'Please try again.');
    } finally { setSaving(false); }
  };

  const setStatus = async (m: M, status: string) => {
    setMenu(null);
    if (m.status === status) return;
    try { await apiClient.put(`/projects/${projectId}/milestones/${m.id}`, { status }); load(); }
    catch (e: any) { Alert.alert('Could not update', e?.response?.data?.message || 'Please try again.'); }
  };

  const remove = (m: M) => {
    setMenu(null);
    Alert.alert('Delete milestone?', `"${m.name}" will be deleted. Tasks booked against it are unlinked, not deleted.`, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Delete', style: 'destructive', onPress: async () => {
        try { await apiClient.delete(`/projects/${projectId}/milestones/${m.id}`); load(); }
        catch (e: any) { Alert.alert('Could not delete', e?.response?.data?.message || 'Please try again.'); }
      } },
    ]);
  };

  if (loading) return <ActivityIndicator style={{ marginTop: 40 }} color="#1373E5" />;
  const list = (data?.milestones || []).filter((m) => filter === 'ALL' || m.status === filter);
  const all = data?.milestones || [];
  const done = all.filter((m) => m.status === 'COMPLETED').length;

  return (
    <View style={{ flex: 1 }}>
      <ScrollView contentContainerStyle={s.wrap} refreshControl={<RefreshControl refreshing={false} onRefresh={load} />}>
        <View style={s.kpi}>
          <View style={s.kpiCell}><Text style={s.kpiVal}>{all.length}</Text><Text style={s.kpiLbl}>Milestones</Text></View>
          <View style={s.kpiCell}><Text style={[s.kpiVal, { color: '#15803D' }]}>{done}</Text><Text style={s.kpiLbl}>Completed</Text></View>
          {data?.totals ? (
            <View style={s.kpiCell}><Text style={s.kpiVal}>{money(data.totals.milestoneValue)}</Text><Text style={s.kpiLbl}>Value</Text></View>
          ) : (
            <View style={s.kpiCell}><Text style={s.kpiVal}>{all.length - done}</Text><Text style={s.kpiLbl}>Open</Text></View>
          )}
        </View>
        {data?.totals?.unallocated != null && (
          <Text style={s.hint}>Budget {money(data.totals.budgetAmount)} · unallocated {money(data.totals.unallocated)}</Text>
        )}

        <View style={s.topRow}>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }} style={{ flex: 1 }}>
            {FILTERS.map((f) => (
              <TouchableOpacity key={f} style={[s.chip, filter === f && s.chipOn]} onPress={() => setFilter(f)}>
                <Text style={[s.chipText, filter === f && { color: '#1373E5' }]}>{f === 'ALL' ? 'All' : STATUS[f].label}</Text>
              </TouchableOpacity>
            ))}
          </ScrollView>
          {data?.canManage && (
            <TouchableOpacity style={s.addBtn} onPress={() => open()}>
              <Plus size={15} color="#fff" /><Text style={s.addText}>Add</Text>
            </TouchableOpacity>
          )}
        </View>

        {list.length === 0 ? (
          <View style={s.empty}><Flag size={26} color="#94A3B8" /><Text style={s.emptyText}>No milestones{filter !== 'ALL' ? ' with this status' : ' yet'}</Text></View>
        ) : list.map((m) => {
          const st = STATUS[m.status] || STATUS.PENDING;
          const late = m.dueDate && m.status !== 'COMPLETED' && m.status !== 'CANCELLED' && new Date(m.dueDate) < new Date();
          return (
            <TouchableOpacity key={m.id} style={s.card} activeOpacity={data?.canManage ? 0.7 : 1} onPress={() => data?.canManage && open(m)}>
              <View style={s.row}>
                <Text style={s.name} numberOfLines={2}>{m.name}</Text>
                <View style={[s.pill, { backgroundColor: st.bg }]}><Text style={[s.pillText, { color: st.fg }]}>{st.label}</Text></View>
                {data?.canManage && (
                  <TouchableOpacity hitSlop={10} onPress={() => setMenu(m)}><MoreVertical size={17} color="#64748B" /></TouchableOpacity>
                )}
              </View>
              {!!m.description && <Text style={s.desc} numberOfLines={2}>{m.description}</Text>}
              <View style={s.metaRow}>
                <Calendar size={12} color={late ? '#DC2626' : '#94A3B8'} />
                <Text style={[s.meta, late && { color: '#DC2626' }]}>{fmt(m.startDate)} → {fmt(m.dueDate)}{late ? ' · overdue' : ''}</Text>
              </View>
              <View style={s.barRow}>
                <View style={s.bar}><View style={[s.barFill, { width: `${Math.min(100, m.progress || 0)}%`, backgroundColor: m.progress >= 100 ? '#16A34A' : '#1373E5' }]} /></View>
                <Text style={s.meta}>{m.taskDone}/{m.taskTotal} tasks · {Math.round(m.progress || 0)}%</Text>
              </View>
              {data?.canViewFinancials && (m.amount != null || m.percentage != null) && (
                <Text style={s.meta}>{money(m.amount)}{m.percentage != null ? ` · ${m.percentage}% of contract` : ''}</Text>
              )}
              {!!m.owner && <Text style={s.meta}>Owner: {m.owner.firstName} {m.owner.lastName}</Text>}
            </TouchableOpacity>
          );
        })}
      </ScrollView>

      {/* Row actions */}
      <Modal visible={!!menu} transparent animationType="fade" onRequestClose={() => setMenu(null)}>
        <TouchableOpacity style={s.backdrop} activeOpacity={1} onPress={() => setMenu(null)}>
          <View style={s.sheet}>
            <Text style={s.sheetTitle} numberOfLines={1}>{menu?.name}</Text>
            <TouchableOpacity style={s.action} onPress={() => { const m = menu!; setMenu(null); open(m); }}><Text style={s.actionText}>Edit</Text></TouchableOpacity>
            <Text style={s.label}>Set status</Text>
            <View style={s.chipsWrap}>
              {Object.keys(STATUS).map((k) => (
                <TouchableOpacity key={k} style={[s.chip, menu?.status === k && s.chipOn]} onPress={() => menu && setStatus(menu, k)}>
                  <Text style={[s.chipText, menu?.status === k && { color: '#1373E5' }]}>{STATUS[k].label}</Text>
                </TouchableOpacity>
              ))}
            </View>
            {menu?.status === 'PENDING' ? (
              <TouchableOpacity style={s.action} onPress={() => menu && remove(menu)}><Text style={[s.actionText, { color: '#DC2626' }]}>Delete</Text></TouchableOpacity>
            ) : <Text style={s.hint}>Only pending milestones can be deleted.</Text>}
          </View>
        </TouchableOpacity>
      </Modal>

      {/* Create / edit */}
      <Modal visible={editing !== null} transparent animationType="slide" onRequestClose={() => setEditing(null)}>
        <KeyboardAvoidingView style={s.formWrap} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
          <View style={s.formSheet}>
            <View style={s.formHead}>
              <Text style={s.formTitle}>{editing === 'new' ? 'New milestone' : 'Edit milestone'}</Text>
              <TouchableOpacity onPress={() => setEditing(null)}><X size={20} color="#64748B" /></TouchableOpacity>
            </View>
            <ScrollView contentContainerStyle={{ padding: 16, gap: 10 }} keyboardShouldPersistTaps="handled">
              <Text style={s.label}>Name *</Text>
              <TextInput style={s.input} value={form.name} onChangeText={(v) => setForm({ ...form, name: v })} placeholder="e.g. Design sign-off" placeholderTextColor="#94A3B8" />
              <Text style={s.label}>Description</Text>
              <TextInput style={[s.input, { minHeight: 70, textAlignVertical: 'top' }]} multiline value={form.description} onChangeText={(v) => setForm({ ...form, description: v })} placeholderTextColor="#94A3B8" />
              <View style={{ flexDirection: 'row', gap: 10 }}>
                {(['startDate', 'dueDate'] as const).map((k) => (
                  <View key={k} style={{ flex: 1 }}>
                    <Text style={s.label}>{k === 'startDate' ? 'Start' : 'Due'}</Text>
                    <TouchableOpacity style={s.input} onPress={() => setDateFor(k)}>
                      <Text style={{ fontSize: 13, color: form[k] ? '#0F172A' : '#94A3B8' }}>{form[k] ? fmt(form[k]) : 'Pick date'}</Text>
                    </TouchableOpacity>
                  </View>
                ))}
              </View>
              <Text style={s.label}>Status</Text>
              <View style={s.chipsWrap}>
                {Object.keys(STATUS).map((k) => (
                  <TouchableOpacity key={k} style={[s.chip, form.status === k && s.chipOn]} onPress={() => setForm({ ...form, status: k })}>
                    <Text style={[s.chipText, form.status === k && { color: '#1373E5' }]}>{STATUS[k].label}</Text>
                  </TouchableOpacity>
                ))}
              </View>
              {data?.canViewFinancials && (
                <View style={{ flexDirection: 'row', gap: 10 }}>
                  <View style={{ flex: 1 }}>
                    <Text style={s.label}>Amount (₹)</Text>
                    <TextInput style={s.input} keyboardType="numeric" value={form.amount} onChangeText={(v) => setForm({ ...form, amount: v.replace(/[^0-9.]/g, '') })} />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={s.label}>% of contract</Text>
                    <TextInput style={s.input} keyboardType="numeric" value={form.percentage} onChangeText={(v) => setForm({ ...form, percentage: v.replace(/[^0-9.]/g, '') })} />
                  </View>
                </View>
              )}
              <TouchableOpacity style={[s.saveBtn, saving && { opacity: 0.6 }]} disabled={saving} onPress={save}>
                {saving ? <ActivityIndicator color="#fff" /> : <Text style={s.saveText}>{editing === 'new' ? 'Add milestone' : 'Save changes'}</Text>}
              </TouchableOpacity>
            </ScrollView>
          </View>
        </KeyboardAvoidingView>
        {dateFor && (
          <DateTimePicker
            value={form[dateFor] ? new Date(form[dateFor]) : new Date()}
            mode="date"
            onChange={(_, d) => { const k = dateFor; setDateFor(null); if (d) setForm((f) => ({ ...f, [k]: ymd(d) })); }}
          />
        )}
      </Modal>
    </View>
  );
}

export const s = StyleSheet.create({
  wrap: { padding: 16, gap: 10, paddingBottom: 40 },
  kpi: { flexDirection: 'row', backgroundColor: '#fff', borderRadius: 14, borderWidth: 1, borderColor: '#E8EDF4', paddingVertical: 12 },
  kpiCell: { flex: 1, alignItems: 'center' },
  kpiVal: { fontSize: 15, fontWeight: '600', color: '#0F172A' },
  kpiLbl: { fontSize: 11.5, color: '#64748B', marginTop: 2 },
  hint: { fontSize: 12, color: '#64748B' },
  topRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  chip: { paddingHorizontal: 11, paddingVertical: 6, borderRadius: 999, borderWidth: 1, borderColor: '#E2E8F0', backgroundColor: '#fff' },
  chipOn: { borderColor: '#1373E5', backgroundColor: '#EAF2FE' },
  chipText: { fontSize: 12, fontWeight: '500', color: '#475569' },
  chipsWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  addBtn: { flexDirection: 'row', alignItems: 'center', gap: 4, backgroundColor: '#1373E5', borderRadius: 10, paddingHorizontal: 12, height: 32 },
  addText: { color: '#fff', fontSize: 13, fontWeight: '600' },
  empty: { alignItems: 'center', paddingVertical: 40, gap: 8 },
  emptyText: { fontSize: 13, color: '#64748B' },
  card: { backgroundColor: '#fff', borderRadius: 14, borderWidth: 1, borderColor: '#E8EDF4', padding: 12, gap: 6 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  name: { flex: 1, fontSize: 14, fontWeight: '600', color: '#0F172A' },
  pill: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 999 },
  pillText: { fontSize: 11, fontWeight: '600' },
  desc: { fontSize: 12.5, color: '#475569' },
  metaRow: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  meta: { fontSize: 12, color: '#64748B' },
  barRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  bar: { flex: 1, height: 5, borderRadius: 3, backgroundColor: '#EEF2F7', overflow: 'hidden' },
  barFill: { height: 5, borderRadius: 3 },
  backdrop: { flex: 1, backgroundColor: 'rgba(15,23,42,0.45)', justifyContent: 'flex-end' },
  sheet: { backgroundColor: '#fff', borderTopLeftRadius: 20, borderTopRightRadius: 20, padding: 16, gap: 10, paddingBottom: 30 },
  sheetTitle: { fontSize: 14, fontWeight: '600', color: '#0F172A' },
  action: { paddingVertical: 10 },
  actionText: { fontSize: 13.5, fontWeight: '500', color: '#0F172A' },
  label: { fontSize: 12, fontWeight: '500', color: '#64748B' },
  formWrap: { flex: 1, backgroundColor: 'rgba(15,23,42,0.45)', justifyContent: 'flex-end' },
  formSheet: { backgroundColor: '#fff', borderTopLeftRadius: 20, borderTopRightRadius: 20, maxHeight: '90%' },
  formHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: 16, paddingTop: 14 },
  formTitle: { fontSize: 15, fontWeight: '600', color: '#0F172A' },
  input: { borderWidth: 1, borderColor: '#E2E8F0', borderRadius: 10, backgroundColor: '#F8FAFC', paddingHorizontal: 12, minHeight: 38, justifyContent: 'center', fontSize: 13, color: '#0F172A' },
  saveBtn: { height: 40, borderRadius: 12, backgroundColor: '#1373E5', alignItems: 'center', justifyContent: 'center', marginTop: 6 },
  saveText: { color: '#fff', fontSize: 13, fontWeight: '600' },
});
