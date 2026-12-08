import React, { useEffect, useState } from 'react';
import { View, Text, StyleSheet, TouchableOpacity } from 'react-native';
import { CreditCard, LogOut, Box, ShieldCheck, Sparkles, Lock } from 'lucide-react-native';
import { apiClient } from '../../api/apiClient';
import { loadApprovalCounts, ApprovalCount, PulseTile } from './RoleTabs';

type Nav = (screen: string, params?: any) => void;

/**
 * Top of "My Workspace" for Super Admin / Admin / HR (Figma "Dashboard · Super Admin"):
 * Company pulse, Approval centre, Payroll (Super Admin only), Offboarding, Assets,
 * Privacy (DPDP) and Ask MIRA. Every number comes from the server; a card whose
 * data is missing hides its number rather than showing a made-up one.
 */
export default function AdminWorkspace({ onNavigate, reloadKey, isSuperAdmin }: {
  onNavigate: Nav; reloadKey: number; isSuperAdmin: boolean;
}) {
  const [dash, setDash] = useState<any>(null);
  const [counts, setCounts] = useState<ApprovalCount[]>([]);
  const [resignations, setResignations] = useState<any[]>([]);

  useEffect(() => {
    apiClient.get('/dashboard').then(r => setDash(r.data)).catch(() => setDash(null));
    loadApprovalCounts().then(r => setCounts(r.counts)).catch(() => {});
    apiClient.get('/offboarding/resignations').then(r => setResignations(r.data || [])).catch(() => {});
  }, [reloadKey]);

  const org = dash?.org;
  const t = org?.todayAttendance || {};
  const total = org?.headcount?.total ?? t.totalEmployees ?? 0;
  const je: any[] = org?.joiningsExits || [];
  const joinedNow = je[je.length - 1]?.joinings ?? 0;
  const present = t.present ?? 0;
  const presentPct = t.totalEmployees ? Math.round((present / t.totalEmployees) * 100) : 0;
  const pendingAll = counts.reduce((s, c) => s + c.n, 0);
  const tickets = org?.ticketSla?.open;
  const openTickets = tickets ? tickets.under24h + tickets.from24to48h + tickets.over48h : null;

  const payroll: any[] = (dash?.finance?.payrollTrend || []).filter((p: any) => p.netPay > 0);
  const lastRun = payroll[payroll.length - 1];
  const prevRun = payroll[payroll.length - 2];
  const lakh = (n: number) => `₹${(n / 100000).toFixed(1)}L`;
  const payDelta = lastRun && prevRun ? ((lastRun.netPay - prevRun.netPay) / prevRun.netPay) * 100 : null;

  const leaving = resignations.filter(r => r.status === 'APPROVED' || r.status === 'IN_PROGRESS');
  const pendingRes = resignations.filter(r => r.status === 'PENDING').length;
  const nextExit = leaving
    .map(r => ({ r, d: new Date(r.approvedLastWorkingDay || r.intendedLastWorkingDay) }))
    .filter(x => !isNaN(x.d.getTime()))
    .sort((a, b) => a.d.getTime() - b.d.getTime())[0];
  const nameOf = (r: any) => `${r?.employee?.firstName || ''} ${r?.employee?.lastName || ''}`.trim();

  return (
    <View style={s.wrap}>
      <Text style={s.section}>Company pulse</Text>
      <View style={s.grid}>
        <PulseTile dot="#1373E5" label="Headcount" value={String(total)}
          note={`+${joinedNow} this month`} noteColor="#1373E5" onPress={() => onNavigate('EmployeeDirectory')} />
        <PulseTile dot="#16A34A" label="Present today" value={`${presentPct}%`}
          note={`${present} of ${t.totalEmployees ?? total}`} noteColor="#16A34A" onPress={() => onNavigate('TeamAttendance')} />
        <PulseTile dot="#D97706" label="Pending approvals" value={String(pendingAll)}
          note={`${org?.pendingLeaveApprovals?.length ?? 0} leave waiting`} noteColor="#D97706" onPress={() => onNavigate('Approvals')} />
        <PulseTile dot="#DC2626" label="Open tickets" value={openTickets == null ? '–' : String(openTickets)}
          note={tickets ? `${tickets.over48h} over 48h` : undefined} noteColor="#DC2626" onPress={() => onNavigate('Tickets')} />
      </View>

      {/* Approval centre */}
      <View style={s.card}>
        <View style={s.head}>
          <Text style={s.title}>Approval centre</Text>
          <TouchableOpacity onPress={() => onNavigate('Approvals')} hitSlop={8}><Text style={s.link}>Open all</Text></TouchableOpacity>
        </View>
        {counts.map((c, i) => (
          <TouchableOpacity key={c.label} style={[s.apprRow, i < counts.length - 1 && s.divider]} onPress={() => onNavigate('Approvals')} activeOpacity={0.7}>
            <Text style={s.rowText}>{c.label}</Text>
            <View style={[s.count, { backgroundColor: c.n ? c.bg : '#F1F5F9' }]}>
              <Text style={[s.countText, { color: c.n ? c.color : '#94A3B8' }]}>{c.n}</Text>
            </View>
          </TouchableOpacity>
        ))}
      </View>

      {/* Payroll (Super Admin only) */}
      {isSuperAdmin && (
        <View style={s.card}>
          <View style={s.iconHead}>
            <View style={[s.tile, { backgroundColor: '#EAF3FD' }]}><CreditCard size={20} color="#1373E5" /></View>
            <View style={s.flex}>
              <Text style={s.title}>Payroll{lastRun ? ` · ${lastRun.label.split(' ')[0]}` : ''}</Text>
              <Text style={s.sub}>{lastRun ? `${lakh(lastRun.netPay)} net paid` : 'No payslips yet'}</Text>
            </View>
          </View>
          <View style={s.lockPill}><Lock size={11} color="#FFFFFF" /><Text style={s.lockText}>Super Admin only</Text></View>
          {payDelta != null && (
            <View style={s.kv}>
              <Text style={s.kvKey}>vs {prevRun.label.split(' ')[0]}</Text>
              <View style={[s.badge, { backgroundColor: payDelta >= 0 ? '#DCFCE7' : '#FEE2E2' }]}>
                <Text style={[s.badgeText, { color: payDelta >= 0 ? '#15803D' : '#B91C1C' }]}>
                  {payDelta >= 0 ? '▲' : '▼'} {Math.abs(payDelta).toFixed(1)}%
                </Text>
              </View>
            </View>
          )}
          <Text style={s.hint}>Run, regenerate and freeze payroll on the web app.</Text>
        </View>
      )}

      {/* Offboarding */}
      <TouchableOpacity style={s.card} onPress={() => onNavigate('Offboarding')} activeOpacity={0.85}>
        <View style={s.iconHead}>
          <View style={[s.tile, { backgroundColor: '#FFE4E6' }]}><LogOut size={20} color="#E11D48" /></View>
          <View style={s.flex}>
            <Text style={s.title}>Offboarding</Text>
            <Text style={s.sub}>{leaving.length} in progress · {pendingRes} waiting for decision</Text>
          </View>
        </View>
        {nextExit && (
          <View style={s.kv}>
            <Text style={s.kvKeyDark}>{nameOf(nextExit.r)}</Text>
            <Text style={s.kvVal}>last day {nextExit.d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}</Text>
          </View>
        )}
      </TouchableOpacity>

      {/* Assets */}
      <TouchableOpacity style={s.card} onPress={() => onNavigate('Assets')} activeOpacity={0.85}>
        <View style={s.iconHead}>
          <View style={[s.tile, { backgroundColor: '#F3E8FF' }]}><Box size={20} color="#7C3AED" /></View>
          <View style={s.flex}>
            <Text style={s.title}>Assets</Text>
            <Text style={s.sub}>Stock, assignments and recovery</Text>
          </View>
        </View>
        {isSuperAdmin && <Text style={s.hint}>Only you can add Category, Sub category, Brand, Supplier and Office.</Text>}
      </TouchableOpacity>

      {/* Privacy (DPDP) */}
      <View style={s.card}>
        <View style={s.iconHead}>
          <View style={[s.tile, { backgroundColor: '#DCFCE7' }]}><ShieldCheck size={20} color="#16A34A" /></View>
          <View style={s.flex}>
            <Text style={s.title}>Privacy (DPDP)</Text>
            <Text style={s.sub}>Access log, retention, breach reports</Text>
          </View>
        </View>
        <Text style={s.hint}>Consent report and notice versions are on the web app.</Text>
      </View>

      {/* Ask MIRA (Super Admin only) */}
      {isSuperAdmin && (
        <View style={s.dark}>
          <View style={s.iconHead}>
            <View style={[s.tile, { backgroundColor: 'rgba(255,255,255,0.1)' }]}><Sparkles size={20} color="#FBBF24" /></View>
            <View style={s.flex}>
              <Text style={[s.title, { color: '#FFFFFF' }]}>Ask MIRA</Text>
              <Text style={s.darkSub}>“Who was late more than 3 times this month?”</Text>
            </View>
          </View>
          <View style={[s.lockPill, { backgroundColor: 'rgba(255,255,255,0.12)' }]}>
            <Lock size={11} color="#FFFFFF" /><Text style={s.lockText}>Super Admin only · on the web app</Text>
          </View>
        </View>
      )}
    </View>
  );
}

const shadow = {
  shadowColor: '#0F172A', shadowOffset: { width: 0, height: 8 }, shadowOpacity: 0.05, shadowRadius: 16, elevation: 2,
};

const s = StyleSheet.create({
  flex: { flex: 1 },
  wrap: { gap: 14, marginBottom: 20 },
  section: { fontSize: 16, fontWeight: '700', color: '#0F172A', marginTop: 4 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
  card: {
    backgroundColor: '#FFFFFF', borderRadius: 20, padding: 16, gap: 10,
    borderWidth: 1, borderColor: '#E2E8F0', ...shadow,
  },
  head: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  title: { fontSize: 14, fontWeight: '700', color: '#0F172A' },
  sub: { fontSize: 12.5, color: '#64748B', marginTop: 2, lineHeight: 17 },
  link: { fontSize: 13, fontWeight: '600', color: '#1373E5' },
  apprRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 7 },
  divider: {},
  rowText: { fontSize: 13.5, color: '#0F172A', fontWeight: '500' },
  count: { minWidth: 20, height: 20, borderRadius: 10, paddingHorizontal: 6, alignItems: 'center', justifyContent: 'center' },
  countText: { fontSize: 11, fontWeight: '700' },
  iconHead: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  tile: { width: 40, height: 40, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  lockPill: {
    flexDirection: 'row', alignItems: 'center', gap: 5, alignSelf: 'flex-start',
    backgroundColor: '#0F172A', borderRadius: 999, paddingHorizontal: 10, paddingVertical: 4,
  },
  lockText: { color: '#FFFFFF', fontSize: 11, fontWeight: '700' },
  kv: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  kvKey: { fontSize: 14, color: '#64748B' },
  kvKeyDark: { fontSize: 14, color: '#0F172A', fontWeight: '500' },
  kvVal: { fontSize: 13, color: '#B45309', fontWeight: '600' },
  badge: { borderRadius: 999, paddingHorizontal: 10, paddingVertical: 3 },
  badgeText: { fontSize: 12, fontWeight: '700' },
  hint: { fontSize: 12.5, color: '#64748B', lineHeight: 18 },
  dark: { backgroundColor: '#0F172A', borderRadius: 20, padding: 18, gap: 12 },
  darkSub: { fontSize: 12.5, color: '#CBD5E1', marginTop: 2, lineHeight: 17 },
});
