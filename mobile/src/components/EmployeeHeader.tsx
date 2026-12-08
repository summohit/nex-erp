import React from 'react';
import { View } from 'react-native';
import BlueHeader from './BlueHeader';
import AttendanceChips from './AttendanceChips';

/**
 * Blue header for the Employees group (8 Dec 2026): title, subtitle and the
 * group's sub-menu as a tab row, like the Attendance pages.
 */
export default function EmployeeHeader({ title, subtitle, active, right, onBack, group = 'employees', crumb = 'Employees' }: {
  group?: 'employees' | 'delivery';
  crumb?: string;
  title: string;
  subtitle?: string;
  /** Menu route of this page, e.g. '/employees/directory'. */
  active: string;
  /** Optional button on the tab row (e.g. Add). */
  right?: React.ReactNode;
  onBack?: () => void;
}) {
  return (
    <View style={{ paddingHorizontal: 16 }}>
      <BlueHeader back onBack={onBack} crumb={crumb} title={title} subtitle={subtitle} overlap={false}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <View style={{ flex: 1 }}><AttendanceChips group={group} active={active} /></View>
          {right}
        </View>
      </BlueHeader>
    </View>
  );
}
