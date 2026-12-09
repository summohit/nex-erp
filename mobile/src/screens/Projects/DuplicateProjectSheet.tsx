import React, { useEffect, useState } from 'react';
import { View, Text, Modal, TouchableOpacity, TextInput, ActivityIndicator, ScrollView, Switch, KeyboardAvoidingView, Platform, StyleSheet } from 'react-native';
import { X, Copy } from 'lucide-react-native';
import { apiClient } from '../../api/apiClient';

/**
 * Duplicate a project (Super Admin), the web's "Duplicate" action in short:
 * new name, what to do with dates, and what to copy. History (comments,
 * time logs, tickets, visits) never comes along, as on the web.
 */
const COPY: { k: string; l: string; d: string }[] = [
  { k: 'tasks', l: 'Tasks', d: 'All tasks and their checklists' },
  { k: 'taskAssignments', l: 'Task assignees', d: 'Who each task is assigned to' },
  { k: 'milestones', l: 'Milestones', d: 'Phases and payment milestones' },
  { k: 'members', l: 'Team', d: 'PMs and members' },
  { k: 'labels', l: 'Labels', d: 'Task labels' },
  { k: 'attachments', l: 'Project files', d: 'Documents on the project' },
  { k: 'evidence', l: 'Task files', d: 'Files attached to tasks' },
];
const DATES = [
  { k: 'KEEP', l: 'Keep dates', d: 'Same start, end and due dates' },
  { k: 'RESET', l: 'Clear dates', d: 'Set the dates later' },
];

export default function DuplicateProjectSheet({ project, visible, onClose, onDone }: {
  project: any; visible: boolean; onClose: () => void; onDone: (p: any) => void;
}) {
  const [name, setName] = useState('');
  const [dateMode, setDateMode] = useState('KEEP');
  const [copy, setCopy] = useState<Record<string, boolean>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!visible) return;
    setName(project?.name ? `${project.name} (copy)` : '');
    setDateMode('KEEP');
    setCopy(Object.fromEntries(COPY.map((c) => [c.k, true])));
    setErrors({});
  }, [visible, project?.id]);

  const save = async () => {
    const e: Record<string, string> = {};
    if (!name.trim()) e.name = 'Name is required.';
    else if (name.trim().toLowerCase() === String(project?.name || '').toLowerCase()) e.name = 'Use a different name from the original.';
    setErrors(e);
    if (Object.keys(e).length) return;
    setSaving(true);
    try {
      const { data } = await apiClient.post(`/projects/${project.id}/duplicate`, {
        name: name.trim(),
        dateMode,
        copy: { ...copy, taskDependencies: !!copy.tasks, projectFiles: !!copy.attachments, taskFiles: !!copy.evidence, summary: true, boards: true },
      });
      onDone(data);
    } catch (err: any) {
      const msg = err?.response?.data?.message;
      const text = Array.isArray(msg) ? msg.join(', ') : msg || 'Could not duplicate the project.';
      setErrors(/name/i.test(text) ? { name: text } : { form: text });
    } finally { setSaving(false); }
  };

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <KeyboardAvoidingView style={st.wrap} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
        <View style={st.sheet}>
          <View style={st.head}>
            <View style={st.headIcon}><Copy size={16} color="#1373E5" /></View>
            <View style={{ flex: 1 }}>
              <Text style={st.title}>Duplicate project</Text>
              <Text style={st.hint} numberOfLines={1}>From {project?.key} · {project?.name}</Text>
            </View>
            <TouchableOpacity hitSlop={10} onPress={onClose} style={st.close}><X size={18} color="#475569" /></TouchableOpacity>
          </View>
          <ScrollView contentContainerStyle={{ padding: 16, gap: 8 }} keyboardShouldPersistTaps="handled">
            <Text style={st.label}>New name <Text style={{ color: '#DC2626' }}>*</Text></Text>
            <TextInput style={[st.input, !!errors.name && st.inputErr]} value={name} onChangeText={(v) => { setName(v); setErrors((x) => ({ ...x, name: '' })); }} placeholder="Project name" placeholderTextColor="#94A3B8" />
            {!!errors.name && <Text style={st.err}>{errors.name}</Text>}

            <Text style={[st.label, { marginTop: 6 }]}>Dates</Text>
            <View style={{ flexDirection: 'row', gap: 8 }}>
              {DATES.map((d) => (
                <TouchableOpacity key={d.k} style={[st.opt, dateMode === d.k && st.optOn]} onPress={() => setDateMode(d.k)}>
                  <Text style={[st.optTitle, dateMode === d.k && { color: '#1373E5' }]}>{d.l}</Text>
                  <Text style={st.hint}>{d.d}</Text>
                </TouchableOpacity>
              ))}
            </View>

            <Text style={[st.label, { marginTop: 6 }]}>Copy</Text>
            <View style={st.box}>
              {COPY.map((c, i) => {
                const disabled = c.k === 'taskAssignments' && !copy.tasks;
                return (
                  <View key={c.k} style={[st.copyRow, i > 0 && { borderTopWidth: 1, borderTopColor: '#F1F5F9' }, disabled && { opacity: 0.45 }]}>
                    <View style={{ flex: 1 }}>
                      <Text style={st.copyTitle}>{c.l}</Text>
                      <Text style={st.hint}>{c.d}</Text>
                    </View>
                    <Switch value={!!copy[c.k] && !disabled} disabled={disabled} onValueChange={(v) => setCopy((x) => ({ ...x, [c.k]: v }))} trackColor={{ true: '#93C5FD', false: '#E2E8F0' }} thumbColor={copy[c.k] && !disabled ? '#1373E5' : '#fff'} />
                  </View>
                );
              })}
            </View>
            <Text style={st.hint}>Comments, time logs, tickets and field visits are never copied.</Text>
            {!!errors.form && <Text style={st.err}>{errors.form}</Text>}
          </ScrollView>
          <View style={{ padding: 16, paddingTop: 8 }}>
            <TouchableOpacity style={[st.btn, saving && { opacity: 0.6 }]} disabled={saving} onPress={save}>
              {saving ? <ActivityIndicator color="#fff" /> : <Text style={st.btnText}>Duplicate</Text>}
            </TouchableOpacity>
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const st = StyleSheet.create({
  wrap: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(15,23,42,0.4)' },
  sheet: { backgroundColor: '#fff', borderTopLeftRadius: 20, borderTopRightRadius: 20, maxHeight: '90%' },
  head: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 16, paddingTop: 16 },
  headIcon: { width: 34, height: 34, borderRadius: 10, backgroundColor: '#EAF2FE', alignItems: 'center', justifyContent: 'center' },
  title: { fontSize: 16, fontWeight: '700', color: '#0F172A' },
  close: { width: 32, height: 32, borderRadius: 16, backgroundColor: '#F1F5F9', alignItems: 'center', justifyContent: 'center' },
  label: { fontSize: 12.5, fontWeight: '600', color: '#334155' },
  hint: { fontSize: 11.5, color: '#64748B' },
  input: { height: 44, borderRadius: 10, borderWidth: 1, borderColor: '#E2E8F0', backgroundColor: '#F8FAFC', paddingHorizontal: 12, fontSize: 14, color: '#0F172A' },
  inputErr: { borderColor: '#F87171', backgroundColor: '#FEF2F2' },
  err: { fontSize: 12, color: '#DC2626' },
  opt: { flex: 1, borderWidth: 1, borderColor: '#E2E8F0', borderRadius: 12, padding: 10, gap: 2 },
  optOn: { borderColor: '#1373E5', backgroundColor: '#F1F6FE' },
  optTitle: { fontSize: 13, fontWeight: '600', color: '#0F172A' },
  box: { borderWidth: 1, borderColor: '#E8EDF4', borderRadius: 12, paddingHorizontal: 12 },
  copyRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 8, gap: 8 },
  copyTitle: { fontSize: 13.5, fontWeight: '500', color: '#0F172A' },
  btn: { height: 46, borderRadius: 12, backgroundColor: '#1373E5', alignItems: 'center', justifyContent: 'center' },
  btnText: { color: '#fff', fontSize: 14.5, fontWeight: '600' },
});
