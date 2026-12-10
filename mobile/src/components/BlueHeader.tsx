import React from 'react';
import { View, Text, TouchableOpacity, StyleSheet, Image } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useNavigation } from '@react-navigation/native';
import { Menu, Bell, ArrowLeft } from 'lucide-react-native';
import GradientBg from './GradientBg';
import { useAuthStore } from '../store/authStore';
import { useDashboardStore } from '../store/dashboardStore';

/** How far the first card should pull up over the header (marginTop: -HEADER_OVERLAP). */
export const HEADER_OVERLAP = 64;

/**
 * The Dashboard's blue header, shared by every redesigned page (7 Dec 2026):
 * title and subtitle, menu (or back), bell with unread dot, initials.
 * Put it first inside a ScrollView whose content has paddingHorizontal 16;
 * then wrap the content in <View style={{ marginTop: -HEADER_OVERLAP }}>.
 * `children` sit under the title inside the blue (tabs, a segmented switch).
 */
export default function BlueHeader({
  title,
  subtitle,
  onMenu,
  onBack,
  children,
  overlap = true,
  bleed = 16,
  crumb,
  longTitle,
  back,
}: {
  title: string;
  subtitle?: string;
  /** Opens the side menu. Shown when there is no onBack. */
  onMenu?: () => void;
  /** Shows a back arrow in place of the menu. */
  onBack?: () => void;
  children?: React.ReactNode;
  /** Leave room at the bottom for a card to overlap (default true). */
  overlap?: boolean;
  /** Horizontal padding of the parent, so the blue reaches the screen edges (0 when there is none). */
  bleed?: number;
  /** Breadcrumb above the title, e.g. 'Attendance' shows "Attendance › <title>". */
  crumb?: string;
  /** Show only the crumb (no title repeat) and let a long title wrap to two lines. */
  longTitle?: boolean;
  /** Show a back arrow that goes back (when there is somewhere to go). */
  back?: boolean;
}) {
  const insets = useSafeAreaInsets();
  const navigation = useNavigation<any>();
  const user = useAuthStore((s) => s.user);
  const profile = useDashboardStore((s) => s.profile);
  const unread = useDashboardStore((s) => s.unreadCount);
  const name = profile ? `${profile.firstName ?? ''} ${profile.lastName ?? ''}`.trim() : (user?.email?.split('@')[0] ?? '');
  if (back && !onBack && navigation.canGoBack()) onBack = () => navigation.goBack();
  const initials = (name.split(' ').map((w: string) => w[0]).join('').slice(0, 2) || 'ME').toUpperCase();

  return (
    <View style={[s.header, { marginHorizontal: -bleed, paddingTop: insets.top + 16, paddingBottom: overlap ? (children ? 72 : 88) : 16 }]}>
      <GradientBg />
      <View style={s.row}>
        {!!onBack && (
          <TouchableOpacity style={s.iconBtn} onPress={onBack} activeOpacity={0.8} accessibilityLabel="Back">
            <ArrowLeft size={19} color="#FFFFFF" />
          </TouchableOpacity>
        )}
        <View style={s.flex}>
          {!!crumb && <Text style={s.crumb} numberOfLines={1}>{crumb}{longTitle ? '' : <>  ›  <Text style={s.crumbHere}>{title}</Text></>}</Text>}
          {longTitle
            ? <Text style={[s.title, { fontSize: 16, fontWeight: '700', lineHeight: 22 }]} numberOfLines={2}>{title}</Text>
            : <Text style={s.title} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7}>{title}</Text>}
          {!!subtitle && <Text style={s.sub} numberOfLines={1}>{subtitle}</Text>}
        </View>
        {!onBack && !!onMenu && (
          <TouchableOpacity style={s.iconBtn} onPress={onMenu} activeOpacity={0.8} accessibilityLabel="Open menu">
            <Menu size={19} color="#FFFFFF" />
          </TouchableOpacity>
        )}
        <TouchableOpacity style={s.iconBtn} onPress={() => navigation.navigate('Notifications')} activeOpacity={0.8} accessibilityLabel="Notifications">
          <Bell size={19} color="#FFFFFF" />
          {unread > 0 && <View style={s.dot} />}
        </TouchableOpacity>
        <TouchableOpacity style={s.avatar} onPress={() => navigation.navigate('MainTabs', { screen: 'Profile' })} activeOpacity={0.8} accessibilityLabel="Profile">
          {profile?.avatarUrl
            ? <Image source={{ uri: profile.avatarUrl }} style={s.avatarImg} />
            : <Text style={s.avatarText}>{initials}</Text>}
        </TouchableOpacity>
      </View>
      {!!children && <View style={[s.below, longTitle && { marginTop: 12 }]}>{children}</View>}
    </View>
  );
}

const s = StyleSheet.create({
  flex: { flex: 1 },
  header: {
    paddingHorizontal: 20,
    borderBottomLeftRadius: 28, borderBottomRightRadius: 28, overflow: 'hidden', backgroundColor: '#0F5DBA',
  },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  title: { color: '#FFFFFF', fontSize: 20, fontWeight: '800', letterSpacing: -0.2 },
  crumb: { color: '#BFDBFE', fontSize: 11.5, fontWeight: '500', marginBottom: 2 },
  crumbHere: { color: '#FFFFFF' },
  sub: { color: '#DBEAFE', fontSize: 13, marginTop: 3 },
  iconBtn: {
    width: 40, height: 40, borderRadius: 20, backgroundColor: 'rgba(255,255,255,0.16)',
    alignItems: 'center', justifyContent: 'center',
  },
  dot: {
    position: 'absolute', top: 9, right: 10, width: 9, height: 9, borderRadius: 5,
    backgroundColor: '#EF4444', borderWidth: 1.5, borderColor: '#1373E5',
  },
  avatar: { width: 40, height: 40, borderRadius: 20, backgroundColor: '#FFFFFF', alignItems: 'center', justifyContent: 'center' },
  avatarImg: { width: 40, height: 40, borderRadius: 20 },
  avatarText: { color: '#1373E5', fontSize: 13, fontWeight: '800' },
  below: { marginTop: 18 },
});
