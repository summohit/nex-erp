import React, { useCallback, useEffect, useState } from 'react';
import { useFocusEffect, useNavigation, useRoute } from '@react-navigation/native';
import { useAuthStore } from '../../store/authStore';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  ActivityIndicator,
  Linking,
  Platform,
} from 'react-native';
import {
  Mail,
  Phone,
  FileText,
  ChevronRight,
  UserRound,
  Pencil,
  History,
  Settings2,
  MapPin,
  Calendar,
  Briefcase,
  Building2,
  Clock,
  Shield,
  GraduationCap,
  Sparkles,
  Package,
  Award,
  CalendarDays,
} from 'lucide-react-native';
import BlueHeader, { HEADER_OVERLAP } from '../../components/BlueHeader';
import AppScreen from '../../components/AppScreen';
import { apiClient } from '../../api/apiClient';
import { Avatar } from '../../components/PersonSheet';
import { htmlToText } from '../../utils/htmlText';
import { theme } from '../../theme/theme';

/**
 * Read-only employee profile, the directory's detail page. Tabs follow the
 * web profile: Work, Personal, Contacts, Documents, History.
 */
type Tab = 'WORK' | 'PERSONAL' | 'CONTACTS' | 'DOCUMENTS' | 'HISTORY' | 'LEAVES' | 'ASSETS' | 'APPRECIATION';
const TABS: { key: Tab; label: string }[] = [
  { key: 'WORK', label: 'Work' },
  { key: 'PERSONAL', label: 'Personal' },
  { key: 'CONTACTS', label: 'Contacts' },
  { key: 'DOCUMENTS', label: 'Documents' },
  { key: 'LEAVES', label: 'Leaves' },
  { key: 'ASSETS', label: 'Assets' },
  { key: 'APPRECIATION', label: 'Appreciation' },
  { key: 'HISTORY', label: 'History' },
];
const LEAVE_TONE: Record<string, [string, string]> = {
  APPROVED: ['#DCFCE7', '#166534'], PENDING: ['#FEF3C7', '#92400E'], REJECTED: ['#FEE2E2', '#B91C1C'], CANCELLED: ['#F1F5F9', '#475569'],
};

const nameOf = (v: any) => (typeof v === 'string' ? v : v?.name) || null;
const fullName = (p: any) => `${p?.firstName || ''} ${p?.lastName || ''}`.trim();
const date = (d?: string | null) =>
  d ? new Date(d).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : null;
const pretty = (v?: string | null) =>
  v ? String(v).replace(/_/g, ' ').toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase()) : null;

const tenure = (d?: string | null) => {
  if (!d) return null;
  const months = Math.floor((Date.now() - new Date(d).getTime()) / (30.44 * 86_400_000));
  if (months < 1) return 'Joined this month';
  const y = Math.floor(months / 12);
  const m = months % 12;
  return [y && `${y} yr${y > 1 ? 's' : ''}`, m && `${m} mo`].filter(Boolean).join(' ');
};

function Fields({ rows }: { rows: [string, string | number | null | undefined][] }) {
  const shown = rows.filter(([, v]) => v !== null && v !== undefined && v !== '');
  if (!shown.length) return <Text style={styles.none}>Nothing recorded.</Text>;
  return (
    <View style={styles.fields}>
      {shown.map(([k, v], idx) => (
        <View key={k} style={[styles.fieldRow, idx < shown.length - 1 && styles.fieldRowBorder]}>
          <Text style={styles.fieldKey}>{k}</Text>
          <Text style={styles.fieldVal} numberOfLines={2}>
            {String(v)}
          </Text>
        </View>
      ))}
    </View>
  );
}

function Section({ title, icon: Icon, children }: { title: string; icon?: any; children: React.ReactNode }) {
  return (
    <View style={styles.card}>
      <View style={styles.cardHeader}>
        {Icon && (
          <View style={styles.cardHeaderIcon}>
            <Icon size={15} color="#1373E5" strokeWidth={2.4} />
          </View>
        )}
        <Text style={styles.cardTitle}>{title}</Text>
      </View>
      {children}
    </View>
  );
}

export default function EmployeeProfileScreen() {
  const route = useRoute<any>();
  const navigation = useNavigation<any>();
  const { id, person } = route.params || {};
  const [p, setP] = useState<any>(person || null);
  const [limited, setLimited] = useState(false);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<Tab>('WORK');

  const [history, setHistory] = useState<any[] | null>(null);
  // Tabs that load on first open, like the web profile's 360° tabs.
  const [leaves, setLeaves] = useState<any[] | null | 'err'>(null);
  const [assets, setAssets] = useState<any | null | 'err'>(null);
  const [awards, setAwards] = useState<any[] | null | 'err'>(null);
  useEffect(() => {
    if (!id) return;
    if (tab === 'LEAVES' && leaves === null) apiClient.get(`/leaves/requests/employee/${id}`).then((r) => setLeaves(r.data || [])).catch(() => setLeaves('err'));
    if (tab === 'ASSETS' && assets === null) apiClient.get(`/assets/employee/${id}`).then((r) => setAssets(r.data || {})).catch(() => setAssets('err'));
    if (tab === 'APPRECIATION' && awards === null) apiClient.get('/appreciation').then((r) => setAwards((r.data || []).filter((a: any) => a.employee?.id === Number(id) || a.employeeId === Number(id)))).catch(() => setAwards('err'));
  }, [tab, id, leaves, assets, awards]);
  const role = useAuthStore((st) => st.user?.role);

  useFocusEffect(
    useCallback(() => {
      apiClient
        .get(`/employees/${id}/profile`)
        .then(({ data }) => {
          setP(data);
          setLimited(false);
        })
        .catch(() => setLimited(true))
        .finally(() => setLoading(false));

      apiClient
        .get(`/employees/${id}/history`)
        .then(({ data }) => setHistory(data || []))
        .catch(() => setHistory(null));
    }, [id])
  );

  const canEdit = !limited && (['SUPERADMIN', 'ADMIN', 'HR'].includes(String(role)) || !!p?.canManageDocuments || !!p?.isOwner);

  const email = p?.user?.email || p?.email;
  const phone = p?.phone;
  const docs: any[] = p?.documents || [];
  const contacts: any[] = p?.emergencyContacts || [];
  const skills: any[] = p?.skills || [];
  const resume: any[] = p?.resumeLines || [];

  return (
    <AppScreen hideHeader showBottomNav>
      <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
        <BlueHeader back crumb="Employees" title="Profile" subtitle={p?.employeeCode ? `#${p.employeeCode}` : undefined} bleed={16} />

        {/* Profile card */}
        <View style={[styles.heroCard, { marginTop: -HEADER_OVERLAP }]}>
          <View style={styles.heroTop}>
            <Avatar person={p} size={52} />
            <View style={{ flex: 1 }}>
              <Text style={styles.heroName} numberOfLines={1}>{fullName(p) || 'Employee'}</Text>
              <Text style={styles.heroRole} numberOfLines={1}>
                {[nameOf(p?.designation), nameOf(p?.department)].filter(Boolean).join(' · ') || '—'}
              </Text>
              <View style={styles.metaLine}>
                {!!nameOf(p?.branch) && (<><MapPin size={11} color="#94A3B8" /><Text style={styles.metaText}>{nameOf(p?.branch)}</Text></>)}
                {!!p?.joiningDate && (<><Calendar size={11} color="#94A3B8" /><Text style={styles.metaText}>{tenure(p.joiningDate)}</Text></>)}
                {p?.offboardingStatus === 'SEPARATED' && <Text style={[styles.metaText, { color: '#64748B', fontWeight: '600' }]}>· Left</Text>}
                {String(p?.user?.status).toUpperCase() === 'SUSPENDED' && <Text style={[styles.metaText, { color: '#DC2626', fontWeight: '600' }]}>· Deactivated</Text>}
              </View>
            </View>
            <View style={styles.iconBtns}>
              {!!phone && (
                <TouchableOpacity style={styles.iconBtn} onPress={() => Linking.openURL(`tel:${phone}`)} accessibilityLabel="Call">
                  <Phone size={15} color="#059669" />
                </TouchableOpacity>
              )}
              {!!email && (
                <TouchableOpacity style={styles.iconBtn} onPress={() => Linking.openURL(`mailto:${email}`)} accessibilityLabel="Email">
                  <Mail size={15} color="#1373E5" />
                </TouchableOpacity>
              )}
            </View>
          </View>

          {(canEdit || (['SUPERADMIN', 'ADMIN', 'HR'].includes(String(role)) && !limited)) && (
            <View style={styles.cardActions}>
              {canEdit && (
                <TouchableOpacity style={styles.cardAction} onPress={() => navigation.navigate('EmployeeEdit', { employeeId: id })} activeOpacity={0.7}>
                  <Pencil size={13} color="#1373E5" />
                  <Text style={styles.cardActionText}>Edit profile</Text>
                </TouchableOpacity>
              )}
              {['SUPERADMIN', 'ADMIN', 'HR'].includes(String(role)) && !limited && (
                <TouchableOpacity style={[styles.cardAction, styles.cardActionLeft]} onPress={() => navigation.navigate('EmployeeManage', { id })} activeOpacity={0.7}>
                  <Settings2 size={13} color="#1373E5" />
                  <Text style={styles.cardActionText}>Role & access</Text>
                </TouchableOpacity>
              )}
            </View>
          )}
        </View>

        {loading ? (
          <ActivityIndicator style={{ marginTop: 24 }} color={theme.colors.primary} size="large" />
        ) : limited ? (
          <Section title="Basic Profile" icon={Briefcase}>
            <Fields
              rows={[
                ['Email', email],
                ['Employee code', p?.employeeCode],
                ['Branch', nameOf(p?.branch)],
              ]}
            />
            <Text style={styles.note}>Full profiles are visible to HR and admins.</Text>
          </Section>
        ) : (
          <>
            {/* Segmented Control Tabs */}
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.tabsContainer}>
              {TABS.map((t) => {
                const isActive = tab === t.key;
                return (
                  <TouchableOpacity
                    key={t.key}
                    style={[styles.tabItem, isActive && styles.tabItemActive]}
                    onPress={() => setTab(t.key)}
                    activeOpacity={0.75}
                  >
                    <Text style={[styles.tabLabel, isActive && styles.tabLabelActive]}>{t.label}</Text>
                  </TouchableOpacity>
                );
              })}
            </ScrollView>

            {/* WORK TAB */}
            {tab === 'WORK' && (
              <>
                <Section title="Employment" icon={Briefcase}>
                  <Fields
                    rows={[
                      ['Employee code', p?.employeeCode ? `#${p.employeeCode}` : null],
                      ['Designation', nameOf(p?.designation)],
                      ['Department', nameOf(p?.department)],
                      ['Branch', nameOf(p?.branch)],
                      ['Work location', p?.workLocation],
                      ['Employment type', pretty(p?.employmentType)],
                      ['Category', pretty(p?.employmentCategory)],
                      ['Role', pretty(p?.user?.role)],
                      ['Joined', date(p?.joiningDate)],
                      [
                        'Probation',
                        p?.probationConfirmedAt
                          ? `Confirmed (${date(p.probationConfirmedAt)})`
                          : date(p?.probationEndDate),
                      ],
                      [
                        'Shift',
                        p?.shift
                          ? `${p.shift.name}${p.shift.startTime ? ` (${p.shift.startTime}–${p.shift.endTime})` : ''}`
                          : null,
                      ],
                      ['Onboarding', pretty(p?.onboardingStatus)],
                    ]}
                  />
                </Section>

                {/* Reporting Manager */}
                {p?.manager && (
                  <Section title="Reporting Manager" icon={UserRound}>
                    <TouchableOpacity
                      style={styles.managerCard}
                      onPress={() => navigation.push('EmployeeProfile', { id: p.manager.id, person: p.manager })}
                      activeOpacity={0.75}
                    >
                      <Avatar person={p.manager} size={44} />
                      <View style={styles.managerMeta}>
                        <Text style={styles.managerName}>{fullName(p.manager)}</Text>
                        <Text style={styles.managerSub}>
                          {[nameOf(p.manager.designation), nameOf(p.manager.department)].filter(Boolean).join(' · ')}
                        </Text>
                      </View>
                      <ChevronRight size={18} color="#94A3B8" strokeWidth={2.4} />
                    </TouchableOpacity>
                  </Section>
                )}

                {/* About Bio */}
                {!!p?.about && (
                  <Section title="About" icon={Sparkles}>
                    <Text style={styles.body}>{htmlToText(p.about)}</Text>
                  </Section>
                )}

                {/* Skills */}
                {skills.length > 0 && (
                  <Section title="Skills" icon={Sparkles}>
                    <View style={styles.skillWrap}>
                      {skills.map((s) => (
                        <View key={s.id} style={styles.skillPill}>
                          <Text style={styles.skillText}>
                            {s.name}
                            {s.level ? ` · ${s.level}` : ''}
                          </Text>
                        </View>
                      ))}
                    </View>
                  </Section>
                )}

                {/* Experience & Education */}
                {resume.length > 0 && (
                  <Section title="Experience & Education" icon={GraduationCap}>
                    {resume.map((r, i) => (
                      <View key={r.id || i} style={[styles.resumeRow, i > 0 && styles.resumeRowBorder]}>
                        <Text style={styles.resumeTitle}>{r.title}</Text>
                        <Text style={styles.resumeSub}>
                          {[r.organization, r.type].filter(Boolean).join(' · ')}
                        </Text>
                        {(r.startDate || r.endDate) && (
                          <Text style={styles.resumeDates}>
                            {r.startDate || '?'} – {r.endDate || 'Present'}
                          </Text>
                        )}
                      </View>
                    ))}
                  </Section>
                )}
              </>
            )}

            {/* PERSONAL TAB */}
            {tab === 'PERSONAL' && (
              <Section title="Personal Information" icon={UserRound}>
                <Fields
                  rows={[
                    ['Gender', pretty(p?.gender)],
                    ['Date of birth', date(p?.dateOfBirth)],
                    ['Marital status', pretty(p?.maritalStatus)],
                    ['Nationality', p?.nationality],
                    ['Language', p?.language],
                    ['Education', [p?.educationLevel, p?.fieldOfStudy].filter(Boolean).join(', ') || null],
                    ['City', [p?.city, p?.state, p?.country].filter(Boolean).join(', ') || null],
                    ['Address', p?.address],
                  ]}
                />
              </Section>
            )}

            {/* CONTACTS TAB */}
            {tab === 'CONTACTS' && (
              <>
                <Section title="Work Contact" icon={Mail}>
                  <Fields
                    rows={[
                      ['Work email', email],
                      ['Phone number', phone],
                    ]}
                  />
                </Section>

                <Section title="Emergency Contacts" icon={Phone}>
                  {contacts.length ? (
                    contacts.map((c, idx) => (
                      <View key={c.id || idx} style={[styles.contactCard, idx > 0 && styles.contactCardBorder]}>
                        <View style={styles.contactIconCircle}>
                          <UserRound size={17} color="#475569" strokeWidth={2.4} />
                        </View>
                        <View style={styles.contactDetails}>
                          <Text style={styles.contactName}>{c.name}</Text>
                          <Text style={styles.contactRelationship}>
                            {[c.relationship, c.mobile].filter(Boolean).join(' · ')}
                          </Text>
                        </View>
                        {!!c.mobile && (
                          <TouchableOpacity
                            style={styles.contactCallBtn}
                            onPress={() => Linking.openURL(`tel:${c.mobile}`)}
                            activeOpacity={0.7}
                            accessibilityLabel={`Call ${c.name}`}
                          >
                            <Phone size={15} color="#059669" strokeWidth={2.2} />
                          </TouchableOpacity>
                        )}
                      </View>
                    ))
                  ) : (
                    <Text style={styles.none}>No emergency contacts recorded.</Text>
                  )}
                </Section>
              </>
            )}

            {/* HISTORY TAB */}
            {tab === 'HISTORY' && (
              <Section title="Employment History" icon={History}>
                {history?.length ? (
                  history.map((h, i) => (
                    <View key={`${h.type}-${i}`} style={[styles.timelineItem, i > 0 && styles.timelineItemBorder]}>
                      <View style={styles.timelineDot}>
                        <History size={13} color="#4F46E5" strokeWidth={2.4} />
                      </View>
                      <View style={styles.timelineContent}>
                        <Text style={styles.timelineTitle}>{h.label}</Text>
                        {!!h.detail && <Text style={styles.timelineDetail}>{h.detail}</Text>}
                        {(h.facts || []).map((f: any) => (
                          <Text key={f.label} style={styles.timelineFact}>
                            {f.label}: <Text style={styles.timelineFactVal}>{f.value}</Text>
                          </Text>
                        ))}
                        <Text style={styles.timelineDate}>{date(h.at)}</Text>
                      </View>
                    </View>
                  ))
                ) : (
                  <Text style={styles.none}>
                    {history === null ? 'History is visible to HR and admins.' : 'No employment history recorded yet.'}
                  </Text>
                )}
              </Section>
            )}

            {/* DOCUMENTS TAB */}
            {tab === 'DOCUMENTS' && (
              <Section title={`Documents · ${docs.length}`} icon={FileText}>
                {docs.length ? (
                  docs.map((d) => (
                    <TouchableOpacity
                      key={d.id}
                      style={styles.docCard}
                      onPress={() => Linking.openURL(d.fileUrl)}
                      activeOpacity={0.75}
                    >
                      <View style={styles.docIconBox}>
                        <FileText size={18} color="#4F46E5" strokeWidth={2.2} />
                      </View>
                      <View style={styles.docInfo}>
                        <Text style={styles.docName} numberOfLines={1}>{d.fileName}</Text>
                        {!!d.documentType && (
                          <Text style={styles.docType}>{d.documentType}</Text>
                        )}
                      </View>
                      <ChevronRight size={16} color="#94A3B8" strokeWidth={2.4} />
                    </TouchableOpacity>
                  ))
                ) : (
                  <Text style={styles.none}>No documents uploaded, or you do not have permission to view them.</Text>
                )}
              </Section>
            )}
            {tab === 'LEAVES' && (
              <Section title={`Leave requests${Array.isArray(leaves) ? ` · ${leaves.length}` : ''}`} icon={CalendarDays}>
                {leaves === null ? <ActivityIndicator color={theme.colors.primary} /> : leaves === 'err' ? (
                  <Text style={styles.none}>You don't have access to this person's leaves.</Text>
                ) : !leaves.length ? <Text style={styles.none}>No leave requests.</Text> : leaves.slice(0, 30).map((l: any) => {
                  const [bg, fg] = LEAVE_TONE[String(l.status)] || LEAVE_TONE.CANCELLED;
                  const one = String(l.startDate).slice(0, 10) === String(l.endDate).slice(0, 10);
                  return (
                    <View key={l.id} style={styles.listRow}>
                      <View style={{ flex: 1 }}>
                        <Text style={styles.listTitle}>{l.leaveType?.name || 'Leave'}{l.isHalfDay ? ' · Half day' : ''}</Text>
                        <Text style={styles.listSub}>{date(l.startDate)}{one ? '' : ` → ${date(l.endDate)}`}</Text>
                        {!!l.reason && <Text style={styles.listNote} numberOfLines={2}>{l.reason}</Text>}
                      </View>
                      <View style={[styles.statusChip, { backgroundColor: bg }]}><Text style={[styles.statusChipText, { color: fg }]}>{pretty(l.status)}</Text></View>
                    </View>
                  );
                })}
              </Section>
            )}

            {tab === 'ASSETS' && (
              <Section title="Assets held" icon={Package}>
                {assets === null ? <ActivityIndicator color={theme.colors.primary} /> : assets === 'err' ? (
                  <Text style={styles.none}>You don't have access to this person's assets.</Text>
                ) : (() => {
                  const all = [...(assets.devices || []), ...(assets.items || [])];
                  if (!all.length) return <Text style={styles.none}>No assets assigned.</Text>;
                  return all.map((x: any, i: number) => (
                    <View key={`${x.code || x.name}-${i}`} style={styles.listRow}>
                      <View style={styles.assetIcon}><Package size={15} color="#1373E5" /></View>
                      <View style={{ flex: 1 }}>
                        <Text style={styles.listTitle} numberOfLines={1}>{x.name}{x.quantity > 1 ? ` × ${x.quantity}` : ''}</Text>
                        <Text style={styles.listSub} numberOfLines={1}>{[x.code, x.category, x.assignedDate && `since ${date(x.assignedDate)}`].filter(Boolean).join(' · ')}</Text>
                      </View>
                      {!!x.status && (
                        <View style={[styles.statusChip, { backgroundColor: x.status === 'Returned' ? '#F1F5F9' : x.status === 'Overdue' ? '#FEE2E2' : '#DCFCE7' }]}>
                          <Text style={[styles.statusChipText, { color: x.status === 'Returned' ? '#475569' : x.status === 'Overdue' ? '#B91C1C' : '#166534' }]}>{x.status}</Text>
                        </View>
                      )}
                    </View>
                  ));
                })()}
              </Section>
            )}

            {tab === 'APPRECIATION' && (
              <Section title={`Appreciation${Array.isArray(awards) ? ` · ${awards.length}` : ''}`} icon={Award}>
                {awards === null ? <ActivityIndicator color={theme.colors.primary} /> : awards === 'err' ? (
                  <Text style={styles.none}>Could not load appreciation.</Text>
                ) : !awards.length ? <Text style={styles.none}>No awards yet.</Text> : awards.map((a: any) => (
                  <View key={a.id} style={styles.listRow}>
                    <View style={[styles.assetIcon, { backgroundColor: '#FEF3C7' }]}><Award size={15} color="#B45309" /></View>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.listTitle}>{a.awardType?.name || 'Appreciation'}</Text>
                      <Text style={styles.listSub}>{[date(a.date || a.createdAt), a.givenBy ? `by ${fullName(a.givenBy)}` : null].filter(Boolean).join(' · ')}</Text>
                      {!!(a.message || a.description) && <Text style={styles.listNote} numberOfLines={3}>{htmlToText(a.message || a.description)}</Text>}
                    </View>
                  </View>
                ))}
              </Section>
            )}
          </>
        )}
      </ScrollView>
    </AppScreen>
  );
}

const styles = StyleSheet.create({
  scroll: { paddingHorizontal: 16, paddingBottom: 130, gap: 12 },

  // Header Edit Button
  headerEditBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 13,
    height: 38,
    borderRadius: 12,
    backgroundColor: '#1373E5',
    shadowColor: '#1373E5',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.25,
    shadowRadius: 4,
    elevation: 2,
  },
  headerEditText: {
    color: '#FFFFFF',
    fontWeight: '800',
    fontSize: 13,
  },

  // Hero Card
  heroCard: { backgroundColor: '#FFFFFF', borderRadius: 16, borderWidth: 1, borderColor: '#E8EDF4', padding: 12, shadowColor: '#0F172A', shadowOffset: { width: 0, height: 4 }, shadowOpacity: 0.08, shadowRadius: 12, elevation: 3 },
  avatarWrapper: { padding: 3, backgroundColor: '#FFFFFF', borderRadius: 999, borderWidth: 1, borderColor: '#E8EDF4' },
  heroName: { fontSize: 16, fontWeight: '600', color: '#0F172A' },
  heroRole: { fontSize: 12.5, color: '#64748B', marginTop: 1 },
  tagsRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 8 },
  tagPill: { flexDirection: 'row', alignItems: 'center', gap: 4, backgroundColor: '#EFF6FF', paddingHorizontal: 8, paddingVertical: 3, borderRadius: 999, borderWidth: 1, borderColor: '#BFDBFE' },
  tagPillText: { fontSize: 11, fontWeight: '600', color: '#1D4ED8' },
  tagPillIndigo: {
    backgroundColor: '#EEF2FF',
    borderColor: '#C7D2FE',
  },
  tagPillIndigoText: {
    color: '#4338CA',
  },
  tagPillGrey: {
    backgroundColor: '#F1F5F9',
    borderColor: '#E2E8F0',
  },
  tagPillGreyText: {
    color: '#64748B',
  },
  tagPillRed: {
    backgroundColor: '#FEF2F2',
    borderColor: '#FECACA',
  },
  tagPillRedText: {
    color: '#DC2626',
  },

  // Admin Manage Card Button
  manageCardBtn: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 10, paddingVertical: 8, borderRadius: 12, backgroundColor: '#F8FAFC', borderWidth: 1, borderColor: '#E8EDF4' },
  manageCardIcon: { width: 28, height: 28, borderRadius: 14, backgroundColor: '#EAF2FE', alignItems: 'center', justifyContent: 'center' },
  manageCardBody: {
    flex: 1,
  },
  manageCardTitle: { flex: 1, fontSize: 13, fontWeight: '500', color: '#0F172A' },

  // Communication Action Buttons
  actionsRow: { flexDirection: 'row', gap: 8 },
  actionBtn: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 5, height: 36, borderRadius: 10, borderWidth: 1 },
  emailBtn: {
    backgroundColor: '#EFF6FF',
    borderColor: '#BFDBFE',
  },
  emailBtnText: { fontSize: 13, fontWeight: '600', color: '#1373E5' },
  callBtn: {
    backgroundColor: '#ECFDF5',
    borderColor: '#A7F3D0',
  },
  callBtnText: { fontSize: 13, fontWeight: '600', color: '#047857' },

  // Segmented Control Tabs
  tabsContainer: { flexDirection: 'row', backgroundColor: '#EEF2F7', borderRadius: 14, padding: 4, gap: 2 },
  tabItem: { alignItems: 'center', paddingVertical: 8, paddingHorizontal: 14, borderRadius: 10 },
  tabItemActive: {
    backgroundColor: '#FFFFFF',
    shadowColor: '#0F172A',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.08,
    shadowRadius: 4,
    elevation: 2,
  },
  tabLabel: { fontSize: 13, fontWeight: '500', color: '#64748B' },
  tabLabelActive: { color: '#1373E5', fontWeight: '600' },

  heroTop: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  metaLine: { flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 4, flexWrap: 'wrap' },
  metaText: { fontSize: 12, color: '#94A3B8', marginRight: 6 },
  iconBtns: { flexDirection: 'row', gap: 6 },
  iconBtn: { width: 34, height: 34, borderRadius: 17, borderWidth: 1, borderColor: '#E2E8F0', backgroundColor: '#F8FAFC', alignItems: 'center', justifyContent: 'center' },
  cardActions: { flexDirection: 'row', marginTop: 12, paddingTop: 10, borderTopWidth: 1, borderTopColor: '#F1F5F9' },
  cardAction: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, paddingVertical: 4 },
  cardActionLeft: { borderLeftWidth: 1, borderLeftColor: '#F1F5F9' },
  cardActionText: { fontSize: 13, fontWeight: '600', color: '#1373E5' },
  editBtn: { backgroundColor: '#1373E5', borderColor: '#1373E5' },
  editBtnText: { fontSize: 13, fontWeight: '600', color: '#fff' },
  listRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: '#F1F5F9' },
  listTitle: { fontSize: 14, fontWeight: '600', color: '#0F172A' },
  listSub: { fontSize: 12, color: '#64748B', marginTop: 2 },
  listNote: { fontSize: 12, color: '#94A3B8', marginTop: 3, fontStyle: 'italic' },
  statusChip: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 999 },
  statusChipText: { fontSize: 11, fontWeight: '600' },
  assetIcon: { width: 32, height: 32, borderRadius: 16, backgroundColor: '#EAF2FE', alignItems: 'center', justifyContent: 'center' },

  // Information Cards & Fields
  card: { backgroundColor: '#FFFFFF', borderRadius: 16, borderWidth: 1, borderColor: '#E8EDF4', padding: 14, gap: 10 },
  cardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  cardHeaderIcon: {
    width: 26,
    height: 26,
    borderRadius: 8,
    backgroundColor: '#EFF6FF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  cardTitle: { fontSize: 14, fontWeight: '600', color: '#0F172A' },
  fields: {
    gap: 8,
  },
  fieldRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 4, gap: 12 },
  fieldRowBorder: {
    borderBottomWidth: 1,
    borderBottomColor: '#F8FAFC',
  },
  fieldKey: { fontSize: 13, color: '#64748B' },
  fieldVal: { flex: 1, fontSize: 13, fontWeight: '500', color: '#0F172A', textAlign: 'right' },
  none: {
    fontSize: 13,
    color: '#94A3B8',
    paddingVertical: 4,
  },
  note: {
    fontSize: 12,
    color: '#94A3B8',
    marginTop: 4,
  },

  // Reporting Manager Card
  managerCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 10,
    backgroundColor: '#F8FAFC',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#F1F5F9',
  },
  managerMeta: {
    flex: 1,
    gap: 2,
  },
  managerName: {
    fontSize: 14,
    fontWeight: '800',
    color: '#0F172A',
  },
  managerSub: {
    fontSize: 12,
    color: '#64748B',
  },

  // Body Text
  body: {
    fontSize: 13.5,
    lineHeight: 20,
    color: '#334155',
  },

  // Skills
  skillWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  skillPill: {
    backgroundColor: '#EEF2FF',
    paddingHorizontal: 11,
    paddingVertical: 5,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: '#C7D2FE',
  },
  skillText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#4338CA',
  },

  // Experience & Education
  resumeRow: {
    gap: 2,
    paddingTop: 8,
  },
  resumeRowBorder: {
    borderTopWidth: 1,
    borderTopColor: '#F1F5F9',
  },
  resumeTitle: {
    fontSize: 14,
    fontWeight: '800',
    color: '#0F172A',
  },
  resumeSub: {
    fontSize: 12,
    color: '#64748B',
  },
  resumeDates: {
    fontSize: 11.5,
    color: '#94A3B8',
    fontWeight: '600',
  },

  // Contacts
  contactCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 8,
  },
  contactCardBorder: {
    borderTopWidth: 1,
    borderTopColor: '#F8FAFC',
  },
  contactIconCircle: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: '#F1F5F9',
    alignItems: 'center',
    justifyContent: 'center',
  },
  contactDetails: {
    flex: 1,
    gap: 2,
  },
  contactName: {
    fontSize: 14,
    fontWeight: '700',
    color: '#0F172A',
  },
  contactRelationship: {
    fontSize: 12,
    color: '#64748B',
  },
  contactCallBtn: {
    width: 34,
    height: 34,
    borderRadius: 10,
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#A7F3D0',
    alignItems: 'center',
    justifyContent: 'center',
  },

  // Timeline (History)
  timelineItem: {
    flexDirection: 'row',
    gap: 12,
    paddingTop: 10,
  },
  timelineItemBorder: {
    borderTopWidth: 1,
    borderTopColor: '#F1F5F9',
  },
  timelineDot: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: '#EEF2FF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  timelineContent: {
    flex: 1,
    gap: 2,
  },
  timelineTitle: {
    fontSize: 13.5,
    fontWeight: '800',
    color: '#0F172A',
  },
  timelineDetail: {
    fontSize: 12,
    color: '#475569',
  },
  timelineFact: {
    fontSize: 11.5,
    color: '#64748B',
  },
  timelineFactVal: {
    color: '#0F172A',
    fontWeight: '700',
  },
  timelineDate: {
    fontSize: 11,
    color: '#94A3B8',
    marginTop: 2,
    fontWeight: '600',
  },

  // Documents
  docCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 12,
    borderRadius: 14,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  docIconBox: {
    width: 36,
    height: 36,
    borderRadius: 10,
    backgroundColor: '#EEF2FF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  docInfo: {
    flex: 1,
    gap: 2,
  },
  docName: {
    fontSize: 13.5,
    fontWeight: '800',
    color: '#0F172A',
  },
  docType: {
    fontSize: 11.5,
    color: '#64748B',
  },
});
