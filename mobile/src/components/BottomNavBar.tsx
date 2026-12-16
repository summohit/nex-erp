import React, { useRef, useState } from 'react';
import AppDrawer from './AppDrawer';
import { View, Text, TouchableOpacity, StyleSheet, Platform, Animated, UIManager } from 'react-native';

if (Platform.OS === 'android' && UIManager.setLayoutAnimationEnabledExperimental) {
  UIManager.setLayoutAnimationEnabledExperimental(true);
}
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useNavigation, useNavigationState } from '@react-navigation/native';
import { useAuthStore } from '../store/authStore';
import { useDashboardStore } from '../store/dashboardStore';
import { canSeeTeam } from '../screens/Dashboard/RoleTabs';
import { Home, FolderKanban, Inbox, ClipboardCheck, UserCircle, Menu } from 'lucide-react-native';
import VaultLogo from './VaultLogo';

type TabDef = {
  name: string;
  label: string;
  Icon: React.ComponentType<{ size: number; color: string; strokeWidth?: number }>;
  /** Stack screen to open instead of a tab (Inbox, Approvals). */
  stack?: string;
  /** Screens that light this tab up as well as its own name. */
  also?: string[];
};

const INBOX: TabDef = { name: 'Inbox', label: 'Inbox', Icon: Inbox, stack: 'Notifications', also: ['Notifications', 'Notices', 'Tickets', 'Appreciation'] };
// Document Vault (16 Dec 2026): the Vault logo from the web header.
const VAULT: TabDef = { name: 'Vault', label: 'Vault', Icon: VaultLogo, stack: 'Vault', also: ['Vault', 'VaultViewer'] };
const APPROVALS: TabDef = { name: 'Approvals', label: 'Approvals', Icon: ClipboardCheck, stack: 'Approvals', also: ['Approvals'] };

/**
 * The five bottom destinations (8 Dec 2026). Leaves moved into Attendance's
 * tab row, and its slot depends on the role: managers, HR and admins get
 * Approvals, everyone else gets the Inbox.
 */
export function tabsFor(role?: string, isManager?: boolean): TabDef[] {
  return [
    { name: 'Home', label: 'Home', Icon: Home },
    { name: 'Projects', label: 'Projects', Icon: FolderKanban },
    canSeeTeam(role, isManager) ? APPROVALS : INBOX,
    VAULT,
    { name: 'Profile', label: 'Profile', Icon: UserCircle },
    { name: 'Menu', label: 'Menu', Icon: Menu },
  ];
}

function TabBarItem({
  isFocused,
  onPress,
  label,
  Icon,
  accessibilityLabel,
  testID,
  badge,
}: {
  badge?: number;
  isFocused: boolean;
  onPress: () => void;
  label: string;
  Icon: React.ComponentType<{ size: number; color: string; strokeWidth?: number }>;
  accessibilityLabel?: string;
  testID?: string;
}) {
  const press = useRef(new Animated.Value(1)).current;
  const handlePressIn = () => Animated.spring(press, { toValue: 0.92, useNativeDriver: true, friction: 5, tension: 220 }).start();
  const handlePressOut = () => Animated.spring(press, { toValue: 1, useNativeDriver: true, friction: 5, tension: 160 }).start();
  const color = isFocused ? NAV.active : NAV.idle;

  // Figma: icon over label, blue when selected, grey otherwise.
  return (
    <TouchableOpacity
      accessibilityRole="button"
      accessibilityState={isFocused ? { selected: true } : {}}
      accessibilityLabel={accessibilityLabel ?? label}
      testID={testID}
      onPress={onPress}
      onPressIn={handlePressIn}
      onPressOut={handlePressOut}
      activeOpacity={0.9}
      style={styles.tabItem}
    >
      <Animated.View style={[styles.tabInner, { transform: [{ scale: press }] }]}>
        {isFocused && <View style={styles.indicator} />}
        <View>
          <Icon size={22} color={color} strokeWidth={isFocused ? 2.3 : 1.9} />
          {!!badge && (
            <View style={styles.badge}><Text style={styles.badgeText}>{badge > 99 ? '99+' : badge}</Text></View>
          )}
        </View>
        <Text style={[styles.label, { color }, isFocused && styles.labelOn]} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.85}>
          {label}
        </Text>
      </Animated.View>
    </TouchableOpacity>
  );
}

/** Bar colours: the navy of the screen heroes (theme/ds.ts). */
const NAV = {
  bar: '#FFFFFF',
  barBorder: '#E2E8F0',
  active: '#1373E5',
  idle: '#94A3B8',
};

export default function BottomNavBar({
  activeRoute,
  onTabPress,
}: {
  activeRoute?: string | null;
  onTabPress?: (routeName: string) => void;
}) {
  const insets = useSafeAreaInsets();
  const navigation = useNavigation<any>();
  const bottomMargin = Math.max(insets.bottom, 8);
  const user = useAuthStore((st) => st.user);
  const unread = useDashboardStore((st) => st.unreadCount);
  const tabs = tabsFor(user?.role, user?.isManager);
  // On a stack screen (Inbox, Approvals) there is no tab state, so read the
  // route that is showing.
  const current = useNavigationState((st) => {
    let r: any = st?.routes?.[st.index ?? 0];
    while (r?.state?.routes) r = r.state.routes[r.state.index ?? 0];
    return r?.name as string | undefined;
  });
  const active = activeRoute ?? current;


  const [menuOpen, setMenuOpen] = useState(false);
  const handlePress = (routeName: string) => {
    if (routeName === 'Menu') { setMenuOpen(true); return; }
    const def = tabs.find((t) => t.name === routeName);
    if (def?.stack) {
      navigation.navigate(def.stack);
      return;
    }
    if (onTabPress) {
      onTabPress(routeName);
      return;
    }
    navigation.navigate('MainTabs', { screen: routeName });
  };

  return (
    <View style={[styles.wrapper, { paddingBottom: bottomMargin }]} pointerEvents="box-none">
      <View style={styles.floatingBar}>
        {tabs.map((tab) => (
          <TabBarItem
            key={tab.name}
            badge={tab.name === 'Inbox' ? unread : undefined}
            isFocused={(tab.name === 'Menu' ? menuOpen : active === tab.name) || !!(active && tab.also?.includes(active))}
            onPress={() => handlePress(tab.name)}
            label={tab.label}
            Icon={tab.Icon}
          />
        ))}
      </View>
      <AppDrawer visible={menuOpen} onClose={() => setMenuOpen(false)} activeScreen={active ?? 'Home'} />
    </View>
  );
}

const styles = StyleSheet.create({
  badge: { position: 'absolute', top: -5, right: -10, minWidth: 17, height: 17, borderRadius: 9, paddingHorizontal: 4, backgroundColor: '#EF4444', alignItems: 'center', justifyContent: 'center', borderWidth: 1.5, borderColor: '#fff' },
  badgeText: { color: '#fff', fontSize: 9.5, fontWeight: '800' },
  wrapper: {
    backgroundColor: NAV.bar,
    borderTopWidth: 1,
    borderTopColor: NAV.barBorder,
    shadowColor: '#0F172A',
    shadowOffset: { width: 0, height: -4 },
    shadowOpacity: 0.05,
    shadowRadius: 12,
    elevation: 10,
  },
  floatingBar: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 6,
  },
  tabItem: {
    flex: 1,
    height: 60,
  },
  tabInner: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
  },
  indicator: {
    position: 'absolute',
    top: 0,
    width: 28,
    height: 3,
    borderBottomLeftRadius: 3,
    borderBottomRightRadius: 3,
    backgroundColor: NAV.active,
  },
  label: {
    fontSize: 11,
    fontWeight: '500',
  },
  labelOn: {
    fontWeight: '600',
  },
});
