import React, { useCallback, useEffect, useRef, useState } from 'react';
import { View, Text, StyleSheet, TouchableOpacity, ScrollView, Image, RefreshControl, Linking, Alert } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { Camera, Lock, ChevronRight, LogIn, MapPin } from 'lucide-react-native';
import ProfileTabs from './components/ProfileTabs';
import EmergencyContactSheet from './components/EmergencyContactSheet';
import { LoginAsSheet } from '../../components/LoginAs';
import { useAuthStore } from '../../store/authStore';
import BlueHeader, { HEADER_OVERLAP } from '../../components/BlueHeader';
import { apiClient } from '../../api/apiClient';

/**
 * My profile — Figma "05 Profile" (8 Dec 2026). Read view of the signed-in
 * person's own record; every value comes from /employees/:id/profile and
 * /employees/me/profile-completeness. Edit opens the existing editors.
 */
type Props = {
  profile: any;
  refreshing: boolean;
  onRefresh: () => void;
  onEdit: (tab: 'Personal' | 'Contacts' | 'Documents' | 'Work') => void;
  onAvatarPress: () => void;
  onUploadDocument: () => void;
};

const fmtDate = (d?: string | null) =>
  d ? new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '';
const fmtTime = (t?: string | null) => (t ? String(t).slice(0, 5) : '');
const last4 = (v?: string | null) => {
  const s = String(v ?? '').replace(/\s/g, '');
  return s ? `•••• ${s.slice(-4)}` : '';
};
const cap = (v?: string | null) =>
  v ? String(v).toLowerCase().replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()) : '';
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
/** weeklyOffs like "0,6:even" → "Sunday, Saturday (2nd & 4th)". */
const fmtWeeklyOffs = (v?: string | null) =>
  String(v ?? '').split(',').map((t) => t.trim()).filter(Boolean).map((t) => {
    const [d, rule] = t.split(':');
    const day = DAYS[Number(d)] ?? d;
    return rule === 'even' ? `${day} (2nd & 4th)` : rule === 'odd' ? `${day} (1st, 3rd & 5th)` : day;
  }).join(', ');
const kb = (n?: number | null) => (n ? `${Math.max(1, Math.round(n / 1024))} KB` : '');

const SUB_PAGES = [
  { id: 'profile', label: 'Profile' },
  { id: 'Payslips', label: 'Payslips' },
  { id: 'Security', label: 'Security' },
  { id: 'Notifications', label: 'Notifications' },
];

export default function ProfileOverview({ profile: p, refreshing, onRefresh, onEdit, onAvatarPress, onUploadDocument }: Props) {
  const navigation = useNavigation<any>();
  const authUser = useAuthStore((st) => st.user);
  const actingAs = useAuthStore((st) => st.loginAs);
  // Bank & ID: tap a tile to show the full number, tap again to hide (11 Dec 2026).
  // Own numbers arrive in full; for others the Super Admin fetches it (logged).
  const [shown, setShown] = React.useState<Record<string, string>>({});
  const isSuperViewer = String(authUser?.role || '').toUpperCase() === 'SUPERADMIN';
  const toggleId = async (field: string, raw?: string | null) => {
    if (!raw) return;
    if (shown[field] != null) { setShown(({ [field]: _, ...rest }) => rest); return; }
    if (!/^X{3,}/.test(raw)) { setShown((m) => ({ ...m, [field]: raw })); return; }
    if (!isSuperViewer) { Alert.alert('Hidden', 'Only the person and the Super Admin can see the full number.'); return; }
    try {
      const { data } = await apiClient.get('/privacy/unmask', { params: { employeeId: p.id, field } });
      setShown((m) => ({ ...m, [field]: data?.value || raw }));
    } catch (e: any) { Alert.alert('Could not show the number', e?.response?.data?.message || 'Please try again.'); }
  };
  const canLoginAs = authUser?.role === 'SUPERADMIN' && !actingAs;
  const [loginAsOpen, setLoginAsOpen] = useState(false);
  const [emergencyOpen, setEmergencyOpen] = useState(false);
  const [completion, setCompletion] = useState<any>(null);
  const tabsRef = useRef<any>(null);

  const loadCompletion = useCallback(() => {
    apiClient.get('/employees/me/profile-completeness').then((r) => setCompletion(r.data)).catch(() => setCompletion(null));
  }, []);
  useEffect(() => { loadCompletion(); }, [loadCompletion, p?.updatedAt]);

  if (!p) return null;
  const name = [p.firstName, p.lastName].filter(Boolean).join(' ');
  const initials = name.split(' ').map((w: string) => w[0]).join('').slice(0, 2).toUpperCase();
  const status = p.offboardingStatus && p.offboardingStatus !== 'NONE' ? cap(p.offboardingStatus) : cap(p.user?.status || 'ACTIVE');
  const statusOk = !p.offboardingStatus || p.offboardingStatus === 'NONE';
  const probation = p.probationConfirmedAt
    ? 'Confirmed'
    : p.probationEndDate ? `Probation till ${fmtDate(p.probationEndDate)}` : '';
  const manager = p.manager ? [p.manager.firstName, p.manager.lastName].filter(Boolean).join(' ') : '';
  const emergency = (p.emergencyContacts ?? [])[0];
  const docs: any[] = p.documents ?? [];
  const pct = completion?.percent ?? null;
  const missing: string[] = (completion?.missing ?? []).map((m: any) => (m.hint ? `${m.label} (${m.hint})` : m.label));

  const Field = ({ label, value, wide }: { label: string; value?: string; wide?: boolean }) => (
    <View style={[s.field, wide && { width: '100%' }]}>
      <Text style={s.fLabel}>{label}</Text>
      <Text style={[s.fValue, !value && s.fEmpty]}>{value || 'Not added'}</Text>
    </View>
  );
  const CardHead = ({ title, action, badge }: { title: string; action?: () => void; badge?: string }) => (
    <View style={s.cardHead}>
      <Text style={s.cardTitle}>{title}</Text>
      {action ? (
        <TouchableOpacity onPress={action} hitSlop={8}><Text style={s.edit}>Edit</Text></TouchableOpacity>
      ) : badge ? (
        <View style={s.badge}><Lock size={11} color="#64748B" /><Text style={s.badgeText}>{badge}</Text></View>
      ) : null}
    </View>
  );

  const docTone = (st: string) =>
    st === 'VERIFIED' ? { bg: '#DCFCE7', fg: '#15803D', label: 'Verified' }
      : st === 'REJECTED' ? { bg: '#FEE2E2', fg: '#B91C1C', label: 'Rejected' }
        : { bg: '#FEF3C7', fg: '#B45309', label: 'Pending' };
  const ext = (f: string) => (String(f).split('.').pop() || 'FILE').slice(0, 4).toUpperCase();

  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: '#F4F7FB' }}
      contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 120 }}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { onRefresh(); loadCompletion(); }} tintColor="#1373E5" colors={['#1373E5']} />}
    >
      <BlueHeader title="Profile" subtitle="Your details & documents" crumb="Me" back>
        <ProfileTabs active="Profile" />
      </BlueHeader>

      <View style={{ marginTop: -HEADER_OVERLAP }}>
        {/* Identity */}
        <View style={s.card}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
            <TouchableOpacity onPress={onAvatarPress} style={s.avatarWrap} activeOpacity={0.85}>
              {p.avatarUrl ? <Image source={{ uri: p.avatarUrl }} style={s.avatarImg} /> : <Text style={s.avatarText}>{initials}</Text>}
              <View style={s.camera}><Camera size={11} color="#FFF" /></View>
            </TouchableOpacity>
            <View style={{ flex: 1 }}>
              <Text style={s.name}>{name}</Text>
              <Text style={s.role}>{[p.designation?.name, p.department?.name].filter(Boolean).join(' · ')}</Text>
              <View style={{ flexDirection: 'row', gap: 6, marginTop: 6, flexWrap: 'wrap' }}>
                <View style={[s.pill, { backgroundColor: statusOk ? '#DCFCE7' : '#FEF3C7' }]}>
                  <Text style={[s.pillText, { color: statusOk ? '#15803D' : '#B45309' }]}>{status}</Text>
                </View>
                {!!p.employeeCode && <View style={[s.pill, { backgroundColor: '#EEF2F7' }]}><Text style={[s.pillText, { color: '#475569' }]}>{p.employeeCode}</Text></View>}
              </View>
            </View>
          </View>
          <View style={s.idFoot}>
            <Text style={s.muted}>{[p.joiningDate ? `Joined ${fmtDate(p.joiningDate)}` : '', probation].filter(Boolean).join(' · ')}</Text>
            {!!(p.branch?.name || p.workLocation) && (
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 4 }}>
                <MapPin size={12} color="#94A3B8" />
                <Text style={[s.muted, { flex: 1 }]} numberOfLines={2}>{p.branch?.name || p.workLocation}</Text>
              </View>
            )}
          </View>
        </View>

        {/* Completion */}
        {pct != null && !completion?.exempt && (
          <View style={s.card}>
            <View style={s.cardHead}>
              <Text style={s.cardTitle}>Profile completion  <Text style={{ color: '#1373E5' }}>{pct}%</Text></Text>
              {missing.length > 0 && (
                <TouchableOpacity onPress={() => onEdit(missing.some((m) => !/Personal|Emergency/.test(m)) ? 'Documents' : 'Personal')}>
                  <Text style={s.edit}>Complete now ›</Text>
                </TouchableOpacity>
              )}
            </View>
            <View style={s.bar}><View style={[s.barFill, { width: `${pct}%` }]} /></View>
            <Text style={[s.muted, { marginTop: 8 }]}>{missing.length ? `Missing: ${missing.join(', ')}` : 'All done — nothing missing.'}</Text>
          </View>
        )}

        {/* Personal */}
        <View style={s.card}>
          <CardHead title="Personal details" action={() => onEdit('Personal')} />
          <View style={s.grid}>
            <Field label="Date of birth" value={fmtDate(p.dateOfBirth)} />
            <Field label="Gender" value={cap(p.gender)} />
            <Field label="Marital status" value={cap(p.maritalStatus)} />
            <Field label="Nationality" value={p.nationality || p.country || ''} />
          </View>
        </View>

        {/* Contact */}
        <View style={s.card}>
          <CardHead title="Contact details" action={() => onEdit('Personal')} />
          <View style={s.rowBetween}>
            <View style={{ flex: 1 }}>
              <Text style={s.fLabel}>Work email</Text>
              <Text style={s.fValue}>{p.user?.email || 'Not added'}</Text>
            </View>
            <View style={s.badge}><Lock size={11} color="#64748B" /><Text style={s.badgeText}>Locked</Text></View>
          </View>
          <View style={s.divider} />
          <View style={s.grid}>
            <Field label="Personal email" value={p.personalEmail} />
            <Field label="Mobile" value={p.phone} />
            <Field wide label="Address" value={[p.address, p.city, p.state, p.zipCode].filter(Boolean).join(', ')} />
          </View>
        </View>

        {/* Emergency */}
        <View style={s.card}>
          <CardHead title="Emergency contact" action={() => setEmergencyOpen(true)} />
          {emergency ? (
            <>
              <Text style={s.fValue}>{[emergency.name, emergency.relationship].filter(Boolean).join(' · ')}</Text>
              <TouchableOpacity onPress={() => Linking.openURL(`tel:${emergency.mobile}`)}>
                <Text style={[s.muted, { marginTop: 2 }]}>{emergency.mobile}</Text>
              </TouchableOpacity>
              {(p.emergencyContacts?.length ?? 0) > 1 && <Text style={[s.muted, { marginTop: 4 }]}>+{p.emergencyContacts.length - 1} more</Text>}
            </>
          ) : <Text style={s.fEmpty}>No emergency contact yet — add one.</Text>}
        </View>

        {/* Job */}
        <View style={s.card}>
          <CardHead title="Job details" badge="Read-only" />
          {!!manager && (
            <View style={s.manager}>
              <View style={s.mgrAvatar}><Text style={s.mgrInitials}>{manager.split(' ').map((w) => w[0]).join('').slice(0, 2).toUpperCase()}</Text></View>
              <View style={{ flex: 1 }}>
                <Text style={s.fLabel}>Reporting manager</Text>
                <Text style={[s.fValue, { color: '#1373E5' }]}>{manager}</Text>
              </View>
              <ChevronRight size={16} color="#1373E5" />
            </View>
          )}
          <View style={s.grid}>
            <Field label="Shift timing" value={p.shift ? `${fmtTime(p.shift.startTime)} – ${fmtTime(p.shift.endTime)}` : ''} />
            <Field label="Work location" value={p.branch?.name || p.workLocation || ''} />
            <Field label="Employment type" value={cap(p.employmentType || p.employmentCategory)} />
            <Field label="Weekly off" value={fmtWeeklyOffs(p.weeklyOffs)} />
          </View>
        </View>

        {/* Bank & ID */}
        <View style={s.card}>
          <CardHead title="Bank & ID" badge="Tap to show" />
          <View style={s.grid}>
            {[
              [p.bankName ? `${p.bankName} A/C` : 'Bank A/C', 'bankAccountNumber'],
              ['PAN number', 'panNumber'],
              ['ID number', 'identificationNo'],
              ['EPF UAN', 'uanNumber'],
            ].map(([l, f]) => {
              const raw = (p as any)[f] as string | undefined;
              const v = shown[f] ?? last4(raw);
              return (
                <TouchableOpacity key={f} style={s.idBox} activeOpacity={0.7} onPress={() => toggleId(f, raw)} disabled={!raw}>
                  <Text style={s.fLabel}>{l}</Text>
                  <Text style={[s.fValue, !v && s.fEmpty]} selectable={shown[f] != null}>{v || 'Not added'}</Text>
                </TouchableOpacity>
              );
            })}
          </View>
        </View>

        {/* Documents */}
        <View style={s.card}>
          <View style={s.cardHead}>
            <Text style={s.cardTitle}>Documents</Text>
            <Text style={s.muted}>{docs.length} file{docs.length === 1 ? '' : 's'}</Text>
          </View>
          {docs.length === 0 && <Text style={s.fEmpty}>No documents uploaded yet.</Text>}
          {docs.map((d) => {
            const t = docTone(d.verificationStatus);
            return (
              <TouchableOpacity key={d.id} style={s.docRow} onPress={() => d.fileUrl && Linking.openURL(d.fileUrl)}>
                <View style={[s.docIcon, { backgroundColor: t.bg }]}><Text style={[s.docExt, { color: t.fg }]}>{ext(d.fileName)}</Text></View>
                <View style={{ flex: 1 }}>
                  <Text style={s.docName} numberOfLines={1}>{d.documentType && d.documentType !== 'Other' ? d.documentType : d.fileName}</Text>
                  <Text style={[s.muted, d.verificationStatus === 'REJECTED' && { color: '#B91C1C' }]} numberOfLines={1}>
                    {[`Uploaded ${fmtDate(d.createdAt)}`, kb(d.fileSize), d.verificationStatus === 'REJECTED' ? d.verificationNote : ''].filter(Boolean).join(' · ')}
                  </Text>
                </View>
                <View style={[s.pill, { backgroundColor: t.bg }]}><Text style={[s.pillText, { color: t.fg }]}>{t.label}</Text></View>
              </TouchableOpacity>
            );
          })}
          <TouchableOpacity style={s.upload} onPress={onUploadDocument}>
            <Text style={s.uploadText}>+ Upload document</Text>
          </TouchableOpacity>
        </View>

        {canLoginAs && (
          <TouchableOpacity style={[s.card, { flexDirection: 'row', alignItems: 'center', gap: 12 }]} onPress={() => setLoginAsOpen(true)} activeOpacity={0.8}>
            <View style={{ width: 38, height: 38, borderRadius: 12, backgroundColor: '#FEF3C7', alignItems: 'center', justifyContent: 'center' }}><LogIn size={18} color="#B45309" /></View>
            <View style={{ flex: 1 }}>
              <Text style={{ fontSize: 15, fontWeight: '700', color: '#0F172A' }}>Log in as user</Text>
              <Text style={{ fontSize: 12, color: '#64748B', marginTop: 2 }}>Super Admin only · see the app as someone else · logged</Text>
            </View>
            <ChevronRight size={18} color="#94A3B8" />
          </TouchableOpacity>
        )}
        <EmergencyContactSheet
          visible={emergencyOpen}
          employeeId={p.id}
          contact={emergency}
          onClose={() => setEmergencyOpen(false)}
          onSaved={() => { setEmergencyOpen(false); onRefresh(); loadCompletion(); }}
        />
        <LoginAsSheet visible={loginAsOpen} onClose={() => setLoginAsOpen(false)} />

        <TouchableOpacity onPress={() => onEdit('Work')} style={{ alignSelf: 'center', paddingVertical: 8 }}>
          <Text style={s.edit}>More: work, resume & skills ›</Text>
        </TouchableOpacity>
      </View>
    </ScrollView>
  );
}

const s = StyleSheet.create({
  track: { backgroundColor: 'rgba(255,255,255,0.16)', borderRadius: 14, padding: 4, marginTop: 14 },
  tab: { paddingHorizontal: 14, paddingVertical: 7, borderRadius: 10 },
  tabOn: { backgroundColor: '#FFF' },
  tabText: { color: 'rgba(255,255,255,0.9)', fontSize: 13, fontWeight: '600' },
  tabTextOn: { color: '#1373E5' },
  card: { backgroundColor: '#FFF', borderRadius: 16, padding: 16, marginBottom: 14, borderWidth: 1, borderColor: '#E8EDF4' },
  cardHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 },
  cardTitle: { fontSize: 15, fontWeight: '700', color: '#0F172A' },
  edit: { color: '#1373E5', fontSize: 13, fontWeight: '600' },
  badge: { flexDirection: 'row', alignItems: 'center', gap: 4, backgroundColor: '#F1F5F9', borderRadius: 999, paddingHorizontal: 8, paddingVertical: 3 },
  badgeText: { fontSize: 11, color: '#64748B', fontWeight: '600' },
  avatarWrap: { width: 68, height: 68, borderRadius: 34, borderWidth: 2, borderColor: '#1373E5', backgroundColor: '#EAF2FD', alignItems: 'center', justifyContent: 'center' },
  avatarImg: { width: 64, height: 64, borderRadius: 32 },
  avatarText: { fontSize: 20, fontWeight: '700', color: '#1373E5' },
  camera: { position: 'absolute', right: -2, bottom: -2, width: 22, height: 22, borderRadius: 11, backgroundColor: '#1373E5', alignItems: 'center', justifyContent: 'center', borderWidth: 2, borderColor: '#FFF' },
  name: { fontSize: 18, fontWeight: '700', color: '#0F172A' },
  role: { fontSize: 13, color: '#64748B', marginTop: 2 },
  pill: { borderRadius: 999, paddingHorizontal: 8, paddingVertical: 2 },
  pillText: { fontSize: 11, fontWeight: '700' },
  idFoot: { borderTopWidth: 1, borderTopColor: '#F1F5F9', marginTop: 12, paddingTop: 10 },
  muted: { fontSize: 12, color: '#64748B' },
  bar: { height: 6, borderRadius: 3, backgroundColor: '#E2E8F0', overflow: 'hidden' },
  barFill: { height: 6, borderRadius: 3, backgroundColor: '#1373E5' },
  grid: { flexDirection: 'row', flexWrap: 'wrap', rowGap: 12 },
  field: { width: '50%', paddingRight: 8 },
  fLabel: { fontSize: 11, color: '#94A3B8', marginBottom: 2 },
  fValue: { fontSize: 14, color: '#0F172A', fontWeight: '500' },
  fEmpty: { color: '#94A3B8', fontStyle: 'italic', fontWeight: '400', fontSize: 13 },
  rowBetween: { flexDirection: 'row', alignItems: 'center' },
  divider: { height: 1, backgroundColor: '#EEF2F7', marginVertical: 12 },
  manager: { flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: '#EAF2FD', borderRadius: 12, padding: 10, marginBottom: 14 },
  mgrAvatar: { width: 32, height: 32, borderRadius: 16, backgroundColor: '#1373E5', alignItems: 'center', justifyContent: 'center' },
  mgrInitials: { color: '#FFF', fontSize: 12, fontWeight: '700' },
  idBox: { width: '48%', marginRight: '2%', borderWidth: 1, borderColor: '#E8EDF4', borderRadius: 12, padding: 10 },
  docRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: '#F1F5F9' },
  docIcon: { width: 36, height: 36, borderRadius: 8, alignItems: 'center', justifyContent: 'center' },
  docExt: { fontSize: 10, fontWeight: '800' },
  docName: { fontSize: 13.5, fontWeight: '600', color: '#0F172A' },
  upload: { marginTop: 12, backgroundColor: '#EAF2FD', borderRadius: 12, paddingVertical: 12, alignItems: 'center' },
  uploadText: { color: '#1373E5', fontWeight: '700', fontSize: 14 },
});
