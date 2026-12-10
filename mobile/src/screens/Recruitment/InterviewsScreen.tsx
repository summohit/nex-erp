import React, { useCallback, useMemo, useState } from 'react';
import { useFocusEffect } from '@react-navigation/native';
import {
  View, Text, StyleSheet, FlatList, TouchableOpacity, ActivityIndicator, RefreshControl, TextInput, Modal, ScrollView,
  Alert, KeyboardAvoidingView, Platform, Linking,
} from 'react-native';
import { Search, X, Star, Phone, Mail, FileText, Video, Trash2, Calendar, Clock, Timer, User as UserIcon } from 'lucide-react-native';
import AppScreen from '../../components/AppScreen';
import ScheduleInterviewSheet from './ScheduleInterviewSheet';
import BlueHeader from '../../components/BlueHeader';
import AttendanceChips from '../../components/AttendanceChips';
import { apiClient } from '../../api/apiClient';
import { Avatar } from '../../components/PersonSheet';
import { useAuthStore } from '../../store/authStore';
import { theme } from '../../theme/theme';

/**
 * Interviews, as on the web: interviewers see the interviews assigned to them,
 * HR and admins see all. Tap one to rate it and write feedback (the web's
 * quick tags included). HR and admins can also cancel or delete. The server
 * lets an interviewer change only their own interview's outcome.
 */
type Bucket = 'UPCOMING' | 'NEEDS_REVIEW' | 'COMPLETED' | 'CANCELLED';
const BUCKETS: { key: Bucket; label: string; color: string; bg: string }[] = [
  { key: 'UPCOMING', label: 'Scheduled', color: '#1D4ED8', bg: '#EFF6FF' },
  { key: 'NEEDS_REVIEW', label: 'Needs feedback', color: '#B45309', bg: '#FFFBEB' },
  { key: 'COMPLETED', label: 'Completed', color: '#047857', bg: '#ECFDF5' },
  { key: 'CANCELLED', label: 'Cancelled', color: '#64748B', bg: '#F1F5F9' },
];
const TAGS = ['Strong Technical Knowledge', 'Clear Communication', 'Relevant Domain Experience', 'Good Problem Solver', 'Culture & Values Alignment', 'Lacks Core Experience', 'Strong Hire'];
// Same rule as the web: rated or completed = completed; past and unrated = needs feedback.
const bucketOf = (i: any): Bucket =>
  i.status === 'CANCELLED' ? 'CANCELLED' : i.status === 'COMPLETED' || i.rating ? 'COMPLETED' : new Date(i.scheduledAt) >= new Date() ? 'UPCOMING' : 'NEEDS_REVIEW';
const when = (d?: string) => (d ? new Date(d).toLocaleString('en-IN', { weekday: 'short', day: '2-digit', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' }) : '');
const errMsg = (e: any) => { const m = e?.response?.data?.message; return Array.isArray(m) ? m.join('\n') : m || 'Please try again.'; };
const splitName = (n: string) => { const [firstName, ...r] = (n || '').split(' '); return { firstName, lastName: r.join(' ') }; };

export default function InterviewsScreen() {
  const role = useAuthStore((s) => s.user?.role) || '';
  const isHr = ['SUPERADMIN', 'ADMIN', 'HR'].includes(role);
  const [list, setList] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [denied, setDenied] = useState(false);
  const [bucket, setBucket] = useState<Bucket>('UPCOMING');
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState<any | null>(null);
  const [rating, setRating] = useState(0);
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [schedOpen, setSchedOpen] = useState(false);
  // Assign interviewer (web: "Assign interviewer" on a row): HR picks someone else.
  const [assigning, setAssigning] = useState(false);
  const [people, setPeople] = useState<any[]>([]);
  const [pq, setPq] = useState('');
  const startAssign = async () => {
    setAssigning(true); setPq('');
    if (!people.length) { const { data } = await apiClient.get('/employees/basic-list').catch(() => ({ data: [] })); setPeople((data || []).filter((e: any) => e?.user?.status !== 'SUSPENDED')); }
  };
  const assign = async (e: any) => {
    try {
      await apiClient.put(`/recruitment/applications/interviews/${open.id}`, { interviewerId: e.id });
      setOpen({ ...open, interviewerId: e.id, interviewer: e }); setAssigning(false); load();
    } catch (err) { Alert.alert('Could not assign', errMsg(err)); }
  };

  const load = useCallback(async () => {
    try {
      const { data } = await apiClient.get('/recruitment/applications/my-interviews');
      const rows = data || [];
      setList(rows);
      setDenied(false);
      setBucket((cur) => (rows.some((i: any) => bucketOf(i) === cur) ? cur : rows.some((i: any) => bucketOf(i) === 'NEEDS_REVIEW') ? 'NEEDS_REVIEW' : cur));
    } catch (e: any) {
      if (e?.response?.status === 403) setDenied(true);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useFocusEffect(useCallback(() => { load(); }, [load]));

  const counts = useMemo(() => Object.fromEntries(BUCKETS.map((b) => [b.key, list.filter((i) => bucketOf(i) === b.key).length])) as Record<Bucket, number>, [list]);
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    const rows = list.filter((i) => bucketOf(i) === bucket &&
      (!q || `${i.application?.fullName || ''} ${i.application?.job?.title || ''} ${i.title} ${i.interviewer?.firstName || ''}`.toLowerCase().includes(q)));
    return bucket === 'UPCOMING' ? rows : [...rows].reverse();
  }, [list, bucket, query]);

  const openOne = (i: any) => { setOpen(i); setRating(i.rating || 0); setNotes(i.feedback || ''); };
  const addTag = (t: string) => setNotes((n) => (n.trim() ? `${n.trim()}\n• ${t}` : `• ${t}`));

  const save = async () => {
    if (!open || !rating) return;
    setSaving(true);
    try {
      await apiClient.put(`/recruitment/applications/interviews/${open.id}`, { rating, feedback: notes, status: 'COMPLETED' });
      setOpen(null);
      load();
    } catch (e) { Alert.alert('Could not save feedback', errMsg(e)); } finally { setSaving(false); }
  };

  const cancel = () => open && Alert.alert('Cancel interview?', `${open.title} with ${open.application?.fullName}`, [
    { text: 'Keep', style: 'cancel' },
    { text: 'Cancel it', style: 'destructive', onPress: async () => {
      try { await apiClient.put(`/recruitment/applications/interviews/${open.id}`, { status: 'CANCELLED' }); setOpen(null); load(); } catch (e) { Alert.alert('Could not cancel', errMsg(e)); }
    } },
  ]);

  const remove = () => open && Alert.alert('Delete interview?', 'It is removed from the candidate too.', [
    { text: 'Keep', style: 'cancel' },
    { text: 'Delete', style: 'destructive', onPress: async () => {
      try { await apiClient.delete(`/recruitment/applications/interviews/${open.id}`); setOpen(null); load(); } catch (e) { Alert.alert('Could not delete', errMsg(e)); }
    } },
  ]);

  if (denied) {
    return <AppScreen showBack title="Interviews"><Text style={styles.empty}>Interviews are for interviewers, HR and administrators.</Text></AppScreen>;
  }

  const header = (
    <View style={{ gap: 10, marginBottom: 6 }}>
      <View style={styles.kpis}>
        {BUCKETS.map((b) => (
          <TouchableOpacity key={b.key} style={[styles.kpi, { backgroundColor: b.bg }, bucket === b.key && { borderColor: b.color }]} onPress={() => setBucket(b.key)}>
            <Text style={[styles.kpiNum, { color: b.color }]}>{counts[b.key]}</Text>
            <Text style={[styles.kpiLabel, { color: b.color }]} numberOfLines={1}>{b.label}</Text>
          </TouchableOpacity>
        ))}
      </View>
      {isHr && (
        <TouchableOpacity style={styles.schedBtn} onPress={() => setSchedOpen(true)} activeOpacity={0.85}>
          <Text style={styles.schedText}>+ Schedule interview</Text>
        </TouchableOpacity>
      )}
      <View style={styles.search}>
        <Search size={16} color="#94A3B8" />
        <TextInput style={styles.searchInput} value={query} onChangeText={setQuery} placeholder="Search candidate, job, interviewer" placeholderTextColor="#94A3B8" autoCorrect={false} clearButtonMode="while-editing" />
      </View>
    </View>
  );

  const a = open?.application;

  return (
    <AppScreen hideHeader>
      <View style={{ paddingHorizontal: 16 }}>
        <BlueHeader back crumb="Recruitment" title="Interviews" subtitle={`${counts.UPCOMING} scheduled · ${counts.NEEDS_REVIEW} need feedback`} overlap={false}>
          <View style={{ marginBottom: 4 }}><AttendanceChips group="recruitment" active="/recruitment/interviews" /></View>
        </BlueHeader>
      </View>
      {loading ? <ActivityIndicator style={{ marginTop: 40 }} color={theme.colors.primary} /> : (
        <FlatList
          data={shown}
          keyExtractor={(i) => String(i.id)}
          ListHeaderComponent={header}
          contentContainerStyle={styles.list}
          keyboardShouldPersistTaps="handled"
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); load(); }} />}
          ListEmptyComponent={<Text style={styles.empty}>Nothing here.</Text>}
          renderItem={({ item: i }) => (
            <TouchableOpacity style={styles.card} onPress={() => openOne(i)} activeOpacity={0.85}>
              <Avatar person={{ id: i.application?.id, ...splitName(i.application?.fullName), avatarUrl: i.application?.photoUrl }} size={42} />
              <View style={{ flex: 1, gap: 2 }}>
                <Text style={styles.name} numberOfLines={1}>{i.application?.fullName}</Text>
                <Text style={styles.sub} numberOfLines={1}>{i.title} · {i.application?.job?.title}</Text>
                <Text style={styles.sub}>{when(i.scheduledAt)} · {i.durationMins || 45} min</Text>
                {isHr && i.interviewer && <Text style={styles.tiny}>with {i.interviewer.firstName} {i.interviewer.lastName || ''}</Text>}
              </View>
              {i.rating ? <Text style={styles.stars}>{'★'.repeat(i.rating)}</Text> : null}
            </TouchableOpacity>
          )}
        />
      )}

      <Modal visible={!!open} transparent animationType="slide" onRequestClose={() => setOpen(null)}>
        <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={styles.bottom}>
          {open && (() => {
            const s0 = new Date(open.scheduledAt); const mins = open.durationMins || 30;
            const e0 = new Date(s0.getTime() + mins * 60000);
            const tm = (d: Date) => d.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', hour12: true });
            const iv = open.interviewer;
            const b = bucketOf(open);
            const st = ({ UPCOMING: ['Scheduled', '#DBEAFE', '#1D4ED8'], NEEDS_REVIEW: ['Needs feedback', '#FEF3C7', '#B45309'], COMPLETED: ['Completed', '#DCFCE7', '#15803D'], CANCELLED: ['Cancelled', '#E2E8F0', '#475569'] } as any)[b];
            const initials = (a?.fullName || '?').split(' ').filter(Boolean).slice(0, 2).map((w: string) => w.charAt(0).toUpperCase()).join('');
            const tiles: [any, string, string][] = [
              [Calendar, 'Date', s0.toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' })],
              [Clock, 'Time', `${tm(s0)} – ${tm(e0)}`],
              [UserIcon, 'Interviewer', iv ? `${iv.firstName} ${iv.lastName || ''}`.trim() : 'Not assigned'],
              [Timer, 'Length', mins >= 60 && mins % 60 === 0 ? `${mins / 60} hr` : `${mins} min`],
            ];
            const acts: [any, string, string, string | null][] = [
              [Video, 'Join', '#1373E5', open.locationUrl || null],
              [FileText, 'Resume', '#4F46E5', a?.resumeUrl || null],
              [Phone, 'Call', '#059669', a?.phone ? `tel:${a.phone}` : null],
              [Mail, 'Email', '#0EA5E9', a?.email ? `mailto:${a.email}` : null],
            ];
            const canFeedback = open.status !== 'CANCELLED';
            const canManage = isHr && open.status !== 'CANCELLED' && b !== 'COMPLETED';
            return (
              <View style={styles.sheet}>
                <View style={styles.mHead}>
                  <View style={styles.mAvatar}><Text style={styles.mAvatarText}>{initials}</Text></View>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.mName} numberOfLines={1}>{a?.fullName}</Text>
                    <Text style={styles.mSub} numberOfLines={1}>{a?.job?.title}{a?.experienceYears ? ` · ${a.experienceYears} yrs` : ''}</Text>
                    <View style={[styles.mPill, { backgroundColor: st[1] }]}><Text style={[styles.mPillText, { color: st[2] }]}>{st[0]}</Text></View>
                  </View>
                  <TouchableOpacity style={styles.mClose} onPress={() => setOpen(null)}><X size={18} color="#fff" /></TouchableOpacity>
                </View>
                <ScrollView contentContainerStyle={{ padding: 16, gap: 14, paddingBottom: 24 }} keyboardShouldPersistTaps="handled">
                  <Text style={styles.mRound} numberOfLines={2}>{open.title}</Text>
                  <View style={styles.tiles}>
                    {tiles.map(([I, k, v]) => (
                      <View key={k} style={styles.tile}>
                        <View style={styles.tileIcon}><I size={16} color="#1373E5" /></View>
                        <Text style={styles.tileKey}>{k}</Text>
                        <Text style={styles.tileVal} numberOfLines={1}>{v}</Text>
                      </View>
                    ))}
                  </View>
                  <View style={styles.acts}>
                    {acts.map(([I, l, c, url]) => (
                      <TouchableOpacity key={l} style={[styles.act, !url && { opacity: 0.35 }]} disabled={!url} onPress={() => url && Linking.openURL(url)}>
                        <View style={[styles.actIcon, { backgroundColor: c + '1A' }]}><I size={19} color={c} /></View>
                        <Text style={styles.actText}>{l}</Text>
                      </TouchableOpacity>
                    ))}
                  </View>

                  {canFeedback && (
                    <View style={styles.block}>
                      <Text style={styles.blockTitle}>Rating</Text>
                      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                        <View style={{ flexDirection: 'row', gap: 8 }}>
                          {[1, 2, 3, 4, 5].map((n) => (
                            <TouchableOpacity key={n} onPress={() => setRating(n)} hitSlop={6}>
                              <Star size={30} color={n <= rating ? '#F59E0B' : '#CBD5E1'} fill={n <= rating ? '#F59E0B' : 'transparent'} />
                            </TouchableOpacity>
                          ))}
                        </View>
                        <Text style={styles.rateWord}>{['Tap to rate', 'Poor', 'Fair', 'Good', 'Very good', 'Excellent'][rating]}</Text>
                      </View>
                      <Text style={[styles.blockTitle, { marginTop: 6 }]}>Feedback</Text>
                      <View style={styles.tags}>
                        {TAGS.map((t) => {
                          const on = notes.includes(t);
                          return (
                            <TouchableOpacity key={t} style={[styles.tag, on && styles.tagOn]} onPress={() => on ? setNotes((n) => n.split('\n').filter((l) => !l.includes(t)).join('\n')) : addTag(t)}>
                              <Text style={[styles.tagText, on && { color: '#1373E5' }]}>{on ? '✓ ' : ''}{t}</Text>
                            </TouchableOpacity>
                          );
                        })}
                      </View>
                      <TextInput style={[styles.input, { minHeight: 96, textAlignVertical: 'top' }]} value={notes} onChangeText={setNotes} placeholder="How did it go?" placeholderTextColor="#94A3B8" multiline />
                    </View>
                  )}

                  {canManage && assigning && (
                    <View style={[styles.block, { gap: 6 }]}>
                      <View style={styles.search}>
                        <Search size={16} color="#94A3B8" />
                        <TextInput autoFocus style={styles.searchInput} value={pq} onChangeText={setPq} placeholder="Search interviewer" placeholderTextColor="#94A3B8" />
                        <TouchableOpacity onPress={() => setAssigning(false)}><X size={18} color="#64748B" /></TouchableOpacity>
                      </View>
                      {people.filter((e) => `${e.firstName} ${e.lastName || ''} ${e.employeeCode || ''}`.toLowerCase().includes(pq.trim().toLowerCase())).slice(0, 30).map((e) => (
                        <TouchableOpacity key={e.id} style={styles.personRow} onPress={() => assign(e)}>
                          <Avatar person={e} size={30} />
                          <View style={{ flex: 1 }}>
                            <Text style={{ fontSize: 14, color: '#0F172A', fontWeight: '500' }}>{`${e.firstName} ${e.lastName || ''}`.trim()}</Text>
                            <Text style={{ fontSize: 11.5, color: '#64748B' }}>{e.designation?.name || e.department?.name || ''}</Text>
                          </View>
                          {e.id === open.interviewerId && <Text style={{ fontSize: 11.5, color: '#1373E5', fontWeight: '600' }}>Current</Text>}
                        </TouchableOpacity>
                      ))}
                    </View>
                  )}

                  {isHr && (
                    <View style={styles.links}>
                      {canManage && <TouchableOpacity style={styles.link} onPress={startAssign}><UserIcon size={15} color="#334155" /><Text style={styles.linkText}>Reassign</Text></TouchableOpacity>}
                      {canManage && <TouchableOpacity style={styles.link} onPress={cancel}><X size={15} color="#334155" /><Text style={styles.linkText}>Cancel</Text></TouchableOpacity>}
                      <TouchableOpacity style={styles.link} onPress={remove}><Trash2 size={15} color="#DC2626" /><Text style={[styles.linkText, { color: '#DC2626' }]}>Delete</Text></TouchableOpacity>
                    </View>
                  )}
                </ScrollView>
                {canFeedback && (
                  <View style={styles.mFoot}>
                    <TouchableOpacity style={[styles.submit, (!rating || saving) && { opacity: 0.5 }]} disabled={!rating || saving} onPress={save}>
                      {saving ? <ActivityIndicator color="#fff" /> : <Text style={styles.primaryText}>{rating ? 'Save feedback' : 'Rate to save feedback'}</Text>}
                    </TouchableOpacity>
                  </View>
                )}
              </View>
            );
          })()}
        </KeyboardAvoidingView>
      </Modal>
      <ScheduleInterviewSheet visible={schedOpen} onClose={() => setSchedOpen(false)} onDone={() => { setSchedOpen(false); setBucket('UPCOMING'); load(); }} />
    </AppScreen>
  );
}

const styles = StyleSheet.create({
  list: { padding: 16, paddingBottom: 120, gap: 8 },
  schedBtn: { height: 42, borderRadius: 12, backgroundColor: '#1373E5', alignItems: 'center', justifyContent: 'center' },
  schedText: { color: '#fff', fontSize: 14, fontWeight: '600' },
  personRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 8 },
  kpis: { flexDirection: 'row', gap: 6 },
  kpi: { flex: 1, borderRadius: 12, paddingVertical: 9, paddingHorizontal: 2, alignItems: 'center', borderWidth: 1.5, borderColor: 'transparent' },
  kpiNum: { fontSize: 18, fontWeight: '800' },
  kpiLabel: { fontSize: 10, fontWeight: '700' },
  search: { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: '#fff', borderWidth: 1, borderColor: '#E2E8F0', borderRadius: 12, paddingHorizontal: 12, height: 42 },
  searchInput: { flex: 1, fontSize: 14, color: '#0F172A', paddingVertical: 0 },
  card: { flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: '#fff', borderRadius: 14, borderWidth: 1, borderColor: '#E2E8F0', padding: 12 },
  name: { fontSize: 14, fontWeight: '800', color: '#0F172A' },
  sub: { fontSize: 12, color: '#64748B' },
  tiny: { fontSize: 11, color: '#94A3B8' },
  stars: { fontSize: 13, color: '#F59E0B' },
  empty: { textAlign: 'center', color: theme.colors.textSecondary, marginTop: 30, paddingHorizontal: 24 },
  bottom: { flex: 1, backgroundColor: 'rgba(15,23,42,0.4)', justifyContent: 'flex-end' },
  sheet: { backgroundColor: '#F8FAFC', borderTopLeftRadius: 24, borderTopRightRadius: 24, maxHeight: '92%', overflow: 'hidden' },
  mHead: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 18, paddingTop: 20, backgroundColor: '#1373E5' },
  mAvatar: { width: 52, height: 52, borderRadius: 26, backgroundColor: 'rgba(255,255,255,0.2)', borderWidth: 2, borderColor: 'rgba(255,255,255,0.5)', alignItems: 'center', justifyContent: 'center' },
  mAvatarText: { color: '#fff', fontSize: 18, fontWeight: '800' },
  mName: { color: '#fff', fontSize: 18, fontWeight: '800' },
  mSub: { color: 'rgba(255,255,255,0.85)', fontSize: 12.5, marginTop: 1 },
  mPill: { alignSelf: 'flex-start', borderRadius: 999, paddingHorizontal: 9, paddingVertical: 3, marginTop: 6 },
  mPillText: { fontSize: 11, fontWeight: '800' },
  mClose: { width: 34, height: 34, borderRadius: 17, backgroundColor: 'rgba(255,255,255,0.18)', alignItems: 'center', justifyContent: 'center', alignSelf: 'flex-start' },
  mRound: { fontSize: 14, fontWeight: '700', color: '#0F172A' },
  tiles: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  tile: { width: '48.4%', backgroundColor: '#fff', borderRadius: 14, borderWidth: 1, borderColor: '#E2E8F0', padding: 12, gap: 3 },
  tileIcon: { width: 30, height: 30, borderRadius: 9, backgroundColor: '#EFF6FF', alignItems: 'center', justifyContent: 'center', marginBottom: 4 },
  tileKey: { fontSize: 11.5, color: '#64748B' },
  tileVal: { fontSize: 14, fontWeight: '700', color: '#0F172A' },
  acts: { flexDirection: 'row', justifyContent: 'space-between', backgroundColor: '#fff', borderRadius: 14, borderWidth: 1, borderColor: '#E2E8F0', paddingVertical: 12, paddingHorizontal: 8 },
  act: { flex: 1, alignItems: 'center', gap: 5 },
  actIcon: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  actText: { fontSize: 12, fontWeight: '600', color: '#334155' },
  block: { backgroundColor: '#fff', borderRadius: 14, borderWidth: 1, borderColor: '#E2E8F0', padding: 14, gap: 10 },
  blockTitle: { fontSize: 13, fontWeight: '800', color: '#0F172A' },
  rateWord: { fontSize: 12.5, fontWeight: '700', color: '#B45309' },
  tagOn: { backgroundColor: '#EFF6FF', borderColor: '#BFDBFE' },
  links: { flexDirection: 'row', justifyContent: 'center', gap: 10 },
  link: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 14, height: 38, borderRadius: 10, backgroundColor: '#fff', borderWidth: 1, borderColor: '#E2E8F0' },
  linkText: { fontSize: 13, fontWeight: '700', color: '#334155' },
  mFoot: { padding: 16, paddingBottom: 26, backgroundColor: '#fff', borderTopWidth: 1, borderTopColor: '#E2E8F0' },
  sheetHead: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 16, borderBottomWidth: 1, borderBottomColor: '#F1F5F9' },
  sheetTitle: { fontSize: 16, fontWeight: '800', color: '#0F172A' },
  contact: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  cBtn: { flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 12, height: 36, borderRadius: 10, backgroundColor: '#F8FAFC', borderWidth: 1, borderColor: '#E2E8F0' },
  cText: { fontSize: 13, fontWeight: '700', color: '#334155' },
  section: { fontSize: 11, fontWeight: '800', color: '#64748B', letterSpacing: 0.6 },
  tags: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  tag: { paddingHorizontal: 11, paddingVertical: 7, borderRadius: 999, backgroundColor: '#F1F5F9', borderWidth: 1, borderColor: '#F1F5F9' },
  tagText: { fontSize: 12, fontWeight: '600', color: '#334155' },
  input: { borderWidth: 1, borderColor: '#E2E8F0', borderRadius: 12, paddingHorizontal: 12, paddingVertical: 11, fontSize: 14, color: '#0F172A', backgroundColor: '#F8FAFC' },
  submit: { height: 48, borderRadius: 12, backgroundColor: '#1373E5', alignItems: 'center', justifyContent: 'center' },
  primaryText: { color: '#fff', fontWeight: '800', fontSize: 14 },
  secondary: { height: 44, borderRadius: 12, backgroundColor: '#F1F5F9', alignItems: 'center', justifyContent: 'center' },
  secondaryText: { color: '#334155', fontWeight: '700' },
  danger: { flexDirection: 'row', gap: 6, height: 44, borderRadius: 12, backgroundColor: '#FEF2F2', borderWidth: 1, borderColor: '#FECACA', alignItems: 'center', justifyContent: 'center' },
  dangerText: { color: '#B91C1C', fontWeight: '800' },
});
