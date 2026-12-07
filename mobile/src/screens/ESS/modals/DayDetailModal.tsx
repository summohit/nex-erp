import React from 'react';
import { View, Text, Modal, TouchableOpacity, StyleSheet, ScrollView } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

/**
 * Figma "03d Attendance — Day detail" (7 Dec 2026): date tile, day title and
 * shift, status pill, clock timeline, In / Out / Counted tiles, a plain note
 * on what the day means, then Request regularization (when it can be fixed),
 * Report an issue and Close.
 * `dayData` is a month-view row: { date, isoDate, kind, line, log, leave, holiday, shift }.
 */
interface DayDetailModalProps {
  visible: boolean;
  onClose: () => void;
  dayData: any | null;
  onRegularize?: (isoDate: string) => void;
}

const KIND: Record<string, { label: string; tileBg: string; tileFg: string; pillBg: string; pillFg: string }> = {
  present: { label: 'Present', tileBg: '#DCFCE7', tileFg: '#16A34A', pillBg: '#DCFCE7', pillFg: '#16A34A' },
  wfh: { label: 'Work from home', tileBg: '#DBEAFE', tileFg: '#1373E5', pillBg: '#DBEAFE', pillFg: '#1373E5' },
  field: { label: 'Field visit', tileBg: '#DBEAFE', tileFg: '#1373E5', pillBg: '#DBEAFE', pillFg: '#1373E5' },
  late: { label: 'Late', tileBg: '#FEF3C7', tileFg: '#D97706', pillBg: '#FEF3C7', pillFg: '#D97706' },
  half: { label: 'Half day', tileBg: '#FEF3C7', tileFg: '#D97706', pillBg: '#FEF3C7', pillFg: '#D97706' },
  missed: { label: 'Missed out', tileBg: '#FEE2E2', tileFg: '#DC2626', pillBg: '#FEE2E2', pillFg: '#DC2626' },
  absent: { label: 'Absent', tileBg: '#FEE2E2', tileFg: '#DC2626', pillBg: '#FEE2E2', pillFg: '#DC2626' },
  leave: { label: 'On leave', tileBg: '#EDE9FE', tileFg: '#7C3AED', pillBg: '#EDE9FE', pillFg: '#7C3AED' },
  holiday: { label: 'Holiday', tileBg: '#F1F5F9', tileFg: '#64748B', pillBg: '#F1F5F9', pillFg: '#64748B' },
  off: { label: 'Day off', tileBg: '#F1F5F9', tileFg: '#64748B', pillBg: '#F1F5F9', pillFg: '#64748B' },
};

const NOTE: Record<string, { text: string; bg: string; fg: string } | undefined> = {
  missed: { text: 'No clock-out was recorded, so this day is not counted as Present. Request a regularization with your real clock-out time. Once approved, the day becomes full Present.', bg: '#FEF2F2', fg: '#B91C1C' },
  late: { text: 'You clocked in after the grace time, so this day is marked Late. If you were on time, request a regularization. Once approved, the day becomes full Present.', bg: '#FFFBEB', fg: '#B45309' },
  half: { text: 'This day counts as a half day. If you worked the full day, request a regularization. Once approved, the day becomes full Present.', bg: '#FFFBEB', fg: '#B45309' },
  absent: { text: 'No attendance was recorded for this working day, so it counts as loss of pay. If you worked, request a regularization with your real times.', bg: '#FEF2F2', fg: '#B91C1C' },
  leave: { text: 'You were on approved leave this day.', bg: '#F5F3FF', fg: '#6D28D9' },
};

const hm = (iso?: string | null) => {
  if (!iso) return '—';
  const d = new Date(iso);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};
const ampm = (iso: string) => new Date(iso).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });

export default function DayDetailModal({ visible, onClose, dayData, onRegularize }: DayDetailModalProps) {
  const navigation = useNavigation<any>();
  const insets = useSafeAreaInsets();
  if (!dayData) return null;

  const kind: string = dayData.kind || 'present';
  const k = KIND[kind] || KIND.present;
  const note = NOTE[kind];
  const log: any = dayData.log || null;
  const shift = dayData.shift;
  const date: Date = dayData.date instanceof Date ? dayData.date : new Date(dayData.date);
  const isoDate: string = dayData.isoDate;
  const fixable = ['missed', 'late', 'half', 'absent'].includes(kind) && !(kind === 'half' && dayData.leave);
  const autoOut = !!log?.clockOut && (log.autoClockedOut || log.missedClockOut);
  const counted = log?.totalHours && kind !== 'missed'
    ? `${Math.floor(log.totalHours)}h ${String(Math.round((log.totalHours % 1) * 60)).padStart(2, '0')}m`
    : '—';

  const events: { dot: string; time: string; title: string; sub?: string }[] = [];
  if (log?.clockIn) {
    events.push({
      dot: '#16A34A', time: hm(log.clockIn), title: 'Clocked in',
      sub: log.clockInOutside ? `Outside zone${log.clockInDistanceKm != null ? ` · ${Number(log.clockInDistanceKm).toFixed(1)} km away` : ''}` : log.isOnsite ? 'On site' : 'In zone',
    });
  }
  if (log?.clockOut) {
    events.push(autoOut
      ? { dot: '#DC2626', time: hm(log.clockOut), title: 'Auto clock-out', sub: `Auto-closed at ${ampm(log.clockOut)} · clock-in location reused` }
      : { dot: '#1373E5', time: hm(log.clockOut), title: 'Clocked out', sub: log.clockOutOutside ? 'Outside zone' : log.isOnsite ? 'On site' : 'In zone' });
  } else if (log?.clockIn) {
    events.push({ dot: '#DC2626', time: '—', title: 'No clock-out', sub: 'The day was never closed' });
  }

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={s.overlay}>
        <TouchableOpacity style={StyleSheet.absoluteFill} activeOpacity={1} onPress={onClose} />
        <View style={[s.sheet, { paddingBottom: Math.max(insets.bottom, 16) + 8 }]}>
          <View style={s.grab} />
          <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={s.body}>
            {/* Title row */}
            <View style={s.head}>
              <View style={[s.dateTile, { backgroundColor: k.tileBg }]}>
                <Text style={[s.dateDow, { color: k.tileFg }]}>{date.toLocaleDateString('en-US', { weekday: 'short' })}</Text>
                <Text style={[s.dateNum, { color: k.tileFg }]}>{date.getDate()}</Text>
              </View>
              <View style={s.flex}>
                <Text style={s.title}>{`${date.toLocaleDateString('en-GB', { weekday: 'long' })}, ${date.getDate()} ${date.toLocaleDateString('en-GB', { month: 'short' })}`}</Text>
                <Text style={s.sub} numberOfLines={1}>
                  {shift ? `${shift.name}${shift.startTime ? ` · ${shift.startTime} – ${shift.endTime}` : ''}` : dayData.line?.sub || ''}
                </Text>
              </View>
              <View style={[s.pill, { backgroundColor: k.pillBg }]}><Text style={[s.pillText, { color: k.pillFg }]}>{dayData.line?.title?.split(' · ')[0] === 'Half day' ? 'Half day' : k.label}</Text></View>
            </View>

            {/* Timeline */}
            {events.length > 0 ? (
              <View style={s.timeline}>
                {events.map((e, i) => (
                  <View key={i} style={s.event}>
                    <View style={[s.dot, { backgroundColor: e.dot }]} />
                    <Text style={s.evTime}>{e.time}</Text>
                    <View style={s.flex}>
                      <Text style={s.evTitle}>{e.title}</Text>
                      {!!e.sub && <Text style={s.evSub}>{e.sub}</Text>}
                    </View>
                  </View>
                ))}
              </View>
            ) : (
              <View style={s.timeline}>
                <Text style={s.evSub}>
                  {kind === 'leave' ? `${dayData.leave?.leaveType?.name || 'Leave'}${dayData.leave?.reason && dayData.leave.reason !== 'Not specified' ? ` · ${dayData.leave.reason}` : ''}`
                    : kind === 'holiday' ? dayData.holiday?.name || 'Company holiday'
                      : kind === 'off' ? 'Weekly off. No attendance needed.'
                        : 'No clock-in or clock-out recorded.'}
                </Text>
              </View>
            )}

            {/* In / Out / Counted */}
            <View style={s.stats}>
              <View style={s.stat}><Text style={[s.statNum, { color: log?.clockIn ? '#16A34A' : '#94A3B8' }]}>{hm(log?.clockIn)}</Text><Text style={s.statLbl}>In</Text></View>
              <View style={s.stat}><Text style={[s.statNum, { color: autoOut ? '#DC2626' : log?.clockOut ? '#0F172A' : '#94A3B8' }]}>{hm(log?.clockOut)}</Text><Text style={s.statLbl}>{autoOut ? 'Auto out' : 'Out'}</Text></View>
              <View style={s.stat}><Text style={[s.statNum, { color: counted === '—' ? '#94A3B8' : '#0F172A' }]}>{counted}</Text><Text style={s.statLbl}>Counted</Text></View>
            </View>

            {!!note && (
              <View style={[s.note, { backgroundColor: note.bg }]}>
                <Text style={[s.noteText, { color: note.fg }]}>{note.text}</Text>
              </View>
            )}

            {fixable && !!onRegularize && (
              <TouchableOpacity style={s.primary} activeOpacity={0.85} onPress={() => { onClose(); setTimeout(() => onRegularize(isoDate), 200); }}>
                <Text style={s.primaryText}>Request regularization</Text>
              </TouchableOpacity>
            )}
            <TouchableOpacity style={s.ghost} activeOpacity={0.8} onPress={() => { onClose(); setTimeout(() => navigation.navigate('Tickets', { report: 'attendance', date: isoDate }), 200); }}>
              <Text style={s.ghostRed}>Report an issue</Text>
            </TouchableOpacity>
            <TouchableOpacity style={s.ghost} activeOpacity={0.8} onPress={onClose}>
              <Text style={s.ghostText}>Close</Text>
            </TouchableOpacity>
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

const s = StyleSheet.create({
  flex: { flex: 1 },
  overlay: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(15,23,42,0.9)' },
  sheet: { backgroundColor: '#FFFFFF', borderTopLeftRadius: 28, borderTopRightRadius: 28, maxHeight: '88%' },
  grab: { alignSelf: 'center', width: 40, height: 4, borderRadius: 2, backgroundColor: '#CBD5E1', marginTop: 10 },
  body: { paddingHorizontal: 20, paddingTop: 16, gap: 14 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  dateTile: { width: 46, height: 50, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  dateDow: { fontSize: 11, fontWeight: '500' },
  dateNum: { fontSize: 18, fontWeight: '700' },
  title: { fontSize: 19, fontWeight: '700', color: '#0F172A' },
  sub: { fontSize: 13, color: '#64748B', marginTop: 2 },
  pill: { borderRadius: 999, paddingHorizontal: 10, paddingVertical: 5 },
  pillText: { fontSize: 12.5, fontWeight: '600' },
  timeline: { borderWidth: 1, borderColor: '#E2E8F0', borderRadius: 18, padding: 16, gap: 16 },
  event: { flexDirection: 'row', alignItems: 'flex-start', gap: 12 },
  dot: { width: 10, height: 10, borderRadius: 5, marginTop: 5 },
  evTime: { width: 50, fontSize: 15, color: '#0F172A' },
  evTitle: { fontSize: 15, color: '#0F172A', fontWeight: '500' },
  evSub: { fontSize: 13, color: '#64748B', marginTop: 2, lineHeight: 18 },
  stats: { flexDirection: 'row', gap: 10 },
  stat: { flex: 1, backgroundColor: '#F8FAFC', borderRadius: 14, padding: 12 },
  statNum: { fontSize: 17, fontWeight: '700' },
  statLbl: { fontSize: 12.5, color: '#64748B', marginTop: 4 },
  note: { borderRadius: 16, padding: 14 },
  noteText: { fontSize: 13.5, lineHeight: 19 },
  primary: { height: 50, borderRadius: 14, backgroundColor: '#1373E5', alignItems: 'center', justifyContent: 'center' },
  primaryText: { color: '#FFFFFF', fontSize: 15, fontWeight: '600' },
  ghost: { height: 50, borderRadius: 14, borderWidth: 1, borderColor: '#E2E8F0', alignItems: 'center', justifyContent: 'center' },
  ghostText: { color: '#0F172A', fontSize: 15, fontWeight: '500' },
  ghostRed: { color: '#DC2626', fontSize: 14, fontWeight: '500' },
});
