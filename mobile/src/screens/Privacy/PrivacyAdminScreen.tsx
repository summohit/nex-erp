import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { View, Text, StyleSheet, FlatList, TouchableOpacity, TextInput, ActivityIndicator, Alert, Modal, ScrollView, RefreshControl, Image } from 'react-native';
import { useRoute } from '@react-navigation/native';
import { Search, X, ShieldCheck, ShieldAlert, Trash2, Plus, Check } from 'lucide-react-native';
import AppScreen from '../../components/AppScreen';
import BlueHeader, { HEADER_OVERLAP } from '../../components/BlueHeader';
import { apiClient } from '../../api/apiClient';
import { useAuthStore } from '../../store/authStore';

/**
 * 12 Dec 2026: Privacy (DPDP) for HR and the Super Admin, three tabs that match
 * the website's pages:
 *  - Consents (/settings/privacy-consents): who accepted, declined or has not
 *    answered the current privacy notice. HR + Super Admin.
 *  - Erasure (/settings/data-retention): former employees past the keep period;
 *    approve erasure by typing the employee ID, as on the web. HR + Super Admin.
 *  - Breaches (/settings/data-breaches): Super Admin sees and updates reports
 *    (status + checklist). Anyone with this screen can report one.
 * The server checks every call; this screen only hides what a role can't use.
 */
type Tab = 'consents' | 'erasure' | 'breaches';
const errMsg = (e: any) => { const m = e?.response?.data?.message; return Array.isArray(m) ? m.join(', ') : m || 'Please try again.'; };
const day = (v?: string | null) => (v ? new Date(v).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '—');
const label = (v?: string | null) => { const t = String(v || '').replace(/_/g, ' ').toLowerCase(); return t ? t[0].toUpperCase() + t.slice(1) : '—'; };
const TONE: Record<string, { bg: string; fg: string }> = {
  ACCEPTED: { bg: '#DCFCE7', fg: '#15803D' }, DECLINED: { bg: '#FEE2E2', fg: '#B91C1C' }, PENDING: { bg: '#FEF3C7', fg: '#B45309' },
  DUE: { bg: '#FEE2E2', fg: '#B91C1C' }, SOON: { bg: '#FEF3C7', fg: '#B45309' }, KEEP: { bg: '#F1F5F9', fg: '#475569' }, ERASED: { bg: '#E2E8F0', fg: '#475569' },
  OPEN: { bg: '#FEE2E2', fg: '#B91C1C' }, INVESTIGATING: { bg: '#FEF3C7', fg: '#B45309' }, NOTIFIED: { bg: '#DBEAFE', fg: '#1D4ED8' }, CLOSED: { bg: '#DCFCE7', fg: '#15803D' },
};
const Pill = ({ v, text }: { v: string; text?: string }) => {
  const t = TONE[v] || TONE.KEEP;
  return <View style={[s.pill, { backgroundColor: t.bg }]}><Text style={[s.pillText, { color: t.fg }]}>{text || label(v)}</Text></View>;
};
const Face = ({ name, url }: { name: string; url?: string | null }) => url
  ? <Image source={{ uri: url }} style={s.face} />
  : <View style={[s.face, s.faceEmpty]}><Text style={s.faceText}>{name.replace(/[^A-Za-z ]/g, '').split(' ').filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase() || '?'}</Text></View>;

const CHECKS: [string, string][] = [
  ['contained', 'Breach contained'], ['assessed', 'Impact assessed'], ['boardInformed', 'Data Protection Board told'],
  ['peopleInformed', 'Affected people told'], ['lessons', 'Lessons recorded'],
];
const BREACH_STATUS = ['OPEN', 'INVESTIGATING', 'NOTIFIED', 'CLOSED'];

export default function PrivacyAdminScreen() {
  const insets = useSafeAreaInsets();
  const route = useRoute<any>();
  const role = String(useAuthStore((st) => st.user)?.role || '').toUpperCase();
  const isSuper = role === 'SUPERADMIN';
  const tabs: { id: Tab; label: string }[] = [
    { id: 'consents', label: 'Consents' }, { id: 'erasure', label: 'Erasure' },
    ...(isSuper ? [{ id: 'breaches' as Tab, label: 'Breaches' }] : []),
  ];
  const [tab, setTab] = useState<Tab>((route.params?.initialTab as Tab) || 'consents');
  useEffect(() => { if (route.params?.initialTab) setTab(route.params.initialTab); }, [route.params?.initialTab]);

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [consent, setConsent] = useState<any>(null);
  const [retention, setRetention] = useState<any[]>([]);
  const [breaches, setBreaches] = useState<any[]>([]);
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState('');
  const [erase, setErase] = useState<any | null>(null);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [openBreach, setOpenBreach] = useState<any | null>(null);
  const [reporting, setReporting] = useState(false);
  const [form, setForm] = useState({ title: '', description: '', dataAffected: '', peopleAffected: '' });

  const load = useCallback(async () => {
    setError('');
    try {
      if (tab === 'consents') setConsent((await apiClient.get('/privacy/report')).data);
      if (tab === 'erasure') setRetention((await apiClient.get('/privacy/retention')).data || []);
      if (tab === 'breaches') setBreaches((await apiClient.get('/privacy/breach')).data || []);
    } catch (e: any) { setError(errMsg(e)); }
    finally { setLoading(false); setRefreshing(false); }
  }, [tab]);
  useEffect(() => { setLoading(true); setFilter(''); setQ(''); load(); }, [load]);

  const people: any[] = consent?.people || [];
  const rows: any[] = useMemo(() => {
    const t = q.trim().toLowerCase();
    const base = tab === 'consents' ? people : tab === 'erasure' ? retention : breaches;
    return base.filter((r) => (!filter || r.status === filter) && (!t || `${r.name || r.title || ''} ${r.code || ''}`.toLowerCase().includes(t)));
  }, [tab, people, retention, breaches, q, filter]);
  const filters = tab === 'consents' ? ['ACCEPTED', 'DECLINED', 'PENDING'] : tab === 'erasure' ? ['DUE', 'SOON', 'KEEP', 'ERASED'] : BREACH_STATUS;
  const base = tab === 'consents' ? people : tab === 'erasure' ? retention : breaches;
  const count = (v: string) => base.filter((r) => r.status === v).length;

  const doErase = async () => {
    if (!erase) return;
    setBusy(true);
    try { await apiClient.post(`/privacy/retention/${erase.employeeId}/erase`, { confirm: code }); setErase(null); setCode(''); load(); Alert.alert('Erased', `${erase.name}'s personal data was erased.`); }
    catch (e) { Alert.alert('Could not erase', errMsg(e)); } finally { setBusy(false); }
  };
  const saveBreach = async (r: any, body: any) => {
    try { const { data } = await apiClient.post(`/privacy/breach/${r.id}`, body); setBreaches((bs) => bs.map((b) => (b.id === r.id ? { ...b, ...data } : b))); setOpenBreach((c: any) => (c && c.id === r.id ? { ...c, ...data } : c)); }
    catch (e) { Alert.alert('Could not update', errMsg(e)); }
  };
  const submitReport = async () => {
    setBusy(true);
    try { await apiClient.post('/privacy/breach', form); setReporting(false); setForm({ title: '', description: '', dataAffected: '', peopleAffected: '' }); if (tab === 'breaches') load(); Alert.alert('Reported', 'The Super Admin has been told by email and notification.'); }
    catch (e) { Alert.alert('Could not report', errMsg(e)); } finally { setBusy(false); }
  };

  const subtitle = tab === 'consents' && consent ? `Notice v${consent.version} · ${count('ACCEPTED')} accepted · ${count('DECLINED')} declined`
    : tab === 'erasure' ? `${count('DUE')} due for erasure` : tab === 'breaches' ? `${count('OPEN') + count('INVESTIGATING')} open` : 'Privacy (DPDP)';

  const header = (
    <>
      <BlueHeader back title="Privacy" subtitle={subtitle} bleed={16} />
      <View style={[s.card, { marginTop: -HEADER_OVERLAP }]}>
        <View style={s.tabs}>
          {tabs.map((t) => (
            <TouchableOpacity key={t.id} style={[s.tab, tab === t.id && s.tabOn]} onPress={() => setTab(t.id)}>
              <Text style={[s.tabText, tab === t.id && s.tabTextOn]}>{t.label}</Text>
            </TouchableOpacity>
          ))}
        </View>
        {tab !== 'breaches' && (
          <View style={s.search}>
            <Search size={16} color="#94A3B8" />
            <TextInput style={s.searchInput} value={q} onChangeText={setQ} placeholder="Search name or employee ID" placeholderTextColor="#94A3B8" />
            {!!q && <TouchableOpacity onPress={() => setQ('')}><X size={16} color="#94A3B8" /></TouchableOpacity>}
          </View>
        )}
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
          {['', ...filters].map((v) => (
            <TouchableOpacity key={v || 'all'} style={[s.chip, filter === v && s.chipOn]} onPress={() => setFilter(v)}>
              <Text style={[s.chipText, filter === v && s.chipTextOn]}>{v ? label(v) : 'All'} {v ? count(v) : base.length}</Text>
            </TouchableOpacity>
          ))}
        </ScrollView>
        <TouchableOpacity style={s.reportBtn} onPress={() => setReporting(true)}>
          <Plus size={14} color="#B91C1C" /><Text style={s.reportText}>Report a suspected data breach</Text>
        </TouchableOpacity>
      </View>
      {loading && <ActivityIndicator style={{ marginTop: 24 }} color="#1373E5" />}
      {!!error && <Text style={[s.empty, { color: '#B91C1C' }]}>{error}</Text>}
    </>
  );

  const renderItem = ({ item: r }: { item: any }) => {
    if (tab === 'consents') return (
      <View style={s.item}>
        <View style={s.row}>
          <Face name={r.name} url={r.avatarUrl} />
          <View style={{ flex: 1 }}>
            <Text style={s.name} numberOfLines={1}>{r.name}</Text>
            <Text style={s.sub} numberOfLines={1}>{[r.code, r.designation, r.department].filter(Boolean).join(' · ')}</Text>
          </View>
          <Pill v={r.status} text={r.status === 'PENDING' ? 'Not answered' : undefined} />
        </View>
        {!!r.at && <Text style={s.sub}>{label(r.status)} {day(r.at)}{r.language ? ` · ${r.language === 'hi' ? 'Hindi' : 'English'}` : ''}</Text>}
      </View>
    );
    if (tab === 'erasure') return (
      <View style={s.item}>
        <View style={s.row}>
          <Face name={r.name} url={r.avatarUrl} />
          <View style={{ flex: 1 }}>
            <Text style={s.name} numberOfLines={1}>{r.name}</Text>
            <Text style={s.sub}>{r.code || '—'} · left {day(r.lastDay)}{r.lastDayEstimated ? ' (est.)' : ''}</Text>
          </View>
          <Pill v={r.status} />
        </View>
        <Text style={s.sub}>
          {r.status === 'ERASED' ? `Erased ${day(r.erasedAt)}${r.erasedBy ? ` by ${r.erasedBy}` : ''}` : `Erase on ${day(r.eraseOn)} · ${(r.documents || []).length} document${(r.documents || []).length === 1 ? '' : 's'}`}
        </Text>
        {r.status === 'DUE' && (
          <TouchableOpacity style={[s.act, s.actDanger]} onPress={() => { setCode(''); setErase(r); }}>
            <Trash2 size={14} color="#B91C1C" /><Text style={s.actText}>Approve erasure</Text>
          </TouchableOpacity>
        )}
      </View>
    );
    return (
      <TouchableOpacity style={s.item} activeOpacity={0.85} onPress={() => setOpenBreach(r)}>
        <View style={s.row}>
          <View style={s.ico}><ShieldAlert size={18} color="#B91C1C" /></View>
          <View style={{ flex: 1 }}>
            <Text style={s.name} numberOfLines={1}>{r.title}</Text>
            <Text style={s.sub}>{r.reportedByName} · {day(r.discoveredAt || r.createdAt)}</Text>
          </View>
          <Pill v={r.status} />
        </View>
        <Text style={s.sub}>{CHECKS.filter(([k]) => r.checklist?.[k]).length} of {CHECKS.length} steps done</Text>
      </TouchableOpacity>
    );
  };

  return (
    <AppScreen hideHeader>
      <FlatList
        data={loading || error ? [] : rows}
        keyExtractor={(r) => String(r.userId ?? r.employeeId ?? r.id)}
        ListHeaderComponent={header}
        contentContainerStyle={s.list}
        keyboardShouldPersistTaps="handled"
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); load(); }} />}
        ListEmptyComponent={loading || error ? undefined : (
          <View style={{ alignItems: 'center', paddingVertical: 30, gap: 8 }}>
            <ShieldCheck size={28} color="#94A3B8" />
            <Text style={s.empty}>{base.length ? 'Nothing matches.' : tab === 'erasure' ? 'No former employees to review.' : tab === 'breaches' ? 'No breach reports.' : 'No one yet.'}</Text>
          </View>
        )}
        renderItem={renderItem}
      />

      {!!erase && (
        <Modal visible transparent animationType="fade" onRequestClose={() => setErase(null)}>
          <View style={s.center}>
            <View style={s.dialog}>
              <Text style={s.sheetTitle}>Erase {erase.name}'s data?</Text>
              <Text style={[s.sub, { marginTop: 6 }]}>Their personal details and {(erase.documents || []).length} document(s) are deleted for good. Payroll and legal records the law requires are kept. This cannot be undone.</Text>
              <Text style={[s.sub, { marginTop: 12 }]}>Type the employee ID <Text style={{ fontWeight: '700', color: '#0F172A' }}>{erase.code || erase.employeeId}</Text> to confirm</Text>
              <TextInput style={s.input} value={code} onChangeText={setCode} autoCapitalize="characters" placeholder="Employee ID" placeholderTextColor="#94A3B8" />
              <View style={s.dialogActs}>
                <TouchableOpacity style={[s.act, s.actLight]} onPress={() => setErase(null)}><Text style={[s.actText, { color: '#334155' }]}>Cancel</Text></TouchableOpacity>
                <TouchableOpacity style={[s.act, s.actRed, !code.trim() && { opacity: 0.5 }]} disabled={!code.trim() || busy} onPress={doErase}>
                  {busy ? <ActivityIndicator color="#fff" /> : <Text style={[s.actText, { color: '#fff' }]}>Erase data</Text>}
                </TouchableOpacity>
              </View>
            </View>
          </View>
        </Modal>
      )}

      {!!openBreach && (
        <Modal visible transparent animationType="slide" onRequestClose={() => setOpenBreach(null)}>
          <View style={s.wrap}>
            <View style={[s.sheet, { paddingBottom: 28 + insets.bottom }]}>
              <View style={s.row}>
                <View style={{ flex: 1 }}>
                  <Text style={s.sheetTitle}>{openBreach.title}</Text>
                  <Text style={s.sub}>{openBreach.reportedByName} · found {day(openBreach.discoveredAt)}</Text>
                </View>
                <TouchableOpacity style={s.close} onPress={() => setOpenBreach(null)}><X size={18} color="#475569" /></TouchableOpacity>
              </View>
              <ScrollView style={{ marginTop: 10 }}>
                <Text style={s.body}>{openBreach.description}</Text>
                {!!openBreach.dataAffected && <Text style={[s.sub, { marginTop: 8 }]}>Data affected: {openBreach.dataAffected}</Text>}
                {!!openBreach.peopleAffected && <Text style={s.sub}>People affected: {openBreach.peopleAffected}</Text>}
                <Text style={s.section}>Status</Text>
                <View style={s.acts}>
                  {BREACH_STATUS.map((v) => (
                    <TouchableOpacity key={v} style={[s.chip, openBreach.status === v && s.chipOn]} onPress={() => saveBreach(openBreach, { status: v })}>
                      <Text style={[s.chipText, openBreach.status === v && s.chipTextOn]}>{label(v)}</Text>
                    </TouchableOpacity>
                  ))}
                </View>
                <Text style={s.section}>Checklist</Text>
                {CHECKS.map(([k, t]) => {
                  const on = !!openBreach.checklist?.[k];
                  return (
                    <TouchableOpacity key={k} style={s.check} onPress={() => saveBreach(openBreach, { checklist: { ...(openBreach.checklist || {}), [k]: !on } })}>
                      <View style={[s.box, on && s.boxOn]}>{on && <Check size={12} color="#fff" />}</View>
                      <Text style={s.body}>{t}</Text>
                    </TouchableOpacity>
                  );
                })}
                <Text style={[s.sub, { marginTop: 10 }]}>The DPDP Act expects the Data Protection Board and affected people to be told without delay (aim for 72 hours).</Text>
              </ScrollView>
            </View>
          </View>
        </Modal>
      )}

      {reporting && (
        <Modal visible transparent animationType="slide" onRequestClose={() => setReporting(false)}>
          <View style={s.wrap}>
            <View style={[s.sheet, { paddingBottom: 28 + insets.bottom }]}>
              <View style={s.row}>
                <Text style={[s.sheetTitle, { flex: 1 }]}>Report a suspected data breach</Text>
                <TouchableOpacity style={s.close} onPress={() => setReporting(false)}><X size={18} color="#475569" /></TouchableOpacity>
              </View>
              <ScrollView keyboardShouldPersistTaps="handled">
                <Text style={s.section}>What happened (short title)</Text>
                <TextInput style={s.input} value={form.title} onChangeText={(v) => setForm({ ...form, title: v })} placeholder="e.g. Salary sheet emailed to wrong person" placeholderTextColor="#94A3B8" />
                <Text style={s.section}>Details</Text>
                <TextInput style={[s.input, { height: 100, textAlignVertical: 'top' }]} multiline value={form.description} onChangeText={(v) => setForm({ ...form, description: v })} placeholder="When, how, what you have done so far" placeholderTextColor="#94A3B8" />
                <Text style={s.section}>Data affected (optional)</Text>
                <TextInput style={s.input} value={form.dataAffected} onChangeText={(v) => setForm({ ...form, dataAffected: v })} placeholder="e.g. bank details, Aadhaar" placeholderTextColor="#94A3B8" />
                <Text style={s.section}>People affected (optional)</Text>
                <TextInput style={s.input} value={form.peopleAffected} onChangeText={(v) => setForm({ ...form, peopleAffected: v })} placeholder="e.g. 12 employees" placeholderTextColor="#94A3B8" />
                <TouchableOpacity style={[s.submit, (form.title.trim().length < 5 || form.description.trim().length < 10) && { opacity: 0.5 }]}
                  disabled={busy || form.title.trim().length < 5 || form.description.trim().length < 10} onPress={submitReport}>
                  {busy ? <ActivityIndicator color="#fff" /> : <Text style={s.submitText}>Send report</Text>}
                </TouchableOpacity>
              </ScrollView>
            </View>
          </View>
        </Modal>
      )}
    </AppScreen>
  );
}

const s = StyleSheet.create({
  list: { paddingHorizontal: 16, paddingBottom: 120, gap: 10 },
  card: { backgroundColor: '#FFF', borderRadius: 18, padding: 12, borderWidth: 1, borderColor: '#E2E8F0', gap: 10, marginBottom: 2 },
  tabs: { flexDirection: 'row', backgroundColor: '#F1F5F9', borderRadius: 12, padding: 3 },
  tab: { flex: 1, height: 34, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  tabOn: { backgroundColor: '#FFF' },
  tabText: { fontSize: 13, fontWeight: '600', color: '#64748B' },
  tabTextOn: { color: '#1373E5' },
  search: { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: '#F8FAFC', borderWidth: 1, borderColor: '#E2E8F0', borderRadius: 12, paddingHorizontal: 12, height: 44 },
  searchInput: { flex: 1, fontSize: 14, color: '#0F172A', paddingVertical: 0 },
  chip: { paddingHorizontal: 12, paddingVertical: 6, borderRadius: 999, borderWidth: 1, borderColor: '#E2E8F0', backgroundColor: '#FFF' },
  chipOn: { backgroundColor: '#EFF6FF', borderColor: '#2563EB' },
  chipText: { fontSize: 12, fontWeight: '600', color: '#64748B' },
  chipTextOn: { color: '#1D4ED8' },
  reportBtn: { flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'flex-start' },
  reportText: { fontSize: 13, fontWeight: '600', color: '#B91C1C' },
  item: { backgroundColor: '#FFF', borderRadius: 16, borderWidth: 1, borderColor: '#E2E8F0', padding: 12, gap: 6 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  face: { width: 38, height: 38, borderRadius: 19 },
  faceEmpty: { backgroundColor: '#EFF6FF', alignItems: 'center', justifyContent: 'center' },
  faceText: { fontSize: 13, fontWeight: '700', color: '#1373E5' },
  ico: { width: 38, height: 38, borderRadius: 10, backgroundColor: '#FEF2F2', alignItems: 'center', justifyContent: 'center' },
  name: { fontSize: 14, fontWeight: '700', color: '#0F172A' },
  sub: { fontSize: 12, color: '#64748B' },
  body: { fontSize: 13, color: '#334155', lineHeight: 19 },
  pill: { paddingHorizontal: 8, paddingVertical: 2, borderRadius: 999 },
  pillText: { fontSize: 11, fontWeight: '700' },
  acts: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  act: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 5, paddingHorizontal: 12, height: 36, borderRadius: 10, alignSelf: 'flex-start' },
  actDanger: { backgroundColor: '#FEF2F2', borderWidth: 1, borderColor: '#FECACA' },
  actRed: { backgroundColor: '#DC2626', flex: 1 },
  actLight: { backgroundColor: '#F1F5F9', flex: 1 },
  actText: { fontSize: 13, fontWeight: '600', color: '#B91C1C' },
  empty: { textAlign: 'center', color: '#64748B', fontSize: 14, paddingHorizontal: 20, paddingVertical: 10 },
  center: { flex: 1, justifyContent: 'center', padding: 20, backgroundColor: 'rgba(15,23,42,0.55)' },
  dialog: { backgroundColor: '#fff', borderRadius: 20, padding: 18 },
  dialogActs: { flexDirection: 'row', gap: 10, marginTop: 14 },
  input: { borderWidth: 1, borderColor: '#E2E8F0', borderRadius: 12, paddingHorizontal: 12, height: 44, fontSize: 14, color: '#0F172A', marginTop: 6, backgroundColor: '#F8FAFC' },
  wrap: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(15,23,42,0.5)' },
  sheet: { backgroundColor: '#fff', borderTopLeftRadius: 22, borderTopRightRadius: 22, padding: 18, paddingBottom: 28, maxHeight: '90%' },
  sheetTitle: { fontSize: 16, fontWeight: '700', color: '#0F172A' },
  close: { width: 34, height: 34, borderRadius: 10, backgroundColor: '#F1F5F9', alignItems: 'center', justifyContent: 'center' },
  section: { fontSize: 11, fontWeight: '700', color: '#64748B', marginTop: 16, marginBottom: 2, letterSpacing: 0.4, textTransform: 'uppercase' },
  check: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 8 },
  box: { width: 20, height: 20, borderRadius: 6, borderWidth: 1.5, borderColor: '#CBD5E1', alignItems: 'center', justifyContent: 'center' },
  boxOn: { backgroundColor: '#1373E5', borderColor: '#1373E5' },
  submit: { marginTop: 18, height: 46, borderRadius: 12, backgroundColor: '#DC2626', alignItems: 'center', justifyContent: 'center' },
  submitText: { fontSize: 14, fontWeight: '600', color: '#fff' },
});
