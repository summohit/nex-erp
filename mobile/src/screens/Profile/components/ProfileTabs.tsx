import React, { useRef } from 'react';
import { View, Text, TouchableOpacity, ScrollView, StyleSheet } from 'react-native';
import { useNavigation } from '@react-navigation/native';

/** Sub-tabs shown inside the blue header on every Me / Profile page. */
export const PROFILE_TABS = [
  { id: 'Profile', label: 'Profile' },
  { id: 'Payslips', label: 'Payslips' },
  { id: 'MyData', label: 'My data' },
  { id: 'Security', label: 'Security' },
  { id: 'Resignation', label: 'Resignation' },
  { id: 'Notifications', label: 'Notifications' },
];

export default function ProfileTabs({ active }: { active: string }) {
  const navigation = useNavigation<any>();
  const ref = useRef<any>(null);
  return (
    <View style={s.track}>
      <ScrollView ref={ref} horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 4 }}>
        {PROFILE_TABS.map((t) => (
          <TouchableOpacity
            key={t.id}
            onLayout={t.id === active ? (e) => ref.current?.scrollTo({ x: Math.max(0, e.nativeEvent.layout.x - 40), animated: false }) : undefined}
            style={[s.tab, t.id === active && s.tabOn]}
            onPress={() => {
              if (t.id === active) return;
              // Swap between the Me sub-pages instead of stacking them, so Back
              // leaves the section rather than walking through every tab.
              if (active !== 'Profile' && t.id !== 'Profile') navigation.replace(t.id);
              else if (t.id === 'Profile') navigation.navigate('MainTabs', { screen: 'Profile' });
              else navigation.navigate(t.id);
            }}
          >
            <Text style={[s.tabText, t.id === active && s.tabTextOn]}>{t.label}</Text>
          </TouchableOpacity>
        ))}
      </ScrollView>
    </View>
  );
}

const s = StyleSheet.create({
  track: { backgroundColor: 'rgba(255,255,255,0.16)', borderRadius: 14, padding: 4, marginTop: 14 },
  tab: { paddingHorizontal: 14, paddingVertical: 7, borderRadius: 10 },
  tabOn: { backgroundColor: '#FFF' },
  tabText: { color: 'rgba(255,255,255,0.9)', fontSize: 13, fontWeight: '600' },
  tabTextOn: { color: '#1373E5' },
});
