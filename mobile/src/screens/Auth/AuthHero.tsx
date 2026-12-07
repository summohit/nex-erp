import React from 'react';
import { View, Text, Image, StyleSheet, TouchableOpacity } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ChevronLeft } from 'lucide-react-native';
import GradientBg from '../../components/GradientBg';
import { colors } from '../../theme/ds';

/** Overlap between the blue hero and the white card below it. */
export const AUTH_OVERLAP = 64;

/**
 * Blue top area shared by the sign-in screens (Figma "Sign-in & privacy"):
 * logo on a white pill, optional step pill, optional back link, title, subtitle.
 */
export default function AuthHero({ title, subtitle, step, onBack, backLabel = 'Back to sign in' }: {
  title: string;
  subtitle?: string;
  step?: string;
  onBack?: () => void;
  backLabel?: string;
}) {
  const insets = useSafeAreaInsets();
  return (
    <View style={[s.hero, { paddingTop: insets.top + 24 }]}>
      <GradientBg />
      <View style={s.top}>
        <View style={s.logoPill}>
          <Image source={require('../../assets/logo.png')} style={s.logo} resizeMode="contain" />
        </View>
        {!!step && <View style={s.step}><Text style={s.stepText}>{step}</Text></View>}
      </View>
      {!!onBack && (
        <TouchableOpacity onPress={onBack} style={s.back} hitSlop={10}>
          <ChevronLeft size={16} color="#BFDBFE" />
          <Text style={s.backText}>{backLabel}</Text>
        </TouchableOpacity>
      )}
      <Text style={s.title}>{title}</Text>
      {!!subtitle && <Text style={s.sub}>{subtitle}</Text>}
    </View>
  );
}

const s = StyleSheet.create({
  hero: {
    paddingHorizontal: 24, paddingBottom: AUTH_OVERLAP + 32,
    borderBottomLeftRadius: 28, borderBottomRightRadius: 28, overflow: 'hidden', backgroundColor: colors.heroVia,
  },
  top: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 28 },
  logoPill: { backgroundColor: '#FFFFFF', borderRadius: 12, paddingHorizontal: 12, paddingVertical: 8 },
  logo: { width: 104, height: 28 },
  step: { backgroundColor: 'rgba(255,255,255,0.16)', borderRadius: 999, paddingHorizontal: 12, paddingVertical: 6 },
  stepText: { color: '#FFFFFF', fontSize: 11, fontWeight: '700' },
  back: { flexDirection: 'row', alignItems: 'center', gap: 2, marginBottom: 10, alignSelf: 'flex-start' },
  backText: { color: '#BFDBFE', fontSize: 14, fontWeight: '600' },
  title: { color: '#FFFFFF', fontSize: 28, fontWeight: '800', letterSpacing: -0.3 },
  sub: { color: '#DBEAFE', fontSize: 15, marginTop: 6, lineHeight: 21 },
});
