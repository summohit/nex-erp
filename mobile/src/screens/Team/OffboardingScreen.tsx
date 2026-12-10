import React, { useCallback, useMemo, useState } from 'react';
import { useFocusEffect } from '@react-navigation/native';
import {
  View, Text, StyleSheet, FlatList, TouchableOpacity, ActivityIndicator, RefreshControl, TextInput, Modal, ScrollView,
  Alert, KeyboardAvoidingView, Platform, Linking,
} from 'react-native';
import { X, Plus, Star, ChevronDown, Check, Mail, UserRound, CalendarDays, MessageSquare, CheckCircle2, Circle, Search, LogOut } from 'lucide-react-native';
import AppScreen from '../../components/AppScreen';
import BlueHeader from '../../components/BlueHeader';
import { API_URL, apiClient } from '../../api/apiClient';
import { Avatar } from '../../components/PersonSheet';
import FnfSheet from './FnfSheet';
import { useAuthStore } from '../../store/authStore';
import { theme } from '../../theme/theme';

/**
 * Offboarding, as on the web. Resignations: employees resign and follow their
 * own; managers decide for their team, HR and admins for everyone. Clearance:
 * the exit checklist (IT, finance, HR…) for HR, admins and finance. Exit
 * interviews: HR and admins. The server enforces the same split.
 */
type Tab = 'RESIGNATIONS' | 'CLEARANCE' | 'EXIT' | 'FNF';

const FNF_LABEL: Record<string, string> = { TODO: 'Not started', NEW: 'Not started', DRAFT: 'Draft', PENDING_APPROVAL: 'Waiting: Super Admin', APPROVED: 'Approved, to pay', PAID: 'Paid' };
const FNF_TONE: Record<string, { bg: string; text: string }> = { TODO: { bg: '#F1F5F9', text: '#475569' }, NEW: { bg: '#F1F5F9', text: '#475569' }, DRAFT: { bg: '#FEF3C7', text: '#B45309' }, PENDING_APPROVAL: { bg: '#E0E7FF', text: '#4338CA' }, APPROVED: { bg: '#CFFAFE', text: '#0E7490' }, PAID: { bg: '#DCFCE7', text: '#15803D' } };
const EXIT_TYPE = (t?: string) => (t === 'TERMINATION' ? 'Termination' : t === 'ABSCONDING' ? 'Absconding' : t === 'CONTRACT_END' ? 'Contract end' : 'Resignation');
const fnfState = (r: any) => r.fnf?.status ?? 'TODO';
const fnfDue = (r: any): string | null => r.fnf?.dueDate || r.fnfDueDate || (r.lastWorkingDay ? new Date(new Date(r.lastWorkingDay).getTime() + 45 * 86400000).toISOString() : null);
const money = (n: number) => `₹${Math.abs(n).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const WEB_URL = API_URL.replace(/\/api\/?$/, '');
const TONE: Record<string, { bg: string; text: string }> = {
  PENDING: { bg: '#FEF3C7', text: '#B45309' }, APPROVED: { bg: '#DCFCE7', text: '#15803D' },
  REJECTED: { bg: '#FEE2E2', text: '#B91C1C' }, WITHDRAWN: { bg: '#F1F5F9', text: '#64748B' },
  IN_PROGRESS: { bg: '#DBEAFE', text: '#1D4ED8' }, CLEARED: { bg: '#DCFCE7', text: '#15803D' },
};
const pretty = (v?: string) => String(v || '').replace(/_/g, ' ').toLowerCase().replace(/^\w/, (c) => c.toUpperCase());
const date = (d?: string | null) => (d ? new Date(d).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '—');
const ymd = (d?: string | null) => (d ? String(d).slice(0, 10) : '');
const fullName = (e: any) => (e ? `${e.firstName || ''} ${e.lastName || ''}`.trim() : 'Employee');
const errMsg = (e: any) => { const m = e?.response?.data?.message; return Array.isArray(m) ? m.join('\n') : m || 'Please try again.'; };
const daysTo = (d?: string | null) => (d ? Math.ceil((new Date(d).getTime() - Date.now()) / 86_400_000) : null);

export default function OffboardingScreen() {
  const user = useAuthStore((s) => s.user);
  const role = String(user?.role || '').toUpperCase();
  const isHr = ['SUPERADMIN', 'ADMIN', 'HR'].includes(role);
  const canDecide = isHr || role === 'MANAGER';
  const canClear = isHr || role === 'FINANCE';
  const [tab, setTab] = useState<Tab>('RESIGNATIONS');
  const [resignations, setResignations] = useState<any[]>([]);
  const [tasks, setTasks] = useState<any[]>([]);
  const [interviews, setInterviews] = useState<any[]>([]);
  const [people, setPeople] = useState<Map<number, any>>(new Map());
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [status, setStatus] = useState('');
  const [query, setQuery] = useState('');

  const [resign, setResign] = useState<{ reason: string; lastDay: string } | null>(null);
  const [decide, setDecide] = useState<{ r: any; status: 'APPROVED' | 'REJECTED'; lastDay: string; remarks: string } | null>(null);
  const [clear, setClear] = useState<{ t: any; remarks: string } | null>(null);
  const [view, setView] = useState<any | null>(null);
  const [fnf, setFnf] = useState<any[]>([]);
  const [ddOpen, setDdOpen] = useState(false);
  const [fnfView, setFnfView] = useState<any | null>(null);
  const [exit, setExit] = useState<{ employeeId?: number; rating: number; feedback: string } | null>(null);

  const load = useCallback(async () => {
    const get = (url: string) => apiClient.get(url).then((r) => r.data || []).catch(() => []);
    const [r, t, x, p] = await Promise.all([
      get('/offboarding/resignations'),
      canClear ? get('/offboarding/tasks') : Promise.resolve([]),
      isHr ? get('/offboarding/exit-interviews') : Promise.resolve([]),
      get('/employees/basic-list'),
    ]);
    setFnf(isHr ? await get('/offboarding/fnf') : []);
    setResignations(r);
    setTasks(t);
    setInterviews(x);
    // Leavers may be deactivated and missing from the directory, so names
    // that come with the resignation, task or interview fill the gaps.
    const map = new Map<number, any>((p as any[]).map((e) => [e.id, e]));
    for (const row of [...r, ...t, ...x] as any[]) {
      const e = row.employee;
      if (e?.id && e.firstName && !map.has(e.id)) map.set(e.id, e);
    }
    setPeople(map);
    setLoading(false);
    setRefreshing(false);
  }, [canClear, isHr]);

  useFocusEffect(useCallback(() => { load(); }, [load]));

  const person = (r: any) => people.get(r.employeeId ?? r.employee?.id) || r.employee;
  const mine = resignations.find((r) => (r.employeeId ?? r.employee?.id) === user?.employeeId && ['PENDING', 'APPROVED', 'IN_PROGRESS'].includes(r.status));
  const q = query.trim().toLowerCase();
  const matchesQ = (e: any) => !q || `${fullName(e)} ${e?.employeeCode || ''}`.toLowerCase().includes(q);

  const shownResignations = useMemo(() => resignations.filter((r) => (!status || r.status === status) && matchesQ(person(r))),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [resignations, status, q, people]);

  // Clearance grouped by leaver: one card per person with their checklist.
  const taskGroups = useMemo(() => {
    const m = new Map<number, any[]>();
    for (const t of tasks) m.set(t.employeeId, [...(m.get(t.employeeId) || []), t]);
    return [...m.entries()].map(([id, list]) => ({ id, e: people.get(id), list, open: list.filter((t) => t.status !== 'CLEARED').length }))
      .filter((g) => matchesQ(g.e) && (!status || (status === 'OPEN' ? g.open > 0 : g.open === 0)))
      .sort((a, b) => b.open - a.open);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tasks, people, q, status]);

  const leavers = useMemo(() => resignations.filter((r) => r.status === 'APPROVED' || r.status === 'IN_PROGRESS'), [resignations]);

  const submitResign = async () => {
    if (!resign?.reason.trim() || !resign.lastDay) return;
    try {
      await apiClient.post('/offboarding/resign', { reason: resign.reason.trim(), intendedLastWorkingDay: resign.lastDay });
      setResign(null);
      load();
    } catch (e) { Alert.alert('Could not submit', errMsg(e)); }
  };

  const submitDecision = async () => {
    if (!decide) return;
    try {
      await apiClient.put(`/offboarding/resignations/${decide.r.id}/status`, {
        status: decide.status, approvedLastWorkingDay: decide.status === 'APPROVED' ? decide.lastDay : undefined, remarks: decide.remarks.trim() || undefined,
      });
      setDecide(null);
      load();
    } catch (e) { Alert.alert('Could not save', errMsg(e)); }
  };

  const submitClear = async () => {
    if (!clear) return;
    try {
      await apiClient.put(`/offboarding/tasks/${clear.t.id}/complete`, { remarks: clear.remarks.trim() || undefined });
      setClear(null);
      load();
    } catch (e) { Alert.alert('Could not clear', errMsg(e)); }
  };

  const submitExit = async () => {
    if (!exit?.employeeId || !exit.rating || !exit.feedback.trim()) return;
    try {
      await apiClient.post('/offboarding/exit-interview', { employeeId: exit.employeeId, rating: exit.rating, feedback: exit.feedback.trim() });
      setExit(null);
      load();
    } catch (e) { Alert.alert('Could not save', errMsg(e)); }
  };

  const tabs: { key: Tab; label: string; n: number }[] = [
    { key: 'RESIGNATIONS', label: 'Resignations', n: resignations.filter((r) => r.status === 'PENDING').length },
    ...(canClear ? [{ key: 'CLEARANCE' as Tab, label: 'Clearance', n: tasks.filter((t) => t.status !== 'CLEARED').length }] : []),
    ...(isHr ? [{ key: 'EXIT' as Tab, label: 'Exit interviews', n: interviews.length }] : []),
    ...(isHr ? [{ key: 'FNF' as Tab, label: 'F&F', n: fnf.filter((r) => fnfState(r) !== 'PAID').length }] : []),
  ];
  const statusChips = tab === 'RESIGNATIONS'
    ? [['', 'All'], ['PENDING', 'Pending'], ['APPROVED', 'Approved'], ['REJECTED', 'Rejected'], ['WITHDRAWN', 'Withdrawn']]
    : tab === 'CLEARANCE' ? [['', 'All'], ['OPEN', 'Open'], ['DONE', 'All cleared']]
    : tab === 'FNF' ? [['', 'All'], ['TODO', 'To prepare'], ['PENDING_APPROVAL', 'Waiting approval'], ['APPROVED', 'To pay'], ['PAID', 'Paid']] : [];

  const right = tab === 'RESIGNATIONS' && user?.employeeId && !mine ? (
    <TouchableOpacity style={styles.dangerBtn} onPress={() => setResign({ reason: '', lastDay: '' })}><Text style={styles.dangerBtnText}>Resign</Text></TouchableOpacity>
  ) : tab === 'EXIT' ? (
    <TouchableOpacity style={styles.primaryBtn} onPress={() => setExit({ rating: 0, feedback: '' })}><Plus size={15} color="#fff" /><Text style={styles.primaryText}>Add</Text></TouchableOpacity>
  ) : undefined;

  const header = (
    <View style={{ gap: 10, marginBottom: 6 }}>
      <BlueHeader back crumb="People" title="Offboarding" overlap={false}
        subtitle={canDecide ? `${resignations.filter((r) => r.status === 'PENDING').length} pending · ${leavers.length} leaving` : 'Your resignation'}>
        {tabs.length > 1 && (
          <View style={styles.tTrack}>
            {tabs.map((t) => {
              const on = tab === t.key;
              return (
                <TouchableOpacity key={t.key} style={[styles.tTab, on && styles.tTabOn]} onPress={() => { setTab(t.key); setStatus(''); setDdOpen(false); }} activeOpacity={0.8}>
                  <Text style={[styles.tText, on && styles.tTextOn]} numberOfLines={1}>{t.key === 'EXIT' ? 'Exit' : t.key === 'RESIGNATIONS' && tabs.length > 3 ? 'Resign.' : t.label}</Text>
                  {!!t.n && <View style={[styles.tCount, on && { backgroundColor: '#EAF2FE' }]}><Text style={[styles.tCountText, on && { color: '#1373E5' }]}>{t.n}</Text></View>}
                </TouchableOpacity>
              );
            })}
          </View>
        )}
      </BlueHeader>
      {mine && tab === 'RESIGNATIONS' && (
        <View style={styles.mine}>
          <Text style={styles.name}>Your resignation is {pretty(mine.status).toLowerCase()}</Text>
          <Text style={styles.sub}>
            Last working day {date(mine.approvedLastWorkingDay || mine.intendedLastWorkingDay)}
            {daysTo(mine.approvedLastWorkingDay || mine.intendedLastWorkingDay) !== null ? ` · ${Math.max(0, daysTo(mine.approvedLastWorkingDay || mine.intendedLastWorkingDay)!)} days left` : ''}
          </Text>
        </View>
      )}
      {(canDecide || canClear) ? (
        <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
        <View style={[styles.search, { flex: 1 }]}>
          <Search size={16} color="#94A3B8" />
          <TextInput style={styles.searchInput} value={query} onChangeText={setQuery} placeholder="Search name or #code" placeholderTextColor="#94A3B8" autoCorrect={false} clearButtonMode="while-editing" />
        </View>
        {statusChips.length > 0 && (
          <TouchableOpacity style={[styles.dd, ddOpen && { borderColor: '#1373E5' }]} onPress={() => setDdOpen(!ddOpen)} activeOpacity={0.8}>
            <Text style={[styles.ddText, !!status && { color: '#1373E5' }]} numberOfLines={1}>{(statusChips.find(([k]) => k === status) || statusChips[0])[1]}</Text>
            <ChevronDown size={15} color="#64748B" style={{ transform: [{ rotate: ddOpen ? '180deg' : '0deg' }] }} />
          </TouchableOpacity>
        )}
        {right}
        </View>
      ) : (!!right && <View style={{ flexDirection: 'row', justifyContent: 'flex-end' }}>{right}</View>)}
      {ddOpen && statusChips.length > 0 && (canDecide || canClear) && (
        <View style={styles.ddList}>
          {statusChips.map(([k, l]) => (
            <TouchableOpacity key={k || 'all'} style={[styles.ddItem, status === k && { backgroundColor: '#EAF2FE' }]} onPress={() => { setStatus(k); setDdOpen(false); }}>
              <Text style={[styles.ddItemText, status === k && { color: '#1373E5', fontWeight: '600' }]}>{l}</Text>
              {status === k && <Check size={15} color="#1373E5" />}
            </TouchableOpacity>
          ))}
        </View>
      )}
    </View>
  );


  return (
    <AppScreen hideHeader>
      {loading ? <View style={{ paddingHorizontal: 16 }}>{header}<ActivityIndicator style={{ marginTop: 40 }} color={theme.colors.primary} /></View> : tab === 'RESIGNATIONS' ? (
        <FlatList
          data={shownResignations}
          keyExtractor={(r) => String(r.id)}
          ListHeaderComponent={header}
          contentContainerStyle={styles.list}
          keyboardShouldPersistTaps="handled"
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); load(); }} />}
          ListEmptyComponent={<Empty title={canDecide ? 'No resignations' : 'You have not resigned'} text={canDecide ? 'Resignations from your team show here.' : 'If you resign, its progress shows here.'} />}
          renderItem={({ item: r }) => {
            const e = person(r);
            const tone = TONE[r.status] || TONE.PENDING;
            const left = daysTo(r.approvedLastWorkingDay || r.intendedLastWorkingDay);
            const isOwn = (r.employeeId ?? r.employee?.id) === user?.employeeId;
            return (
              <TouchableOpacity style={styles.card} activeOpacity={0.85} onPress={() => setView(r)}>
                <View style={styles.cardTop}>
                  <Avatar person={e} size={40} />
                  <View style={{ flex: 1 }}>
                    <Text style={styles.name} numberOfLines={1}>{fullName(e)}{isOwn ? ' (you)' : ''}</Text>
                    <Text style={styles.sub} numberOfLines={1}>{[e?.designation?.name, e?.employeeCode && `#${e.employeeCode}`].filter(Boolean).join(' · ')}</Text>
                  </View>
                  <Text style={[styles.pill, { backgroundColor: tone.bg, color: tone.text }]}>{pretty(r.status)}</Text>
                </View>
                <Text style={styles.reason} numberOfLines={4}>{r.reason}</Text>
                <Text style={styles.sub}>
                  Asked for {date(r.intendedLastWorkingDay)}
                  {r.approvedLastWorkingDay ? ` · approved ${date(r.approvedLastWorkingDay)}` : ''}
                  {left !== null && r.status === 'APPROVED' ? ` · ${left < 0 ? 'has left' : `${left} days left`}` : ''}
                </Text>
                {!!r.remarks && <Text style={styles.tiny}>Note: {r.remarks}</Text>}
                {canDecide && !isOwn && r.status === 'PENDING' && (
                  <View style={styles.actions}>
                    <TouchableOpacity style={[styles.btn, styles.reject]} onPress={() => setDecide({ r, status: 'REJECTED', lastDay: '', remarks: '' })}><Text style={styles.rejectText}>Reject</Text></TouchableOpacity>
                    <TouchableOpacity style={[styles.btn, styles.approve]} onPress={() => setDecide({ r, status: 'APPROVED', lastDay: ymd(r.intendedLastWorkingDay), remarks: '' })}><Text style={styles.primaryText}>Approve</Text></TouchableOpacity>
                  </View>
                )}
              </TouchableOpacity>
            );
          }}
        />
      ) : tab === 'CLEARANCE' ? (
        <FlatList
          data={taskGroups}
          keyExtractor={(g) => String(g.id)}
          ListHeaderComponent={header}
          contentContainerStyle={styles.list}
          keyboardShouldPersistTaps="handled"
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); load(); }} />}
          ListEmptyComponent={<Empty title="No clearance tasks" text="Handover checklists for people leaving show here." />}
          renderItem={({ item: g }) => (
            <View style={styles.card}>
              <View style={styles.cardTop}>
                <Avatar person={g.e} size={36} />
                <Text style={[styles.name, { flex: 1 }]} numberOfLines={1}>{fullName(g.e)}</Text>
                <Text style={[styles.pill, g.open ? { backgroundColor: '#FEF3C7', color: '#B45309' } : { backgroundColor: '#DCFCE7', color: '#15803D' }]}>
                  {g.open ? `${g.open} open` : 'All cleared'}
                </Text>
              </View>
              {g.list.map((t) => {
                const done = t.status === 'CLEARED';
                return (
                  <TouchableOpacity key={t.id} style={styles.task} disabled={done} onPress={() => setClear({ t, remarks: '' })}>
                    {done ? <CheckCircle2 size={18} color="#16A34A" /> : <Circle size={18} color="#94A3B8" />}
                    <View style={{ flex: 1 }}>
                      <Text style={[styles.taskName, done && styles.taskDone]}>{t.taskName}</Text>
                      <Text style={styles.tiny}>{t.department}{done && t.clearedBy?.email ? ` · cleared by ${t.clearedBy.email}` : ''}{t.remarks ? ` · ${t.remarks}` : ''}</Text>
                    </View>
                  </TouchableOpacity>
                );
              })}
            </View>
          )}
        />
      ) : tab === 'FNF' ? (
        <FlatList
          data={fnf
            .filter((r) => !status || (status === 'TODO' ? ['TODO', 'DRAFT'].includes(fnfState(r)) : fnfState(r) === status))
            .filter((r) => matchesQ(r.employee))
            .sort((a, b) => new Date(fnfDue(a) || 0).getTime() - new Date(fnfDue(b) || 0).getTime())}
          keyExtractor={(r) => String(r.resignationId)}
          ListHeaderComponent={header}
          contentContainerStyle={styles.list}
          keyboardShouldPersistTaps="handled"
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); load(); }} />}
          ListEmptyComponent={<Empty title="No exit settlements" text="Full & final settlements for approved exits show here." />}
          renderItem={({ item: r }) => {
            const st = fnfState(r);
            const tone = FNF_TONE[st] || FNF_TONE.TODO;
            const due = fnfDue(r);
            const overdue = !!due && st !== 'PAID' && new Date(due).getTime() < Date.now();
            return (
              <TouchableOpacity style={[styles.card, styles.fCard]} activeOpacity={0.85} onPress={() => setFnfView(r)}>
                <View style={[styles.fStripe, { backgroundColor: overdue ? '#DC2626' : st === 'PAID' ? '#16A34A' : '#CBD5E1' }]} />
                <View style={styles.cardTop}>
                  <Avatar person={r.employee} size={38} />
                  <View style={{ flex: 1 }}>
                    <Text style={styles.name} numberOfLines={1}>{fullName(r.employee)}</Text>
                    <Text style={styles.sub} numberOfLines={1}>{[r.employee?.employeeCode && `#${r.employee.employeeCode}`, r.employee?.department?.name].filter(Boolean).join(' · ')}</Text>
                  </View>
                  <View style={{ alignItems: 'flex-end', gap: 4 }}>
                    {!!r.fnf && <Text style={[styles.fAmt, r.fnf.netPayable < 0 && { color: '#DC2626' }]}>{money(r.fnf.netPayable)}</Text>}
                    <Text style={[styles.pill, { backgroundColor: tone.bg, color: tone.text }]}>{FNF_LABEL[st] ?? st}</Text>
                  </View>
                </View>
                <View style={styles.fMeta}>
                  <Text style={styles.fMetaText}>{EXIT_TYPE(r.exitType)}</Text>
                  <Text style={styles.fDot}>•</Text>
                  <Text style={styles.fMetaText}>Left {((d: string) => new Date(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }))(r.lastWorkingDay)}</Text>
                  <Text style={styles.fDot}>•</Text>
                  <Text style={[styles.fMetaText, overdue && { color: '#DC2626', fontWeight: '700' }]}>{overdue ? 'Overdue since ' : 'Due '}{due ? ((d: string) => new Date(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }))(due) : '—'}</Text>
                </View>
              </TouchableOpacity>
            );
          }}
        />
      ) : (
        <FlatList
          data={interviews.filter((x) => matchesQ(people.get(x.employeeId)))}
          keyExtractor={(x) => String(x.id)}
          ListHeaderComponent={header}
          contentContainerStyle={styles.list}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); load(); }} />}
          ListEmptyComponent={<Empty title="No exit interviews yet" text="Notes from exit interviews show here." />}
          renderItem={({ item: x }) => (
            <View style={styles.card}>
              <View style={styles.cardTop}>
                <Avatar person={people.get(x.employeeId)} size={36} />
                <View style={{ flex: 1 }}>
                  <Text style={styles.name} numberOfLines={1}>{fullName(people.get(x.employeeId))}</Text>
                  <Text style={styles.tiny}>{date(x.completedAt || x.createdAt)}{x.interviewer?.email ? ` · by ${x.interviewer.email}` : ''}</Text>
                </View>
                <Text style={styles.stars}>{'★'.repeat(x.rating || 0)}{'☆'.repeat(Math.max(0, 5 - (x.rating || 0)))}</Text>
              </View>
              <Text style={styles.reason}>{x.feedback}</Text>
            </View>
          )}
        />
      )}

      <FnfSheet row={fnfView} onClose={() => setFnfView(null)} onChanged={load} isHr={isHr} isSuper={role === 'SUPERADMIN'} />

      {/* Resignation details, as on the web */}
      <Modal visible={!!view} transparent animationType="slide" onRequestClose={() => setView(null)}>
        <View style={styles.bottom}>
          {!!view && (() => {
            const e = person(view);
            const tone = TONE[view.status] || TONE.PENDING;
            const isOwn = (view.employeeId ?? view.employee?.id) === user?.employeeId;
            const Item = ({ I, label, value, sub }: any) => (
              <View style={styles.dItem}>
                <View style={styles.dIco}><I size={15} color="#1373E5" /></View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.dLabel}>{label}</Text>
                  <Text style={styles.dValue} numberOfLines={1}>{value}</Text>
                  {!!sub && <Text style={styles.dSub} numberOfLines={1}>{sub}</Text>}
                </View>
              </View>
            );
            return (
              <View style={styles.sheet}>
                <View style={styles.grab} />
                <View style={[styles.cardTop, { paddingHorizontal: 16, paddingTop: 6 }]}>
                  <Avatar person={e} size={48} />
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.name, { fontSize: 16 }]} numberOfLines={1}>{fullName(e)}</Text>
                    <Text style={styles.sub} numberOfLines={1}>{[e?.employeeCode && `#${e.employeeCode}`, view.employee?.user?.email].filter(Boolean).join(' · ')}</Text>
                  </View>
                  <TouchableOpacity style={styles.dClose} onPress={() => setView(null)}><X size={18} color="#334155" /></TouchableOpacity>
                </View>
                <ScrollView contentContainerStyle={{ padding: 16, gap: 12 }}>
                  <View style={styles.dStatus}>
                    <Text style={styles.dLabel}>Current status</Text>
                    <Text style={[styles.pill, { backgroundColor: tone.bg, color: tone.text }]}>{pretty(view.status)}</Text>
                  </View>
                  <View style={styles.dGrid}>
                    <Item I={Mail} label="Employee" value={fullName(e)} sub={view.employee?.user?.email} />
                    <Item I={UserRound} label="Approver" value={view.approver?.email || 'Not assigned'} />
                    <Item I={CalendarDays} label="Intended last working day" value={date(view.intendedLastWorkingDay)} />
                    <Item I={CalendarDays} label="Approved last working day" value={view.approvedLastWorkingDay ? date(view.approvedLastWorkingDay) : 'Not set'} />
                  </View>
                  <View style={styles.dNote}>
                    <View style={styles.dNoteHead}><MessageSquare size={14} color="#64748B" /><Text style={styles.dLabel}>Reason for leaving</Text></View>
                    <Text style={styles.reason}>{view.reason || 'No reason provided.'}</Text>
                  </View>
                  {!!view.remarks && (
                    <View style={styles.dNote}>
                      <View style={styles.dNoteHead}><MessageSquare size={14} color="#64748B" /><Text style={styles.dLabel}>Review remarks</Text></View>
                      <Text style={styles.reason}>{view.remarks}</Text>
                    </View>
                  )}
                </ScrollView>
                <View style={styles.dFoot}>
                  <TouchableOpacity style={[styles.btn, styles.dOutline]} onPress={() => setView(null)}><Text style={styles.dOutlineText}>Close</Text></TouchableOpacity>
                  {canDecide && !isOwn && view.status === 'PENDING' && (<>
                    <TouchableOpacity style={[styles.btn, styles.reject]} onPress={() => { setView(null); setDecide({ r: view, status: 'REJECTED', lastDay: '', remarks: '' }); }}><Text style={styles.rejectText}>Reject</Text></TouchableOpacity>
                    <TouchableOpacity style={[styles.btn, styles.approve]} onPress={() => { setView(null); setDecide({ r: view, status: 'APPROVED', lastDay: ymd(view.intendedLastWorkingDay), remarks: '' }); }}><Text style={styles.primaryText}>Approve</Text></TouchableOpacity>
                  </>)}
                </View>
              </View>
            );
          })()}
        </View>
      </Modal>

      {/* Resign */}
      <Modal visible={!!resign} transparent animationType="slide" onRequestClose={() => setResign(null)}>
        <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={styles.bottom}>
          <View style={styles.sheet}>
            <View style={styles.sheetHead}><Text style={[styles.sheetTitle, { flex: 1 }]}>Submit resignation</Text><TouchableOpacity onPress={() => setResign(null)}><X size={20} color="#334155" /></TouchableOpacity></View>
            {resign && (
              <ScrollView contentContainerStyle={{ padding: 16, gap: 10 }} keyboardShouldPersistTaps="handled">
                <Text style={styles.label}>Last working day you are asking for (YYYY-MM-DD)</Text>
                <TextInput style={styles.input} value={resign.lastDay} onChangeText={(v) => setResign((x) => (x ? { ...x, lastDay: v } : x))} placeholder="2026-12-31" placeholderTextColor="#94A3B8" autoCapitalize="none" />
                <Text style={styles.label}>Reason</Text>
                <TextInput style={[styles.input, { minHeight: 110, textAlignVertical: 'top' }]} value={resign.reason} onChangeText={(v) => setResign((x) => (x ? { ...x, reason: v } : x))} multiline placeholder="Why you are leaving" placeholderTextColor="#94A3B8" />
                <Text style={styles.tiny}>Your manager and HR are notified. They confirm the final last working day.</Text>
                <TouchableOpacity style={[styles.submitDanger, (!resign.reason.trim() || !/^\d{4}-\d{2}-\d{2}$/.test(resign.lastDay)) && { opacity: 0.5 }]}
                  disabled={!resign.reason.trim() || !/^\d{4}-\d{2}-\d{2}$/.test(resign.lastDay)}
                  onPress={() => Alert.alert('Submit resignation?', 'This starts your offboarding.', [{ text: 'Cancel', style: 'cancel' }, { text: 'Submit', style: 'destructive', onPress: submitResign }])}>
                  <Text style={styles.primaryText}>Submit resignation</Text>
                </TouchableOpacity>
              </ScrollView>
            )}
          </View>
        </KeyboardAvoidingView>
      </Modal>

      {/* Approve / reject */}
      <Modal visible={!!decide} transparent animationType="fade" onRequestClose={() => setDecide(null)}>
        <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={styles.center}>
          <View style={styles.dialog}>
            <Text style={styles.sheetTitle}>{decide?.status === 'APPROVED' ? 'Approve' : 'Reject'} · {fullName(person(decide?.r || {}))}</Text>
            {decide?.status === 'APPROVED' && (
              <>
                <Text style={styles.label}>Final last working day (YYYY-MM-DD)</Text>
                <TextInput style={styles.input} value={decide.lastDay} onChangeText={(v) => setDecide((d) => (d ? { ...d, lastDay: v } : d))} autoCapitalize="none" />
                <Text style={styles.tiny}>Approving creates the exit checklist (IT, finance, HR) for this person.</Text>
              </>
            )}
            <TextInput style={[styles.input, { minHeight: 70, textAlignVertical: 'top' }]} value={decide?.remarks} onChangeText={(v) => setDecide((d) => (d ? { ...d, remarks: v } : d))} placeholder={decide?.status === 'REJECTED' ? 'Reason' : 'Note (optional)'} placeholderTextColor="#94A3B8" multiline />
            <View style={styles.actions}>
              <TouchableOpacity style={[styles.btn, styles.secondary]} onPress={() => setDecide(null)}><Text style={styles.secondaryText}>Cancel</Text></TouchableOpacity>
              <TouchableOpacity style={[styles.btn, decide?.status === 'APPROVED' ? styles.approve : styles.rejectSolid, ((decide?.status === 'APPROVED' && !/^\d{4}-\d{2}-\d{2}$/.test(decide.lastDay)) || (decide?.status === 'REJECTED' && !decide.remarks.trim())) && { opacity: 0.5 }]}
                disabled={(decide?.status === 'APPROVED' && !/^\d{4}-\d{2}-\d{2}$/.test(decide.lastDay)) || (decide?.status === 'REJECTED' && !decide?.remarks.trim())}
                onPress={submitDecision}>
                <Text style={styles.primaryText}>{decide?.status === 'APPROVED' ? 'Approve' : 'Reject'}</Text>
              </TouchableOpacity>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      {/* Clear a task */}
      <Modal visible={!!clear} transparent animationType="fade" onRequestClose={() => setClear(null)}>
        <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={styles.center}>
          <View style={styles.dialog}>
            <Text style={styles.sheetTitle}>Clear · {clear?.t.taskName}</Text>
            <Text style={styles.sub}>{clear?.t.department}{clear?.t.description ? ` · ${clear.t.description}` : ''}</Text>
            <TextInput style={[styles.input, { minHeight: 70, textAlignVertical: 'top' }]} value={clear?.remarks} onChangeText={(v) => setClear((c) => (c ? { ...c, remarks: v } : c))} placeholder="Remarks (optional), e.g. laptop returned" placeholderTextColor="#94A3B8" multiline />
            <View style={styles.actions}>
              <TouchableOpacity style={[styles.btn, styles.secondary]} onPress={() => setClear(null)}><Text style={styles.secondaryText}>Cancel</Text></TouchableOpacity>
              <TouchableOpacity style={[styles.btn, styles.approve]} onPress={submitClear}><Text style={styles.primaryText}>Mark cleared</Text></TouchableOpacity>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      {/* Exit interview */}
      <Modal visible={!!exit} transparent animationType="slide" onRequestClose={() => setExit(null)}>
        <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={styles.bottom}>
          <View style={styles.sheet}>
            <View style={styles.sheetHead}><Text style={[styles.sheetTitle, { flex: 1 }]}>Exit interview</Text><TouchableOpacity onPress={() => setExit(null)}><X size={20} color="#334155" /></TouchableOpacity></View>
            {exit && (
              <ScrollView contentContainerStyle={{ padding: 16, gap: 10 }} keyboardShouldPersistTaps="handled">
                <Text style={styles.label}>Leaving employee</Text>
                {leavers.length ? leavers.map((r) => {
                  const id = r.employeeId ?? r.employee?.id;
                  const on = exit.employeeId === id;
                  return (
                    <TouchableOpacity key={r.id} style={[styles.pick, on && styles.pickOn]} onPress={() => setExit((x) => (x ? { ...x, employeeId: id } : x))}>
                      <Avatar person={person(r)} size={28} />
                      <Text style={[styles.name, { flex: 1, fontWeight: on ? '800' : '600' }]}>{fullName(person(r))}</Text>
                      <Text style={styles.tiny}>{date(r.approvedLastWorkingDay || r.intendedLastWorkingDay)}</Text>
                    </TouchableOpacity>
                  );
                }) : <Text style={styles.sub}>No approved resignations.</Text>}
                <Text style={styles.label}>Overall rating</Text>
                <View style={{ flexDirection: 'row', gap: 6 }}>
                  {[1, 2, 3, 4, 5].map((n) => (
                    <TouchableOpacity key={n} onPress={() => setExit((x) => (x ? { ...x, rating: n } : x))}>
                      <Star size={30} color="#F59E0B" fill={n <= exit.rating ? '#F59E0B' : 'transparent'} />
                    </TouchableOpacity>
                  ))}
                </View>
                <TextInput style={[styles.input, { minHeight: 110, textAlignVertical: 'top' }]} value={exit.feedback} onChangeText={(v) => setExit((x) => (x ? { ...x, feedback: v } : x))} multiline placeholder="What they said: reasons, suggestions" placeholderTextColor="#94A3B8" />
                <TouchableOpacity style={[styles.submit, (!exit.employeeId || !exit.rating || !exit.feedback.trim()) && { opacity: 0.5 }]} disabled={!exit.employeeId || !exit.rating || !exit.feedback.trim()} onPress={submitExit}>
                  <Text style={styles.primaryText}>Save</Text>
                </TouchableOpacity>
              </ScrollView>
            )}
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </AppScreen>
  );
}

function Empty({ title, text }: { title: string; text: string }) {
  return (
    <View style={styles.emptyCard}>
      <View style={styles.emptyIco}><LogOut size={22} color="#1373E5" /></View>
      <Text style={styles.emptyTitle}>{title}</Text>
      <Text style={styles.emptyText}>{text}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  tTrack: { flexDirection: 'row', borderRadius: 14, padding: 4, gap: 2, backgroundColor: 'rgba(255,255,255,0.16)' },
  tTab: { flexGrow: 1, flexBasis: 'auto', flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 4, paddingVertical: 9, paddingHorizontal: 2, borderRadius: 10 },
  tTabOn: { backgroundColor: '#FFFFFF', elevation: 1 },
  tText: { fontSize: 12, fontWeight: '500', color: '#DBEAFE' },
  tTextOn: { color: '#1373E5', fontWeight: '600' },
  tCount: { minWidth: 16, paddingHorizontal: 4, height: 16, borderRadius: 8, backgroundColor: 'rgba(255,255,255,0.2)', alignItems: 'center', justifyContent: 'center' },
  tCountText: { fontSize: 10.5, fontWeight: '700', color: '#fff' },
  emptyCard: { alignItems: 'center', gap: 8, backgroundColor: '#fff', borderRadius: 16, borderWidth: 1, borderColor: '#E8EDF4', paddingVertical: 32, paddingHorizontal: 20 },
  emptyIco: { width: 56, height: 56, borderRadius: 28, backgroundColor: '#EAF2FE', alignItems: 'center', justifyContent: 'center', marginBottom: 4 },
  emptyTitle: { fontSize: 15, fontWeight: '700', color: '#0F172A' },
  emptyText: { fontSize: 12.5, color: '#64748B', textAlign: 'center', lineHeight: 18, maxWidth: 260 },
  list: { paddingHorizontal: 16, paddingBottom: 120, gap: 10 },
  tabs: { flexDirection: 'row', backgroundColor: '#F1F5F9', borderRadius: 12, padding: 3, gap: 3 },
  tab: { flex: 1, alignItems: 'center', paddingVertical: 9, borderRadius: 9 },
  tabOn: { backgroundColor: '#fff' },
  tabText: { fontSize: 12, fontWeight: '700', color: '#64748B' },
  tabTextOn: { color: '#0F172A' },
  mine: { backgroundColor: '#FFF7ED', borderRadius: 14, borderWidth: 1, borderColor: '#FED7AA', padding: 12, gap: 2 },
  search: { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: '#fff', borderWidth: 1, borderColor: '#E2E8F0', borderRadius: 12, paddingHorizontal: 12, height: 42 },
  searchInput: { flex: 1, fontSize: 14, color: '#0F172A', paddingVertical: 0 },
  chip: { paddingHorizontal: 12, paddingVertical: 6, borderRadius: 999, backgroundColor: '#fff', borderWidth: 1, borderColor: '#E2E8F0' },
  chipOn: { backgroundColor: '#1373E5', borderColor: '#1373E5' },
  chipText: { fontSize: 12, fontWeight: '600', color: '#475569' },
  chipTextOn: { color: '#fff' },
  card: { backgroundColor: '#fff', borderRadius: 14, borderWidth: 1, borderColor: '#E8EDF4', padding: 12, gap: 8 },
  cardTop: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  name: { fontSize: 14, fontWeight: '700', color: '#0F172A' },
  sub: { fontSize: 11.5, color: '#64748B' },
  tiny: { fontSize: 11, color: '#94A3B8' },
  reason: { fontSize: 12.5, lineHeight: 18, color: '#475569' },
  pill: { fontSize: 10.5, fontWeight: '700', paddingHorizontal: 8, paddingVertical: 3, borderRadius: 999, overflow: 'hidden' },
  stars: { fontSize: 14, color: '#F59E0B' },
  task: { flexDirection: 'row', alignItems: 'flex-start', gap: 10, paddingVertical: 8, borderTopWidth: 1, borderTopColor: '#F1F5F9' },
  taskName: { fontSize: 14, fontWeight: '600', color: '#0F172A' },
  taskDone: { color: '#94A3B8', textDecorationLine: 'line-through' },
  actions: { flexDirection: 'row', gap: 10, marginTop: 4 },
  btn: { flex: 1, height: 38, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  reject: { backgroundColor: '#FEF2F2', borderWidth: 1, borderColor: '#FECACA' },
  rejectText: { color: '#B91C1C', fontWeight: '800' },
  rejectSolid: { backgroundColor: '#DC2626' },
  approve: { backgroundColor: '#16A34A' },
  secondary: { backgroundColor: '#F1F5F9' },
  secondaryText: { color: '#334155', fontWeight: '700' },
  primaryText: { color: '#fff', fontWeight: '800', fontSize: 14 },
  primaryBtn: { flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 12, height: 38, borderRadius: 12, backgroundColor: '#1373E5' },
  dangerBtn: { paddingHorizontal: 14, height: 42, borderRadius: 12, backgroundColor: '#FEF2F2', borderWidth: 1, borderColor: '#FECACA', justifyContent: 'center' },
  dangerBtnText: { color: '#B91C1C', fontWeight: '800', fontSize: 13 },
  empty: { textAlign: 'center', color: theme.colors.textSecondary, marginTop: 30, paddingHorizontal: 24 },
  bottom: { flex: 1, backgroundColor: 'rgba(15,23,42,0.4)', justifyContent: 'flex-end' },
  fCard: { paddingLeft: 16, overflow: 'hidden' },
  fStripe: { position: 'absolute', left: 0, top: 0, bottom: 0, width: 4 },
  fAmt: { fontSize: 14, fontWeight: '800', color: '#0F172A' },
  fMeta: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 6, paddingTop: 8, borderTopWidth: 1, borderTopColor: '#F1F5F9' },
  fMetaText: { fontSize: 11.5, color: '#64748B' },
  fDot: { fontSize: 10, color: '#CBD5E1' },
  dd: { height: 42, maxWidth: 140, borderRadius: 12, borderWidth: 1, borderColor: '#E2E8F0', backgroundColor: '#fff', paddingHorizontal: 10, flexDirection: 'row', alignItems: 'center', gap: 4 },
  ddText: { fontSize: 12.5, color: '#334155', fontWeight: '500', flexShrink: 1 },
  ddList: { backgroundColor: '#fff', borderRadius: 12, borderWidth: 1, borderColor: '#E2E8F0', overflow: 'hidden' },
  ddItem: { height: 40, paddingHorizontal: 14, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  ddItemText: { fontSize: 13, color: '#334155' },
  fRow: { flexDirection: 'row', gap: 8, backgroundColor: '#F8FAFC', borderRadius: 10, padding: 10 },
  fCell: { flex: 1 },
  fLine: { flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 11, borderBottomWidth: 1, borderBottomColor: '#F1F5F9' },
  fLineL: { fontSize: 12.5, color: '#64748B' },
  fLineV: { fontSize: 13, color: '#0F172A', fontWeight: '600' },
  fNet: { alignItems: 'center', gap: 4, backgroundColor: '#EAF2FE', borderRadius: 12, padding: 14 },
  fNetV: { fontSize: 20, fontWeight: '800', color: '#0F172A' },
  grab: { alignSelf: 'center', width: 40, height: 4, borderRadius: 2, backgroundColor: '#E2E8F0', marginTop: 8, marginBottom: 8 },
  dClose: { width: 34, height: 34, borderRadius: 17, backgroundColor: '#F1F5F9', alignItems: 'center', justifyContent: 'center' },
  dStatus: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', backgroundColor: '#F8FAFC', borderRadius: 12, padding: 12 },
  dGrid: { backgroundColor: '#fff', borderRadius: 12, borderWidth: 1, borderColor: '#E8EDF4', paddingHorizontal: 12 },
  dItem: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: '#F1F5F9' },
  dIco: { width: 30, height: 30, borderRadius: 8, backgroundColor: '#EAF2FE', alignItems: 'center', justifyContent: 'center' },
  dLabel: { fontSize: 11, color: '#64748B', fontWeight: '600' },
  dValue: { fontSize: 13, color: '#0F172A', fontWeight: '600', marginTop: 1 },
  dSub: { fontSize: 11, color: '#94A3B8' },
  dNote: { backgroundColor: '#F8FAFC', borderRadius: 12, padding: 12, gap: 6 },
  dNoteHead: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  dFoot: { flexDirection: 'row', gap: 8, paddingHorizontal: 16, paddingTop: 10, borderTopWidth: 1, borderTopColor: '#F1F5F9' },
  dOutline: { backgroundColor: '#fff', borderWidth: 1, borderColor: '#E2E8F0' },
  dOutlineText: { color: '#334155', fontWeight: '600', fontSize: 13 },
  sheet: { backgroundColor: '#fff', borderTopLeftRadius: 22, borderTopRightRadius: 22, maxHeight: '90%', paddingBottom: 30 },
  sheetHead: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 16, borderBottomWidth: 1, borderBottomColor: '#F1F5F9' },
  sheetTitle: { fontSize: 16, fontWeight: '800', color: '#0F172A' },
  center: { flex: 1, backgroundColor: 'rgba(15,23,42,0.45)', justifyContent: 'center', padding: 20 },
  dialog: { backgroundColor: '#fff', borderRadius: 20, padding: 18, gap: 10 },
  label: { fontSize: 12, fontWeight: '700', color: '#64748B' },
  input: { borderWidth: 1, borderColor: '#E2E8F0', borderRadius: 12, paddingHorizontal: 12, paddingVertical: 11, fontSize: 14, color: '#0F172A', backgroundColor: '#F8FAFC' },
  pick: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 10, borderRadius: 12, borderWidth: 1, borderColor: '#E2E8F0' },
  pickOn: { borderColor: '#1373E5', backgroundColor: '#EFF6FF' },
  submit: { height: 48, borderRadius: 12, backgroundColor: '#1373E5', alignItems: 'center', justifyContent: 'center', marginTop: 4 },
  submitDanger: { height: 48, borderRadius: 12, backgroundColor: '#DC2626', alignItems: 'center', justifyContent: 'center', marginTop: 4 },
});
