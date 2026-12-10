import React from 'react';
import { View, Text, TouchableOpacity, StyleSheet } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { useAuthStore } from '../store/authStore';

/**
 * Header tabs for the Payroll & Expenses menu group (10 Dec 2026): the pages of
 * that group that live in the app. Opened from Profile, Payslips keeps the
 * Profile tabs instead.
 */
const TABS = [
  { id: 'processing', label: 'Processing', superOnly: true, go: (n: any) => n.navigate('SalaryProcessing') },
  { id: 'payslips', label: 'Payslips', go: (n: any) => n.navigate('Payslips', { group: 'payroll' }) },
  { id: 'expenses', label: 'Expense Claims', go: (n: any) => n.navigate('MainTabs', { screen: 'Attendance', params: { initialTab: 'expenses', group: 'payroll' } }) },
];

export default function PayrollTabs({ active }: { active: 'processing' | 'payslips' | 'expenses' }) {
  const navigation = useNavigation<any>();
  // Salary Processing is Super Admin only, as on the web.
  const isSuper = String(useAuthStore(st => st.user)?.role || '').toUpperCase() === 'SUPERADMIN';
  return (
    <View style={s.track}>
      {TABS.filter(t => !(t as any).superOnly || isSuper).map(t => (
        <TouchableOpacity key={t.id} style={[s.tab, t.id === active && s.tabOn]} onPress={() => t.id !== active && t.go(navigation)}>
          <Text style={[s.text, t.id === active && s.textOn]} numberOfLines={1}>{t.label}</Text>
        </TouchableOpacity>
      ))}
    </View>
  );
}

const s = StyleSheet.create({
  track: { flexDirection: 'row', backgroundColor: 'rgba(255,255,255,0.16)', borderRadius: 14, padding: 4, marginTop: 14 },
  tab: { flex: 1, alignItems: 'center', paddingVertical: 7, borderRadius: 10 },
  tabOn: { backgroundColor: '#FFF' },
  text: { color: 'rgba(255,255,255,0.9)', fontSize: 13, fontWeight: '600' },
  textOn: { color: '#1373E5' },
});
