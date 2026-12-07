import React, { useEffect, useState } from 'react';
import { View, Text, TextInput, TouchableOpacity, Modal, ActivityIndicator, StyleSheet, Alert, KeyboardAvoidingView, Platform } from 'react-native';
import { X, ChevronDown } from 'lucide-react-native';
import { apiClient } from '../../../api/apiClient';

const RELATIONS = ['Spouse', 'Father', 'Mother', 'Brother', 'Sister', 'Son', 'Daughter', 'Friend', 'Other'];

/** Figma 05a: edit (or add) the main emergency contact. */
export default function EmergencyContactSheet({ visible, employeeId, contact, onClose, onSaved }: {
  visible: boolean; employeeId: number; contact?: any; onClose: () => void; onSaved: () => void;
}) {
  const [name, setName] = useState('');
  const [relationship, setRelationship] = useState(RELATIONS[0]);
  const [mobile, setMobile] = useState('');
  const [pick, setPick] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!visible) return;
    setName(contact?.name ?? '');
    setRelationship(contact?.relationship || RELATIONS[0]);
    setMobile(contact?.mobile ?? '');
    setPick(false);
  }, [visible, contact]);

  const save = async () => {
    if (!name.trim() || !mobile.trim()) { Alert.alert('Required', 'Enter a name and mobile number.'); return; }
    if (!/^[0-9+\s-]{7,15}$/.test(mobile.trim())) { Alert.alert('Invalid number', 'Enter a valid mobile number.'); return; }
    setBusy(true);
    try {
      const body = { name: name.trim(), relationship, mobile: mobile.trim(), email: contact?.email ?? '' };
      if (contact?.id) await apiClient.put(`/employees/${employeeId}/contacts/${contact.id}`, body);
      else await apiClient.post(`/employees/${employeeId}/contacts`, body);
      onSaved();
    } catch (e: any) {
      Alert.alert('Could not save', e?.response?.data?.message || 'Please try again.');
    } finally { setBusy(false); }
  };

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={s.backdrop}>
        <View style={s.sheet}>
          <View style={s.grabber} />
          <View style={s.head}>
            <Text style={s.title}>{contact ? 'Edit emergency contact' : 'Add emergency contact'}</Text>
            <TouchableOpacity onPress={onClose} hitSlop={10}><X size={20} color="#64748B" /></TouchableOpacity>
          </View>
          <Text style={s.label}>Full name</Text>
          <TextInput style={s.input} value={name} onChangeText={setName} placeholder="Full name" placeholderTextColor="#94A3B8" />
          <Text style={s.label}>Relationship</Text>
          <TouchableOpacity style={[s.input, s.select]} onPress={() => setPick((v) => !v)}>
            <Text style={s.value}>{relationship}</Text><ChevronDown size={16} color="#64748B" />
          </TouchableOpacity>
          {pick && (
            <View style={s.options}>
              {RELATIONS.map((r) => (
                <TouchableOpacity key={r} style={s.option} onPress={() => { setRelationship(r); setPick(false); }}>
                  <Text style={[s.value, r === relationship && { color: '#1373E5', fontWeight: '700' }]}>{r}</Text>
                </TouchableOpacity>
              ))}
            </View>
          )}
          <Text style={s.label}>Mobile number</Text>
          <TextInput style={s.input} value={mobile} onChangeText={setMobile} keyboardType="phone-pad" placeholder="+91 98xxx xxxxx" placeholderTextColor="#94A3B8" />
          <View style={{ flexDirection: 'row', gap: 10, marginTop: 6 }}>
            <TouchableOpacity style={[s.btn, s.soft]} onPress={onClose}><Text style={s.softText}>Cancel</Text></TouchableOpacity>
            <TouchableOpacity style={[s.btn, s.primary, busy && { opacity: 0.6 }]} onPress={save} disabled={busy}>
              {busy ? <ActivityIndicator color="#FFF" /> : <Text style={s.primaryText}>Save contact</Text>}
            </TouchableOpacity>
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const s = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: 'rgba(15,23,42,0.45)', justifyContent: 'flex-end' },
  sheet: { backgroundColor: '#FFF', borderTopLeftRadius: 22, borderTopRightRadius: 22, padding: 20, paddingBottom: 44 },
  grabber: { alignSelf: 'center', width: 40, height: 4, borderRadius: 2, backgroundColor: '#CBD5E1', marginBottom: 14 },
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 14 },
  title: { fontSize: 18, fontWeight: '800', color: '#0F172A' },
  label: { fontSize: 12.5, color: '#64748B', marginBottom: 6 },
  input: { borderWidth: 1, borderColor: '#E2E8F0', backgroundColor: '#F8FAFC', borderRadius: 12, paddingHorizontal: 12, height: 46, fontSize: 14, color: '#0F172A', marginBottom: 12 },
  select: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  value: { fontSize: 14, color: '#0F172A' },
  options: { borderWidth: 1, borderColor: '#E2E8F0', borderRadius: 12, marginTop: -6, marginBottom: 12 },
  option: { paddingHorizontal: 12, paddingVertical: 9, borderBottomWidth: 1, borderBottomColor: '#EEF2F7' },
  btn: { flex: 1, height: 46, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  soft: { backgroundColor: '#E8F1FD' },
  softText: { color: '#1373E5', fontWeight: '700', fontSize: 14 },
  primary: { backgroundColor: '#1373E5' },
  primaryText: { color: '#FFF', fontWeight: '700', fontSize: 14 },
});
