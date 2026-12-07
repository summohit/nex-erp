import React, { useEffect, useMemo, useState } from 'react';
import { View, Text, TouchableOpacity, TextInput, Modal, FlatList, Image, ActivityIndicator, StyleSheet, Alert } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { X, Search, LogIn } from 'lucide-react-native';
import { apiClient } from '../api/apiClient';
import { useAuthStore } from '../store/authStore';

/** Same as the web "Log in as user" pop-up. Super Admin only (server checks too). */
export function LoginAsSheet({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const startLoginAs = useAuthStore((s) => s.startLoginAs);
  const [people, setPeople] = useState<any[] | null>(null);
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState<number | null>(null);

  useEffect(() => {
    if (!visible || people) return;
    apiClient.get('/employees').then((r) => {
      const list = (r.data?.data ?? r.data ?? []) as any[];
      setPeople(list
        .filter((e) => e.userId && e.user?.role !== 'SUPERADMIN' && e.user?.status === 'ACTIVE' && e.offboardingStatus !== 'SEPARATED')
        .sort((a, b) => `${a.firstName} ${a.lastName ?? ''}`.localeCompare(`${b.firstName} ${b.lastName ?? ''}`)));
    }).catch(() => setPeople([]));
  }, [visible, people]);

  const shown = useMemo(() => {
    const t = q.trim().toLowerCase();
    if (!people) return [];
    return t ? people.filter((e) => `${e.firstName} ${e.lastName ?? ''} ${e.user?.email ?? ''} ${e.employeeCode ?? ''}`.toLowerCase().includes(t)) : people;
  }, [people, q]);

  const go = async (e: any) => {
    setBusy(e.id);
    try {
      await startLoginAs(e.userId);
      onClose();
    } catch (err: any) {
      Alert.alert('Could not log in', err?.response?.data?.message || 'Please try again.');
    } finally {
      setBusy(null);
    }
  };

  return (
    <Modal visible={visible} animationType="slide" transparent onRequestClose={onClose}>
      <View style={s.backdrop}>
        <View style={s.sheet}>
          <View style={s.head}>
            <View style={{ flex: 1 }}>
              <Text style={s.title}>Log in as user</Text>
              <Text style={s.sub}>Opens the app as that person, with exactly their access. Logged.</Text>
            </View>
            <TouchableOpacity onPress={onClose} style={s.x}><X size={18} color="#475569" /></TouchableOpacity>
          </View>
          <View style={s.search}>
            <Search size={16} color="#94A3B8" />
            <TextInput style={s.input} placeholder="Search name, email or ID" placeholderTextColor="#94A3B8" value={q} onChangeText={setQ} autoCorrect={false} autoCapitalize="none" />
          </View>
          {!people ? <ActivityIndicator color="#1373E5" style={{ marginTop: 24 }} /> : (
            <FlatList
              data={shown}
              keyExtractor={(e) => String(e.id)}
              keyboardShouldPersistTaps="handled"
              ListEmptyComponent={<Text style={s.empty}>No one found</Text>}
              renderItem={({ item: e }) => (
                <TouchableOpacity style={s.row} onPress={() => go(e)} disabled={busy !== null} activeOpacity={0.7}>
                  <View style={s.avatar}>
                    {e.avatarUrl || e.profilePhotoUrl || e.photoUrl
                      ? <Image source={{ uri: e.avatarUrl || e.profilePhotoUrl || e.photoUrl }} style={s.avatarImg} />
                      : <Text style={s.avatarText}>{`${e.firstName?.[0] ?? ''}${e.lastName?.[0] ?? ''}`.toUpperCase()}</Text>}
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={s.name} numberOfLines={1}>{e.firstName} {e.lastName ?? ''}</Text>
                    <Text style={s.meta} numberOfLines={1}>{[e.employeeCode, e.designation?.name, e.user?.role ? String(e.user.role).replace(/_/g, ' ').toLowerCase().replace(/\b\w/g, (c: string) => c.toUpperCase()) : null].filter(Boolean).join(' · ')}</Text>
                  </View>
                  {busy === e.id ? <ActivityIndicator size="small" color="#1373E5" /> : <Text style={s.go}>Log in →</Text>}
                </TouchableOpacity>
              )}
            />
          )}
        </View>
      </View>
    </Modal>
  );
}

/** Orange bar on every screen while logged in as someone else. */
export function LoginAsBanner() {
  const loginAs = useAuthStore((s) => s.loginAs);
  const endLoginAs = useAuthStore((s) => s.endLoginAs);
  const [busy, setBusy] = useState(false);
  const insets = useSafeAreaInsets();
  if (!loginAs) return null;
  return (
    <View style={[s.banner, { bottom: 60 + Math.max(insets.bottom, 8) + 10 }]} pointerEvents="box-none">
      <LogIn size={15} color="#FFF" />
      <Text style={s.bannerText} numberOfLines={1}>Logged in as <Text style={{ fontWeight: '800' }}>{loginAs.name}</Text></Text>
      <TouchableOpacity style={s.exit} disabled={busy} onPress={async () => { setBusy(true); await endLoginAs(); setBusy(false); }}>
        {busy ? <ActivityIndicator size="small" color="#B45309" /> : <Text style={s.exitText}>Exit</Text>}
      </TouchableOpacity>
    </View>
  );
}

const s = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: 'rgba(15,23,42,0.45)', justifyContent: 'flex-end' },
  sheet: { backgroundColor: '#FFF', borderTopLeftRadius: 22, borderTopRightRadius: 22, padding: 16, height: '82%' },
  head: { flexDirection: 'row', alignItems: 'flex-start', gap: 10, marginBottom: 12 },
  title: { fontSize: 17, fontWeight: '800', color: '#0F172A' },
  sub: { fontSize: 12.5, color: '#64748B', marginTop: 3 },
  x: { width: 34, height: 34, borderRadius: 17, backgroundColor: '#F1F5F9', alignItems: 'center', justifyContent: 'center' },
  search: { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: '#F8FAFC', borderWidth: 1, borderColor: '#E2E8F0', borderRadius: 12, paddingHorizontal: 12, height: 44, marginBottom: 8 },
  input: { flex: 1, fontSize: 14, color: '#0F172A', paddingVertical: 0 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 11, borderBottomWidth: 1, borderBottomColor: '#EEF2F7' },
  avatar: { width: 38, height: 38, borderRadius: 19, backgroundColor: '#E8F1FD', alignItems: 'center', justifyContent: 'center' },
  avatarImg: { width: 38, height: 38, borderRadius: 19 },
  avatarText: { color: '#1373E5', fontWeight: '700', fontSize: 13 },
  name: { fontSize: 14, fontWeight: '700', color: '#0F172A' },
  meta: { fontSize: 12, color: '#64748B', marginTop: 1 },
  go: { color: '#1373E5', fontWeight: '700', fontSize: 13 },
  empty: { textAlign: 'center', color: '#64748B', marginTop: 24 },
  banner: { position: 'absolute', left: 16, right: 16, bottom: 92, backgroundColor: '#D97706', flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 14, paddingVertical: 9, borderRadius: 14, elevation: 8, shadowColor: '#000', shadowOpacity: 0.2, shadowRadius: 8, shadowOffset: { width: 0, height: 3 } },
  bannerText: { flex: 1, color: '#FFF', fontSize: 13 },
  exit: { backgroundColor: '#FFF', borderRadius: 999, paddingHorizontal: 14, paddingVertical: 5, minWidth: 54, alignItems: 'center' },
  exitText: { color: '#B45309', fontWeight: '800', fontSize: 12.5 },
});
