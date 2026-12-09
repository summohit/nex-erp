import React, { useEffect, useMemo, useState } from 'react';
import { View, Text, Modal, TouchableOpacity, TextInput, ScrollView, ActivityIndicator, KeyboardAvoidingView, Platform, StyleSheet } from 'react-native';
import DateTimePicker from '@react-native-community/datetimepicker';
import { X, ChevronDown, Check, Search, CalendarDays, Clock, CalendarPlus } from 'lucide-react-native';
import { apiClient } from '../../api/apiClient';
import { Avatar } from '../../components/PersonSheet';

/**
 * Schedule an interview, the web's form (points 7, 12–14):
 * Job → Candidate → Interviewer → Round, type, start, length (ends at …),
 * reminders, meeting link and comments. Pass `application` to skip the
 * job and candidate pickers (from a candidate's details).
 */
const DURATIONS = [30, 40, 60];
const REMINDERS = [[15, '15 min'], [30, '30 min'], [60, '1 hr'], [120, '2 hr'], [600, '10 hr'], [1440, '1 day']] as const;
const FALLBACK_ROUNDS = ['HR Round', 'Technical Round 1', 'Technical Round 2', 'Managerial Round', 'Final Round'];
const TYPES = [['VIDEO', 'Video'], ['PHONE', 'Phone'], ['IN_PERSON', 'In person'], ['OTHER', 'Other']] as const;
const durLabel = (m: number) => { const h = Math.floor(m / 60), r = m % 60; return h ? `${h} hr${r ? ` ${r} min` : ''}` : `${r} min`; };
const tm = (d: Date) => d.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', hour12: true });

type Pick = 'job' | 'candidate' | 'interviewer' | 'round' | null;

export default function ScheduleInterviewSheet({ visible, onClose, onDone, application, doneRounds = [] }: {
  visible: boolean; onClose: () => void; onDone: () => void;
  /** When set, the interview is for this application; no job/candidate pickers. */
  application?: any;
  /** Round titles this candidate already completed (hidden from the round list). */
  doneRounds?: string[];
}) {
  const [jobs, setJobs] = useState<any[]>([]);
  const [apps, setApps] = useState<any[]>([]);
  const [people, setPeople] = useState<any[]>([]);
  const [rounds, setRounds] = useState<string[]>(FALLBACK_ROUNDS);
  const [f, setF] = useState<any>({});
  const [pick, setPick] = useState<Pick>(null);
  const [pq, setPq] = useState('');
  const [picker, setPicker] = useState<'date' | 'time' | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!visible) return;
    const start = new Date(); start.setDate(start.getDate() + 1); start.setHours(11, 0, 0, 0);
    setF({ jobId: application?.jobId ?? application?.job?.id ?? null, applicationId: application?.id ?? null, interviewerId: null, title: '', interviewType: 'VIDEO', start, duration: 30, custom: '', reminders: [], link: '', toInterviewer: '', toCandidate: '' });
    setErrors({});
    if (!application) {
      apiClient.get('/recruitment/jobs').then((r) => setJobs(r.data || [])).catch(() => {});
      apiClient.get('/recruitment/applications').then((r) => setApps(r.data || [])).catch(() => {});
    }
    if (!people.length) apiClient.get('/employees/basic-list').then((r) => setPeople((r.data || []).filter((e: any) => e?.user?.status !== 'SUSPENDED'))).catch(() => {});
    apiClient.get('/master-data/interview-rounds', { params: { activeOnly: true } }).then((r) => { if (r.data?.length) setRounds(r.data.map((x: any) => x.name)); }).catch(() => {});
  }, [visible]);

  const set = (k: string, v: any) => { setF((x: any) => ({ ...x, [k]: v })); setErrors((e) => ({ ...e, [k]: '' })); };
  const job = (application?.job) || jobs.find((j) => j.id === f.jobId);
  const cand = application || apps.find((a) => a.id === f.applicationId);
  const person = people.find((p) => p.id === f.interviewerId);
  const mins = f.duration === 'CUSTOM' ? Math.round(Number(f.custom) || 0) : f.duration;
  const end = f.start && mins > 0 ? new Date(f.start.getTime() + mins * 60000) : null;

  const options = useMemo(() => {
    const s = pq.trim().toLowerCase();
    const has = (t: string) => !s || t.toLowerCase().includes(s);
    if (pick === 'job') return [...jobs].sort((a, b) => Number(b.status === 'Open') - Number(a.status === 'Open') || String(a.title).localeCompare(b.title))
      .filter((j) => has(j.title)).map((j) => ({ id: j.id, title: j.title, sub: [j.department?.name, j.status !== 'Open' && j.status].filter(Boolean).join(' · ') }));
    if (pick === 'candidate') return apps.filter((a) => a.jobId === f.jobId && !['REJECTED', 'HIRED', 'ONBOARDED'].includes(String(a.status).toUpperCase()) && has(`${a.fullName} ${a.email}`))
      .map((a) => ({ id: a.id, title: a.fullName, sub: a.email, av: a.photoUrl }));
    if (pick === 'interviewer') {
      const rank = (e: any) => (job?.recruiterId === e.id ? 0 : job?.departmentId && (e.departmentId ?? e.department?.id) === job.departmentId ? 1 : 2);
      return [...people].sort((a, b) => rank(a) - rank(b) || `${a.firstName}`.localeCompare(`${b.firstName}`))
        .filter((e) => has(`${e.firstName} ${e.lastName} ${e.employeeCode || ''}`))
        .map((e) => ({ id: e.id, title: `${e.firstName} ${e.lastName || ''}`.trim(), sub: rank(e) === 0 ? 'Recruiter' : e.designation?.name || e.department?.name || '', person: e }));
    }
    if (pick === 'round') { const done = new Set(doneRounds.map((r) => r.trim().toLowerCase())); return rounds.filter((r) => !done.has(r.toLowerCase()) && has(r)).map((r) => ({ id: r, title: r, sub: '' })); }
    return [];
  }, [pick, pq, jobs, apps, people, rounds, f.jobId, job]);

  const choose = (id: any) => {
    if (pick === 'job') setF((x: any) => ({ ...x, jobId: id, applicationId: null, title: '' }));
    else if (pick === 'candidate') setF((x: any) => ({ ...x, applicationId: id, title: '' }));
    else if (pick === 'interviewer') set('interviewerId', id);
    else if (pick === 'round') set('title', id);
    setErrors((e) => ({ ...e, [pick === 'round' ? 'title' : `${pick}Id`]: pick === 'candidate' ? '' : e[`${pick}Id`], applicationId: pick === 'candidate' ? '' : e.applicationId, jobId: pick === 'job' ? '' : e.jobId }));
    setPick(null); setPq('');
  };

  const save = async () => {
    const e: Record<string, string> = {};
    if (!application && !f.jobId) e.jobId = 'Pick a job.';
    if (!f.applicationId) e.applicationId = 'Pick a candidate.';
    if (!f.interviewerId) e.interviewerId = 'Pick an interviewer.';
    if (!f.title?.trim()) e.title = 'Pick a round.';
    if (!f.start || f.start.getTime() < Date.now()) e.start = 'Pick a start time in the future.';
    if (mins < 5 || mins > 480) e.duration = 'Enter a length between 5 and 480 minutes.';
    const late = (f.reminders || []).filter((m: number) => f.start && f.start.getTime() - m * 60000 < Date.now());
    if (late.length) e.reminders = 'Some reminders would be in the past. Untick them or pick a later start.';
    setErrors(e);
    if (Object.values(e).some(Boolean)) return;
    setSaving(true);
    try {
      await apiClient.post(`/recruitment/applications/${f.applicationId}/interviews`, {
        jobId: f.jobId, applicationId: f.applicationId, interviewerId: f.interviewerId, title: f.title.trim(), interviewType: f.interviewType,
        scheduledAt: f.start.toISOString(), durationMins: mins, reminderOffsets: f.reminders,
        locationUrl: f.link.trim() || undefined, interviewerComments: f.toInterviewer.trim() || undefined, candidateComments: f.toCandidate.trim() || undefined,
      });
      onDone();
    } catch (err: any) {
      const m = err?.response?.data?.message;
      setErrors({ form: Array.isArray(m) ? m.join(', ') : m || 'Could not schedule the interview.' });
    } finally { setSaving(false); }
  };

  const Field = ({ k, label, value, ph, onPress, disabled }: any) => (
    <View style={{ gap: 5 }}>
      <Text style={st.label}>{label} <Text style={st.req}>*</Text></Text>
      <TouchableOpacity style={[st.input, !!errors[k] && st.inputErr, disabled && { opacity: 0.5 }]} onPress={onPress} disabled={disabled} activeOpacity={0.8}>
        <Text style={[st.val, !value && { color: '#94A3B8' }]} numberOfLines={1}>{value || ph}</Text>
        <ChevronDown size={16} color="#94A3B8" />
      </TouchableOpacity>
      {!!errors[k] && <Text style={st.err}>{errors[k]}</Text>}
    </View>
  );

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <KeyboardAvoidingView style={st.wrap} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
        <View style={st.sheet}>
          <View style={st.head}>
            <View style={st.headIcon}><CalendarPlus size={16} color="#1373E5" /></View>
            <View style={{ flex: 1 }}>
              <Text style={st.title}>Schedule interview</Text>
              <Text style={st.hint} numberOfLines={1}>{application ? `${application.fullName}${job?.title ? ` · ${job.title}` : ''}` : 'Job → candidate → interviewer → round'}</Text>
            </View>
            <TouchableOpacity hitSlop={10} onPress={onClose} style={st.close}><X size={18} color="#475569" /></TouchableOpacity>
          </View>

          {pick ? (
            <View style={{ flex: 1, padding: 16, gap: 10 }}>
              <View style={st.search}>
                <Search size={15} color="#94A3B8" />
                <TextInput autoFocus style={st.searchInput} value={pq} onChangeText={setPq} placeholder={`Search ${pick}`} placeholderTextColor="#94A3B8" />
                <TouchableOpacity onPress={() => { setPick(null); setPq(''); }}><Text style={st.link}>Back</Text></TouchableOpacity>
              </View>
              <ScrollView keyboardShouldPersistTaps="handled">
                {options.length === 0 && <Text style={[st.hint, { textAlign: 'center', marginTop: 20 }]}>{pick === 'candidate' ? 'No active candidates for this job.' : 'Nothing found.'}</Text>}
                {options.map((o: any) => {
                  const on = (pick === 'job' && f.jobId === o.id) || (pick === 'candidate' && f.applicationId === o.id) || (pick === 'interviewer' && f.interviewerId === o.id) || (pick === 'round' && f.title === o.id);
                  return (
                    <TouchableOpacity key={String(o.id)} style={[st.opt, on && st.optOn]} onPress={() => choose(o.id)}>
                      {(pick === 'interviewer' || pick === 'candidate') && <Avatar person={o.person || { id: o.id, firstName: o.title.split(' ')[0], lastName: o.title.split(' ').slice(1).join(' '), avatarUrl: o.av }} size={32} />}
                      <View style={{ flex: 1 }}>
                        <Text style={st.optTitle} numberOfLines={1}>{o.title}</Text>
                        {!!o.sub && <Text style={st.hint} numberOfLines={1}>{o.sub}</Text>}
                      </View>
                      {on && <Check size={16} color="#1373E5" />}
                    </TouchableOpacity>
                  );
                })}
              </ScrollView>
            </View>
          ) : (
            <ScrollView contentContainerStyle={{ padding: 16, gap: 12 }} keyboardShouldPersistTaps="handled">
              {!application && <Field k="jobId" label="Job" value={job?.title} ph="Choose a job" onPress={() => setPick('job')} />}
              {!application && <Field k="applicationId" label="Candidate" value={cand?.fullName} ph={f.jobId ? 'Choose a candidate' : 'Pick a job first'} disabled={!f.jobId} onPress={() => setPick('candidate')} />}
              <Field k="interviewerId" label="Interviewer" value={person ? `${person.firstName} ${person.lastName || ''}`.trim() : ''} ph="Choose an interviewer" onPress={() => setPick('interviewer')} />
              <Field k="title" label="Round" value={f.title} ph="Choose a round" onPress={() => setPick('round')} />

              <View style={{ gap: 5 }}>
                <Text style={st.label}>Interview type</Text>
                <View style={st.segRow}>
                  {TYPES.map(([k, l]) => (
                    <TouchableOpacity key={k} style={[st.seg, f.interviewType === k && st.segOn]} onPress={() => set('interviewType', k)}>
                      <Text style={[st.segText, f.interviewType === k && st.segTextOn]}>{l}</Text>
                    </TouchableOpacity>
                  ))}
                </View>
              </View>

              <View style={{ gap: 5 }}>
                <Text style={st.label}>Starts <Text style={st.req}>*</Text></Text>
                <View style={{ flexDirection: 'row', gap: 8 }}>
                  <TouchableOpacity style={[st.input, { flex: 1 }, !!errors.start && st.inputErr]} onPress={() => setPicker('date')}>
                    <CalendarDays size={15} color="#64748B" />
                    <Text style={[st.val, { marginLeft: 6 }]}>{f.start?.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })}</Text>
                  </TouchableOpacity>
                  <TouchableOpacity style={[st.input, { width: 120 }, !!errors.start && st.inputErr]} onPress={() => setPicker('time')}>
                    <Clock size={15} color="#64748B" />
                    <Text style={[st.val, { marginLeft: 6 }]}>{f.start ? tm(f.start) : ''}</Text>
                  </TouchableOpacity>
                </View>
                {!!errors.start && <Text style={st.err}>{errors.start}</Text>}
              </View>
              {!!picker && f.start && (
                <DateTimePicker value={f.start} mode={picker} minimumDate={picker === 'date' ? new Date() : undefined}
                  onChange={(ev: any, d?: Date) => {
                    setPicker(null);
                    if (ev.type !== 'set' || !d) return;
                    const n = new Date(f.start);
                    if (picker === 'date') n.setFullYear(d.getFullYear(), d.getMonth(), d.getDate()); else n.setHours(d.getHours(), d.getMinutes(), 0, 0);
                    set('start', n);
                  }} />
              )}

              <View style={{ gap: 5 }}>
                <Text style={st.label}>Length <Text style={st.req}>*</Text></Text>
                <View style={st.segRow}>
                  {[...DURATIONS, 'CUSTOM'].map((d: any) => (
                    <TouchableOpacity key={d} style={[st.seg, f.duration === d && st.segOn]} onPress={() => set('duration', d)}>
                      <Text style={[st.segText, f.duration === d && st.segTextOn]}>{d === 'CUSTOM' ? 'Custom' : durLabel(d)}</Text>
                    </TouchableOpacity>
                  ))}
                </View>
                {f.duration === 'CUSTOM' && (
                  <TextInput style={[st.input, !!errors.duration && st.inputErr]} keyboardType="number-pad" value={String(f.custom)} onChangeText={(v) => set('custom', v.replace(/\D/g, ''))} placeholder="Minutes (5–480)" placeholderTextColor="#94A3B8" />
                )}
                {!!end && mins > 0 && <Text style={st.hint}>{durLabel(mins)} · ends {tm(end)}</Text>}
                {!!errors.duration && <Text style={st.err}>{errors.duration}</Text>}
              </View>

              <View style={{ gap: 5 }}>
                <Text style={st.label}>Reminders</Text>
                <View style={[st.segRow, { flexWrap: 'wrap' }]}>
                  {REMINDERS.map(([m, l]) => {
                    const on = f.reminders?.includes(m);
                    return (
                      <TouchableOpacity key={m} style={[st.chip, on && st.segOn]} onPress={() => set('reminders', on ? f.reminders.filter((x: number) => x !== m) : [...(f.reminders || []), m])}>
                        {on && <Check size={12} color="#fff" />}
                        <Text style={[st.segText, on && st.segTextOn]}>{l} before</Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>
                {!!errors.reminders && <Text style={st.err}>{errors.reminders}</Text>}
              </View>

              <View style={{ gap: 5 }}>
                <Text style={st.label}>Meeting link</Text>
                <TextInput style={st.input} value={f.link} onChangeText={(v) => set('link', v)} autoCapitalize="none" keyboardType="url" placeholder="Zoom, Meet or Teams link" placeholderTextColor="#94A3B8" />
                <Text style={st.hint}>Leave blank for in-person or phone interviews.</Text>
              </View>
              <View style={{ gap: 5 }}>
                <Text style={st.label}>Comments for interviewer</Text>
                <TextInput style={[st.input, st.area]} multiline value={f.toInterviewer} onChangeText={(v) => set('toInterviewer', v)} placeholder="Private preparation notes" placeholderTextColor="#94A3B8" />
              </View>
              <View style={{ gap: 5 }}>
                <Text style={st.label}>Comments for candidate</Text>
                <TextInput style={[st.input, st.area]} multiline value={f.toCandidate} onChangeText={(v) => set('toCandidate', v)} placeholder="Instructions shared with the candidate" placeholderTextColor="#94A3B8" />
              </View>
              {!!errors.form && <Text style={st.err}>{errors.form}</Text>}
            </ScrollView>
          )}

          {!pick && (
            <View style={{ padding: 16, paddingTop: 8 }}>
              <TouchableOpacity style={[st.btn, saving && { opacity: 0.6 }]} disabled={saving} onPress={save}>
                {saving ? <ActivityIndicator color="#fff" /> : <Text style={st.btnText}>Schedule interview</Text>}
              </TouchableOpacity>
            </View>
          )}
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const st = StyleSheet.create({
  wrap: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(15,23,42,0.4)' },
  sheet: { backgroundColor: '#fff', borderTopLeftRadius: 20, borderTopRightRadius: 20, height: '92%' },
  head: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 16, paddingTop: 16 },
  headIcon: { width: 34, height: 34, borderRadius: 10, backgroundColor: '#EAF2FE', alignItems: 'center', justifyContent: 'center' },
  title: { fontSize: 16, fontWeight: '700', color: '#0F172A' },
  close: { width: 32, height: 32, borderRadius: 16, backgroundColor: '#F1F5F9', alignItems: 'center', justifyContent: 'center' },
  label: { fontSize: 12.5, fontWeight: '600', color: '#334155' },
  req: { color: '#DC2626' },
  hint: { fontSize: 11.5, color: '#64748B' },
  link: { fontSize: 13, color: '#1373E5', fontWeight: '600' },
  input: { minHeight: 44, borderRadius: 10, borderWidth: 1, borderColor: '#E2E8F0', backgroundColor: '#F8FAFC', paddingHorizontal: 12, flexDirection: 'row', alignItems: 'center', fontSize: 14, color: '#0F172A' },
  area: { minHeight: 64, paddingTop: 10, textAlignVertical: 'top' },
  inputErr: { borderColor: '#F87171', backgroundColor: '#FEF2F2' },
  val: { flex: 1, fontSize: 14, color: '#0F172A' },
  err: { fontSize: 12, color: '#DC2626' },
  segRow: { flexDirection: 'row', gap: 6 },
  seg: { flex: 1, height: 34, borderRadius: 9, borderWidth: 1, borderColor: '#E2E8F0', alignItems: 'center', justifyContent: 'center' },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 4, height: 32, paddingHorizontal: 10, borderRadius: 999, borderWidth: 1, borderColor: '#E2E8F0' },
  segOn: { backgroundColor: '#1373E5', borderColor: '#1373E5' },
  segText: { fontSize: 12, fontWeight: '600', color: '#475569' },
  segTextOn: { color: '#fff' },
  search: { flexDirection: 'row', alignItems: 'center', gap: 8, height: 42, borderRadius: 12, borderWidth: 1, borderColor: '#E2E8F0', paddingHorizontal: 12 },
  searchInput: { flex: 1, fontSize: 14, color: '#0F172A', padding: 0 },
  opt: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 10, paddingHorizontal: 8, borderRadius: 10 },
  optOn: { backgroundColor: '#F1F6FE' },
  optTitle: { fontSize: 14, fontWeight: '500', color: '#0F172A' },
  btn: { height: 46, borderRadius: 12, backgroundColor: '#1373E5', alignItems: 'center', justifyContent: 'center' },
  btnText: { color: '#fff', fontSize: 14.5, fontWeight: '600' },
});
