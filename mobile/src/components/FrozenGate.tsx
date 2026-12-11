import React, { useEffect } from 'react';
import { Modal, View, Text, TouchableOpacity, StyleSheet, AppState } from 'react-native';
import { create } from 'zustand';
import { Lock, CalendarDays, RotateCcw, HelpCircle } from 'lucide-react-native';
import { useAuthStore } from '../store/authStore';

/**
 * 11 Dec 2026: set by apiClient (already signed in) or the sign-in screen when
 * the server says the account is frozen. `atLogin` = no session to end.
 */
type Frozen = { message: string | null; until: string | null; atLogin: boolean };
export const useFrozenStore = create<Frozen & { set: (m: string | null, until?: string | null, atLogin?: boolean) => void }>((set) => ({
  message: null, until: null, atLogin: false,
  set: (message, until = null, atLogin = false) => set({ message, until, atLogin }),
}));

const day = (iso: string, add = 0) =>
  new Date(Date.parse(iso) + 330 * 60000 + add * 86400000).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

/** Blocks the app while the account is frozen. */
export default function FrozenGate() {
  const { message, until, atLogin, set } = useFrozenStore();
  const signedIn = !!useAuthStore((st) => st.user);

  // A freeze must reach someone who just sits on one screen: ask the server
  // every 30 s and whenever the app comes back to the front. The apiClient
  // turns an ACCOUNT_FROZEN answer into this pop-up.
  useEffect(() => {
    if (!signedIn) return;
    const { apiClient } = require('../api/apiClient');
    const ping = () => { if (AppState.currentState === 'active' && !useFrozenStore.getState().message) apiClient.get('/users/me').catch(() => {}); };
    const t = setInterval(ping, 30000);
    const sub = AppState.addEventListener('change', (st) => { if (st === 'active') ping(); });
    return () => { clearInterval(t); sub.remove(); };
  }, [signedIn]);

  if (!message) return null;
  const close = async () => { set(null); if (!atLogin) await useAuthStore.getState().logout(); };
  const Row = ({ icon, bg, k, v }: any) => (
    <View style={st.row}>
      <View style={[st.ri, { backgroundColor: bg }]}>{icon}</View>
      <View style={{ flex: 1 }}><Text style={st.rk}>{k}</Text><Text style={st.rv}>{v}</Text></View>
    </View>
  );
  return (
    <Modal visible transparent animationType="fade" onRequestClose={() => { if (atLogin) close(); }}>
      <View style={st.backdrop}>
        <View style={st.box}>
          <View style={st.top}>
            <View style={st.ring}><View style={st.ico}><Lock size={28} color="#fff" /></View></View>
            <Text style={st.badge}>ACCESS PAUSED</Text>
            <Text style={st.title}>Your account is frozen</Text>
            <Text style={st.lead}>You can't sign in or use MIRA on the web or the app right now.</Text>
          </View>
          <View style={st.rows}>
            {!!until && <Row icon={<CalendarDays size={18} color="#B91C1C" />} bg="#FEE2E2" k="Frozen until" v={`End of ${day(until)}`} />}
            {!!until && <Row icon={<RotateCcw size={18} color="#15803D" />} bg="#DCFCE7" k="Access comes back" v={`Automatically on ${day(until, 1)}`} />}
            {!until && <Text style={st.msg}>{message}</Text>}
            <Row icon={<HelpCircle size={18} color="#1D4ED8" />} bg="#EFF6FF" k="Think this is a mistake?" v="Contact HR or your administrator" />
          </View>
          <TouchableOpacity style={st.btn} onPress={close} activeOpacity={0.85}>
            <Text style={st.btnText}>{atLogin ? 'OK, got it' : 'Sign out'}</Text>
          </TouchableOpacity>
        </View>
      </View>
    </Modal>
  );
}

const st = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: 'rgba(15,23,42,0.6)', alignItems: 'center', justifyContent: 'center', padding: 20 },
  box: { backgroundColor: '#fff', borderRadius: 24, width: '100%', maxWidth: 400, overflow: 'hidden' },
  top: { alignItems: 'center', paddingTop: 26, paddingHorizontal: 22, paddingBottom: 14, backgroundColor: '#FFF5F5' },
  ring: { width: 84, height: 84, borderRadius: 42, backgroundColor: '#FEE2E2', alignItems: 'center', justifyContent: 'center', marginBottom: 12 },
  ico: { width: 58, height: 58, borderRadius: 29, backgroundColor: '#DC2626', alignItems: 'center', justifyContent: 'center', elevation: 6 },
  badge: { fontSize: 11, fontWeight: '700', letterSpacing: 0.5, color: '#B91C1C', backgroundColor: '#FEE2E2', paddingHorizontal: 12, paddingVertical: 4, borderRadius: 999, overflow: 'hidden', marginBottom: 8 },
  title: { fontSize: 21, fontWeight: '700', color: '#0F172A', marginBottom: 4 },
  lead: { fontSize: 13.5, color: '#475569', textAlign: 'center', lineHeight: 19 },
  rows: { paddingHorizontal: 18, paddingTop: 12, gap: 8 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 11, borderRadius: 14, backgroundColor: '#F8FAFC', borderWidth: 1, borderColor: '#F1F5F9' },
  ri: { width: 36, height: 36, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  rk: { fontSize: 11.5, fontWeight: '600', color: '#64748B' },
  rv: { fontSize: 13.5, fontWeight: '700', color: '#0F172A' },
  msg: { fontSize: 13.5, color: '#334155', textAlign: 'center', paddingVertical: 4 },
  btn: { margin: 18, backgroundColor: '#1373E5', borderRadius: 12, paddingVertical: 13, alignItems: 'center' },
  btnText: { color: '#fff', fontSize: 15, fontWeight: '600' },
});
