import React, { useEffect, useMemo, useState } from 'react';
import {
  View, Text, StyleSheet, Modal, TouchableOpacity, TextInput, ScrollView,
  KeyboardAvoidingView, Platform, ActivityIndicator, Alert, Switch,
} from 'react-native';
import DateTimePicker from '@react-native-community/datetimepicker';
import { X, ChevronDown, Check, Search, Calendar } from 'lucide-react-native';
import { apiClient } from '../../api/apiClient';

/**
 * Create / edit a project board from the phone (8 Dec 2026). Same fields and
 * required list as the web form (projects.ts REQUIRED_FIELDS): title,
 * category, department, start date, deadline, a project manager and a support
 * engineer. Locations, files, plan hours and the project code stay on the web.
 */
type Props = { visible: boolean; project?: any | null; onClose: () => void; onSaved: (p: any) => void };

const CATEGORIES = [
  'Implementation & Deployment', 'Implementation & Migration', 'Products', 'AMC (Annual Maintenance Contract)',
  'FMS (Resource Contract)', 'Rental', 'Corporate Training', 'POC', 'Other', 'Inbound', 'Implementation', 'Software', 'Enterprise',
];
const PRIORITIES = ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'];
const STATUSES = ['DRAFT', 'ACTIVE', 'ON_HOLD', 'AT_RISK', 'COMPLETED', 'CLOSED', 'CANCELLED'];
const BILLING = ['NON_BILLABLE', 'HOURLY', 'FIXED_PRICE'];
const nice = (v: string) => v.replace(/_/g, ' ').toLowerCase().replace(/^\w/, (c) => c.toUpperCase());
const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const show = (s: string) => (s ? new Date(s).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '');
const nameOf = (e: any) => `${e?.firstName || ''} ${e?.lastName || ''}`.trim();

type Pick = null | { key: 'category' | 'departmentId' | 'priority' | 'workStatus' | 'billingType' | 'pmIds' | 'memberIds' };

function blank(p?: any) {
  const ids = (role: string) => (p?.members || []).filter((m: any) => m.role === role).map((m: any) => m.employeeId);
  return {
    name: p?.name || '',
    description: p?.description || '',
    category: p?.category || '',
    departmentId: p?.department?.id ?? p?.departmentId ?? null,
    startDate: p?.startDate ? String(p.startDate).slice(0, 10) : ymd(new Date()),
    endDate: p?.endDate ? String(p.endDate).slice(0, 10) : '',
    pmIds: p ? ids('PROJECT_MANAGER') : [],
    memberIds: p ? ids('MEMBER') : [],
    priority: p?.priority || 'MEDIUM',
    workStatus: p?.workStatus || 'ACTIVE',
    billingType: p?.billingType || 'NON_BILLABLE',
    allowManualTimeLogging: p ? p.allowManualTimeLogging !== false : true,
  };
}

export default function ProjectFormSheet({ visible, project, onClose, onSaved }: Props) {
  const editing = !!project?.id;
  const [f, setF] = useState(blank(project));
  const [depts, setDepts] = useState<any[]>([]);
  const [people, setPeople] = useState<any[]>([]);
  const [pick, setPick] = useState<Pick>(null);
  const [q, setQ] = useState('');
  const [dateFor, setDateFor] = useState<null | 'startDate' | 'endDate'>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!visible) return;
    setF(blank(project));
    apiClient.get('/master-data/departments').then((r) => setDepts(r.data || [])).catch(() => {});
    apiClient.get('/employees/basic-list').then((r) => setPeople(r.data || [])).catch(() => {});
  }, [visible, project]);

  const set = (k: string, v: any) => setF((x: any) => ({ ...x, [k]: v }));
  const missing = [
    !f.name.trim() && 'Board title', !f.category && 'Category', !f.departmentId && 'Department',
    !f.startDate && 'Start date', !f.endDate && 'Deadline', !f.pmIds.length && 'Project manager', !f.memberIds.length && 'Support engineer',
  ].filter(Boolean) as string[];
  const badDates = !!f.startDate && !!f.endDate && f.endDate < f.startDate;

  const save = async () => {
    if (missing.length) { Alert.alert('Missing details', `${missing.join(', ')} ${missing.length === 1 ? 'is' : 'are'} required.`); return; }
    if (badDates) { Alert.alert('Check the dates', 'Deadline must be on or after the start date.'); return; }
    setSaving(true);
    try {
      const body = { ...f, name: f.name.trim(), description: f.description || '' };
      const { data } = editing ? await apiClient.put(`/projects/${project.id}`, body) : await apiClient.post('/projects', body);
      onSaved(data);
      onClose();
    } catch (e: any) {
      Alert.alert(editing ? 'Could not save' : 'Could not create', e?.response?.data?.message || 'Please try again.');
    } finally { setSaving(false); }
  };

  const options = useMemo(() => {
    if (!pick) return [] as { v: any; t: string; s?: string }[];
    const k = pick.key;
    let list: { v: any; t: string; s?: string }[] =
      k === 'category' ? CATEGORIES.map((c) => ({ v: c, t: c }))
      : k === 'departmentId' ? depts.map((d) => ({ v: d.id, t: d.name }))
      : k === 'priority' ? PRIORITIES.map((v) => ({ v, t: nice(v) }))
      : k === 'workStatus' ? STATUSES.map((v) => ({ v, t: nice(v) }))
      : k === 'billingType' ? BILLING.map((v) => ({ v, t: nice(v) }))
      : people.map((e) => ({ v: e.id, t: nameOf(e), s: e.designation?.name || e.department?.name }));
    const qq = q.trim().toLowerCase();
    if (qq) list = list.filter((o) => o.t.toLowerCase().includes(qq) || (o.s || '').toLowerCase().includes(qq));
    return list;
  }, [pick, q, depts, people]);
  const multi = pick?.key === 'pmIds' || pick?.key === 'memberIds';
  const isOn = (v: any) => (multi ? (f as any)[pick!.key].includes(v) : (f as any)[pick!.key!] === v);
  const choose = (v: any) => {
    if (!pick) return;
    if (multi) {
      const cur: number[] = (f as any)[pick.key];
      set(pick.key, cur.includes(v) ? cur.filter((x) => x !== v) : [...cur, v]);
    } else { set(pick.key, v); setPick(null); setQ(''); }
  };
  const peopleText = (ids: number[]) => {
    const names = ids.map((id) => nameOf(people.find((p) => p.id === id))).filter(Boolean);
    return names.length ? (names.length > 2 ? `${names.slice(0, 2).join(', ')} +${names.length - 2}` : names.join(', ')) : '';
  };

  const Field = ({ label, value, placeholder, k, req }: { label: string; value: string; placeholder: string; k: NonNullable<Pick>['key']; req?: boolean }) => (
    <View style={{ flex: 1 }}>
      <Text style={s.label}>{label}{req ? <Text style={s.req}> *</Text> : null}</Text>
      <TouchableOpacity style={s.drop} onPress={() => { setQ(''); setPick({ key: k }); }} activeOpacity={0.8}>
        <Text style={[s.dropText, !value && s.ph]} numberOfLines={1}>{value || placeholder}</Text>
        <ChevronDown size={15} color="#64748B" />
      </TouchableOpacity>
    </View>
  );

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <KeyboardAvoidingView style={s.wrap} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <View style={s.sheet}>
          <View style={s.handle} />
          <View style={s.head}>
            <View style={{ flex: 1 }}>
              <Text style={s.title}>{editing ? 'Edit project' : 'New project'}</Text>
              <Text style={s.sub}>{editing ? project.name : 'Fields marked * are required'}</Text>
            </View>
            <TouchableOpacity style={s.close} onPress={onClose}><X size={18} color="#64748B" /></TouchableOpacity>
          </View>

          <ScrollView style={s.body} contentContainerStyle={{ paddingBottom: 16, gap: 12 }} keyboardShouldPersistTaps="handled">
            <View style={s.card}>
              <Text style={s.label}>Board title<Text style={s.req}> *</Text></Text>
              <TextInput style={s.input} value={f.name} onChangeText={(v) => set('name', v)} placeholder="e.g. Noida office network upgrade" placeholderTextColor="#94A3B8" maxLength={120} />
              <Text style={s.label}>Description</Text>
              <TextInput style={[s.input, { minHeight: 70, textAlignVertical: 'top' }]} value={f.description} onChangeText={(v) => set('description', v)} placeholder="What is this project about?" placeholderTextColor="#94A3B8" multiline />
              <View style={s.row}>
                <Field label="Category" k="category" req value={f.category} placeholder="Select" />
                <Field label="Department" k="departmentId" req value={depts.find((d) => d.id === f.departmentId)?.name || ''} placeholder="Select" />
              </View>
            </View>

            <View style={s.card}>
              <Text style={s.cardTitle}>Dates</Text>
              <View style={s.row}>
                {(['startDate', 'endDate'] as const).map((k) => (
                  <View key={k} style={{ flex: 1 }}>
                    <Text style={s.label}>{k === 'startDate' ? 'Start date' : 'Deadline'}<Text style={s.req}> *</Text></Text>
                    <TouchableOpacity style={[s.drop, k === 'endDate' && badDates && { borderColor: '#FCA5A5' }]} onPress={() => setDateFor(k)}>
                      <Calendar size={14} color="#64748B" />
                      <Text style={[s.dropText, !f[k] && s.ph]}>{f[k] ? show(f[k]) : 'Pick date'}</Text>
                    </TouchableOpacity>
                  </View>
                ))}
              </View>
              {badDates && <Text style={s.err}>Deadline must be on or after the start date.</Text>}
            </View>

            <View style={s.card}>
              <Text style={s.cardTitle}>Team</Text>
              <Field label="Project manager" k="pmIds" req value={peopleText(f.pmIds)} placeholder="Choose people" />
              <Field label="Support engineers" k="memberIds" req value={peopleText(f.memberIds)} placeholder="Choose people" />
              {editing && <Text style={s.hint}>Coordinators, architects and lead engineers are kept; change them in Team members.</Text>}
            </View>

            <View style={s.card}>
              <Text style={s.cardTitle}>Settings</Text>
              <View style={s.row}>
                <Field label="Priority" k="priority" value={nice(f.priority)} placeholder="Select" />
                <Field label="Status" k="workStatus" value={nice(f.workStatus)} placeholder="Select" />
              </View>
              <Field label="Billing" k="billingType" value={nice(f.billingType)} placeholder="Select" />
              <View style={s.switchRow}>
                <View style={{ flex: 1 }}>
                  <Text style={s.switchTitle}>Allow manual time logging</Text>
                  <Text style={s.hint}>People can add hours by hand, not only with the timer.</Text>
                </View>
                <Switch value={f.allowManualTimeLogging} onValueChange={(v) => set('allowManualTimeLogging', v)} trackColor={{ true: '#1373E5' }} />
              </View>
            </View>
            <Text style={s.hint}>Locations, files, planned hours and the project code are set on the web.</Text>
          </ScrollView>

          <View style={s.footer}>
            <TouchableOpacity style={s.ghost} onPress={onClose}><Text style={s.ghostText}>Cancel</Text></TouchableOpacity>
            <TouchableOpacity style={[s.primary, saving && { opacity: 0.6 }]} disabled={saving} onPress={save}>
              {saving ? <ActivityIndicator color="#fff" size="small" /> : <Text style={s.primaryText}>{editing ? 'Save changes' : 'Create project'}</Text>}
            </TouchableOpacity>
          </View>
        </View>

        {dateFor && (
          <DateTimePicker
            value={f[dateFor] ? new Date(f[dateFor]) : new Date()}
            mode="date"
            minimumDate={dateFor === 'endDate' && f.startDate ? new Date(f.startDate) : undefined}
            onChange={(_, d) => { const k = dateFor; setDateFor(null); if (d) set(k, ymd(d)); }}
          />
        )}

        <Modal visible={!!pick} transparent animationType="fade" onRequestClose={() => setPick(null)}>
          <TouchableOpacity style={s.pickWrap} activeOpacity={1} onPress={() => setPick(null)}>
            <TouchableOpacity activeOpacity={1} style={s.pickBox}>
              <Text style={s.pickTitle}>
                {pick?.key === 'pmIds' ? 'Project manager' : pick?.key === 'memberIds' ? 'Support engineers' : pick?.key === 'departmentId' ? 'Department' : pick?.key === 'workStatus' ? 'Status' : pick?.key === 'billingType' ? 'Billing' : pick?.key === 'priority' ? 'Priority' : 'Category'}
              </Text>
              {(multi || pick?.key === 'departmentId' || pick?.key === 'category') && (
                <View style={s.search}>
                  <Search size={14} color="#94A3B8" />
                  <TextInput style={s.searchInput} value={q} onChangeText={setQ} placeholder="Search" placeholderTextColor="#94A3B8" />
                </View>
              )}
              <ScrollView style={{ maxHeight: 380 }} keyboardShouldPersistTaps="handled">
                {options.map((o) => {
                  const on = isOn(o.v);
                  return (
                    <TouchableOpacity key={String(o.v)} style={[s.pickRow, on && s.pickRowOn]} onPress={() => choose(o.v)}>
                      <View style={{ flex: 1 }}>
                        <Text style={[s.pickText, on && s.pickTextOn]}>{o.t}</Text>
                        {!!o.s && <Text style={s.pickSub}>{o.s}</Text>}
                      </View>
                      {on && <Check size={16} color="#1373E5" />}
                    </TouchableOpacity>
                  );
                })}
                {!options.length && <Text style={[s.hint, { padding: 16 }]}>Nothing found.</Text>}
              </ScrollView>
              {multi && (
                <TouchableOpacity style={[s.primary, { margin: 12, flex: 0 }]} onPress={() => { setPick(null); setQ(''); }}>
                  <Text style={s.primaryText}>Done · {(f as any)[pick!.key].length} selected</Text>
                </TouchableOpacity>
              )}
            </TouchableOpacity>
          </TouchableOpacity>
        </Modal>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const s = StyleSheet.create({
  wrap: { flex: 1, backgroundColor: 'rgba(15,23,42,0.55)', justifyContent: 'flex-end' },
  sheet: { backgroundColor: '#F4F7FB', borderTopLeftRadius: 22, borderTopRightRadius: 22, maxHeight: '94%' },
  handle: { alignSelf: 'center', width: 40, height: 4, borderRadius: 2, backgroundColor: '#CBD5E1', marginTop: 8 },
  head: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingVertical: 10, backgroundColor: '#F4F7FB' },
  title: { fontSize: 17, fontWeight: '600', color: '#0F172A' },
  sub: { fontSize: 12, color: '#64748B', marginTop: 1 },
  close: { width: 32, height: 32, borderRadius: 16, backgroundColor: '#E8EDF4', alignItems: 'center', justifyContent: 'center' },
  body: { paddingHorizontal: 16 },
  card: { backgroundColor: '#fff', borderRadius: 14, borderWidth: 1, borderColor: '#E8EDF4', padding: 12, gap: 6 },
  cardTitle: { fontSize: 14, fontWeight: '600', color: '#0F172A', marginBottom: 2 },
  row: { flexDirection: 'row', gap: 8 },
  label: { fontSize: 12, fontWeight: '500', color: '#64748B', marginTop: 4, marginBottom: 4 },
  req: { color: '#DC2626' },
  input: { borderWidth: 1, borderColor: '#E2E8F0', borderRadius: 10, backgroundColor: '#F8FAFC', paddingHorizontal: 10, paddingVertical: 9, fontSize: 13, color: '#0F172A' },
  drop: { flexDirection: 'row', alignItems: 'center', gap: 6, height: 38, borderRadius: 10, borderWidth: 1, borderColor: '#E2E8F0', backgroundColor: '#F8FAFC', paddingHorizontal: 10 },
  dropText: { flex: 1, fontSize: 13, color: '#0F172A' },
  ph: { color: '#94A3B8' },
  err: { fontSize: 11.5, color: '#DC2626', marginTop: 4 },
  hint: { fontSize: 11.5, color: '#94A3B8', lineHeight: 16 },
  switchRow: { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 8 },
  switchTitle: { fontSize: 13, fontWeight: '500', color: '#0F172A' },
  footer: { flexDirection: 'row', gap: 10, paddingHorizontal: 16, paddingTop: 10, paddingBottom: 18, backgroundColor: '#fff', borderTopWidth: 1, borderTopColor: '#E8EDF4' },
  ghost: { flex: 1, height: 40, borderRadius: 12, borderWidth: 1, borderColor: '#E2E8F0', alignItems: 'center', justifyContent: 'center' },
  ghostText: { fontSize: 13, fontWeight: '600', color: '#475569' },
  primary: { flex: 2, height: 40, borderRadius: 12, backgroundColor: '#1373E5', alignItems: 'center', justifyContent: 'center' },
  primaryText: { fontSize: 13, fontWeight: '600', color: '#fff' },
  pickWrap: { flex: 1, backgroundColor: 'rgba(15,23,42,0.45)', justifyContent: 'center', padding: 20 },
  pickBox: { backgroundColor: '#fff', borderRadius: 16, paddingTop: 6, overflow: 'hidden' },
  pickTitle: { fontSize: 15, fontWeight: '600', color: '#0F172A', paddingHorizontal: 16, paddingVertical: 10 },
  search: { flexDirection: 'row', alignItems: 'center', gap: 6, marginHorizontal: 12, marginBottom: 6, height: 36, borderRadius: 10, borderWidth: 1, borderColor: '#E2E8F0', backgroundColor: '#F8FAFC', paddingHorizontal: 10 },
  searchInput: { flex: 1, fontSize: 13, color: '#0F172A', paddingVertical: 0 },
  pickRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 16, paddingVertical: 11 },
  pickRowOn: { backgroundColor: '#EAF2FE' },
  pickText: { fontSize: 13.5, color: '#334155' },
  pickTextOn: { color: '#1373E5', fontWeight: '600' },
  pickSub: { fontSize: 11.5, color: '#94A3B8', marginTop: 1 },
});
