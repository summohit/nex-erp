import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useFocusEffect } from '@react-navigation/native';
import { 
  View, Text, StyleSheet, ScrollView, TouchableOpacity, 
  TextInput, ActivityIndicator, RefreshControl, Alert, Animated, Modal
} from 'react-native';

const PulseSkeleton = ({ style }: { style: any }) => {
  const pulseAnim = React.useRef(new Animated.Value(0.5)).current;
  useEffect(() => {
    Animated.loop(
      Animated.sequence([
        Animated.timing(pulseAnim, { toValue: 1, duration: 800, useNativeDriver: true }),
        Animated.timing(pulseAnim, { toValue: 0.5, duration: 800, useNativeDriver: true })
      ])
    ).start();
  }, [pulseAnim]);
  return <Animated.View style={[style, { opacity: pulseAnim, backgroundColor: '#E2E8F0' }]} />;
};

import AppScreen from '../../components/AppScreen';
import { useNavigation } from '@react-navigation/native';
import BlueHeader from '../../components/BlueHeader';
import PayrollTabs from '../../components/PayrollTabs';
import AttendanceChips from '../../components/AttendanceChips';
import ClPayoutCard from './ClPayoutCard';
import { LeaveDetailSheet, BalanceSheet } from './LeaveSheets';
import GradientHero from '../../components/GradientHero';
import { ds, colors as dsColors, status as dsStatus, shadow as dsShadow } from '../../theme/ds';
import { TeamLeavePanel } from '../Team/TeamLeaveScreen';
import LeaveQuotaTab from './LeaveQuotaTab';
import WfhRequestSheet from './modals/WfhRequestSheet';
import { teamService, TeamLeaveRequest } from '../../api/teamService';
import { 
  Calendar, Clock, CheckCircle, XCircle, 
  FileText, Send, HeartPulse, Briefcase, Umbrella, Sparkles, Info, Trash2, AlertCircle,
  UploadCloud, Paperclip, X, ChevronDown,
  Pencil,
} from 'lucide-react-native';
import { useLeaveStore } from '../../store/leaveStore';
import { leaveService } from '../../api/leaveService';
import { apiClient } from '../../api/apiClient';
import { employeeService } from '../../api/employeeService';
import { attendanceService } from '../../api/attendanceService';
import { isRestDay } from '../../utils/weeklyOffs';
import { Calendar as RNCalendar } from 'react-native-calendars';
import { launchCamera, launchImageLibrary } from 'react-native-image-picker';
import FeedbackModal, { ModalType } from '../../components/FeedbackModal';
import TimesheetTab from './tabs/TimesheetTab';
import HolidaysTab from './tabs/HolidaysTab';
import ExpensesTab from './tabs/ExpensesTab';

const niceDate = (d: string) => new Date(`${d}T00:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });

export default function ESSScreen({ route }: any) {
  const { balances, requests, isLoading, isSubmitting, fetchLeaveData, submitLeaveRequest, cancelLeaveRequest } = useLeaveStore();
  const payrollGroup = route?.params?.group === 'payroll';
  const [mainTab, setMainTab] = useState<'timesheets' | 'leaves' | 'quota' | 'holidays' | 'expenses'>((route?.params?.initialTab as any) || 'timesheets');
  const [activeTab, setActiveTab] = useState<'requests' | 'balance' | 'apply' | 'team'>('requests');
  // Every leave type, so unpaid leave (Loss of Pay) can be applied for even
  // with no balance row: it has no limit, as on the web (1 Dec 2026).
  const [allTypes, setAllTypes] = useState<{ id: number; name: string; isPaid?: boolean }[]>([]);
  useEffect(() => { leaveService.getLeaveTypes().then(setAllTypes).catch(() => {}); }, []);
  const leavesScroll = useRef<any>(null);
  const segY = useRef(0);
  // Team leave sits here beside your own, for anyone with people under them.
  const [teamRows, setTeamRows] = useState<TeamLeaveRequest[] | null>(null);
  const [teamRefresh, setTeamRefresh] = useState(0);
  useEffect(() => {
    teamService.getTeamLeaveRequests().then(setTeamRows).catch(() => setTeamRows([]));
  }, [teamRefresh]);
  const hasTeam = (teamRows?.length ?? 0) > 0;
  const teamPending = teamRows?.filter((r) => r.status === 'PENDING').length ?? 0;

  useEffect(() => {
    if (route?.params?.initialTab) {
      setMainTab(route.params.initialTab);
    }
  }, [route?.params?.initialTab]);
  
  // Form State
  const [leaveTypeId, setLeaveTypeId] = useState<number | null>(null);
  const [typePickerOpen, setTypePickerOpen] = useState(false);
  const [wfhOpen, setWfhOpen] = useState(false);
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [reason, setReason] = useState('');
  const [attachedFile, setAttachedFile] = useState<{ name: string; size: string; url?: string } | null>(null);
  // Editing a pending request (as on the web): same form, saved with PUT /leaves/requests/:id.
  const navigation = useNavigation<any>();
  // Params stick to a tab screen between visits, so forget which menu we came
  // from when leaving: Payroll menu → Payroll tabs, anywhere else → Attendance tabs.
  useFocusEffect(useCallback(() => () => navigation.setParams({ group: undefined, initialTab: undefined }), [navigation]));
  const [editingId, setEditingId] = useState<number | null>(null);
  const [savingEdit, setSavingEdit] = useState(false);
  const [detailReq, setDetailReq] = useState<any>(null);
  const [balanceSel, setBalanceSel] = useState<any>(null);
  const [isUploading, setIsUploading] = useState(false);
  const [openStartPicker, setOpenStartPicker] = useState(false);
  const [openEndPicker, setOpenEndPicker] = useState(false);

  const [modalVisible, setModalVisible] = useState(false);
  const [modalConfig, setModalConfig] = useState<{
    title: string;
    message: string;
    type: ModalType;
    onConfirm?: () => void;
    confirmText?: string;
    showCancel?: boolean;
  }>({ title: '', message: '', type: 'error' });

  const showModal = (title: string, message: string, type: ModalType = 'error', onConfirm?: () => void, confirmText?: string, showCancel = false) => {
    setModalConfig({
      title,
      message,
      type,
      onConfirm,
      confirmText: confirmText || (type === 'success' ? 'OK' : 'Try Again'),
      showCancel
    });
    setModalVisible(true);
  };

  // Reload whenever this screen comes back into view, so changes made on the
  // web or from a notification show up without pulling down.
  useFocusEffect(
    useCallback(() => {
      fetchLeaveData();
      setTeamRefresh((k) => k + 1);
    }, [fetchLeaveData]),
  );

  const validateAndCalculateDays = (startStr: string, endStr: string) => {
    if (!startStr.trim() || !endStr.trim()) return null;
    
    const parseDate = (str: string) => {
      const parts = str.trim().split(/[-/.]/);
      if (parts.length === 3) {
        if (parts[0].length === 4) { // YYYY-MM-DD
          return new Date(parseInt(parts[0]), parseInt(parts[1]) - 1, parseInt(parts[2]));
        } else if (parts[2].length === 4) { // DD/MM/YYYY
          return new Date(parseInt(parts[2]), parseInt(parts[1]) - 1, parseInt(parts[0]));
        }
      }
      return new Date(str);
    };

    const s = parseDate(startStr);
    const e = parseDate(endStr);

    if (isNaN(s.getTime()) || isNaN(e.getTime())) return null;

    if (e.getTime() < s.getTime()) {
      return 'INVALID_RANGE';
    }

    const diffTime = Math.abs(e.getTime() - s.getTime());
    return Math.ceil(diffTime / (1000 * 60 * 60 * 24)) + 1;
  };

  const dayResult = validateAndCalculateDays(startDate, endDate);
  const isDateRangeInvalid = dayResult === 'INVALID_RANGE';
  const calendarDays = typeof dayResult === 'number' ? dayResult : null;

  // Half day (as on the web): single day only, and only for leave types that allow it.
  const [isHalfDay, setIsHalfDay] = useState(false);
  const [halfDayPeriod, setHalfDayPeriod] = useState<'AM' | 'PM'>('AM');
  const isWfh = (n?: string) => /work\s*from\s*home|wfh|remote/i.test(n || '');
  const typeRows = useMemo(() => {
    const rows: any[] = balances.filter((b) => !isWfh(b.leaveType?.name));
    for (const t of allTypes) {
      if (t.isPaid === false && !isWfh(t.name) && !rows.some((r) => r.leaveTypeId === t.id)) {
        const used = requests
          .filter((r: any) => (r.leaveTypeId ?? r.leaveType?.id) === t.id && r.status === 'APPROVED')
          .reduce((n: number, r: any) => n + (Number(r.days ?? r.totalDays) || 0), 0);
        rows.push({ id: `t-${t.id}`, leaveTypeId: t.id, leaveType: t, allocated: 0, used });
      }
    }
    return rows;
  }, [balances, allTypes, requests]);
  const unpaid = (b: any) => b?.leaveType?.isPaid === false;
  // 12 Dec 2026: pending requests count against the balance.
  const leftOf = (b: any) => (Number(b.allocated) || 0) - (Number(b.used) || 0) - (Number(b.pending) || 0);
  const leftText = (b: any) => (unpaid(b) ? 'No limit' : leftOf(b) <= 0 ? 'None left · apply Loss of Pay' : `${leftOf(b)} of ${b.allocated} days left${b.pending ? ` (${b.pending} pending)` : ''}`);
  const selectedBalance = typeRows.find((b) => b.leaveTypeId === leaveTypeId);
  /** Opens the Apply form (optionally with a type picked) and scrolls down to it. */
  const goApply = (typeId?: number) => {
    if (typeId) setLeaveTypeId(typeId);
    setActiveTab('apply');
    setTimeout(() => leavesScroll.current?.scrollTo({ y: Math.max(0, segY.current - 8), animated: true }), 120);
  };
  const halfDayAllowed = !!startDate && startDate === endDate && selectedBalance?.leaveType?.allowHalfDay !== false;
  useEffect(() => { if (!halfDayAllowed) setIsHalfDay(false); }, [halfDayAllowed]);

  // Working days, the server's rule: rest days (roster, then shift, then
  // branch) and holidays are not counted. Calendar days were shown before, so
  // Friday-Monday read "4 days" while the server charged 2.
  const [restCtx, setRestCtx] = useState<{ shiftDays: string | null; weeklyOffs: string | null; holidays: Set<string> } | null>(null);
  const [rosterOff, setRosterOff] = useState<Record<string, boolean>>({});
  useEffect(() => {
    Promise.allSettled([employeeService.getMyProfile(), attendanceService.getHolidays()]).then(([p, h]) => {
      const prof: any = p.status === 'fulfilled' ? p.value : null;
      const hol: any[] = h.status === 'fulfilled' ? (h.value || []) : [];
      setRestCtx({
        shiftDays: prof?.shift?.workingDays ?? null,
        weeklyOffs: prof?.branch ? (prof.branch.weeklyOffs ?? '') : null,
        holidays: new Set(hol.map((x: any) => String(x.date).slice(0, 10))),
      });
    });
  }, []);
  useEffect(() => {
    if (!startDate || !endDate || isDateRangeInvalid) return;
    apiClient.get('/attendance/roster-days/me', { params: { from: startDate, to: endDate } })
      .then(({ data }) => {
        const m: Record<string, boolean> = {};
        for (const r of (data || []) as { date: string; isDayOff: boolean }[]) m[String(r.date).slice(0, 10)] = r.isDayOff;
        setRosterOff(m);
      })
      .catch(() => setRosterOff({}));
  }, [startDate, endDate, isDateRangeInvalid]);
  const workingDays = (() => {
    if (calendarDays == null || !restCtx) return null;
    const [y, mo, d] = startDate.split('-').map(Number);
    let n = 0;
    for (let i = 0; i < calendarDays; i++) {
      const day = new Date(y, mo - 1, d + i);
      const key = `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, '0')}-${String(day.getDate()).padStart(2, '0')}`;
      const rest = isRestDay(day, rosterOff[key], restCtx.shiftDays, restCtx.weeklyOffs ?? '0');
      if (!rest && !restCtx.holidays.has(key)) n++;
    }
    return n;
  })();
  const calculatedDays = workingDays == null ? calendarDays : (isHalfDay && workingDays > 0 ? 0.5 : workingDays);
  const noWorkingDays = workingDays === 0;

  const handlePickAttachment = () => {
    Alert.alert(
      'Attach Image',
      'Select an image for your leave request:',
      [
        {
          text: 'Take a Photo',
          onPress: async () => {
            const result = await launchCamera({ mediaType: 'photo', quality: 0.8 });
            if (!result.didCancel && result.assets && result.assets.length > 0) {
              uploadSelectedFile(result.assets[0]);
            }
          }
        },
        {
          text: 'Choose from Gallery',
          onPress: async () => {
            const result = await launchImageLibrary({ mediaType: 'photo', quality: 0.8 });
            if (!result.didCancel && result.assets && result.assets.length > 0) {
              uploadSelectedFile(result.assets[0]);
            }
          }
        },
        { text: 'Cancel', style: 'cancel' }
      ]
    );
  };

  const uploadSelectedFile = async (asset: any) => {
    if (!asset.uri || !asset.fileName) return;
    setIsUploading(true);
    try {
      const url = await leaveService.uploadAttachment(asset.uri, asset.fileName, asset.type || 'image/jpeg');
      const sizeStr = asset.fileSize ? (asset.fileSize / 1024 / 1024).toFixed(2) + ' MB' : 'Unknown size';
      setAttachedFile({ name: asset.fileName, size: sizeStr, url });
    } catch (error) {
      showModal('Upload Failed', 'There was an error uploading the image.', 'error');
      console.error(error);
    } finally {
      setIsUploading(false);
    }
  };

  const resetForm = () => {
    setStartDate(''); setEndDate(''); setReason(''); setLeaveTypeId(null);
    setAttachedFile(null); setIsHalfDay(false); setEditingId(null);
  };

  const startEdit = (req: any) => {
    setEditingId(req.id);
    setLeaveTypeId(req.leaveTypeId);
    setStartDate(String(req.startDate).slice(0, 10));
    setEndDate(String(req.endDate).slice(0, 10));
    setReason(req.reason && req.reason !== 'Not specified' ? req.reason : '');
    setAttachedFile(req.attachmentUrl ? { name: 'Attached file', size: '', url: req.attachmentUrl } : null);
    setIsHalfDay(!!req.isHalfDay);
    if (req.halfDayPeriod === 'PM') setHalfDayPeriod('PM');
    setActiveTab('apply');
  };

  const handleSubmit = async () => {
    if (!leaveTypeId) {
      showModal('Leave Type Required', 'Please select a leave type before submitting.', 'error');
      return;
    }
    if (!startDate.trim() || !endDate.trim()) {
      showModal('Dates Required', 'Please provide both Start Date and End Date.', 'error');
      return;
    }
    if (isDateRangeInvalid) {
      showModal('Invalid Date Range', 'End Date cannot be earlier than Start Date.', 'error');
      return;
    }

    if (noWorkingDays) {
      showModal('No working days', 'These dates are all rest days or holidays for you, so there is nothing to apply for.', 'error');
      return;
    }

    if (editingId) {
      setSavingEdit(true);
      try {
        await apiClient.put(`/leaves/requests/${editingId}`, {
          startDate, endDate,
          reason: reason || 'Not specified',
          attachmentUrl: attachedFile?.url || undefined,
          isHalfDay, halfDayPeriod: isHalfDay ? halfDayPeriod : undefined,
        });
        showModal('Request Updated', 'Your leave request has been updated.', 'success');
        resetForm();
        setActiveTab('requests');
        fetchLeaveData();
      } catch (e: any) {
        const m = e?.response?.data?.message;
        showModal('Update Failed', (Array.isArray(m) ? m.join('\n') : m) || 'Could not update the request.', 'error');
      } finally { setSavingEdit(false); }
      return;
    }

    const success = await submitLeaveRequest({
      leaveTypeId,
      startDate,
      endDate,
      reason: reason || 'Not specified',
      attachmentUrl: attachedFile ? attachedFile.url : undefined,
      ...(isHalfDay ? { isHalfDay: true, halfDayPeriod } : {}),
    });

    if (success) {
      showModal('Request Submitted', 'Your leave request has been sent for approval.', 'success');
      setActiveTab('requests');
      setStartDate('');
      setEndDate('');
      setReason('');
      setLeaveTypeId(null);
      setAttachedFile(null);
      setIsHalfDay(false);
    } else {
      const errorMsg = useLeaveStore.getState().error;
      showModal('Request Failed', errorMsg || 'There was an error submitting your request.', 'error');
    }
  };

  const handleCancel = (requestId: number) => {
    showModal(
      'Cancel Leave Request',
      'Are you sure you want to cancel this pending leave request?',
      'error',
      async () => {
        setModalVisible(false);
        setTimeout(async () => {
          const success = await cancelLeaveRequest(requestId);
          if (success) {
            showModal('Request Cancelled', 'Your leave request has been successfully cancelled.', 'success');
          } else {
            const errorMsg = useLeaveStore.getState().error;
            showModal('Cancellation Failed', errorMsg || 'Could not cancel the request.', 'error');
          }
        }, 400);
      },
      'Cancel Request',
      true
    );
  };

  const getLeaveTypeTheme = (typeName: string) => {
    const lower = typeName.toLowerCase();
    if (lower.includes('sick') || lower.includes('sl')) {
      return { 
        accent: '#1373e5',
        bg: '#eff6ff',
        badgeBg: '#dbeafe',
        icon: HeartPulse,
        gradientStart: '#eff6ff'
      };
    } else if (lower.includes('earned') || lower.includes('el') || lower.includes('paid')) {
      return { 
        accent: '#6366F1', 
        bg: '#EEF2FF', 
        badgeBg: '#E0E7FF', 
        icon: Briefcase,
        gradientStart: '#F5F7FF'
      };
    } else {
      return { 
        accent: '#10B981', 
        bg: '#ECFDF5', 
        badgeBg: '#D1FAE5', 
        icon: Umbrella,
        gradientStart: '#F4FBF7'
      };
    }
  };

  const getStatusStyle = (status: string) => {
    switch (status) {
      case 'APPROVED':
        return { bg: dsStatus.success.bg, text: dsStatus.success.strong, border: dsStatus.success.border, icon: CheckCircle, label: 'Approved' };
      case 'REJECTED':
        return { bg: dsStatus.danger.bg, text: dsStatus.danger.strong, border: dsStatus.danger.border, icon: XCircle, label: 'Rejected' };
      case 'CANCELLED':
        return { bg: dsStatus.neutral.bg, text: dsStatus.neutral.fg, border: dsStatus.neutral.border, icon: XCircle, label: 'Cancelled' };
      default:
        return { bg: dsStatus.warning.bg, text: dsStatus.warning.fg, border: dsStatus.warning.border, icon: Clock, label: 'Pending' };
    }
  };

  /** Hero figures: days left across all leave types, and requests by status. */
  const leaveTotals = {
    allocated: balances.filter((b) => !unpaid(b)).reduce((n, b) => n + (Number(b.allocated) || 0), 0),
    used: balances.filter((b) => !unpaid(b)).reduce((n, b) => n + (Number(b.used) || 0), 0),
    left: balances.filter((b) => !unpaid(b)).reduce((n, b) => n + ((Number(b.allocated) || 0) - (Number(b.used) || 0)), 0),
    pending: requests.filter((r) => r.status === 'PENDING').length,
    approved: requests.filter((r) => r.status === 'APPROVED').length,
    rejected: requests.filter((r) => r.status === 'REJECTED').length,
  };

  const calculateDays = (start: string, end: string) => {
    if (!start || !end) return null;
    const s = new Date(start);
    const e = new Date(end);
    if (isNaN(s.getTime()) || isNaN(e.getTime())) return null;
    const diffTime = Math.abs(e.getTime() - s.getTime());
    const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24)) + 1;
    return diffDays;
  };

  return (
    <AppScreen showBottomNav={false} hideHeader>
      {({ openDrawer }) => (
      <>
      <WfhRequestSheet visible={wfhOpen} onClose={() => setWfhOpen(false)} />
      <LeaveDetailSheet req={detailReq} balances={balances} onClose={() => setDetailReq(null)} />
      <BalanceSheet balance={balanceSel} requests={requests.map((r: any) => ({ ...r, days: r.isHalfDay ? 0.5 : (r.totalDays ?? calculateDays(r.startDate, r.endDate)) }))} onClose={() => setBalanceSel(null)} />
      {/* Blue header like the Dashboard (7 Dec 2026), with the section tabs inside it. */}
      {(mainTab === 'holidays' || mainTab === 'expenses' || mainTab === 'quota') && (
        <BlueHeader
          back
          crumb={payrollGroup ? 'Payroll & Expenses' : 'Attendance'}
          title={({ holidays: 'Holidays', expenses: 'Expenses', quota: 'Leave Quota' } as Record<string, string>)[mainTab]}
          subtitle={({ quota: 'Leave quota by type', holidays: 'Company holidays', expenses: 'Claims and receipts' } as Record<string, string>)[mainTab]}
          onMenu={openDrawer}
          overlap={false}
          bleed={0}
        >
          {payrollGroup
            ? <PayrollTabs active="expenses" />
            : <AttendanceChips active={({ holidays: '/attendance/holidays', expenses: '/payroll/expenses', quota: '/attendance/leave-quota' } as Record<string, string>)[mainTab]} />}
        </BlueHeader>
      )}
      {mainTab === 'leaves' && <BlueHeader
        title={mainTab === 'leaves' ? 'Leaves' : 'Attendance'}
        subtitle={({ timesheets: 'Your days and hours', leaves: 'Balances and requests', quota: 'Leave quota by type', holidays: 'Company holidays', expenses: 'Claims and receipts' } as Record<string, string>)[mainTab]}
        onMenu={openDrawer}
        overlap={false}
        bleed={0}
      >
        <AttendanceChips active="/attendance/leaves" />
      </BlueHeader>}

      <View style={styles.content}>
        {mainTab === 'timesheets' && (
          <TimesheetTab onMenu={openDrawer} />
        )}

        {mainTab === 'holidays' && (
          <ScrollView
            style={styles.tabScrollView}
            contentContainerStyle={styles.scrollContentContainer}
            showsVerticalScrollIndicator={false}
          >
            <HolidaysTab />
          </ScrollView>
        )}

        {mainTab === 'expenses' && (
          <ExpensesTab />
        )}

        {mainTab === 'quota' && <LeaveQuotaTab />}

        {mainTab === 'leaves' && (
          <ScrollView
            ref={leavesScroll}
            style={styles.tabScrollView}
            contentContainerStyle={styles.scrollContentContainer}
            showsVerticalScrollIndicator={false}
            refreshControl={<RefreshControl refreshing={isLoading} onRefresh={() => { fetchLeaveData(); setTeamRefresh((k) => k + 1); }} colors={['#1373e5']} />}
          >
            <View>
              {/* --- Hero: days left this year (Timesheet design system) --- */}
              <View style={{ paddingHorizontal: 16, paddingTop: 4 }}>
                <View style={styles.sumCard}>
                  <View style={styles.sumTop}>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.sumLabel}>Leave available</Text>
                      <Text style={styles.sumValue}>{leaveTotals.left}<Text style={styles.sumUnit}>  / {leaveTotals.allocated} days</Text></Text>
                    </View>
                    <TouchableOpacity style={styles.sumBtnGhost} onPress={() => setWfhOpen(true)} activeOpacity={0.85}>
                      <Text style={styles.sumBtnGhostText}>WFH</Text>
                    </TouchableOpacity>
                    <TouchableOpacity style={styles.sumBtn} onPress={() => goApply()} activeOpacity={0.85}>
                      <Calendar size={14} color="#FFFFFF" />
                      <Text style={styles.sumBtnText}>Apply</Text>
                    </TouchableOpacity>
                  </View>
                  <View style={styles.sumStats}>
                    {[
                      { label: 'Used', value: leaveTotals.used, color: '#0F172A' },
                      { label: 'Pending', value: leaveTotals.pending, color: '#B45309' },
                      { label: 'Approved', value: leaveTotals.approved, color: '#15803D' },
                      { label: 'Rejected', value: leaveTotals.rejected, color: '#B91C1C' },
                    ].map((x) => (
                      <View key={x.label} style={styles.sumStat}>
                        <Text style={[styles.sumStatNum, { color: x.color }]}>{x.value}</Text>
                        <Text style={styles.sumStatLbl}>{x.label}</Text>
                      </View>
                    ))}
                  </View>
                </View>

                <ClPayoutCard />

                {/* --- Segmented control --- */}
                <View style={ds.segmented} onLayout={(e) => { segY.current = e.nativeEvent.layout.y; }}>
                  {([
                    { key: 'requests', label: 'Requests' },
                    { key: 'balance', label: 'Balance' },
                    { key: 'apply', label: 'Apply' },
                    ...(hasTeam ? [{ key: 'team', label: `Team${teamPending ? ` (${teamPending})` : ''}` }] : []),
                  ] as { key: typeof activeTab; label: string }[]).map((t) => (
                    <TouchableOpacity
                      key={t.key}
                      style={[ds.segment, activeTab === t.key && ds.segmentActive]}
                      onPress={() => setActiveTab(t.key)}
                      activeOpacity={0.85}
                    >
                      <Text style={[ds.segmentText, activeTab === t.key && ds.segmentTextActive]}>{t.label}</Text>
                    </TouchableOpacity>
                  ))}
                </View>
              </View>

        {/* --- Tab Content --- */}
        {activeTab === 'team' ? (
          <TeamLeavePanel refreshKey={teamRefresh} onLoaded={setTeamRows} />
        ) : activeTab === 'balance' ? (
          <View style={styles.balList}>
            {isLoading && typeRows.length === 0 ? (
              <><PulseSkeleton style={styles.lvSkeletonRow} /><PulseSkeleton style={styles.lvSkeletonRow} /></>
            ) : typeRows.length === 0 ? (
              <View style={styles.lvBalanceEmpty}><Info size={16} color={dsColors.textFaint} /><Text style={ds.sectionHint}>No leave allotted yet</Text></View>
            ) : typeRows.map((b) => {
              const theme = getLeaveTypeTheme(b.leaveType.name);
              const Icon = theme.icon;
              const free = unpaid(b);
              const left = b.allocated - b.used;
              const pct = !free && b.allocated > 0 ? Math.min(100, Math.max(0, (b.used / b.allocated) * 100)) : 0;
              return (
                <TouchableOpacity key={b.id} style={styles.balRow} activeOpacity={0.85} onPress={() => (typeof b.id === 'number' ? setBalanceSel(b) : goApply(b.leaveTypeId))}>
                  <View style={[styles.balIcon, { backgroundColor: theme.bg }]}><Icon size={16} color={theme.accent} /></View>
                  <View style={{ flex: 1, gap: 4 }}>
                    <View style={styles.balTop}>
                      <Text style={styles.balName} numberOfLines={1}>{b.leaveType.name}</Text>
                      {free && <View style={styles.balTag}><Text style={styles.balTagText}>Unpaid</Text></View>}
                    </View>
                    {free ? (
                      <Text style={styles.balSub}>{b.used} used this year · deducted from pay</Text>
                    ) : (
                      <>
                        <View style={styles.lvTrack}><View style={[styles.lvFill, { width: `${pct}%`, backgroundColor: theme.accent }]} /></View>
                        <Text style={styles.balSub}>{b.used} used of {b.allocated}</Text>
                      </>
                    )}
                  </View>
                  <View style={styles.balRight}>
                    <Text style={[styles.balLeft, free ? { color: '#1373E5', fontSize: 13 } : left <= 0 ? { color: '#B91C1C' } : null]}>{free ? 'No limit' : left}</Text>
                    {!free && <Text style={styles.balLeftLbl}>left</Text>}
                    <TouchableOpacity style={styles.balApply} onPress={() => goApply(b.leaveTypeId)} hitSlop={6}>
                      <Text style={styles.balApplyText}>Apply</Text>
                    </TouchableOpacity>
                  </View>
                </TouchableOpacity>
              );
            })}
          </View>
        ) : activeTab === 'requests' ? (
          <View style={styles.lvList}>
            {isLoading && requests.length === 0 ? (
              <>
                <PulseSkeleton style={styles.lvSkeletonRow} />
                <PulseSkeleton style={styles.lvSkeletonRow} />
                <PulseSkeleton style={styles.lvSkeletonRow} />
              </>
            ) : requests.length === 0 ? (
              <View style={ds.empty}>
                <View style={ds.emptyIcon}>
                  <FileText size={22} color={dsColors.primary} />
                </View>
                <Text style={ds.emptyTitle}>No leave requests yet</Text>
                <Text style={ds.emptyText}>When you apply for leave, it shows here with its approval status.</Text>
                <TouchableOpacity style={ds.primaryButton} onPress={() => setActiveTab('apply')} activeOpacity={0.85}>
                  <Calendar size={14} color="#FFFFFF" />
                  <Text style={ds.primaryButtonText}>Apply for leave</Text>
                </TouchableOpacity>
              </View>
            ) : (
              requests.map((req) => {
                const st = getStatusStyle(req.status);
                const StatusIcon = st.icon;
                const days = calculateDays(req.startDate, req.endDate);
                const start = new Date(req.startDate);
                const end = new Date(req.endDate);
                const sameDay = start.toDateString() === end.toDateString();
                const fmt = (d: Date) => d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
                const rejection = req.rejectionReason || (req as any).rejection_reason;

                return (
                  <TouchableOpacity key={req.id} style={[ds.listCard, styles.lvRequestCard]} activeOpacity={0.85} onPress={() => setDetailReq({ ...req, days: (req as any).isHalfDay ? 0.5 : ((req as any).totalDays ?? days) })}>
                    <View style={styles.lvRequestTop}>
                      <View style={ds.dateBox}>
                        <Text style={ds.dateBoxNum}>{start.getDate()}</Text>
                        <Text style={ds.dateBoxDay}>{start.toLocaleDateString('en-IN', { month: 'short' }).toUpperCase()}</Text>
                      </View>
                      <View style={styles.lvRequestCenter}>
                        <View style={styles.lvRequestTitleRow}>
                          <Text style={styles.lvRequestTitle} numberOfLines={1}>{req.leaveType.name}</Text>
                          <View style={[ds.pill, { backgroundColor: st.bg, borderColor: st.border }]}>
                            <StatusIcon size={11} color={st.text} />
                            <Text style={[ds.pillText, { color: st.text }]}>{st.label}</Text>
                          </View>
                        </View>
                        <View style={styles.lvRequestMetaRow}>
                          <Text style={styles.lvRequestDates}>{sameDay ? fmt(start) : `${fmt(start)} – ${fmt(end)}`}</Text>
                          {!!days && <Text style={styles.lvDaysPill}>{days} {days === 1 ? 'day' : 'days'}</Text>}
                        </View>
                      </View>
                    </View>

                    {!!req.reason && <Text style={styles.lvReason} numberOfLines={2}>“{req.reason}”</Text>}

                    {req.status === 'REJECTED' && !!rejection && (
                      <View style={styles.lvRejection}>
                        <AlertCircle size={13} color={dsStatus.danger.strong} />
                        <Text style={styles.lvRejectionText}>{rejection}</Text>
                      </View>
                    )}

                    <View style={styles.lvRequestFooter}>
                      <View style={ds.chip}>
                        <Clock size={11} color={dsColors.textMuted} />
                        <Text style={ds.chipText}>
                          Applied {new Date(req.createdAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}
                        </Text>
                      </View>
                      {req.status === 'PENDING' && (
                        <View style={{ flexDirection: 'row', gap: 8 }}>
                          <TouchableOpacity style={ds.softButton} onPress={() => startEdit(req)} activeOpacity={0.7}>
                            <Pencil size={12} color={dsColors.primary} />
                            <Text style={ds.softButtonText}>Edit</Text>
                          </TouchableOpacity>
                          <TouchableOpacity style={ds.softButton} onPress={() => handleCancel(req.id)} activeOpacity={0.7}>
                            <Trash2 size={12} color={dsColors.primary} />
                            <Text style={ds.softButtonText}>Cancel</Text>
                          </TouchableOpacity>
                        </View>
                      )}
                    </View>
                  </TouchableOpacity>
                );
              })
            )}
          </View>
        ) : (
          <View style={styles.formContainer}>
            {!!editingId && (
              <View style={styles.editBanner}>
                <Pencil size={14} color="#1373E5" />
                <Text style={styles.editBannerText}>Editing your pending request. The leave type can't be changed; cancel and apply again for a different type.</Text>
                <TouchableOpacity onPress={() => { resetForm(); setActiveTab('requests'); }} hitSlop={8}><Text style={styles.editBannerLink}>Stop</Text></TouchableOpacity>
              </View>
            )}
            {/* Step 1: Select Leave Type */}
            <View style={styles.formSection}>
              <View style={styles.stepHead}><View style={styles.stepBadge}><Text style={styles.stepBadgeText}>1</Text></View><Text style={styles.formSectionTitle}>Leave type</Text></View>
              {(() => {
                const sel = typeRows.find((b) => b.leaveTypeId === leaveTypeId);
                const theme = sel ? getLeaveTypeTheme(sel.leaveType.name) : null;
                const Icon = theme?.icon;
                return (
                  <TouchableOpacity
                    style={[styles.typeChip, sel && theme && { borderColor: theme.accent, backgroundColor: theme.bg }]}
                    onPress={() => (!editingId && setTypePickerOpen(true))}
                    activeOpacity={0.75}
                  >
                    <View style={[styles.typeChipIconBox, { backgroundColor: sel ? '#FFFFFF' : '#F1F5F9' }]}>
                      {Icon ? <Icon size={16} color={theme!.accent} /> : <FileText size={16} color="#64748B" />}
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text style={[styles.typeChipTitle, sel && theme && { color: theme.accent }]}>
                        {sel ? sel.leaveType.name : 'Choose a leave type'}
                      </Text>
                      <Text style={styles.typeChipSub}>
                        {sel ? (unpaid(sel) ? 'No limit · deducted from pay' : leftText(sel)) : `${typeRows.length} types available`}
                      </Text>
                    </View>
                    <ChevronDown size={18} color="#94A3B8" />
                  </TouchableOpacity>
                );
              })()}

              <Modal visible={typePickerOpen} transparent animationType="slide" onRequestClose={() => setTypePickerOpen(false)}>
                <TouchableOpacity style={styles.typeSheetBackdrop} activeOpacity={1} onPress={() => setTypePickerOpen(false)} />
                <View style={styles.typeSheet}>
                  <View style={styles.typeSheetGrabber} />
                  <View style={styles.calendarModalHead}>
                    <Text style={styles.calendarModalTitle}>Select leave type</Text>
                    <TouchableOpacity onPress={() => setTypePickerOpen(false)} style={styles.calendarModalClose}>
                      <X size={16} color="#64748B" />
                    </TouchableOpacity>
                  </View>
                  <ScrollView style={styles.typeSheetList} contentContainerStyle={styles.typeGrid}>
                    {typeRows.map((b) => {
                      const isSelected = leaveTypeId === b.leaveTypeId;
                      const theme = getLeaveTypeTheme(b.leaveType.name);
                      const Icon = theme.icon;
                      const left = leftOf(b);
                      return (
                        <TouchableOpacity
                          key={b.id}
                          style={[styles.typeChip, isSelected && { borderColor: theme.accent, backgroundColor: theme.bg }]}
                          onPress={() => { setLeaveTypeId(b.leaveTypeId); setTypePickerOpen(false); }}
                          activeOpacity={0.75}
                        >
                          <View style={[styles.typeChipIconBox, { backgroundColor: isSelected ? '#FFFFFF' : theme.bg }]}>
                            <Icon size={16} color={theme.accent} />
                          </View>
                          <View style={{ flex: 1 }}>
                            <Text style={[styles.typeChipTitle, isSelected && { color: theme.accent }]}>{b.leaveType.name}</Text>
                            <Text style={[styles.typeChipSub, !unpaid(b) && left <= 0 ? { color: '#B91C1C' } : null]}>{unpaid(b) ? 'No limit · deducted from pay' : leftText(b)}</Text>
                          </View>
                          {isSelected && <CheckCircle size={18} color={theme.accent} />}
                        </TouchableOpacity>
                      );
                    })}
                  </ScrollView>
                </View>
              </Modal>
            </View>
            {/* Step 2: Choose Dates */}
            <View style={styles.formSection}>
              <View style={styles.dateSectionHeader}>
                <View style={[styles.stepHead, { flex: 1 }]}><View style={styles.stepBadge}><Text style={styles.stepBadgeText}>2</Text></View><Text style={styles.formSectionTitle}>Dates</Text></View>
                {calculatedDays != null && (
                  <View style={[styles.calculatedDaysBadge, noWorkingDays && styles.zeroDaysBadge]}>
                    <Sparkles size={12} color={noWorkingDays ? dsStatus.danger.strong : '#1373e5'} />
                    <Text style={[styles.calculatedDaysText, noWorkingDays && { color: dsStatus.danger.strong }]}>
                      {isHalfDay && !noWorkingDays ? 'Half day' : `${calculatedDays} working ${calculatedDays === 1 ? 'day' : 'days'}`}
                    </Text>
                  </View>
                )}
              </View>

              <View style={styles.dateRow}>
                <View style={styles.dateField}>
                  <Text style={styles.inputLabel}>From</Text>
                  <TouchableOpacity 
                    style={[styles.inputWrapper, isDateRangeInvalid && styles.inputWrapperError]}
                    onPress={() => setOpenStartPicker(true)}
                    activeOpacity={0.7}
                  >
                    <Calendar size={16} color={isDateRangeInvalid ? dsStatus.danger.strong : "#94A3B8"} style={styles.inputIcon} />
                    <Text style={[styles.textInput, !startDate && { color: '#94A3B8' }]}>
                      {startDate ? niceDate(startDate) : "Pick a date"}
                    </Text>
                  </TouchableOpacity>
                  <Modal
                    visible={openStartPicker}
                    transparent={true}
                    animationType="fade"
                    onRequestClose={() => setOpenStartPicker(false)}
                  >
                    <TouchableOpacity 
                      style={styles.modalOverlay} 
                      activeOpacity={1} 
                      onPressOut={() => setOpenStartPicker(false)}
                    >
                      <View style={styles.modalCalendarBox}>
                        <View style={styles.calendarModalHead}>
                          <Text style={styles.calendarModalTitle}>Select Start Date</Text>
                          <TouchableOpacity onPress={() => setOpenStartPicker(false)} style={styles.calendarModalClose}>
                            <X size={16} color="#64748B" />
                          </TouchableOpacity>
                        </View>
                        <RNCalendar
                          current={startDate || undefined}
                          onDayPress={(day: any) => {
                            setStartDate(day.dateString);
                            setOpenStartPicker(false);
                          }}
                          theme={{
                            todayTextColor: '#1373e5',
                            selectedDayBackgroundColor: '#1373e5',
                            arrowColor: '#1373e5',
                            textDayFontWeight: '600',
                            textMonthFontWeight: '800',
                          }}
                        />
                      </View>
                    </TouchableOpacity>
                  </Modal>
                </View>

                <View style={styles.dateField}>
                  <Text style={styles.inputLabel}>To</Text>
                  <TouchableOpacity 
                    style={[styles.inputWrapper, isDateRangeInvalid && styles.inputWrapperError]}
                    onPress={() => setOpenEndPicker(true)}
                    activeOpacity={0.7}
                  >
                    <Calendar size={16} color={isDateRangeInvalid ? dsStatus.danger.strong : "#94A3B8"} style={styles.inputIcon} />
                    <Text style={[styles.textInput, !endDate && { color: '#94A3B8' }]}>
                      {endDate ? niceDate(endDate) : "Pick a date"}
                    </Text>
                  </TouchableOpacity>
                  <Modal
                    visible={openEndPicker}
                    transparent={true}
                    animationType="fade"
                    onRequestClose={() => setOpenEndPicker(false)}
                  >
                    <TouchableOpacity 
                      style={styles.modalOverlay} 
                      activeOpacity={1} 
                      onPressOut={() => setOpenEndPicker(false)}
                    >
                      <View style={styles.modalCalendarBox}>
                        <View style={styles.calendarModalHead}>
                          <Text style={styles.calendarModalTitle}>Select End Date</Text>
                          <TouchableOpacity onPress={() => setOpenEndPicker(false)} style={styles.calendarModalClose}>
                            <X size={16} color="#64748B" />
                          </TouchableOpacity>
                        </View>
                        <RNCalendar
                          current={endDate || startDate || undefined}
                          minDate={startDate || undefined}
                          onDayPress={(day: any) => {
                            setEndDate(day.dateString);
                            setOpenEndPicker(false);
                          }}
                          theme={{
                            todayTextColor: '#1373e5',
                            selectedDayBackgroundColor: '#1373e5',
                            arrowColor: '#1373e5',
                            textDayFontWeight: '600',
                            textMonthFontWeight: '800',
                          }}
                        />
                      </View>
                    </TouchableOpacity>
                  </Modal>
                </View>
              </View>

              {/* Inline Date Validation Error */}
              {isDateRangeInvalid && (
                <View style={styles.dateErrorBanner}>
                  <AlertCircle size={14} color={dsStatus.danger.strong} />
                  <Text style={styles.dateErrorText}>End Date cannot be earlier than Start Date</Text>
                </View>
              )}

              {/* Rest days and holidays are not counted (server rule) */}
              {!isDateRangeInvalid && noWorkingDays && (
                <View style={styles.dateErrorBanner}>
                  <AlertCircle size={14} color={dsStatus.danger.strong} />
                  <Text style={styles.dateErrorText}>These dates are your rest days or holidays: 0 working days to apply for.</Text>
                </View>
              )}
              {!isDateRangeInvalid && !noWorkingDays && workingDays != null && calendarDays != null && workingDays < calendarDays && (
                <Text style={styles.restNote}>
                  {calendarDays - workingDays} rest {calendarDays - workingDays === 1 ? 'day or holiday is' : 'days or holidays are'} not counted.
                </Text>
              )}

              {/* Half day: same start and end date, leave type allows it (as on the web) */}
              {halfDayAllowed && !noWorkingDays && (
                <View style={styles.halfCard}>
                  <TouchableOpacity style={styles.halfToggle} onPress={() => setIsHalfDay((v) => !v)} activeOpacity={0.8}>
                    <View style={[styles.halfCheck, isHalfDay && styles.halfCheckOn]}>
                      {isHalfDay && <CheckCircle size={14} color="#FFFFFF" />}
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.halfTitle}>Half day</Text>
                      <Text style={styles.halfSub}>Counts as 0.5 day</Text>
                    </View>
                  </TouchableOpacity>
                  {isHalfDay && (
                    <View style={styles.halfPeriods}>
                      {(['AM', 'PM'] as const).map((p) => (
                        <TouchableOpacity
                          key={p}
                          style={[styles.halfPeriod, halfDayPeriod === p && styles.halfPeriodOn]}
                          onPress={() => setHalfDayPeriod(p)}
                          activeOpacity={0.8}
                        >
                          <Text style={[styles.halfPeriodText, halfDayPeriod === p && styles.halfPeriodTextOn]}>
                            {p === 'AM' ? 'Morning session' : 'Afternoon session'}
                          </Text>
                        </TouchableOpacity>
                      ))}
                    </View>
                  )}
                </View>
              )}
            </View>

            {/* Step 3: Provide Reason (Optional) */}
            <View style={styles.formSection}>
              <View style={styles.stepHead}><View style={styles.stepBadge}><Text style={styles.stepBadgeText}>3</Text></View><Text style={styles.formSectionTitle}>Reason</Text><Text style={styles.stepOptional}>Optional</Text></View>
              <View style={[styles.inputWrapper, styles.textAreaWrapper]}>
                <TextInput 
                  style={[styles.textInput, styles.textAreaInput]} 
                  placeholder="Additional details..."
                  placeholderTextColor="#94A3B8"
                  multiline
                  numberOfLines={4}
                  textAlignVertical="top"
                  value={reason}
                  onChangeText={setReason}
                />
              </View>
            </View>

            {/* Step 4: Attachment Upload (Optional) */}
            <View style={styles.formSection}>
              <View style={styles.stepHead}><View style={styles.stepBadge}><Text style={styles.stepBadgeText}>4</Text></View><Text style={styles.formSectionTitle}>Attachment</Text><Text style={styles.stepOptional}>Optional</Text></View>
              
              {!attachedFile ? (
                <TouchableOpacity 
                  style={styles.dropzoneContainer} 
                  onPress={handlePickAttachment}
                  activeOpacity={0.75}
                  disabled={isUploading}
                >
                  <View style={styles.dropzoneIconBox}>
                    {isUploading ? <ActivityIndicator color="#1373e5" size="small" /> : <UploadCloud size={18} color="#1373e5" />}
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.dropzoneTitle}>{isUploading ? 'Uploading…' : 'Add a photo or document'}</Text>
                    <Text style={styles.dropzoneSub}>JPG or PNG, up to 5 MB</Text>
                  </View>
                </TouchableOpacity>
              ) : (
                <View style={styles.attachmentCard}>
                  <View style={styles.attachmentIconBox}>
                    <Paperclip size={18} color="#1373e5" />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.attachmentName} numberOfLines={1}>{attachedFile.name}</Text>
                    <Text style={styles.attachmentSize}>{attachedFile.size}</Text>
                  </View>
                  <TouchableOpacity 
                    onPress={() => setAttachedFile(null)} 
                    style={styles.removeAttachmentBtn}
                    hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                  >
                    <X size={16} color="#64748B" />
                  </TouchableOpacity>
                </View>
              )}
            </View>

            {/* Live summary: what this request will cost (design system card) */}
            {(() => {
              const sel = balances.find((b) => b.leaveTypeId === leaveTypeId);
              if (!sel) return null;
              const left = sel.allocated - sel.used;
              const after = calculatedDays != null ? left - calculatedDays : null;
              const short = after != null && after < 0;
              const theme = getLeaveTypeTheme(sel.leaveType.name);
              const Icon = theme.icon;
              return (
                <View style={[styles.formSection, styles.applySummary, short && styles.applySummaryShort]}>
                  <View style={styles.applySummaryHead}>
                    <View style={[styles.typeChipIconBox, { backgroundColor: theme.bg }]}>
                      <Icon size={16} color={theme.accent} />
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.applySummaryOver}>YOU ARE APPLYING FOR</Text>
                      <Text style={styles.applySummaryTitle} numberOfLines={1}>
                        {sel.leaveType.name}{calculatedDays != null ? ` · ${calculatedDays} ${calculatedDays === 1 ? 'day' : 'days'}` : ''}
                      </Text>
                    </View>
                  </View>
                  <View style={styles.applySummaryStrip}>
                    <View style={styles.applySummaryCol}>
                      <Text style={styles.applySummaryNum}>{left}</Text>
                      <Text style={styles.applySummaryLbl}>Available</Text>
                    </View>
                    <View style={styles.applySummaryDivider} />
                    <View style={styles.applySummaryCol}>
                      <Text style={styles.applySummaryNum}>{calculatedDays ?? '–'}</Text>
                      <Text style={styles.applySummaryLbl}>This request</Text>
                    </View>
                    <View style={styles.applySummaryDivider} />
                    <View style={styles.applySummaryCol}>
                      <Text style={[styles.applySummaryNum, short && { color: dsStatus.danger.strong }, !short && after != null && { color: dsStatus.success.strong }]}>
                        {after ?? '–'}
                      </Text>
                      <Text style={styles.applySummaryLbl}>Left after</Text>
                    </View>
                  </View>
                  {short && (
                    <View style={styles.dateErrorBanner}>
                      <AlertCircle size={14} color={dsStatus.danger.strong} />
                      <Text style={styles.dateErrorText}>That is {-after!} {-after! === 1 ? 'day' : 'days'} more than you have left of {sel.leaveType.name}.</Text>
                    </View>
                  )}
                </View>
              );
            })()}

            {/* Submit Action Button */}
            <TouchableOpacity 
              style={[styles.submitBtn, (isSubmitting || savingEdit) && styles.submitBtnDisabled]}
              onPress={handleSubmit}
              disabled={isSubmitting || savingEdit}
              activeOpacity={0.85}
            >
              {isSubmitting || savingEdit ? (
                <ActivityIndicator color="#FFFFFF" />
              ) : (
                <>
                  <Send size={18} color="#FFFFFF" />
                  <Text style={styles.submitBtnText}>{editingId ? 'Save changes' : 'Submit Leave Application'}</Text>
                </>
              )}
            </TouchableOpacity>
          </View>
        )}
            </View>
          </ScrollView>
        )}
      </View>
      {/* Custom Error/Success Modal */}
      <FeedbackModal
        visible={modalVisible}
        title={modalConfig.title}
        message={modalConfig.message}
        type={modalConfig.type}
        onClose={() => setModalVisible(false)}
        onConfirm={modalConfig.onConfirm}
        confirmText={modalConfig.confirmText}
        showCancel={modalConfig.showCancel}
      />
      </>
      )}
    </AppScreen>
  );
}

const styles = StyleSheet.create({
  blueTabs: { gap: 6, paddingRight: 4 },
  sumCard: { backgroundColor: '#FFFFFF', borderRadius: 20, padding: 16, gap: 14, borderWidth: 1, borderColor: '#E2E8F0', marginTop: 12, marginBottom: 12 },
  sumTop: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  sumLabel: { fontSize: 13, color: '#64748B' },
  sumValue: { fontSize: 24, fontWeight: '700', color: '#0F172A', marginTop: 2 },
  sumUnit: { fontSize: 14, fontWeight: '500', color: '#64748B' },
  sumBtn: { flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: '#1373E5', borderRadius: 10, paddingHorizontal: 12, height: 34 },
  sumBtnText: { color: '#FFFFFF', fontSize: 13, fontWeight: '600' },
  sumBtnGhost: { borderRadius: 10, paddingHorizontal: 12, height: 34, justifyContent: 'center', backgroundColor: '#EAF3FD' },
  sumBtnGhostText: { color: '#1373E5', fontSize: 13, fontWeight: '600' },
  sumStats: { flexDirection: 'row', backgroundColor: '#F8FAFC', borderRadius: 14, paddingVertical: 10 },
  sumStat: { flex: 1, alignItems: 'center' },
  sumStatNum: { fontSize: 16, fontWeight: '700' },
  sumStatLbl: { fontSize: 11, color: '#64748B', marginTop: 2 },
  editBanner: { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: '#EAF3FD', borderRadius: 12, padding: 12, marginBottom: 12 },
  editBannerText: { flex: 1, fontSize: 12, color: '#1E3A8A', lineHeight: 16 },
  editBannerLink: { fontSize: 13, fontWeight: '600', color: '#1373E5' },
  blueTab: { paddingHorizontal: 14, paddingVertical: 8, borderRadius: 999, backgroundColor: 'rgba(255,255,255,0.14)' },
  blueTabOn: { backgroundColor: '#FFFFFF' },
  blueTabText: { fontSize: 13, fontWeight: '500', color: '#FFFFFF' },
  blueTabTextOn: { color: '#1373E5', fontWeight: '600' },
  container: {
    flex: 1,
    backgroundColor: '#F8FAFC',
  },

  /* --- Content & Scroll Container --- */
  content: {
    flex: 1,
  },
  balList: { paddingHorizontal: 16, gap: 10 },
  balRow: { flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: '#fff', borderRadius: 14, borderWidth: 1, borderColor: '#E8EDF4', padding: 12 },
  balIcon: { width: 36, height: 36, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  balTop: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  balName: { fontSize: 14, fontWeight: '600', color: '#0F172A', flexShrink: 1 },
  balTag: { backgroundColor: '#FEF3C7', borderRadius: 6, paddingHorizontal: 6, paddingVertical: 1 },
  balTagText: { fontSize: 11, fontWeight: '600', color: '#B45309' },
  balSub: { fontSize: 12, color: '#64748B' },
  balRight: { alignItems: 'flex-end', gap: 2, minWidth: 62 },
  balLeft: { fontSize: 18, fontWeight: '700', color: '#0F172A' },
  balLeftLbl: { fontSize: 11, color: '#94A3B8', marginTop: -2 },
  balApply: { marginTop: 4, paddingHorizontal: 10, height: 26, borderRadius: 8, backgroundColor: '#EAF2FE', justifyContent: 'center' },
  balApplyText: { fontSize: 12, fontWeight: '600', color: '#1373E5' },
  tabScrollView: {
    flex: 1,
  },
  /* --- My Leaves (Timesheet design system, see theme/ds.ts) --- */
  lvHeroScoreRow: { flexDirection: 'row', alignItems: 'baseline', gap: 6 },
  lvBalanceScroll: { paddingHorizontal: 16, gap: 10 },
  lvBalanceTile: {
    width: 150, padding: 12, borderRadius: 16, backgroundColor: dsColors.bg,
    borderWidth: 1, borderColor: dsColors.borderSoft, gap: 6, minHeight: 112,
  },
  lvBalanceEmpty: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingVertical: 8 },
  lvBalanceHead: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  lvBalanceIcon: { width: 26, height: 26, borderRadius: 9, alignItems: 'center', justifyContent: 'center' },
  lvBalanceName: { flex: 1, fontSize: 12, fontWeight: '800', color: dsColors.textBody },
  lvBalanceNum: { fontSize: 20, fontWeight: '900', color: dsColors.text, fontVariant: ['tabular-nums'] },
  lvBalanceOf: { fontSize: 11, fontWeight: '700', color: dsColors.textFaint },
  lvTrack: { height: 5, borderRadius: 999, backgroundColor: dsColors.track, overflow: 'hidden' },
  lvFill: { height: '100%', borderRadius: 999 },
  lvBalanceUsed: { fontSize: 11, fontWeight: '600', color: dsColors.textMuted },
  lvList: { paddingHorizontal: 16, gap: 10 },
  lvSkeletonRow: { height: 104, borderRadius: 18 },
  lvRequestCard: { flexDirection: 'column', alignItems: 'stretch', gap: 10 },
  lvRequestTop: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  lvRequestCenter: { flex: 1, gap: 5 },
  lvRequestTitleRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  lvRequestTitle: { flex: 1, fontSize: 14, fontWeight: '800', color: dsColors.text },
  lvRequestMetaRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  lvRequestDates: { fontSize: 12, fontWeight: '700', color: dsColors.textBody },
  lvDaysPill: {
    fontSize: 11, fontWeight: '800', color: dsColors.text, backgroundColor: dsColors.borderSoft,
    paddingHorizontal: 7, paddingVertical: 2, borderRadius: 6, overflow: 'hidden',
  },
  lvReason: { fontSize: 13, color: dsColors.textSecondary, fontStyle: 'italic', lineHeight: 18 },
  lvRejection: {
    flexDirection: 'row', gap: 6, alignItems: 'flex-start', backgroundColor: dsStatus.danger.bg,
    borderWidth: 1, borderColor: dsStatus.danger.border, borderRadius: 10, padding: 10,
  },
  lvRejectionText: { flex: 1, fontSize: 12, color: dsStatus.danger.strong, fontWeight: '600', lineHeight: 16 },
  lvRequestFooter: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },

  scrollContentContainer: {
    paddingBottom: 120, // Generous padding so elements aren't cut off by floating bottom bar
  },

  /* --- Main Tabs --- */
  mainTabsHeader: {
    backgroundColor: '#FFFFFF',
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F9',
    paddingVertical: 10,
  },
  mainTabsScroll: {
    backgroundColor: '#FFFFFF',
  },
  mainTabsContainer: {
    flexDirection: 'row',
    paddingHorizontal: 16,
    gap: 8,
  },
  mainTabButton: {
    paddingVertical: 8,
    paddingHorizontal: 14,
    borderRadius: 12,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  mainTabActive: {
    backgroundColor: '#1373e5',
    borderColor: '#1373e5',
  },
  mainTabText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#475569',
  },
  mainTabTextActive: {
    color: '#FFFFFF',
    fontWeight: '800',
  },

  /* --- Balances Section --- */
  sectionHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 20,
    marginTop: 20,
    marginBottom: 12,
  },
  sectionTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: '#0F172A',
  },
  sectionBadge: {
    fontSize: 12,
    fontWeight: '600',
    color: '#64748B',
    backgroundColor: '#F1F5F9',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 12,
  },
  balancesScroll: {
    paddingHorizontal: 20,
    gap: 12,
    paddingBottom: 4,
  },
  balanceCard: {
    width: 155,
    padding: 12,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    shadowColor: '#64748B',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.05,
    shadowRadius: 8,
    elevation: 2,
  },
  emptyBalanceCard: {
    width: 155,
    padding: 16,
    borderRadius: 16,
    backgroundColor: '#FFFFFF',
    borderWidth: 1.5,
    borderColor: '#E2E8F0',
    borderStyle: 'dashed',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  emptyText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#94A3B8',
  },
  balanceCardHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 8,
  },
  balanceIconBox: {
    width: 28,
    height: 28,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  leaveBadgePill: {
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
  },
  leaveBadgeText: {
    fontSize: 11,
    fontWeight: '700',
  },
  balanceTypeName: {
    fontSize: 13,
    fontWeight: '700',
    color: '#1E293B',
    marginBottom: 2,
  },
  balanceCountRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 4,
    marginBottom: 8,
  },
  balanceRemaining: {
    fontSize: 20,
    fontWeight: '800',
    color: '#0F172A',
  },
  balanceSubtext: {
    fontSize: 11,
    fontWeight: '600',
    color: '#94A3B8',
  },
  progressTrack: {
    height: 4,
    backgroundColor: '#E2E8F0',
    borderRadius: 2,
    overflow: 'hidden',
    marginBottom: 8,
  },
  progressFill: {
    height: '100%',
    borderRadius: 2,
  },
  balanceFooter: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingTop: 6,
    borderTopWidth: 1,
    borderTopColor: 'rgba(226, 232, 240, 0.7)',
  },
  balanceFooterText: {
    fontSize: 11,
    color: '#64748B',
  },

  /* --- Segmented Control --- */
  segmentedWrapper: {
    paddingHorizontal: 20,
    marginTop: 24,
    marginBottom: 16,
  },
  segmentedControl: {
    flexDirection: 'row',
    backgroundColor: '#F1F5F9',
    borderRadius: 16,
    padding: 4,
  },
  segmentButton: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 11,
    borderRadius: 12,
    gap: 8,
  },
  segmentActive: {
    backgroundColor: '#FFFFFF',
    shadowColor: '#0F172A',
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.08,
    shadowRadius: 6,
    elevation: 3,
  },
  segmentText: {
    fontSize: 13,
    fontWeight: '600',
    color: '#64748B',
  },
  segmentTextActive: {
    color: '#0F172A',
    fontWeight: '700',
  },

  /* --- Requests Tab --- */
  requestsContainer: {
    paddingHorizontal: 20,
    gap: 14,
  },
  requestCard: {
    backgroundColor: '#FFFFFF',
    padding: 16,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: '#F1F5F9',
    shadowColor: '#64748B',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.04,
    shadowRadius: 10,
    elevation: 2,
  },
  requestHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 10,
  },
  requestTypeGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  requestTypeTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: '#0F172A',
  },
  durationPill: {
    backgroundColor: '#F1F5F9',
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 6,
  },
  durationText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#475569',
  },
  statusBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 20,
    borderWidth: 1,
    gap: 5,
  },
  statusText: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.2,
  },
  requestDateBox: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#F8FAFC',
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 10,
    gap: 8,
    marginBottom: 10,
  },
  requestDateText: {
    fontSize: 13,
    fontWeight: '600',
    color: '#334155',
  },
  reasonQuoteBox: {
    borderLeftWidth: 3,
    borderLeftColor: '#1373e5',
    paddingLeft: 10,
    marginVertical: 4,
  },
  reasonText: {
    fontSize: 13,
    color: '#475569',
    fontStyle: 'italic',
    lineHeight: 18,
  },
  requestFooterRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 10,
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: '#F1F5F9',
  },
  requestAppliedGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  requestAppliedText: {
    fontSize: 11,
    fontWeight: '500',
    color: '#94A3B8',
  },
  /* Rejection Reason Box */
  rejectionBox: {
    backgroundColor: '#eff6ff',
    borderWidth: 1,
    borderColor: '#dbeafe',
    borderRadius: 12,
    padding: 10,
    marginTop: 8,
  },
  rejectionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginBottom: 4,
  },
  rejectionTitle: {
    fontSize: 12,
    fontWeight: '700',
    color: '#0f4f9c',
  },
  rejectionText: {
    fontSize: 12,
    color: '#4e4e4e',
    lineHeight: 16,
    fontWeight: '500',
  },
  /* Cancel Action Button */
  cancelActionBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#eff6ff',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#dbeafe',
    gap: 4,
  },
  cancelActionText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#1373e5',
  },

  /* Empty State */
  emptyState: {
    backgroundColor: '#FFFFFF',
    borderRadius: 20,
    padding: 32,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: '#F1F5F9',
  },
  emptyIconCircle: {
    width: 60,
    height: 60,
    borderRadius: 30,
    backgroundColor: '#F8FAFC',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 12,
  },
  emptyStateTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: '#0F172A',
    marginBottom: 4,
  },
  emptyStateSub: {
    fontSize: 13,
    color: '#94A3B8',
    textAlign: 'center',
    marginBottom: 18,
  },
  emptyStateButton: {
    backgroundColor: '#1373e5',
    paddingHorizontal: 20,
    paddingVertical: 10,
    borderRadius: 12,
  },
  emptyStateButtonText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '600',
  },

  /* --- Apply Form Tab --- */
  typeSheetBackdrop: { flex: 1, backgroundColor: 'rgba(15,23,42,0.45)' },
  typeSheet: {
    backgroundColor: '#FFFFFF', borderTopLeftRadius: 24, borderTopRightRadius: 24,
    paddingHorizontal: 16, paddingBottom: 28, paddingTop: 8, maxHeight: '70%',
  },
  typeSheetGrabber: { alignSelf: 'center', width: 40, height: 4, borderRadius: 2, backgroundColor: dsColors.border, marginBottom: 10 },
  typeSheetList: { marginTop: 6 },
  zeroDaysBadge: { backgroundColor: dsStatus.danger.bg, borderColor: dsStatus.danger.border },
  restNote: { fontSize: 12, fontWeight: '600', color: dsColors.textMuted, marginTop: 8 },
  halfCard: { marginTop: 10, borderWidth: 1, borderColor: dsColors.border, backgroundColor: '#F8FAFC', borderRadius: 12, padding: 10, gap: 8 },
  halfToggle: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  halfCheck: { width: 22, height: 22, borderRadius: 7, borderWidth: 1.5, borderColor: dsColors.primaryRing, backgroundColor: '#FFFFFF', alignItems: 'center', justifyContent: 'center' },
  halfCheckOn: { backgroundColor: dsColors.primary, borderColor: dsColors.primary },
  halfTitle: { fontSize: 13, fontWeight: '600', color: dsColors.text },
  halfSub: { fontSize: 11, fontWeight: '400', color: dsColors.textMuted },
  halfPeriods: { flexDirection: 'row', gap: 8 },
  halfPeriod: { flex: 1, paddingVertical: 7, borderRadius: 8, borderWidth: 1, borderColor: dsColors.border, backgroundColor: '#FFFFFF', alignItems: 'center' },
  halfPeriodOn: { borderColor: dsColors.primary, backgroundColor: dsColors.primary },
  halfPeriodText: { fontSize: 12, fontWeight: '500', color: dsColors.textBody },
  halfPeriodTextOn: { color: '#FFFFFF' },
  applySummary: { borderColor: dsColors.primaryBorder, backgroundColor: '#FBFDFF' },
  applySummaryShort: { borderColor: dsStatus.danger.border },
  applySummaryHead: { flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 12 },
  applySummaryOver: { fontSize: 11, fontWeight: '800', letterSpacing: 0.7, color: dsColors.textFaint },
  applySummaryTitle: { fontSize: 14, fontWeight: '800', color: dsColors.text, marginTop: 1 },
  applySummaryStrip: {
    flexDirection: 'row', alignItems: 'center', backgroundColor: dsColors.bg, borderWidth: 1,
    borderColor: dsColors.borderSoft, borderRadius: 14, paddingVertical: 10,
  },
  applySummaryCol: { flex: 1, alignItems: 'center' },
  applySummaryDivider: { width: 1, height: 24, backgroundColor: dsColors.border },
  applySummaryNum: { fontSize: 16, fontWeight: '900', color: dsColors.text, fontVariant: ['tabular-nums'] },
  applySummaryLbl: { fontSize: 11, fontWeight: '700', color: dsColors.textMuted, marginTop: 1 },
  stepHead: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 10 },
  stepBadge: { width: 18, height: 18, borderRadius: 9, backgroundColor: dsColors.primarySoft, alignItems: 'center', justifyContent: 'center', },
  stepBadgeText: { fontSize: 11, fontWeight: '700', color: dsColors.primary },
  stepOptional: { fontSize: 11, fontWeight: '500', color: dsColors.textFaint },
  formContainer: { marginHorizontal: 16, backgroundColor: '#FFFFFF', borderRadius: 16, borderWidth: 1, borderColor: '#E8EDF4', paddingHorizontal: 14, paddingTop: 4, paddingBottom: 14, },
  formSection: { paddingVertical: 14, borderBottomWidth: 1, borderBottomColor: '#EEF2F7', },
  formSectionTitle: { fontSize: 14, fontWeight: '600', color: dsColors.text, flex: 1, },
  typeGrid: {
    gap: 10,
  },
  typeChip: { flexDirection: 'row', alignItems: 'center', paddingVertical: 10, paddingHorizontal: 12, borderRadius: 12, borderWidth: 1, borderColor: dsColors.border, backgroundColor: '#F8FAFC', gap: 10, },
  typeChipIconBox: { width: 30, height: 30, borderRadius: 9, alignItems: 'center', justifyContent: 'center', },
  typeChipTitle: { fontSize: 14, fontWeight: '600', color: dsColors.textBody, },
  typeChipSub: { fontSize: 12, fontWeight: '400', color: dsColors.textFaint, marginTop: 1, },
  dateSectionHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  calculatedDaysBadge: { flexDirection: 'row', alignItems: 'center', backgroundColor: dsColors.primarySoft, paddingHorizontal: 8, paddingVertical: 3, borderRadius: 999, gap: 4, marginBottom: 10, },
  calculatedDaysText: { fontSize: 11, fontWeight: '600', color: dsColors.primary, },
  dateRow: {
    flexDirection: 'row',
    gap: 12,
  },
  dateField: {
    flex: 1,
  },
  inputLabel: { fontSize: 12, fontWeight: '500', color: dsColors.textMuted, marginBottom: 6, },
  inputWrapper: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#F8FAFC', borderWidth: 1, borderColor: dsColors.border, borderRadius: 10, paddingHorizontal: 10, },
  inputIcon: {
    marginRight: 8,
  },
  textInput: { flex: 1, paddingVertical: 10, fontSize: 14, color: '#0F172A', fontWeight: '400', },
  textAreaWrapper: {
    alignItems: 'flex-start',
    paddingHorizontal: 14,
  },
  textAreaInput: { height: 72, paddingTop: 10, lineHeight: 20, },
  submitBtn: { marginTop: 14, minHeight: 42,
    backgroundColor: dsColors.primary,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 10,
    borderRadius: 14,
    gap: 8,
    shadowColor: dsColors.primary,
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.12,
    shadowRadius: 12,
    elevation: 5,
  },
  submitBtnDisabled: {
    opacity: 0.6,
  },
  submitBtnText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '600',
  },
  /* Date Validation Error */
  inputWrapperError: {
    borderColor: dsStatus.danger.border,
    backgroundColor: dsStatus.danger.bg,
  },
  dateErrorBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: dsStatus.danger.bg,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 10,
    marginTop: 10,
    gap: 6,
    borderWidth: 1,
    borderColor: dsStatus.danger.border,
  },
  dateErrorText: {
    fontSize: 12,
    fontWeight: '700',
    color: dsStatus.danger.strong,
  },

  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.55)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
  },
  modalCalendarBox: {
    backgroundColor: '#FFFFFF',
    borderRadius: 22,
    padding: 14,
    width: '100%',
    shadowColor: '#0F172A',
    shadowOffset: { width: 0, height: 12 },
    shadowOpacity: 0.2,
    shadowRadius: 20,
    elevation: 8,
  },
  calendarModalHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 6,
    paddingBottom: 10,
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F9',
    marginBottom: 6,
  },
  calendarModalTitle: {
    fontSize: 15,
    fontWeight: '800',
    color: '#0F172A',
  },
  calendarModalClose: {
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: '#F8FAFC',
    alignItems: 'center',
    justifyContent: 'center',
  },

  /* Dropzone Attachment */
  dropzoneContainer: { flexDirection: 'row', gap: 10, backgroundColor: '#F8FAFC', borderWidth: 1, borderColor: dsColors.border, borderStyle: 'dashed', borderRadius: 12, paddingVertical: 10, paddingHorizontal: 12, alignItems: 'center', },
  dropzoneIconBox: { width: 32, height: 32, borderRadius: 9, backgroundColor: dsColors.primarySoft, alignItems: 'center', justifyContent: 'center', },
  dropzoneTitle: { fontSize: 13, fontWeight: '600', color: dsColors.textBody, },
  dropzoneSub: { fontSize: 11, color: '#94A3B8', marginTop: 1, },

  /* Attachment Selected Card */
  attachmentCard: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#F8FAFC', borderWidth: 1, borderColor: dsColors.border, borderRadius: 12, padding: 10, gap: 10, },
  attachmentIconBox: {
    width: 36,
    height: 36,
    borderRadius: 10,
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  attachmentName: {
    fontSize: 13,
    fontWeight: '700',
    color: '#0F172A',
  },
  attachmentSize: {
    fontSize: 11,
    color: '#64748B',
    marginTop: 1,
  },
  removeAttachmentBtn: {
    padding: 4,
    backgroundColor: '#FFFFFF',
    borderRadius: 10,
  },
  modalCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 20,
    padding: 28,
    width: '100%',
    maxWidth: 340,
    alignItems: 'center',
    shadowColor: '#0F172A',
    shadowOffset: { width: 0, height: 12 },
    shadowOpacity: 0.15,
    shadowRadius: 24,
    elevation: 10,
  },
  modalCloseBtn: {
    position: 'absolute',
    top: 14,
    right: 14,
    padding: 4,
  },
  modalIconContainer: {
    width: 64,
    height: 64,
    borderRadius: 32,
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: 18,
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.3,
    shadowRadius: 8,
    elevation: 4,
  },
  modalTitle: {
    fontSize: 18,
    fontWeight: '700',
    color: '#0F172A',
    marginBottom: 8,
    textAlign: 'center',
  },
  modalMessage: {
    fontSize: 14,
    color: '#64748B',
    textAlign: 'center',
    lineHeight: 21,
    marginBottom: 24,
    paddingHorizontal: 8,
  },
  modalActionsRow: {
    flexDirection: 'row',
    width: '100%',
    gap: 12,
  },
  modalCancelButton: {
    flex: 1,
    height: 42,
    borderRadius: 23,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: '#F1F5F9',
  },
  modalCancelButtonText: {
    color: '#64748B',
    fontSize: 13,
    fontWeight: '600',
  },
  modalButton: {
    flex: 1,
    height: 42,
    borderRadius: 23,
    justifyContent: 'center',
    alignItems: 'center',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.3,
    shadowRadius: 8,
    elevation: 4,
  },
  modalButtonText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '600',
    letterSpacing: 0.3,
  },
});
