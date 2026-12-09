import React, { useCallback, useEffect, useState } from 'react';
import {
  View, Text, StyleSheet, ScrollView, TouchableOpacity, RefreshControl, ActivityIndicator, Alert, TextInput, Modal,
} from 'react-native';
import { useFocusEffect, useNavigation, useRoute } from '@react-navigation/native';
import { ChevronLeft, ChevronRight, Plus, Pencil, Trash2, AlertTriangle, ChevronDown, ChevronUp, Clock, Briefcase } from 'lucide-react-native';
import IssueDetailModal from '../Projects/modals/IssueDetailModal';
import { useProjectStore } from '../../store/projectStore';
import { projectService } from '../../api/projectService';
import AppScreen from '../../components/AppScreen';
import BlueHeader, { HEADER_OVERLAP } from '../../components/BlueHeader';
import AttendanceChips from '../../components/AttendanceChips';
import { timesheetService as ts, TsDay, TsEntry, TsPending, TsStatus, TsWeek } from '../../api/timesheetService';

const BLUE = '#1373E5';
const STATUS: Record<TsStatus, { label: string; bg: string; fg: string }> = {
  NOT_SUBMITTED: { label: 'Not submitted', bg: '#F1F5F9', fg: '#475569' },
  SUBMITTED: { label: 'Waiting for review', bg: '#FEF3C7', fg: '#B45309' },
  APPROVED: { label: 'Approved', bg: '#DCFCE7', fg: '#15803D' },
  REJECTED: { label: 'Rejected', bg: '#FEE2E2', fg: '#B91C1C' },
};
const OFF: Record<string, { bg: string; fg: string }> = {
  HOLIDAY: { bg: '#EDE9FE', fg: '#6D28D9' },
  LEAVE: { bg: '#E0F2FE', fg: '#0369A1' },
  LOP: { bg: '#FEE2E2', fg: '#B91C1C' },
  WEEK_OFF: { bg: '#F1F5F9', fg: '#475569' },
};
const KIND: Record<string, string> = { TICKET: 'Ticket', FIELD_VISIT: 'Field visit', WORK: 'Added work' };

const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
/** Monday of the week holding `d`, the same week the web shows. */
const mondayOf = (d: Date) => {
  const m = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  m.setDate(m.getDate() - ((m.getDay() + 6) % 7));
  return m;
};
const addDays = (d: Date, n: number) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
const asDate = (s: string) => new Date(`${s.slice(0, 10)}T00:00:00`);
const dayLabel = (s: string) => asDate(s).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
const time = (s: string | null) => (s ? new Date(s).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' }) : '—');
/** Hours as "7h 30m", the web's format. */
const hm = (n: number) => {
  const t = Math.round((n || 0) * 60);
  const hh = Math.floor(t / 60), mm = t % 60;
  return hh && mm ? `${hh}h ${mm}m` : hh ? `${hh}h` : `${mm}m`;
};
const personName = (p: { firstName: string; lastName?: string | null }) => `${p.firstName} ${p.lastName || ''}`.trim();
const kindLabel = (e: TsEntry) => KIND[e.kind || ''] ?? (e.source === 'MANUAL' ? 'Manual' : 'Timer');

type WorkForm = { date: string; id: number | null; hours: string; mins: string; description: string; issueId: number | null };

/**
 * The weekly timesheet (same as the web's My timesheet): each day's clocked-in
 * hours beside the hours booked to tasks, tickets, field visits and added work,
 * submitted a day at a time. Reviewers get "To review" with each person's
 * entries one tap away.
 */
export default function WeeklyTimesheetScreen() {
  const navigation = useNavigation<any>();
  const routeGroup: 'attendance' | 'delivery' = (useRoute<any>().params?.group === 'delivery') ? 'delivery' : 'attendance';
  const [tab, setTab] = useState<'MINE' | 'REVIEW'>('MINE');
  const [weekStart, setWeekStart] = useState(() => mondayOf(new Date()));
  const [week, setWeek] = useState<TsWeek | null>(null);
  const [pending, setPending] = useState<TsPending[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const [detail, setDetail] = useState<{ issue: any; projectId: number } | null>(null);
  const [opening, setOpening] = useState<number | null>(null);
  /** Tap on a logged task: find its project, load the task and show the full details. */
  const openTask = async (e: TsEntry) => {
    if (!e.issueId || opening) return;
    setOpening(e.id);
    try {
      const known = [...tasks.onDate, ...tasks.all].find((x: any) => x.id === e.issueId && x.projectId);
      let pid: number | undefined = known?.projectId;
      if (!pid) {
        const projects: any[] = await projectService.getProjects();
        const keyPrefix = (e.issueKey || '').replace(/-\d+$/, '');
        pid = projects.find((p) => p.key === keyPrefix || p.key === e.projectCode || p.name === e.projectName)?.id;
      }
      if (!pid) { Alert.alert('Task not found', 'You may not have access to this project.'); return; }
      // Load the project like the project page does, so the task window has
      // the board, permissions and the latest copy of the task.
      await useProjectStore.getState().fetchProjectDetails(pid);
      const issue = useProjectStore.getState().currentIssues.find((x: any) => x.id === e.issueId);
      if (!issue) { Alert.alert('Task not found', 'It may have been deleted or moved.'); return; }
      setDetail({ issue, projectId: pid });
    } catch {
      Alert.alert('Could not open task', 'Please try again.');
    } finally { setOpening(null); }
  };
  const [busy, setBusy] = useState<string | null>(null);
  const [rejecting, setRejecting] = useState<TsPending | null>(null);
  const [reason, setReason] = useState('');
  // Reviewer: the person's day opened under a pending card.
  const [peek, setPeek] = useState<{ id: number; day: TsDay | null } | null>(null);
  // Add / edit work.
  const [work, setWork] = useState<WorkForm | null>(null);
  const [tasks, setTasks] = useState<{ onDate: any[]; all: any[] }>({ onDate: [], all: [] });
  const [taskScope, setTaskScope] = useState<'date' | 'all'>('date');
  const [saving, setSaving] = useState(false);

  const today = ymd(new Date());
  const isThisWeek = ymd(weekStart) === ymd(mondayOf(new Date()));

  const load = useCallback(async () => {
    try {
      const [w, p] = await Promise.all([
        ts.myWeek(ymd(weekStart), ymd(addDays(weekStart, 6))),
        ts.pending().catch(() => [] as TsPending[]),
      ]);
      setWeek(w);
      setPending(p);
    } catch (e: any) {
      Alert.alert('Could not load', e?.response?.data?.message || 'Please try again.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [weekStart]);

  useEffect(() => { setLoading(true); load(); }, [load]);
  useFocusEffect(useCallback(() => { load(); }, [load]));

  const submit = (day: TsDay) => {
    const again = day.status === 'SUBMITTED' || day.status === 'REJECTED';
    Alert.alert(
      again ? 'Submit again?' : 'Submit this day?',
      `${dayLabel(day.date)} · ${hm(day.loggedHours)} logged${day.unloggedHours > 0 ? ` · ${hm(day.unloggedHours)} of your clocked-in time is not logged` : ''}`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Submit',
          onPress: async () => {
            setBusy(day.date);
            try { await ts.submitDay(day.date); await load(); } catch (e: any) {
              Alert.alert('Could not submit', e?.response?.data?.message || 'Please try again.');
            } finally { setBusy(null); }
          },
        },
      ],
    );
  };

  const decide = async (p: TsPending, decision: 'APPROVED' | 'REJECTED', why?: string) => {
    setBusy(`r${p.id}`);
    try {
      await ts.review(p.employee.id, p.date.slice(0, 10), decision, why);
      setPending((list) => list.filter((x) => x.id !== p.id));
      setRejecting(null);
      setReason('');
    } catch (e: any) {
      Alert.alert('Could not save', e?.response?.data?.message || 'Please try again.');
    } finally { setBusy(null); }
  };

  const togglePeek = async (p: TsPending) => {
    if (peek?.id === p.id) { setPeek(null); return; }
    setPeek({ id: p.id, day: null });
    const d = p.date.slice(0, 10);
    try {
      const w = await ts.employeeWeek(p.employee.id, d, d);
      setPeek((cur) => (cur?.id === p.id ? { id: p.id, day: w.days.find((x) => x.date.slice(0, 10) === d) || w.days[0] || null } : cur));
    } catch (e: any) {
      setPeek(null);
      Alert.alert('Could not load', e?.response?.data?.message || 'Please try again.');
    }
  };

  const openWork = (date: string, e?: TsEntry) => {
    const total = e ? Math.round((e.hours || 0) * 60) : 60;
    setWork({
      date, id: e?.workId ?? null,
      hours: String(Math.floor(total / 60)), mins: String(total % 60),
      description: e ? e.note || e.title || '' : '', issueId: e?.issueId ?? null,
    });
    setTasks({ onDate: [], all: [] });
    setTaskScope('date');
    ts.myTasks(date).then((r) => { setTasks(r); if (!r.onDate?.length) setTaskScope('all'); }).catch(() => {});
  };

  const pickTask = (t: any) => {
    setWork((f) => f && ({
      ...f,
      issueId: f.issueId === t.id ? null : t.id,
      description: f.description.trim() || f.issueId === t.id ? f.description : `${t.key} · ${t.title}`,
    }));
  };

  const saveWork = async () => {
    if (!work) return;
    const minutes = (Number(work.hours) || 0) * 60 + (Number(work.mins) || 0);
    if (minutes < 5) { Alert.alert('Add work', 'Enter how long it took.'); return; }
    if (work.description.trim().length < 3) { Alert.alert('Add work', 'Describe what you did.'); return; }
    const task = [...tasks.onDate, ...tasks.all].find((x) => x.id === work.issueId);
    const body = { date: work.date, minutes, description: work.description.trim(), issueId: task?.id ?? work.issueId ?? null, projectId: task?.projectId ?? null };
    setSaving(true);
    try {
      if (work.id) await ts.updateWork(work.id, body); else await ts.addWork(body);
      setWork(null);
      await load();
    } catch (e: any) {
      Alert.alert('Could not save', e?.response?.data?.message || 'Please try again.');
    } finally { setSaving(false); }
  };

  const deleteWork = (e: TsEntry) => {
    if (!e.workId) return;
    Alert.alert('Delete this work entry?', e.note || e.title || undefined, [
      { text: 'Keep', style: 'cancel' },
      {
        text: 'Delete', style: 'destructive', onPress: async () => {
          try { await ts.deleteWork(e.workId!); await load(); } catch (err: any) {
            Alert.alert('Could not delete', err?.response?.data?.message || 'Please try again.');
          }
        },
      },
    ]);
  };

  const flagsOf = (d: TsDay) => [
    d.overLogged && 'More hours logged than clocked in',
    d.loggedWithoutLogin && 'Hours logged but no clock-in',
    d.hasImplausibleEntry && 'One entry is unusually long',
    d.changedSinceSubmission && d.status !== 'NOT_SUBMITTED' && 'Changed since submitted',
    d.autoClockedOut && 'Clock-out was automatic, so clocked-in hours are an estimate',
  ].filter(Boolean) as string[];

  const renderEntries = (d: TsDay, mine: boolean) => (
    <View style={s.entries}>
      {(d.clockIn || d.clockOut || d.sessionOpen) && (
        <View style={s.inOut}><Clock size={12} color="#64748B" /><Text style={s.meta}>In {time(d.clockIn)}  ·  Out {d.sessionOpen ? 'still in' : time(d.clockOut)}</Text></View>
      )}
      {d.entries.length === 0 ? <Text style={s.meta}>Nothing logged this day.</Text> : d.entries.map((e) => {
        const editable = mine && e.kind === 'WORK' && !!e.workId && d.status !== 'APPROVED';
        const isTask = !!e.issueId && !!e.issueKey;
        return (
          <TouchableOpacity key={`${e.kind}-${e.id}`} style={s.entry} activeOpacity={isTask ? 0.7 : 1} disabled={!isTask} onPress={() => openTask(e)}>
            <View style={s.flex}>
              {isTask && <Text style={s.entryKey}>{e.issueKey}</Text>}
              <Text style={s.entryTitle} numberOfLines={2}>{isTask ? e.issueTitle : e.title || e.note || kindLabel(e)}</Text>
              <View style={s.entryMetaRow}>
                <View style={s.kindChip}><Text style={s.kindText}>{kindLabel(e)}</Text></View>
                <Briefcase size={11} color="#94A3B8" />
                <Text style={[s.meta, s.flex]} numberOfLines={1}>{e.projectName || 'General'}{e.endedAt ? ` · ${time(e.startedAt)}–${time(e.endedAt)}` : ''}</Text>
              </View>
              {!!e.note && isTask && <Text style={s.note} numberOfLines={2}>{e.note}</Text>}
            </View>
            <View style={{ alignItems: 'flex-end', gap: 8 }}>
              {opening === e.id ? <ActivityIndicator size="small" color="#1373E5" /> : <View style={s.hoursPill}><Text style={s.entryHours}>{hm(e.hours)}</Text></View>}
              {editable ? (
                <View style={s.entryActions}>
                  <TouchableOpacity hitSlop={6} onPress={() => openWork(d.date.slice(0, 10), e)}><Pencil size={15} color="#475569" /></TouchableOpacity>
                  <TouchableOpacity hitSlop={6} onPress={() => deleteWork(e)}><Trash2 size={15} color="#DC2626" /></TouchableOpacity>
                </View>
              ) : isTask ? <ChevronRight size={16} color="#CBD5E1" /> : null}
            </View>
          </TouchableOpacity>
        );
      })}
    </View>
  );

  const renderDay = (d: TsDay) => {
    const key = d.date.slice(0, 10);
    const st = STATUS[d.status];
    const expanded = open === key;
    const future = key > today;
    const off = d.offDay;
    const offTone = off ? OFF[off.type] || OFF.WEEK_OFF : null;
    const fullOff = !!off && !off.halfDay && !(d.loginHours > 0) && !(d.loggedHours > 0);
    const canSubmit = !future && d.loggedHours > 0 && d.status !== 'APPROVED' && (d.status !== 'SUBMITTED' || d.changedSinceSubmission);
    const canAdd = !future && d.status !== 'APPROVED';
    const flags = flagsOf(d);
    const ratio = d.loginHours > 0 ? Math.min(1, d.loggedHours / d.loginHours) : d.loggedHours > 0 ? 1 : 0;

    return (
      <View key={key} style={[s.card, key === today && s.today, fullOff && s.offCard]}>
        <TouchableOpacity onPress={() => setOpen(expanded ? null : key)} activeOpacity={0.7}>
          <View style={s.dayHead}>
            <View style={s.dateTile}>
              <Text style={s.dateDow}>{asDate(key).toLocaleDateString('en-GB', { weekday: 'short' })}</Text>
              <Text style={s.dateNum}>{asDate(key).getDate()}</Text>
            </View>
            <View style={s.flex}>
              <View style={s.pillRow}>
                {key === today && <Text style={s.todayTag}>Today</Text>}
                {!!off && offTone && (
                  <View style={[s.pill, { backgroundColor: offTone.bg }]}><Text style={[s.pillText, { color: offTone.fg }]}>{off.label}{off.halfDay ? ' · half' : ''}</Text></View>
                )}
                {(d.loggedHours > 0 || d.status !== 'NOT_SUBMITTED') && (
                  <View style={[s.pill, { backgroundColor: st.bg }]}><Text style={[s.pillText, { color: st.fg }]}>{st.label}</Text></View>
                )}
              </View>
              {fullOff ? <Text style={s.meta}>No work expected</Text> : (
                <>
                  <Text style={s.dayLine}>
                    <Text style={s.dayStrong}>{hm(d.loggedHours)}</Text> logged of {d.sessionOpen ? 'running' : hm(d.loginHours)} clocked in
                  </Text>
                  <View style={s.bar}><View style={[s.barFill, { width: `${ratio * 100}%` }, d.overLogged && { backgroundColor: '#D97706' }]} /></View>
                </>
              )}
            </View>
            {expanded ? <ChevronUp size={18} color="#94A3B8" /> : <ChevronDown size={18} color="#94A3B8" />}
          </View>
        </TouchableOpacity>

        {d.unloggedHours > 0.5 && !fullOff && <Text style={[s.flag, { marginTop: 6 }]}>{hm(d.unloggedHours)} of clocked-in time not logged</Text>}
        {flags.map((f) => (
          <View key={f} style={s.flagRow}><AlertTriangle size={12} color="#B45309" /><Text style={s.flag}>{f}</Text></View>
        ))}
        {d.status === 'REJECTED' && !!d.rejectionReason && <Text style={s.rejected}>Rejected: “{d.rejectionReason}”</Text>}
        {d.status === 'APPROVED' && !!d.reviewedBy && <Text style={s.meta}>Approved by {personName(d.reviewedBy)}</Text>}

        {expanded && renderEntries(d, true)}

        {(canAdd || canSubmit) && (expanded || canSubmit) && (
          <View style={s.actions}>
            {canAdd && expanded && (
              <TouchableOpacity style={s.ghostBtn} onPress={() => openWork(key)} activeOpacity={0.85}>
                <Plus size={15} color={BLUE} /><Text style={s.ghostText}>Add work</Text>
              </TouchableOpacity>
            )}
            {canSubmit && (
              <TouchableOpacity style={s.submit} disabled={busy === key} onPress={() => submit(d)} activeOpacity={0.85}>
                {busy === key ? <ActivityIndicator color="#fff" /> : (
                  <Text style={s.submitText}>{d.status === 'NOT_SUBMITTED' ? 'Submit day' : 'Submit again'}</Text>
                )}
              </TouchableOpacity>
            )}
          </View>
        )}
      </View>
    );
  };

  const reviewing = tab === 'REVIEW' && pending.length > 0;
  const totals = week?.totals;

  return (
    <AppScreen hideHeader>
      {({ openDrawer }) => (
        <ScrollView
          contentContainerStyle={s.scroll}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); load(); }} />}>
          <BlueHeader
            title="Timesheets"
            crumb={routeGroup === 'delivery' ? 'Delivery' : 'Attendance'}
            subtitle={reviewing ? `${pending.length} day${pending.length === 1 ? '' : 's'} waiting for you` : 'Hours logged against your work'}
            onBack={navigation.canGoBack() ? () => navigation.goBack() : undefined}
            onMenu={openDrawer}>
            <View style={{ marginBottom: 12 }}><AttendanceChips group={routeGroup} active="/timesheets" /></View>
            {pending.length > 0 && (
              <View style={s.chips}>
                {(['MINE', 'REVIEW'] as const).map((t) => (
                  <TouchableOpacity key={t} style={[s.chip, tab === t && s.chipOn]} onPress={() => setTab(t)} activeOpacity={0.85}>
                    <Text style={[s.chipText, tab === t && s.chipTextOn]}>{t === 'MINE' ? 'My week' : `To review · ${pending.length}`}</Text>
                  </TouchableOpacity>
                ))}
              </View>
            )}
            {!reviewing && (
              <View style={s.weekBar}>
                <TouchableOpacity style={s.navBtn} onPress={() => setWeekStart(addDays(weekStart, -7))}><ChevronLeft size={18} color="#fff" /></TouchableOpacity>
                <TouchableOpacity onPress={() => setWeekStart(mondayOf(new Date()))} disabled={isThisWeek} style={s.flex}>
                  <Text style={s.weekText}>{dayLabel(ymd(weekStart))} – {dayLabel(ymd(addDays(weekStart, 6)))}</Text>
                  {!isThisWeek && <Text style={s.weekHint}>Tap for this week</Text>}
                </TouchableOpacity>
                <TouchableOpacity style={[s.navBtn, isThisWeek && { opacity: 0.35 }]} disabled={isThisWeek} onPress={() => setWeekStart(addDays(weekStart, 7))}>
                  <ChevronRight size={18} color="#fff" />
                </TouchableOpacity>
              </View>
            )}
          </BlueHeader>

          <View style={{ marginTop: -HEADER_OVERLAP, gap: 10 }}>
            {!reviewing ? (
              <>
                <View style={[s.card, s.totals]}>
                  <Stat label="Clocked in" value={totals ? hm(totals.loginHours) : '—'} />
                  <View style={s.divider} />
                  <Stat label="Logged" value={totals ? hm(totals.loggedHours) : '—'} color={BLUE} />
                  <View style={s.divider} />
                  <Stat label="Not logged" value={totals ? hm(totals.unloggedHours) : '—'} color={totals && totals.unloggedHours > 1 ? '#D97706' : undefined} />
                </View>
                {loading && !week ? <ActivityIndicator style={{ marginTop: 30 }} color={BLUE} /> : week?.days.map(renderDay)}
                <Text style={s.hint}>Time logged on a task, ticket or field visit shows here by itself. Use Add work for anything else.</Text>
              </>
            ) : (
              <>
                {pending.map((p) => {
                  const peeking = peek?.id === p.id;
                  return (
                    <View key={p.id} style={s.card}>
                      <TouchableOpacity style={s.dayHead} onPress={() => togglePeek(p)} activeOpacity={0.7}>
                        <View style={s.avatar}><Text style={s.avatarText}>{(p.employee.firstName[0] + (p.employee.lastName?.[0] || '')).toUpperCase()}</Text></View>
                        <View style={s.flex}>
                          <Text style={s.dayTitle}>{personName(p.employee)}</Text>
                          <Text style={s.meta}>{dayLabel(p.date)} · {hm(p.submittedHours ?? 0)} submitted</Text>
                        </View>
                        {peeking ? <ChevronUp size={18} color="#94A3B8" /> : <ChevronDown size={18} color="#94A3B8" />}
                      </TouchableOpacity>
                      {peeking && (peek?.day ? (
                        <>
                          <Text style={[s.dayLine, { marginTop: 8 }]}>
                            <Text style={s.dayStrong}>{hm(peek.day.loggedHours)}</Text> logged of {hm(peek.day.loginHours)} clocked in
                          </Text>
                          {flagsOf(peek.day).map((f) => (
                            <View key={f} style={s.flagRow}><AlertTriangle size={12} color="#B45309" /><Text style={s.flag}>{f}</Text></View>
                          ))}
                          {renderEntries(peek.day, false)}
                        </>
                      ) : <ActivityIndicator style={{ marginTop: 10 }} color={BLUE} />)}
                      <View style={s.actions}>
                        <TouchableOpacity style={[s.reviewBtn, s.reject]} disabled={!!busy} onPress={() => { setReason(''); setRejecting(p); }}>
                          <Text style={s.rejectText}>Reject</Text>
                        </TouchableOpacity>
                        <TouchableOpacity style={[s.reviewBtn, s.approve]} disabled={!!busy} onPress={() => decide(p, 'APPROVED')}>
                          {busy === `r${p.id}` ? <ActivityIndicator color="#fff" /> : <Text style={s.approveText}>Approve</Text>}
                        </TouchableOpacity>
                      </View>
                    </View>
                  );
                })}
                <Text style={s.hint}>Tap a person to see what they logged before deciding.</Text>
              </>
            )}
          </View>

          {/* Reject with a reason */}
          <Modal visible={!!rejecting} transparent animationType="fade" onRequestClose={() => setRejecting(null)}>
            <View style={s.backdrop}>
              <View style={s.dialog}>
                <Text style={s.dayTitle}>Reject {rejecting ? personName(rejecting.employee) : ''}'s day?</Text>
                <Text style={s.meta}>{rejecting ? dayLabel(rejecting.date) : ''} · they will see your reason</Text>
                <TextInput style={s.input} placeholder="Reason (required)" placeholderTextColor="#94A3B8" value={reason} onChangeText={setReason} multiline />
                <View style={s.actions}>
                  <TouchableOpacity style={[s.reviewBtn, s.cancel]} onPress={() => setRejecting(null)}><Text style={s.cancelText}>Cancel</Text></TouchableOpacity>
                  <TouchableOpacity
                    style={[s.reviewBtn, s.rejectSolid, !reason.trim() && { opacity: 0.5 }]}
                    disabled={!reason.trim() || !!busy}
                    onPress={() => rejecting && decide(rejecting, 'REJECTED', reason.trim())}>
                    {busy ? <ActivityIndicator color="#fff" /> : <Text style={s.approveText}>Reject</Text>}
                  </TouchableOpacity>
                </View>
              </View>
            </View>
          </Modal>

          {/* Add or edit work */}
          <Modal visible={!!work} transparent animationType="slide" onRequestClose={() => setWork(null)}>
            <TouchableOpacity style={s.sheetBackdrop} activeOpacity={1} onPress={() => setWork(null)} />
            <View style={s.sheet}>
              <View style={s.grab} />
              <Text style={s.sheetTitle}>{work?.id ? 'Edit work' : 'Add work'}</Text>
              <Text style={s.meta}>{work ? dayLabel(work.date) : ''}</Text>
              <ScrollView style={{ maxHeight: 420 }} contentContainerStyle={{ gap: 10, paddingTop: 12 }} keyboardShouldPersistTaps="handled">
                <Text style={s.label}>How long</Text>
                <View style={s.actions}>
                  <View style={s.durBox}>
                    <TextInput style={s.durInput} value={work?.hours ?? ''} keyboardType="number-pad" maxLength={2}
                      onChangeText={(t) => setWork((f) => f && { ...f, hours: t.replace(/\D/g, '') })} />
                    <Text style={s.durUnit}>hours</Text>
                  </View>
                  <View style={s.durBox}>
                    <TextInput style={s.durInput} value={work?.mins ?? ''} keyboardType="number-pad" maxLength={2}
                      onChangeText={(t) => setWork((f) => f && { ...f, mins: t.replace(/\D/g, '') })} />
                    <Text style={s.durUnit}>min</Text>
                  </View>
                </View>

                <View style={s.rowBetween}>
                  <Text style={s.label}>Task (optional)</Text>
                  <View style={s.miniSeg}>
                    {(['date', 'all'] as const).map((k) => (
                      <TouchableOpacity key={k} style={[s.miniBtn, taskScope === k && s.miniOn]} onPress={() => setTaskScope(k)}>
                        <Text style={[s.miniText, taskScope === k && s.miniTextOn]}>{k === 'date' ? 'That day' : 'All my tasks'}</Text>
                      </TouchableOpacity>
                    ))}
                  </View>
                </View>
                <ScrollView style={s.taskList} nestedScrollEnabled keyboardShouldPersistTaps="handled">
                  {(taskScope === 'date' ? tasks.onDate : tasks.all).length === 0 ? (
                    <Text style={[s.meta, { padding: 10 }]}>{taskScope === 'date' ? 'No tasks scheduled that day.' : 'No open tasks.'}</Text>
                  ) : (taskScope === 'date' ? tasks.onDate : tasks.all).slice(0, 30).map((t: any) => (
                    <TouchableOpacity key={t.id} style={[s.taskRow, work?.issueId === t.id && s.taskOn]} onPress={() => pickTask(t)}>
                      <Text style={s.taskKey}>{t.key}</Text>
                      <Text style={[s.flex, s.taskTitle]} numberOfLines={1}>{t.title}</Text>
                    </TouchableOpacity>
                  ))}
                </ScrollView>

                <Text style={s.label}>What did you do?</Text>
                <TextInput style={s.input} value={work?.description ?? ''} multiline placeholder="e.g. Site survey report for Block B" placeholderTextColor="#94A3B8"
                  onChangeText={(t) => setWork((f) => f && { ...f, description: t })} />
              </ScrollView>
              <View style={s.actions}>
                <TouchableOpacity style={[s.reviewBtn, s.cancel]} onPress={() => setWork(null)}><Text style={s.cancelText}>Cancel</Text></TouchableOpacity>
                <TouchableOpacity style={[s.reviewBtn, { backgroundColor: BLUE }]} disabled={saving} onPress={saveWork}>
                  {saving ? <ActivityIndicator color="#fff" /> : <Text style={s.approveText}>{work?.id ? 'Save' : 'Add work'}</Text>}
                </TouchableOpacity>
              </View>
            </View>
          </Modal>
          {detail && <IssueDetailModal visible issue={detail.issue} projectId={detail.projectId} onClose={() => setDetail(null)} />}
        </ScrollView>
      )}
    </AppScreen>
  );
}

function Stat({ label, value, color }: { label: string; value: string; color?: string }) {
  return (
    <View style={s.stat}>
      <Text style={[s.statValue, color ? { color } : null]}>{value}</Text>
      <Text style={s.statLabel}>{label}</Text>
    </View>
  );
}

const s = StyleSheet.create({
  scroll: { paddingHorizontal: 16, paddingBottom: 120 },
  flex: { flex: 1 },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  chips: { flexDirection: 'row', backgroundColor: 'rgba(255,255,255,0.16)', borderRadius: 12, padding: 3, marginBottom: 12 },
  chip: { flex: 1, paddingVertical: 8, borderRadius: 9, alignItems: 'center' },
  chipOn: { backgroundColor: '#fff' },
  chipText: { fontSize: 13, fontWeight: '600', color: '#DBEAFE' },
  chipTextOn: { color: BLUE },
  weekBar: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  navBtn: { width: 36, height: 36, borderRadius: 18, backgroundColor: 'rgba(255,255,255,0.16)', alignItems: 'center', justifyContent: 'center' },
  weekText: { fontSize: 15, fontWeight: '600', color: '#fff', textAlign: 'center' },
  weekHint: { fontSize: 11, color: '#BFDBFE', textAlign: 'center', marginTop: 1 },
  card: { backgroundColor: '#fff', borderRadius: 18, borderWidth: 1, borderColor: '#E2E8F0', padding: 14 },
  today: { borderColor: BLUE },
  offCard: { backgroundColor: '#F8FAFC' },
  totals: { flexDirection: 'row', alignItems: 'center', paddingVertical: 16 },
  divider: { width: 1, height: 32, backgroundColor: '#E2E8F0' },
  stat: { flex: 1, alignItems: 'center' },
  statValue: { fontSize: 18, fontWeight: '700', color: '#0F172A' },
  statLabel: { fontSize: 11.5, color: '#64748B', marginTop: 2 },
  dayHead: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  dateTile: { width: 44, height: 48, borderRadius: 12, backgroundColor: '#EAF3FD', alignItems: 'center', justifyContent: 'center' },
  dateDow: { fontSize: 10.5, fontWeight: '600', color: BLUE, textTransform: 'uppercase' },
  dateNum: { fontSize: 18, fontWeight: '700', color: '#0F172A', marginTop: -1 },
  pillRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, alignItems: 'center', marginBottom: 4 },
  todayTag: { fontSize: 12, fontWeight: '700', color: BLUE },
  pill: { paddingHorizontal: 8, paddingVertical: 2, borderRadius: 999 },
  pillText: { fontSize: 11, fontWeight: '600' },
  dayTitle: { fontSize: 15, fontWeight: '600', color: '#0F172A' },
  dayLine: { fontSize: 13, color: '#64748B' },
  dayStrong: { fontSize: 14, fontWeight: '700', color: '#0F172A' },
  bar: { height: 5, borderRadius: 3, backgroundColor: '#EEF2F7', marginTop: 6, overflow: 'hidden' },
  barFill: { height: 5, borderRadius: 3, backgroundColor: BLUE },
  flagRow: { flexDirection: 'row', alignItems: 'center', gap: 5, marginTop: 6 },
  flag: { fontSize: 12, color: '#B45309' },
  rejected: { fontSize: 12.5, color: '#B91C1C', marginTop: 6 },
  entries: { marginTop: 10, borderTopWidth: 1, borderTopColor: '#F1F5F9', paddingTop: 10, gap: 10 },
  entry: { flexDirection: 'row', gap: 10, alignItems: 'flex-start', backgroundColor: '#F8FAFC', borderWidth: 1, borderColor: '#EEF2F7', borderRadius: 12, padding: 10 },
  entryKey: { fontSize: 11, fontWeight: '600', color: '#1373E5', marginBottom: 2 },
  entryTitle: { fontSize: 13, fontWeight: '600', color: '#0F172A', lineHeight: 18 },
  entryMetaRow: { flexDirection: 'row', alignItems: 'center', gap: 5, marginTop: 5 },
  kindChip: { backgroundColor: '#E2E8F0', borderRadius: 6, paddingHorizontal: 6, paddingVertical: 1 },
  kindText: { fontSize: 10.5, fontWeight: '600', color: '#475569' },
  hoursPill: { backgroundColor: '#EAF2FE', borderRadius: 8, paddingHorizontal: 8, paddingVertical: 3 },
  inOut: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  entryHours: { fontSize: 12.5, fontWeight: '700', color: '#1373E5' },
  entryActions: { flexDirection: 'row', gap: 12, paddingTop: 2 },
  note: { fontSize: 12, color: '#64748B', fontStyle: 'italic', marginTop: 2 },
  meta: { fontSize: 12, color: '#64748B' },
  hint: { fontSize: 12, color: '#94A3B8', textAlign: 'center', marginTop: 4, paddingHorizontal: 12 },
  actions: { flexDirection: 'row', gap: 10, marginTop: 12 },
  ghostBtn: { flex: 1, height: 36, borderRadius: 10, borderWidth: 1, borderColor: '#BFDBFE', backgroundColor: '#EAF3FD', flexDirection: 'row', gap: 6, alignItems: 'center', justifyContent: 'center' },
  ghostText: { color: BLUE, fontWeight: '600', fontSize: 13 },
  submit: { flex: 1, height: 36, borderRadius: 10, backgroundColor: BLUE, alignItems: 'center', justifyContent: 'center' },
  submitText: { color: '#fff', fontWeight: '600', fontSize: 13 },
  avatar: { width: 40, height: 40, borderRadius: 20, backgroundColor: '#EAF3FD', alignItems: 'center', justifyContent: 'center' },
  avatarText: { color: BLUE, fontWeight: '700', fontSize: 13 },
  reviewBtn: { flex: 1, height: 36, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  reject: { borderWidth: 1, borderColor: '#FECACA', backgroundColor: '#FEF2F2' },
  rejectText: { color: '#B91C1C', fontWeight: '600' },
  rejectSolid: { backgroundColor: '#DC2626' },
  approve: { backgroundColor: '#16A34A' },
  approveText: { color: '#fff', fontWeight: '600' },
  cancel: { borderWidth: 1, borderColor: '#E2E8F0', backgroundColor: '#fff' },
  cancelText: { color: '#0F172A', fontWeight: '600' },
  backdrop: { flex: 1, backgroundColor: 'rgba(15,23,42,0.45)', justifyContent: 'center', padding: 24 },
  dialog: { backgroundColor: '#fff', borderRadius: 18, padding: 18, gap: 8 },
  input: { minHeight: 80, borderWidth: 1, borderColor: '#E2E8F0', borderRadius: 12, padding: 12, textAlignVertical: 'top', color: '#0F172A', backgroundColor: '#F8FAFC', fontSize: 14 },
  sheetBackdrop: { flex: 1, backgroundColor: 'rgba(15,23,42,0.45)' },
  sheet: { backgroundColor: '#fff', borderTopLeftRadius: 24, borderTopRightRadius: 24, padding: 20, paddingTop: 8, paddingBottom: 28 },
  grab: { alignSelf: 'center', width: 40, height: 4, borderRadius: 2, backgroundColor: '#CBD5E1', marginBottom: 12 },
  sheetTitle: { fontSize: 18, fontWeight: '700', color: '#0F172A' },
  label: { fontSize: 12.5, fontWeight: '600', color: '#475569' },
  durBox: { flex: 1, flexDirection: 'row', alignItems: 'center', height: 46, borderRadius: 12, borderWidth: 1, borderColor: '#E2E8F0', backgroundColor: '#F8FAFC', paddingHorizontal: 12 },
  durInput: { flex: 1, fontSize: 16, fontWeight: '600', color: '#0F172A', padding: 0 },
  durUnit: { fontSize: 13, color: '#64748B' },
  miniSeg: { flexDirection: 'row', backgroundColor: '#EEF2F7', borderRadius: 8, padding: 2 },
  miniBtn: { paddingHorizontal: 10, paddingVertical: 5, borderRadius: 6 },
  miniOn: { backgroundColor: '#fff' },
  miniText: { fontSize: 11.5, fontWeight: '600', color: '#64748B' },
  miniTextOn: { color: BLUE },
  taskList: { borderWidth: 1, borderColor: '#E2E8F0', borderRadius: 12, maxHeight: 180, overflow: 'hidden' },
  taskRow: { flexDirection: 'row', gap: 8, paddingHorizontal: 12, paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: '#F1F5F9' },
  taskOn: { backgroundColor: '#EAF3FD' },
  taskKey: { fontSize: 12, fontWeight: '700', color: BLUE },
  taskTitle: { fontSize: 13, color: '#0F172A' },
});
