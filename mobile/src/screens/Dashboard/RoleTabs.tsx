import React, { useCallback, useEffect, useState } from 'react';
import { View, Text, StyleSheet, TouchableOpacity, ActivityIndicator } from 'react-native';
import {
  Layers, Users, Building2, Calendar, Briefcase, Clock, MapPin, ChevronRight, Cake, PartyPopper,
  CheckCircle2, AlertCircle, CalendarClock, UserCheck, UserX, Lock,
} from 'lucide-react-native';
import { apiClient } from '../../api/apiClient';
import { Avatar, PersonTap } from '../../components/PersonSheet';
import { teamService } from '../../api/teamService';
import { workService } from '../../api/workService';
import { wfhService } from '../../api/wfhService';

/**
 * Role-based dashboard tabs, matching the executive design system:
 * - My Workspace: personal attendance, tasks, clock-in, and announcements.
 * - My Team: pending approval triage (508 requests), team leaves today and upcoming.
 * - Organization: company-wide headcount, attendance breakdown, department distribution, holidays.
 */
export type DashTab = 'workspace' | 'team' | 'org';

const ORG_ROLES = ['SUPERADMIN', 'SUPER_ADMIN', 'ADMIN', 'HR'];
export const canSeeTeam = (role?: string, isManager?: boolean) =>
  !!isManager || [...ORG_ROLES, 'MANAGER'].includes(String(role || '').toUpperCase());
export const canSeeOrg = (role?: string) => ORG_ROLES.includes(String(role || '').toUpperCase());

type Nav = (screen: string, params?: any) => void;

const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const shortDay = (d?: string) =>
  d ? new Date(d).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', timeZone: 'UTC' }) : '';
const fullName = (e: any) => `${e?.firstName || ''} ${e?.lastName || ''}`.trim();
const initialsOf = (e: any) => `${(e?.firstName?.[0] || '')}${(e?.lastName?.[0] || '')}`.toUpperCase() || 'EM';

export function DashTabSwitch({
  value,
  onChange,
  showOrg,
  pending,
  onBlue,
}: {
  value: DashTab;
  onChange: (t: DashTab) => void;
  showOrg: boolean;
  pending?: number;
  /** Glass style for use inside the blue dashboard header. */
  onBlue?: boolean;
}) {
  const tabs: { key: DashTab; label: string; Icon: any }[] = [
    { key: 'workspace', label: 'My Workspace', Icon: Layers },
    { key: 'team', label: 'My Team', Icon: Users },
    ...(showOrg ? [{ key: 'org' as DashTab, label: 'Organization', Icon: Building2 }] : []),
  ];

  // One look on every tab (Figma): grey track, white selected pill, blue text, no icons.
  return (
    <View style={[styles.seg, onBlue && styles.segOnBlue]}>
      {tabs.map(({ key, label }) => {
        const on = value === key;
        return (
          <TouchableOpacity key={key} style={[styles.segBtn, on && styles.segBtnOn]} onPress={() => onChange(key)} activeOpacity={0.8}>
            <Text style={[styles.segText, on && styles.segTextOn]} numberOfLines={1}>
              {label}{key === 'team' && !!pending ? ` · ${pending}` : ''}
            </Text>
          </TouchableOpacity>
        );
      })}
    </View>
  );
}

export function PulseTile({ dot, label, value, note, noteColor, onPress }: {
  dot: string; label: string; value: string; note?: string; noteColor?: string; onPress?: () => void;
}) {
  const Wrap: any = onPress ? TouchableOpacity : View;
  return (
    <Wrap style={styles.pulseTile} onPress={onPress} activeOpacity={0.8}>
      <View style={styles.pulseHead}>
        <View style={[styles.pulseDot, { backgroundColor: dot }]} />
        <Text style={styles.pulseLabel} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.85}>{label}</Text>
      </View>
      <Text style={styles.pulseValue}>{value}</Text>
      {!!note && <Text style={[styles.pulseNote, { color: noteColor }]} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.85}>{note}</Text>}
    </Wrap>
  );
}

export function Card({
  title,
  subtitle,
  action,
  onAction,
  children,
}: {
  title: string;
  subtitle?: string;
  action?: React.ReactNode;
  onAction?: () => void;
  children: React.ReactNode;
}) {
  return (
    <View style={styles.card}>
      <View style={styles.cardHead}>
        <View style={styles.cardTitleCol}>
          <Text style={styles.cardTitle}>{title}</Text>
          {!!subtitle && <Text style={styles.cardSubtitle}>{subtitle}</Text>}
        </View>
        {action != null && typeof action !== 'string' && action}
        {typeof action === 'string' && !onAction && <Text style={styles.cardTitle}>{action}</Text>}
        {typeof action === 'string' && !!onAction && (
          <TouchableOpacity onPress={onAction} style={styles.cardAction} activeOpacity={0.7}>
            <Text style={styles.cardActionText}>{action}</Text>
            <ChevronRight size={14} color="#1373E5" strokeWidth={2.4} />
          </TouchableOpacity>
        )}
      </View>
      {children}
    </View>
  );
}

const settled = <T,>(r: PromiseSettledResult<T>, fallback: T) => (r.status === 'fulfilled' ? r.value : fallback);

export type ApprovalCount = { label: string; n: number; Icon: any; color: string; bg: string; border: string };

/** Pending approvals by type (same sources as the Approvals screen), plus the raw team leave list. */
export async function loadApprovalCounts(): Promise<{ counts: ApprovalCount[]; leaves: any[] }> {
  const [leaves, reg, coOk, ooOk, wfhOk, erOk] = await Promise.allSettled([
    teamService.getTeamLeaveRequests(),
    workService.getPendingRegularizations(),
    workService.canApproveClockOuts(),
    workService.canApproveOutOfOffice(),
    wfhService.canApprove(),
    workService.canApproveEarlyRelease(),
  ]);
  const [co, oo, wfh, er] = await Promise.allSettled([
    settled(coOk, false) ? workService.getPendingClockOuts() : Promise.resolve([]),
    settled(ooOk, false) ? workService.getPendingOutOfOffice() : Promise.resolve([]),
    settled(wfhOk, false) ? wfhService.pending() : Promise.resolve([]),
    settled(erOk, false) ? workService.getPendingEarlyReleases() : Promise.resolve([]),
  ]);
  const lv = settled(leaves, [] as any[]);
  return {
    leaves: lv,
    counts: [
      { label: 'Leave', n: lv.filter((l) => l.status === 'PENDING').length, Icon: Calendar, color: '#7C3AED', bg: '#F3E8FF', border: '#DDD6FE' },
      { label: 'Regularization', n: (settled(reg, []) as any[]).filter((r: any) => !r.status || r.status === 'PENDING').length, Icon: CalendarClock, color: '#B45309', bg: '#FEF3C7', border: '#FDE68A' },
      { label: 'Work from home', n: (settled(wfh, []) as any[]).length, Icon: Briefcase, color: '#0F766E', bg: '#CCFBF1', border: '#99F6E4' },
      { label: 'Late clock-out', n: (settled(co, []) as any[]).length, Icon: Clock, color: '#C2410C', bg: '#FFEDD5', border: '#FED7AA' },
      { label: 'Out of office', n: (settled(oo, []) as any[]).length, Icon: MapPin, color: '#1D4ED8', bg: '#DBEAFE', border: '#BFDBFE' },
      { label: 'Early release', n: (settled(er, []) as any[]).length, Icon: MapPin, color: '#BE123C', bg: '#FFE4E6', border: '#FECDD3' },
    ],
  };
}

/** Pending approvals by type, and who in the team is away today and this week. */
export function TeamTab({
  onNavigate,
  reloadKey,
  onPendingChange,
}: {
  onNavigate: Nav;
  reloadKey: number;
  onPendingChange?: (n: number) => void;
}) {
  const [loading, setLoading] = useState(true);
  const [counts, setCounts] = useState<ApprovalCount[]>([]);
  const [awayToday, setAwayToday] = useState<any[]>([]);
  const [upcoming, setUpcoming] = useState<any[]>([]);

  const load = useCallback(async () => {
    const { counts: next, leaves: lv } = await loadApprovalCounts();
    setCounts(next);
    onPendingChange?.(next.reduce((s, c) => s + c.n, 0));

    const today = ymd(new Date());
    const week = new Date();
    week.setDate(week.getDate() + 7);
    const weekEnd = ymd(week);
    const approved = lv.filter((l) => l.status === 'APPROVED');
    setAwayToday(approved.filter((l) => l.startDate.slice(0, 10) <= today && l.endDate.slice(0, 10) >= today));
    setUpcoming(
      approved
        .filter((l) => l.startDate.slice(0, 10) > today && l.startDate.slice(0, 10) <= weekEnd)
        .sort((a, b) => a.startDate.localeCompare(b.startDate))
        .slice(0, 8),
    );
    setLoading(false);
  }, [onPendingChange]);

  useEffect(() => { load(); }, [load, reloadKey]);

  if (loading) return <ActivityIndicator style={{ marginTop: 30 }} color="#1373E5" />;
  const total = counts.reduce((s, c) => s + c.n, 0);

  return (
    <View style={styles.wrap}>
      {/* 1. Pending Approvals Grid */}
      <Card
        title={`Approval centre · ${total}`}
        subtitle="Team requests awaiting your decision"
        action="Open all"
        onAction={() => onNavigate('Approvals')}
      >
        <View>
          {counts.map(({ label, n, color, bg }, i) => (
            <TouchableOpacity
              key={label}
              style={[styles.apprRow, i < counts.length - 1 && styles.apprDivider]}
              onPress={() => onNavigate('Approvals')}
              activeOpacity={0.7}
            >
              <Text style={[styles.apprLabel, !n && styles.apprLabelMuted]}>{label}</Text>
              <View style={[styles.apprCount, { backgroundColor: n ? bg : '#F1F5F9' }]}>
                <Text style={[styles.apprCountText, { color: n ? color : '#94A3B8' }]}>{n}</Text>
              </View>
            </TouchableOpacity>
          ))}
        </View>
      </Card>

      {/* 2. On leave today */}
      <Card
        title={`On leave today · ${awayToday.length}`}
        subtitle={awayToday.length ? 'Team members away from work today' : undefined}
      >
        {awayToday.length ? (
          awayToday.map((l) => {
            const emp = l.employee;
            return (
              <PersonTap key={l.id} person={emp} style={styles.personRow}>
                <Avatar person={emp} size={36} />
                <View style={styles.personInfo}>
                  <Text style={styles.rowName}>{fullName(emp)}</Text>
                  <Text style={styles.rowSub}>
                    {[emp?.designation?.name, emp?.department?.name].filter(Boolean).join(' · ')}
                  </Text>
                </View>
                <View style={styles.leaveBadgeCol}>
                  <View style={styles.leaveTypeBadge}>
                    <Text style={styles.leaveTypeText}>{l.leaveType?.name || 'Leave'}</Text>
                  </View>
                  <Text style={styles.leaveDurationText}>
                    {l.isHalfDay ? 'Half day' : `till ${shortDay(l.endDate)}`}
                  </Text>
                </View>
              </PersonTap>
            );
          })
        ) : (
          <View style={styles.emptyStateBox}>
            <CheckCircle2 size={24} color="#10B981" />
            <Text style={styles.emptyText}>Everyone is in today. Full team strength!</Text>
          </View>
        )}
      </Card>

      {/* 3. Leave in next 7 days */}
      <Card title="Leave in the next 7 days">
        {upcoming.length ? (
          upcoming.map((l) => {
            const emp = l.employee;
            return (
              <PersonTap key={l.id} person={emp} style={styles.personRow}>
                <Avatar person={emp} size={36} />
                <View style={styles.personInfo}>
                  <Text style={styles.rowName}>{fullName(emp)}</Text>
                  <Text style={styles.rowSub}>{l.leaveType?.name || 'Leave'}</Text>
                </View>
                <View style={styles.dateChip}>
                  <Calendar size={11} color="#64748B" strokeWidth={2.2} />
                  <Text style={styles.dateChipText}>
                    {shortDay(l.startDate)}
                    {l.startDate.slice(0, 10) !== l.endDate.slice(0, 10) ? ` → ${shortDay(l.endDate)}` : ''}
                  </Text>
                </View>
              </PersonTap>
            );
          })
        ) : (
          <View style={styles.emptyStateBox}>
            <Calendar size={20} color="#94A3B8" />
            <Text style={styles.emptyText}>No upcoming leaves scheduled this week.</Text>
          </View>
        )}
      </Card>
    </View>
  );
}

/** Company view from /dashboard: attendance today, headcount, hiring, holidays, birthdays. */
export function OrgTab({ onNavigate, reloadKey, isSuperAdmin }: { onNavigate: Nav; reloadKey: number; isSuperAdmin?: boolean }) {
  const [loading, setLoading] = useState(true);
  const [d, setD] = useState<any>(null);

  useEffect(() => {
    apiClient
      .get('/dashboard')
      .then(({ data }) => setD(data))
      .catch(() => setD(null))
      .finally(() => setLoading(false));
  }, [reloadKey]);

  if (loading) return <ActivityIndicator style={{ marginTop: 30 }} color="#1373E5" />;
  const org = d?.org;
  if (!org) return <Text style={[styles.empty, { margin: 20 }]}>Organization data is available to HR and admins.</Text>;

  const total = org.headcount?.total ?? 0;
  const depts: { name: string; count: number }[] = [...(org.headcount?.byDepartment || [])].sort((a, b) => b.count - a.count).slice(0, 6);
  const maxDept = Math.max(1, ...depts.map((x) => x.count));
  const je: { month: string; joinings: number; exits: number }[] = org.joiningsExits || [];
  const jeNow = je[je.length - 1];
  const jePrev = je[je.length - 2];
  const joinDelta = (jeNow?.joinings ?? 0) - (jePrev?.joinings ?? 0);
  const thisMon = jeNow?.month?.split(' ')[0] || '';
  const prevMon = jePrev?.month?.split(' ')[0] || 'last month';
  const maxJE = Math.max(1, ...je.map((m) => Math.max(m.joinings, m.exits)));
  // Attrition: exits in the last 6 months as a share of today's headcount.
  const exits6 = je.slice(-6).reduce((s, m) => s + (m.exits || 0), 0);
  const attrition = total ? (exits6 / total) * 100 : 0;

  // Payroll (Super Admin only; the server sends finance only to Super Admin).
  const pay: { label: string; netPay: number }[] = (d?.finance?.payrollTrend || []).filter((p: any) => p.netPay > 0).slice(-6);
  const payNow = pay[pay.length - 1];
  const payPrev = pay[pay.length - 2];
  const payDelta = payNow && payPrev ? ((payNow.netPay - payPrev.netPay) / payPrev.netPay) * 100 : null;
  const maxPay = Math.max(1, ...pay.map((p) => p.netPay));
  const showPay = !!isSuperAdmin && pay.length > 0;

  // Task status across active projects (the server has no on-track / at-risk flag yet).
  const STATUS: Record<string, { label: string; bg: string; fg: string }> = {
    TODO: { label: 'To do', bg: '#F1F5F9', fg: '#475569' },
    IN_PROGRESS: { label: 'In progress', bg: '#DBEAFE', fg: '#1D4ED8' },
    IN_REVIEW: { label: 'In review', bg: '#FEF3C7', fg: '#B45309' },
    DONE: { label: 'Done', bg: '#DCFCE7', fg: '#15803D' },
  };
  const order = ['TODO', 'IN_PROGRESS', 'IN_REVIEW'];
  const ps: { status: string; count: number }[] = (org.projectStatus || [])
    .filter((x: any) => order.includes(x.status))
    .sort((a: any, b: any) => order.indexOf(a.status) - order.indexOf(b.status));
  const psTotal = ps.reduce((s, x) => s + x.count, 0);

  return (
    <View style={styles.wrap}>
      <View style={styles.pulseGrid}>
        <PulseTile dot="#16A34A" label={`Joinings (${thisMon})`} value={String(jeNow?.joinings ?? 0)}
          note={`${joinDelta >= 0 ? '+' : ''}${joinDelta} vs ${prevMon}`} noteColor="#16A34A" />
        <PulseTile dot="#DC2626" label={`Exits (${thisMon})`} value={String(jeNow?.exits ?? 0)}
          note={`${jePrev?.exits ?? 0} in ${prevMon}`} noteColor="#DC2626" onPress={() => onNavigate('Offboarding')} />
        <PulseTile dot="#D97706" label="Attrition" value={`${attrition.toFixed(1)}%`}
          note="Last 6 months" noteColor="#D97706" />
        {showPay ? (
          <PulseTile dot="#1373E5" label={`Payroll (${payNow.label.split(' ')[0]})`} value={`₹${(payNow.netPay / 100000).toFixed(1)}L`}
            note={payDelta == null ? 'Net paid' : `${payDelta >= 0 ? '▲' : '▼'} ${Math.abs(payDelta).toFixed(1)}%`}
            noteColor={payDelta != null && payDelta < 0 ? '#DC2626' : '#1373E5'} />
        ) : (
          <PulseTile dot="#1373E5" label="Headcount" value={String(total)} note="Active staff" noteColor="#1373E5"
            onPress={() => onNavigate('EmployeeDirectory')} />
        )}
      </View>

      {showPay && (
        <Card title="Payroll cost trend" action={<View style={styles.lockPill}><Lock size={11} color="#FFFFFF" /><Text style={styles.lockText}>Super Admin only</Text></View>}>
          <View style={styles.cols}>
            {pay.map((p) => (
              <View key={p.label} style={styles.col}>
                <View style={[styles.payBar, { height: Math.max(10, (p.netPay / maxPay) * 76) }]} />
                <Text style={styles.colLabel}>{p.label.split(' ')[0]}</Text>
              </View>
            ))}
          </View>
          <Text style={styles.footNote}>Employer PF shown in KPI only</Text>
        </Card>
      )}

      <Card title="Headcount by department" action={String(total)}>
        <View style={styles.deptList}>
          {depts.map((x) => (
            <View key={x.name} style={styles.hbarRow}>
              <Text style={styles.hbarLabel} numberOfLines={1}>{x.name}</Text>
              <View style={styles.hbarTrack}>
                <View style={[styles.hbarFill, { width: `${Math.max(6, (x.count / maxDept) * 100)}%` }]} />
              </View>
              <Text style={styles.hbarNum}>{x.count}</Text>
            </View>
          ))}
        </View>
      </Card>

      {je.length > 0 && (
        <Card title="Joinings vs exits">
          <View style={styles.cols}>
            {je.slice(-6).map((m) => (
              <View key={m.month} style={styles.col}>
                <View style={styles.pairBars}>
                  <View style={[styles.pairBar, { height: Math.max(4, (m.joinings / maxJE) * 60), backgroundColor: '#16A34A' }]} />
                  <View style={[styles.pairBar, { height: Math.max(4, (m.exits / maxJE) * 60), backgroundColor: '#DC2626' }]} />
                </View>
                <Text style={styles.colLabel}>{m.month.split(' ')[0]}</Text>
              </View>
            ))}
          </View>
          <View style={styles.legend}>
            <View style={[styles.legendDot, { backgroundColor: '#16A34A' }]} /><Text style={styles.legendText}>Joinings</Text>
            <View style={[styles.legendDot, { backgroundColor: '#DC2626', marginLeft: 14 }]} /><Text style={styles.legendText}>Exits</Text>
          </View>
        </Card>
      )}

      {psTotal > 0 && (
        <Card title="Projects health" action={<Text style={styles.mutedAction}>{psTotal} open tasks</Text>}>
          {ps.filter((x) => x.count > 0).map((x) => {
            const st = STATUS[x.status] || { label: x.status.replace(/_/g, ' ').toLowerCase(), bg: '#F1F5F9', fg: '#475569' };
            return (
              <TouchableOpacity key={x.status} style={styles.healthRow} onPress={() => onNavigate('Projects')} activeOpacity={0.7}>
                <Text style={styles.healthText}>{st.label}</Text>
                <View style={[styles.healthPill, { backgroundColor: st.bg }]}><Text style={[styles.healthNum, { color: st.fg }]}>{x.count}</Text></View>
              </TouchableOpacity>
            );
          })}
        </Card>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  lockPill: { flexDirection: 'row', alignItems: 'center', gap: 5, backgroundColor: '#0F172A', borderRadius: 999, paddingHorizontal: 10, paddingVertical: 4 },
  lockText: { color: '#FFFFFF', fontSize: 11, fontWeight: '700' },
  payBar: { width: 22, borderRadius: 6, backgroundColor: '#1373E5' },
  footNote: { fontSize: 12, color: '#94A3B8', marginTop: 10 },
  mutedAction: { fontSize: 13, color: '#64748B' },
  healthRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 6 },
  healthText: { fontSize: 14, color: '#475569' },
  healthPill: { minWidth: 26, height: 22, borderRadius: 11, paddingHorizontal: 7, alignItems: 'center', justifyContent: 'center' },
  healthNum: { fontSize: 12, fontWeight: '700' },
  // Segmented Switch Deck
  seg: { flexDirection: 'row', backgroundColor: '#EEF2F7', borderRadius: 14, padding: 4, marginBottom: 14 },
  segOnBlue: { backgroundColor: '#EEF2F7', marginBottom: 0 },
  segBtn: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingVertical: 9, borderRadius: 10 },
  segBtnOn: { backgroundColor: '#FFFFFF', shadowColor: '#0F172A', shadowOffset: { width: 0, height: 1 }, shadowOpacity: 0.06, shadowRadius: 3, elevation: 1 },
  segText: { fontSize: 13, fontWeight: '500', color: '#64748B' },
  segTextOn: { color: '#1373E5', fontWeight: '600' },
  switch: {
    flexDirection: 'row',
    backgroundColor: '#F1F5F9',
    borderRadius: 16,
    padding: 4,
    gap: 4,
    marginBottom: 14,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  switchWhite: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  switchBlue: {
    backgroundColor: 'rgba(255,255,255,0.16)',
    borderWidth: 0,
    marginBottom: 0,
  },
  switchBtnOnWhite: {
    backgroundColor: '#EAF3FD',
  },
  switchBtnOnBlue: {
    backgroundColor: '#FFFFFF',
  },
  switchBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 9,
    borderRadius: 12,
  },
  switchBtnOn: {
    backgroundColor: '#1373E5',
    shadowColor: '#1373E5',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.25,
    shadowRadius: 5,
    elevation: 3,
  },
  switchText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#475569',
    flexShrink: 1,
  },
  switchTextOn: {
    color: '#FFFFFF',
    fontWeight: '800',
  },
  switchCount: {
    borderRadius: 999,
    paddingHorizontal: 6,
    paddingVertical: 1,
  },
  switchCountOn: {
    backgroundColor: 'rgba(255, 255, 255, 0.25)',
  },
  switchCountOff: {
    backgroundColor: '#EFF6FF',
    borderWidth: 1,
    borderColor: '#BFDBFE',
  },
  switchCountText: {
    fontSize: 10,
    fontWeight: '800',
  },
  switchCountTextOn: {
    color: '#FFFFFF',
  },
  switchCountTextOff: {
    color: '#1D4ED8',
  },

  // Cards & Layout
  wrap: { gap: 14 },
  pulseGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
  pulseTile: {
    width: '47.8%', flexGrow: 1, backgroundColor: '#FFFFFF', borderRadius: 18, padding: 16, gap: 6,
    borderWidth: 1, borderColor: '#E2E8F0',
    shadowColor: '#0F172A', shadowOffset: { width: 0, height: 8 }, shadowOpacity: 0.06, shadowRadius: 16, elevation: 3,
  },
  pulseHead: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  pulseDot: { width: 8, height: 8, borderRadius: 4 },
  pulseLabel: { flex: 1, fontSize: 12.5, color: '#475569', fontWeight: '500' },
  pulseValue: { fontSize: 26, fontWeight: '800', color: '#0F172A', letterSpacing: -0.4 },
  pulseNote: { fontSize: 12, fontWeight: '600' },
  hbarRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  hbarLabel: { width: 96, fontSize: 13, color: '#475569' },
  hbarTrack: { flex: 1, height: 10 },
  hbarFill: { height: 10, borderRadius: 5, backgroundColor: '#1373E5' },
  hbarNum: { width: 28, textAlign: 'right', fontSize: 13, fontWeight: '700', color: '#0F172A' },
  pairBars: { flexDirection: 'row', alignItems: 'flex-end', gap: 3, height: 76 },
  pairBar: { width: 10, borderRadius: 5 },
  legend: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  legendDot: { width: 8, height: 8, borderRadius: 4 },
  legendText: { fontSize: 12, color: '#475569' },
  apprRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 11 },
  apprDivider: { borderBottomWidth: 1, borderBottomColor: '#F1F5F9' },
  apprLabel: { fontSize: 14, color: '#0F172A', fontWeight: '500' },
  apprLabelMuted: { color: '#64748B' },
  apprCount: { minWidth: 26, height: 22, borderRadius: 11, paddingHorizontal: 7, alignItems: 'center', justifyContent: 'center' },
  apprCountText: { fontSize: 12, fontWeight: '800' },
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 20,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    padding: 16,
    gap: 12,
    shadowColor: '#0F172A',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.03,
    shadowRadius: 8,
    elevation: 2,
  },
  cardHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  cardTitleCol: {
    flex: 1,
  },
  cardTitle: {
    fontSize: 15.5,
    fontWeight: '800',
    color: '#0F172A',
    letterSpacing: -0.2,
  },
  cardSubtitle: {
    fontSize: 12,
    color: '#64748B',
    marginTop: 2,
  },
  cardAction: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    backgroundColor: '#EFF6FF',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 8,
  },
  cardActionText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#1373E5',
  },

  // Team Grid (3 Columns)
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  cell: {
    width: '31.5%',
    borderRadius: 14,
    borderWidth: 1,
    padding: 11,
    gap: 4,
  },
  cellTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  cellIconWrap: {
    width: 26,
    height: 26,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cellNum: {
    fontSize: 21,
    fontWeight: '800',
    marginTop: 4,
  },
  cellLabel: {
    fontSize: 11,
    color: '#64748B',
    fontWeight: '600',
  },
  cellLabelActive: {
    color: '#334155',
    fontWeight: '700',
  },

  // Person Rows (Leaves)
  personRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 8,
    borderTopWidth: 1,
    borderTopColor: '#F1F5F9',
  },
  avatarCircle: {
    width: 36,
    height: 36,
    borderRadius: 12,
    backgroundColor: '#1373E5',
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarCircleMuted: {
    backgroundColor: '#F1F5F9',
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  avatarText: {
    fontSize: 12,
    fontWeight: '800',
    color: '#FFFFFF',
  },
  avatarTextMuted: {
    fontSize: 12,
    fontWeight: '700',
    color: '#475569',
  },
  personInfo: {
    flex: 1,
  },
  rowName: {
    fontSize: 14,
    fontWeight: '700',
    color: '#0F172A',
  },
  rowSub: {
    fontSize: 12,
    color: '#64748B',
    marginTop: 1,
  },
  leaveBadgeCol: {
    alignItems: 'flex-end',
    gap: 2,
  },
  leaveTypeBadge: {
    backgroundColor: '#FEF3C7',
    borderWidth: 1,
    borderColor: '#FDE68A',
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 6,
  },
  leaveTypeText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#B45309',
  },
  leaveDurationText: {
    fontSize: 11,
    fontWeight: '600',
    color: '#64748B',
  },
  dateChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 8,
  },
  dateChipText: {
    fontSize: 11.5,
    color: '#475569',
    fontWeight: '600',
  },

  // KPI Grid (Org Tab)
  kpiGrid: {
    flexDirection: 'row',
    gap: 8,
  },
  kpiCard: {
    flex: 1,
    borderRadius: 14,
    borderWidth: 1,
    padding: 10,
    gap: 4,
  },
  kpiIconRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  kpiNum: {
    fontSize: 20,
    fontWeight: '900',
    marginTop: 2,
  },
  kpiLabel: {
    fontSize: 10.5,
    fontWeight: '700',
  },

  // Progress Strip
  progressStripContainer: {
    gap: 6,
    marginTop: 4,
  },
  progressStrip: {
    flexDirection: 'row',
    height: 7,
    borderRadius: 4,
    overflow: 'hidden',
    backgroundColor: '#F1F5F9',
  },
  progressSegment: {
    height: '100%',
  },
  footText: {
    fontSize: 11.5,
    color: '#64748B',
    fontWeight: '600',
  },

  // Twin KPI Cards
  twinCardsRow: {
    flexDirection: 'row',
    gap: 10,
  },
  twinCard: {
    flex: 1,
    borderRadius: 18,
    borderWidth: 1,
    padding: 14,
    gap: 2,
  },
  twinTop: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  twinLabel: {
    fontSize: 12,
    fontWeight: '700',
    color: '#1D4ED8',
  },
  twinValue: {
    fontSize: 26,
    fontWeight: '900',
    marginTop: 4,
  },
  twinSub: {
    fontSize: 11,
    color: '#64748B',
    fontWeight: '600',
  },

  // Department Distribution
  deptList: {
    gap: 10,
  },
  barItem: {
    gap: 5,
  },
  barHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  barLabel: {
    fontSize: 12.5,
    color: '#1E293B',
    fontWeight: '700',
  },
  barNum: {
    fontSize: 12.5,
    fontWeight: '800',
    color: '#0F172A',
  },
  barPct: {
    fontSize: 11,
    fontWeight: '600',
    color: '#64748B',
  },
  barTrack: {
    height: 7,
    backgroundColor: '#F1F5F9',
    borderRadius: 4,
    overflow: 'hidden',
  },
  barFill: {
    height: '100%',
    backgroundColor: '#1373E5',
    borderRadius: 4,
  },

  // Trend Columns
  cols: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    justifyContent: 'space-between',
    height: 120,
    paddingTop: 10,
  },
  col: {
    flex: 1,
    alignItems: 'center',
    gap: 5,
  },
  colNum: {
    fontSize: 11,
    fontWeight: '700',
    color: '#64748B',
  },
  colNumCurrent: {
    color: '#1373E5',
    fontWeight: '800',
  },
  colBar: {
    width: 22,
    backgroundColor: '#BFDBFE',
    borderTopLeftRadius: 6,
    borderTopRightRadius: 6,
  },
  colBarCurrent: {
    backgroundColor: '#1373E5',
  },
  colLabel: {
    fontSize: 11,
    color: '#64748B',
    fontWeight: '600',
  },
  colLabelCurrent: {
    color: '#1373E5',
    fontWeight: '800',
  },

  // Events (Holidays / Birthdays)
  eventRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 8,
    borderTopWidth: 1,
    borderTopColor: '#F1F5F9',
  },
  eventIconCircle: {
    width: 32,
    height: 32,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  eventInfo: {
    flex: 1,
  },
  eventName: {
    fontSize: 13.5,
    fontWeight: '700',
    color: '#0F172A',
  },
  eventDate: {
    fontSize: 12,
    color: '#64748B',
    marginTop: 1,
  },
  todayPill: {
    backgroundColor: '#FDF2F8',
    borderWidth: 1,
    borderColor: '#FBCFE8',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  todayPillText: {
    fontSize: 10.5,
    fontWeight: '800',
    color: '#DB2777',
  },

  // Empty state fallback
  emptyStateBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 12,
  },
  emptyText: {
    fontSize: 13,
    color: '#64748B',
    fontWeight: '500',
  },
  empty: {
    fontSize: 13,
    color: '#94A3B8',
  },
});
