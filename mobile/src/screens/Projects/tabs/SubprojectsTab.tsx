import React, { useMemo, useState } from 'react';
import {
  View, Text, ScrollView, TouchableOpacity, Modal, TextInput, ActivityIndicator, Alert,
  KeyboardAvoidingView, Platform, Image,
} from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { FolderTree, Plus, ChevronRight, Search, Check, CornerLeftUp, Unlink, X } from 'lucide-react-native';
import { apiClient } from '../../../api/apiClient';
import { useAuthStore } from '../../../store/authStore';
import { useProjectStore } from '../../../store/projectStore';
import { s } from './MilestonesTab';

/**
 * Subprojects of this project, as on the web. Everyone with access sees the
 * list and can open one; administrators (Super Admin / Admin) can add a new
 * subproject or take one out. Putting an existing project under this one
 * renames its tasks, so that stays on the web.
 */
const WS: Record<string, { l: string; bg: string; fg: string }> = {
  NOT_STARTED: { l: 'Not started', bg: '#F1F5F9', fg: '#475569' },
  IN_PROGRESS: { l: 'In progress', bg: '#EAF2FE', fg: '#1373E5' },
  ON_HOLD: { l: 'On hold', bg: '#FEF3C7', fg: '#B45309' },
  AT_RISK: { l: 'At risk', bg: '#FEE2E2', fg: '#B91C1C' },
  COMPLETED: { l: 'Completed', bg: '#DCFCE7', fg: '#15803D' },
};
const COLORS = ['#1373E5', '#7C3AED', '#0891B2', '#16A34A', '#EA580C', '#DB2777'];
function Avatar({ p, size = 34 }: { p: any; size?: number }) {
  if (p?.avatarUrl) return <Image source={{ uri: p.avatarUrl }} style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: '#E2E8F0' }} />;
  const ini = `${(p?.firstName || '?')[0]}${(p?.lastName || '')[0] || ''}`.toUpperCase();
  return (
    <View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: COLORS[(p?.id || 0) % COLORS.length], alignItems: 'center', justifyContent: 'center' }}>
      <Text style={{ color: '#fff', fontSize: size * 0.36, fontWeight: '700' }}>{ini}</Text>
    </View>
  );
}
const person = (p: any) => (p ? `${p.firstName || ''} ${p.lastName || ''}`.trim() : '');

export default function SubprojectsTab({ projectId }: { projectId: number }) {
  const navigation = useNavigation<any>();
  const role = useAuthStore((st) => st.user?.role);
  const isAdmin = role === 'SUPERADMIN' || role === 'ADMIN';
  const { currentProject, fetchProjectDetails } = useProjectStore();
  const subs: any[] = currentProject?.subprojects || [];
  const parent = currentProject?.parent;

  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ name: '', subCode: '' });
  const [pmIds, setPmIds] = useState<number[]>([]);
  const [people, setPeople] = useState<any[]>([]);
  const [q, setQ] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [busy, setBusy] = useState<number | null>(null);

  const openForm = async () => {
    setForm({ name: '', subCode: '' }); setPmIds([]); setQ(''); setErrors({}); setOpen(true);
    if (!people.length) apiClient.get('/employees/basic-list').then(({ data }) => setPeople(Array.isArray(data) ? data : [])).catch(() => {});
  };

  const shownPeople = useMemo(() => {
    const t = q.trim().toLowerCase();
    return people
      .filter((p) => !t || person(p).toLowerCase().includes(t) || String(p.employeeCode || '').toLowerCase().includes(t) || String(p.designation?.name || '').toLowerCase().includes(t))
      .sort((a, b) => Number(!!b.isProjectManager) - Number(!!a.isProjectManager) || person(a).localeCompare(person(b)))
      .slice(0, 50);
  }, [people, q]);

  const save = async () => {
    const e: Record<string, string> = {};
    if (!form.name.trim()) e.name = 'Subproject name is required.';
    if (!form.subCode.trim()) e.subCode = 'Code is required, e.g. A or 01.';
    else if (!/^[A-Za-z0-9]{1,6}$/.test(form.subCode.trim())) e.subCode = 'Use 1–6 letters or numbers.';
    if (!pmIds.length) e.pm = 'Pick at least one project manager.';
    setErrors(e);
    if (Object.keys(e).length) return;
    setSaving(true);
    try {
      await apiClient.post(`/projects/${projectId}/subprojects`, { name: form.name.trim(), subCode: form.subCode.trim().toUpperCase(), pmIds });
      setOpen(false);
      fetchProjectDetails(projectId);
    } catch (err: any) {
      const msg = err?.response?.data?.message;
      setErrors({ form: Array.isArray(msg) ? msg.join(', ') : msg || 'Could not create the subproject.' });
    } finally { setSaving(false); }
  };

  const detach = (sp: any) => Alert.alert('Take out subproject?', `${sp.key} will become a separate project again. Its tasks keep their codes.`, [
    { text: 'Cancel', style: 'cancel' },
    { text: 'Take out', style: 'destructive', onPress: async () => {
      setBusy(sp.id);
      try { await apiClient.post(`/projects/${sp.id}/detach`, {}); fetchProjectDetails(projectId); }
      catch (err: any) { Alert.alert('Could not take it out', err?.response?.data?.message || 'Please try again.'); }
      finally { setBusy(null); }
    } },
  ]);

  const go = (p: any) => navigation.push('ProjectDetail', { projectId: p.id, projectName: p.name });

  return (
    <View style={{ flex: 1 }}>
      <ScrollView contentContainerStyle={s.wrap}>
        {parent && (
          <TouchableOpacity style={[s.card, { flexDirection: 'row', alignItems: 'center', gap: 10 }]} onPress={() => go(parent)}>
            <View style={[s.kpiIcon, { backgroundColor: '#F3E8FF' }]}><CornerLeftUp size={15} color="#7C3AED" /></View>
            <View style={{ flex: 1 }}>
              <Text style={s.hint}>This is a subproject of</Text>
              <Text style={s.name} numberOfLines={1}>{parent.name}</Text>
              <Text style={{ fontSize: 11, color: '#1373E5', fontWeight: '600' }}>{parent.key}</Text>
            </View>
            <ChevronRight size={16} color="#CBD5E1" />
          </TouchableOpacity>
        )}

        {!parent && (
          <View style={s.kpiCard}>
            <View style={s.kpiRow}>
              <View style={s.kpiItem}>
                <View style={[s.kpiIcon, { backgroundColor: '#EAF2FE' }]}><FolderTree size={15} color="#1373E5" /></View>
                <View><Text style={s.kpiVal}>{subs.length}</Text><Text style={s.kpiLbl}>Subprojects</Text></View>
              </View>
              <View style={s.kpiItem}>
                <View><Text style={s.kpiVal}>{subs.reduce((n, x) => n + (x._count?.issues || 0), 0)}</Text><Text style={s.kpiLbl}>Tasks inside</Text></View>
              </View>
            </View>
            <View style={s.kpiFoot}><Text style={s.hint}>Each subproject has its own team and tasks; its code is {currentProject?.key}-CODE.</Text></View>
          </View>
        )}

        {!parent && isAdmin && (
          <TouchableOpacity style={[s.addBtn, { justifyContent: 'center' }]} onPress={openForm}>
            <Plus size={15} color="#fff" /><Text style={s.addText}>Add subproject</Text>
          </TouchableOpacity>
        )}

        {!parent && subs.length === 0 ? (
          <View style={s.empty}><FolderTree size={26} color="#94A3B8" /><Text style={s.emptyText}>No subprojects yet.</Text></View>
        ) : subs.map((sp) => {
          const ws = WS[sp.workStatus] || null;
          const pct = Math.max(0, Math.min(100, Math.round(sp.progress ?? 0)));
          const pms = (sp.members || []).map((m: any) => m.employee).filter(Boolean);
          return (
            <TouchableOpacity key={sp.id} style={s.card} onPress={() => go(sp)} activeOpacity={0.8}>
              <View style={s.row}>
                <Text style={{ fontSize: 11, fontWeight: '600', color: '#1373E5' }}>{sp.key}</Text>
                <View style={{ flex: 1 }} />
                {ws && <View style={[s.pill, { backgroundColor: ws.bg }]}><Text style={[s.pillText, { color: ws.fg }]}>{ws.l}</Text></View>}
              </View>
              <Text style={s.name} numberOfLines={2}>{sp.name}</Text>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <View style={{ flex: 1, height: 5, borderRadius: 3, backgroundColor: '#EEF2F7', overflow: 'hidden' }}>
                  <View style={{ width: `${pct}%`, height: 5, backgroundColor: pct >= 100 ? '#16A34A' : '#1373E5' }} />
                </View>
                <Text style={{ fontSize: 11.5, fontWeight: '600', color: '#334155' }}>{pct}%</Text>
              </View>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <View style={{ flexDirection: 'row' }}>{pms.slice(0, 3).map((p: any, i: number) => <View key={p.id} style={{ marginLeft: i ? -6 : 0, borderWidth: 1.5, borderColor: '#fff', borderRadius: 12 }}><Avatar p={p} size={22} /></View>)}</View>
                <Text style={[s.meta, { flex: 1 }]} numberOfLines={1}>{pms.length ? `PM: ${pms.map(person).join(', ')}` : 'No PM'} · {sp._count?.issues || 0} tasks</Text>
                {isAdmin && (busy === sp.id ? <ActivityIndicator size="small" color="#1373E5" /> : (
                  <TouchableOpacity hitSlop={8} onPress={() => detach(sp)} accessibilityLabel="Take out subproject"><Unlink size={15} color="#94A3B8" /></TouchableOpacity>
                ))}
                <ChevronRight size={16} color="#CBD5E1" />
              </View>
            </TouchableOpacity>
          );
        })}
        {!parent && isAdmin && <Text style={[s.hint, { textAlign: 'center' }]}>Putting an existing project under this one is on the web.</Text>}
      </ScrollView>

      <Modal visible={open} transparent animationType="slide" onRequestClose={() => setOpen(false)}>
        <KeyboardAvoidingView style={s.formWrap} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
          <View style={[s.formSheet, { maxHeight: '88%' }]}>
            <View style={s.formHead}>
              <View style={{ flex: 1 }}>
                <Text style={s.formTitle}>Add subproject</Text>
                <Text style={s.hint}>Under {currentProject?.name}</Text>
              </View>
              <TouchableOpacity hitSlop={10} onPress={() => setOpen(false)} style={{ width: 32, height: 32, borderRadius: 16, backgroundColor: '#F1F5F9', alignItems: 'center', justifyContent: 'center' }}><X size={18} color="#475569" /></TouchableOpacity>
            </View>
            <ScrollView contentContainerStyle={{ padding: 16, gap: 8 }} keyboardShouldPersistTaps="handled">
              <Text style={s.label}>Name <Text style={s.req}>*</Text></Text>
              <TextInput style={[s.input, !!errors.name && s.inputErr]} value={form.name} placeholder="e.g. Noida plant" placeholderTextColor="#94A3B8"
                onChangeText={(v) => { setForm({ ...form, name: v }); setErrors((x) => ({ ...x, name: '' })); }} />
              {!!errors.name && <Text style={s.errText}>{errors.name}</Text>}

              <Text style={s.label}>Code <Text style={s.req}>*</Text></Text>
              <TextInput style={[s.input, !!errors.subCode && s.inputErr]} value={form.subCode} autoCapitalize="characters" maxLength={6} placeholder="e.g. A" placeholderTextColor="#94A3B8"
                onChangeText={(v) => { setForm({ ...form, subCode: v.replace(/[^A-Za-z0-9]/g, '') }); setErrors((x) => ({ ...x, subCode: '' })); }} />
              {!!errors.subCode ? <Text style={s.errText}>{errors.subCode}</Text>
                : <Text style={s.hint}>Code will be {currentProject?.key}-{form.subCode.toUpperCase() || 'CODE'}</Text>}

              <Text style={s.label}>Project manager <Text style={s.req}>*</Text></Text>
              {pmIds.length > 0 && (
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                  {pmIds.map((id) => {
                    const p = people.find((x) => x.id === id);
                    return (
                      <TouchableOpacity key={id} style={st.chip} onPress={() => setPmIds((x) => x.filter((i) => i !== id))}>
                        <Avatar p={p} size={20} />
                        <Text style={st.chipText} numberOfLines={1}>{person(p)}</Text>
                        <X size={12} color="#1373E5" />
                      </TouchableOpacity>
                    );
                  })}
                </View>
              )}
              <View style={[s.input, { flexDirection: 'row', alignItems: 'center', gap: 6 }, !!errors.pm && s.inputErr]}>
                <Search size={14} color="#94A3B8" />
                <TextInput style={{ flex: 1, fontSize: 14, color: '#0F172A', padding: 0 }} value={q} onChangeText={setQ} placeholder="Search name, employee ID or designation" placeholderTextColor="#94A3B8" />
              </View>
              {!!errors.pm && <Text style={s.errText}>{errors.pm}</Text>}
              {people.length === 0 ? <ActivityIndicator color="#1373E5" style={{ marginVertical: 12 }} /> : shownPeople.length === 0 ? (
                <Text style={[s.hint, { textAlign: 'center', paddingVertical: 12 }]}>No one matches “{q}”.</Text>
              ) : shownPeople.map((p) => {
                const on = pmIds.includes(p.id);
                return (
                  <TouchableOpacity key={p.id} style={[st.person, on && st.personOn]} activeOpacity={0.7}
                    onPress={() => { setPmIds((x) => (on ? x.filter((i) => i !== p.id) : [...x, p.id])); setErrors((x) => ({ ...x, pm: '' })); }}>
                    <Avatar p={p} />
                    <View style={{ flex: 1 }}>
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                        <Text style={st.pName} numberOfLines={1}>{person(p)}</Text>
                        {p.isProjectManager && <View style={st.pmTag}><Text style={st.pmTagText}>PM</Text></View>}
                      </View>
                      <Text style={st.pSub} numberOfLines={1}>{[p.employeeCode, p.designation?.name, p.department?.name].filter(Boolean).join(' · ') || '—'}</Text>
                    </View>
                    <View style={[st.check, on && st.checkOn]}>{on && <Check size={13} color="#fff" />}</View>
                  </TouchableOpacity>
                );
              })}
              {!!errors.form && <Text style={s.errText}>{errors.form}</Text>}
            </ScrollView>
            <View style={{ padding: 16, paddingTop: 8 }}>
              <TouchableOpacity style={[s.saveBtn, saving && { opacity: 0.6 }]} disabled={saving} onPress={save}>
                {saving ? <ActivityIndicator color="#fff" /> : <Text style={s.saveText}>Create subproject{pmIds.length ? ` · ${pmIds.length} PM` : ''}</Text>}
              </TouchableOpacity>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </View>
  );
}

const st = {
  chip: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 6, backgroundColor: '#EAF2FE', borderRadius: 999, paddingLeft: 3, paddingRight: 9, paddingVertical: 3, maxWidth: '100%' as const },
  chipText: { fontSize: 12.5, fontWeight: '600' as const, color: '#1373E5', maxWidth: 160 },
  person: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 10, paddingVertical: 8, paddingHorizontal: 8, borderRadius: 12, borderWidth: 1, borderColor: 'transparent' },
  personOn: { backgroundColor: '#F1F6FE', borderColor: '#BFDBFE' },
  pName: { fontSize: 14, fontWeight: '600' as const, color: '#0F172A', flexShrink: 1 },
  pSub: { fontSize: 12, color: '#64748B', marginTop: 1 },
  pmTag: { backgroundColor: '#F3E8FF', borderRadius: 5, paddingHorizontal: 5, paddingVertical: 1 },
  pmTagText: { fontSize: 10, fontWeight: '700' as const, color: '#7C3AED' },
  check: { width: 22, height: 22, borderRadius: 11, borderWidth: 1.5, borderColor: '#CBD5E1', alignItems: 'center' as const, justifyContent: 'center' as const },
  checkOn: { backgroundColor: '#1373E5', borderColor: '#1373E5' },
};
