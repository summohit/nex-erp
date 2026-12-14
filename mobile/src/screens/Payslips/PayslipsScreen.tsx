import React, { useEffect, useState, useCallback, useMemo } from 'react';
import {
  View,
  Text,
  FlatList,
  TouchableOpacity,
  StyleSheet,
  ActivityIndicator,
  Modal,
  ScrollView,
  StatusBar,
  Image,
  Alert,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import AppScreen from '../../components/AppScreen';
import {
  FileText,
  ChevronRight,
  ChevronDown,
  Check,
  X,
  Download,
} from 'lucide-react-native';
import BlueHeader, { HEADER_OVERLAP } from '../../components/BlueHeader';
import ProfileTabs from '../Profile/components/ProfileTabs';
import PayrollTabs from '../../components/PayrollTabs';
import DraftReviewCard from './DraftReviewCard';
import { useRoute } from '@react-navigation/native';
import { payrollService, Payslip, PayslipItem, SupplementaryPayslip } from '../../api/payrollService';
import { useAuthStore } from '../../store/authStore';
import { Avatar } from '../../components/PersonSheet';
import { TextInput } from 'react-native';
import { Search, IndianRupee, CheckCircle2, ShieldCheck, AlertCircle } from 'lucide-react-native';

const MONTH_NAMES = [
  'January','February','March','April','May','June',
  'July','August','September','October','November','December',
];

function fmt(amount: number): string {
  return `₹${amount.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function StatusBadge({ status }: { status: Payslip['status'] }) {
  const cfg = {
    PAID:      { bg: '#DCFCE7', text: '#15803D', label: 'Paid' },
    FINALIZED: { bg: '#f3efff', text: '#4f2aa7', label: 'Finalized' },
    DRAFT:     { bg: '#F1F5F9', text: '#64748B', label: 'Draft' },
  }[status] ?? { bg: '#F1F5F9', text: '#64748B', label: status };

  return (
    <View style={[styles.badge, { backgroundColor: cfg.bg }]}>
      <Text style={[styles.badgeText, { color: cfg.text }]}>{cfg.label}</Text>
    </View>
  );
}

/**
 * "One Lakh Twenty Nine Thousand Three Hundred and Sixty Eight Rupees Only" —
 * Indian grouping (lakh, crore), same wording as the web payslip.
 */
function amountInWords(amount: number): string {
  const n = Math.floor(Math.abs(amount || 0));
  if (n === 0) return 'Zero Rupees Only';
  const ones = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine',
    'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen',
    'Seventeen', 'Eighteen', 'Nineteen'];
  const tens = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
  const under100 = (v: number): string =>
    v < 20 ? ones[v] : `${tens[Math.floor(v / 10)]}${v % 10 ? ' ' + ones[v % 10] : ''}`;
  const under1000 = (v: number): string => {
    const h = Math.floor(v / 100);
    const r = v % 100;
    return [h ? `${ones[h]} Hundred` : '', r ? (h ? 'and ' : '') + under100(r) : '']
      .filter(Boolean).join(' ');
  };
  const parts: string[] = [];
  const crore = Math.floor(n / 10000000);
  const lakh = Math.floor((n % 10000000) / 100000);
  const thousand = Math.floor((n % 100000) / 1000);
  const rest = n % 1000;
  if (crore) parts.push(`${under1000(crore)} Crore`);
  if (lakh) parts.push(`${under100(lakh)} Lakh`);
  if (thousand) parts.push(`${under100(thousand)} Thousand`);
  if (rest) parts.push(under1000(rest));
  return `${parts.join(' ')} Rupees Only`;
}

function InfoCell({ label, value }: { label: string; value?: string | number | null }) {
  return (
    <View style={styles.infoCell}>
      <Text style={styles.infoLabel}>{label}</Text>
      <Text style={styles.infoValue}>{value === null || value === undefined || value === '' ? '—' : String(value)}</Text>
    </View>
  );
}

export function PayslipDetail({ payslip, onClose }: { payslip: Payslip; onClose: () => void }) {
  const earnings   = payslip.items.filter(i => i.type === 'EARNING');
  const deductions = payslip.items.filter(i => i.type === 'DEDUCTION');
  const expenses   = payslip.items.filter(i => i.type === 'EXPENSE');
  const name = `${payslip.employee.firstName} ${payslip.employee.lastName}`;
  const monthName = MONTH_NAMES[payslip.month - 1];
  const [downloading, setDownloading] = useState(false);

  const onDownload = async () => {
    setDownloading(true);
    try {
      await payrollService.downloadPayslipPdf(
        payslip.id,
        `${payslip.employee.firstName}-${monthName}-${payslip.year}.pdf`,
      );
    } catch (e: any) {
      Alert.alert('Download failed', e?.message || 'Could not download the payslip.');
    } finally {
      setDownloading(false);
    }
  };

  return (
    <Modal visible animationType="slide" onRequestClose={onClose}>
      <SafeAreaView style={styles.modalContainer} edges={['top', 'bottom']}>
        <StatusBar barStyle="dark-content" />

        <View style={styles.modalHeader}>
          <View style={{ flex: 1 }}>
            <Text style={styles.modalTitle}>Payslip for {monthName} {payslip.year}</Text>
            <View style={styles.modalSubRow}>
              <Text style={styles.modalSubtitle} numberOfLines={1}>
                {name}{payslip.employee.designation ? ` · ${payslip.employee.designation.name}` : ''}
              </Text>
              <StatusBadge status={payslip.status} />
            </View>
          </View>
          <TouchableOpacity style={styles.closeBtn} onPress={onClose} activeOpacity={0.7}>
            <X size={18} color="#475569" />
          </TouchableOpacity>
        </View>

        <ScrollView contentContainerStyle={styles.detailScroll} showsVerticalScrollIndicator={false}>
          <Image source={require('../../assets/ces_logo.png')} style={styles.logo} resizeMode="contain" />

          <View style={styles.infoBox}>
            <InfoCell label="Employee Name" value={name} />
            <InfoCell label="Employee ID" value={payslip.employee.employeeCode} />
            <InfoCell label="Designation" value={payslip.employee.designation?.name} />
            <InfoCell label="Department" value={payslip.employee.department?.name} />
            <InfoCell label="Working Days" value={payslip.workingDays} />
            <InfoCell label="Present Days" value={payslip.presentDays} />
            <InfoCell label="Absent Days" value={payslip.absentDays} />
            {payslip.halfDays > 0 && <InfoCell label="Half Days" value={payslip.halfDays} />}
          </View>

          <View style={styles.table}>
            <View style={styles.tableHead}>
              <Text style={styles.tableHeadText}>Earnings</Text>
              <Text style={styles.tableHeadText}>Amount (₹)</Text>
            </View>
            {earnings.map(renderItem)}
            <View style={[styles.tableRow, styles.tableTotalRow]}>
              <Text style={styles.tableTotalLabel}>Total Gross Earnings</Text>
              <Text style={styles.tableTotalValue}>{fmt(payslip.totalEarnings)}</Text>
            </View>
          </View>

          <View style={styles.table}>
            <View style={styles.tableHead}>
              <Text style={styles.tableHeadText}>Deductions</Text>
              <Text style={styles.tableHeadText}>Amount (₹)</Text>
            </View>
            {deductions.map(renderItem)}
            {payslip.lossOfPay > 0 && (
              <View style={styles.tableRow}>
                <Text style={styles.tableLabel}>Loss of Pay (LOP)</Text>
                <Text style={styles.tableValue}>{fmt(payslip.lossOfPay)}</Text>
              </View>
            )}
            <View style={[styles.tableRow, styles.tableTotalRow]}>
              <Text style={styles.tableTotalLabel}>Total Deductions</Text>
              <Text style={styles.tableTotalValue}>{fmt(payslip.totalDeductions)}</Text>
            </View>
          </View>

          {expenses.length > 0 && (
            <View style={styles.table}>
              <View style={styles.tableHead}>
                <Text style={styles.tableHeadText}>Expense Reimbursements</Text>
                <Text style={styles.tableHeadText}>Amount (₹)</Text>
              </View>
              {expenses.map(renderItem)}
              <View style={[styles.tableRow, styles.tableTotalRow]}>
                <Text style={styles.tableTotalLabel}>Total Expenses</Text>
                <Text style={styles.tableTotalValue}>{fmt(payslip.expenseAmount)}</Text>
              </View>
            </View>
          )}

          <View style={styles.netPayCard}>
            <Text style={styles.netPayLabel}>Net Salary Payable (Take Home)</Text>
            <Text style={styles.netPayValue}>{fmt(payslip.netPay)}</Text>
            <Text style={styles.netPayWords}>{amountInWords(payslip.netPay)}</Text>
          </View>
        </ScrollView>

        <View style={styles.footer}>
          <TouchableOpacity style={styles.footerClose} onPress={onClose} activeOpacity={0.7}>
            <Text style={styles.footerCloseText}>Close</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.footerDownload, downloading && { opacity: 0.7 }]}
            onPress={onDownload}
            disabled={downloading}
            activeOpacity={0.8}
          >
            {downloading
              ? <ActivityIndicator size="small" color="#FFFFFF" />
              : <Download size={17} color="#FFFFFF" />}
            <Text style={styles.footerDownloadText}>{downloading ? 'Downloading…' : 'Download PDF'}</Text>
          </TouchableOpacity>
        </View>
      </SafeAreaView>
    </Modal>
  );
}

function renderItem(item: PayslipItem) {
  return (
    <View key={item.id} style={styles.tableRow}>
      <Text style={styles.tableLabel}>{item.componentName}</Text>
      <Text style={styles.tableValue}>{fmt(item.amount)}</Text>
    </View>
  );
}

function PayslipCard({ payslip, onPress }: { payslip: Payslip; onPress: () => void }) {
  return (
    <TouchableOpacity style={styles.card} activeOpacity={0.7} onPress={onPress}>
      <View style={styles.cardRow}>
        <View style={styles.cardIcon}>
          <FileText size={20} color="#1373e5" />
        </View>
        <View style={{ flex: 1 }}>
          <Text style={styles.cardMonthText}>{MONTH_NAMES[payslip.month - 1]} {payslip.year}</Text>
          <Text style={styles.cardNetPay}>{fmt(payslip.netPay)}</Text>
        </View>
        <StatusBadge status={payslip.status} />
        <ChevronRight size={16} color="#94A3B8" style={{ marginLeft: 8 }} />
      </View>
    </TouchableOpacity>
  );
}

const inr = (n: number) => `₹${Math.round(n || 0).toLocaleString('en-IN')}`;
const lopOf = (p: Payslip) => (p.absentDays || 0) + (p.halfDays || 0) * 0.5;
const creditedOn = (p: Payslip) => {
  const d = p.paidOn ? new Date(p.paidOn) : null;
  return d && !isNaN(d.getTime())
    ? `Credited ${d.getDate()} ${MONTH_NAMES[d.getMonth()].slice(0, 3)}`
    : p.status === 'PAID' ? 'Paid' : 'Not credited yet';
};

const MON = MONTH_NAMES.map(m => m.slice(0, 3));
const STATUS_OPTS: [string, string][] = [['', 'All status'], ['DRAFT', 'Draft'], ['FINALIZED', 'Finalized'], ['PAID', 'Paid']];

/** Super Admin: every employee's payslips for one month, as on the web (Payroll → Payslips). */
function CompanyPayslips({ onOpen, viewDd }: { onOpen: (p: Payslip) => void; viewDd: React.ReactNode }) {
  const now = new Date();
  const [month, setMonth] = useState(now.getMonth() + 1);
  const [year, setYear] = useState(now.getFullYear());
  const [rows, setRows] = useState<Payslip[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('');
  const [open, setOpen] = useState<'' | 'month' | 'year' | 'status'>('');

  useEffect(() => {
    setLoading(true); setError('');
    payrollService.getPayslips(month, year)
      .then(r => setRows([...r].sort((a, b) => `${a.employee.firstName} ${a.employee.lastName}`.trim().localeCompare(`${b.employee.firstName} ${b.employee.lastName}`.trim()))))
      .catch(e => setError(e?.response?.data?.message || e.message || 'Could not load payslips'))
      .finally(() => setLoading(false));
  }, [month, year]);

  const list = rows.filter(p => {
    if (status && p.status !== status) return false;
    const e: any = p.employee;
    const t = `${e.firstName} ${e.lastName} ${e.employeeCode} ${e.designation?.name || ''} ${e.department?.name || ''}`.toLowerCase();
    return !q || t.includes(q.toLowerCase());
  });
  const sum = (k: keyof Payslip) => list.reduce((t, p) => t + (Number(p[k]) || 0), 0);
  const years = [now.getFullYear() + 0, now.getFullYear() - 1, now.getFullYear() - 2];
  const opts: Record<string, [any, string][]> = {
    month: MON.map((m, i) => [i + 1, m]),
    year: years.map(y => [y, String(y)]),
    status: STATUS_OPTS,
  };
  const pick = (k: string, v: any) => { if (k === 'month') setMonth(v); else if (k === 'year') setYear(v); else setStatus(v); setOpen(''); };
  const Dd = ({ k, label }: { k: 'month' | 'year' | 'status'; label: string }) => (
    <TouchableOpacity style={styles.cDd} onPress={() => setOpen(open === k ? '' : k)} activeOpacity={0.8}>
      <Text style={styles.cDdText} numberOfLines={1}>{label}</Text><ChevronDown size={14} color="#64748B" />
    </TouchableOpacity>
  );

  return (
    <View>
      <View style={styles.kGrid}>
        {([
          ['Gross payroll', sum('totalEarnings'), `${list.length} payslip${list.length === 1 ? '' : 's'}`, IndianRupee, '#1373E5', '#EAF2FE'],
          ['Net payout', sum('netPay'), `${MON[month - 1]} ${year}`, CheckCircle2, '#15803D', '#DCFCE7'],
          ['Deductions', sum('totalDeductions'), 'PF, ESI, tax', ShieldCheck, '#7C3AED', '#F3E8FF'],
          ['Loss of pay', sum('lossOfPay'), `${sum('totalEarnings') ? ((sum('lossOfPay') / sum('totalEarnings')) * 100).toFixed(1) : 0}% of gross`, AlertCircle, '#B45309', '#FEF3C7'],
        ] as const).map(([l, v, sub, Icon, c, bg]) => (
          <View key={l} style={styles.kTile}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7, marginBottom: 4 }}>
              <View style={[styles.kIco, { backgroundColor: bg }]}><Icon size={13} color={c} /></View>
              <Text style={styles.kLabel}>{l}</Text>
            </View>
            <Text style={[styles.kValue, l === 'Net payout' && { color: c }]} numberOfLines={1} adjustsFontSizeToFit>{inr(v)}</Text>
            <Text style={styles.kSub} numberOfLines={1}>{sub}</Text>
          </View>
        ))}
      </View>
      <View style={{ flexDirection: 'row', gap: 8, marginBottom: 8, zIndex: 6 }}>
        <View style={[styles.cSearch, { flex: 1, marginBottom: 0 }]}>
          <Search size={15} color="#94A3B8" />
          <TextInput style={styles.cSearchIn} value={q} onChangeText={setQ} placeholder="Search" placeholderTextColor="#94A3B8" />
        </View>
        {viewDd}
      </View>
      <View style={{ flexDirection: 'row', gap: 8, marginBottom: 10, zIndex: 5 }}>
        <Dd k="month" label={MONTH_NAMES[month - 1]} />
        <Dd k="year" label={String(year)} />
        <Dd k="status" label={STATUS_OPTS.find(o => o[0] === status)![1]} />
      </View>
      {!!open && (
        <View style={[styles.cList, open === 'month' && { flexDirection: 'row', flexWrap: 'wrap' }]}>
          {opts[open].map(([v, l]) => {
            const on = (open === 'month' ? month : open === 'year' ? year : status) === v;
            return (
              <TouchableOpacity key={String(v)} style={[styles.yearItem, open === 'month' && { width: '25%', justifyContent: 'center' }]} onPress={() => pick(open, v)}>
                <Text style={[styles.yearItemText, on && { color: '#1373E5', fontWeight: '700' }]}>{l}</Text>
                {on && open !== 'month' && <Check size={14} color="#1373E5" />}
              </TouchableOpacity>
            );
          })}
        </View>
      )}
      <Text style={styles.cCount}>Showing {list.length} of {rows.length}</Text>
      {loading ? <View style={[styles.pCard, styles.center]}><ActivityIndicator color="#1373e5" /></View>
        : error ? <View style={styles.emptyCard}><Text style={styles.emptyMsg}>{error}</Text></View>
        : !list.length ? (
          <View style={styles.emptyCard}>
            <View style={styles.emptyIco}><FileText size={22} color="#1373E5" /></View>
            <Text style={styles.emptyTitle}>No payslips for {MONTH_NAMES[month - 1]} {year}</Text>
            <Text style={styles.emptyMsg}>{rows.length ? 'Nothing matches these filters.' : 'Payslips are generated from Salary Processing on the web.'}</Text>
          </View>
        ) : list.map(p => {
          const e: any = p.employee;
          return (
            <TouchableOpacity key={p.id} style={styles.cRow} onPress={() => onOpen(p)} activeOpacity={0.7}>
              <Avatar person={e} size={40} />
              <View style={{ flex: 1, gap: 2 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                  <Text style={[styles.earlyMonth, { flexShrink: 1 }]} numberOfLines={1}>{`${e.firstName || ''} ${e.lastName || ''}`.trim()}</Text>
                  <StatusBadge status={p.status} />
                </View>
                <Text style={styles.earlySub} numberOfLines={1}>{[e.employeeCode && `#${e.employeeCode}`, e.designation?.name || e.department?.name].filter(Boolean).join(' · ')}</Text>
                <View style={styles.cChips}>
                  <Text style={styles.cChip}>{p.presentDays ?? 0}/{p.workingDays ?? 0} days</Text>
                  {lopOf(p) > 0 && <Text style={[styles.cChip, { backgroundColor: '#FEF3C7', color: '#B45309' }]}>{lopOf(p)} LOP</Text>}
                </View>
              </View>
              <View style={{ alignItems: 'flex-end' }}>
                <Text style={styles.cNet}>{inr(p.netPay)}</Text>
                <Text style={styles.cNetL}>Net pay</Text>
              </View>
            </TouchableOpacity>
          );
        })}
    </View>
  );
}

export default function PayslipsScreen() {
  const [payslips, setPayslips] = useState<Payslip[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<Payslip | null>(null);
  const [selectedYear, setSelectedYear] = useState<number>(new Date().getFullYear());
  const [yearOpen, setYearOpen] = useState(false);
  const payrollGroup = (useRoute<any>().params as any)?.group === 'payroll';
  const isSuper = String(useAuthStore(st => st.user)?.role || '').toUpperCase() === 'SUPERADMIN';
  const [view, setView] = useState<'all' | 'mine'>(isSuper ? 'all' : 'mine');
  const [viewOpen, setViewOpen] = useState(false);
  const VIEWS: [typeof view, string][] = [['all', 'All employees'], ['mine', 'My payslips']];
  const viewDd = isSuper ? (
    <View>
      <TouchableOpacity style={[styles.cDd, { flex: 0, width: 148 }]} onPress={() => setViewOpen(o => !o)} activeOpacity={0.8}>
        <Text style={styles.cDdText} numberOfLines={1}>{VIEWS.find(v => v[0] === view)![1]}</Text><ChevronDown size={14} color="#64748B" />
      </TouchableOpacity>
      {viewOpen && (
        <View style={[styles.cList, styles.ddFloat]}>
          {VIEWS.map(([k, l]) => (
            <TouchableOpacity key={k} style={styles.yearItem} onPress={() => { setView(k); setViewOpen(false); }}>
              <Text style={[styles.yearItemText, view === k && { color: '#1373E5', fontWeight: '700' }]}>{l}</Text>
              {view === k && <Check size={14} color="#1373E5" />}
            </TouchableOpacity>
          ))}
        </View>
      )}
    </View>
  ) : null;
  const openCompany = async (p: Payslip) => {
    try { setSelected(await payrollService.getPayslipDetail(p.id)); }
    catch { setSelected(p.items ? p : { ...p, items: [] } as any); }
  };
  const [downloadingId, setDownloadingId] = useState<number | null>(null);
  // 14 Dec 2026: supplementary payslips (paid later against a month)
  const [supplementary, setSupplementary] = useState<SupplementaryPayslip[]>([]);
  const [supDl, setSupDl] = useState<number | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      payrollService.getMySupplementary().then(setSupplementary).catch(() => setSupplementary([]));
      const data = await payrollService.getMyPayslips();
      data.sort((a, b) => b.year !== a.year ? b.year - a.year : b.month - a.month);
      setPayslips(data);
      if (data.length > 0) setSelectedYear(data[0].year);
    } catch (e: any) {
      setError(e.message || 'Failed to load payslips');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const years = useMemo(() => {
    const set = new Set(payslips.map(p => p.year));
    set.add(new Date().getFullYear());
    return Array.from(set).sort((a, b) => a - b);
  }, [payslips]);

  const filtered = useMemo(() => payslips.filter(p => p.year === selectedYear), [payslips, selectedYear]);
  const supInYear = useMemo(() => supplementary.filter(s => s.year === selectedYear), [supplementary, selectedYear]);
  const downloadSup = async (s: SupplementaryPayslip) => {
    setSupDl(s.id);
    try {
      await payrollService.downloadSupplementaryPdf(s.id, `Supplementary-${MONTH_NAMES[s.month - 1]}-${s.year}-${s.id}.pdf`);
    } catch (e: any) {
      Alert.alert('Download failed', e?.message || 'Could not download the supplementary payslip.');
    } finally {
      setSupDl(null);
    }
  };
  const latest = filtered[0];
  const earlier = filtered.slice(1);

  // Next month not generated yet (only for the current year)
  const now = new Date();
  const newest = payslips[0];
  const pendingMonth = selectedYear === now.getFullYear()
    && !(newest && newest.year === now.getFullYear() && newest.month === now.getMonth() + 1)
    ? MONTH_NAMES[now.getMonth()] : null;

  const download = async (p: Payslip) => {
    setDownloadingId(p.id);
    try {
      await payrollService.downloadPayslipPdf(p.id, `${p.employee.firstName}-${MONTH_NAMES[p.month - 1]}-${p.year}.pdf`);
    } catch (e: any) {
      Alert.alert('Download failed', e?.message || 'Could not download the payslip.');
    } finally {
      setDownloadingId(null);
    }
  };

  return (
    <AppScreen hideHeader showBottomNav>
      <ScrollView style={{ flex: 1, backgroundColor: '#F4F7FB' }} contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 120 }}>
        <BlueHeader title="Payslips" subtitle={view === 'all' ? "Everyone's monthly payslips" : "Monthly salary slips & deductions"} crumb={payrollGroup ? 'Payroll & Expenses' : 'Me'} back>
          {payrollGroup ? <PayrollTabs active="payslips" /> : <ProfileTabs active="Payslips" />}
        </BlueHeader>

        {view === 'all' ? <View style={{ marginTop: -HEADER_OVERLAP }}><CompanyPayslips onOpen={openCompany} viewDd={viewDd} /></View> :
        <View style={{ marginTop: -HEADER_OVERLAP }}>
          <View style={{ flexDirection: 'row', gap: 8, marginBottom: 10, zIndex: 6, justifyContent: isSuper ? 'flex-start' : 'center' }}>
            <TouchableOpacity style={[styles.cDd, { flex: 0, width: 110 }]} onPress={() => setYearOpen(o => !o)} activeOpacity={0.8}>
              <Text style={styles.cDdText}>{selectedYear}</Text><ChevronDown size={14} color="#64748B" />
            </TouchableOpacity>
            {viewDd}
          </View>
          <DraftReviewCard />
          {yearOpen && (
            <View style={[styles.yearList, !isSuper && { left: undefined, alignSelf: "center" }]}>
              {[...years].reverse().map(y => (
                <TouchableOpacity key={y} style={styles.yearItem} onPress={() => { setSelectedYear(y); setYearOpen(false); }}>
                  <Text style={[styles.yearItemText, y === selectedYear && { color: '#1373E5', fontWeight: '700' }]}>{y}</Text>
                  {y === selectedYear && <Check size={14} color="#1373E5" />}
                </TouchableOpacity>
              ))}
            </View>
          )}
          {loading ? (
            <View style={[styles.pCard, styles.center]}><ActivityIndicator size="large" color="#1373e5" /></View>
          ) : error ? (
            <View style={[styles.pCard, styles.center]}>
              <Text style={styles.errorText}>{error}</Text>
              <TouchableOpacity style={styles.retryBtn} onPress={load} activeOpacity={0.7}>
                <Text style={styles.retryText}>Retry</Text>
              </TouchableOpacity>
            </View>
          ) : !latest ? (
            <View style={styles.emptyCard}>
              <View style={styles.emptyIco}><FileText size={22} color="#1373E5" /></View>
              <Text style={styles.emptyTitle}>No payslips for {selectedYear}</Text>
              <Text style={styles.emptyMsg}>{pendingMonth ? `${pendingMonth} ${selectedYear} isn't generated yet. Payslips are published on the last working day of each month.` : 'Your payslips will appear here once payroll is processed.'}</Text>
            </View>
          ) : (
            <>
              <View style={styles.pCard}>
                <View style={styles.rowBetween}>
                  <Text style={styles.latestLabel}>{MONTH_NAMES[latest.month - 1]} {latest.year} · Latest</Text>
                  <StatusBadge status={latest.status} />
                </View>
                <Text style={styles.latestNet}>{inr(latest.netPay)}</Text>
                <View style={styles.statBox}>
                  <View style={{ flex: 1 }}><Text style={styles.statLabel}>Gross pay</Text><Text style={styles.statValue}>{inr(latest.totalEarnings)}</Text></View>
                  <View style={{ flex: 1 }}><Text style={styles.statLabel}>Deductions</Text><Text style={styles.statValue}>{inr(latest.totalDeductions)}</Text></View>
                  <View style={{ flex: 1 }}><Text style={styles.statLabel}>LOP days</Text><Text style={[styles.statValue, lopOf(latest) > 0 && { color: '#B45309' }]}>{lopOf(latest)} {lopOf(latest) === 1 ? 'day' : 'days'}</Text></View>
                </View>
                <View style={{ flexDirection: 'row', gap: 10, marginTop: 14 }}>
                  <TouchableOpacity style={styles.btnPrimary} onPress={() => download(latest)} disabled={downloadingId === latest.id} activeOpacity={0.85}>
                    {downloadingId === latest.id ? <ActivityIndicator size="small" color="#FFF" /> : <Text style={styles.btnPrimaryText}>Download PDF</Text>}
                  </TouchableOpacity>
                  <TouchableOpacity style={styles.btnSoft} onPress={() => setSelected(latest)} activeOpacity={0.85}>
                    <Text style={styles.btnSoftText}>View details</Text>
                  </TouchableOpacity>
                </View>
              </View>

              {earlier.length > 0 && (
                <View style={styles.pCard}>
                  <View style={[styles.rowBetween, { marginBottom: 4 }]}>
                    <Text style={styles.sectionTitle}>Earlier in {selectedYear}</Text>
                    <Text style={styles.sectionCount}>{earlier.length} payslip{earlier.length === 1 ? '' : 's'}</Text>
                  </View>
                  {earlier.map((p, i) => (
                    <TouchableOpacity key={p.id} style={[styles.earlyRow, i > 0 && styles.earlyDivider]} onPress={() => setSelected(p)} activeOpacity={0.7}>
                      <View style={{ flex: 1 }}>
                        <Text style={styles.earlyMonth}>{MONTH_NAMES[p.month - 1]} {p.year}</Text>
                        <Text style={styles.earlySub}>{creditedOn(p)} · {lopOf(p)} LOP</Text>
                      </View>
                      <Text style={styles.earlyAmt}>{inr(p.netPay)}</Text>
                      <StatusBadge status={p.status} />
                      <TouchableOpacity style={styles.dlBtn} onPress={() => download(p)} disabled={downloadingId === p.id}>
                        {downloadingId === p.id ? <ActivityIndicator size="small" color="#1373E5" /> : <Download size={16} color="#1373E5" />}
                      </TouchableOpacity>
                    </TouchableOpacity>
                  ))}
                </View>
              )}

              {supInYear.length > 0 && (
                <View style={styles.pCard}>
                  <View style={[styles.rowBetween, { marginBottom: 4 }]}>
                    <Text style={styles.sectionTitle}>Supplementary payslips</Text>
                    <Text style={styles.sectionCount}>{supInYear.length} slip{supInYear.length === 1 ? '' : 's'}</Text>
                  </View>
                  {supInYear.map((s, i) => (
                    <TouchableOpacity key={s.id} style={[styles.earlyRow, i > 0 && styles.earlyDivider]} onPress={() => downloadSup(s)} activeOpacity={0.7}>
                      <View style={{ flex: 1 }}>
                        <Text style={styles.earlyMonth}>For {MONTH_NAMES[s.month - 1]} {s.year}</Text>
                        <Text style={styles.earlySub} numberOfLines={2}>{s.reason}</Text>
                        {!!s.paidOn && <Text style={styles.earlySub}>Paid {new Date(s.paidOn).getDate()} {MONTH_NAMES[new Date(s.paidOn).getMonth()].slice(0, 3)}</Text>}
                      </View>
                      <Text style={[styles.earlyAmt, { color: '#047857' }]}>+{inr(s.netPay)}</Text>
                      <View style={styles.dlBtn}>
                        {supDl === s.id ? <ActivityIndicator size="small" color="#1373E5" /> : <Download size={16} color="#1373E5" />}
                      </View>
                    </TouchableOpacity>
                  ))}
                </View>
              )}
            </>
          )}

          {!loading && !error && !!latest && pendingMonth && (
            <View style={[styles.pCard, { alignItems: 'center' }]}>
              <Text style={styles.pendingTitle}>{pendingMonth} {selectedYear} not generated yet</Text>
              <Text style={styles.pendingSub}>Payslips are published on the last working day of each month.</Text>
            </View>
          )}
        </View>}
      </ScrollView>

      {selected && <PayslipDetail payslip={selected} onClose={() => setSelected(null)} />}
    </AppScreen>
  );
}

const styles = StyleSheet.create({
  yearStep: { flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start', gap: 10, backgroundColor: 'rgba(255,255,255,0.16)', borderRadius: 14, paddingHorizontal: 14, paddingVertical: 7, marginTop: 12 },
  vTrack: { flexDirection: 'row', backgroundColor: 'rgba(255,255,255,0.16)', borderRadius: 12, padding: 3, marginTop: 10, alignSelf: 'flex-start' },
  vTab: { paddingHorizontal: 14, paddingVertical: 6, borderRadius: 9 },
  vTabOn: { backgroundColor: '#FFF' },
  vText: { fontSize: 12.5, fontWeight: '700', color: '#FFF' },
  cKpis: { flexDirection: 'row', flexWrap: 'wrap', backgroundColor: '#FFF', borderRadius: 16, borderWidth: 1, borderColor: '#E8EDF4', padding: 12, marginBottom: 10, rowGap: 10 },
  cKpi: { width: '50%' },
  cKpiV: { fontSize: 15, fontWeight: '800', marginTop: 2 },
  cSearch: { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: '#FFF', borderRadius: 12, borderWidth: 1, borderColor: '#E2E8F0', paddingHorizontal: 12, height: 42, marginBottom: 8 },
  cSearchIn: { flex: 1, fontSize: 13, color: '#0F172A', padding: 0 },
  cDd: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', backgroundColor: '#FFF', borderRadius: 12, borderWidth: 1, borderColor: '#E2E8F0', paddingHorizontal: 10, height: 38 },
  cDdText: { fontSize: 13, color: '#0F172A', fontWeight: '600', flex: 1 },
  cList: { backgroundColor: '#FFF', borderRadius: 12, borderWidth: 1, borderColor: '#E8EDF4', paddingVertical: 4, marginBottom: 10, maxHeight: 300 },
  cCount: { fontSize: 11.5, color: '#64748B', marginBottom: 8 },
  ddFloat: { position: 'absolute', top: 44, right: 0, width: 170, zIndex: 20, elevation: 8 },
  cChips: { flexDirection: 'row', gap: 6, marginTop: 2 },
  cChip: { fontSize: 10.5, fontWeight: '600', color: '#475569', backgroundColor: '#F1F5F9', paddingHorizontal: 7, paddingVertical: 2, borderRadius: 6, overflow: 'hidden' },
  cNet: { fontSize: 15, fontWeight: '800', color: '#0F172A' },
  cNetL: { fontSize: 10.5, color: '#94A3B8', marginTop: 2 },
  kGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 12 },
  kTile: { width: '48.4%', backgroundColor: '#FFF', borderRadius: 14, borderWidth: 1, borderColor: '#E8EDF4', paddingHorizontal: 12, paddingVertical: 10 },
  kIco: { width: 24, height: 24, borderRadius: 8, alignItems: 'center', justifyContent: 'center' },
  kLabel: { fontSize: 11.5, color: '#64748B', fontWeight: '600' },
  kValue: { fontSize: 16, fontWeight: '800', color: '#0F172A' },
  kSub: { fontSize: 10.5, color: '#94A3B8' },
  cRow: { flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: '#FFF', borderRadius: 14, borderWidth: 1, borderColor: '#E8EDF4', padding: 12, marginBottom: 8 },
  yearDd: { flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start', gap: 6, backgroundColor: 'rgba(255,255,255,0.16)', borderRadius: 12, paddingHorizontal: 12, paddingVertical: 6, marginTop: 10 },
  yearList: { position: 'absolute', top: 50, left: 0, zIndex: 10, elevation: 6, backgroundColor: '#FFF', borderRadius: 12, borderWidth: 1, borderColor: '#E8EDF4', paddingVertical: 4, minWidth: 120 },
  yearItem: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 14, paddingVertical: 9 },
  yearItemText: { fontSize: 13, color: '#334155' },
  emptyCard: { backgroundColor: '#FFF', borderRadius: 16, borderWidth: 1, borderColor: '#E8EDF4', alignItems: 'center', paddingVertical: 26, paddingHorizontal: 20, gap: 6, marginBottom: 14 },
  emptyIco: { width: 48, height: 48, borderRadius: 24, backgroundColor: '#EAF2FE', alignItems: 'center', justifyContent: 'center', marginBottom: 4 },
  yearStepText: { color: '#FFF', fontSize: 14, fontWeight: '700' },
  pCard: { backgroundColor: '#FFF', borderRadius: 16, padding: 16, marginBottom: 14, borderWidth: 1, borderColor: '#E8EDF4' },
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  latestLabel: { fontSize: 12.5, color: '#64748B', fontWeight: '600' },
  latestNet: { fontSize: 27, fontWeight: '800', color: '#0F172A', letterSpacing: -0.5, marginTop: 6, marginBottom: 12 },
  statBox: { flexDirection: 'row', borderWidth: 1, borderColor: '#E2E8F0', backgroundColor: '#F8FAFC', borderRadius: 12, padding: 12 },
  statLabel: { fontSize: 11, color: '#64748B', fontWeight: '600' },
  statValue: { fontSize: 15, fontWeight: '800', color: '#0F172A', marginTop: 2 },
  btnPrimary: { flex: 1, height: 40, borderRadius: 12, backgroundColor: '#1373E5', alignItems: 'center', justifyContent: 'center' },
  btnPrimaryText: { color: '#FFF', fontWeight: '600', fontSize: 14 },
  btnSoft: { flex: 1, height: 40, borderRadius: 12, backgroundColor: '#E8F1FD', alignItems: 'center', justifyContent: 'center' },
  btnSoftText: { color: '#1373E5', fontWeight: '600', fontSize: 14 },
  sectionTitle: { fontSize: 15, fontWeight: '700', color: '#0F172A' },
  sectionCount: { fontSize: 12, color: '#64748B' },
  earlyRow: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 11 },
  earlyDivider: { borderTopWidth: 1, borderTopColor: '#EEF2F7' },
  earlyMonth: { fontSize: 13.5, fontWeight: '700', color: '#0F172A' },
  earlySub: { fontSize: 12, color: '#64748B', marginTop: 2 },
  earlyAmt: { fontSize: 13.5, fontWeight: '800', color: '#0F172A' },
  dlBtn: { width: 32, height: 32, borderRadius: 16, backgroundColor: '#E8F1FD', alignItems: 'center', justifyContent: 'center', marginLeft: 2 },
  pendingTitle: { fontSize: 14, fontWeight: '700', color: '#0F172A' },
  pendingSub: { fontSize: 12, color: '#64748B', textAlign: 'center', marginTop: 4 },
  container: {
    flex: 1,
    backgroundColor: '#F8FAFC',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 12,
    backgroundColor: '#FFFFFF',
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F9',
  },
  backBtn: {
    width: 36,
    height: 36,
    borderRadius: 10,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    justifyContent: 'center',
    alignItems: 'center',
  },
  headerTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: '#0F172A',
  },
  list: {
    padding: 16,
    gap: 10,
  },
  yearBar: {
    backgroundColor: '#FFFFFF',
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F9',
  },
  yearBarContent: {
    paddingHorizontal: 16,
    paddingVertical: 10,
    gap: 8,
    flexDirection: 'row',
  },
  yearChip: {
    paddingHorizontal: 18,
    paddingVertical: 7,
    borderRadius: 20,
    backgroundColor: '#F1F5F9',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    marginRight: 8,
  },
  yearChipActive: {
    backgroundColor: '#1373e5',
    borderColor: '#1373e5',
  },
  yearChipText: {
    fontSize: 14,
    fontWeight: '600',
    color: '#64748B',
  },
  yearChipTextActive: {
    color: '#FFFFFF',
  },
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    padding: 16,
    borderWidth: 1,
    borderColor: '#F1F5F9',
    marginBottom: 10,
  },
  cardRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  cardIcon: {
    width: 44,
    height: 44,
    borderRadius: 12,
    backgroundColor: '#eff6ff',
    justifyContent: 'center',
    alignItems: 'center',
  },
  cardMonthText: {
    fontSize: 14,
    fontWeight: '600',
    color: '#0F172A',
    marginBottom: 2,
  },
  cardNetPay: {
    fontSize: 13,
    color: '#64748B',
  },
  badge: {
    borderRadius: 6,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  badgeText: {
    fontSize: 11,
    fontWeight: '600',
  },
  center: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
  },
  errorText: {
    fontSize: 14,
    color: '#1373e5',
    textAlign: 'center',
    marginBottom: 16,
  },
  retryBtn: {
    backgroundColor: '#1373e5',
    paddingHorizontal: 24,
    paddingVertical: 10,
    borderRadius: 10,
  },
  retryText: {
    color: '#FFFFFF',
    fontWeight: '600',
    fontSize: 14,
  },
  empty: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 40,
    gap: 12,
  },
  emptyIcon: {
    width: 72,
    height: 72,
    borderRadius: 24,
    backgroundColor: '#F1F5F9',
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: 8,
  },
  emptyTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: '#0F172A',
  },
  emptyMsg: {
    fontSize: 12.5,
    color: '#64748B',
    textAlign: 'center',
    lineHeight: 18,
  },
  // Modal
  modalContainer: {
    flex: 1,
    backgroundColor: '#F8FAFC',
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 14,
    backgroundColor: '#FFFFFF',
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F9',
  },
  modalTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: '#0F172A',
  },
  modalSubtitle: {
    fontSize: 12,
    color: '#64748B',
    flexShrink: 1,
  },
  modalSubRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 3,
  },
  closeBtn: {
    width: 36,
    height: 36,
    borderRadius: 10,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    justifyContent: 'center',
    alignItems: 'center',
  },
  detailScroll: {
    padding: 16,
  },
  logo: {
    width: 130,
    height: 44,
    marginBottom: 14,
  },
  infoBox: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingTop: 12,
    marginBottom: 14,
  },
  infoCell: {
    width: '50%',
    paddingRight: 8,
    marginBottom: 12,
  },
  infoLabel: {
    fontSize: 10,
    fontWeight: '600',
    color: '#64748B',
    letterSpacing: 0.6,
    textTransform: 'uppercase',
  },
  infoValue: {
    fontSize: 14,
    fontWeight: '600',
    color: '#0F172A',
    marginTop: 2,
  },
  table: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 12,
    overflow: 'hidden',
    marginBottom: 14,
  },
  tableHead: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    backgroundColor: '#F1F5F9',
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  tableHeadText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#475569',
    letterSpacing: 0.6,
    textTransform: 'uppercase',
  },
  tableRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 11,
    borderTopWidth: 1,
    borderTopColor: '#F1F5F9',
  },
  tableLabel: {
    fontSize: 14,
    color: '#1E293B',
    flex: 1,
    paddingRight: 8,
  },
  tableValue: {
    fontSize: 14,
    color: '#0F172A',
    fontWeight: '500',
  },
  tableTotalRow: {
    backgroundColor: '#F8FAFC',
  },
  tableTotalLabel: {
    fontSize: 14,
    fontWeight: '700',
    color: '#0F172A',
    flex: 1,
  },
  tableTotalValue: {
    fontSize: 14,
    fontWeight: '700',
    color: '#0F172A',
  },
  netPayCard: {
    backgroundColor: '#0F172A',
    borderRadius: 14,
    padding: 18,
    marginBottom: 8,
  },
  netPayLabel: {
    fontSize: 12,
    fontWeight: '700',
    color: '#CBD5E1',
    letterSpacing: 0.6,
    textTransform: 'uppercase',
  },
  netPayValue: {
    fontSize: 27,
    fontWeight: '800',
    color: '#34D399',
    marginTop: 6,
  },
  netPayWords: {
    fontSize: 13,
    fontStyle: 'italic',
    color: '#E2E8F0',
    marginTop: 6,
    lineHeight: 18,
  },
  footer: {
    flexDirection: 'row',
    gap: 10,
    paddingHorizontal: 16,
    paddingVertical: 12,
    backgroundColor: '#FFFFFF',
    borderTopWidth: 1,
    borderTopColor: '#F1F5F9',
  },
  footerClose: {
    flex: 1,
    height: 48,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    justifyContent: 'center',
    alignItems: 'center',
  },
  footerCloseText: {
    fontSize: 15,
    fontWeight: '600',
    color: '#334155',
  },
  footerDownload: {
    flex: 2,
    height: 48,
    borderRadius: 12,
    backgroundColor: '#1373e5',
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    gap: 8,
  },
  footerDownloadText: {
    fontSize: 15,
    fontWeight: '700',
    color: '#FFFFFF',
  },
});
