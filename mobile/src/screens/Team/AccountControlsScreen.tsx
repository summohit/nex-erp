import React, { useCallback, useMemo, useState } from 'react';
import { useFocusEffect } from '@react-navigation/native';
import {
  View, Text, StyleSheet, FlatList, TouchableOpacity, ActivityIndicator, RefreshControl, TextInput,
  Modal, Image, Alert, ScrollView, KeyboardAvoidingView, Platform,
} from 'react-native';
import { Search, Lock, Unlock, Check, X, Clock, CalendarDays, ShieldCheck, AlertTriangle } from 'lucide-react-native';
import AppScreen from '../../components/AppScreen';
import BlueHeader, { HEADER_OVERLAP } from '../../components/BlueHeader';
import { apiClient } from '../../api/apiClient';
import { useAuthStore } from '../../store/authStore';

/**
 * 11 Dec 2026: Account Controls, as on the web (Super Admin only).
 *  • Bank / name changes: verify and approve or reject employees' requests.
 *  • Account freeze: block a person's login between two dates, unfreeze early.
 */
const err = (e: any, d: string) => e?.response?.data?.message || d;
const initials = (n: string) => (n || '?').split(' ').filter(Boolean).slice(0, 2).map((x) => x[0]).join('').toUpperCase();
const fmt = (d?: string | Date | null, withDay = false) => d
  ? new Date(new Date(d).getTime() + 330 * 60000).toLocaleDateString('en-IN', { ...(withDay ? { weekday: 'short' as const } : {}), day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
  : '—';
const todayIso = () => new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
const addDays = (iso: string, n: number) => new Date(Date.parse(iso) + n * 86400000).toISOString().slice(0, 10);
const mask = (v?: string | null) => (!v ? '—' : v.length <= 4 ? v : `•••• ${v.slice(-4)}`);

const STATE: Record<string, { label: string; bg: string; fg: string }> = {
  PENDING: { label: 'Pending', bg: '#FEF3C7', fg: '#B45309' },
  APPROVED: { label: 'Approved', bg: '#DCFCE7', fg: '#15803D' },
  REJECTED: { label: 'Rejected', bg: '#FEE2E2', fg: '#B91C1C' },
  CANCELLED: { label: 'Cancelled', bg: '#F1F5F9', fg: '#475569' },
  ACTIVE: { label: 'Frozen now', bg: '#FEE2E2', fg: '#B91C1C' },
  SCHEDULED: { label: 'Scheduled', bg: '#FEF3C7', fg: '#B45309' },
  ENDED: { label: 'Ended', bg: '#F1F5F9', fg: '#475569' },
  ENDED_EARLY: { label: 'Ended early', bg: '#F1F5F9', fg: '#475569' },
};

function Avatar({ url, name, size = 40 }: { url?: string | null; name: string; size?: number }) {
  const [bad, setBad] = useState(false);
  if (url && !bad) return <Image source={{ uri: url }} style={{ width: size, height: size, borderRadius: size / 2 }} onError={() => setBad(true)} />;
  return <View style={[s.ini, { width: size, height: size, borderRadius: size / 2 }]}><Text style={s.iniText}>{initials(name)}</Text></View>;
}

function Pill({ state }: { state: string }) {
  const t = STATE[state] || STATE.ENDED;
  return <View style={[s.pill, { backgroundColor: t.bg }]}><View style={[s.dot, { backgroundColor: t.fg }]} /><Text style={[s.pillText, { color: t.fg }]}>{t.label}</Text></View>;
}

export default function AccountControlsScreen() {
  const isSuper = String(useAuthStore((st) => st.user)?.role || '').toUpperCase() === 'SUPERADMIN';
  const [tab, setTab] = useState<'bank' | 'freeze'>('bank');
  const [bank, setBank] = useState<any[]>([]);
  const [freezes, setFreezes] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [query, setQuery] = useState('');
  const [onlyPending, setOnlyPending] = useState(true);
  const [busy, setBusy] = useState<number | null>(null);
  const [freezeOpen, setFreezeOpen] = useState(false);
  const [rejecting, setRejecting] = useState<any | null>(null);

  const load = useCallback(async () => {
    try {
      const [b, f] = await Promise.all([
        apiClient.get('/account-controls/bank-changes').catch(() => ({ data: [] })),
        apiClient.get('/account-controls/freezes').catch(() => ({ data: [] })),
      ]);
      setBank(b.data || []); setFreezes(f.data || []);
    } finally { setLoading(false); setRefreshing(false); }
  }, []);
  useFocusEffect(useCallback(() => { if (isSuper) load(); else setLoading(false); }, [load, isSuper]));

  const stats = useMemo(() => ({
    pending: bank.filter((r) => r.status === 'PENDING').length,
    approved: bank.filter((r) => r.status === 'APPROVED').length,
    frozen: freezes.filter((f) => f.state === 'ACTIVE').length,
    scheduled: freezes.filter((f) => f.state === 'SCHEDULED').length,
  }), [bank, freezes]);

  const match = (name: string, code: string) => {
    const q = query.trim().toLowerCase();
    return !q || (name || '').toLowerCase().includes(q) || (code || '').toLowerCase().includes(q);
  };
  const rows = tab === 'bank'
    ? bank.filter((r) => (!onlyPending || r.status === 'PENDING') && match(r.employeeName, r.employeeCode))
    : freezes.filter((f) => match(f.employeeName, f.employeeCode));

  const approve = (r: any) => Alert.alert(
    'Verify & approve?',
    `Save the new details for ${r.employeeName}?${r.warnings?.length ? `\n\nWarnings:\n• ${r.warnings.join('\n• ')}` : ''}`,
    [{ text: 'Cancel', style: 'cancel' }, {
      text: 'Approve', onPress: async () => {
        setBusy(r.id);
        try { await apiClient.patch(`/account-controls/bank-changes/${r.id}/approve`); load(); }
        catch (e) { Alert.alert('Could not approve', err(e, 'Please try again.')); } finally { setBusy(null); }
      },
    }],
  );

  const endEarly = (f: any) => Alert.alert('Unfreeze now?', `${f.employeeName} can sign in again straight away.`, [
    { text: 'Cancel', style: 'cancel' }, {
      text: 'Unfreeze', onPress: async () => {
        setBusy(f.id);
        try { await apiClient.patch(`/account-controls/freezes/${f.id}/end`); load(); }
        catch (e) { Alert.alert('Could not unfreeze', err(e, 'Please try again.')); } finally { setBusy(null); }
      },
    },
  ]);

  const Stat = ({ icon, n, label, tone, onPress, on }: any) => (
    <TouchableOpacity style={[s.stat, on && s.statOn]} onPress={onPress} activeOpacity={0.85}>
      <View style={[s.statIco, { backgroundColor: tone[0] }]}>{icon(tone[1])}</View>
      <Text style={s.statNum}>{loading ? '–' : n}</Text>
      <Text style={s.statLabel} numberOfLines={2}>{label}</Text>
    </TouchableOpacity>
  );

  const header = (
    <>
      <BlueHeader back title="Account Controls" subtitle="Bank / name approvals and login freeze" bleed={16}>
        {isSuper && (
          <View style={s.headRow}>
            <View style={s.tabs}>
              {(['bank', 'freeze'] as const).map((k) => (
                <TouchableOpacity key={k} style={[s.tab, tab === k && s.tabOn]} onPress={() => setTab(k)}>
                  <Text style={[s.tabText, tab === k && s.tabTextOn]}>{k === 'bank' ? 'Bank changes' : 'Freeze'}{k === 'bank' && stats.pending ? ` · ${stats.pending}` : ''}</Text>
                </TouchableOpacity>
              ))}
            </View>
            <TouchableOpacity style={s.newBtn} onPress={() => { setTab('freeze'); setFreezeOpen(true); }} activeOpacity={0.85}>
              <Lock size={14} color="#DC2626" /><Text style={s.newText}>Freeze</Text>
            </TouchableOpacity>
          </View>
        )}
      </BlueHeader>
      {isSuper ? (
        <>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.stats} style={{ marginTop: -HEADER_OVERLAP }}>
            <Stat icon={(c: string) => <Clock size={18} color={c} />} n={stats.pending} label="Pending changes" tone={['#FEF3C7', '#B45309']} on={tab === 'bank' && onlyPending} onPress={() => { setTab('bank'); setOnlyPending(true); }} />
            <Stat icon={(c: string) => <Check size={18} color={c} />} n={stats.approved} label="Changes approved" tone={['#DCFCE7', '#15803D']} on={tab === 'bank' && !onlyPending} onPress={() => { setTab('bank'); setOnlyPending(false); }} />
            <Stat icon={(c: string) => <Lock size={18} color={c} />} n={stats.frozen} label="Frozen now" tone={['#FEE2E2', '#B91C1C']} on={tab === 'freeze'} onPress={() => setTab('freeze')} />
            <Stat icon={(c: string) => <CalendarDays size={18} color={c} />} n={stats.scheduled} label="Scheduled" tone={['#EFF6FF', '#1D4ED8']} on={false} onPress={() => setTab('freeze')} />
          </ScrollView>
          <View style={s.searchCard}>
            <View style={s.search}>
              <Search size={16} color="#94A3B8" />
              <TextInput style={s.searchInput} value={query} onChangeText={setQuery} placeholder="Search name or employee ID" placeholderTextColor="#94A3B8" autoCorrect={false} />
            </View>
            {tab === 'bank' && (
              <View style={s.filterRow}>
                {[true, false].map((p) => (
                  <TouchableOpacity key={String(p)} style={[s.chip, onlyPending === p && s.chipOn]} onPress={() => setOnlyPending(p)}>
                    <Text style={[s.chipText, onlyPending === p && s.chipTextOn]}>{p ? 'Pending' : 'All'}</Text>
                  </TouchableOpacity>
                ))}
              </View>
            )}
          </View>
          {loading && <ActivityIndicator style={{ marginTop: 30 }} color="#1373E5" />}
        </>
      ) : (
        <View style={[s.card, { marginTop: -HEADER_OVERLAP, alignItems: 'center' }]}><Text style={s.sub}>Only the Super Admin can open this page.</Text></View>
      )}
    </>
  );

  const renderBank = (r: any) => {
    const nameCh = r.newFirstName !== null || r.newLastName !== null;
    const lines: [string, string, string, boolean?][] = [];
    if (nameCh) lines.push(['Name', `${r.oldFirstName || ''} ${r.oldLastName || ''}`.trim(), `${r.newFirstName ?? r.oldFirstName ?? ''} ${r.newLastName ?? r.oldLastName ?? ''}`.trim()]);
    if (r.newBankName !== null) lines.push(['Bank', r.oldBankName || '—', r.newBankName || '—']);
    if (r.newAccountNumber !== null) lines.push(['Account', mask(r.oldAccountNumber), r.newAccountNumber || '—', true]);
    if (r.newIfsc !== null) lines.push(['IFSC', r.oldIfsc || '—', r.newIfsc || '—', true]);
    return (
      <View style={s.card}>
        <View style={s.cardTop}>
          <Avatar url={r.avatarUrl} name={r.employeeName} />
          <View style={{ flex: 1 }}>
            <Text style={s.name} numberOfLines={1}>{r.employeeName}</Text>
            <Text style={s.sub}>{r.employeeCode || '—'} · {fmt(r.createdAt)}</Text>
          </View>
          <Pill state={r.status} />
        </View>
        <View style={s.diff}>
          {lines.map(([k, a, b, mono]) => (
            <View key={k} style={s.diffRow}>
              <Text style={s.diffK}>{k}</Text>
              <View style={{ flex: 1 }}>
                <Text style={s.diffOld} numberOfLines={1}>{a}</Text>
                <Text style={[s.diffNew, mono && s.mono]} numberOfLines={1}>{b}</Text>
              </View>
            </View>
          ))}
        </View>
        {!!r.note && <Text style={s.note}>Note: {r.note}</Text>}
        {r.status === 'PENDING' && (r.warnings?.length
          ? r.warnings.map((w: string) => <View key={w} style={s.warn}><AlertTriangle size={13} color="#B91C1C" /><Text style={s.warnText}>{w}</Text></View>)
          : <View style={s.ok}><ShieldCheck size={13} color="#15803D" /><Text style={s.okText}>Looks fine for the bank</Text></View>)}
        {r.status === 'REJECTED' && <Text style={s.note}>Rejected by {r.reviewedByName}: {r.rejectReason}</Text>}
        {r.status === 'APPROVED' && <Text style={s.note}>Approved by {r.reviewedByName} · {fmt(r.reviewedAt)}</Text>}
        {r.status === 'PENDING' && (
          <View style={s.actions}>
            <TouchableOpacity style={[s.btn, s.btnReject]} disabled={busy === r.id} onPress={() => setRejecting(r)}>
              <X size={15} color="#B91C1C" /><Text style={[s.btnText, { color: '#B91C1C' }]}>Reject</Text>
            </TouchableOpacity>
            <TouchableOpacity style={[s.btn, s.btnApprove]} disabled={busy === r.id} onPress={() => approve(r)}>
              {busy === r.id ? <ActivityIndicator color="#fff" size="small" /> : <><Check size={15} color="#fff" /><Text style={[s.btnText, { color: '#fff' }]}>Verify & approve</Text></>}
            </TouchableOpacity>
          </View>
        )}
      </View>
    );
  };

  const renderFreeze = (f: any) => (
    <View style={s.card}>
      <View style={s.cardTop}>
        <Avatar url={f.avatarUrl} name={f.employeeName} />
        <View style={{ flex: 1 }}>
          <Text style={s.name} numberOfLines={1}>{f.employeeName}</Text>
          <Text style={s.sub}>{f.employeeCode || '—'}</Text>
        </View>
        <Pill state={f.state} />
      </View>
      <View style={s.range}>
        <View style={{ flex: 1 }}><Text style={s.rangeK}>From</Text><Text style={s.rangeV}>{fmt(f.startDate)}</Text></View>
        <Text style={s.arrow}>→</Text>
        <View style={{ flex: 1, alignItems: 'flex-end' }}><Text style={s.rangeK}>Until</Text><Text style={s.rangeV}>{fmt(f.endDate)}</Text></View>
      </View>
      <Text style={s.note}>{f.reason}</Text>
      <Text style={s.sub}>By {f.frozenByName || '—'}{f.endedEarlyAt ? ` · ended early by ${f.endedEarlyByName}` : ''}</Text>
      {(f.state === 'ACTIVE' || f.state === 'SCHEDULED') && (
        <TouchableOpacity style={[s.btn, s.btnUnfreeze, { marginTop: 10 }]} disabled={busy === f.id} onPress={() => endEarly(f)}>
          {busy === f.id ? <ActivityIndicator color="#15803D" size="small" /> : <><Unlock size={15} color="#15803D" /><Text style={[s.btnText, { color: '#15803D' }]}>Unfreeze now</Text></>}
        </TouchableOpacity>
      )}
    </View>
  );

  return (
    <AppScreen hideHeader>
      <FlatList
        data={loading || !isSuper ? [] : rows}
        keyExtractor={(x) => `${tab}-${x.id}`}
        ListHeaderComponent={header}
        contentContainerStyle={s.list}
        keyboardShouldPersistTaps="handled"
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); load(); }} />}
        ListEmptyComponent={loading || !isSuper ? undefined : (
          <View style={s.empty}>
            {tab === 'bank' ? <ShieldCheck size={30} color="#94A3B8" /> : <Lock size={30} color="#94A3B8" />}
            <Text style={s.emptyText}>{tab === 'bank' ? (onlyPending ? 'No pending requests' : 'No requests yet') : 'No freezes yet'}</Text>
          </View>
        )}
        renderItem={({ item }) => (tab === 'bank' ? renderBank(item) : renderFreeze(item))}
      />
      {freezeOpen && <FreezeSheet onClose={() => setFreezeOpen(false)} onSaved={() => { setFreezeOpen(false); load(); }} />}
      {!!rejecting && <RejectSheet req={rejecting} onClose={() => setRejecting(null)} onDone={() => { setRejecting(null); load(); }} />}
    </AppScreen>
  );
}

function RejectSheet({ req, onClose, onDone }: { req: any; onClose: () => void; onDone: () => void }) {
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  const send = async () => {
    setSaving(true);
    try { await apiClient.patch(`/account-controls/bank-changes/${req.id}/reject`, { reason }); onDone(); }
    catch (e) { Alert.alert('Could not reject', err(e, 'Please try again.')); } finally { setSaving(false); }
  };
  return (
    <Modal visible transparent animationType="slide" onRequestClose={onClose}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={s.sheetWrap}>
        <View style={s.sheet}>
          <Text style={s.sheetTitle}>Reject {req.employeeName}'s request</Text>
          <Text style={s.sub}>They will see this reason on their profile.</Text>
          <TextInput style={[s.input, { minHeight: 80, marginTop: 12 }]} multiline value={reason} onChangeText={setReason} placeholder="e.g. Name doesn't match the cheque" placeholderTextColor="#94A3B8" textAlignVertical="top" />
          <View style={s.sheetFoot}>
            <TouchableOpacity style={[s.btn, s.btnGhost]} onPress={onClose}><Text style={[s.btnText, { color: '#334155' }]}>Cancel</Text></TouchableOpacity>
            <TouchableOpacity style={[s.btn, s.btnDanger, (!reason.trim() || saving) && s.btnOff]} disabled={!reason.trim() || saving} onPress={send}>
              {saving ? <ActivityIndicator color="#fff" size="small" /> : <Text style={[s.btnText, { color: '#fff' }]}>Reject</Text>}
            </TouchableOpacity>
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const QUICK = [{ n: '1', u: 'day', d: 1 }, { n: '3', u: 'days', d: 3 }, { n: '1', u: 'week', d: 7 }, { n: '2', u: 'weeks', d: 14 }, { n: '1', u: 'month', d: 30 }];

function FreezeSheet({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const [people, setPeople] = useState<any[]>([]);
  const [loadingPeople, setLoadingPeople] = useState(true);
  const [q, setQ] = useState('');
  const [picked, setPicked] = useState<any | null>(null);
  const [start] = useState(todayIso());
  const [days, setDays] = useState<number | null>(null);
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);

  React.useEffect(() => {
    apiClient.get('/employees/basic-list')
      .then(({ data }) => setPeople((Array.isArray(data) ? data : data?.data || []).map((e: any) => ({ id: e.id, name: [e.firstName, e.lastName].filter(Boolean).join(' '), code: e.employeeCode, avatarUrl: e.avatarUrl }))))
      .catch(() => setPeople([])).finally(() => setLoadingPeople(false));
  }, []);

  const matches = useMemo(() => {
    const t = q.trim().toLowerCase();
    if (!t) return [];
    return people.filter((p) => p.name.toLowerCase().includes(t) || String(p.code || '').toLowerCase().includes(t)).slice(0, 8);
  }, [people, q]);

  const end = days ? addDays(start, days - 1) : null;
  const ready = !!picked && !!end && !!reason.trim() && !saving;

  const save = () => Alert.alert('Freeze login?', `${picked.name} won't be able to use MIRA from ${fmt(start)} to ${fmt(end)}.`, [
    { text: 'Cancel', style: 'cancel' }, {
      text: 'Freeze', style: 'destructive', onPress: async () => {
        setSaving(true);
        try { await apiClient.post('/account-controls/freezes', { employeeId: picked.id, startDate: start, endDate: end, reason: reason.trim() }); onSaved(); }
        catch (e) { Alert.alert('Could not freeze', err(e, 'Please try again.')); } finally { setSaving(false); }
      },
    },
  ]);

  return (
    <Modal visible transparent animationType="slide" onRequestClose={onClose}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={s.sheetWrap}>
        <View style={[s.sheet, { padding: 0, maxHeight: '92%' }]}>
          <View style={s.band}>
            <View style={s.bandIco}><Lock size={22} color="#fff" /></View>
            <View style={{ flex: 1 }}>
              <Text style={s.bandTitle}>Freeze a login</Text>
              <Text style={s.bandSub}>They can't sign in or use MIRA (web or app) during these days. Anyone signed in is blocked within 30 seconds.</Text>
            </View>
            <TouchableOpacity onPress={onClose} style={s.bandClose}><X size={16} color="#fff" /></TouchableOpacity>
          </View>
          <ScrollView contentContainerStyle={{ padding: 18, paddingBottom: 8 }} keyboardShouldPersistTaps="handled">
            <Text style={s.step}><Text style={s.stepNum}> 1 </Text>  WHO</Text>
            {picked ? (
              <View style={s.picked}>
                <Avatar url={picked.avatarUrl} name={picked.name} />
                <View style={{ flex: 1 }}><Text style={s.name}>{picked.name}</Text><Text style={s.sub}>{picked.code || 'No employee ID'}</Text></View>
                <TouchableOpacity onPress={() => setPicked(null)}><Text style={s.change}>Change</Text></TouchableOpacity>
              </View>
            ) : (
              <>
                <View style={s.search}>
                  <Search size={16} color="#94A3B8" />
                  <TextInput style={s.searchInput} value={q} onChangeText={setQ} placeholder={loadingPeople ? 'Loading people…' : 'Search name or employee ID'} placeholderTextColor="#94A3B8" autoCorrect={false} editable={!loadingPeople} />
                  {loadingPeople && <ActivityIndicator size="small" color="#1373E5" />}
                </View>
                {matches.map((p) => (
                  <TouchableOpacity key={p.id} style={s.result} onPress={() => { setPicked(p); setQ(''); }}>
                    <Avatar url={p.avatarUrl} name={p.name} size={34} />
                    <View style={{ flex: 1 }}><Text style={s.name}>{p.name}</Text><Text style={s.sub}>{p.code || '—'}</Text></View>
                  </TouchableOpacity>
                ))}
                {!!q.trim() && !matches.length && !loadingPeople && <Text style={[s.sub, { marginTop: 8 }]}>No one matches "{q}".</Text>}
              </>
            )}

            <Text style={s.step}><Text style={s.stepNum}> 2 </Text>  HOW LONG (from today)</Text>
            <View style={s.tiles}>
              {QUICK.map((t) => (
                <TouchableOpacity key={t.d} style={[s.tile, days === t.d && s.tileOn]} onPress={() => setDays(t.d)}>
                  <Text style={[s.tileN, days === t.d && s.tileOnText]}>{t.n}</Text>
                  <Text style={[s.tileU, days === t.d && s.tileOnText]}>{t.u}</Text>
                </TouchableOpacity>
              ))}
            </View>
            {!!end && (
              <View style={s.timeline}>
                <View><Text style={[s.tlK, { color: '#B91C1C' }]}>FROZEN FROM</Text><Text style={s.tlV}>{fmt(start, true)}</Text></View>
                <View style={s.tlBar}><Text style={s.tlBadge}>{days} day{days === 1 ? '' : 's'}</Text></View>
                <View style={{ alignItems: 'flex-end' }}><Text style={[s.tlK, { color: '#15803D' }]}>LOGIN BACK ON</Text><Text style={s.tlV}>{fmt(addDays(end, 1), true)}</Text></View>
              </View>
            )}

            <Text style={s.step}><Text style={s.stepNum}> 3 </Text>  WHY</Text>
            <TextInput style={[s.input, { minHeight: 70 }]} multiline maxLength={300} value={reason} onChangeText={setReason} placeholder="e.g. Under internal review" placeholderTextColor="#94A3B8" textAlignVertical="top" />
            <Text style={[s.sub, { textAlign: 'right', marginTop: 4 }]}>{reason.length}/300</Text>
          </ScrollView>
          <View style={[s.sheetFoot, { paddingHorizontal: 18, paddingBottom: 20 }]}>
            <TouchableOpacity style={[s.btn, s.btnGhost]} onPress={onClose}><Text style={[s.btnText, { color: '#334155' }]}>Cancel</Text></TouchableOpacity>
            <TouchableOpacity style={[s.btn, s.btnDanger, !ready && s.btnOff]} disabled={!ready} onPress={save}>
              {saving ? <ActivityIndicator color="#fff" size="small" /> : <><Lock size={15} color={ready ? '#fff' : '#94A3B8'} /><Text style={[s.btnText, { color: ready ? '#fff' : '#94A3B8' }]}>Freeze login</Text></>}
            </TouchableOpacity>
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const s = StyleSheet.create({
  list: { paddingHorizontal: 16, paddingBottom: 120, gap: 10 },
  headRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  tabs: { flex: 1, flexDirection: 'row', backgroundColor: 'rgba(255,255,255,0.16)', borderRadius: 12, padding: 3, gap: 3 },
  tab: { flex: 1, alignItems: 'center', paddingVertical: 8, borderRadius: 9 },
  tabOn: { backgroundColor: '#FFF' },
  tabText: { fontSize: 13, fontWeight: '600', color: 'rgba(255,255,255,0.85)' },
  tabTextOn: { color: '#1373E5' },
  newBtn: { flexDirection: 'row', alignItems: 'center', gap: 5, height: 38, paddingHorizontal: 14, borderRadius: 12, backgroundColor: '#FFF' },
  newText: { fontSize: 14, fontWeight: '600', color: '#DC2626' },
  stats: { gap: 10, paddingBottom: 4, paddingRight: 4 },
  stat: { width: 128, backgroundColor: '#FFF', borderRadius: 16, borderWidth: 1, borderColor: '#E2E8F0', padding: 12, gap: 4, elevation: 3 },
  statOn: { borderColor: '#2563EB', borderWidth: 1.5 },
  statIco: { width: 34, height: 34, borderRadius: 10, alignItems: 'center', justifyContent: 'center', marginBottom: 4 },
  statNum: { fontSize: 22, fontWeight: '700', color: '#0F172A' },
  statLabel: { fontSize: 11, fontWeight: '600', color: '#64748B', textTransform: 'uppercase' },
  searchCard: { backgroundColor: '#FFF', borderRadius: 18, padding: 12, borderWidth: 1, borderColor: '#E2E8F0', gap: 10, marginTop: 6 },
  search: { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: '#F8FAFC', borderWidth: 1, borderColor: '#E2E8F0', borderRadius: 12, paddingHorizontal: 12, height: 44 },
  searchInput: { flex: 1, fontSize: 14, color: '#0F172A', paddingVertical: 0 },
  filterRow: { flexDirection: 'row', gap: 8 },
  chip: { paddingHorizontal: 14, paddingVertical: 6, borderRadius: 999, borderWidth: 1, borderColor: '#E2E8F0', backgroundColor: '#FFF' },
  chipOn: { backgroundColor: '#EFF6FF', borderColor: '#2563EB' },
  chipText: { fontSize: 13, fontWeight: '600', color: '#64748B' },
  chipTextOn: { color: '#1D4ED8' },
  card: { backgroundColor: '#FFF', borderRadius: 16, borderWidth: 1, borderColor: '#E2E8F0', padding: 14 },
  cardTop: { flexDirection: 'row', alignItems: 'center', gap: 12, marginBottom: 10 },
  ini: { backgroundColor: '#EFF6FF', alignItems: 'center', justifyContent: 'center' },
  iniText: { color: '#1D4ED8', fontWeight: '700', fontSize: 13 },
  name: { fontSize: 14, fontWeight: '700', color: '#0F172A' },
  sub: { fontSize: 12, color: '#64748B' },
  pill: { flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 9, paddingVertical: 3, borderRadius: 999 },
  dot: { width: 6, height: 6, borderRadius: 3 },
  pillText: { fontSize: 11, fontWeight: '700' },
  diff: { backgroundColor: '#F8FAFC', borderRadius: 12, padding: 10, gap: 8 },
  diffRow: { flexDirection: 'row', gap: 10 },
  diffK: { width: 62, fontSize: 12, fontWeight: '600', color: '#64748B', paddingTop: 1 },
  diffOld: { fontSize: 12, color: '#94A3B8', textDecorationLine: 'line-through' },
  diffNew: { fontSize: 14, fontWeight: '700', color: '#0F172A' },
  mono: { fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace' },
  note: { fontSize: 12, color: '#475569', marginTop: 8 },
  warn: { flexDirection: 'row', gap: 6, alignItems: 'flex-start', backgroundColor: '#FEF2F2', borderRadius: 8, padding: 8, marginTop: 8 },
  warnText: { flex: 1, fontSize: 12, color: '#B91C1C' },
  ok: { flexDirection: 'row', gap: 6, alignItems: 'center', marginTop: 8 },
  okText: { fontSize: 12, fontWeight: '600', color: '#15803D' },
  actions: { flexDirection: 'row', gap: 10, marginTop: 12 },
  btn: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, height: 42, borderRadius: 12 },
  btnText: { fontSize: 14, fontWeight: '600' },
  btnReject: { backgroundColor: '#FEF2F2', borderWidth: 1, borderColor: '#FECACA' },
  btnApprove: { backgroundColor: '#16A34A' },
  btnUnfreeze: { backgroundColor: '#F0FDF4', borderWidth: 1, borderColor: '#BBF7D0', flex: 0 },
  btnGhost: { backgroundColor: '#FFF', borderWidth: 1, borderColor: '#E2E8F0' },
  btnDanger: { backgroundColor: '#DC2626' },
  btnOff: { backgroundColor: '#E2E8F0' },
  range: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#FEF2F2', borderRadius: 12, padding: 10 },
  rangeK: { fontSize: 11, fontWeight: '600', color: '#64748B' },
  rangeV: { fontSize: 14, fontWeight: '700', color: '#0F172A' },
  arrow: { color: '#94A3B8', paddingHorizontal: 8 },
  empty: { alignItems: 'center', gap: 8, paddingVertical: 40 },
  emptyText: { fontSize: 14, color: '#64748B' },
  sheetWrap: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(15,23,42,0.5)' },
  sheet: { backgroundColor: '#FFF', borderTopLeftRadius: 22, borderTopRightRadius: 22, padding: 20, overflow: 'hidden' },
  sheetTitle: { fontSize: 17, fontWeight: '700', color: '#0F172A', marginBottom: 4 },
  sheetFoot: { flexDirection: 'row', gap: 10, marginTop: 14 },
  input: { borderWidth: 1, borderColor: '#E2E8F0', borderRadius: 12, padding: 12, fontSize: 14, color: '#0F172A', backgroundColor: '#FFF' },
  band: { flexDirection: 'row', gap: 12, alignItems: 'flex-start', backgroundColor: '#1D4ED8', padding: 18 },
  bandIco: { width: 44, height: 44, borderRadius: 13, backgroundColor: 'rgba(255,255,255,0.18)', alignItems: 'center', justifyContent: 'center' },
  bandTitle: { fontSize: 18, fontWeight: '700', color: '#FFF' },
  bandSub: { fontSize: 12, color: '#DBEAFE', marginTop: 3, lineHeight: 17 },
  bandClose: { width: 32, height: 32, borderRadius: 10, backgroundColor: 'rgba(255,255,255,0.16)', alignItems: 'center', justifyContent: 'center' },
  step: { fontSize: 12, fontWeight: '700', color: '#0F172A', marginTop: 16, marginBottom: 10, letterSpacing: 0.4 },
  stepNum: { color: '#1D4ED8', backgroundColor: '#EFF6FF' },
  picked: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 10, borderRadius: 12, backgroundColor: '#F8FAFC', borderWidth: 1, borderColor: '#E2E8F0' },
  change: { fontSize: 13, fontWeight: '600', color: '#1373E5' },
  result: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: '#F1F5F9' },
  tiles: { flexDirection: 'row', gap: 8 },
  tile: { flex: 1, alignItems: 'center', paddingVertical: 10, borderRadius: 12, borderWidth: 1.5, borderColor: '#E2E8F0', backgroundColor: '#FFF' },
  tileOn: { borderColor: '#2563EB', backgroundColor: '#EFF6FF' },
  tileN: { fontSize: 18, fontWeight: '700', color: '#0F172A' },
  tileU: { fontSize: 11, fontWeight: '600', color: '#64748B' },
  tileOnText: { color: '#1D4ED8' },
  timeline: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 12, padding: 12, borderRadius: 12, backgroundColor: '#FEF2F2', borderWidth: 1, borderColor: '#FECACA' },
  tlK: { fontSize: 10, fontWeight: '700' },
  tlV: { fontSize: 13, fontWeight: '700', color: '#0F172A' },
  tlBar: { flex: 1, height: 5, borderRadius: 3, backgroundColor: '#F97316', alignItems: 'center', justifyContent: 'center' },
  tlBadge: { fontSize: 11, fontWeight: '700', color: '#B91C1C', backgroundColor: '#FFF', paddingHorizontal: 8, paddingVertical: 2, borderRadius: 999, overflow: 'hidden', borderWidth: 1, borderColor: '#FECACA' },
});
