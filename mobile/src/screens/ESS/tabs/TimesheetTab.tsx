import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  FlatList,
  RefreshControl,
} from 'react-native';
import {
  ChevronLeft,
  ChevronRight,
  CheckCircle2,
  Clock,
  XCircle,
  AlertCircle,
  Calendar,
  Plane,
  Star,
  Plus,
  FileEdit,
  ArrowDownRight,
  ArrowUpRight,
} from 'lucide-react-native';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Menu } from 'lucide-react-native';
import { useTimesheetStore } from '../../../store/timesheetStore';
import { isRestDay } from '../../../utils/weeklyOffs';
import GradientBg from '../../../components/GradientBg';

import RegularizationFormModal from '../modals/RegularizationFormModal';
import DayDetailModal from '../modals/DayDetailModal';
import FeedbackModal from '../../../components/FeedbackModal';
import AttendanceChips from '../../../components/AttendanceChips';

const LEGEND = [
  { label: 'Present', color: '#10B981', bg: '#ECFDF5', border: '#A7F3D0', icon: CheckCircle2 },
  { label: 'Half Day', color: '#D97706', bg: '#FFFBEB', border: '#FDE68A', icon: Clock },
  { label: 'Late', color: '#7C3AED', bg: '#F3E8FF', border: '#DDD6FE', icon: AlertCircle },
  { label: 'Absent', color: '#EF4444', bg: '#FEF2F2', border: '#FECACA', icon: XCircle },
  { label: 'On Leave', color: '#0284C7', bg: '#F0F9FF', border: '#BAE6FD', icon: Plane },
  { label: 'Holiday', color: '#0D9488', bg: '#F0FDFA', border: '#99F6E4', icon: Star },
  { label: 'Day Off', color: '#64748B', bg: '#F1F5F9', border: '#E2E8F0', icon: Calendar },
];

const IST_OFFSET_MS = 330 * 60_000; // UTC+5:30
function toISTDateString(dateStr: string): string {
  const d = new Date(dateStr);
  const shifted = new Date(d.getTime() + IST_OFFSET_MS);
  const y = shifted.getUTCFullYear();
  const m = String(shifted.getUTCMonth() + 1).padStart(2, '0');
  const day = String(shifted.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function formatShortTime(iso?: string | null): string {
  if (!iso) return '--:--';
  return new Date(iso).toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  });
}

export default function TimesheetTab({ onMenu }: { onMenu?: () => void } = {}) {
  const {
    attendanceHistory,
    regularizations,
    holidays,
    leaveRequests,
    currentMonth,
    isLoading,
    fetchData,
    changeMonth,
    roster,
    shiftWorkingDays,
    branchWeeklyOffs,
    shift,
    wfh,
  } = useTimesheetStore();

  const [showModal, setShowModal] = useState(false);
  const [regularizeIsoDate, setRegularizeIsoDate] = useState<string | null>(null);
  const [selectedDayData, setSelectedDayData] = useState<any>(null);
  const [showDayDetailModal, setShowDayDetailModal] = useState(false);
  const [subView, setSubView] = useState<'logs' | 'regularizations'>('logs');
  const [successModalVisible, setSuccessModalVisible] = useState(false);

  const listRef = useRef<FlatList>(null);

  useFocusEffect(
    useCallback(() => {
      fetchData();
    }, [fetchData]),
  );

  const handlePrevMonth = () => {
    const prev = new Date(currentMonth.getFullYear(), currentMonth.getMonth() - 1, 1);
    changeMonth(prev);
  };

  const handleNextMonth = () => {
    const next = new Date(currentMonth.getFullYear(), currentMonth.getMonth() + 1, 1);
    changeMonth(next);
  };

  const todayIso = useMemo(() => {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  }, []);

  const days = useMemo(() => {
    const year = currentMonth.getFullYear();
    const month = currentMonth.getMonth();
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const today = new Date();
    today.setHours(0, 0, 0, 0);

    return Array.from({ length: daysInMonth }, (_, i) => {
      const day = i + 1;
      const d = new Date(year, month, day);
      const checkDate = new Date(year, month, day);
      checkDate.setHours(0, 0, 0, 0);

      const isFuture = checkDate.getTime() > today.getTime();
      const dateStr = `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
      const isWeekend =
        branchWeeklyOffs === null && !Object.keys(roster).length && !shiftWorkingDays
          ? d.getDay() === 0 || d.getDay() === 6
          : isRestDay(d, roster[dateStr], shiftWorkingDays, branchWeeklyOffs);

      const log = attendanceHistory.find((r) => toISTDateString(r.date) === dateStr);

      const holiday = holidays.find((h) => {
        const hDate = new Date(h.date);
        return hDate.getFullYear() === year && hDate.getMonth() === month && hDate.getDate() === day;
      });

      const leave = leaveRequests.find((l) => {
        if (l.status === 'REJECTED' || l.status === 'CANCELLED') return false;
        const s = new Date(l.startDate);
        s.setHours(0, 0, 0, 0);
        const e = new Date(l.endDate);
        e.setHours(23, 59, 59, 999);
        return checkDate >= s && checkDate <= e;
      });

      let status:
        | 'Present'
        | 'Half Day'
        | 'Late'
        | 'Absent'
        | 'On Leave'
        | 'Holiday'
        | 'Day Off'
        | 'Future' = 'Future';

      if (isFuture) {
        if (holiday) status = 'Holiday';
        else if (leave) status = 'On Leave';
        else if (isWeekend) status = 'Day Off';
        else status = 'Future';
      } else {
        if (log && (log.clockIn || log.status)) {
          if (log.status === 'HALF_DAY') status = 'Half Day';
          else if (log.status === 'LATE' || (log as any).isLate) status = 'Late';
          else if (log.clockIn) status = (log as any).isLate ? 'Late' : 'Present';
          else if (log.status === 'ABSENT') status = 'Absent';
          else status = 'Present';
        } else if (holiday) {
          status = 'Holiday';
        } else if (leave) {
          status = 'On Leave';
        } else if (isWeekend) {
          status = 'Day Off';
        } else {
          status = 'Absent';
        }
      }

      return {
        date: d,
        dayStr: day.toString(),
        dayName: d.toLocaleDateString('en-US', { weekday: 'short' }).toUpperCase(),
        isoDate: dateStr,
        status,
        isFuture,
        isWeekend,
        isHoliday: !!holiday,
        holiday,
        leave,
        log,
      };
    });
  }, [currentMonth, attendanceHistory, holidays, leaveRequests, roster, shiftWorkingDays, branchWeeklyOffs]);

  // Auto-scroll to today when viewing the current month
  useEffect(() => {
    if (isLoading || days.length === 0) return;
    const now = new Date();
    const isCurrentMonth =
      currentMonth.getFullYear() === now.getFullYear() &&
      currentMonth.getMonth() === now.getMonth();
    if (!isCurrentMonth) return;
    const todayIndex = days.findIndex((d) => d.isoDate === todayIso);
    if (todayIndex >= 0) {
      setTimeout(() => {
        listRef.current?.scrollToIndex({ index: todayIndex, animated: true, viewPosition: 0.5 });
      }, 100);
    }
  }, [isLoading, currentMonth, days, todayIso]);

  // Compute monthly summary metrics
  const {
    totalWorkingDays,
    totalPresent,
    lateOrHalfCount,
    leaveCount,
    absentCount,
    totalHoursMonth,
  } = useMemo(() => {
    let workingDays = 0;
    let present = 0;
    let lateOrHalf = 0;
    let onLeave = 0;
    let absent = 0;
    let hoursSum = 0;

    for (const d of days) {
      if (!d.isFuture) {
        const worked = d.status === 'Present' || d.status === 'Late' || d.status === 'Half Day';
        const isLv = d.status === 'On Leave';

        if (!d.isWeekend && !d.isHoliday && !isLv) {
          workingDays++;
        } else if (worked) {
          workingDays++;
        }

        if (worked) present++;
        if (d.status === 'Late' || d.status === 'Half Day') lateOrHalf++;
        if (isLv) onLeave++;
        if (d.status === 'Absent') absent++;
        if (d.log?.totalHours) hoursSum += d.log.totalHours;
      }
    }

    return {
      totalWorkingDays: workingDays,
      totalPresent: present,
      lateOrHalfCount: lateOrHalf,
      leaveCount: onLeave,
      absentCount: absent,
      totalHoursMonth: hoursSum,
    };
  }, [days]);

  const pastDaysNewestFirst = useMemo(
    () => days.filter((d) => !d.isFuture).reverse(),
    [days],
  );

  const sortedRegularizations = useMemo(
    () =>
      [...regularizations].sort(
        (a, b) => new Date(b.createdAt || b.date).getTime() - new Date(a.createdAt || a.date).getTime(),
      ),
    [regularizations],
  );

  const getLegendItem = (status: string) => LEGEND.find((l) => l.label === status);

  const openRegularizeForDate = (isoDate?: string) => {
    setRegularizeIsoDate(isoDate || null);
    setShowModal(true);
  };

  // ---------- Figma "03 Attendance" (7 Dec 2026) ----------
  const insets = useSafeAreaInsets();
  const navigation = useNavigation<any>();
  const [filter, setFilter] = useState<'action' | 'late' | 'half' | 'all'>('action');
  const [showAll, setShowAll] = useState(false);
  const [showRegs, setShowRegs] = useState(false);

  const hm = (iso?: string | null) => {
    if (!iso) return '';
    const d = new Date(iso);
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  };
  const addMin = (t: string | null | undefined, m: number) => {
    if (!t) return null;
    const [h, mi] = t.split(':').map(Number);
    const x = h * 60 + mi + m;
    return `${String(Math.floor(x / 60) % 24).padStart(2, '0')}:${String(x % 60).padStart(2, '0')}`;
  };
  const lateAfter = addMin(shift?.startTime, shift?.bufferTimeMinutes ?? 15);
  const wfhDates = useMemo(() => new Set((Array.isArray(wfh) ? wfh : ((wfh as any)?.items || (wfh as any)?.data || [])).filter((w: any) => w.status === 'APPROVED').map((w: any) => String(w.date).slice(0, 10))), [wfh]);

  type Kind = 'present' | 'late' | 'half' | 'leave' | 'wfh' | 'field' | 'missed' | 'absent' | 'off' | 'holiday' | 'future';
  const kindOf = (d: any): Kind => {
    const log: any = d.log;
    if (d.isFuture) return d.status === 'On Leave' ? 'leave' : d.status === 'Holiday' ? 'holiday' : d.status === 'Day Off' ? 'off' : 'future';
    if (log?.clockIn && (log.missedClockOut || log.autoClockedOut || (!log.clockOut && d.isoDate !== todayIso))) return 'missed';
    if (d.status === 'On Leave') return 'leave';
    if (d.status === 'Half Day') return 'half';
    if (d.status === 'Late') return 'late';
    if (d.status === 'Present') return wfhDates.has(d.isoDate) ? 'wfh' : log?.isOnsite ? 'field' : 'present';
    if (d.status === 'Holiday') return 'holiday';
    if (d.status === 'Day Off') return 'off';
    // Today is not over yet: no clock-in is not an absence until it is.
    if (d.isoDate === todayIso) return 'future';
    return 'absent';
  };
  const KIND: Record<Kind, { bg: string; fg: string }> = {
    present: { bg: '#DCFCE7', fg: '#16A34A' },
    late: { bg: '#FEF3C7', fg: '#D97706' },
    half: { bg: '#FEF3C7', fg: '#D97706' },
    leave: { bg: '#EDE9FE', fg: '#7C3AED' },
    wfh: { bg: '#DBEAFE', fg: '#1373E5' },
    field: { bg: '#DBEAFE', fg: '#1373E5' },
    missed: { bg: '#DC2626', fg: '#FFFFFF' },
    absent: { bg: '#FEE2E2', fg: '#DC2626' },
    off: { bg: '#F1F5F9', fg: '#94A3B8' },
    holiday: { bg: '#F1F5F9', fg: '#94A3B8' },
    future: { bg: '#FFFFFF', fg: '#CBD5E1' },
  };

  const rows = useMemo(() => days.map((d) => ({ ...d, kind: kindOf(d) })), [days, wfhDates]); // eslint-disable-line react-hooks/exhaustive-deps
  const past = rows.filter((d) => !d.isFuture && d.kind !== 'future');
  const count = (k: Kind) => past.filter((d) => d.kind === k).length;
  const nPresent = count('present') + count('wfh') + count('field');
  const nLate = count('late');
  const nHalf = count('half');
  const nMissed = count('missed');
  const nLeave = count('leave');
  const nOff = past.filter((d) => d.kind === 'off' || d.kind === 'holiday').length;
  const workingDaysMonth = rows.filter((d) => !d.isWeekend && !d.isHoliday).length;
  const minutesTotal = Math.round(totalHoursMonth * 60);
  const workedDays = past.filter((d) => (d.log as any)?.totalHours > 0).length;
  const avg = workedDays ? Math.round(minutesTotal / workedDays) : 0;
  const hhmm = (m: number) => `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`;

  const listFor = (f: typeof filter) => {
    const newest = [...past].reverse();
    if (f === 'action') return newest.filter((d) => d.kind === 'missed' || d.kind === 'late' || d.kind === 'half' || d.kind === 'absent');
    if (f === 'late') return newest.filter((d) => d.kind === 'late');
    if (f === 'half') return newest.filter((d) => d.kind === 'half');
    return newest;
  };
  const list = listFor(filter);
  const shown = showAll ? list : list.slice(0, 4);

  const lineFor = (d: any): { title: string; sub: string; badge?: string } => {
    const log: any = d.log;
    const t = log?.clockIn ? `${hm(log.clockIn)} – ${log.clockOut ? hm(log.clockOut) : '…'}` : '';
    const leaveName = d.leave?.leaveType?.name || 'Leave';
    switch (d.kind as Kind) {
      case 'missed': return { title: 'Missed out', sub: `${hm(log.clockIn)} – ${log.clockOut ? `auto ${hm(log.clockOut)}` : 'open'} · no clock-out`, badge: 'Fix' };
      case 'half': return d.leave
        ? { title: 'Half day · Leave', sub: `${leaveName} · ${(d.leave as any).halfDayPeriod === 'PM' ? 'afternoon' : 'morning'} off`, badge: 'Half day' }
        : { title: 'Half day', sub: `${t}${lateAfter ? ` · late > ${addMin(shift?.startTime, 60) || lateAfter}` : ''}`, badge: 'Half day' };
      case 'late': {
        const late = log?.clockIn && shift?.startTime ? (() => { const c = new Date(log.clockIn); const [h, m] = shift.startTime!.split(':').map(Number); return c.getHours() * 60 + c.getMinutes() - (h * 60 + m); })() : 0;
        return { title: 'Late', sub: `${t}${late > 0 ? ` · late by ${late}m` : ''}`, badge: 'Late' };
      }
      case 'leave': return { title: `Leave · ${leaveName}`, sub: d.leave?.reason && d.leave.reason !== 'Not specified' ? d.leave.reason : 'Approved leave', badge: 'Leave' };
      case 'wfh': return { title: 'Work from home', sub: t, badge: 'WFH' };
      case 'field': return { title: 'Field visit', sub: t, badge: 'Field' };
      case 'present': return { title: 'Present', sub: `${t}${log?.totalHours ? ` · ${hhmm(Math.round(log.totalHours * 60))}` : ''}` };
      case 'absent': return { title: 'Absent', sub: 'No attendance recorded', badge: 'Fix' };
      case 'holiday': return { title: d.holiday?.name || 'Holiday', sub: 'Company holiday' };
      default: return { title: 'Day off', sub: 'Weekly off' };
    }
  };

  const openDay = (d: any) => {
    if (d.isFuture) return;
    setSelectedDayData({ ...d, kind: d.kind, line: lineFor(d), shift });
    setShowDayDetailModal(true);
  };

  const firstDow = new Date(currentMonth.getFullYear(), currentMonth.getMonth(), 1).getDay();
  const cells: (any | null)[] = [...Array(firstDow).fill(null), ...rows];
  while (cells.length % 7) cells.push(null);
  const weeks: (any | null)[][] = [];
  for (let i = 0; i < cells.length; i += 7) weeks.push(cells.slice(i, i + 7));

  const monthTitle = currentMonth.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });

  return (
    <ScrollView
      style={m.screen}
      contentContainerStyle={m.content}
      showsVerticalScrollIndicator={false}
      refreshControl={<RefreshControl refreshing={isLoading} onRefresh={fetchData} colors={['#1373e5']} />}
    >
      {/* Blue header: back, total hours, month switcher, shift line */}
      <View style={[m.header, { paddingTop: insets.top + 14 }]}>
        <GradientBg />
        <View style={m.headTop}>
          {navigation.canGoBack() ? (
            <TouchableOpacity onPress={() => navigation.goBack()} hitSlop={10} style={m.backRow}>
              <ChevronLeft size={18} color="#FFFFFF" />
              <Text style={m.backText}>Back</Text>
            </TouchableOpacity>
          ) : (
            <TouchableOpacity onPress={onMenu} hitSlop={10} style={m.backRow}>
              <Menu size={20} color="#FFFFFF" />
            </TouchableOpacity>
          )}
          <Text style={m.crumb} numberOfLines={1}>Attendance  ›  <Text style={m.crumbHere}>My attendance</Text></Text>
          <View style={m.hoursPill}><Text style={m.hoursText}>{hhmm(minutesTotal)}</Text></View>
        </View>
        <View style={m.monthRow}>
          <TouchableOpacity style={m.arrow} onPress={handlePrevMonth} activeOpacity={0.8}><ChevronLeft size={20} color="#FFFFFF" /></TouchableOpacity>
          <View style={m.monthMid}>
            <Text style={m.monthTitle}>{monthTitle} <Text style={m.caret}>▾</Text></Text>
            <Text style={m.monthSub} numberOfLines={1}>
              {shift ? `${shift.name}${shift.startTime ? ` · ${shift.startTime}–${shift.endTime}` : ''} · ` : ''}{workingDaysMonth} working days
            </Text>
          </View>
          <TouchableOpacity style={m.arrow} onPress={handleNextMonth} activeOpacity={0.8}><ChevronRight size={20} color="#FFFFFF" /></TouchableOpacity>
        </View>
        <View style={{ marginTop: 14 }}><AttendanceChips active="/attendance" /></View>
      </View>

      {/* Summary card */}
      <View style={[m.card, m.summary]}>
        <View style={m.tiles}>
          {[
            { n: nPresent, l: 'Present', bg: '#DCFCE7', fg: '#16A34A' },
            { n: nLate, l: 'Late', bg: '#FEF3C7', fg: '#D97706' },
            { n: nHalf, l: 'Half day', bg: '#FEF3C7', fg: '#D97706' },
            { n: nMissed, l: 'Missed', bg: '#FEE2E2', fg: '#DC2626' },
          ].map((x) => (
            <View key={x.l} style={[m.tile, { backgroundColor: x.bg }]}>
              <Text style={[m.tileNum, { color: x.fg }]}>{x.n}</Text>
              <Text style={[m.tileLbl, { color: x.fg }]}>{x.l}</Text>
            </View>
          ))}
        </View>
        <View style={m.strip}>
          <Text style={[m.stripItem, { color: '#7C3AED' }]}>Leave {nLeave}</Text>
          <Text style={[m.stripItem, { color: '#1373E5' }]}>WFH {count('wfh')}</Text>
          <Text style={[m.stripItem, { color: '#1373E5' }]}>Field {count('field')}</Text>
          <Text style={[m.stripItem, { color: '#475569' }]}>Absent {count('absent')}</Text>
        </View>
        <Text style={m.foot}>Avg {hhmm(avg).replace(' ', '')}/day · {nOff} {nOff === 1 ? 'day' : 'days'} off{lateAfter ? ` · Late after ${lateAfter}` : ''}</Text>
      </View>

      {/* Calendar */}
      <View style={m.card}>
        <View style={m.calHead}>
          <Text style={m.cardTitle}>Calendar overview</Text>
          <Text style={m.hint}>Tap a day for details</Text>
        </View>
        <View style={m.legend}>
          {[['#16A34A', 'Present'], ['#D97706', 'Late/Half'], ['#7C3AED', 'Leave'], ['#1373E5', 'WFH/Field'], ['#DC2626', 'Missed']].map(([c, l]) => (
            <View key={l} style={m.legendItem}><View style={[m.legendDot, { backgroundColor: c }]} /><Text style={m.legendText}>{l}</Text></View>
          ))}
        </View>
        <View style={m.weekRow}>
          {['S', 'M', 'T', 'W', 'T', 'F', 'S'].map((w, i) => <Text key={i} style={m.dow}>{w}</Text>)}
        </View>
        {weeks.map((w, wi) => (
          <View key={wi} style={m.weekRow}>
            {w.map((d, di) => {
              if (!d) return <View key={di} style={m.cellEmpty} />;
              const k = KIND[d.kind as Kind];
              const isToday = d.isoDate === todayIso;
              return (
                <TouchableOpacity key={di} style={[m.cell, { backgroundColor: k.bg }, isToday && m.cellToday]} onPress={() => openDay(d)} activeOpacity={0.8} disabled={d.isFuture || d.kind === 'future'}>
                  <Text style={[m.cellText, { color: k.fg }]}>{d.dayStr}</Text>
                </TouchableOpacity>
              );
            })}
          </View>
        ))}
      </View>

      {/* Filter chips */}
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={m.chips}>
        {([
          ['action', `Needs action · ${listFor('action').length}`],
          ['late', `Late · ${nLate}`],
          ['half', `Half · ${nHalf}`],
          ['all', `All · ${past.length}`],
        ] as [typeof filter, string][]).map(([k, l]) => (
          <TouchableOpacity key={k} style={[m.chip, filter === k && m.chipOn]} onPress={() => { setFilter(k); setShowAll(false); }} activeOpacity={0.85}>
            <Text style={[m.chipText, filter === k && m.chipTextOn]}>{l}</Text>
          </TouchableOpacity>
        ))}
      </ScrollView>

      {/* Day list */}
      <View style={[m.card, m.listCard]}>
        {list.length === 0 ? (
          <Text style={m.empty}>{filter === 'action' ? 'Nothing needs action this month.' : 'No days here.'}</Text>
        ) : shown.map((d) => {
          const k = KIND[d.kind as Kind];
          const line = lineFor(d);
          const missed = d.kind === 'missed';
          const tileBg = missed ? '#FFFFFF' : k.bg;
          const tileFg = missed ? '#DC2626' : k.fg;
          return (
            <TouchableOpacity key={d.isoDate} style={[m.row, missed && m.rowMissed]} onPress={() => (line.badge === 'Fix' ? openRegularizeForDate(d.isoDate) : openDay(d))} activeOpacity={0.85}>
              <View style={[m.dateTile, { backgroundColor: missed ? 'transparent' : tileBg }]}>
                <Text style={[m.dateDow, { color: tileFg }]}>{d.date.toLocaleDateString('en-US', { weekday: 'short' })}</Text>
                <Text style={[m.dateNum, { color: tileFg }]}>{d.dayStr}</Text>
              </View>
              <View style={m.flex}>
                <Text style={m.rowTitle} numberOfLines={1}>{line.title}</Text>
                {!!line.sub && <Text style={m.rowSub} numberOfLines={1}>{line.sub}</Text>}
              </View>
              {line.badge === 'Fix' ? (
                <Text style={m.fix}>Fix</Text>
              ) : line.badge ? (
                <View style={[m.badge, { backgroundColor: d.kind === 'leave' || (d.kind === 'half' && d.leave) ? '#EDE9FE' : k.bg }]}>
                  <Text style={[m.badgeText, { color: d.kind === 'leave' || (d.kind === 'half' && d.leave) ? '#7C3AED' : k.fg }]}>{line.badge}</Text>
                </View>
              ) : null}
            </TouchableOpacity>
          );
        })}
        {list.length > 4 || filter !== 'all' ? (
          <TouchableOpacity onPress={() => (list.length > 4 && !showAll ? setShowAll(true) : (setFilter('all'), setShowAll(true)))} hitSlop={8}>
            <Text style={m.showAll}>
              {list.length > 4 && !showAll ? `Show all ${list.length} days ›` : `Show all ${past.length} days (${nPresent} Present · ${nOff} Day off) ›`}
            </Text>
          </TouchableOpacity>
        ) : null}
      </View>

      {/* My regularization requests (web: "My Regularizations") */}
      <TouchableOpacity onPress={() => setShowRegs((v) => !v)} hitSlop={8} style={m.regsLink}>
        <Text style={m.showAll}>{showRegs ? 'Hide' : 'My'} regularization requests ({sortedRegularizations.length}) {showRegs ? '˄' : '›'}</Text>
      </TouchableOpacity>
      {showRegs && (
        <View style={[m.card, m.listCard]}>
          {sortedRegularizations.length === 0 ? <Text style={m.empty}>No requests yet.</Text> : sortedRegularizations.map((reg: any) => {
            const st = String(reg.status || 'PENDING');
            const c = st === 'APPROVED' ? KIND.present : st === 'REJECTED' ? KIND.absent : KIND.late;
            const d = new Date(reg.date);
            return (
              <View key={reg.id} style={m.row}>
                <View style={[m.dateTile, { backgroundColor: '#F1F5F9' }]}>
                  <Text style={[m.dateDow, { color: '#64748B' }]}>{d.toLocaleDateString('en-US', { weekday: 'short' })}</Text>
                  <Text style={[m.dateNum, { color: '#0F172A' }]}>{d.getDate()}</Text>
                </View>
                <View style={m.flex}>
                  <Text style={m.rowTitle} numberOfLines={1}>{reg.proposedClockIn ? hm(reg.proposedClockIn) : '—'} – {reg.proposedClockOut ? hm(reg.proposedClockOut) : '—'}</Text>
                  <Text style={m.rowSub} numberOfLines={1}>{reg.reason}</Text>
                </View>
                <View style={[m.badge, { backgroundColor: c.bg }]}><Text style={[m.badgeText, { color: c.fg }]}>{st.charAt(0) + st.slice(1).toLowerCase()}</Text></View>
              </View>
            );
          })}
        </View>
      )}

      <RegularizationFormModal
        visible={showModal}
        initialDate={regularizeIsoDate}
        onClose={() => {
          setShowModal(false);
          setRegularizeIsoDate(null);
        }}
        onSuccess={() => setSuccessModalVisible(true)}
      />

      <DayDetailModal
        visible={showDayDetailModal}
        onClose={() => setShowDayDetailModal(false)}
        dayData={selectedDayData}
        onRegularize={(iso) => openRegularizeForDate(iso)}
      />

      <FeedbackModal
        visible={successModalVisible}
        type="success"
        title="Regularization Submitted"
        message="Your attendance regularization request has been sent for manager approval."
        onClose={() => setSuccessModalVisible(false)}
      />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#F8FAFC',
  },
  scrollContent: {
    padding: 16,
    paddingBottom: 110,
  },

  /* --- 1. HERO CARD --- */
  heroCard: {
    borderRadius: 24,
    overflow: 'hidden',
    marginBottom: 16,
    shadowColor: '#0F172A',
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.14,
    shadowRadius: 16,
    elevation: 5,
  },
  heroInner: {
    padding: 18,
  },
  heroTopRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 16,
  },
  monthPill: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(255, 255, 255, 0.12)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.2)',
    borderRadius: 14,
    paddingHorizontal: 6,
    paddingVertical: 4,
    gap: 8,
  },
  monthArrowBtn: {
    width: 28,
    height: 28,
    borderRadius: 9,
    backgroundColor: 'rgba(255, 255, 255, 0.12)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  monthTitleText: {
    fontSize: 13.5,
    fontWeight: '800',
    color: '#FFFFFF',
    minWidth: 82,
    textAlign: 'center',
  },
  heroRegBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: '#FFFFFF',
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 12,
  },
  heroRegBtnText: {
    fontSize: 12.5,
    fontWeight: '800',
    color: '#0F172A',
  },
  heroCenterRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-end',
    marginBottom: 16,
  },
  heroOverline: {
    fontSize: 10,
    fontWeight: '800',
    color: 'rgba(186, 230, 253, 0.85)',
    letterSpacing: 0.7,
    marginBottom: 2,
  },
  heroScoreRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 6,
  },
  heroBigScore: {
    fontSize: 30,
    fontWeight: '900',
    color: '#FFFFFF',
    fontVariant: ['tabular-nums'],
  },
  heroScoreSlash: {
    fontSize: 14,
    fontWeight: '700',
    color: '#BAE6FD',
  },
  heroHoursBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: 'rgba(255, 255, 255, 0.1)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.16)',
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 12,
  },
  heroHoursValue: {
    fontSize: 14,
    fontWeight: '900',
    color: '#FFFFFF',
  },
  heroHoursLabel: {
    fontSize: 11,
    fontWeight: '600',
    color: '#BAE6FD',
  },
  heroStatsStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(255, 255, 255, 0.1)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.14)',
    borderRadius: 16,
    paddingVertical: 10,
  },
  heroStatCol: {
    flex: 1,
    alignItems: 'center',
  },
  heroStatDivider: {
    width: 1,
    height: 24,
    backgroundColor: 'rgba(255, 255, 255, 0.15)',
  },
  heroStatValue: {
    fontSize: 16,
    fontWeight: '900',
    fontVariant: ['tabular-nums'],
  },
  heroStatLabel: {
    fontSize: 10,
    fontWeight: '700',
    color: 'rgba(224, 242, 254, 0.85)',
    marginTop: 1,
  },

  /* --- 2. CALENDAR STRIP CARD --- */
  calendarCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 22,
    paddingVertical: 14,
    marginBottom: 16,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    shadowColor: '#0F172A',
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.04,
    shadowRadius: 8,
    elevation: 2,
  },
  calendarCardHead: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 16,
    marginBottom: 10,
  },
  calendarCardTitle: {
    fontSize: 15,
    fontWeight: '800',
    color: '#0F172A',
  },
  calendarCardHint: {
    fontSize: 11.5,
    fontWeight: '500',
    color: '#94A3B8',
  },
  legendScroll: {
    paddingHorizontal: 16,
    gap: 8,
    paddingBottom: 12,
  },
  legendPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4.5,
    paddingHorizontal: 8.5,
    paddingVertical: 4,
    borderRadius: 999,
    borderWidth: 1,
  },
  legendText: {
    fontSize: 11,
    fontWeight: '700',
  },
  calendarStrip: {
    paddingHorizontal: 12,
    gap: 6,
  },
  dayCol: {
    alignItems: 'center',
    width: 44,
    paddingVertical: 8,
    borderRadius: 14,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#F1F5F9',
    gap: 3,
  },
  dayColToday: {
    backgroundColor: '#EFF6FF',
    borderColor: '#93C5FD',
  },
  dayName: {
    fontSize: 10,
    color: '#64748B',
    fontWeight: '700',
  },
  dayNameToday: {
    color: '#1D4ED8',
    fontWeight: '800',
  },
  dayStr: {
    fontSize: 14,
    color: '#0F172A',
    fontWeight: '800',
  },
  dayStrToday: {
    color: '#1373e5',
  },
  statusIndicator: {
    width: 24,
    height: 24,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 2,
  },

  /* --- 3. SEGMENTED BAR --- */
  segmentedBar: {
    flexDirection: 'row',
    backgroundColor: '#E2E8F0',
    borderRadius: 14,
    padding: 4,
    marginBottom: 14,
  },
  segmentBtn: {
    flex: 1,
    paddingVertical: 9,
    borderRadius: 11,
    alignItems: 'center',
  },
  segmentBtnActive: {
    backgroundColor: '#FFFFFF',
    shadowColor: '#0F172A',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.08,
    shadowRadius: 3,
    elevation: 2,
  },
  segmentBtnText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#64748B',
  },
  segmentBtnTextActive: {
    color: '#0F172A',
    fontWeight: '800',
  },

  /* --- 4. DAILY LOGS --- */
  logsSection: {
    gap: 10,
  },
  logCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    borderRadius: 18,
    padding: 12,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    gap: 12,
  },
  logDateBox: {
    width: 48,
    height: 52,
    borderRadius: 14,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    alignItems: 'center',
    justifyContent: 'center',
  },
  logDateBoxToday: {
    backgroundColor: '#EFF6FF',
    borderColor: '#93C5FD',
  },
  logDateNum: {
    fontSize: 16,
    fontWeight: '900',
    color: '#0F172A',
  },
  logDateNumToday: {
    color: '#1373e5',
  },
  logDateDay: {
    fontSize: 10,
    fontWeight: '700',
    color: '#64748B',
  },
  logDateDayToday: {
    color: '#1D4ED8',
  },
  logCenterCol: {
    flex: 1,
    gap: 5,
  },
  logStatusTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  logStatusBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 2.5,
    borderRadius: 999,
    borderWidth: 1,
  },
  logStatusText: {
    fontSize: 11,
    fontWeight: '800',
  },
  logHoursPill: {
    fontSize: 11.5,
    fontWeight: '800',
    color: '#0F172A',
    backgroundColor: '#F1F5F9',
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 6,
    overflow: 'hidden',
  },
  logTimesRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  logTimeValue: {
    fontSize: 12.5,
    fontWeight: '700',
    color: '#334155',
    fontVariant: ['tabular-nums'],
  },
  logTimeDash: {
    fontSize: 12,
    color: '#94A3B8',
    marginHorizontal: 2,
  },
  logMetaNote: {
    fontSize: 12,
    color: '#64748B',
    fontWeight: '500',
  },
  logFixBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#EFF6FF',
    borderWidth: 1,
    borderColor: '#BFDBFE',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 10,
  },
  logFixBtnText: {
    fontSize: 11.5,
    fontWeight: '800',
    color: '#1373e5',
  },

  /* --- REGULARIZATIONS --- */
  regSection: {
    gap: 10,
  },
  emptyReg: {
    padding: 28,
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    borderRadius: 20,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  emptyRegIconCircle: {
    width: 48,
    height: 48,
    borderRadius: 16,
    backgroundColor: '#EFF6FF',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 10,
  },
  emptyRegTitle: {
    fontSize: 15,
    fontWeight: '800',
    color: '#0F172A',
    marginBottom: 4,
  },
  emptyRegText: {
    color: '#64748B',
    fontSize: 12.5,
    textAlign: 'center',
    lineHeight: 18,
    marginBottom: 14,
  },
  emptyRegBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#1373e5',
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 12,
  },
  emptyRegBtnText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '800',
  },
  regCard: {
    backgroundColor: '#FFFFFF',
    padding: 16,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  regRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 10,
  },
  regDateGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  regDate: {
    fontSize: 14.5,
    fontWeight: '800',
    color: '#0F172A',
  },
  regStatusPill: {
    paddingHorizontal: 9,
    paddingVertical: 3.5,
    borderRadius: 999,
    borderWidth: 1,
  },
  regStatus: {
    fontSize: 10.5,
    fontWeight: '800',
  },
  regProposedTimesRow: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 8,
  },
  regProposedChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 8,
  },
  regProposedText: {
    fontSize: 11.5,
    fontWeight: '700',
    color: '#334155',
  },
  regReason: {
    fontSize: 13,
    color: '#475569',
    fontStyle: 'italic',
    lineHeight: 18,
  },
  skeletonTextSmall: {
    width: 24,
    height: 10,
    backgroundColor: '#E2E8F0',
    borderRadius: 4,
  },
  skeletonTextLarge: {
    width: 20,
    height: 16,
    backgroundColor: '#E2E8F0',
    borderRadius: 4,
    marginTop: 4,
  },
  skeletonCircle: {
    width: 24,
    height: 24,
    backgroundColor: '#E2E8F0',
    borderRadius: 12,
    marginTop: 4,
  },
});

const m = StyleSheet.create({
  flex: { flex: 1 },
  screen: { flex: 1, backgroundColor: '#F8FAFC' },
  content: { paddingHorizontal: 16, paddingBottom: 32 },
  header: {
    marginHorizontal: -16, paddingHorizontal: 20, paddingBottom: 84,
    borderBottomLeftRadius: 28, borderBottomRightRadius: 28, overflow: 'hidden', backgroundColor: '#0F5DBA',
  },
  crumb: { flex: 1, color: '#BFDBFE', fontSize: 12, fontWeight: '500', marginHorizontal: 10 },
  crumbHere: { color: '#FFFFFF' },
  headTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  backRow: { flexDirection: 'row', alignItems: 'center', gap: 2, height: 34 },
  backText: { color: '#FFFFFF', fontSize: 15, fontWeight: '500' },
  hoursPill: { borderWidth: 1, borderColor: 'rgba(255,255,255,0.45)', backgroundColor: 'rgba(255,255,255,0.12)', borderRadius: 999, paddingHorizontal: 12, paddingVertical: 5 },
  hoursText: { color: '#FFFFFF', fontSize: 13, fontWeight: '600' },
  monthRow: { flexDirection: 'row', alignItems: 'center', marginTop: 14, gap: 10 },
  arrow: { width: 40, height: 40, borderRadius: 20, borderWidth: 1, borderColor: 'rgba(255,255,255,0.4)', backgroundColor: 'rgba(255,255,255,0.12)', alignItems: 'center', justifyContent: 'center' },
  monthMid: { flex: 1, alignItems: 'center' },
  monthTitle: { color: '#FFFFFF', fontSize: 22, fontWeight: '700' },
  caret: { fontSize: 13, color: '#FFFFFF' },
  monthSub: { color: '#DBEAFE', fontSize: 12.5, marginTop: 4 },
  card: { backgroundColor: '#FFFFFF', borderRadius: 22, padding: 16, borderWidth: 1, borderColor: '#E2E8F0', marginTop: 14,
    shadowColor: '#0F172A', shadowOffset: { width: 0, height: 8 }, shadowOpacity: 0.05, shadowRadius: 16, elevation: 2 },
  summary: { marginTop: -64, gap: 12 },
  tiles: { flexDirection: 'row', gap: 8 },
  tile: { flex: 1, borderRadius: 14, paddingVertical: 10, alignItems: 'center' },
  tileNum: { fontSize: 20, fontWeight: '700' },
  tileLbl: { fontSize: 11.5, fontWeight: '500', marginTop: 2 },
  strip: { flexDirection: 'row', justifyContent: 'space-between', borderWidth: 1, borderColor: '#E2E8F0', borderRadius: 12, paddingVertical: 9, paddingHorizontal: 12 },
  stripItem: { fontSize: 12.5, fontWeight: '600' },
  foot: { fontSize: 12, color: '#94A3B8', textAlign: 'center' },
  calHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  cardTitle: { fontSize: 16, fontWeight: '700', color: '#0F172A' },
  hint: { fontSize: 12, color: '#94A3B8' },
  legend: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', marginTop: 12, marginBottom: 6 },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  legendDot: { width: 7, height: 7, borderRadius: 4 },
  legendText: { fontSize: 11, color: '#334155' },
  weekRow: { flexDirection: 'row', gap: 6, marginTop: 6 },
  dow: { flex: 1, textAlign: 'center', fontSize: 11.5, color: '#94A3B8' },
  cell: { flex: 1, aspectRatio: 1.05, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  cellEmpty: { flex: 1, aspectRatio: 1.05 },
  cellToday: { borderWidth: 1.5, borderColor: '#1373E5' },
  cellText: { fontSize: 14, fontWeight: '500' },
  chips: { gap: 8, marginTop: 16, paddingRight: 8 },
  chip: { borderWidth: 1, borderColor: '#E2E8F0', backgroundColor: '#FFFFFF', borderRadius: 999, paddingHorizontal: 14, paddingVertical: 7 },
  chipOn: { backgroundColor: '#1373E5', borderColor: '#1373E5' },
  chipText: { fontSize: 13, color: '#334155', fontWeight: '500' },
  chipTextOn: { color: '#FFFFFF' },
  listCard: { gap: 8, padding: 12 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, borderWidth: 1, borderColor: '#E2E8F0', borderRadius: 14, padding: 10, backgroundColor: '#FFFFFF' },
  rowMissed: { backgroundColor: '#FEE2E2', borderColor: '#FEE2E2' },
  dateTile: { width: 42, height: 44, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  dateDow: { fontSize: 10.5, fontWeight: '500' },
  dateNum: { fontSize: 16, fontWeight: '700' },
  rowTitle: { fontSize: 14, fontWeight: '600', color: '#0F172A' },
  rowSub: { fontSize: 12, color: '#64748B', marginTop: 2 },
  fix: { fontSize: 13, fontWeight: '600', color: '#DC2626', paddingHorizontal: 6 },
  badge: { borderRadius: 999, paddingHorizontal: 10, paddingVertical: 4 },
  badgeText: { fontSize: 11.5, fontWeight: '600' },
  showAll: { fontSize: 13, fontWeight: '600', color: '#1373E5', textAlign: 'center', paddingVertical: 6 },
  empty: { fontSize: 13, color: '#64748B', textAlign: 'center', paddingVertical: 12 },
  regsLink: { marginTop: 10 },
});
