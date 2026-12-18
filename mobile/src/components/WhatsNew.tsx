import React, { useEffect, useMemo, useState } from 'react';
import { Modal, View, Text, StyleSheet, ScrollView, TouchableOpacity } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Sparkles, X } from 'lucide-react-native';
import { useAuthStore } from '../store/authStore';
import { APP_VERSION } from '../appVersion';

/**
 * "What's new" (11 Dec 2026): shown once after an update, to signed-in people,
 * with only the changes that matter to their role. Closing it stores the
 * version, so it stays away until the next update.
 *
 * To add a release: put a new block at the TOP of RELEASES. `roles` limits an
 * item to those roles; leave it out for everyone.
 */
type Item = { text: string; roles?: string[] };
type Release = { version: string; items: Item[] };

const ADMINS = ['SUPERADMIN', 'SUPER_ADMIN', 'ADMIN'];
const MANAGERS = [...ADMINS, 'HR', 'MANAGER', 'PROJECT_MANAGER', 'TECHNICAL_ARCHITECT'];

const RELEASES: Release[] = [
  {
    version: '2.5.6',
    items: [
      { text: 'New: Document Vault. Open company documents with previews, and see what is new since you last looked.' },
      { text: 'Clocking in outside the office now asks for a live photo.' },
      { text: 'New: Work report and WFH report.', roles: [...ADMINS, 'HR'] },
      { text: 'New: Quotations, and Privacy (consents, data erasure, breaches).', roles: ADMINS },
      { text: 'Approvals → Extra hours: approve or reject the extra project hours and budget your PMs ask for. You get a notification when a new request comes in.', roles: ADMINS },
      { text: 'Payslips: if money is paid to you later for a month (for example a deduction refunded), its supplementary payslip shows here with a PDF to download.' },
    ],
  },
  {
    version: '2.5.5',
    items: [
      { text: 'Discussion notifications open the project straight on its Discussions tab.' },
      { text: 'Notifications for pages that are only on the website now open that page, instead of doing nothing.' },
      { text: 'Profile → Personal: tap "Show" to see a full bank account, PAN or UAN number. Every reveal is recorded.', roles: ['SUPERADMIN', 'SUPER_ADMIN'] },
    ],
  },
  {
    version: '2.5.4',
    items: [
      { text: 'Sign-in fixed: after the 6-digit code you now stay signed in.' },
      { text: 'Tapping a notification opens the right page, including the exact task or lead.' },
      { text: 'Field visits: cleaner layout, photos and employee IDs for people, and who each task is assigned to. Tap a task to open it.' },
      { text: 'Hardware requests show all the details, the same as the website.' },
      { text: 'Team Leave: search, and approve or reject several requests at once.', roles: MANAGERS },
      { text: 'Assets: the full inventory, assign, return and restock, as on the website.', roles: [...ADMINS, 'HR'] },
      { text: 'New: Sales Orders, with confirm, deliver and cancel.', roles: ADMINS },
      { text: 'New: Website Chat inbox to reply to website visitors.', roles: ADMINS },
      { text: 'New: Live field visits map, with each journey day by day.', roles: ['SUPERADMIN', 'SUPER_ADMIN', 'FINANCE'] },
    ],
  },
];

const SEEN_KEY = 'whatsNewSeenVersion';

// "What's new" in the menu reopens it on demand.
const openers = new Set<() => void>();
export function openWhatsNew() { openers.forEach((fn) => fn()); }

export default function WhatsNew() {
  const user = useAuthStore((s) => s.user);
  const loginAs = useAuthStore((s) => s.loginAs);
  const [show, setShow] = useState(false);
  const role = String(user?.role || '').toUpperCase();

  const releases = useMemo(
    () => RELEASES
      .map((r) => ({ ...r, items: r.items.filter((i) => !i.roles || i.roles.includes(role)) }))
      .filter((r) => r.items.length),
    [role],
  );

  useEffect(() => {
    const fn = () => setShow(true);
    openers.add(fn);
    return () => { openers.delete(fn); };
  }, []);

  // Keyed on the person, not the user object: the profile refreshes replace that
  // object again and again after sign-in, which kept restarting the delay.
  const userId = user?.id;
  const blocked = !userId || !!loginAs || !releases.length;
  useEffect(() => {
    if (blocked) { setShow(false); return; }
    let alive = true;
    const t = setTimeout(() => {
      AsyncStorage.getItem(SEEN_KEY)
        .then((seen) => { if (alive && seen !== APP_VERSION) setShow(true); })
        .catch(() => {});
    }, 1500); // opens over the home screen, not the splash
    return () => { alive = false; clearTimeout(t); };
  }, [userId, blocked]);

  const close = () => {
    setShow(false);
    AsyncStorage.setItem(SEEN_KEY, APP_VERSION).catch(() => {});
  };

  if (!show) return null;
  return (
    <Modal visible transparent animationType="fade" onRequestClose={close}>
      <View style={s.wrap}>
        <View style={s.card}>
          <View style={s.head}>
            <View style={s.icon}><Sparkles size={20} color="#1373E5" /></View>
            <View style={{ flex: 1 }}>
              <Text style={s.title}>What's new in MIRA</Text>
              <Text style={s.sub}>Version {APP_VERSION}</Text>
            </View>
            <TouchableOpacity style={s.x} onPress={close} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
              <X size={18} color="#475569" />
            </TouchableOpacity>
          </View>
          <ScrollView style={{ maxHeight: 420 }} contentContainerStyle={{ paddingBottom: 4 }}>
            {releases.map((r, idx) => (
              <View key={r.version} style={{ marginTop: idx ? 14 : 4 }}>
                <Text style={s.version}>{r.version === APP_VERSION ? `This update · ${r.version}` : `Earlier · ${r.version}`}</Text>
                {r.items.map((i, k) => (
                  <View key={k} style={s.row}>
                    <View style={s.dot} />
                    <Text style={s.text}>{i.text}</Text>
                  </View>
                ))}
              </View>
            ))}
          </ScrollView>
          <TouchableOpacity style={s.btn} onPress={close} activeOpacity={0.85}>
            <Text style={s.btnText}>Got it</Text>
          </TouchableOpacity>
        </View>
      </View>
    </Modal>
  );
}

const s = StyleSheet.create({
  wrap: { flex: 1, backgroundColor: 'rgba(15,23,42,0.55)', justifyContent: 'center', padding: 20 },
  card: { backgroundColor: '#fff', borderRadius: 22, padding: 18 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 12, marginBottom: 6 },
  icon: { width: 40, height: 40, borderRadius: 12, backgroundColor: '#EFF6FF', alignItems: 'center', justifyContent: 'center' },
  title: { fontSize: 16, fontWeight: '700', color: '#0F172A' },
  sub: { fontSize: 12, color: '#64748B', marginTop: 2 },
  x: { width: 34, height: 34, borderRadius: 10, backgroundColor: '#F1F5F9', alignItems: 'center', justifyContent: 'center' },
  version: { fontSize: 11, fontWeight: '700', color: '#64748B', letterSpacing: 0.4, textTransform: 'uppercase', marginBottom: 6 },
  row: { flexDirection: 'row', gap: 10, paddingVertical: 5 },
  dot: { width: 6, height: 6, borderRadius: 3, backgroundColor: '#1373E5', marginTop: 7 },
  text: { flex: 1, fontSize: 13, color: '#334155', lineHeight: 19 },
  btn: { marginTop: 14, height: 42, borderRadius: 12, backgroundColor: '#1373E5', alignItems: 'center', justifyContent: 'center' },
  btnText: { fontSize: 14, fontWeight: '600', color: '#fff' },
});
