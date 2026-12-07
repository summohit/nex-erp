import React, { useRef } from 'react';
import { View, Text, TouchableOpacity, StyleSheet, Platform, Animated, UIManager } from 'react-native';

if (Platform.OS === 'android' && UIManager.setLayoutAnimationEnabledExperimental) {
  UIManager.setLayoutAnimationEnabledExperimental(true);
}
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useNavigation } from '@react-navigation/native';
import { Home, FolderKanban, Clock, CalendarDays, UserCircle } from 'lucide-react-native';

/**
 * The five primary destinations in the bottom navigation bar.
 * Using modern contextual Lucide icons matching the executive design system.
 */
export const TABS: {
  name: string;
  label: string;
  Icon: React.ComponentType<{ size: number; color: string; strokeWidth?: number }>;
}[] = [
  { name: 'Home', label: 'Home', Icon: Home },
  { name: 'Attendance', label: 'Attendance', Icon: Clock },
  { name: 'Projects', label: 'Projects', Icon: FolderKanban },
  { name: 'Leaves', label: 'Leaves', Icon: CalendarDays },
  { name: 'Profile', label: 'Profile', Icon: UserCircle },
];

function TabBarItem({
  isFocused,
  onPress,
  label,
  Icon,
  accessibilityLabel,
  testID,
}: {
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
        <Icon size={22} color={color} strokeWidth={isFocused ? 2.3 : 1.9} />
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


  const handlePress = (routeName: string) => {
    if (onTabPress) {
      onTabPress(routeName);
      return;
    }
    navigation.navigate('MainTabs', { screen: routeName });
  };

  return (
    <View style={[styles.wrapper, { paddingBottom: bottomMargin }]} pointerEvents="box-none">
      <View style={styles.floatingBar}>
        {TABS.map((tab) => (
          <TabBarItem
            key={tab.name}
            isFocused={activeRoute === tab.name}
            onPress={() => handlePress(tab.name)}
            label={tab.label}
            Icon={tab.Icon}
          />
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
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
