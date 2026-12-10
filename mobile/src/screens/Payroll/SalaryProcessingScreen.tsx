import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  View, Text, StyleSheet, ScrollView, TouchableOpacity, TextInput, Modal, ActivityIndicator, Alert, RefreshControl,
} from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import {
  Search, ChevronDown, Check, X, IndianRupee, CheckCircle2, ShieldCheck, AlertCircle, AlertTriangle, Zap,
  MoreVertical, FileText, CheckSquare, Square, FileSpreadsheet, Landmark, Archive, Mail, RefreshCw, Sun, Pencil, Send, Download, Wallet, Plus, Trash2, Snowflake, ArrowUpDown, Users,
} from 'lucide-react-native';
import AppScreen from '../../components/AppScreen';
import BlueHeader, { HEADER_OVERLAP } from '../../components/BlueHeader';
import PayrollTabs from '../../components/PayrollTabs';
import { Avatar } from '../../components/PersonSheet';
import { apiClient } from '../../api/apiClient';
import { payrollService, downloadFile } from '../../api/payrollService';
import ReactNativeBlobUtil from 'react-native-blob-util';
import { Platform } from 'react-native';
import { PayslipDetail } from '../Payslips/PayslipsScreen';
import { useAuthStore } from '../../store/authStore';
import { useReviewStatus, ReviewButton, ReviewSheet, QueriesSheet } from './ReviewSheets';

/**
 * Salary Processing, as on the web (Payroll → Salary Processing), phase 1
 * (10 Dec 2026): month picker, totals, the attendance check before
 * generating, generate for everyone or chosen people, the month's payslips
 * with search / status / LOP filters and sort, and per-payslip view, edit,
 * finalize, mark paid, email and PDF; Finalize Period and Mark as Paid for
 * the month. Super Admin only. Every write asks first, with the web's words.
 */
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const inr = (n: number) => `₹${Math.round(Number(n) || 0).toLocaleString('en-IN')}`;
const err = (e: any, f: string) => { const m = e?.response?.data?.message; return Array.isArray(m) ? m.join(', ') : m || f; };
const istToday = () => new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
const prevMonth = (() => { const d = new Date(Date.now() + 330 * 60000); const m = d.getUTCMonth(); return { month: m === 0 ? 12 : m, year: m === 0 ? d.getUTCFullYear() - 1 : d.getUTCFullYear() }; })();
const ST: Record<string, [string, string, string]> = {
  DRAFT: ['Draft', '#FEF3C7', '#B45309'],
  FINALIZED: ['Finalized', '#DBEAFE', '#1D4ED8'],
  PAID: ['Paid', '#DCFCE7', '#15803D'],
};
const fullName = (e: any) => `${e?.firstName || ''} ${e?.lastName || ''}`.trim();
type Sort = 'name' | 'net' | 'lop';

const confirmAsync = (title: string, msg: string, ok = 'Yes', cancel = 'Cancel') =>
  new Promise<boolean>(res => Alert.alert(title, msg, [
    { text: cancel, style: 'cancel', onPress: () => res(false) },
    { text: ok, onPress: () => res(true) },
  ], { cancelable: true, onDismiss: () => res(false) }));

export default function SalaryProcessingScreen() {
  const isSuper = String(useAuthStore(st => st.user)?.role || '').toUpperCase() === 'SUPERADMIN';
  const [month, setMonth] = useState(prevMonth.month);
  const [year, setYear] = useState(prevMonth.year);
  const [rows, setRows] = useState<any[]>([]);
  const [preview, setPreview] = useState<any | null>(null);
  const [leftOut, setLeftOut] = useState<any[]>([]);
  const [leftOpen, setLeftOpen] = useState(false);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [busy, setBusy] = useState('');
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('');
  const [lopOnly, setLopOnly] = useState(false);
  const [sort, setSort] = useState<Sort>('name');
  const [open, setOpen] = useState<'' | 'month' | 'year' | 'status' | 'sort'>('');
  const [showDed, setShowDed] = useState(false);
  const [menuFor, setMenuFor] = useState<any | null>(null);
  const [detail, setDetail] = useState<any | null>(null);
  const [edit, setEdit] = useState<any | null>(null);
  const [indiv, setIndiv] = useState(false);
  const [reviewOpen, setReviewOpen] = useState(false);
  const [selecting, setSelecting] = useState(false);
  const [sel, setSel] = useState<number[]>([]);
  const [bulkOpen, setBulkOpen] = useState(false);
  const [filesOpen, setFilesOpen] = useState(false);
  const [freezeOpen, setFreezeOpen] = useState(false);
  const [queriesOpen, setQueriesOpen] = useState(false);
  const review = useReviewStatus(month, year);

  const load = useCallback(async () => {
    try {
      const [p, pv, lo] = await Promise.all([
        apiClient.get('/payroll/payslips', { params: { month, year } }),
        apiClient.get('/payroll/payslips/preview', { params: { month, year } }).catch(() => ({ data: null })),
        apiClient.get('/payroll/payslips/left-out', { params: { month, year } }).catch(() => ({ data: [] })),
      ]);
      setRows(p.data || []);
      setPreview(pv.data);
      setLeftOut(lo.data || []);
    } catch (e) {
      Alert.alert('Could not load', err(e, 'Please try again.'));
    } finally { setLoading(false); setRefreshing(false); }
  }, [month, year]);
  useFocusEffect(useCallback(() => { setLoading(true); load(); }, [load]));

  const counts = useMemo(() => ({
    draft: rows.filter(r => r.status === 'DRAFT').length,
    finalized: rows.filter(r => r.status === 'FINALIZED').length,
    paid: rows.filter(r => r.status === 'PAID').length,
  }), [rows]);
  const totals = useMemo(() => {
    const g = rows.reduce((t, r) => t + (Number(r.totalEarnings) || 0), 0);
    const n = rows.reduce((t, r) => t + (Number(r.netPay) || 0), 0);
    const d = rows.reduce((t, r) => t + (Number(r.totalDeductions) || 0), 0);
    const l = rows.reduce((t, r) => t + (Number(r.lossOfPay) || 0), 0);
    return { g, n, d, l, pct: g ? Math.round((l / g) * 100) : 0 };
  }, [rows]);

  const deductions = useMemo(() => {
    const kinds: [string, RegExp][] = [['PF', /provident|\bpf\b/i], ['ESI', /\besi|state insurance/i], ['TDS', /\btds\b|income tax|tax deducted/i], ['Professional Tax', /professional tax/i]];
    const sums: Record<string, number> = { PF: 0, ESI: 0, TDS: 0, 'Professional Tax': 0, Other: 0 };
    for (const p of rows) for (const i of p.items || []) {
      if (i.type !== 'DEDUCTION' || /unpaid days|loss of pay/i.test(i.componentName)) continue;
      const k = kinds.find(([, re]) => re.test(i.componentName))?.[0] ?? 'Other';
      sums[k] += Number(i.amount) || 0;
    }
    const list = Object.entries(sums).filter(([, v]) => v > 0);
    return { list, total: list.reduce((t, [, v]) => t + v, 0) };
  }, [rows]);

  const shown = useMemo(() => {
    const t = q.trim().toLowerCase();
    const out = rows.filter(r => {
      if (status && r.status !== status) return false;
      if (lopOnly && !(Number(r.lossOfPay) > 0)) return false;
      const e = r.employee || {};
      return !t || `${fullName(e)} ${e.employeeCode || ''} ${e.designation?.name || ''} ${e.department?.name || ''}`.toLowerCase().includes(t);
    });
    return out.sort((a, b) => sort === 'net' ? (b.netPay || 0) - (a.netPay || 0)
      : sort === 'lop' ? (b.lossOfPay || 0) - (a.lossOfPay || 0)
      : fullName(a.employee).localeCompare(fullName(b.employee)));
  }, [rows, q, status, lopOnly, sort]);

  const isPrev = month === prevMonth.month && year === prevMonth.year;
  const alarming = !!preview && (preview.lossOfPayShare > 0.1 || preview.severelyAffected > 0 || preview.noAttendance > 0);
  const genWord = rows.length ? 'Regenerate' : 'Generate';

  // ── month-wide actions ──
  const generate = async (skipLossOfPay = false) => {
    if (!isPrev) { Alert.alert('Not this month', `Payslips can only be generated for ${MONTHS[prevMonth.month - 1]} ${prevMonth.year}.`); return; }
    if (skipLossOfPay) {
      if (!await confirmAsync('Generate without loss of pay?', `${preview ? inr(preview.totalLossOfPay) : 'The loss of pay'} that would have been deducted for unrecorded days will not be. Everyone is paid as though present all month.\n\nAttendance itself is unchanged; this affects these payslips only.`, 'Generate')) return;
    } else if (alarming) {
      const pct = Math.round((preview?.lossOfPayShare || 0) * 100);
      if (!await confirmAsync('High loss of pay', `${pct}% of gross pay would be deducted as loss of pay, and ${preview?.severelyAffected ?? 0} people would lose over half their salary.\n\nThat usually means attendance is incomplete rather than that people were away.\n\nGenerate anyway?`, 'Generate anyway')) return;
    } else if (!await confirmAsync(`${genWord} draft payslips?`, `For ${MONTHS[month - 1]} ${year}, from attendance. Finalized, paid and frozen payslips are not touched.`, genWord)) return;
    const kept = rows.filter(r => r.generatedIndividually && r.status === 'DRAFT').length;
    let overwriteIndividual = false;
    if (kept > 0) overwriteIndividual = await confirmAsync('Individually generated', `${kept} payslip${kept === 1 ? ' was' : 's were'} generated individually.\n\nRegenerate them too, or keep them as they are and generate everyone else?`, 'Regenerate too', 'Keep them');
    setBusy('generate');
    try {
      await apiClient.post('/payroll/payslips/generate', { month, year, skipLossOfPay, overwriteIndividual });
      // 10 Dec 2026: summary of the run: regenerated, skipped (paid etc.) and failed with reasons.
      const p = (await apiClient.get('/payroll/progress').catch(() => ({ data: null }))).data;
      if (p?.kind === 'GENERATE') {
        const sk = p.skipped || {};
        const lines = [`Regenerated: ${p.ok} draft${p.ok === 1 ? '' : 's'}`];
        const skipped = [sk.paid && `${sk.paid} paid`, sk.finalized && `${sk.finalized} finalized`, sk.frozen && `${sk.frozen} frozen`, sk.individual && `${sk.individual} kept individual`].filter(Boolean);
        if (skipped.length) lines.push(`Skipped: ${skipped.join(', ')}`);
        if (p.failed) lines.push(`Failed: ${p.failed}\n${(p.failures || []).map((f: any) => `• ${f.name}: ${f.reason}`).join('\n')}`);
        Alert.alert(`${MONTHS[month - 1]} ${year}`, lines.join('\n'));
      } else Alert.alert('Done', `Draft payslips generated for ${MONTHS[month - 1]} ${year}.`);
      load();
    } catch (e) { Alert.alert('Could not generate', err(e, 'Please try again.')); }
    finally { setBusy(''); }
  };

  const finalizePeriod = async () => {
    try {
      const rv = await apiClient.get('/payroll/review', { params: { month, year } });
      const openQ = rv.data?.queries?.open || 0;
      if (openQ > 0 && !await confirmAsync('Open queries', `${openQ} salary ${openQ === 1 ? 'query is' : 'queries are'} still open for this month.\n\nFinalize anyway?`, 'Finalize anyway')) return;
    } catch { /* no review for this month */ }
    if (!await confirmAsync('Finalize period?', 'Finalize all DRAFT payslips for this period? Employees will be able to view their finalized payslips.', 'Finalize')) return;
    setBusy('finalize');
    try { await apiClient.put('/payroll/payslips/finalize-all', { month, year }); Alert.alert('Done', 'All draft payslips finalized.'); load(); }
    catch (e) { Alert.alert('Could not finalize', err(e, 'Please try again.')); }
    finally { setBusy(''); }
  };

  // ── one payslip ──
  const openDetail = async (p: any) => {
    setMenuFor(null);
    try { setDetail((await apiClient.get(`/payroll/payslips/${p.id}/detail`)).data); }
    catch (e) { Alert.alert('Could not open', err(e, 'Please try again.')); }
  };
  const openEdit = async (p: any) => {
    setMenuFor(null);
    if (p.frozen) { Alert.alert('Frozen', 'This payslip is frozen. Unfreeze it on the web to edit.'); return; }
    try { setEdit((await apiClient.get(`/payroll/payslips/${p.id}/detail`)).data); }
    catch (e) { Alert.alert('Could not open', err(e, 'Please try again.')); }
  };
  const finalizeOne = async (p: any) => {
    setMenuFor(null);
    if (!await confirmAsync('Finalize payslip?', `Finalize the payslip for ${fullName(p.employee)}?`, 'Finalize')) return;
    try { await apiClient.put(`/payroll/payslips/${p.id}`, { status: 'FINALIZED' }); load(); }
    catch (e) { Alert.alert('Could not finalize', err(e, 'Please try again.')); }
  };
  const emailOne = async (p: any) => {
    setMenuFor(null);
    if (!await confirmAsync('Send email?', `Email the payslip PDF to ${fullName(p.employee)}?`, 'Send')) return;
    try { const r = await apiClient.post(`/payroll/payslips/${p.id}/send-email`, {}); Alert.alert('Sent', `Emailed to ${r.data?.email || fullName(p.employee)}.`); }
    catch (e) { Alert.alert('Could not send', err(e, 'Please try again.')); }
  };
  const pdfOne = async (p: any) => {
    setMenuFor(null);
    try { await payrollService.downloadPayslipPdf(p.id, `${p.employee?.firstName || 'payslip'}-${MONTHS[p.month - 1]}-${p.year}.pdf`); }
    catch (e: any) { Alert.alert('Download failed', e?.message || 'Could not download the payslip.'); }
  };

  // ── selection (web: row checkboxes + bulk bar, 5 Dec 2026) ──
  const selRows = rows.filter(r => sel.includes(r.id));
  const toggle = (id: number) => setSel(a => a.includes(id) ? a.filter(x => x !== id) : [...a, id]);
  const stopSelect = () => { setSelecting(false); setSel([]); setBulkOpen(false); };
  const afterBulk = (msg: string) => { setBusy(''); stopSelect(); Alert.alert('Done', msg); load(); };
  const bulkFail = (e: any) => { setBusy(''); Alert.alert('Could not update', err(e, 'Please try again.')); };
  const bulkFinalize = async () => {
    setBulkOpen(false);
    if (!await confirmAsync('Finalize selected?', `Finalize ${sel.length} selected payslip(s)? Only drafts change.`, 'Finalize')) return;
    setBusy('bulk');
    try { const r = (await apiClient.put('/payroll/payslips/bulk-status', { ids: sel, status: 'FINALIZED' })).data; afterBulk(`Finalized ${r.changed}${r.skipped ? ` · ${r.skipped} skipped (not draft)` : ''}`); } catch (e) { bulkFail(e); }
  };
  /** 10 Dec 2026: Mark as Paid asks no date; the server records today. */
  const markPaidNow = async (p: any | null) => {
    const who = p ? `${p.employee?.firstName || ''} ${p.employee?.lastName || ''}`.trim() || 'this employee' : '';
    if (!await confirmAsync('Mark as paid?', p ? `Mark the payslip of ${who} as paid today? It is emailed to them.` : `Mark all finalized payslips of ${MONTHS[month - 1]} ${year} as paid today? Employees are emailed their payslip.`, 'Mark paid')) return;
    setBusy('paid');
    try {
      if (p) await apiClient.put(`/payroll/payslips/${p.id}`, { status: 'PAID' });
      else await apiClient.put('/payroll/payslips/mark-paid', { month, year });
      load();
    } catch (e: any) { Alert.alert('Could not mark as paid', e?.response?.data?.message || 'Please try again.'); } finally { setBusy(''); }
  };
  const bulkPaid = async () => {
    setBulkOpen(false);
    if (!await confirmAsync('Mark selected paid?', `Mark ${sel.length} selected payslip(s) as paid today?`, 'Mark paid')) return;
    setBusy('bulk');
    try { const r = (await apiClient.put('/payroll/payslips/bulk-status', { ids: sel, status: 'PAID' })).data; afterBulk(`Marked ${r.changed} paid${r.skipped ? ` · ${r.skipped} already paid` : ''}`); } catch (e) { bulkFail(e); }
  };
  const bulkRegenerate = async () => {
    setBulkOpen(false);
    const ok = selRows.filter(p => !p.frozen && p.status === 'DRAFT'); const skip = selRows.length - ok.length;
    if (!ok.length) { Alert.alert('Nothing to regenerate', 'The selected payslips are frozen, finalized or paid.'); return; }
    if (!await confirmAsync('Regenerate selected?', `Regenerate ${ok.length} selected draft payslip(s) from attendance?${skip ? `\n${skip} will be skipped (frozen, finalized or paid).` : ''}`, 'Regenerate')) return;
    setBusy('bulk');
    try { await apiClient.post('/payroll/payslips/generate', { month, year, skipLossOfPay: false, employeeIds: ok.map(p => p.employeeId) }); afterBulk(`Regenerated ${ok.length} payslip${ok.length === 1 ? '' : 's'}`); } catch (e) { bulkFail(e); }
  };
  const bulkUnfreeze = async () => {
    setBulkOpen(false);
    if (!await confirmAsync('Unfreeze selected?', `Unfreeze ${sel.length} selected payslip(s)? Regenerate and editing will touch them again.`, 'Unfreeze')) return;
    setBusy('bulk');
    try { const r = (await apiClient.put('/payroll/payslips/freeze', { ids: sel, frozen: false })).data; afterBulk(`Unfroze ${r.changed} payslip${r.changed === 1 ? '' : 's'}`); } catch (e) { bulkFail(e); }
  };
  const doFreeze = async (note: string) => {
    setBusy('bulk');
    try { const r = (await apiClient.put('/payroll/payslips/freeze', { ids: sel, frozen: true, note })).data; setFreezeOpen(false); afterBulk(`Froze ${r.changed} payslip${r.changed === 1 ? '' : 's'}. Regenerate will skip them.`); } catch (e) { bulkFail(e); }
  };
  const bulkDownload = async () => {
    setBulkOpen(false);
    if (selRows.length > 10 && !await confirmAsync('Download PDFs?', `Download ${selRows.length} PDFs one by one?`, 'Download')) return;
    for (const p of selRows) { await pdfOne(p); }
  };
  const bulkExport = async () => {
    setBulkOpen(false);
    const head = ['Employee', 'Code', 'Month', 'Working days', 'Present', 'Absent', 'Gross', 'LOP', 'Deductions', 'Net pay', 'Status', 'Frozen'];
    const esc = (v: any) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const lines = selRows.map(p => [fullName(p.employee), p.employee?.employeeCode ?? '', `${MONTHS[p.month - 1]} ${p.year}`, p.workingDays, p.presentDays, p.absentDays, p.totalEarnings, p.lossOfPay, p.totalDeductions, p.netPay, p.status, p.frozen ? 'Yes' : 'No'].map(esc).join(','));
    const name = `payroll-selected-${MONTHS[month - 1]}-${year}.csv`;
    const path = `${ReactNativeBlobUtil.fs.dirs.CacheDir}/${name}`;
    try {
      await ReactNativeBlobUtil.fs.writeFile(path, '\ufeff' + [head.map(esc).join(','), ...lines].join('\n'), 'utf8');
      if (Platform.OS === 'android') {
        await ReactNativeBlobUtil.MediaCollection.copyToMediaStore({ name, parentFolder: '', mimeType: 'text/csv' }, 'Download', path).catch(() => {});
        await ReactNativeBlobUtil.android.actionViewIntent(path, 'text/csv').catch(() => Alert.alert('Saved', `${name} is in Downloads.`));
      } else await ReactNativeBlobUtil.ios.openDocument(path);
    } catch (e: any) { Alert.alert('Could not export', e?.message || 'Please try again.'); }
  };

  // ── month files (web: More menu) ──
  const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  const frozenCount = rows.filter(r => r.frozen).length;
  const fileRun = async (key: string, fn: () => Promise<void>) => {
    setFilesOpen(false); setBusy(key);
    try { await fn(); } catch (e: any) { Alert.alert('Could not download', e?.message || 'Please try again.'); } finally { setBusy(''); }
  };
  const exportExcel = () => fileRun('excel', async () => { await downloadFile(`/payroll/payslips/export?month=${month}&year=${year}`, `Salary-Register-${MONTHS[month - 1]}-${year}.xlsx`, XLSX); });
  const bankFile = () => fileRun('bank', async () => {
    const h = await downloadFile(`/payroll/bank-file?month=${month}&year=${year}`, `Salary_${MONTHS[month - 1]}-${year}.xlsx`, XLSX);
    const missing = Number(h['x-missing-count'] || 0), paidN = Number(h['x-paid-count'] || 0);
    if (missing) Alert.alert('Bank file ready', `${paidN} people in the bank file. ${missing} left out for missing bank details; see the second sheet.`);
  });
  const bundle = () => fileRun('zip', async () => { await downloadFile(`/payroll/payslips-bundle?month=${month}&year=${year}`, `Payslips_${MONTHS[month - 1]}-${year}.zip`, 'application/zip'); });
  const emailAll = async () => {
    setFilesOpen(false);
    const all = counts.paid === rows.length;
    if (!await confirmAsync('Email payslips?', `Send payslip PDF emails to ${all ? 'all employees' : 'everyone marked paid'} for ${MONTHS[month - 1]} ${year}?`, 'Send')) return;
    setBusy('email');
    try { const r = (await apiClient.post('/payroll/payslips/send-emails', { month, year })).data; Alert.alert('Emails sent', `Dispatched ${r.sentCount} emails (${r.failedCount} failed) out of ${r.totalCount}.`); }
    catch (e) { Alert.alert('Could not send', err(e, 'Please try again.')); }
    finally { setBusy(''); }
  };

  if (!isSuper) {
    return (
      <AppScreen hideHeader showBottomNav>
        <BlueHeader title="Salary Processing" crumb="Payroll & Expenses" back />
        <View style={[s.empty, { margin: 16, marginTop: -HEADER_OVERLAP }]}><Text style={s.emptyTitle}>Super Admin only</Text></View>
      </AppScreen>
    );
  }

  const Dd = ({ k, label, flex = 1 }: { k: typeof open; label: string; flex?: number }) => (
    <TouchableOpacity style={[s.dd, { flex }]} onPress={() => setOpen(open === k ? '' : k)} activeOpacity={0.8}>
      <Text style={s.ddText} numberOfLines={1}>{label}</Text><ChevronDown size={14} color="#64748B" />
    </TouchableOpacity>
  );
  const years = [prevMonth.year - 1, prevMonth.year, prevMonth.year + 1].filter(y => y <= new Date().getFullYear());
  const opts: [string, string][] = open === 'month' ? MONTHS.map((m, i) => [String(i + 1), m])
    : open === 'year' ? years.map(y => [String(y), String(y)])
    : open === 'status' ? [['', 'All statuses'], ['DRAFT', 'Draft'], ['FINALIZED', 'Finalized'], ['PAID', 'Paid']]
    : [['name', 'Name A–Z'], ['net', 'Net pay, high first'], ['lop', 'Loss of pay, high first']];
  const cur = open === 'month' ? String(month) : open === 'year' ? String(year) : open === 'status' ? status : sort;
  const pick = (v: string) => {
    if (open === 'month') setMonth(+v); else if (open === 'year') setYear(+v);
    else if (open === 'status') setStatus(v); else setSort(v as Sort);
    setOpen('');
  };

  return (
    <AppScreen hideHeader showBottomNav>
      <ScrollView style={{ flex: 1, backgroundColor: '#F4F7FB' }} contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 140 }}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); load(); review.reload(); }} colors={['#1373E5']} />}>
        <View style={{ marginHorizontal: -16 }}>
          <BlueHeader title="Salary Processing" subtitle="Generate, check and pay salaries" crumb="Payroll & Expenses" back>
            <PayrollTabs active="processing" />
          </BlueHeader>
        </View>

        <View style={{ marginTop: -HEADER_OVERLAP }}>
          {/* Month + actions */}
          <View style={{ flexDirection: 'row', gap: 8, marginBottom: 8 }}>
            <Dd k="month" label={MONTHS[month - 1]} flex={1.4} />
            <Dd k="year" label={String(year)} />
          </View>
          {(open === 'month' || open === 'year') && <OptList opts={opts} cur={cur} onPick={pick} grid={open === 'month'} />}

          <View style={s.actions}>
            <TouchableOpacity style={[s.primary, (!isPrev || !!busy) && { opacity: 0.55 }]} disabled={!!busy} onPress={() => generate(false)}>
              {busy === 'generate' ? <ActivityIndicator color="#FFF" /> : <><Zap size={15} color="#FFF" /><Text style={s.primaryText}>{genWord} Draft Payslips</Text></>}
            </TouchableOpacity>
            <View style={{ flexDirection: 'row', gap: 8 }}>
              <TouchableOpacity style={[s.tileBtn, { backgroundColor: '#F5F9FF', borderColor: '#DBEAFE' }]} onPress={() => setIndiv(true)} activeOpacity={0.8}>
                <View style={[s.tileIco, { backgroundColor: '#DBEAFE' }]}><Users size={15} color="#1373E5" /></View>
                <View style={{ flex: 1 }}>
                  <Text style={s.tileText} numberOfLines={1} adjustsFontSizeToFit>Pick people</Text>
                  <Text style={s.tileSub} numberOfLines={1} adjustsFontSizeToFit>{genWord} a few</Text>
                </View>
              </TouchableOpacity>
              {counts.draft > 0 && (
                <TouchableOpacity style={[s.tileBtn, { backgroundColor: '#F0FDF4', borderColor: '#BBF7D0' }]} onPress={finalizePeriod} disabled={!!busy} activeOpacity={0.8}>
                  <View style={[s.tileIco, { backgroundColor: '#DCFCE7' }]}>{busy === 'finalize' ? <ActivityIndicator size="small" color="#15803D" /> : <Check size={15} color="#15803D" />}</View>
                  <View style={{ flex: 1 }}>
                    <Text style={s.tileText} numberOfLines={1} adjustsFontSizeToFit>Finalize all</Text>
                    <Text style={s.tileSub} numberOfLines={1}>{counts.draft} drafts</Text>
                  </View>
                </TouchableOpacity>
              )}
              {counts.draft === 0 && counts.finalized > 0 && (
                <TouchableOpacity style={[s.tileBtn, { backgroundColor: '#F0FDF4', borderColor: '#BBF7D0' }]} onPress={() => markPaidNow(null)} disabled={busy === 'paid'} activeOpacity={0.8}>
                  <View style={[s.tileIco, { backgroundColor: '#DCFCE7' }]}><Wallet size={15} color="#15803D" /></View>
                  <View style={{ flex: 1 }}>
                    <Text style={s.tileText} numberOfLines={1} adjustsFontSizeToFit>Mark all paid</Text>
                    <Text style={s.tileSub} numberOfLines={1}>{counts.finalized} finalized</Text>
                  </View>
                </TouchableOpacity>
              )}
            </View>
            {(counts.draft > 0 || !!review.status?.review) && <ReviewButton status={review.status} onPress={() => setReviewOpen(true)} />}
            {rows.length > 0 && (
              <TouchableOpacity style={s.filesBtn} onPress={() => setFilesOpen(true)} activeOpacity={0.8}>
                {['excel', 'bank', 'zip', 'email'].includes(busy) ? <ActivityIndicator color="#1373E5" /> : <FileSpreadsheet size={16} color="#1373E5" />}
                <Text style={s.filesText}>{['excel', 'bank', 'zip'].includes(busy) ? 'Preparing file…' : busy === 'email' ? 'Sending emails…' : 'Files & emails'}</Text>
                <Text style={s.filesSub}>Excel, bank file, zip, email</Text>
              </TouchableOpacity>
            )}
            {!isPrev && <Text style={s.hint}>Generating works for {MONTHS[prevMonth.month - 1]} {prevMonth.year} only.</Text>}
          </View>

          {/* KPI tiles */}
          <View style={s.kGrid}>
            {([
              ['Gross payroll', inr(totals.g), `${rows.length} payslips`, IndianRupee, '#1373E5', '#EAF2FE', 'all'],
              ['Net payout', inr(totals.n), MONTHS[month - 1], CheckCircle2, '#15803D', '#DCFCE7', 'all'],
              ['Deductions', inr(totals.d), 'Tap for breakdown', ShieldCheck, '#4338CA', '#E0E7FF', 'ded'],
              ['Loss of pay', inr(totals.l), `${totals.pct}% of gross`, AlertCircle, '#B45309', '#FEF3C7', 'lop'],
            ] as const).map(([l, v, sub, Icon, c, bg, act]) => (
              <TouchableOpacity key={l} activeOpacity={0.8} style={[s.kTile, act === 'lop' && lopOnly && { borderColor: '#F59E0B' }, act === 'ded' && showDed && { borderColor: '#6366F1' }]}
                onPress={() => act === 'lop' ? setLopOnly(x => !x) : act === 'ded' ? setShowDed(x => !x) : setLopOnly(false)}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7, marginBottom: 4 }}>
                  <View style={[s.kIco, { backgroundColor: bg }]}><Icon size={13} color={c} /></View>
                  <Text style={s.kLabel}>{l}</Text>
                </View>
                <Text style={[s.kValue, l !== 'Gross payroll' && { color: c }]} numberOfLines={1} adjustsFontSizeToFit>{v}</Text>
                <Text style={s.kSub} numberOfLines={1}>{sub}</Text>
              </TouchableOpacity>
            ))}
          </View>

          {showDed && (
            <View style={s.card}>
              <Text style={s.cardTitle}>Deductions, {MONTHS[month - 1]} {year}</Text>
              {deductions.list.length === 0 && <Text style={s.muted}>No deductions besides loss of pay.</Text>}
              {deductions.list.map(([k, v]) => (
                <View key={k} style={s.line}><Text style={s.lineName}>{k}</Text><Text style={s.lineAmt}>{inr(v)}</Text></View>
              ))}
              {deductions.list.length > 0 && <View style={[s.line, s.lineTotal]}><Text style={[s.lineName, { fontWeight: '700' }]}>Total</Text><Text style={s.lineAmt}>{inr(deductions.total)}</Text></View>}
            </View>
          )}

          {/* 10 Dec 2026: who is not in this month's payroll, and why */}
          {leftOut.length > 0 && (
            <View style={[s.card, { borderColor: '#FDE68A', backgroundColor: '#FFFBEB' }]}>
              <TouchableOpacity style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }} onPress={() => setLeftOpen(o => !o)} activeOpacity={0.8}>
                <View style={{ flex: 1 }}>
                  <Text style={[s.cardTitle, { color: '#92400E' }]}>Not in this month's payroll · {leftOut.length}</Text>
                  <Text style={[s.muted, { color: '#A16207' }]}>Resigned (paid in F&F), inactive or payroll off</Text>
                </View>
                <Text style={{ fontSize: 13, fontWeight: '600', color: '#1373E5' }}>{leftOpen ? 'Hide' : 'Show'}</Text>
              </TouchableOpacity>
              {leftOpen && leftOut.map(p => (
                <View key={p.employeeId} style={{ paddingTop: 10, marginTop: 10, borderTopWidth: 1, borderTopColor: '#FDE68A', gap: 3 }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                    <Text style={{ flex: 1, fontSize: 14, fontWeight: '600', color: '#0F172A' }} numberOfLines={1}>{p.name}{p.employeeCode ? ` · ${p.employeeCode}` : ''}</Text>
                    <Text style={{ fontSize: 11, fontWeight: '600', paddingHorizontal: 8, paddingVertical: 2, borderRadius: 999, overflow: 'hidden',
                      backgroundColor: p.reason === 'RESIGNED' ? '#FEF3C7' : p.reason === 'INACTIVE' ? '#FEE2E2' : '#F1F5F9',
                      color: p.reason === 'RESIGNED' ? '#B45309' : p.reason === 'INACTIVE' ? '#B91C1C' : '#475569' }}>
                      {p.reason === 'RESIGNED' ? 'Resigned' : p.reason === 'INACTIVE' ? 'Inactive' : 'Payroll off'}
                    </Text>
                  </View>
                  <Text style={{ fontSize: 12, color: '#475569' }}>{p.detail}</Text>
                </View>
              ))}
            </View>
          )}

          {/* Attendance check */}
          {!!preview && (
            <View style={[s.card, alarming && { borderColor: '#FECACA' }]}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <View style={[s.kIco, { backgroundColor: alarming ? '#FEE2E2' : '#EAF2FE', width: 30, height: 30 }]}><AlertTriangle size={15} color={alarming ? '#B91C1C' : '#1373E5'} /></View>
                <View style={{ flex: 1 }}>
                  <Text style={s.cardTitle}>Check attendance before generating</Text>
                  <Text style={s.muted}>{preview.employees} employees on payroll · preview</Text>
                </View>
              </View>
              <View style={s.pvRow}>
                <View style={s.pv}><Text style={s.kLabel}>Est. gross</Text><Text style={s.pvV} numberOfLines={1} adjustsFontSizeToFit>{inr(preview.totalGross)}</Text></View>
                <View style={s.pv}><Text style={s.kLabel}>Loss of pay</Text><Text numberOfLines={1} adjustsFontSizeToFit style={[s.pvV, { color: '#B45309' }]}>{inr(preview.totalLossOfPay)}</Text><Text style={s.kSub}>{Math.round((preview.lossOfPayShare || 0) * 100)}% of gross</Text></View>
                <View style={s.pv}><Text style={s.kLabel}>Est. net</Text><Text numberOfLines={1} adjustsFontSizeToFit style={[s.pvV, { color: '#15803D' }]}>{inr(preview.totalNet)}</Text></View>
              </View>
              {alarming && (
                <Text style={s.alarm}>
                  <Text style={{ fontWeight: '700' }}>{preview.severelyAffected} </Text>would lose over half their salary.
                  {preview.noAttendance > 0 ? <Text> <Text style={{ fontWeight: '700' }}>{preview.noAttendance}</Text> have no attendance at all.</Text> : null} When this hits many people, the record is usually incomplete rather than real absences.
                </Text>
              )}
              {alarming && isPrev && (
                <TouchableOpacity style={[s.ghost, { alignSelf: 'flex-start', flex: 0 }]} onPress={() => generate(true)} disabled={!!busy}>
                  <Text style={s.ghostText}>Generate without loss of pay</Text>
                </TouchableOpacity>
              )}
            </View>
          )}

          {/* Filters */}
          <View style={[s.search, { marginBottom: 8 }]}>
            <Search size={15} color="#94A3B8" />
            <TextInput style={s.searchIn} value={q} onChangeText={setQ} placeholder="Search name, code, team" placeholderTextColor="#94A3B8" />
            {!!q && <TouchableOpacity onPress={() => setQ('')}><X size={15} color="#94A3B8" /></TouchableOpacity>}
          </View>
          <View style={{ flexDirection: 'row', gap: 8, marginBottom: 8 }}>
            <Dd k="status" label={status ? ST[status][0] : 'All statuses'} />
            <Dd k="sort" label={sort === 'name' ? 'Name A–Z' : sort === 'net' ? 'Net pay ↓' : 'Loss of pay ↓'} />
          </View>
          {(open === 'status' || open === 'sort') && <OptList opts={opts} cur={cur} onPick={pick} />}
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
            <Text style={s.count}>Showing {shown.length} of {rows.length} · {counts.draft} draft · {counts.finalized} finalized · {counts.paid} paid</Text>
            {(status || lopOnly || q) ? <Text style={[s.clear, { marginRight: 12 }]} onPress={() => { setStatus(''); setLopOnly(false); setQ(''); }}>Clear</Text> : null}
            {rows.length > 0 && (selecting
              ? <Text style={s.clear} onPress={() => setSel(sel.length === shown.length ? [] : shown.map(r => r.id))}>{sel.length === shown.length ? 'None' : 'All'}</Text>
              : <Text style={s.clear} onPress={() => setSelecting(true)}>Select</Text>)}
          </View>

          {/* Rows */}
          {loading ? <ActivityIndicator style={{ marginTop: 24 }} color="#1373E5" /> : shown.length === 0 ? (
            <View style={s.empty}>
              <View style={s.emptyIco}><FileText size={22} color="#1373E5" /></View>
              <Text style={s.emptyTitle}>{rows.length ? 'Nothing matches' : `No payslips for ${MONTHS[month - 1]} ${year}`}</Text>
              <Text style={s.muted}>{rows.length ? 'Try another filter.' : isPrev ? 'Generate draft payslips to start.' : 'Pick another month.'}</Text>
            </View>
          ) : shown.map(p => {
            const [l, bg, fg] = ST[p.status] || ST.DRAFT;
            const e = p.employee || {};
            return (
              <TouchableOpacity key={p.id} style={[s.row, selecting && sel.includes(p.id) && { borderColor: '#1373E5', backgroundColor: '#F5F9FF' }]} onPress={() => selecting ? toggle(p.id) : openDetail(p)} onLongPress={() => { setSelecting(true); toggle(p.id); }} activeOpacity={0.75}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                  <Avatar person={e} size={42} />
                  <View style={{ flex: 1, gap: 2 }}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
                      <Text style={[s.name, { flexShrink: 1 }]} numberOfLines={1}>{fullName(e)}</Text>
                      {p.frozen && <Snowflake size={12} color="#0284C7" />}
                    </View>
                    <Text style={s.sub} numberOfLines={1}>{[e.employeeCode && `#${e.employeeCode}`, e.designation?.name].filter(Boolean).join(' · ') || ' '}</Text>
                  </View>
                  {selecting
                    ? (sel.includes(p.id) ? <CheckSquare size={22} color="#1373E5" /> : <Square size={22} color="#CBD5E1" />)
                    : <TouchableOpacity hitSlop={12} style={s.dots} onPress={() => setMenuFor(p)}><MoreVertical size={17} color="#64748B" /></TouchableOpacity>}
                </View>
                <View style={s.rowFoot}>
                  <View style={{ flex: 1, flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                    <Text style={[s.pill, { backgroundColor: bg, color: fg }]}>{l}</Text>
                    <Text style={s.chip}>{p.presentDays}/{p.workingDays} days</Text>
                    {Number(p.lossOfPay) > 0 && <Text style={[s.chip, { backgroundColor: '#FEF3C7', color: '#B45309' }]}>LOP {inr(p.lossOfPay)}</Text>}
                  </View>
                  <View style={{ alignItems: 'flex-end' }}>
                    <Text style={s.netL}>Net pay</Text>
                    <Text style={s.net}>{inr(p.netPay)}</Text>
                  </View>
                </View>
              </TouchableOpacity>
            );
          })}
        </View>
      </ScrollView>

      {selecting && (
        <View style={s.bulkBar}>
          <TouchableOpacity onPress={stopSelect} hitSlop={8}><X size={18} color="#FFF" /></TouchableOpacity>
          <Text style={s.bulkText}>{sel.length} selected{selRows.some(r => r.frozen) ? ` · ${selRows.filter(r => r.frozen).length} frozen` : ''}</Text>
          <TouchableOpacity style={[s.bulkBtn, !sel.length && { opacity: 0.5 }]} disabled={!sel.length || busy === 'bulk'} onPress={() => setBulkOpen(true)}>
            {busy === 'bulk' ? <ActivityIndicator color="#1373E5" /> : <Text style={s.bulkBtnText}>Actions</Text>}
          </TouchableOpacity>
        </View>
      )}

      <ActionSheet visible={bulkOpen} title={`${sel.length} selected`} onClose={() => setBulkOpen(false)} items={[
        [Check, 'Finalize', bulkFinalize],
        [Wallet, 'Mark paid (today)', bulkPaid],
        [RefreshCw, 'Regenerate drafts', bulkRegenerate],
        [Snowflake, 'Freeze', () => { setBulkOpen(false); setFreezeOpen(true); }],
        [Sun, 'Unfreeze', bulkUnfreeze],
        [Download, 'Download PDFs', bulkDownload],
        [FileSpreadsheet, 'Export selected (CSV)', bulkExport],
      ]} />
      <ActionSheet visible={filesOpen} title={`${MONTHS[month - 1]} ${year}`} onClose={() => setFilesOpen(false)} items={[
        [FileSpreadsheet, 'Export Excel (salary register)', exportExcel],
        [Landmark, rows.length ? 'Salary bank file (Excel)' : 'Salary bank file · generate payslips first', bankFile, !rows.length],
        [Archive, frozenCount ? 'All payslips (zip)' : 'All payslips (zip) · freeze payslips first', bundle, !frozenCount],
        [Mail, counts.paid ? 'Send email payslips' : 'Send email payslips · after marking paid', emailAll, !counts.paid],
      ]} />
      {freezeOpen && <FreezeSheet count={sel.length} busy={busy === 'bulk'} onClose={() => setFreezeOpen(false)} onConfirm={doFreeze} />}

      {/* Row menu */}
      <Modal visible={!!menuFor} transparent animationType="fade" onRequestClose={() => setMenuFor(null)}>
        <TouchableOpacity style={s.overlay} activeOpacity={1} onPress={() => setMenuFor(null)}>
          <View style={s.sheet}>
            <View style={s.grab} />
            <Text style={[s.cardTitle, { paddingHorizontal: 16, marginBottom: 6 }]}>{fullName(menuFor?.employee)}</Text>
            {!!menuFor && ([
              [FileText, 'View payslip', () => openDetail(menuFor), true],
              [Pencil, 'Edit payslip items', () => openEdit(menuFor), true],
              [Check, 'Finalize payslip', () => finalizeOne(menuFor), menuFor.status === 'DRAFT'],
              [Wallet, 'Mark as paid', () => { const p = menuFor; setMenuFor(null); markPaidNow(p); }, menuFor.status === 'FINALIZED'],
              [Send, 'Send email to employee', () => emailOne(menuFor), menuFor.status !== 'DRAFT'],
              [Download, 'Download PDF', () => pdfOne(menuFor), true],
            ] as const).filter(x => x[3]).map(([Icon, label, fn]) => (
              <TouchableOpacity key={label} style={s.menuItem} onPress={fn}>
                <Icon size={17} color="#334155" /><Text style={s.menuText}>{label}</Text>
              </TouchableOpacity>
            ))}
          </View>
        </TouchableOpacity>
      </Modal>

      {detail && <PayslipDetail payslip={detail} onClose={() => setDetail(null)} />}
      {edit && <EditSheet payslip={edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); load(); }} />}
      {reviewOpen && <ReviewSheet month={month} year={year} status={review.status} hasDrafts={counts.draft > 0} isSuper={isSuper}
        onClose={() => setReviewOpen(false)} onChanged={() => { review.reload(); }} onQueries={() => { setReviewOpen(false); setQueriesOpen(true); }} />}
      {queriesOpen && <QueriesSheet month={month} year={year} isSuper={isSuper} onClose={() => setQueriesOpen(false)} onChanged={review.reload} />}
      {indiv && <IndivSheet month={month} year={year} people={preview?.rows || []} onClose={() => setIndiv(false)} onDone={() => { setIndiv(false); load(); }} />}
    </AppScreen>
  );
}

function OptList({ opts, cur, onPick, grid }: { opts: [string, string][]; cur: string; onPick: (v: string) => void; grid?: boolean }) {
  return (
    <View style={[s.list, grid && { flexDirection: 'row', flexWrap: 'wrap', padding: 6 }]}>
      {opts.map(([v, l]) => {
        const on = cur === v;
        return (
          <TouchableOpacity key={v || 'all'} style={grid ? [s.gridItem, on && { backgroundColor: '#EAF2FE' }] : s.item} onPress={() => onPick(v)}>
            <Text style={[s.itemText, on && { color: '#1373E5', fontWeight: '700' }]} numberOfLines={1}>{grid ? l.slice(0, 3) : l}</Text>
            {!grid && on && <Check size={14} color="#1373E5" />}
          </TouchableOpacity>
        );
      })}
    </View>
  );
}

function ActionSheet({ visible, title, items, onClose }: { visible: boolean; title: string; items: [any, string, () => void, boolean?][]; onClose: () => void }) {
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <TouchableOpacity style={s.overlay} activeOpacity={1} onPress={onClose}>
        <View style={s.sheet}>
          <View style={s.grab} />
          <Text style={[s.cardTitle, { paddingHorizontal: 18, marginBottom: 4 }]}>{title}</Text>
          {items.map(([Icon, label, fn, disabled]) => (
            <TouchableOpacity key={label} style={[s.menuItem, disabled && { opacity: 0.45 }]} disabled={!!disabled} onPress={fn}>
              <Icon size={17} color="#334155" /><Text style={s.menuText}>{label}</Text>
            </TouchableOpacity>
          ))}
        </View>
      </TouchableOpacity>
    </Modal>
  );
}

/** Freeze: regenerate and editing skip a frozen payslip; a note says why. */
function FreezeSheet({ count, busy, onClose, onConfirm }: { count: number; busy: boolean; onClose: () => void; onConfirm: (note: string) => void }) {
  const [note, setNote] = useState('');
  return (
    <Modal visible transparent animationType="slide" onRequestClose={() => { if (!busy) onClose(); }}>
      <View style={s.overlay}>
        <View style={s.sheet}>
          <View style={s.grab} />
          <View style={s.sheetHead}>
            <View style={{ flex: 1 }}>
              <Text style={s.sheetTitle}>Freeze {count} payslip{count === 1 ? '' : 's'}</Text>
              <Text style={s.muted}>Regenerate and editing will skip them until unfrozen.</Text>
            </View>
            <TouchableOpacity style={s.close} onPress={onClose} disabled={busy}><X size={18} color="#334155" /></TouchableOpacity>
          </View>
          <View style={{ paddingHorizontal: 16 }}>
            <TextInput style={[s.input, { height: 70, textAlignVertical: 'top', paddingTop: 8 }]} multiline value={note} onChangeText={setNote} placeholder="Reason (optional)" placeholderTextColor="#94A3B8" />
          </View>
          <View style={s.foot}>
            <TouchableOpacity style={s.ghost} onPress={onClose} disabled={busy}><Text style={s.ghostText}>Cancel</Text></TouchableOpacity>
            <TouchableOpacity style={[s.primary, { flex: 1 }, busy && { opacity: 0.6 }]} disabled={busy} onPress={() => onConfirm(note.trim())}>
              {busy ? <ActivityIndicator color="#FFF" /> : <><Snowflake size={15} color="#FFF" /><Text style={s.primaryText}>Freeze</Text></>}
            </TouchableOpacity>
          </View>
        </View>
      </View>
    </Modal>
  );
}

/** Edit Payslip Items: rewrite the lines; the server works out the totals. */
function EditSheet({ payslip, onClose, onSaved }: { payslip: any; onClose: () => void; onSaved: () => void }) {
  const [items, setItems] = useState<{ componentName: string; type: string; amount: string }[]>(
    (payslip.items || []).map((i: any) => ({ componentName: i.componentName, type: i.type, amount: String(i.amount ?? '') })));
  const [days, setDays] = useState(String(payslip.workingDays ?? ''));
  const [busy, setBusy] = useState(false);
  const set = (i: number, k: string, v: string) => setItems(a => a.map((r, j) => (j === i ? { ...r, [k]: v } : r)));
  const sum = (t: string) => items.filter(r => r.type === t).reduce((x, r) => x + (Number(r.amount) || 0), 0);
  const save = async () => {
    const clean = items.filter(r => r.componentName.trim() && Number(r.amount) > 0).map(r => ({ componentName: r.componentName.trim(), type: r.type, amount: Number(r.amount) }));
    if (!clean.length) { Alert.alert('A payslip needs at least one line'); return; }
    if (payslip.status === 'PAID' && !await confirmAsync('Already paid', `This payslip is marked PAID. ${payslip.employee?.firstName ?? 'The employee'} may already have it.\n\nSave changes anyway?`, 'Save')) return;
    if (payslip.status !== 'PAID' && !await confirmAsync('Save payslip?', `Save ${clean.length} lines for ${fullName(payslip.employee)}?`, 'Save')) return;
    setBusy(true);
    try {
      await apiClient.put(`/payroll/payslips/${payslip.id}/items`, { items: clean, workingDays: Number(days) || undefined, presentDays: Number(days) || undefined });
      onSaved();
    } catch (e) { Alert.alert('Could not save', err(e, 'Please try again.')); }
    finally { setBusy(false); }
  };
  const TYPES: [string, string][] = [['EARNING', 'Earning'], ['DEDUCTION', 'Deduction'], ['EXPENSE', 'Expense']];
  return (
    <Modal visible transparent animationType="slide" onRequestClose={() => { if (!busy) onClose(); }}>
      <View style={s.overlay}>
        <View style={[s.sheet, { maxHeight: '92%' }]}>
          <View style={s.grab} />
          <View style={s.sheetHead}>
            <View style={{ flex: 1 }}>
              <Text style={s.sheetTitle}>Edit payslip</Text>
              <Text style={s.muted}>{fullName(payslip.employee)} · {MONTHS[payslip.month - 1]} {payslip.year}</Text>
            </View>
            <TouchableOpacity style={s.close} onPress={onClose} disabled={busy}><X size={18} color="#334155" /></TouchableOpacity>
          </View>
          <ScrollView contentContainerStyle={{ paddingHorizontal: 16, gap: 8, paddingBottom: 10 }} keyboardShouldPersistTaps="handled">
            {items.map((r, i) => (
              <View key={i} style={s.editRow}>
                <TextInput style={[s.input, { flex: 1 }]} value={r.componentName} onChangeText={v => set(i, 'componentName', v)} placeholder="Component" placeholderTextColor="#94A3B8" />
                <TextInput style={[s.input, { width: 92, textAlign: 'right' }]} value={r.amount} onChangeText={v => set(i, 'amount', v.replace(/[^0-9.]/g, ''))} keyboardType="decimal-pad" placeholder="0" placeholderTextColor="#94A3B8" />
                <TouchableOpacity onPress={() => setItems(a => a.filter((_, j) => j !== i))} hitSlop={6}><Trash2 size={16} color="#DC2626" /></TouchableOpacity>
                <View style={{ flexDirection: 'row', gap: 4, width: '100%' }}>
                  {TYPES.map(([k, l]) => (
                    <TouchableOpacity key={k} onPress={() => set(i, 'type', k)} style={[s.typeChip, r.type === k && s.typeOn]}>
                      <Text style={[s.typeText, r.type === k && { color: '#1373E5' }]}>{l}</Text>
                    </TouchableOpacity>
                  ))}
                </View>
              </View>
            ))}
            <TouchableOpacity style={[s.ghost, { flex: 0 }]} onPress={() => setItems(a => [...a, { componentName: '', type: 'EARNING', amount: '' }])}>
              <Plus size={14} color="#334155" /><Text style={s.ghostText}>Add line</Text>
            </TouchableOpacity>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <Text style={[s.kLabel, { flex: 1 }]}>Working days (blank keeps current)</Text>
              <TextInput style={[s.input, { width: 70, textAlign: 'right' }]} value={days} onChangeText={v => setDays(v.replace(/[^0-9.]/g, ''))} keyboardType="decimal-pad" />
            </View>
            <View style={s.card}>
              <View style={s.line}><Text style={s.lineName}>Earnings</Text><Text style={[s.lineAmt, { color: '#15803D' }]}>{inr(sum('EARNING'))}</Text></View>
              <View style={s.line}><Text style={s.lineName}>Deductions</Text><Text style={[s.lineAmt, { color: '#BE123C' }]}>{inr(sum('DEDUCTION'))}</Text></View>
              {sum('EXPENSE') > 0 && <View style={s.line}><Text style={s.lineName}>Expenses</Text><Text style={s.lineAmt}>{inr(sum('EXPENSE'))}</Text></View>}
              <View style={[s.line, s.lineTotal]}><Text style={[s.lineName, { fontWeight: '700' }]}>Net (approx.)</Text><Text style={s.lineAmt}>{inr(sum('EARNING') - sum('DEDUCTION') + sum('EXPENSE'))}</Text></View>
            </View>
          </ScrollView>
          <View style={s.foot}>
            <TouchableOpacity style={[s.ghost]} onPress={onClose} disabled={busy}><Text style={s.ghostText}>Cancel</Text></TouchableOpacity>
            <TouchableOpacity style={[s.primary, { flex: 1 }, busy && { opacity: 0.6 }]} onPress={save} disabled={busy}>
              {busy ? <ActivityIndicator color="#FFF" /> : <Text style={s.primaryText}>Save</Text>}
            </TouchableOpacity>
          </View>
        </View>
      </View>
    </Modal>
  );
}

/** Generate for selected people, with or without attendance (a reason is needed without). */
function IndivSheet({ month, year, people, onClose, onDone }: { month: number; year: number; people: any[]; onClose: () => void; onDone: () => void }) {
  const [sel, setSel] = useState<number[]>([]);
  const [q, setQ] = useState('');
  const [noAtt, setNoAtt] = useState(false);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const list = people.filter(p => !q || String(p.name).toLowerCase().includes(q.toLowerCase())).sort((a, b) => String(a.name).localeCompare(String(b.name)));
  const go = async () => {
    if (!sel.length) { Alert.alert('Pick at least one person'); return; }
    if (noAtt && !note.trim()) { Alert.alert('Give a reason for generating without attendance'); return; }
    const label = `${sel.length} ${sel.length === 1 ? 'person' : 'people'}`;
    if (!await confirmAsync('Generate?', `Generate draft salary for ${label} ${noAtt ? 'WITHOUT attendance (full month, no loss of pay)' : 'using attendance'}?\n\nTheir current drafts for this month are replaced.`, 'Generate')) return;
    setBusy(true);
    try {
      const r = await apiClient.post('/payroll/payslips/generate', { month, year, skipLossOfPay: noAtt, employeeIds: sel, note: noAtt ? note.trim() : undefined });
      const made = (r.data || []).filter((p: any) => sel.includes(p.employeeId) && p.generatedIndividually).length;
      Alert.alert('Done', `Draft salary generated for ${made} of ${label}.`);
      onDone();
    } catch (e) { Alert.alert('Could not generate', err(e, 'Please try again.')); }
    finally { setBusy(false); }
  };
  return (
    <Modal visible transparent animationType="slide" onRequestClose={() => { if (!busy) onClose(); }}>
      <View style={s.overlay}>
        <View style={[s.sheet, { maxHeight: '92%' }]}>
          <View style={s.grab} />
          <View style={s.sheetHead}>
            <View style={{ flex: 1 }}>
              <Text style={s.sheetTitle}>Generate for selected people</Text>
              <Text style={s.muted}>{MONTHS[month - 1]} {year} · {sel.length} picked</Text>
            </View>
            <TouchableOpacity style={s.close} onPress={onClose} disabled={busy}><X size={18} color="#334155" /></TouchableOpacity>
          </View>
          <View style={{ paddingHorizontal: 16, gap: 8 }}>
            <View style={s.search}><Search size={15} color="#94A3B8" /><TextInput style={s.searchIn} value={q} onChangeText={setQ} placeholder="Search" placeholderTextColor="#94A3B8" /></View>
          </View>
          <ScrollView style={{ maxHeight: 300 }} contentContainerStyle={{ paddingHorizontal: 16, paddingVertical: 6 }} keyboardShouldPersistTaps="handled">
            {list.length === 0 && <Text style={s.muted}>No one on payroll for this month.</Text>}
            {list.map(p => {
              const on = sel.includes(p.employeeId);
              return (
                <TouchableOpacity key={p.employeeId} style={s.pickRow} onPress={() => setSel(a => on ? a.filter(x => x !== p.employeeId) : [...a, p.employeeId])}>
                  <View style={[s.box, on && s.boxOn]}>{on && <Check size={12} color="#FFF" />}</View>
                  <Text style={[s.lineName, { flex: 1 }]} numberOfLines={1}>{p.name}</Text>
                  {p.noAttendance && <Text style={[s.chip, { backgroundColor: '#FEE2E2', color: '#B91C1C' }]}>No attendance</Text>}
                </TouchableOpacity>
              );
            })}
          </ScrollView>
          <View style={{ paddingHorizontal: 16, gap: 8 }}>
            <TouchableOpacity style={s.pickRow} onPress={() => setNoAtt(x => !x)}>
              <View style={[s.box, noAtt && s.boxOn]}>{noAtt && <Check size={12} color="#FFF" />}</View>
              <Text style={[s.lineName, { flex: 1 }]}>Without attendance (full month, no loss of pay)</Text>
            </TouchableOpacity>
            {noAtt && <TextInput style={s.input} value={note} onChangeText={setNote} placeholder="Reason (required)" placeholderTextColor="#94A3B8" />}
          </View>
          <View style={s.foot}>
            <TouchableOpacity style={s.ghost} onPress={onClose} disabled={busy}><Text style={s.ghostText}>Cancel</Text></TouchableOpacity>
            <TouchableOpacity style={[s.primary, { flex: 1 }, busy && { opacity: 0.6 }]} onPress={go} disabled={busy}>
              {busy ? <ActivityIndicator color="#FFF" /> : <Text style={s.primaryText}>Generate</Text>}
            </TouchableOpacity>
          </View>
        </View>
      </View>
    </Modal>
  );
}

const s = StyleSheet.create({
  dd: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', backgroundColor: '#FFF', borderRadius: 12, borderWidth: 1, borderColor: '#E2E8F0', paddingHorizontal: 12, height: 40 },
  ddText: { flex: 1, fontSize: 13.5, color: '#0F172A', fontWeight: '600' },
  list: { backgroundColor: '#FFF', borderRadius: 12, borderWidth: 1, borderColor: '#E8EDF4', paddingVertical: 4, marginBottom: 8 },
  item: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 14, paddingVertical: 9 },
  gridItem: { width: '25%', alignItems: 'center', paddingVertical: 9, borderRadius: 8 },
  itemText: { fontSize: 13, color: '#334155' },
  actions: { backgroundColor: '#FFF', borderRadius: 16, borderWidth: 1, borderColor: '#E8EDF4', padding: 12, gap: 8, marginBottom: 12 },
  primary: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, height: 44, borderRadius: 12, backgroundColor: '#1373E5', paddingHorizontal: 14 },
  primaryText: { color: '#FFF', fontSize: 14, fontWeight: '600' },
  ghost: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, height: 40, borderRadius: 12, backgroundColor: '#FFF', borderWidth: 1, borderColor: '#E2E8F0', paddingHorizontal: 10 },
  ghostText: { fontSize: 13, fontWeight: '600', color: '#334155' },
  hint: { fontSize: 11.5, color: '#94A3B8', textAlign: 'center' },
  kGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 12 },
  kTile: { width: '48.4%', backgroundColor: '#FFF', borderRadius: 14, borderWidth: 1, borderColor: '#E8EDF4', paddingHorizontal: 12, paddingVertical: 10 },
  kIco: { width: 24, height: 24, borderRadius: 8, alignItems: 'center', justifyContent: 'center' },
  kLabel: { fontSize: 11.5, color: '#64748B', fontWeight: '600' },
  kValue: { fontSize: 18, fontWeight: '800', color: '#0F172A' },
  kSub: { fontSize: 10.5, color: '#94A3B8' },
  card: { backgroundColor: '#FFF', borderRadius: 16, borderWidth: 1, borderColor: '#E8EDF4', padding: 14, gap: 10, marginBottom: 12 },
  cardTitle: { fontSize: 14, fontWeight: '700', color: '#0F172A' },
  muted: { fontSize: 12, color: '#64748B' },
  pvRow: { flexDirection: 'row', gap: 8 },
  pv: { flex: 1, backgroundColor: '#F8FAFC', borderRadius: 10, padding: 8, gap: 2 },
  pvV: { fontSize: 13.5, fontWeight: '800', color: '#0F172A' },
  alarm: { fontSize: 12, color: '#991B1B', backgroundColor: '#FEF2F2', borderRadius: 10, padding: 10, lineHeight: 17 },
  line: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  lineTotal: { borderTopWidth: 1, borderTopColor: '#EEF2F7', paddingTop: 8 },
  lineName: { fontSize: 13, color: '#334155' },
  lineAmt: { fontSize: 13, fontWeight: '700', color: '#0F172A' },
  search: { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: '#FFF', borderRadius: 12, borderWidth: 1, borderColor: '#E2E8F0', paddingHorizontal: 12, height: 40 },
  searchIn: { flex: 1, fontSize: 13, color: '#0F172A', padding: 0 },
  count: { flex: 1, fontSize: 11.5, color: '#64748B' },
  clear: { fontSize: 12, fontWeight: '600', color: '#1373E5' },
  row: { backgroundColor: '#FFF', borderRadius: 16, borderWidth: 1, borderColor: '#E8EDF4', padding: 12, marginBottom: 10, gap: 10 },
  rowFoot: { flexDirection: 'row', alignItems: 'flex-end', gap: 8, borderTopWidth: 1, borderTopColor: '#F1F5F9', paddingTop: 10 },
  dots: { width: 30, height: 30, borderRadius: 15, backgroundColor: '#F8FAFC', alignItems: 'center', justifyContent: 'center' },
  netL: { fontSize: 10.5, color: '#94A3B8', fontWeight: '600' },
  filesBtn: { flexDirection: 'row', alignItems: 'center', gap: 8, borderRadius: 12, borderWidth: 1, borderColor: '#E2E8F0', paddingHorizontal: 12, paddingVertical: 11 },
  filesText: { fontSize: 13, fontWeight: '700', color: '#0F172A' },
  filesSub: { flex: 1, fontSize: 11, color: '#94A3B8', textAlign: 'right' },
  bulkBar: { position: 'absolute', left: 16, right: 16, bottom: 96, flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: '#0F172A', borderRadius: 16, paddingHorizontal: 16, paddingVertical: 10, elevation: 10 },
  bulkText: { flex: 1, color: '#FFF', fontSize: 13.5, fontWeight: '600' },
  bulkBtn: { backgroundColor: '#FFF', borderRadius: 10, paddingHorizontal: 14, height: 36, alignItems: 'center', justifyContent: 'center' },
  bulkBtnText: { color: '#1373E5', fontSize: 13, fontWeight: '700' },
  tileBtn: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8, borderRadius: 12, borderWidth: 1, paddingHorizontal: 8, paddingVertical: 10 },
  tileIco: { width: 28, height: 28, borderRadius: 9, alignItems: 'center', justifyContent: 'center' },
  tileText: { fontSize: 13, fontWeight: '700', color: '#0F172A' },
  tileSub: { fontSize: 11, color: '#64748B' },
  name: { fontSize: 13.5, fontWeight: '700', color: '#0F172A' },
  sub: { fontSize: 12, color: '#64748B' },
  chip: { fontSize: 10.5, fontWeight: '600', color: '#475569', backgroundColor: '#F1F5F9', paddingHorizontal: 6, paddingVertical: 2, borderRadius: 6, overflow: 'hidden' },
  pill: { fontSize: 10.5, fontWeight: '700', paddingHorizontal: 7, paddingVertical: 2, borderRadius: 999, overflow: 'hidden' },
  net: { fontSize: 15, fontWeight: '800', color: '#0F172A' },
  empty: { backgroundColor: '#FFF', borderRadius: 16, borderWidth: 1, borderColor: '#E8EDF4', alignItems: 'center', paddingVertical: 26, paddingHorizontal: 20, gap: 6 },
  emptyIco: { width: 48, height: 48, borderRadius: 24, backgroundColor: '#EAF2FE', alignItems: 'center', justifyContent: 'center', marginBottom: 4 },
  emptyTitle: { fontSize: 15, fontWeight: '700', color: '#0F172A', textAlign: 'center' },
  overlay: { flex: 1, backgroundColor: 'rgba(15,23,42,0.4)', justifyContent: 'flex-end' },
  sheet: { backgroundColor: '#F8FAFC', borderTopLeftRadius: 22, borderTopRightRadius: 22, paddingBottom: 24 },
  grab: { alignSelf: 'center', width: 40, height: 4, borderRadius: 2, backgroundColor: '#E2E8F0', marginVertical: 8 },
  sheetHead: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 16, paddingBottom: 10 },
  sheetTitle: { fontSize: 16, fontWeight: '700', color: '#0F172A' },
  close: { width: 34, height: 34, borderRadius: 17, backgroundColor: '#EEF2F7', alignItems: 'center', justifyContent: 'center' },
  menuItem: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 18, paddingVertical: 13 },
  menuText: { fontSize: 14, color: '#0F172A', fontWeight: '500' },
  editRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6, backgroundColor: '#FFF', borderRadius: 12, borderWidth: 1, borderColor: '#E8EDF4', padding: 8 },
  input: { borderWidth: 1, borderColor: '#E2E8F0', borderRadius: 10, paddingHorizontal: 10, height: 38, fontSize: 13, color: '#0F172A', backgroundColor: '#FFF' },
  typeChip: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: 8, borderWidth: 1, borderColor: '#E2E8F0' },
  typeOn: { borderColor: '#93C5FD', backgroundColor: '#EAF2FE' },
  typeText: { fontSize: 11.5, fontWeight: '600', color: '#64748B' },
  foot: { flexDirection: 'row', gap: 8, paddingHorizontal: 16, paddingTop: 12 },
  pickRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 9 },
  box: { width: 20, height: 20, borderRadius: 6, borderWidth: 1.5, borderColor: '#CBD5E1', alignItems: 'center', justifyContent: 'center' },
  boxOn: { backgroundColor: '#1373E5', borderColor: '#1373E5' },
});
