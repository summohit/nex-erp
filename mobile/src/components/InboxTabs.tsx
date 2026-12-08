import React, { useEffect, useRef, useState } from 'react';
import { View, Text, TouchableOpacity, ScrollView, StyleSheet } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { useDashboardStore } from '../store/dashboardStore';
import { apiClient } from '../api/apiClient';

/** Figma 06: the Inbox tab row inside the blue header. */
const TABS = [
  { id: 'Notifications', label: 'Notifications' },
  { id: 'Notices', label: 'Notices' },
  { id: 'Tickets', label: 'Tickets' },
  { id: 'Appreciation', label: 'Appreciation' },
];

// Shared across screens so switching tabs does not refetch every time.
let noticeUnreadCache: number | null = null;

export default function InboxTabs({ active, counts }: { active: string; counts?: Partial<Record<string, number>> }) {
  const navigation = useNavigation<any>();
  const ref = useRef<any>(null);
  const unread = useDashboardStore((s) => s.unreadCount);
  const [noticeUnread, setNoticeUnread] = useState<number | null>(noticeUnreadCache);

  useEffect(() => {
    apiClient.get('/notices').then(({ data }) => {
      const list = Array.isArray(data) ? data : data?.notices || [];
      noticeUnreadCache = list.filter((n: any) => n.isRead === false).length;
      setNoticeUnread(noticeUnreadCache);
    }).catch(() => {});
  }, []);

  const n: Record<string, number | null | undefined> = {
    Notifications: unread,
    Notices: noticeUnread,
    ...counts,
  };

  return (
    <View style={s.track}>
      <ScrollView ref={ref} horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 4 }}>
        {TABS.map((t) => {
          const on = t.id === active;
          const c = n[t.id];
          return (
            <TouchableOpacity
              key={t.id}
              style={[s.tab, on && s.tabOn]}
              onLayout={on ? (e) => ref.current?.scrollTo({ x: Math.max(0, e.nativeEvent.layout.x - 40), animated: false }) : undefined}
              onPress={() => { if (!on) navigation.replace(t.id); }}
            >
              <Text style={[s.tabText, on && s.tabTextOn]}>{t.label}{c ? ` ${c}` : ''}</Text>
            </TouchableOpacity>
          );
        })}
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
