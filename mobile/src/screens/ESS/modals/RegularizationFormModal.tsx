import React, { useEffect, useState } from 'react';
import {
  View, Text, StyleSheet, Modal, TouchableOpacity, TextInput, ActivityIndicator,
  KeyboardAvoidingView, Platform, ScrollView, Alert,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import DateTimePickerModal from 'react-native-modal-datetime-picker';
import { ChevronLeft, Paperclip, X } from 'lucide-react-native';
import { Calendar } from 'react-native-calendars';
import { launchCamera, launchImageLibrary } from 'react-native-image-picker';
import DocumentPicker from 'react-native-document-picker';
import GradientBg from '../../../components/GradientBg';
import { apiClient } from '../../../api/apiClient';
import { useTimesheetStore } from '../../../store/timesheetStore';

/**
 * Figma "03e Request regularization" (7 Dec 2026): one card per day with its
 * own proposed clock-in / clock-out, add another date, one reason for all,
 * optional screenshot / photo / PDF, and "Submit N days". Same API as the web:
 * POST /attendance/regularization { reason, entries[], proofUrl? }.
 */
interface Props {
  visible: boolean;
  onClose: () => void;
  onSuccess: () => void;
  initialDate?: string | null;
}

type Day = { date: string; inTime: string; outTime: string };

/** `HH:mm` in IST for a stored timestamp, or '' when there is none. */
function istHm(iso?: string | null): string {
  if (!iso) return '';
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return '';
  const d = new Date(t + 330 * 60 * 1000);
  return `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`;
}
const istYmd = (iso: string) => new Date(new Date(iso).getTime() + 330 * 60 * 1000).toISOString().slice(0, 10);
const nextDay = (ymd: string) => {
  const [y, m, d] = ymd.split('-').map(Number);
  const x = new Date(Date.UTC(y, m - 1, d + 1));
  return x.toISOString().slice(0, 10);
};

const TONE = {
  missed: { label: 'Missed out', bg: '#FEE2E2', fg: '#DC2626' },
  late: { label: 'Late', bg: '#FEF3C7', fg: '#D97706' },
  half: { label: 'Half day', bg: '#FEF3C7', fg: '#D97706' },
  absent: { label: 'Absent', bg: '#FEE2E2', fg: '#DC2626' },
  present: { label: 'Present', bg: '#DCFCE7', fg: '#16A34A' },
};

export default function RegularizationFormModal({ visible, onClose, onSuccess, initialDate }: Props) {
  const insets = useSafeAreaInsets();
  const { requestRegularization, isLoading, attendanceHistory, shift } = useTimesheetStore();
  const [days, setDays] = useState<Day[]>([]);
  const [reason, setReason] = useState('');
  const [proof, setProof] = useState<{ name: string; url: string } | null>(null);
  const [uploading, setUploading] = useState(false);
  const [pickDate, setPickDate] = useState(false);
  const [timeFor, setTimeFor] = useState<{ i: number; which: 'inTime' | 'outTime' } | null>(null);

  const logOf = (date: string): any => attendanceHistory.find((r: any) => r?.date && istYmd(r.date) === date);
  const dayFor = (date: string): Day => {
    const log = logOf(date);
    // No record at all: start from the shift times, so only what differs needs changing.
    if (!log) return { date, inTime: shift?.startTime || '', outTime: shift?.endTime || '' };
    return { date, inTime: istHm(log?.clockIn), outTime: log?.autoClockedOut || log?.missedClockOut ? '' : istHm(log?.clockOut) };
  };

  useEffect(() => {
    if (!visible) return;
    setDays(initialDate ? [dayFor(initialDate)] : []);
    if (!initialDate) setPickDate(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- prefill on open only
  }, [visible, initialDate]);

  const toneOf = (date: string) => {
    const log = logOf(date);
    if (!log) return TONE.absent;
    if (log.clockIn && (!log.clockOut || log.autoClockedOut || log.missedClockOut)) return TONE.missed;
    if (log.status === 'HALF_DAY') return TONE.half;
    if (log.isLate || log.status === 'LATE') return TONE.late;
    return TONE.present;
  };

  const close = () => {
    setDays([]); setReason(''); setProof(null); setPickDate(false); setTimeFor(null);
    onClose();
  };

  const upload = async (file: { uri: string; name: string; type: string }) => {
    setUploading(true);
    try {
      const fd = new FormData();
      fd.append('file', file as any);
      const { data } = await apiClient.post('/upload/attendance-proof', fd, { headers: { 'Content-Type': 'multipart/form-data' } });
      setProof({ name: file.name, url: data?.url ?? data?.path });
    } catch {
      Alert.alert('Upload failed', 'The attachment could not be uploaded. Try again or remove it.');
    } finally { setUploading(false); }
  };
  const attach = () => Alert.alert('Add proof', undefined, [
    { text: 'Take a photo', onPress: async () => { const r = await launchCamera({ mediaType: 'photo', quality: 0.8 }); const a = r.assets?.[0]; if (a?.uri) upload({ uri: a.uri, name: a.fileName || 'photo.jpg', type: a.type || 'image/jpeg' }); } },
    { text: 'Screenshot / photo', onPress: async () => { const r = await launchImageLibrary({ mediaType: 'photo', quality: 0.8 }); const a = r.assets?.[0]; if (a?.uri) upload({ uri: a.uri, name: a.fileName || 'image.jpg', type: a.type || 'image/jpeg' }); } },
    { text: 'PDF', onPress: async () => { try { const [f] = await DocumentPicker.pick({ type: [DocumentPicker.types.pdf] }); upload({ uri: f.uri, name: f.name || 'proof.pdf', type: f.type || 'application/pdf' }); } catch { /* cancelled */ } } },
    { text: 'Cancel', style: 'cancel' },
  ]);

  const submit = async () => {
    if (!days.length) { Alert.alert('Add a date', 'Pick at least one day to regularize.'); return; }
    if (!reason.trim()) { Alert.alert('Reason required', 'Say why these times need changing.'); return; }
    const empty = days.find((d) => !d.inTime && !d.outTime);
    if (empty) { Alert.alert('Missing time', `Set the clock-in or clock-out for ${empty.date}. Leave one blank to keep what was recorded.`); return; }
    if (uploading) { Alert.alert('Please wait', 'The attachment is still uploading.'); return; }
    const at = (date: string, t: string) => (t ? `${date}T${t}:00+05:30` : undefined);
    const ok = await requestRegularization({
      reason: reason.trim(),
      entries: [...days].sort((a, b) => a.date.localeCompare(b.date)).map((d) => ({
        date: d.date,
        proposedClockIn: at(d.date, d.inTime),
        // Night shifts: a clock-out earlier than the clock-in is the next day.
        proposedClockOut: at(d.inTime && d.outTime && d.outTime < d.inTime ? nextDay(d.date) : d.date, d.outTime),
      })),
      ...(proof ? { proofUrl: proof.url } : {}),
    } as any);
    if (ok) { onSuccess(); close(); }
    else Alert.alert('Not sent', useTimesheetStore.getState().error || 'Could not submit the request.');
  };

  const today = new Date();
  const maxDate = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
  const shiftLine = shift?.startTime ? `Your shift: ${shift.startTime} – ${shift.endTime}` : null;

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={close}>
      <KeyboardAvoidingView style={s.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView style={s.screen} contentContainerStyle={[s.content, { paddingBottom: insets.bottom + 24 }]} keyboardShouldPersistTaps="handled">
          <View style={[s.header, { paddingTop: insets.top + 14 }]}>
            <GradientBg />
            <TouchableOpacity onPress={close} hitSlop={10} style={s.back}>
              <ChevronLeft size={18} color="#FFFFFF" /><Text style={s.backText}>Back</Text>
            </TouchableOpacity>
            <Text style={s.title}>Request regularization</Text>
            <Text style={s.sub}>Submit missed punches or adjustments for approval</Text>
          </View>

          {days.map((d, i) => {
            const t = toneOf(d.date);
            const dt = new Date(`${d.date}T00:00:00`);
            return (
              <View key={d.date} style={s.card}>
                <View style={s.dayHead}>
                  <View style={[s.dateTile, { backgroundColor: t.bg }]}>
                    <Text style={[s.dateDow, { color: t.fg }]}>{dt.toLocaleDateString('en-US', { weekday: 'short' })}</Text>
                    <Text style={[s.dateNum, { color: t.fg }]}>{dt.getDate()}</Text>
                  </View>
                  <Text style={s.dayTitle} numberOfLines={1}>
                    {dt.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })} · {t.label}
                  </Text>
                  <TouchableOpacity onPress={() => setDays((x) => x.filter((_, j) => j !== i))} hitSlop={8}>
                    <Text style={s.remove}>Remove</Text>
                  </TouchableOpacity>
                </View>
                <View style={s.timeRow}>
                  {(['inTime', 'outTime'] as const).map((w) => (
                    <View key={w} style={s.flex}>
                      <Text style={s.timeLbl}>{w === 'inTime' ? 'Proposed clock in' : 'Proposed clock out'}</Text>
                      <TouchableOpacity style={s.timeBox} onPress={() => setTimeFor({ i, which: w })} activeOpacity={0.8}>
                        <Text style={[s.timeText, !d[w] && s.timePh]}>{d[w] || '--:--'}</Text>
                      </TouchableOpacity>
                    </View>
                  ))}
                </View>
                {!!shiftLine && <Text style={s.shift}>{shiftLine}</Text>}
              </View>
            );
          })}

          <TouchableOpacity style={s.addDate} onPress={() => setPickDate(true)} activeOpacity={0.8}>
            <Text style={s.addDateText}>+ {days.length ? 'Add another date' : 'Add a date'}</Text>
          </TouchableOpacity>

          <View style={s.reasonHead}>
            <Text style={s.label}>Reason for request</Text>
            <Text style={s.required}>Required</Text>
          </View>
          <TextInput
            style={s.reason} value={reason} onChangeText={setReason} multiline maxLength={500}
            placeholder="e.g. Forgot to clock out after the site meeting; left office at 18:40."
            placeholderTextColor="#94A3B8" textAlignVertical="top"
          />
          <Text style={s.help}>This reason applies to all days in this request.</Text>

          <TouchableOpacity style={s.attach} onPress={proof ? undefined : attach} activeOpacity={0.8} disabled={uploading}>
            {uploading ? <ActivityIndicator color="#64748B" /> : <Paperclip size={22} color="#64748B" />}
            <View style={s.flex}>
              <Text style={s.attachTitle} numberOfLines={1}>{proof ? proof.name : 'Add a screenshot, photo or PDF'}</Text>
              <Text style={s.attachSub}>{proof ? 'Attached' : 'Optional'}</Text>
            </View>
            {!!proof && <TouchableOpacity onPress={() => setProof(null)} hitSlop={8}><X size={18} color="#64748B" /></TouchableOpacity>}
          </TouchableOpacity>

          <View style={s.info}><Text style={s.infoText}>Goes to your reporting manager. Approved days become full Present.</Text></View>

          <TouchableOpacity style={[s.submit, (isLoading || !days.length) && { opacity: 0.6 }]} onPress={submit} disabled={isLoading} activeOpacity={0.85}>
            {isLoading ? <ActivityIndicator color="#FFFFFF" /> : <Text style={s.submitText}>Submit {days.length || ''} {days.length === 1 ? 'day' : 'days'}</Text>}
          </TouchableOpacity>
        </ScrollView>
      </KeyboardAvoidingView>

      {/* Pick a date */}
      <Modal visible={pickDate} transparent animationType="fade" onRequestClose={() => setPickDate(false)}>
        <View style={s.pickOverlay}>
          <View style={s.pickCard}>
            <Text style={s.pickTitle}>Pick a day</Text>
            <Calendar
              maxDate={maxDate}
              markedDates={Object.fromEntries(days.map((d) => [d.date, { selected: true, selectedColor: '#1373E5' }]))}
              onDayPress={(x: any) => {
                if (!days.some((d) => d.date === x.dateString)) setDays((cur) => [...cur, dayFor(x.dateString)]);
                setPickDate(false);
              }}
              theme={{ todayTextColor: '#1373E5', arrowColor: '#1373E5' }}
            />
            <TouchableOpacity style={s.pickClose} onPress={() => setPickDate(false)}><Text style={s.pickCloseText}>Close</Text></TouchableOpacity>
          </View>
        </View>
      </Modal>

      <DateTimePickerModal
        isVisible={!!timeFor}
        mode="time"
        is24Hour
        onConfirm={(t: Date) => {
          const v = `${String(t.getHours()).padStart(2, '0')}:${String(t.getMinutes()).padStart(2, '0')}`;
          if (timeFor) setDays((cur) => cur.map((d, j) => (j === timeFor.i ? { ...d, [timeFor.which]: v } : d)));
          setTimeFor(null);
        }}
        onCancel={() => setTimeFor(null)}
      />
    </Modal>
  );
}

const s = StyleSheet.create({
  flex: { flex: 1 },
  screen: { flex: 1, backgroundColor: '#F8FAFC' },
  content: { paddingHorizontal: 16, gap: 14 },
  header: {
    marginHorizontal: -16, paddingHorizontal: 22, paddingBottom: 26, marginBottom: 4,
    borderBottomLeftRadius: 28, borderBottomRightRadius: 28, overflow: 'hidden', backgroundColor: '#0F5DBA',
  },
  back: { flexDirection: 'row', alignItems: 'center', gap: 2, alignSelf: 'flex-start' },
  backText: { color: '#FFFFFF', fontSize: 15 },
  title: { color: '#FFFFFF', fontSize: 24, fontWeight: '700', marginTop: 10 },
  sub: { color: '#DBEAFE', fontSize: 14, marginTop: 6, lineHeight: 19 },
  card: { backgroundColor: '#FFFFFF', borderRadius: 20, borderWidth: 1, borderColor: '#E2E8F0', padding: 16, gap: 12 },
  dayHead: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  dateTile: { width: 42, height: 46, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  dateDow: { fontSize: 11, fontWeight: '500' },
  dateNum: { fontSize: 17, fontWeight: '700' },
  dayTitle: { flex: 1, fontSize: 15, color: '#0F172A', fontWeight: '500' },
  remove: { fontSize: 13, color: '#DC2626', fontWeight: '500' },
  timeRow: { flexDirection: 'row', gap: 12 },
  timeLbl: { fontSize: 12.5, color: '#64748B', marginBottom: 6 },
  timeBox: { height: 48, borderRadius: 14, borderWidth: 1, borderColor: '#E2E8F0', backgroundColor: '#F8FAFC', justifyContent: 'center', paddingHorizontal: 16 },
  timeText: { fontSize: 16, color: '#0F172A' },
  timePh: { color: '#94A3B8' },
  shift: { fontSize: 12.5, color: '#64748B' },
  addDate: { height: 50, borderRadius: 18, borderWidth: 1.5, borderStyle: 'dashed', borderColor: '#93C5FD', alignItems: 'center', justifyContent: 'center' },
  addDateText: { color: '#1373E5', fontSize: 15, fontWeight: '500' },
  reasonHead: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 4 },
  label: { fontSize: 13, color: '#475569' },
  required: { fontSize: 12.5, color: '#DC2626', fontWeight: '500' },
  reason: { minHeight: 96, borderRadius: 16, borderWidth: 1, borderColor: '#E2E8F0', backgroundColor: '#F8FAFC', padding: 14, fontSize: 15, color: '#0F172A', marginTop: -6 },
  help: { fontSize: 12.5, color: '#94A3B8', marginTop: -6 },
  attach: { flexDirection: 'row', alignItems: 'center', gap: 14, borderRadius: 18, borderWidth: 1.5, borderStyle: 'dashed', borderColor: '#CBD5E1', padding: 16 },
  attachTitle: { fontSize: 14.5, color: '#0F172A', fontWeight: '500' },
  attachSub: { fontSize: 12.5, color: '#94A3B8', marginTop: 2 },
  info: { backgroundColor: '#EAF3FD', borderRadius: 16, padding: 14 },
  infoText: { fontSize: 13.5, color: '#1E5FB4', lineHeight: 19 },
  submit: { height: 52, borderRadius: 14, backgroundColor: '#1373E5', alignItems: 'center', justifyContent: 'center' },
  submitText: { color: '#FFFFFF', fontSize: 16, fontWeight: '600' },
  pickOverlay: { flex: 1, backgroundColor: 'rgba(15,23,42,0.5)', justifyContent: 'center', padding: 20 },
  pickCard: { backgroundColor: '#FFFFFF', borderRadius: 20, padding: 14 },
  pickTitle: { fontSize: 16, fontWeight: '700', color: '#0F172A', marginBottom: 6, marginLeft: 4 },
  pickClose: { height: 44, alignItems: 'center', justifyContent: 'center', marginTop: 6 },
  pickCloseText: { color: '#1373E5', fontSize: 14, fontWeight: '600' },
});
