import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  View, Text, FlatList, TouchableOpacity, TextInput, ActivityIndicator, RefreshControl, ScrollView,
  StyleSheet, Modal, KeyboardAvoidingView, Platform, Alert, Linking,
} from 'react-native';
import { Search, X, Hourglass, LogOut, TrendingDown, ExternalLink, CheckCircle2, ChevronRight, BadgeCheck, CalendarPlus, ChevronDown } from 'lucide-react-native';
import AppScreen from '../../components/AppScreen';
import BlueHeader from '../../components/BlueHeader';
import { Avatar } from '../../components/PersonSheet';
import { API_URL, apiClient } from '../../api/apiClient';

const WEB_URL = API_URL.replace(/\/api\/?$/, '');

/**
 * Performance (web /performance), 10 Dec 2026.
 *
 * Only the parts in use are here: Probation, Notice and PIPs (the web's
 * "Probation & PIP" and "People" tabs). Goals, Reviews, OKRs and Cycles have
 * no data yet and open on the web from the link at the bottom of the header.
 */
type Tab = 'probation' | 'notice' | 'pips';
const day = (d?: string | null) => (d ? new Date(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '—');
const split = (n: string) => { const [firstName, ...r] = (n || '').split(' '); return { firstName, lastName: r.join(' ') }; };
const err = (e: any) => e?.response?.data?.message || e?.message || 'Something went wrong';
const left = (n: number | null) => (n == null ? '' : n < 0 ? `${-n}d overdue` : n === 0 ? 'ends today' : `${n}d left`);
const leftColor = (n: number | null) => (n == null ? '#64748B' : n < 0 ? '#DC2626' : n <= 15 ? '#D97706' : '#16A34A');
const RATING: Record<string, string> = { EXCEEDS: 'Exceeds', MEETS: 'Meets', BELOW: 'Below' };
const REC: Record<string, string> = { CONFIRM: 'Confirm', EXTEND: 'Extend', NOT_CONFIRM: 'Not confirm' };
const PIP_STATUS: Record<string, [string, string, string]> = {
  ACTIVE: ['Active', '#FEF3C7', '#B45309'], EXTENDED: ['Extended', '#FEF3C7', '#B45309'],
  COMPLETED: ['Completed', '#DCFCE7', '#15803D'], FAILED: ['Failed', '#FEE2E2', '#B91C1C'], REVOKED: ['Revoked', '#E2E8F0', '#475569'],
};

function Dropdown({ value, options, placeholder, onChange }: { value: string; options: (readonly [string, string, string?])[] | [string, string, string?][]; placeholder?: string; onChange: (v: string) => void }) {
  const [open, setOpen] = useState(false);
  const cur = options.find((o) => o[0] === value);
  return (
    <View>
      <TouchableOpacity style={[st.dd, open && { borderColor: '#1373E5' }]} onPress={() => setOpen(!open)} activeOpacity={0.8}>
        {!!cur?.[2] && <View style={[st.dot, { backgroundColor: cur[2] }]} />}
        <Text style={[st.ddText, !cur && { color: '#94A3B8' }]} numberOfLines={1}>{cur ? cur[1] : placeholder}</Text>
        <ChevronDown size={16} color="#64748B" style={{ transform: [{ rotate: open ? '180deg' : '0deg' }] }} />
      </TouchableOpacity>
      {open && (
        <View style={st.ddList}>
          {options.map((o) => (
            <TouchableOpacity key={o[0]} style={[st.ddItem, o[0] === value && { backgroundColor: '#EAF2FE' }]} onPress={() => { onChange(o[0]); setOpen(false); }}>
              {!!o[2] && <View style={[st.dot, { backgroundColor: o[2] }]} />}
              <Text style={[st.ddText, o[0] === value && { color: '#1373E5', fontWeight: '600' }]}>{o[1]}</Text>
            </TouchableOpacity>
          ))}
        </View>
      )}
    </View>
  );
}

export default function PerformanceScreen() {
  const [data, setData] = useState<any | null>(null);
  const [myPips, setMyPips] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [tab, setTab] = useState<Tab>('probation');
  const [q, setQ] = useState('');
  const [prob, setProb] = useState<any | null>(null);
  const [pip, setPip] = useState<any | null>(null);
  const [busy, setBusy] = useState(false);
  // Probation review form
  const [rv, setRv] = useState({ rating: '', recommendation: '', comments: '', extendMonths: 1 });
  const [extendMonths, setExtendMonths] = useState(1);
  const [note, setNote] = useState('');
  const [sheetTab, setSheetTab] = useState<'review' | 'decision'>('review');

  const load = useCallback(async () => {
    setError('');
    try {
      const [{ data: o }, mine] = await Promise.all([
        apiClient.get('/lifecycle/overview'),
        apiClient.get('/lifecycle/pips/mine').then((r) => r.data).catch(() => []),
      ]);
      setData(o); setMyPips(mine || []);
    } catch (e) { setError(err(e)); } finally { setLoading(false); }
  }, []);
  useEffect(() => { load(); }, [load]);

  const pips = useMemo(() => {
    const all = [...(data?.pips || [])];
    for (const p of myPips) if (!all.some((x) => x.id === p.id)) all.push(p);
    return all;
  }, [data, myPips]);
  const rows: any[] = useMemo(() => {
    const s = q.trim().toLowerCase();
    const src = tab === 'probation' ? data?.probation || [] : tab === 'notice' ? data?.notice || [] : pips;
    return src.filter((r: any) => !s || `${r.name} ${r.employeeCode || ''} ${r.designation || ''} ${r.department || ''}`.toLowerCase().includes(s));
  }, [data, pips, tab, q]);

  const canManage = !!data?.canManageProbation;

  // ---- probation actions
  const openProb = (r: any) => { setProb(r); setSheetTab('review'); setRv({ rating: '', recommendation: '', comments: '', extendMonths: 1 }); setExtendMonths(1); };
  const run = async (fn: () => Promise<any>, ok: string) => {
    setBusy(true);
    try { await fn(); Alert.alert('Done', ok); setProb(null); setPip(null); load(); }
    catch (e) { Alert.alert('Could not save', err(e)); } finally { setBusy(false); }
  };
  const submitReview = () => {
    if (!rv.rating || !rv.recommendation) return Alert.alert('Review', 'Pick a rating and a recommendation.');
    if (rv.comments.trim().length < 10) return Alert.alert('Review', 'Add a few lines of comments.');
    run(() => apiClient.post(`/lifecycle/probation/${prob.employeeId}/review`, { ...rv, comments: rv.comments.trim(), extendMonths: rv.recommendation === 'EXTEND' ? rv.extendMonths : undefined }), 'Review submitted. HR has been notified.');
  };
  const confirm = (permanent: boolean) => {
    const override = !prob.review && data?.canOverrideReview;
    Alert.alert(
      permanent ? 'Confirm and make permanent?' : 'Confirm probation?',
      `${override ? 'There is no manager review yet; this overrides it.\n\n' : ''}${prob.name}'s probation ends, leave for the rest of the year is credited pro-rata, and they and their manager are notified.`,
      [{ text: 'Not now', style: 'cancel' }, { text: 'Confirm', onPress: () => run(() => apiClient.post(`/lifecycle/probation/${prob.employeeId}/confirm`, { makePermanent: permanent }), `${prob.name} confirmed${permanent ? ' and made permanent' : ''}.`) }],
    );
  };
  const extend = () => Alert.alert('Extend probation?', `Extend ${prob.name}'s probation by ${extendMonths} month${extendMonths > 1 ? 's' : ''}. An extension letter is issued.`, [
    { text: 'Not now', style: 'cancel' },
    { text: 'Extend', onPress: () => run(() => apiClient.put(`/lifecycle/probation/${prob.employeeId}`, { months: extendMonths }), 'Probation extended.') },
  ]);

  // ---- PIP actions
  const openPip = async (id: number) => {
    setNote('');
    try { const { data: d } = await apiClient.get(`/lifecycle/pips/${id}`); setPip(d); } catch (e) { Alert.alert('Could not open the PIP', err(e)); }
  };
  const addCheckIn = async () => {
    if (!note.trim()) return;
    setBusy(true);
    try { const { data: d } = await apiClient.post(`/lifecycle/pips/${pip.id}/check-ins`, { note: note.trim() }); setPip(d); setNote(''); load(); }
    catch (e) { Alert.alert('Could not add the check-in', err(e)); } finally { setBusy(false); }
  };
  const acknowledge = async () => {
    setBusy(true);
    try { const { data: d } = await apiClient.post(`/lifecycle/pips/${pip.id}/acknowledge`, {}); setPip(d); load(); }
    catch (e) { Alert.alert('Could not acknowledge', err(e)); } finally { setBusy(false); }
  };

  const counts = { probation: data?.probation?.length || 0, notice: data?.notice?.length || 0, pips: pips.filter((p) => ['ACTIVE', 'EXTENDED'].includes(p.status)).length };
  const TABS: { k: Tab; l: string; I: any; c: string; bg: string }[] = [
    { k: 'probation', l: 'Probation', I: Hourglass, c: '#1373E5', bg: '#EAF2FE' },
    { k: 'notice', l: 'Notice', I: LogOut, c: '#D97706', bg: '#FEF3C7' },
    { k: 'pips', l: 'PIPs', I: TrendingDown, c: '#DC2626', bg: '#FEE2E2' },
  ];

  const header = (
    <View>
      <BlueHeader back crumb="People" title="Performance" subtitle="Probation, notice and PIPs" overlap={false}>
        <View style={st.tTrack}>
          {TABS.map((t) => {
            const on = tab === t.k;
            return (
              <TouchableOpacity key={t.k} style={[st.tTab, on && st.tTabOn]} onPress={() => setTab(t.k)} activeOpacity={0.8}>
                <Text style={[st.tText, on && st.tTextOn]} numberOfLines={1}>{t.l}</Text>
                <View style={[st.tCount, on && { backgroundColor: '#EAF2FE' }]}><Text style={[st.tCountText, on && { color: '#1373E5' }]}>{counts[t.k]}</Text></View>
              </TouchableOpacity>
            );
          })}
        </View>
      </BlueHeader>
      <View style={st.search}>
        <Search size={15} color="#94A3B8" />
        <TextInput style={st.searchInput} value={q} onChangeText={setQ} placeholder="Search name, code or team" placeholderTextColor="#94A3B8" />
        {!!q && <TouchableOpacity hitSlop={8} onPress={() => setQ('')}><X size={15} color="#94A3B8" /></TouchableOpacity>}
      </View>
      <TouchableOpacity style={st.web} onPress={() => Linking.openURL(`${WEB_URL}/performance`)}>
        <ExternalLink size={13} color="#1373E5" />
        <Text style={st.webText}>Goals, reviews, OKRs and cycles open on the web</Text>
      </TouchableOpacity>
      <Text style={st.count}>{rows.length} {tab === 'probation' ? 'on probation' : tab === 'notice' ? 'serving notice' : 'PIPs'}</Text>
    </View>
  );

  const renderRow = ({ item: r }: { item: any }) => {
    if (tab === 'probation') {
      const start = r.joiningDate ? new Date(r.joiningDate).getTime() : null;
      const end = new Date(r.endDate).getTime();
      const pct = start && end > start ? Math.min(100, Math.max(0, ((Date.now() - start) / (end - start)) * 100)) : 0;
      const c = leftColor(r.daysLeft);
      const short = (d?: string | null) => (d ? new Date(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) : '—');
      return (
        <TouchableOpacity style={st.card} activeOpacity={0.8} onPress={() => openProb(r)}>
          <View style={st.row}>
            <Avatar person={{ id: r.employeeId, ...split(r.name), avatarUrl: r.avatarUrl }} size={40} />
            <View style={{ flex: 1 }}>
              <Text style={st.name} numberOfLines={1}>{r.name}</Text>
              <Text style={st.meta} numberOfLines={1}>{[r.designation, r.department].filter(Boolean).join(' · ')}</Text>
            </View>
            <View style={[st.daysPill, { backgroundColor: c + '1A' }]}><Text style={[st.daysText, { color: c }]}>{left(r.daysLeft)}</Text></View>
          </View>
          <View style={{ gap: 5 }}>
            <View style={st.cBar}><View style={[st.cBarFill, { width: `${pct}%`, backgroundColor: c }]} /></View>
            <View style={st.row}>
              <Text style={[st.meta, { flex: 1 }]}>{short(r.joiningDate)} → {short(r.endDate)}</Text>
              <View style={[st.revChip, { backgroundColor: r.review ? '#DCFCE7' : '#FEF3C7' }]}>
                <Text style={[st.revText, { color: r.review ? '#15803D' : '#B45309' }]}>{r.review ? `Reviewed · ${REC[r.review.recommendation]}` : 'Review pending'}</Text>
              </View>
            </View>
          </View>
        </TouchableOpacity>
      );
    }
    if (tab === 'notice') {
      return (
        <View style={st.card}>
          <View style={st.row}>
            <Avatar person={{ id: r.employeeId, ...split(r.name), avatarUrl: r.avatarUrl }} size={38} />
            <View style={{ flex: 1 }}>
              <Text style={st.name} numberOfLines={1}>{r.name}</Text>
              <Text style={st.meta} numberOfLines={1}>{r.designation || ''}</Text>
            </View>
            <Text style={[st.left, { color: leftColor(r.daysLeft) }]}>{left(r.daysLeft)}</Text>
          </View>
          <View style={st.stats}>
            <View style={st.stat}><Text style={st.statVal}>{day(r.appliedOn)}</Text><Text style={st.statLbl}>Resigned</Text></View>
            <View style={st.stat}><Text style={st.statVal}>{day(r.lastWorkingDay)}</Text><Text style={st.statLbl}>Last day</Text></View>
            <View style={st.stat}><Text style={st.statVal}>{(r.status || '').replace(/_/g, ' ').toLowerCase()}</Text><Text style={st.statLbl}>Status</Text></View>
          </View>
        </View>
      );
    }
    const s = PIP_STATUS[r.status] || PIP_STATUS.ACTIVE;
    return (
      <TouchableOpacity style={st.card} activeOpacity={0.8} onPress={() => openPip(r.id)}>
        <View style={st.row}>
          <Avatar person={{ id: r.employeeId, ...split(r.name), avatarUrl: r.avatarUrl }} size={38} />
          <View style={{ flex: 1 }}>
            <Text style={st.name} numberOfLines={1}>{r.name}</Text>
            <Text style={st.meta} numberOfLines={1}>{r.reason}</Text>
          </View>
          <View style={[st.pill, { backgroundColor: s[1] }]}><Text style={[st.pillText, { color: s[2] }]}>{s[0]}</Text></View>
        </View>
        <View style={st.stats}>
          <View style={st.stat}><Text style={st.statVal}>{day(r.startDate)}</Text><Text style={st.statLbl}>Start</Text></View>
          <View style={st.stat}><Text style={st.statVal}>{day(r.endDate)}</Text><Text style={st.statLbl}>End</Text></View>
          <View style={st.stat}><Text style={st.statVal}>{r.checkInCount}</Text><Text style={st.statLbl}>Check-ins</Text></View>
        </View>
      </TouchableOpacity>
    );
  };

  return (
    <AppScreen hideHeader>
      {loading ? <ActivityIndicator color="#1373E5" style={{ marginTop: 80 }} /> : (
        <FlatList
          data={error ? [] : rows}
          keyExtractor={(r) => String(r.id ?? r.resignationId ?? r.employeeId)}
          ListHeaderComponent={header}
          contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 40 }}
          keyboardShouldPersistTaps="handled"
          refreshControl={<RefreshControl refreshing={false} onRefresh={load} />}
          ListEmptyComponent={(() => {
            const t = TABS.find((x) => x.k === tab)!;
            const copy = error ? ['Could not load', error] : tab === 'probation'
              ? ['Nobody on probation', 'New joiners appear here until they are confirmed.']
              : tab === 'notice' ? ['Nobody is serving notice', 'People who resign show here with their last working day.']
                : ['No PIPs', 'Performance improvement plans and their check-ins show here.'];
            return (
              <View style={st.emptyCard}>
                <View style={[st.emptyIco, { backgroundColor: t.bg }]}><t.I size={24} color={t.c} /></View>
                <Text style={st.emptyTitle}>{copy[0]}</Text>
                <Text style={st.emptyText}>{copy[1]}</Text>
              </View>
            );
          })()}
          renderItem={renderRow}
        />
      )}

      {/* Probation sheet */}
      <Modal visible={!!prob} transparent animationType="slide" onRequestClose={() => setProb(null)}>
        <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={st.bottom}>
          {prob && (() => {
            const start = prob.joiningDate ? new Date(prob.joiningDate).getTime() : null;
            const end = new Date(prob.endDate).getTime();
            const pct = start && end > start ? Math.min(100, Math.max(0, ((Date.now() - start) / (end - start)) * 100)) : 0;
            const showReviewForm = !prob.review && prob.canReview;
            const onDecision = canManage && sheetTab === 'decision';
            return (
              <View style={st.sheet}>
                <View style={st.grab} />
                <View style={st.pHead}>
                  <Avatar person={{ id: prob.employeeId, ...split(prob.name), avatarUrl: prob.avatarUrl }} size={52} />
                  <View style={{ flex: 1 }}>
                    <Text style={st.pName} numberOfLines={1}>{prob.name}</Text>
                    <Text style={st.meta} numberOfLines={1}>{[prob.designation, prob.department].filter(Boolean).join(' · ')}</Text>
                  </View>
                  <TouchableOpacity style={st.pClose} onPress={() => setProb(null)} hitSlop={8}><X size={18} color="#475569" /></TouchableOpacity>
                </View>

                <View style={st.timeline}>
                  <View style={st.tlRow}>
                    <View><Text style={st.tlKey}>Joined</Text><Text style={st.tlVal}>{day(prob.joiningDate)}</Text></View>
                    <View style={[st.leftPill, { backgroundColor: leftColor(prob.daysLeft) + '1A' }]}><Text style={[st.leftPillText, { color: leftColor(prob.daysLeft) }]}>{left(prob.daysLeft) || '—'}</Text></View>
                    <View style={{ alignItems: 'flex-end' }}><Text style={st.tlKey}>Probation ends</Text><Text style={st.tlVal}>{day(prob.endDate)}</Text></View>
                  </View>
                  <View style={st.bar}><View style={[st.barFill, { width: `${pct}%`, backgroundColor: leftColor(prob.daysLeft) }]} /></View>
                  <Text style={st.meta}>{Math.round(pct)}% done · {prob.extensions || 0} extension{prob.extensions === 1 ? '' : 's'}</Text>
                </View>

                {canManage && (
                  <View style={st.sTabs}>
                    {([['review', 'Review'], ['decision', 'Decision']] as const).map(([k, l]) => (
                      <TouchableOpacity key={k} style={[st.sTab, sheetTab === k && st.sTabOn]} onPress={() => setSheetTab(k)}>
                        <Text style={[st.sTabText, sheetTab === k && st.sTabTextOn]}>{l}</Text>
                      </TouchableOpacity>
                    ))}
                  </View>
                )}

                <ScrollView contentContainerStyle={{ paddingHorizontal: 16, paddingTop: 12, paddingBottom: 20, gap: 12 }} keyboardShouldPersistTaps="handled">
                  {!onDecision && (prob.review ? (
                    <View style={st.block}>
                      <View style={st.row}>
                        <Text style={[st.blockTitle, { flex: 1 }]}>Manager review</Text>
                        <View style={[st.pill, { backgroundColor: '#DCFCE7' }]}><Text style={[st.pillText, { color: '#15803D' }]}>{REC[prob.review.recommendation]}{prob.review.recommendation === 'EXTEND' && prob.review.extendMonths ? ` · ${prob.review.extendMonths} mo` : ''}</Text></View>
                      </View>
                      <Text style={st.meta}>{prob.review.reviewerName} · {day(prob.review.at)} · Rated {RATING[prob.review.rating]}</Text>
                      <Text style={st.body}>{prob.review.comments}</Text>
                    </View>
                  ) : showReviewForm ? (
                    <>
                      <Text style={st.label}>Rating</Text>
                      <Dropdown value={rv.rating} placeholder="Choose a rating" options={[['EXCEEDS', 'Exceeds expectations', '#16A34A'], ['MEETS', 'Meets expectations', '#1373E5'], ['BELOW', 'Below expectations', '#DC2626']]} onChange={(v) => setRv({ ...rv, rating: v })} />
                      <Text style={st.label}>Recommendation</Text>
                      <Dropdown value={rv.recommendation} placeholder="Choose a recommendation" options={[['CONFIRM', 'Confirm'], ['EXTEND', 'Extend probation'], ['NOT_CONFIRM', 'Not confirm']]} onChange={(v) => setRv({ ...rv, recommendation: v })} />
                      {rv.recommendation === 'EXTEND' && (<>
                        <Text style={st.label}>Extend by</Text>
                        <Dropdown value={String(rv.extendMonths)} options={[['1', '1 month'], ['2', '2 months'], ['3', '3 months']]} onChange={(v) => setRv({ ...rv, extendMonths: Number(v) })} />
                      </>)}
                      <TextInput style={st.input} value={rv.comments} onChangeText={(t) => setRv({ ...rv, comments: t })} placeholder="A few lines on their work so far" placeholderTextColor="#94A3B8" multiline />
                    </>
                  ) : (
                    <View style={st.emptyBox}><Text style={st.meta}>No manager review yet.</Text></View>
                  ))}

                  {onDecision && (
                    <View style={st.actList}>
                      <TouchableOpacity style={st.actRow} disabled={busy} onPress={() => confirm(false)}>
                        <View style={[st.actIco, { backgroundColor: '#DCFCE7' }]}><CheckCircle2 size={18} color="#16A34A" /></View>
                        <View style={{ flex: 1 }}><Text style={st.actTitle}>Confirm</Text><Text style={st.meta}>Ends probation, credits leave pro-rata</Text></View>
                        <ChevronRight size={18} color="#94A3B8" />
                      </TouchableOpacity>
                      {prob.employmentCategory !== 'PERMANENT' && (
                        <TouchableOpacity style={st.actRow} disabled={busy} onPress={() => confirm(true)}>
                          <View style={[st.actIco, { backgroundColor: '#EAF2FE' }]}><BadgeCheck size={18} color="#1373E5" /></View>
                          <View style={{ flex: 1 }}><Text style={st.actTitle}>Confirm and make permanent</Text><Text style={st.meta}>Also changes their category to Permanent</Text></View>
                          <ChevronRight size={18} color="#94A3B8" />
                        </TouchableOpacity>
                      )}
                      <View style={[st.actRow, { borderBottomWidth: 0, flexWrap: 'wrap' }]}>
                        <View style={[st.actIco, { backgroundColor: '#FEF3C7' }]}><CalendarPlus size={18} color="#D97706" /></View>
                        <View style={{ flex: 1 }}><Text style={st.actTitle}>Extend probation</Text><Text style={st.meta}>An extension letter is issued</Text></View>
                        <View style={{ width: '100%', paddingLeft: 48, marginTop: 8, flexDirection: 'row', gap: 8, alignItems: 'flex-start' }}>
                          <View style={{ flex: 1 }}><Dropdown value={String(extendMonths)} options={[['1', '1 month'], ['2', '2 months'], ['3', '3 months']]} onChange={(v) => setExtendMonths(Number(v))} /></View>
                          <TouchableOpacity style={st.goBtn} disabled={busy} onPress={extend}><Text style={st.goText}>Extend</Text></TouchableOpacity>
                        </View>
                      </View>
                    </View>
                  )}
                  {onDecision && <Text style={[st.meta, { textAlign: 'center' }]}>To not confirm someone, use the website (it sets the last working day).</Text>}
                </ScrollView>

                {!onDecision && showReviewForm && (
                  <View style={st.foot}>
                    <TouchableOpacity style={[st.primary, (busy || !rv.rating || !rv.recommendation) && { opacity: 0.5 }]} disabled={busy} onPress={submitReview}>
                      {busy ? <ActivityIndicator color="#fff" /> : <Text style={st.primaryText}>Submit review</Text>}
                    </TouchableOpacity>
                  </View>
                )}
              </View>
            );
          })()}
        </KeyboardAvoidingView>
      </Modal>

      {/* PIP sheet */}
      <Modal visible={!!pip} transparent animationType="slide" onRequestClose={() => setPip(null)}>
        <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={st.bottom}>
          {pip && (() => {
            const s = PIP_STATUS[pip.status] || PIP_STATUS.ACTIVE;
            const open = ['ACTIVE', 'EXTENDED'].includes(pip.status);
            return (
              <View style={st.sheet}>
                <View style={st.mHead}>
                  <Avatar person={{ id: pip.employeeId, ...split(pip.name), avatarUrl: pip.avatarUrl }} size={48} />
                  <View style={{ flex: 1 }}>
                    <Text style={st.mName} numberOfLines={1}>{pip.name}</Text>
                    <Text style={st.mSub} numberOfLines={1}>Performance improvement plan</Text>
                    <View style={[st.pill, { backgroundColor: s[1], alignSelf: 'flex-start', marginTop: 6 }]}><Text style={[st.pillText, { color: s[2] }]}>{s[0]}</Text></View>
                  </View>
                  <TouchableOpacity style={st.mClose} onPress={() => setPip(null)}><X size={18} color="#fff" /></TouchableOpacity>
                </View>
                <ScrollView contentContainerStyle={{ padding: 16, gap: 12, paddingBottom: 32 }} keyboardShouldPersistTaps="handled">
                  <View style={st.tiles}>
                    {[['Start', day(pip.startDate)], ['End', day(pip.endDate)], ['Raised by', pip.raisedBy || '—'], ['Acknowledged', pip.acknowledgedAt ? day(pip.acknowledgedAt) : 'Not yet']].map(([k, v]) => (
                      <View key={k} style={st.tile}><Text style={st.tileKey}>{k}</Text><Text style={st.tileVal} numberOfLines={1}>{v}</Text></View>
                    ))}
                  </View>
                  <View style={st.block}>
                    <Text style={st.blockTitle}>Reason</Text>
                    <Text style={st.body}>{pip.reason}</Text>
                    <Text style={[st.blockTitle, { marginTop: 4 }]}>Goals</Text>
                    <Text style={st.body}>{pip.goals}</Text>
                    {!!pip.outcomeNote && (<><Text style={[st.blockTitle, { marginTop: 4 }]}>Outcome</Text><Text style={st.body}>{pip.outcomeNote}</Text></>)}
                  </View>
                  {pip.isMine && !pip.acknowledgedAt && open && (
                    <TouchableOpacity style={[st.primary, busy && { opacity: 0.5 }]} disabled={busy} onPress={acknowledge}><Text style={st.primaryText}>I have read this plan</Text></TouchableOpacity>
                  )}
                  <View style={st.block}>
                    <Text style={st.blockTitle}>Check-ins ({pip.checkIns?.length || 0})</Text>
                    {(pip.checkIns || []).map((c: any) => (
                      <View key={c.id} style={st.checkIn}>
                        <Text style={st.meta}>{c.author || '—'} · {day(c.createdAt)}</Text>
                        <Text style={st.body}>{c.note}</Text>
                      </View>
                    ))}
                    {!pip.checkIns?.length && <Text style={st.meta}>No check-ins yet.</Text>}
                    {pip.canManage && open && (
                      <>
                        <TextInput style={st.input} value={note} onChangeText={setNote} placeholder="Add a check-in note" placeholderTextColor="#94A3B8" multiline />
                        <TouchableOpacity style={[st.secondary, (!note.trim() || busy) && { opacity: 0.5 }]} disabled={!note.trim() || busy} onPress={addCheckIn}><Text style={st.secondaryText}>Add check-in</Text></TouchableOpacity>
                      </>
                    )}
                  </View>
                  {pip.canManage && open && <Text style={st.meta}>Extending, completing or closing a PIP is done on the web.</Text>}
                </ScrollView>
              </View>
            );
          })()}
        </KeyboardAvoidingView>
      </Modal>
    </AppScreen>
  );
}

const st = StyleSheet.create({
  kpis: { flexDirection: 'row', gap: 8, marginTop: 14 },
  tTrack: { flexDirection: 'row', borderRadius: 14, padding: 4, gap: 2, backgroundColor: 'rgba(255,255,255,0.16)' },
  tTab: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, paddingVertical: 9, borderRadius: 10 },
  tTabOn: { backgroundColor: '#FFFFFF', shadowColor: '#0F172A', shadowOpacity: 0.06, shadowRadius: 4, shadowOffset: { width: 0, height: 1 }, elevation: 1 },
  tText: { fontSize: 13, fontWeight: '500', color: '#DBEAFE' },
  tTextOn: { color: '#1373E5', fontWeight: '600' },
  tCount: { minWidth: 18, paddingHorizontal: 5, height: 18, borderRadius: 9, backgroundColor: 'rgba(255,255,255,0.2)', alignItems: 'center', justifyContent: 'center' },
  tCountText: { fontSize: 10.5, fontWeight: '700', color: '#fff' },
  kpi: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 7, backgroundColor: '#fff', borderRadius: 12, borderWidth: 1, borderColor: '#E8EDF4', paddingVertical: 8, paddingHorizontal: 8 },
  kpiIcon: { width: 24, height: 24, borderRadius: 7, alignItems: 'center', justifyContent: 'center' },
  kpiVal: { fontSize: 16, fontWeight: '800', color: '#0F172A', lineHeight: 19 },
  kpiLbl: { fontSize: 10.5, color: '#64748B' },
  search: { flexDirection: 'row', alignItems: 'center', gap: 8, height: 42, borderRadius: 12, borderWidth: 1, borderColor: '#E2E8F0', backgroundColor: '#fff', paddingHorizontal: 12, marginTop: 12 },
  searchInput: { flex: 1, fontSize: 14, color: '#0F172A', padding: 0 },
  web: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 10 },
  webText: { fontSize: 12, color: '#1373E5', fontWeight: '600' },
  count: { fontSize: 12, color: '#64748B', marginVertical: 10 },
  card: { backgroundColor: '#fff', borderRadius: 14, borderWidth: 1, borderColor: '#E8EDF4', padding: 12, marginBottom: 8, gap: 12 },
  daysPill: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 999 },
  daysText: { fontSize: 11, fontWeight: '700' },
  cBar: { height: 5, borderRadius: 3, backgroundColor: '#EEF2F7', overflow: 'hidden' },
  cBarFill: { height: 5, borderRadius: 3 },
  revChip: { paddingHorizontal: 8, paddingVertical: 2, borderRadius: 6 },
  revText: { fontSize: 10.5, fontWeight: '700' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  name: { fontSize: 14, fontWeight: '600', color: '#0F172A' },
  meta: { fontSize: 11.5, color: '#64748B' },
  left: { fontSize: 11.5, fontWeight: '700' },
  pill: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 999 },
  pillText: { fontSize: 10.5, fontWeight: '700' },
  stats: { flexDirection: 'row', backgroundColor: '#F8FAFC', borderRadius: 10, paddingVertical: 8 },
  stat: { flex: 1, alignItems: 'center' },
  statVal: { fontSize: 12.5, fontWeight: '700', color: '#0F172A', textTransform: 'capitalize' },
  statLbl: { fontSize: 10.5, color: '#64748B', marginTop: 1 },
  empty: { alignItems: 'center', gap: 8, paddingVertical: 40 },
  emptyText: { fontSize: 12.5, color: '#64748B', textAlign: 'center', lineHeight: 18, maxWidth: 260 },
  emptyCard: { alignItems: 'center', gap: 8, backgroundColor: '#fff', borderRadius: 16, borderWidth: 1, borderColor: '#E8EDF4', paddingVertical: 32, paddingHorizontal: 20, marginTop: 4 },
  emptyIco: { width: 56, height: 56, borderRadius: 28, alignItems: 'center', justifyContent: 'center', marginBottom: 4 },
  emptyTitle: { fontSize: 15, fontWeight: '700', color: '#0F172A' },
  bottom: { flex: 1, backgroundColor: 'rgba(15,23,42,0.4)', justifyContent: 'flex-end' },
  sheet: { backgroundColor: '#F8FAFC', borderTopLeftRadius: 24, borderTopRightRadius: 24, maxHeight: '92%', overflow: 'hidden' },
  mHead: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 18, backgroundColor: '#1373E5' },
  mName: { color: '#fff', fontSize: 18, fontWeight: '800' },
  mSub: { color: 'rgba(255,255,255,0.85)', fontSize: 12.5, marginTop: 1 },
  mClose: { width: 34, height: 34, borderRadius: 17, backgroundColor: 'rgba(255,255,255,0.18)', alignItems: 'center', justifyContent: 'center', alignSelf: 'flex-start' },
  tiles: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  tile: { width: '48.4%', backgroundColor: '#fff', borderRadius: 14, borderWidth: 1, borderColor: '#E2E8F0', padding: 12, gap: 3 },
  tileKey: { fontSize: 11.5, color: '#64748B' },
  tileVal: { fontSize: 14, fontWeight: '700', color: '#0F172A' },
  block: { backgroundColor: '#fff', borderRadius: 14, borderWidth: 1, borderColor: '#E2E8F0', padding: 14, gap: 8 },
  blockTitle: { fontSize: 13, fontWeight: '800', color: '#0F172A' },
  body: { fontSize: 13.5, color: '#334155', lineHeight: 19 },
  label: { fontSize: 11.5, fontWeight: '600', color: '#64748B', marginTop: 2, marginBottom: -4 },
  segs: { flexDirection: 'row', gap: 8 },
  seg: { flex: 1, height: 38, borderRadius: 10, borderWidth: 1, borderColor: '#E2E8F0', backgroundColor: '#fff', alignItems: 'center', justifyContent: 'center' },
  segOn: { backgroundColor: '#1373E5', borderColor: '#1373E5' },
  segText: { fontSize: 12.5, fontWeight: '600', color: '#334155' },
  segTextOn: { color: '#fff' },
  input: { minHeight: 72, textAlignVertical: 'top', borderWidth: 1, borderColor: '#E2E8F0', borderRadius: 12, paddingHorizontal: 12, paddingVertical: 9, fontSize: 13, color: '#0F172A', backgroundColor: '#fff' },
  primary: { height: 42, borderRadius: 12, backgroundColor: '#1373E5', alignItems: 'center', justifyContent: 'center' },
  primaryText: { color: '#fff', fontWeight: '700', fontSize: 13.5 },
  secondary: { height: 44, borderRadius: 12, backgroundColor: '#F1F5F9', alignItems: 'center', justifyContent: 'center' },
  secondaryText: { color: '#334155', fontWeight: '700' },
  grab: { alignSelf: 'center', width: 40, height: 4, borderRadius: 2, backgroundColor: '#CBD5E1', marginTop: 8 },
  pHead: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingTop: 12, paddingBottom: 4 },
  pName: { fontSize: 16, fontWeight: '800', color: '#0F172A' },
  pClose: { width: 34, height: 34, borderRadius: 17, backgroundColor: '#F1F5F9', alignItems: 'center', justifyContent: 'center' },
  timeline: { marginHorizontal: 16, marginTop: 12, backgroundColor: '#fff', borderRadius: 14, borderWidth: 1, borderColor: '#E2E8F0', padding: 14, gap: 10 },
  tlRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  tlKey: { fontSize: 11, color: '#64748B' },
  tlVal: { fontSize: 13, fontWeight: '700', color: '#0F172A', marginTop: 2 },
  leftPill: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999 },
  leftPillText: { fontSize: 11, fontWeight: '800' },
  bar: { height: 8, borderRadius: 4, backgroundColor: '#EEF2F7', overflow: 'hidden' },
  barFill: { height: 8, borderRadius: 4 },
  sTabs: { flexDirection: 'row', marginHorizontal: 16, marginTop: 12, backgroundColor: '#EEF2F7', borderRadius: 12, padding: 4 },
  sTab: { flex: 1, height: 32, borderRadius: 9, alignItems: 'center', justifyContent: 'center' },
  sTabOn: { backgroundColor: '#fff' },
  sTabText: { fontSize: 12.5, fontWeight: '600', color: '#64748B' },
  sTabTextOn: { color: '#1373E5', fontWeight: '800' },
  rateRow: { flexDirection: 'row', gap: 8 },
  rateCard: { flex: 1, height: 48, borderRadius: 12, borderWidth: 1.5, borderColor: '#E2E8F0', backgroundColor: '#fff', flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 7 },
  dot: { width: 8, height: 8, borderRadius: 4 },
  rateText: { fontSize: 13.5, fontWeight: '700', color: '#334155' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { height: 36, paddingHorizontal: 14, borderRadius: 999, borderWidth: 1, borderColor: '#E2E8F0', backgroundColor: '#fff', justifyContent: 'center' },
  chipOn: { backgroundColor: '#EAF2FE', borderColor: '#1373E5' },
  dd: { height: 40, borderRadius: 10, borderWidth: 1, borderColor: '#E2E8F0', backgroundColor: '#fff', paddingHorizontal: 12, flexDirection: 'row', alignItems: 'center', gap: 8 },
  ddText: { flex: 1, fontSize: 13, color: '#0F172A' },
  ddList: { marginTop: 4, borderRadius: 10, borderWidth: 1, borderColor: '#E2E8F0', backgroundColor: '#fff', overflow: 'hidden' },
  ddItem: { height: 38, paddingHorizontal: 12, flexDirection: 'row', alignItems: 'center', gap: 8 },
  goBtn: { height: 40, paddingHorizontal: 16, borderRadius: 10, backgroundColor: '#D97706', alignItems: 'center', justifyContent: 'center' },
  goText: { color: '#fff', fontWeight: '700', fontSize: 13 },
  chipSm: { height: 34, paddingHorizontal: 11 },
  chipGo: { backgroundColor: '#D97706', borderColor: '#D97706' },
  chipText: { fontSize: 13, fontWeight: '600', color: '#334155' },
  chipTextOn: { color: '#1373E5', fontWeight: '700' },
  emptyBox: { alignItems: 'center', paddingVertical: 24 },
  actList: { backgroundColor: '#fff', borderRadius: 14, borderWidth: 1, borderColor: '#E2E8F0', paddingHorizontal: 14 },
  actRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 11, borderBottomWidth: 1, borderBottomColor: '#F1F5F9' },
  actIco: { width: 32, height: 32, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  actTitle: { fontSize: 13.5, fontWeight: '700', color: '#0F172A' },
  foot: { padding: 16, paddingBottom: 24, backgroundColor: '#fff', borderTopWidth: 1, borderTopColor: '#E2E8F0' },
  checkIn: { borderLeftWidth: 3, borderLeftColor: '#BFDBFE', paddingLeft: 10, gap: 2 },
});
