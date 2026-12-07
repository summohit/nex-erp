import React, { useCallback, useState } from 'react';
import { View, Text, TextInput, TouchableOpacity, ActivityIndicator, StyleSheet } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { Eye, EyeOff } from 'lucide-react-native';
import { apiClient } from '../../api/apiClient';

const strength = (p: string) => {
  if (!p) return null;
  const kinds = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((r) => r.test(p)).length;
  if (p.length >= 12 && kinds >= 3) return { label: 'Strong (12+ chars, symbol & number)', color: '#15803D' };
  if (p.length >= 8 && kinds >= 2) return { label: 'Medium — add a symbol or make it 12+ chars', color: '#B45309' };
  return { label: 'Weak — use at least 8 characters with numbers', color: '#DC2626' };
};

function PwField({ placeholder, value, onChange }: { placeholder: string; value: string; onChange: (v: string) => void }) {
  const [show, setShow] = useState(false);
  return (
    <View style={s.field}>
      <TextInput
        style={s.input}
        placeholder={placeholder}
        placeholderTextColor="#94A3B8"
        secureTextEntry={!show}
        autoCapitalize="none"
        autoCorrect={false}
        value={value}
        onChangeText={onChange}
      />
      <TouchableOpacity onPress={() => setShow((v) => !v)} hitSlop={8}>
        {show ? <EyeOff size={18} color="#94A3B8" /> : <Eye size={18} color="#94A3B8" />}
      </TouchableOpacity>
    </View>
  );
}

export function ChangePasswordCard() {
  const [cur, setCur] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const st = strength(next);

  const submit = async () => {
    setMsg(null);
    if (!cur || !next) return setMsg({ ok: false, text: 'Enter your current and new password.' });
    if (next.length < 8) return setMsg({ ok: false, text: 'New password must be at least 8 characters.' });
    if (next !== confirm) return setMsg({ ok: false, text: 'New passwords do not match.' });
    setBusy(true);
    try {
      await apiClient.post('/auth/change-password', { currentPassword: cur, newPassword: next });
      setCur(''); setNext(''); setConfirm('');
      setMsg({ ok: true, text: 'Password updated.' });
    } catch (e: any) {
      setMsg({ ok: false, text: e?.response?.data?.message || 'Could not update the password.' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <View style={s.card}>
      <Text style={s.title}>Change password</Text>
      <PwField placeholder="Current password" value={cur} onChange={setCur} />
      <PwField placeholder="New password" value={next} onChange={setNext} />
      <PwField placeholder="Confirm new password" value={confirm} onChange={setConfirm} />
      {!!st && <Text style={[s.small, { color: st.color, fontWeight: '600' }]}>Password strength: {st.label}</Text>}
      {!!msg && <Text style={[s.small, { color: msg.ok ? '#15803D' : '#DC2626' }]}>{msg.text}</Text>}
      <TouchableOpacity style={[s.primary, busy && { opacity: 0.7 }]} onPress={submit} disabled={busy} activeOpacity={0.85}>
        {busy ? <ActivityIndicator color="#FFF" size="small" /> : <Text style={s.primaryText}>Update password</Text>}
      </TouchableOpacity>
    </View>
  );
}

const device = (ua?: string | null) => {
  if (!ua) return 'Unknown device';
  if (/okhttp|android/i.test(ua) && !/Mozilla/i.test(ua)) return 'MIRA app (Android)';
  if (/Darwin|CFNetwork/i.test(ua)) return 'MIRA app (iPhone)';
  const os = /Android/i.test(ua) ? 'Android' : /iPhone|iPad/i.test(ua) ? 'iPhone' : /Mac OS/i.test(ua) ? 'Mac' : /Windows/i.test(ua) ? 'Windows' : /Linux/i.test(ua) ? 'Linux' : '';
  const br = /Edg\//.test(ua) ? 'Edge' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : 'Browser';
  return os ? `${br} on ${os}` : br;
};
const when = (iso: string) => {
  const d = new Date(iso);
  return `${d.getDate()} ${d.toLocaleString('en-IN', { month: 'short' })}, ${d.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' })}`;
};

export function LoginHistoryCard() {
  const [rows, setRows] = useState<any[] | null>(null);
  const [err, setErr] = useState(false);
  useFocusEffect(useCallback(() => {
    apiClient.get('/auth/login-history').then((r) => setRows(r.data || [])).catch(() => setErr(true));
  }, []));

  return (
    <View style={s.card}>
      <Text style={s.title}>Login history (last 10)</Text>
      {rows === null && !err ? <ActivityIndicator color="#1373E5" style={{ marginVertical: 8 }} />
        : err ? <Text style={s.muted}>Could not load login history.</Text>
        : rows!.length === 0 ? <Text style={s.muted}>No sign-ins recorded yet. New sign-ins will show here.</Text>
        : rows!.map((r, i) => (
          <View key={r.id} style={[s.histRow, i > 0 && s.divider]}>
            <Text style={s.histText} numberOfLines={1}>{when(r.at)} · {device(r.userAgent)}{r.ip ? ` · ${r.ip}` : ''}</Text>
            <View style={[s.pill, { backgroundColor: r.success ? '#DCFCE7' : '#FEE2E2' }]}>
              <Text style={[s.pillText, { color: r.success ? '#15803D' : '#B91C1C' }]}>{r.success ? 'Success' : 'Failed'}</Text>
            </View>
          </View>
        ))}
    </View>
  );
}

const s = StyleSheet.create({
  card: { backgroundColor: '#FFF', borderRadius: 16, padding: 16, marginBottom: 14, borderWidth: 1, borderColor: '#E8EDF4' },
  title: { fontSize: 15, fontWeight: '700', color: '#0F172A', marginBottom: 12 },
  field: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#F8FAFC', borderWidth: 1, borderColor: '#E2E8F0', borderRadius: 12, paddingHorizontal: 12, height: 46, marginBottom: 10 },
  input: { flex: 1, fontSize: 14, color: '#0F172A', paddingVertical: 0 },
  small: { fontSize: 12, marginBottom: 10 },
  primary: { height: 46, borderRadius: 12, backgroundColor: '#1373E5', alignItems: 'center', justifyContent: 'center', marginTop: 2 },
  primaryText: { color: '#FFF', fontWeight: '700', fontSize: 14 },
  muted: { fontSize: 13, color: '#64748B' },
  histRow: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 9 },
  divider: { borderTopWidth: 1, borderTopColor: '#EEF2F7' },
  histText: { flex: 1, fontSize: 12.5, color: '#334155' },
  pill: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 999 },
  pillText: { fontSize: 11, fontWeight: '700' },
});
