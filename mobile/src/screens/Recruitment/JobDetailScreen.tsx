import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { View, Text, ScrollView, TouchableOpacity, TextInput, ActivityIndicator, RefreshControl, Share, StyleSheet } from 'react-native';
import { useNavigation, useRoute } from '@react-navigation/native';
import { Briefcase, Clock, IndianRupee, CalendarDays, Flag, Search, X, Share2, ChevronRight, Users } from 'lucide-react-native';
import AppScreen from '../../components/AppScreen';
import BlueHeader from '../../components/BlueHeader';
import { Avatar } from '../../components/PersonSheet';
import { API_URL, apiClient } from '../../api/apiClient';

/** One job (web /recruitment/jobs/:id): facts, stage counts, applicants, description, share link. */
const STAGES: [string, string, string][] = [
  ['ALL', 'All', '#475569'], ['APPLIED', 'Applied', '#1373E5'], ['PHONE_SCREENING', 'Screening', '#7C3AED'],
  ['INTERVIEW', 'Interview', '#D97706'], ['NEGOTIATION', 'Negotiation', '#EA580C'], ['OFFERED', 'Offered', '#0D9488'],
  ['HIRED', 'Hired', '#059669'], ['ONBOARDED', 'Onboarded', '#16A34A'], ['ON_HOLD', 'On hold', '#64748B'], ['REJECTED', 'Rejected', '#E11D48'],
];
const WEB_URL = API_URL.replace(/\/api\/?$/, '');
const day = (d?: string) => (d ? new Date(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '');
const strip = (h?: string) => (h || '').replace(/<\/(p|li|h\d|div)>/gi, '\n').replace(/<li>/gi, '• ').replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/\n{3,}/g, '\n\n').trim();
const questions = (q: any): string[] => { if (!q) return []; if (Array.isArray(q)) return q.map((x) => (typeof x === 'string' ? x : x?.question || x?.text)).filter(Boolean); try { return questions(JSON.parse(q)); } catch { return String(q).split('\n').filter(Boolean); } };

export default function JobDetailScreen() {
  const navigation = useNavigation<any>();
  const { jobId } = useRoute<any>().params || {};
  const [job, setJob] = useState<any>(null);
  const [apps, setApps] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [stage, setStage] = useState('ALL');
  const [q, setQ] = useState('');
  const [more, setMore] = useState(false);

  const load = useCallback(async () => {
    setError('');
    try {
      const [j, a] = await Promise.all([apiClient.get(`/recruitment/jobs/${jobId}/detail`), apiClient.get('/recruitment/applications', { params: { jobId } })]);
      setJob(j.data); setApps(a.data || []);
    } catch (e: any) { setError(e?.response?.data?.message || 'Could not load this job.'); }
    finally { setLoading(false); }
  }, [jobId]);
  useEffect(() => { load(); }, [load]);

  const counts = useMemo(() => { const m: Record<string, number> = { ALL: apps.length }; apps.forEach((a) => { m[a.status] = (m[a.status] || 0) + 1; }); return m; }, [apps]);
  const shown = apps.filter((a) => (stage === 'ALL' || a.status === stage) && (!q.trim() || [a.fullName, a.email, a.phone].some((x) => String(x || '').toLowerCase().includes(q.trim().toLowerCase()))));
  const share = () => Share.share({ message: `${job?.title} — apply here: ${WEB_URL}/careers?job=${jobId}` });
  const desc = strip(job?.descriptionHtml || job?.description);
  const qs = questions(job?.screeningQuestions);
  const r = job?.recruiter;

  return (
    <AppScreen hideHeader>
      <ScrollView contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 40 }} refreshControl={<RefreshControl refreshing={false} onRefresh={load} />} keyboardShouldPersistTaps="handled">
        <BlueHeader back crumb="Recruitment · Job postings" title={job?.title || 'Job'} longTitle subtitle={job ? [job.department?.name, job.branch?.name].filter(Boolean).join(' · ') || 'No department' : ''} overlap={false}>
          {!!job && (
            <View style={{ flexDirection: 'row', gap: 8, marginBottom: 4 }}>
              <View style={st.hChip}><Text style={st.hChipText}>{job.status || 'Open'}</Text></View>
              {!!job.type && <View style={st.hChip}><Text style={st.hChipText}>{job.type}</Text></View>}
              <View style={{ flex: 1 }} />
              <TouchableOpacity style={st.hBtn} onPress={share}><Share2 size={14} color="#1373E5" /><Text style={st.hBtnText}>Share</Text></TouchableOpacity>
            </View>
          )}
        </BlueHeader>
        {loading ? <ActivityIndicator color="#1373E5" style={{ marginTop: 40 }} /> : error ? <Text style={st.emptyText}>{error}</Text> : (
          <>
            <View style={st.card}>
              {[
                [Clock, 'Experience', job.experienceYears],
                [IndianRupee, 'Salary', job.minSalary || job.maxSalary ? `₹${(job.minSalary || 0).toLocaleString('en-IN')} – ₹${(job.maxSalary || 0).toLocaleString('en-IN')}` : null],
                [Users, 'Openings', job.openings ?? job.totalOpenings],
                [CalendarDays, 'Posted', day(job.createdAt)],
                [Flag, 'Closes', job.endDate ? day(job.endDate) : 'No closing date'],
              ].filter(([, , v]) => v != null && v !== '').map(([I, l, v]: any) => (
                <View key={l} style={st.fact}><I size={14} color="#64748B" /><Text style={st.factL}>{l}</Text><Text style={st.factV}>{String(v)}</Text></View>
              ))}
              {!!r && (
                <View style={st.fact}>
                  <Avatar person={{ id: r.id || 0, firstName: r.firstName, lastName: r.lastName, avatarUrl: r.avatarUrl }} size={20} />
                  <Text style={st.factL}>Posted by</Text><Text style={st.factV}>{`${r.firstName} ${r.lastName || ''}`.trim()}</Text>
                </View>
              )}
            </View>

            {!!desc && (
              <View style={st.card}>
                <Text style={st.section}>Job description</Text>
                <Text style={st.body} numberOfLines={more ? undefined : 6}>{desc}</Text>
                <TouchableOpacity onPress={() => setMore(!more)}><Text style={st.link}>{more ? 'Show less' : 'Read more'}</Text></TouchableOpacity>
                {qs.length > 0 && <Text style={[st.section, { marginTop: 6 }]}>Application questions</Text>}
                {qs.map((x, i) => <Text key={i} style={st.body}>{i + 1}. {x}</Text>)}
              </View>
            )}

            <Text style={[st.section, { marginTop: 8 }]}>Applicants</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6, paddingVertical: 8 }}>
              {STAGES.filter(([k]) => k === 'ALL' || counts[k]).map(([k, l, c]) => (
                <TouchableOpacity key={k} style={[st.chip, stage === k && { backgroundColor: c, borderColor: c }]} onPress={() => setStage(k)}>
                  <Text style={[st.chipText, stage === k && { color: '#fff' }]}>{l} {counts[k] || 0}</Text>
                </TouchableOpacity>
              ))}
            </ScrollView>
            <View style={st.search}>
              <Search size={15} color="#94A3B8" />
              <TextInput style={st.searchInput} value={q} onChangeText={setQ} placeholder="Name, email or phone" placeholderTextColor="#94A3B8" />
              {!!q && <TouchableOpacity hitSlop={8} onPress={() => setQ('')}><X size={15} color="#94A3B8" /></TouchableOpacity>}
            </View>
            {shown.length === 0 ? <Text style={[st.emptyText, { marginTop: 24 }]}>No candidates here.</Text> : shown.map((a) => {
              const s = STAGES.find(([k]) => k === a.status) || STAGES[1];
              const [firstName, ...rest] = (a.fullName || '').split(' ');
              return (
                <TouchableOpacity key={a.id} style={[st.card, st.row]} activeOpacity={0.8} onPress={() => navigation.navigate('Candidates', { jobId, jobTitle: job.title, openApplicationId: a.id })}>
                  <Avatar person={{ id: a.id, firstName, lastName: rest.join(' '), avatarUrl: a.photoUrl }} size={38} />
                  <View style={{ flex: 1 }}>
                    <Text style={st.name} numberOfLines={1}>{a.fullName}</Text>
                    <Text style={st.meta} numberOfLines={1}>{[a.email, a.createdAt && `Applied ${day(a.createdAt)}`].filter(Boolean).join(' · ')}</Text>
                  </View>
                  <View style={[st.pill, { backgroundColor: s[2] + '1A' }]}><Text style={[st.pillText, { color: s[2] }]}>{s[1]}</Text></View>
                  <ChevronRight size={15} color="#CBD5E1" />
                </TouchableOpacity>
              );
            })}
          </>
        )}
      </ScrollView>
    </AppScreen>
  );
}

const st = StyleSheet.create({
  hChip: { backgroundColor: 'rgba(255,255,255,0.2)', borderRadius: 999, paddingHorizontal: 10, height: 28, justifyContent: 'center' },
  hChipText: { color: '#fff', fontSize: 12, fontWeight: '600' },
  hBtn: { flexDirection: 'row', alignItems: 'center', gap: 5, backgroundColor: '#fff', borderRadius: 999, paddingHorizontal: 12, height: 30 },
  hBtnText: { color: '#1373E5', fontSize: 12.5, fontWeight: '600' },
  card: { backgroundColor: '#fff', borderRadius: 14, borderWidth: 1, borderColor: '#E8EDF4', padding: 12, marginTop: 10, gap: 8 },
  fact: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  factL: { fontSize: 12.5, color: '#64748B', width: 82 },
  factV: { flex: 1, fontSize: 13, color: '#0F172A', fontWeight: '500' },
  section: { fontSize: 14, fontWeight: '700', color: '#0F172A' },
  body: { fontSize: 13, color: '#334155', lineHeight: 19 },
  link: { fontSize: 12.5, color: '#1373E5', fontWeight: '600' },
  chip: { height: 30, paddingHorizontal: 11, borderRadius: 999, backgroundColor: '#fff', borderWidth: 1, borderColor: '#E2E8F0', justifyContent: 'center' },
  chipText: { fontSize: 12, fontWeight: '600', color: '#475569' },
  search: { flexDirection: 'row', alignItems: 'center', gap: 8, height: 42, borderRadius: 12, borderWidth: 1, borderColor: '#E2E8F0', backgroundColor: '#fff', paddingHorizontal: 12 },
  searchInput: { flex: 1, fontSize: 14, color: '#0F172A', padding: 0 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  name: { fontSize: 14, fontWeight: '600', color: '#0F172A' },
  meta: { fontSize: 11.5, color: '#64748B' },
  pill: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 999 },
  pillText: { fontSize: 10.5, fontWeight: '600' },
  emptyText: { fontSize: 13, color: '#64748B', textAlign: 'center' },
});
