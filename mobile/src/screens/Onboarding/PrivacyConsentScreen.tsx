import React, { useCallback, useEffect, useState } from 'react';
import {
  View, Text, StyleSheet, ScrollView, TouchableOpacity, ActivityIndicator, Modal, StatusBar,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ShieldCheck, Database, Target, Lock, UserCheck, Check, X, AlertTriangle } from 'lucide-react-native';
import { apiClient } from '../../api/apiClient';
import GradientBg from '../../components/GradientBg';
import { IconTile, MiraButton } from '../../components/MiraUI';
import { colors } from '../../theme/ds';

/**
 * DPDP privacy notice, same rules as the web pop-up (privacy-consent.ts):
 * shown once per notice version, before the app can be used.
 * Accept → saved on the server (version, language, IP, device).
 * Decline → saved, HR and Super Admin are notified, the app stays blocked.
 * Server: GET /privacy/status, GET /privacy/notice, POST /privacy/consent.
 */
type Status = { version: string; accepted: boolean; declined: boolean };
type Notice = { version: string; en: string; hi: string };

/** Wraps the signed-in app. Never blocks when the check itself fails (offline). */
export function PrivacyGate({ children, onLogout, previewFor }: { children: React.ReactNode; onLogout: () => void; previewFor?: string }) {
  const [status, setStatus] = useState<Status | null | 'error'>(null);
  const [closed, setClosed] = useState(false);

  useEffect(() => {
    apiClient.get('/privacy/status')
      .then(r => setStatus(r.data))
      .catch(() => setStatus('error'));
  }, []);

  if (status === null) return <View style={s.blank}><ActivityIndicator color={colors.primary} /></View>;
  if (status === 'error' || status.accepted || closed) return <>{children}</>;
  return (
    <PrivacyConsentScreen
      previewFor={previewFor}
      onClosePreview={() => setClosed(true)}
      initiallyDeclined={status.declined}
      onAccepted={() => setStatus({ ...status, accepted: true })}
      onLogout={onLogout}
    />
  );
}

const TEXT = {
  en: {
    title: 'Your data, your say',
    sub: 'Read how MIRA uses your information. Takes about 2 minutes.',
    rows: [
      ['What we collect', 'Personal details, ID and bank numbers, clock-in location and documents you upload.'],
      ['Why we use it', 'Employment, payroll, attendance, legal compliance and your safety on field visits.'],
      ['How we protect it', 'ID and bank numbers are encrypted. Documents open only through secure links; every view is recorded.'],
      ['Your rights', 'See your data, ask for corrections or erasure, or withdraw consent through HR.'],
    ],
    full: 'Read full privacy notice',
    agree: 'I have read the privacy notice and agree to CES Tech processing my personal data as described.',
    accept: 'Accept and continue',
    decline: 'Decline',
    declined: 'You declined. HR has been notified and will contact you. To use MIRA, you need to accept this notice.',
    logout: 'Log out',
    close: 'Close',
  },
  hi: {
    title: 'आपका डेटा, आपकी मर्ज़ी',
    sub: 'जानिए MIRA आपकी जानकारी का उपयोग कैसे करता है। लगभग 2 मिनट।',
    rows: [
      ['हम क्या लेते हैं', 'व्यक्तिगत विवरण, पहचान व बैंक नंबर, क्लॉक-इन लोकेशन और आपके अपलोड किए दस्तावेज़।'],
      ['क्यों', 'नौकरी, वेतन, उपस्थिति, क़ानूनी ज़रूरतें और फ़ील्ड विज़िट पर आपकी सुरक्षा।'],
      ['सुरक्षा कैसे', 'पहचान और बैंक नंबर एन्क्रिप्टेड हैं। दस्तावेज़ केवल सुरक्षित लिंक से खुलते हैं; हर बार देखने का रिकॉर्ड रहता है।'],
      ['आपके अधिकार', 'अपना डेटा देखें, सुधार या हटाने के लिए कहें, या HR के माध्यम से सहमति वापस लें।'],
    ],
    full: 'पूरी गोपनीयता सूचना पढ़ें',
    agree: 'मैंने गोपनीयता सूचना पढ़ ली है और बताए अनुसार CES Tech को अपने व्यक्तिगत डेटा के उपयोग की सहमति देता/देती हूँ।',
    accept: 'स्वीकार करें और आगे बढ़ें',
    decline: 'अस्वीकार करें',
    declined: 'आपने सहमति नहीं दी। HR को सूचित कर दिया गया है और वे आपसे संपर्क करेंगे। MIRA का उपयोग करने के लिए सहमति देनी होगी।',
    logout: 'लॉग आउट',
    close: 'बंद करें',
  },
};
const ROW_STYLE = [
  { icon: Database, tone: 'primary' as const },
  { icon: Target, tone: 'violet' as const },
  { icon: Lock, tone: 'success' as const },
  { icon: UserCheck, tone: 'warning' as const },
];

export default function PrivacyConsentScreen({ initiallyDeclined, onAccepted, onLogout, previewFor, onClosePreview }: {
  initiallyDeclined?: boolean; onAccepted: () => void; onLogout: () => void;
  /** Super Admin "log in as": show what this person sees, but never answer for them. */
  previewFor?: string; onClosePreview?: () => void;
}) {
  const insets = useSafeAreaInsets();
  const [lang, setLang] = useState<'en' | 'hi'>('en');
  const [notice, setNotice] = useState<Notice | null>(null);
  const [agree, setAgree] = useState(false);
  const [busy, setBusy] = useState<'ACCEPTED' | 'DECLINED' | null>(null);
  const [declined, setDeclined] = useState(!!initiallyDeclined);
  const [showFull, setShowFull] = useState(false);
  const [error, setError] = useState('');
  const t = TEXT[lang];

  useEffect(() => {
    apiClient.get('/privacy/notice').then(r => setNotice(r.data)).catch(() => {});
  }, []);

  const answer = useCallback(async (decision: 'ACCEPTED' | 'DECLINED') => {
    setBusy(decision); setError('');
    try {
      const r = await apiClient.post('/privacy/consent', { decision, language: lang });
      if (r.data?.accepted) onAccepted();
      else { setDeclined(true); setAgree(false); }
    } catch (e: any) {
      setError(e?.response?.data?.message || 'Could not save your answer. Check your connection and try again.');
    } finally { setBusy(null); }
  }, [lang, onAccepted]);

  return (
    <View style={s.page}>
      <StatusBar barStyle="light-content" />
      <ScrollView contentContainerStyle={{ paddingBottom: 24 + insets.bottom }} showsVerticalScrollIndicator={false}>
        <View style={[s.hero, { paddingTop: insets.top + 20 }]}>
          <GradientBg />
          <View style={s.heroTop}>
            <View style={s.pill}>
              <ShieldCheck size={12} color="#FFFFFF" />
              <Text style={s.pillText}>DPDP Act 2023 · v{notice?.version ?? '…'}</Text>
            </View>
            <View style={s.langSwitch}>
              {(['en', 'hi'] as const).map(l => (
                <TouchableOpacity key={l} onPress={() => setLang(l)} style={[s.langBtn, lang === l && s.langOn]}>
                  <Text style={[s.langText, lang === l && s.langTextOn]}>{l === 'en' ? 'English' : 'हिंदी'}</Text>
                </TouchableOpacity>
              ))}
            </View>
          </View>
          {!!previewFor && (
            <View style={s.previewBar}>
              <Text style={s.previewText}>Preview — only {previewFor} can accept this. {initiallyDeclined ? 'They declined it.' : 'They have not accepted yet.'}</Text>
            </View>
          )}
          <Text style={s.title}>{t.title}</Text>
          <Text style={s.sub}>{t.sub}</Text>
        </View>

        <View style={s.body}>
          <View style={s.card}>
            {t.rows.map(([title, text], i) => {
              const R = ROW_STYLE[i];
              return (
                <View key={title} style={[s.row, i < t.rows.length - 1 && s.rowDivider]}>
                  <IconTile icon={R.icon} tone={R.tone} size={36} />
                  <View style={s.flex}>
                    <Text style={s.rowTitle}>{title}</Text>
                    <Text style={s.rowText}>{text}</Text>
                  </View>
                </View>
              );
            })}
          </View>

          <TouchableOpacity onPress={() => setShowFull(true)} disabled={!notice} hitSlop={8}>
            <Text style={s.link}>{t.full} ›</Text>
          </TouchableOpacity>

          {declined && (
            <View style={s.declined}>
              <AlertTriangle size={18} color="#B45309" />
              <Text style={s.declinedText}>{t.declined}</Text>
            </View>
          )}

          {previewFor ? (
            <MiraButton label="Close preview" onPress={() => onClosePreview?.()} style={s.noFlex} />
          ) : (<>
          <TouchableOpacity style={[s.consent, agree && s.consentOn]} onPress={() => setAgree(v => !v)} activeOpacity={0.8}>
            <View style={[s.box, agree && s.boxOn]}>{agree && <Check size={14} color="#FFFFFF" strokeWidth={3} />}</View>
            <Text style={s.consentText}>{t.agree}</Text>
          </TouchableOpacity>

          {!!error && <Text style={s.error}>{error}</Text>}

          <MiraButton
            label={t.accept} onPress={() => answer('ACCEPTED')}
            disabled={!agree || !!busy} loading={busy === 'ACCEPTED'} style={s.noFlex}
          />
          <View style={s.bottomRow}>
            {!declined && (
              <TouchableOpacity onPress={() => answer('DECLINED')} disabled={!!busy} hitSlop={8}>
                {busy === 'DECLINED'
                  ? <ActivityIndicator color={colors.textMuted} />
                  : <Text style={s.decline}>{t.decline}</Text>}
              </TouchableOpacity>
            )}
            <TouchableOpacity onPress={onLogout} hitSlop={8}>
              <Text style={s.decline}>{t.logout}</Text>
            </TouchableOpacity>
          </View>
          </>)}
        </View>
      </ScrollView>

      <Modal visible={showFull} animationType="slide" onRequestClose={() => setShowFull(false)}>
        <View style={[s.full, { paddingTop: insets.top + 12 }]}>
          <View style={s.fullHead}>
            <Text style={s.fullTitle}>v{notice?.version}</Text>
            <TouchableOpacity onPress={() => setShowFull(false)} hitSlop={10} style={s.closeBtn}>
              <X size={20} color={colors.textBody} />
            </TouchableOpacity>
          </View>
          <ScrollView contentContainerStyle={{ padding: 20, paddingBottom: 40 + insets.bottom }}>
            {notice && <NoticeText text={notice[lang]} />}
          </ScrollView>
        </View>
      </Modal>
    </View>
  );
}

/** The notice is light markdown: **bold** lines as headings, "- " bullets, plain paragraphs. */
function NoticeText({ text }: { text: string }) {
  return (
    <View style={{ gap: 6 }}>
      {text.split('\n').map((line, i) => {
        const l = line.trim();
        if (!l) return <View key={i} style={{ height: 6 }} />;
        const heading = /^\*\*(.+)\*\*$/.exec(l);
        if (heading) return <Text key={i} style={s.mdHeading}>{heading[1]}</Text>;
        const bullet = l.startsWith('- ');
        const body = (bullet ? l.slice(2) : l).replace(/\*\*/g, '');
        return bullet
          ? <View key={i} style={s.mdBullet}><Text style={s.mdText}>•</Text><Text style={[s.mdText, s.flex]}>{body}</Text></View>
          : <Text key={i} style={s.mdText}>{body}</Text>;
      })}
    </View>
  );
}

const s = StyleSheet.create({
  previewBar: { backgroundColor: '#FEF3C7', borderRadius: 10, padding: 10, marginTop: 14 },
  previewText: { color: '#92400E', fontSize: 12.5, fontWeight: '700' },
  flex: { flex: 1 },
  noFlex: { flex: 0 },
  blank: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.bg },
  page: { flex: 1, backgroundColor: colors.bg },
  hero: {
    paddingHorizontal: 24, paddingBottom: 48 + 32, borderBottomLeftRadius: 28, borderBottomRightRadius: 28,
    overflow: 'hidden', backgroundColor: colors.heroVia,
  },
  heroTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 24 },
  pill: {
    flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: 'rgba(255,255,255,0.16)',
    borderRadius: 999, paddingHorizontal: 12, paddingVertical: 6,
  },
  pillText: { color: '#FFFFFF', fontSize: 11, fontWeight: '700' },
  langSwitch: { flexDirection: 'row', backgroundColor: 'rgba(255,255,255,0.16)', borderRadius: 999, padding: 3 },
  langBtn: { paddingHorizontal: 12, paddingVertical: 5, borderRadius: 999 },
  langOn: { backgroundColor: '#FFFFFF' },
  langText: { color: '#FFFFFF', fontSize: 12, fontWeight: '600' },
  langTextOn: { color: colors.primary },
  title: { color: '#FFFFFF', fontSize: 27, fontWeight: '800', letterSpacing: -0.3 },
  sub: { color: '#DBEAFE', fontSize: 15, marginTop: 6, lineHeight: 21 },
  body: { marginTop: -48, paddingHorizontal: 20, gap: 14 },
  card: {
    backgroundColor: '#FFFFFF', borderRadius: 20, paddingHorizontal: 16, paddingVertical: 4,
    borderWidth: 1, borderColor: colors.border,
    shadowColor: colors.shadow, shadowOffset: { width: 0, height: 12 }, shadowOpacity: 0.08, shadowRadius: 24, elevation: 6,
  },
  row: { flexDirection: 'row', gap: 12, paddingVertical: 14 },
  rowDivider: { borderBottomWidth: 1, borderBottomColor: colors.borderSoft },
  rowTitle: { fontSize: 14, fontWeight: '600', color: colors.text },
  rowText: { fontSize: 12.5, lineHeight: 18, color: colors.textMuted, marginTop: 2 },
  link: { fontSize: 14, fontWeight: '600', color: colors.primary, textAlign: 'center' },
  declined: { flexDirection: 'row', gap: 10, padding: 14, borderRadius: 14, backgroundColor: '#FFFBEB', borderWidth: 1, borderColor: '#FDE68A' },
  declinedText: { flex: 1, fontSize: 13, lineHeight: 19, color: '#92400E' },
  consent: {
    flexDirection: 'row', gap: 12, padding: 14, borderRadius: 16, backgroundColor: '#FFFFFF',
    borderWidth: 1, borderColor: colors.border,
  },
  consentOn: { backgroundColor: '#F0F7FF', borderColor: '#BFDBFE' },
  box: {
    width: 22, height: 22, borderRadius: 6, borderWidth: 2, borderColor: '#CBD5E1',
    alignItems: 'center', justifyContent: 'center', marginTop: 1,
  },
  boxOn: { backgroundColor: colors.primary, borderColor: colors.primary },
  consentText: { flex: 1, fontSize: 14, lineHeight: 20, color: '#1E3A8A', fontWeight: '500' },
  error: { fontSize: 13, color: '#DC2626', textAlign: 'center' },
  bottomRow: { flexDirection: 'row', justifyContent: 'center', gap: 28, marginTop: 4 },
  decline: { fontSize: 14, fontWeight: '600', color: colors.textMuted },
  full: { flex: 1, backgroundColor: '#FFFFFF' },
  fullHead: {
    flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: 20, paddingBottom: 12,
    borderBottomWidth: 1, borderBottomColor: colors.borderSoft,
  },
  fullTitle: { fontSize: 13, fontWeight: '700', color: colors.textMuted },
  closeBtn: { padding: 6, borderRadius: 999, backgroundColor: colors.borderSoft },
  mdHeading: { fontSize: 16, fontWeight: '700', color: colors.text, marginTop: 8 },
  mdText: { fontSize: 14, lineHeight: 21, color: colors.textBody },
  mdBullet: { flexDirection: 'row', gap: 8, paddingLeft: 4 },
});

/** The full notice on its own (My data → "Read notice"), English / Hindi. */
export function PrivacyNoticeModal({ onClose }: { onClose: () => void }) {
  const insets = useSafeAreaInsets();
  const [lang, setLang] = useState<'en' | 'hi'>('en');
  const [notice, setNotice] = useState<Notice | null>(null);
  useEffect(() => { apiClient.get('/privacy/notice').then(r => setNotice(r.data)).catch(() => {}); }, []);
  return (
    <Modal visible animationType="slide" onRequestClose={onClose}>
      <View style={[s.full, { paddingTop: insets.top + 12 }]}>
        <View style={s.fullHead}>
          <Text style={s.fullTitle}>Privacy notice v{notice?.version}</Text>
          <TouchableOpacity onPress={() => setLang(lang === 'en' ? 'hi' : 'en')} hitSlop={10} style={{ marginRight: 14 }}>
            <Text style={{ color: colors.primary, fontWeight: '700' }}>{lang === 'en' ? 'हिंदी' : 'English'}</Text>
          </TouchableOpacity>
          <TouchableOpacity onPress={onClose} hitSlop={10} style={s.closeBtn}>
            <X size={20} color={colors.textBody} />
          </TouchableOpacity>
        </View>
        <ScrollView contentContainerStyle={{ padding: 20, paddingBottom: 40 + insets.bottom }}>
          {notice ? <NoticeText text={notice[lang]} /> : <ActivityIndicator color={colors.primary} />}
        </ScrollView>
      </View>
    </Modal>
  );
}
