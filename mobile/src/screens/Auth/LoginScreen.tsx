import React, { useCallback, useEffect, useState } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  ActivityIndicator,
  StyleSheet,
  Image,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StatusBar,
  Modal,
} from 'react-native';
import { useAuthStore } from '../../store/authStore';
import { apiClient } from '../../api/apiClient';
import { theme } from '../../theme/theme';
import TwoFactorPanel from './TwoFactorPanel';
import ForgotPasswordPanel from './ForgotPasswordPanel';
import AuthHero, { AUTH_OVERLAP } from './AuthHero';
import { challengeStorage } from '../../api/challengeStorage';
import { Mail, Lock, Eye, EyeOff, AlertCircle, X, MailCheck, Info } from 'lucide-react-native';

export default function LoginScreen() {
  const { login, refreshUserProfile } = useAuthStore();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [emailFocused, setEmailFocused] = useState(false);
  const [passwordFocused, setPasswordFocused] = useState(false);
  const [errorVisible, setErrorVisible] = useState(false);
  const [errorTitle, setErrorTitle] = useState('');
  const [errorMessage, setErrorMessage] = useState('');
  // An unverified account is the one login failure the user can fix from here,
  // so the modal turns into a resend-verification prompt instead of a dead end.
  const [needsVerification, setNeedsVerification] = useState(false);
  const [resending, setResending] = useState(false);

  /**
   * Non-null while the user owes a second factor.
   *
   * This IS persisted, and has to be: reading the code means leaving the app
   * for the authenticator, and Android is free to tear the activity down while
   * it is in the background — which dropped the user back to a blank login form
   * with their password already cleared.
   *
   * Persisting it is safe. The challenge token is signed with a separate secret
   * (JWT_SECRET + '_2fa') and carries `typ: '2fa'`, both of which AuthGuard
   * rejects, so on disk it is worth exactly what it is worth in memory: proof
   * that a password was checked, still useless without the code. It lives at
   * its own key, never the session's, and is cleared the moment it is spent,
   * cancelled, or past its ten minutes.
   */
  const [challenge, setChallenge] = useState<{ token: string; mode: 'VERIFY' | 'ENROL' } | null>(null);
  /** Blocks the first paint so a restorable challenge does not flash the login form. */
  const [restoringChallenge, setRestoringChallenge] = useState(true);
  const [resendSent, setResendSent] = useState(false);
  const [forgotOpen, setForgotOpen] = useState(false);

  const clearChallenge = useCallback(async () => {
    setChallenge(null);
    await challengeStorage.clear();
  }, []);

  const beginChallenge = useCallback(async (next: { token: string; mode: 'VERIFY' | 'ENROL' }) => {
    setChallenge(next);
    await challengeStorage.save(next);
  }, []);

  useEffect(() => {
    let cancelled = false;
    challengeStorage.restore().then((saved) => {
      if (cancelled) return;
      if (saved) setChallenge(saved);
      setRestoringChallenge(false);
    });
    return () => { cancelled = true; };
  }, []);

  const showError = (title: string, message: string, canVerify = false) => {
    setErrorTitle(title);
    setErrorMessage(message);
    setNeedsVerification(canVerify);
    setResendSent(false);
    setErrorVisible(true);
  };

  const closeModal = () => {
    setErrorVisible(false);
    setNeedsVerification(false);
    setResendSent(false);
  };

  const handleResendVerification = async () => {
    setResending(true);
    try {
      await apiClient.post('/auth/resend-verification', { email: email.trim() });
      setResendSent(true);
    } catch (err: any) {
      const msg = err?.response?.data?.message;
      // "Email is already verified" comes back as a 401 but is good news — the
      // user can just log in, so present it as resolved rather than a failure.
      if (typeof msg === 'string' && /already verified/i.test(msg)) {
        setErrorTitle('Already Verified');
        setErrorMessage('Your email is already verified. Please try logging in again.');
        setNeedsVerification(false);
      } else {
        setErrorTitle('Could Not Send');
        setErrorMessage(msg || 'We could not send the verification email. Please try again shortly.');
      }
    } finally {
      setResending(false);
    }
  };

  /**
   * Turns a real token pair into a signed-in session. Shared by the plain
   * password path and the post-two-factor path so the two cannot drift.
   */
  const completeSignIn = async (data: { access_token: string; refresh_token: string }) => {
    const { access_token, refresh_token } = data;

    // Simple base64 decode for JWT
    const decodeBase64 = (str: string) => {
      const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/=';
      let output = '';
      str = String(str).replace(/=+$/, '');
      for (
        let bc = 0, bs, buffer, idx = 0;
        (buffer = str.charAt(idx++));
        ~buffer && ((bs = bc % 4 ? bs! * 64 + buffer : buffer), bc++ % 4) ? (output += String.fromCharCode(255 & (bs >> ((-2 * bc) & 6)))) : 0
      ) {
        buffer = chars.indexOf(buffer);
      }
      return output;
    };

    const tokenParts = access_token.split('.');
    const payload = JSON.parse(decodeBase64(tokenParts[1]));

    const user = {
      id: payload.sub,
      email: payload.email,
      role: payload.role,
      companyId: payload.companyId,
      employeeId: payload.employeeId,
    };

    // The refresh token is what keeps the session alive past the access
    // token's one-hour life; it was previously read and thrown away.
    await login(user, access_token, refresh_token);
    refreshUserProfile().catch(() => {});
  };

  const handleLogin = async () => {
    if (!email.trim() || !password.trim()) {
      showError('Required Fields', 'Please enter both email address and password.');
      return;
    }

    setLoading(true);
    try {
      const response = await apiClient.post('/auth/login', {
        email: email.trim(),
        password: password.trim(),
      });

      // Two-factor challenge. This MUST come before completeSignIn: a challenge
      // response carries no access_token, and decoding one would throw into the
      // generic catch and leave the user at a dead end.
      //
      // The token is persisted (see challengeStorage) but never touches the
      // auth store, so the app cannot mistake a half-finished challenge for a
      // session.
      if (response.data?.twoFactorRequired && response.data?.challengeToken) {
        setLoading(false);
        await beginChallenge({
          token: response.data.challengeToken,
          mode: response.data.mode === 'ENROL' ? 'ENROL' : 'VERIFY',
        });
        return;
      }

      await completeSignIn(response.data);
    } catch (error: any) {
      console.error('Login RAW error:', error?.message, 'Code:', error?.code, 'BaseURL:', error?.config?.baseURL);
      const status = error?.response?.status;
      // 11 Dec 2026: frozen account — the same designed pop-up as the website.
      if (error?.response?.data?.code === 'ACCOUNT_FROZEN') {
        const { useFrozenStore } = require('../../components/FrozenGate');
        useFrozenStore.getState().set(error.response.data.message || 'Your account is frozen.', error.response.data.until || null, true);
        return;
      }
      const serverMsg = error?.response?.data?.message;
      let message = '';
      if (serverMsg) {
        message = serverMsg;
      } else if (status === 401) {
        message = 'Invalid email or password. Please try again.';
      } else if (status === 404) {
        message = 'Login endpoint not found. Please contact support.';
      } else if (!error?.response) {
        message = `Network error: ${error?.message || 'Unknown'}\nCode: ${error?.code || 'N/A'}`;
      } else {
        message = `Server error (${status}). Please try again later.`;
      }
      const unverified = typeof serverMsg === 'string' && /verify your email/i.test(serverMsg);
      showError('Login Failed', message, unverified);
    } finally {
      setLoading(false);
    }
  };

  return (
    <KeyboardAvoidingView
      style={styles.keyboardContainer}
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
    >
      <StatusBar barStyle="light-content" />

      {/* The second factor replaces the credential form rather than stacking on
          top of it, so there is no way to resubmit a password mid-challenge. */}
      {restoringChallenge ? (
        // One tick, not a spinner the user perceives — but without it a
        // restorable challenge flashes the login form first.
        <View style={styles.restoreGate} />
      ) : challenge ? (
        <TwoFactorPanel
          challengeToken={challenge.token}
          mode={challenge.mode}
          onAuthenticated={async (tokens) => {
            await clearChallenge();
            await completeSignIn(tokens);
          }}
          onCancel={async () => {
            await clearChallenge();
            setPassword('');
          }}
          onExpired={clearChallenge}
        />
      ) : (
      forgotOpen ? (
        <ForgotPasswordPanel
          initialEmail={email}
          onDone={(e) => { if (e) setEmail(e); setForgotOpen(false); }}
        />
      ) : (
      <ScrollView
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
      >
        <AuthHero title="Welcome to MIRA" subtitle="Sign in with your work email" />

        <View style={styles.container}>
          {/* Form Card */}
          <View style={styles.card}>
            {/* Email Field */}
            <View style={styles.inputGroup}>
              <Text style={styles.label}>Work email</Text>
              <View style={[styles.inputWrapper, emailFocused && styles.inputWrapperFocused]}>
                <Mail size={20} color="#94A3B8" style={styles.inputIcon} />
                <TextInput
                  style={styles.input}
                  placeholder="name@ces-pl.com"
                  placeholderTextColor="#94A3B8"
                  value={email}
                  onChangeText={setEmail}
                  onFocus={() => setEmailFocused(true)}
                  onBlur={() => setEmailFocused(false)}
                  autoCapitalize="none"
                  keyboardType="email-address"
                />
              </View>
            </View>

            {/* Password Field */}
            <View style={[styles.inputGroup, { marginTop: 16 }]}>
              <Text style={styles.label}>Password</Text>
              <View style={[styles.inputWrapper, passwordFocused && styles.inputWrapperFocused]}>
                <Lock size={20} color="#94A3B8" style={styles.inputIcon} />
                <TextInput
                  style={styles.input}
                  placeholder="••••••••"
                  placeholderTextColor="#94A3B8"
                  value={password}
                  onChangeText={setPassword}
                  onFocus={() => setPasswordFocused(true)}
                  onBlur={() => setPasswordFocused(false)}
                  secureTextEntry={!showPassword}
                />
                <TouchableOpacity
                  onPress={() => setShowPassword(!showPassword)}
                  style={styles.eyeButton}
                  activeOpacity={0.7}
                >
                  {showPassword ? (
                    <Eye size={20} color={theme.colors.primary} />
                  ) : (
                    <EyeOff size={20} color="#94A3B8" />
                  )}
                </TouchableOpacity>
              </View>
            </View>

            {/* Forgot Password Link */}
            <View style={styles.forgotPasswordContainer}>
              <TouchableOpacity activeOpacity={0.7} onPress={() => setForgotOpen(true)} hitSlop={8}>
                <Text style={styles.linkText}>Forgot password?</Text>
              </TouchableOpacity>
            </View>

            {/* Main Action Button */}
            <TouchableOpacity
              style={[styles.button, loading && styles.buttonDisabled]}
              onPress={handleLogin}
              disabled={loading}
              activeOpacity={0.85}
            >
              {loading ? (
                <ActivityIndicator color="#FFFFFF" size="small" />
              ) : (
                <Text style={styles.buttonText}>Sign in</Text>
              )}
            </TouchableOpacity>
          </View>

          {/* First login hint */}
          <View style={styles.firstLogin}>
            <Info size={18} color={theme.colors.primary} />
            <Text style={styles.firstLoginText}>
              <Text style={styles.firstLoginStrong}>First login? </Text>
              You will be asked to complete onboarding before using the app.
            </Text>
          </View>

          {/* Footer Terms */}
          <View style={styles.footer}>
            <Text style={styles.footerText}>
              By signing in, I accept the MIRA{' '}
              <Text style={styles.footerLink}>Terms of Service</Text> and{' '}
              <Text style={styles.footerLink}>Privacy Notice</Text>
            </Text>
          </View>
        </View>
      </ScrollView>
      )
      )}

      {/* Custom Error Modal */}
      <Modal
        transparent
        visible={errorVisible}
        animationType="fade"
        onRequestClose={closeModal}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.modalCard}>
            {/* Close button */}
            <TouchableOpacity
              style={styles.modalCloseBtn}
              onPress={closeModal}
              activeOpacity={0.7}
            >
              <X size={20} color="#94A3B8" />
            </TouchableOpacity>

            {/* Icon — swaps to a success mark once the email is on its way */}
            <View style={[styles.modalIconContainer, resendSent && styles.modalIconSuccess]}>
              {resendSent
                ? <MailCheck size={32} color="#FFFFFF" />
                : <AlertCircle size={32} color="#FFFFFF" />}
            </View>

            <Text style={styles.modalTitle}>
              {resendSent ? 'Check Your Inbox' : errorTitle}
            </Text>

            <Text style={styles.modalMessage}>
              {resendSent
                ? `We sent a verification link to ${email.trim()}. Open it, then come back and sign in.`
                : errorMessage}
            </Text>

            {needsVerification && !resendSent ? (
              <>
                <TouchableOpacity
                  style={[styles.modalButton, resending && styles.modalButtonDisabled]}
                  onPress={handleResendVerification}
                  activeOpacity={0.85}
                  disabled={resending}
                >
                  {resending
                    ? <ActivityIndicator color="#FFFFFF" size="small" />
                    : <Text style={styles.modalButtonText}>Send Verification Email</Text>}
                </TouchableOpacity>
                <TouchableOpacity
                  style={styles.modalSecondaryBtn}
                  onPress={closeModal}
                  activeOpacity={0.7}
                >
                  <Text style={styles.modalSecondaryText}>Back to Sign In</Text>
                </TouchableOpacity>
              </>
            ) : (
              <TouchableOpacity
                style={styles.modalButton}
                onPress={closeModal}
                activeOpacity={0.85}
              >
                <Text style={styles.modalButtonText}>
                  {resendSent ? 'Got It' : 'Try Again'}
                </Text>
              </TouchableOpacity>
            )}
          </View>
        </View>
      </Modal>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  /** Occupies the frame for the single tick the challenge restore takes. */
  restoreGate: { flex: 1 },

  keyboardContainer: {
    flex: 1,
    backgroundColor: '#F8FAFC',
  },
  scrollContent: {
    flexGrow: 1,
    paddingBottom: 32,
  },
  container: {
    paddingHorizontal: 20,
    marginTop: -AUTH_OVERLAP,
  },
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 20,
    padding: 20,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    shadowColor: '#0F172A',
    shadowOffset: { width: 0, height: 12 },
    shadowOpacity: 0.08,
    shadowRadius: 24,
    elevation: 6,
  },
  inputGroup: {
    marginBottom: 2,
  },
  label: {
    fontSize: 13,
    fontWeight: '600',
    color: '#334155',
    marginBottom: 8,
  },
  inputWrapper: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#F8FAFC',
    borderColor: '#E2E8F0',
    borderWidth: 1.5,
    borderRadius: 12,
    paddingHorizontal: 14,
    height: 52,
  },
  inputWrapperFocused: {
    borderColor: theme.colors.primary,
    backgroundColor: '#FFFFFF',
  },
  inputIcon: {
    marginRight: 10,
  },
  input: {
    flex: 1,
    color: '#0F172A',
    fontSize: 15,
    paddingVertical: 0,
  },
  eyeButton: {
    padding: 6,
  },
  forgotPasswordContainer: {
    alignItems: 'flex-end',
    marginTop: 12,
    marginBottom: 20,
  },
  linkText: {
    color: theme.colors.primary,
    fontWeight: '600',
    fontSize: 13,
  },
  button: {
    backgroundColor: theme.colors.primary,
    width: '100%',
    height: 48,
    borderRadius: 14,
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
  },
  buttonDisabled: {
    opacity: 0.7,
  },
  buttonText: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '700',
  },
  footer: {
    marginTop: 24,
    paddingHorizontal: 16,
  },
  firstLogin: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 16,
    padding: 14,
    borderRadius: 14,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  firstLoginText: { flex: 1, fontSize: 13, lineHeight: 19, color: '#475569' },
  firstLoginStrong: { fontWeight: '700', color: '#0F172A' },
  footerText: {
    textAlign: 'center',
    color: '#94A3B8',
    fontSize: 12,
    lineHeight: 18,
  },
  footerLink: {
    color: theme.colors.primary,
    fontWeight: '500',
  },

  // ─── Custom Error Modal Styles ───
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.5)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
  },
  modalCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 20,
    padding: 28,
    width: '100%',
    maxWidth: 340,
    alignItems: 'center',
    shadowColor: '#0F172A',
    shadowOffset: { width: 0, height: 12 },
    shadowOpacity: 0.15,
    shadowRadius: 24,
    elevation: 10,
  },
  modalCloseBtn: {
    position: 'absolute',
    top: 14,
    right: 14,
    padding: 4,
  },
  modalIconContainer: {
    width: 64,
    height: 64,
    borderRadius: 32,
    backgroundColor: '#1373e5',
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: 18,
    shadowColor: '#1373e5',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.3,
    shadowRadius: 8,
    elevation: 4,
  },
  modalTitle: {
    fontSize: 20,
    fontWeight: '700',
    color: '#0F172A',
    marginBottom: 8,
    textAlign: 'center',
  },
  modalMessage: {
    fontSize: 14,
    color: '#64748B',
    textAlign: 'center',
    lineHeight: 21,
    marginBottom: 24,
    paddingHorizontal: 8,
  },
  modalIconSuccess: {
    backgroundColor: '#16A34A',
    shadowColor: '#16A34A',
  },
  modalButtonDisabled: {
    opacity: 0.7,
  },
  modalSecondaryBtn: {
    width: '100%',
    height: 42,
    justifyContent: 'center',
    alignItems: 'center',
    marginTop: 4,
  },
  modalSecondaryText: {
    color: '#64748B',
    fontSize: 14,
    fontWeight: '600',
  },
  modalButton: {
    backgroundColor: theme.colors.primary,
    width: '100%',
    height: 46,
    borderRadius: 23,
    justifyContent: 'center',
    alignItems: 'center',
    shadowColor: theme.colors.primary,
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.3,
    shadowRadius: 8,
    elevation: 4,
  },
  modalButtonText: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '700',
    letterSpacing: 0.3,
  },
});
