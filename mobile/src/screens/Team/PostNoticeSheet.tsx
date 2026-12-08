import React, { useEffect, useState } from 'react';
import {
  View, Text, StyleSheet, Modal, TouchableOpacity, TextInput, ScrollView,
  KeyboardAvoidingView, Platform, ActivityIndicator, Alert, Switch,
} from 'react-native';
import DateTimePicker from '@react-native-community/datetimepicker';
import { X } from 'lucide-react-native';
import { apiClient } from '../../api/apiClient';

/**
 * HR / admin sheet for posting a notice from the phone (Figma 06d).
 * Plain text is turned into paragraphs, since the server stores editor HTML.
 * Attachments are still added from the web.
 */
type Props = { visible: boolean; onClose: () => void; onPosted: () => void };

const esc = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const toHtml = (t: string) => t.split(/\n{2,}/).map((p) => `<p>${esc(p).replace(/\n/g, '<br>')}</p>`).join('');
const fmt = (d: Date) => d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

export default function PostNoticeSheet({ visible, onClose, onPosted }: Props) {
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [priority, setPriority] = useState<'NORMAL' | 'HIGH' | 'LOW'>('NORMAL');
  const [expires, setExpires] = useState<Date | null>(null);
  const [showDate, setShowDate] = useState(false);
  const [mode, setMode] = useState<'all' | 'depts'>('all');
  const [depts, setDepts] = useState<{ id: number; name: string }[]>([]);
  const [picked, setPicked] = useState<number[]>([]);
  const [email, setEmail] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!visible) return;
    setTitle(''); setBody(''); setPriority('NORMAL'); setExpires(null); setMode('all'); setPicked([]); setEmail(false);
    apiClient.get('/notices/audience-options').then(({ data }) => setDepts(data?.departments || [])).catch(() => {});
  }, [visible]);

  const ok = title.trim() && body.trim() && (mode === 'all' || picked.length) && !saving;

  const publish = async () => {
    setSaving(true);
    try {
      await apiClient.post('/notices', {
        title: title.trim(),
        body: toHtml(body.trim()),
        priority,
        expiresAt: expires ? ymd(expires) : undefined,
        sendEmail: email,
        audience: mode === 'depts' ? { departmentIds: picked } : null,
      });
      onPosted();
      onClose();
    } catch (e: any) {
      Alert.alert('Could not post', e?.response?.data?.message || 'Please try again.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <KeyboardAvoidingView style={s.wrap} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <View style={s.sheet}>
          <View style={s.handle} />
          <View style={s.head}>
            <Text style={s.title}>Post notice</Text>
            <TouchableOpacity onPress={onClose}><X size={22} color="#64748B" /></TouchableOpacity>
          </View>
          <ScrollView contentContainerStyle={s.body} keyboardShouldPersistTaps="handled">
            <TextInput style={s.input} value={title} onChangeText={setTitle} placeholder="Title" placeholderTextColor="#94A3B8" maxLength={150} />
            <TextInput style={[s.input, { minHeight: 100, textAlignVertical: 'top' }]} value={body} onChangeText={setBody} placeholder="What do people need to know?" placeholderTextColor="#94A3B8" multiline />

            <View style={s.row}>
              <View style={[s.box, { flex: 1 }]}>
                <Text style={s.label}>Priority</Text>
                <View style={s.chips}>
                  {(['LOW', 'NORMAL', 'HIGH'] as const).map((p) => (
                    <TouchableOpacity key={p} style={[s.chip, priority === p && (p === 'HIGH' ? s.chipHigh : s.chipOn)]} onPress={() => setPriority(p)}>
                      <Text style={[s.chipText, priority === p && { color: p === 'HIGH' ? '#B91C1C' : '#1373E5' }]}>{p === 'NORMAL' ? 'Normal' : p === 'HIGH' ? 'High' : 'Low'}</Text>
                    </TouchableOpacity>
                  ))}
                </View>
              </View>
            </View>
            <TouchableOpacity style={s.box} onPress={() => setShowDate(true)}>
              <Text style={s.value}>Expires: {expires ? fmt(expires) : 'Never'}</Text>
              {expires && <TouchableOpacity onPress={() => setExpires(null)}><Text style={s.link}>Clear</Text></TouchableOpacity>}
            </TouchableOpacity>
            {showDate && (
              <DateTimePicker
                value={expires || new Date()}
                mode="date"
                minimumDate={new Date()}
                onChange={(_, d) => { setShowDate(false); if (d) setExpires(d); }}
              />
            )}

            <View style={s.chips}>
              <TouchableOpacity style={[s.chip, mode === 'all' && s.chipOn]} onPress={() => setMode('all')}>
                <Text style={[s.chipText, mode === 'all' && { color: '#1373E5' }]}>Everyone{mode === 'all' ? ' ✓' : ''}</Text>
              </TouchableOpacity>
              <TouchableOpacity style={[s.chip, mode === 'depts' && s.chipOn]} onPress={() => setMode('depts')}>
                <Text style={[s.chipText, mode === 'depts' && { color: '#1373E5' }]}>Departments{picked.length ? ` (${picked.length})` : ''}</Text>
              </TouchableOpacity>
            </View>
            {mode === 'depts' && (
              <View style={s.chips}>
                {depts.map((d) => {
                  const on = picked.includes(d.id);
                  return (
                    <TouchableOpacity key={d.id} style={[s.chip, on && s.chipOn]} onPress={() => setPicked((p) => (on ? p.filter((x) => x !== d.id) : [...p, d.id]))}>
                      <Text style={[s.chipText, on && { color: '#1373E5' }]}>{d.name}</Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
            )}

            <View style={s.box}>
              <Text style={s.value}>Also email everyone it goes to</Text>
              <Switch value={email} onValueChange={setEmail} trackColor={{ true: '#1373E5' }} />
            </View>
            <Text style={s.hint}>Attachments and people / role targeting are on the web for now.</Text>

            <TouchableOpacity style={[s.btn, !ok && { opacity: 0.5 }]} disabled={!ok} onPress={publish}>
              {saving ? <ActivityIndicator color="#fff" /> : <Text style={s.btnText}>Publish notice</Text>}
            </TouchableOpacity>
          </ScrollView>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const s = StyleSheet.create({
  wrap: { flex: 1, backgroundColor: 'rgba(15,23,42,0.55)', justifyContent: 'flex-end' },
  sheet: { backgroundColor: '#fff', borderTopLeftRadius: 24, borderTopRightRadius: 24, maxHeight: '92%' },
  handle: { alignSelf: 'center', width: 40, height: 4, borderRadius: 2, backgroundColor: '#CBD5E1', marginTop: 10 },
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 20, paddingVertical: 12 },
  title: { fontSize: 18, fontWeight: '800', color: '#0F172A' },
  body: { paddingHorizontal: 20, paddingBottom: 32, gap: 12 },
  input: { borderWidth: 1, borderColor: '#E2E8F0', borderRadius: 12, backgroundColor: '#F8FAFC', paddingHorizontal: 14, paddingVertical: 12, fontSize: 14, color: '#0F172A' },
  row: { flexDirection: 'row', gap: 10 },
  box: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, borderWidth: 1, borderColor: '#E2E8F0', borderRadius: 12, backgroundColor: '#F8FAFC', paddingHorizontal: 14, paddingVertical: 10, flexWrap: 'wrap' },
  label: { fontSize: 13, color: '#64748B', fontWeight: '600' },
  value: { fontSize: 14, color: '#0F172A', fontWeight: '600' },
  link: { fontSize: 13, color: '#1373E5', fontWeight: '700' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  chip: { paddingHorizontal: 12, paddingVertical: 7, borderRadius: 999, borderWidth: 1, borderColor: '#E2E8F0', backgroundColor: '#fff' },
  chipOn: { borderColor: '#1373E5', backgroundColor: '#EAF2FE' },
  chipHigh: { borderColor: '#FCA5A5', backgroundColor: '#FEF2F2' },
  chipText: { fontSize: 12.5, fontWeight: '700', color: '#475569' },
  hint: { fontSize: 12, color: '#94A3B8' },
  btn: { height: 42, borderRadius: 14, backgroundColor: '#1373E5', alignItems: 'center', justifyContent: 'center', marginTop: 4 },
  btnText: { color: '#fff', fontSize: 14, fontWeight: '600' },
});
