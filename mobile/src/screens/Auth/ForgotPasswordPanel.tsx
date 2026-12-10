import React, { useState } from 'react';
import { View, Text, TextInput, ScrollView, StyleSheet, TouchableOpacity } from 'react-native';
import { KeyRound, Mail, Info, Eye, EyeOff, CheckCircle2 } from 'lucide-react-native';
import { apiClient } from '../../api/apiClient';
import AuthHero, { AUTH_OVERLAP } from './AuthHero';
import { FloatCard, IconTile, MiraButton, Note } from '../../components/MiraUI';
import { colors } from '../../theme/ds';

/**
 * Forgot password, in two steps, using the same API as the web app:
 *   1. POST /auth/forgot-password { email }      → emails a 6-digit code
 *   2. POST /auth/reset-password { email, otp, newPassword }
 */
export default function ForgotPasswordPanel({ initialEmail, onDone }: {
  initialEmail?: string;
  /** Back to the sign-in form; passes the email so it is prefilled. */
  onDone: (email?: string) => void;
}) {
  const [step, setStep] = useState<'email' | 'code' | 'done'>('email');
  const [email, setEmail] = useState(initialEmail ?? '');
  const [otp, setOtp] = useState('');
  const [pw, setPw] = useState('');
  const [showPw, setShowPw] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const msg = (e: any, fallback: string) => {
    const m = e?.response?.data?.message;
    return Array.isArray(m) ? m.join('\n') : (m || fallback);
  };

  const sendCode = async () => {
    if (!email.trim()) { setError('Enter your work email.'); return; }
    setBusy(true); setError('');
    try {
      await apiClient.post('/auth/forgot-password', { email: email.trim() });
      setStep('code');
    } catch (e) {
      setError(msg(e, 'Could not send the code. Please try again.'));
    } finally { setBusy(false); }
  };

  const reset = async () => {
    if (otp.trim().length !== 6) { setError('Enter the 6-digit code from the email.'); return; }
    if (pw.length < 8) { setError('Use at least 8 characters for the new password.'); return; }
    setBusy(true); setError('');
    try {
      await apiClient.post('/auth/reset-password', { email: email.trim(), otp: otp.trim(), newPassword: pw });
      setStep('done');
    } catch (e) {
      setError(msg(e, 'Could not reset the password. Check the code and try again.'));
    } finally { setBusy(false); }
  };

  const masked = email.trim().replace(/^(.)(.*)(.@.*)$/, (_m, a, b, c) => a + '•'.repeat(Math.min(b.length, 4)) + c);

  return (
    <ScrollView contentContainerStyle={s.scroll} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
      {step === 'email' && <AuthHero title="Reset password" subtitle="We’ll email you a 6-digit code to set a new one." step="Step 1 of 2" onBack={() => onDone(email)} />}
      {step === 'code' && <AuthHero title="Check your inbox" subtitle={`Code sent to ${masked}`} step="Step 2 of 2" onBack={() => setStep('email')} backLabel="Change email" />}
      {step === 'done' && <AuthHero title="Password updated" subtitle="Sign in with your new password." />}

      <View style={s.body}>
        <FloatCard style={s.card}>
          {step === 'email' && (
            <>
              <View style={s.row}>
                <IconTile icon={KeyRound} tone="primary" size={44} />
                <View style={s.flex}>
                  <Text style={s.cardTitle}>Forgot your password?</Text>
                  <Text style={s.muted}>Happens to everyone.</Text>
                </View>
              </View>
              <Field label="Work email" icon={Mail} value={email} onChangeText={setEmail}
                placeholder="name@ces-pl.com" keyboardType="email-address" />
              <Text style={s.hint}>Use the email HR registered for you.</Text>
              {!!error && <Text style={s.error}>{error}</Text>}
              <MiraButton label="Send code" onPress={sendCode} loading={busy} style={s.fullBtn} />
            </>
          )}

          {step === 'code' && (
            <>
              <Field label="6-digit code" value={otp} onChangeText={(t: string) => setOtp(t.replace(/\D/g, '').slice(0, 6))}
                placeholder="••••••" keyboardType="number-pad" big />
              <Field label="New password" value={pw} onChangeText={setPw} placeholder="At least 8 characters"
                secure={!showPw} right={
                  <TouchableOpacity onPress={() => setShowPw(v => !v)} hitSlop={8}>
                    {showPw ? <Eye size={20} color={colors.primary} /> : <EyeOff size={20} color={colors.textFaint} />}
                  </TouchableOpacity>
                } />
              {!!error && <Text style={s.error}>{error}</Text>}
              <MiraButton label="Set new password" onPress={reset} loading={busy} style={s.fullBtn} />
              <TouchableOpacity onPress={sendCode} disabled={busy}>
                <Text style={s.link}>Didn’t get it? Check spam or resend code</Text>
              </TouchableOpacity>
            </>
          )}

          {step === 'done' && (
            <View style={s.center}>
              <View style={s.halo}><CheckCircle2 size={44} color="#16A34A" /></View>
              <Text style={s.cardTitle}>All set</Text>
              <Text style={[s.muted, s.centerText]}>Your password has been changed.</Text>
              <MiraButton label="Back to sign in" onPress={() => onDone(email)} style={s.fullBtn} />
            </View>
          )}
        </FloatCard>

        {step !== 'done' && (
          <Note icon={Info} tone="primary" title="Can’t access your email?"
            text="Ask IT or HR to reset your password from the admin panel." />
        )}
        <Text style={s.footer}>CES-PL  ·  Secured by MIRA</Text>
      </View>
    </ScrollView>
  );
}

export function Field({ label, icon: Icon, value, onChangeText, placeholder, keyboardType, secure, right, big }: any) {
  const [focus, setFocus] = useState(false);
  return (
    <View>
      <Text style={s.label}>{label}</Text>
      <View style={[s.input, focus && s.inputFocus]}>
        {!!Icon && <Icon size={20} color={colors.textFaint} />}
        <TextInput
          style={[s.inputText, big && s.bigText]} value={value} onChangeText={onChangeText}
          placeholder={placeholder} placeholderTextColor={colors.textFaint}
          keyboardType={keyboardType} secureTextEntry={secure} autoCapitalize="none"
          onFocus={() => setFocus(true)} onBlur={() => setFocus(false)}
        />
        {right}
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  flex: { flex: 1 },
  scroll: { flexGrow: 1, backgroundColor: colors.bg, paddingBottom: 32 },
  body: { marginTop: -AUTH_OVERLAP, paddingHorizontal: 20, gap: 16 },
  card: { gap: 16 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  cardTitle: { fontSize: 16, fontWeight: '700', color: colors.text },
  muted: { fontSize: 12, color: colors.textMuted, marginTop: 2 },
  hint: { fontSize: 12, color: colors.textMuted, marginTop: -8 },
  error: { fontSize: 13, color: '#DC2626', lineHeight: 18 },
  link: { fontSize: 13, color: colors.primary, fontWeight: '600', textAlign: 'center' },
  fullBtn: { flex: 0 },
  label: { fontSize: 13, fontWeight: '600', color: colors.textBody, marginBottom: 8 },
  input: {
    flexDirection: 'row', alignItems: 'center', gap: 10, height: 52, paddingHorizontal: 14,
    borderRadius: 12, borderWidth: 1.5, borderColor: colors.border, backgroundColor: colors.bg,
  },
  inputFocus: { borderColor: colors.primary, backgroundColor: '#FFFFFF' },
  inputText: { flex: 1, fontSize: 15, color: colors.text, paddingVertical: 0 },
  bigText: { fontSize: 20, fontWeight: '700', letterSpacing: 8 },
  center: { alignItems: 'center', gap: 8 },
  centerText: { textAlign: 'center', marginBottom: 8 },
  halo: { width: 88, height: 88, borderRadius: 44, backgroundColor: '#DCFCE7', alignItems: 'center', justifyContent: 'center', marginBottom: 4 },
  footer: { fontSize: 12, color: colors.textFaint, textAlign: 'center', marginTop: 8 },
});
